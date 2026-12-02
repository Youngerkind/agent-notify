import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { getConfig, toFilterOptions } from './config';
import { EventFilter } from './events/filter';
import { EventLogMaintenance, clearEventLog } from './events/maintenance';
import { eventFileUri } from './events/paths';
import { EventReader } from './events/reader';
import { formatBytes } from './events/retention';
import type { AlertEvent } from './events/types';
import { buildHookCommand, type HookShell } from './install/hookCommand';
import {
  HOOK_EVENTS,
  hasHooks,
  prepareSettings,
  removeHooks,
  settingsUri,
  writePrepared,
  type HookEventName,
} from './install/hookInstaller';
import { resolveShell } from './install/shell';
import { getLanguage, initL10n, setLanguage, t } from './l10n';
import { formatEvent } from './notify/format';
import { Notifier } from './notify/notifier';
import { StatusBar } from './statusBar';

const NONCE_KEY = 'agentNotify.nonce';
const LEGACY_NONCE_KEY = 'claudeAlert.nonce';

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('Agent Notify');
  context.subscriptions.push(log);

  let config = getConfig();
  initL10n(context.extensionUri.fsPath, config.language);
  const nonce = ensureNonce(context);
  const notifier = new Notifier(context.extensionUri, log);
  const filter = new EventFilter(toFilterOptions(config));
  const reader = new EventReader(log, nonce, config.eventFile, config.pollIntervalMs);
  const maintenance = new EventLogMaintenance(
    log,
    () => ({
      maxEvents: config.eventLogMaxEvents,
      maxAgeDays: config.eventLogMaxAgeDays,
      maxBytes: config.eventLogMaxBytes,
    }),
    () => config.eventFile,
    (uri) => void reader.resync(uri),
    () => reader.isBusy,
  );
  const status = new StatusBar();

  context.subscriptions.push(status, reader);
  status.setEnabled(config.enabled);

  log.appendLine(
    `[activate] mode=${vscode.env.remoteName ? `remote:${vscode.env.remoteName}` : 'local'} eventFile=${config.eventFile} poll=${config.pollIntervalMs}ms`,
  );

  reader.onEvent(onEvent);
  void (async () => {
    await maintenance.runAll();
    await reader.start();
  })();

  const maintenanceTimer = setInterval(() => void maintenance.runAll(), 60_000);
  context.subscriptions.push({ dispose: () => clearInterval(maintenanceTimer) });

  function onEvent(event: AlertEvent): void {
    const content = formatEvent(event, t);
    log.appendLine(
      `[${new Date(event.receivedAt).toISOString()}] ${event.hookEventName} session=${event.sessionId ?? '-'}${
        content ? ` -> ${content.title}` : ''
      }`,
    );
    if (!content) return;

    status.note(content.title);
    if (!config.enabled) return;
    if (!filter.accept(event)) {
      log.appendLine(t('[event] suppressed by cooldown or dedupe'));
      return;
    }
    if (config.onlyWhenUnfocused && vscode.window.state.focused) {
      log.appendLine(t('[event] window is focused; system toast skipped'));
      return;
    }
    void notifier.notify(content, config.sound, config.toastAppId).catch((err: unknown) => {
      log.appendLine(t('[toast] failed: {0}', String(err)));
    });
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => void reader.reset()),
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) status.clearUnread();
    }),
    vscode.workspace.onDidChangeConfiguration((changed) => {
      if (!changed.affectsConfiguration('agentNotify') && !changed.affectsConfiguration('claudeAlert')) return;
      const previous = config;
      config = getConfig();
      setLanguage(config.language);
      filter.setOptions(toFilterOptions(config));
      status.setEnabled(config.enabled);
      status.refresh();
      if (config.eventFile !== previous.eventFile || config.pollIntervalMs !== previous.pollIntervalMs) {
        reader.setEventFile(config.eventFile, config.pollIntervalMs);
      }
    }),
  );

  const register = (name: string, handler: (...args: unknown[]) => unknown): void => {
    context.subscriptions.push(
      vscode.commands.registerCommand(`agentNotify.${name}`, handler),
      // Hidden aliases keep existing keybindings working after the rename.
      vscode.commands.registerCommand(`claudeAlert.${name}`, handler),
    );
  };

  register('switchLanguage', async () => {
    const configuration = vscode.workspace.getConfiguration('agentNotify');
    const next = getLanguage() === 'zh-cn' ? 'en' : 'zh-cn';
    setLanguage(next);
    await configuration.update('language', next, vscode.ConfigurationTarget.Global);
  });

  register('toggle', async () => {
    const target = vscode.workspace.getConfiguration('agentNotify');
    const legacy = vscode.workspace.getConfiguration('claudeAlert');
    const current = target.get<boolean>('enabled', legacy.get<boolean>('enabled', true));
    await target.update('enabled', !current, vscode.ConfigurationTarget.Global);
  });

  register('testNotification', async () => {
    await notifier.notify(
      {
        title: 'Agent Notify',
        body: t('Test notification. If you see this, notifications are working.'),
      },
      config.sound,
      config.toastAppId,
    );
  });

  register('installHooks', async () => {
    const folder = await pickFolder();
    if (folder) await installForFolder(folder);
  });

  register('removeHooks', async () => {
    const folder = await pickFolder();
    if (folder) await removeForFolder(folder);
  });

  register('openEventFile', async () => {
    const folder = await pickFolder();
    if (!folder) return;
    const uri = eventFileUri(folder, config.eventFile);
    if (!uri) {
      void vscode.window.showErrorMessage(t('Agent Notify: The event file path is invalid.'));
      return;
    }
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc, { preview: true });
    } catch {
      void vscode.window.showInformationMessage(
        t('Agent Notify: The event file does not exist yet. Run Claude once and try again.'),
      );
    }
  });

  register('clearEventLog', async () => {
    const folders = await pickFoldersForClear();
    if (!folders) return;

    for (const folder of folders) {
      try {
        const result = await clearEventLog(folder, config.eventFile, log);
        if (!result) continue;
        await reader.resync(result.uri);
        void vscode.window.showInformationMessage(
          t(
            'Agent Notify: Cleared the Claude event log for "{0}" ({1} events, {2}).',
            folder.name,
            String(result.events),
            formatBytes(result.bytes),
          ),
        );
      } catch (err) {
        void vscode.window.showErrorMessage(
          t('Agent Notify: Failed to clear the event log: {0}', String(err)),
        );
      }
    }
  });

  setTimeout(() => void maybePromptInstall(), 3000);

  async function pickFolder(): Promise<vscode.WorkspaceFolder | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 1) return folders[0];
    if (folders.length === 0) {
      void vscode.window.showErrorMessage(t('Agent Notify: No workspace folder is open.'));
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      folders.map((folder) => ({ label: folder.name, description: folder.uri.toString(), folder })),
      { placeHolder: t('Select a workspace folder') },
    );
    return picked?.folder;
  }

  async function pickFoldersForClear(): Promise<readonly vscode.WorkspaceFolder[] | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      void vscode.window.showErrorMessage(t('Agent Notify: No workspace folder is open.'));
      return undefined;
    }
    if (folders.length === 1) return folders;

    type FolderPick = { label: string; description?: string; folder?: vscode.WorkspaceFolder };
    const items: FolderPick[] = [
      { label: t('All workspaces'), description: t('{0} folders', String(folders.length)) },
      ...folders.map((folder) => ({ label: folder.name, description: folder.uri.toString(), folder })),
    ];
    const picked = await vscode.window.showQuickPick(items, { placeHolder: t('Select a workspace to clear') });
    if (!picked) return undefined;
    return picked.folder ? [picked.folder] : folders;
  }

  async function installForFolder(folder: vscode.WorkspaceFolder): Promise<void> {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showErrorMessage(
        t('Agent Notify: Hooks cannot be installed in an untrusted workspace.'),
      );
      return;
    }

    const current = getConfig();
    const shell = resolveShell(current.hookShell, Boolean(vscode.env.remoteName));

    let commands: Record<HookEventName, string>;
    try {
      commands = buildCommands(current.eventFile, nonce, shell);
    } catch (err) {
      void vscode.window.showErrorMessage(t('Agent Notify: {0}', String(err)));
      return;
    }

    const prepared = await prepareSettings(folder, commands, shell).catch((err: unknown) => {
      void vscode.window.showErrorMessage(t('Agent Notify: {0}', String(err)));
      return undefined;
    });
    if (!prepared) return;

    const installLabel = t('Install');
    const previewLabel = t('Preview');
    const choice = await vscode.window.showWarningMessage(
      t(
        'Add four Claude hooks ({1}) to .claude/settings.local.json for "{0}"? Only Agent Notify entries are modified and can be removed later.',
        folder.name,
        HOOK_EVENTS.join(' / '),
      ),
      { modal: true },
      installLabel,
      previewLabel,
    );

    if (choice === previewLabel) {
      const doc = await vscode.workspace.openTextDocument({ content: prepared.text, language: 'json' });
      await vscode.window.showTextDocument(doc, { preview: true, viewColumn: vscode.ViewColumn.Beside });
      return;
    }
    if (choice !== installLabel) return;

    try {
      await writePrepared(folder, prepared);
    } catch (err) {
      void vscode.window.showErrorMessage(t('Agent Notify: Failed to write hooks: {0}', String(err)));
      return;
    }

    log.appendLine(`[install] ${shell} -> ${prepared.uri.toString()}`);
    void vscode.window.showInformationMessage(
      t(
        'Agent Notify: Installed hooks for "{0}". Reopen running Claude sessions to load the new configuration.',
        folder.name,
      ),
    );
  }

  async function removeForFolder(folder: vscode.WorkspaceFolder): Promise<void> {
    try {
      const changed = await removeHooks(folder);
      if (changed) {
        log.appendLine(`[uninstall] ${settingsUri(folder).toString()}`);
        void vscode.window.showInformationMessage(
          t('Agent Notify: Removed Claude hooks from "{0}".', folder.name),
        );
      } else {
        void vscode.window.showInformationMessage(
          t('Agent Notify: No Agent Notify hooks found in "{0}".', folder.name),
        );
      }
    } catch (err) {
      void vscode.window.showErrorMessage(t('Agent Notify: {0}', String(err)));
    }
  }

  async function maybePromptInstall(): Promise<void> {
    const current = getConfig();
    if (!current.autoPromptInstall || !vscode.workspace.isTrusted) return;

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (await hasHooks(folder, current.eventFile)) return;
      const key = `prompted:${folder.uri.toString()}`;
      if (context.globalState.get<boolean>(key)) return;

      const installLabel = t('Install');
      const laterLabel = t('Later');
      const neverLabel = t("Don't ask again");
      const choice = await vscode.window.showInformationMessage(
        t(
          'Agent Notify: The current workspace "{0}" has no Claude hooks installed, so notifications will not fire.',
          folder.name,
        ),
        installLabel,
        laterLabel,
        neverLabel,
      );
      if (choice === installLabel) await installForFolder(folder);
      if (choice === neverLabel) await context.globalState.update(key, true);
      return;
    }
  }
}

function buildCommands(eventFile: string, nonce: string, shell: HookShell): Record<HookEventName, string> {
  const commands = {} as Record<HookEventName, string>;
  for (const event of HOOK_EVENTS) {
    commands[event] = buildHookCommand({ eventFile, nonce, shell, eventName: event });
  }
  return commands;
}

function ensureNonce(context: vscode.ExtensionContext): string {
  const existing =
    context.globalState.get<string>(NONCE_KEY) ?? context.globalState.get<string>(LEGACY_NONCE_KEY);
  if (existing && /^[a-f0-9]{16,64}$/.test(existing)) {
    if (!context.globalState.get<string>(NONCE_KEY)) void context.globalState.update(NONCE_KEY, existing);
    return existing;
  }
  const nonce = randomBytes(16).toString('hex');
  void context.globalState.update(NONCE_KEY, nonce);
  return nonce;
}

export function deactivate(): void {
  // Hooks are installed explicitly and intentionally persist after the window
  // closes; use the Remove Claude Hooks command to remove them.
}
