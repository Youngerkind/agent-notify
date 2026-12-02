import * as vscode from 'vscode';
import { HOOK_MARKER, LEGACY_HOOK_MARKER, type HookShell } from './hookCommand';
import { t } from '../l10n';

const HOOK_MARKERS = [HOOK_MARKER, LEGACY_HOOK_MARKER];

export const HOOK_EVENTS = ['Stop', 'Notification', 'PermissionRequest', 'Elicitation'] as const;
export type HookEventName = (typeof HOOK_EVENTS)[number];

export interface PreparedSettings {
  uri: vscode.Uri;
  text: string;
}

type Settings = Record<string, unknown>;

export function settingsUri(folder: vscode.WorkspaceFolder): vscode.Uri {
  return vscode.Uri.joinPath(folder.uri, '.claude', 'settings.local.json');
}

/**
 * Reads the project-local Claude settings, replaces any Agent Notify hook
 * groups and returns the serialized result. Nothing is written here.
 */
export async function prepareSettings(
  folder: vscode.WorkspaceFolder,
  commands: Record<HookEventName, string>,
  shell: HookShell,
): Promise<PreparedSettings> {
  const uri = settingsUri(folder);
  const raw = await readText(uri);
  let settings: Settings = {};

  if (raw !== undefined && raw.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) throw new Error('settings root is not an object');
      settings = parsed;
    } catch {
      throw new Error(t('{0} is not a valid JSON object; no changes were made.', uri.toString()));
    }
  }

  const hooks = isRecord(settings.hooks) ? settings.hooks : {};
  for (const event of HOOK_EVENTS) {
    const existing = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
    const kept = existing.filter((group) => !isOurGroup(group));
    kept.push({
      hooks: [{ type: 'command', command: commands[event], async: true, shell }],
    });
    hooks[event] = kept;
  }
  settings.hooks = hooks;

  return { uri, text: `${JSON.stringify(settings, null, 2)}\n` };
}

export async function writePrepared(folder: vscode.WorkspaceFolder, prepared: PreparedSettings): Promise<void> {
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(folder.uri, '.claude'));
  await vscode.workspace.fs.writeFile(prepared.uri, new TextEncoder().encode(prepared.text));
  await excludeFromGit(folder);
}

export async function hasHooks(folder: vscode.WorkspaceFolder, eventFile: string): Promise<boolean> {
  const raw = await readText(settingsUri(folder));
  if (raw === undefined) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !isRecord(parsed.hooks)) return false;
    return Object.values(parsed.hooks).some(
      (groups) =>
        Array.isArray(groups) &&
        groups.some((group) => isOurGroup(group) && groupMentionsEventFile(group, eventFile)),
    );
  } catch {
    return false;
  }
}

/** Removes only Agent Notify hook groups. Returns true when the file changed. */
export async function removeHooks(folder: vscode.WorkspaceFolder): Promise<boolean> {
  const uri = settingsUri(folder);
  const raw = await readText(uri);
  if (raw === undefined) return false;

  let settings: Settings;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) throw new Error('settings root is not an object');
    settings = parsed;
  } catch {
    throw new Error(t('{0} is not a valid JSON object; no changes were made.', uri.toString()));
  }

  if (!isRecord(settings.hooks)) return false;
  const hooks = settings.hooks;
  let changed = false;

  for (const event of HOOK_EVENTS) {
    const groups = hooks[event];
    if (!Array.isArray(groups)) continue;
    const kept = groups.filter((group) => !isOurGroup(group));
    if (kept.length !== groups.length) {
      changed = true;
      if (kept.length === 0) delete hooks[event];
      else hooks[event] = kept;
    }
  }

  if (!changed) return false;
  if (Object.keys(hooks).length === 0) delete settings.hooks;

  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(`${JSON.stringify(settings, null, 2)}\n`));
  return true;
}

export async function readEventFileText(folder: vscode.WorkspaceFolder, eventFile: string): Promise<string | undefined> {
  const parts = eventFile.replace(/\\/g, '/').split('/').filter((p) => p.length > 0);
  if (parts.length === 0) return undefined;
  return readText(vscode.Uri.joinPath(folder.uri, ...parts));
}

async function readText(uri: vscode.Uri): Promise<string | undefined> {
  try {
    return new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

function isOurGroup(group: unknown): boolean {
  if (!isRecord(group) || !Array.isArray(group.hooks)) return false;
  return group.hooks.some((entry) => {
    if (!isRecord(entry) || typeof entry.command !== 'string') return false;
    const command = entry.command;
    return HOOK_MARKERS.some((marker) => command.includes(marker));
  });
}

function groupMentionsEventFile(group: unknown, eventFile: string): boolean {
  const parts = eventFile
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .split('/')
    .filter((part) => part.length > 0);
  const file = parts.pop() ?? '';
  const dir = parts.join('/');
  if (!file) return false;

  if (!isRecord(group) || !Array.isArray(group.hooks)) return false;
  return group.hooks.some((entry) => {
    if (!isRecord(entry) || typeof entry.command !== 'string') return false;
    const command = entry.command.replace(/\\/g, '/');
    // Bash embeds the full path; PowerShell joins the directory and file separately.
    return (dir.length === 0 || command.includes(dir)) && command.includes(file);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Adds the generated files to .git/info/exclude (local-only, never committed).
 * Best effort: failures are ignored because a missing .git is normal.
 */
async function excludeFromGit(folder: vscode.WorkspaceFolder): Promise<void> {
  try {
    const gitDir = vscode.Uri.joinPath(folder.uri, '.git');
    const stat = await vscode.workspace.fs.stat(gitDir);
    if ((stat.type & vscode.FileType.Directory) === 0) return;

    const infoDir = vscode.Uri.joinPath(gitDir, 'info');
    const excludeUri = vscode.Uri.joinPath(infoDir, 'exclude');
    const current = (await readText(excludeUri)) ?? '';

    const lines = current.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
    const existing = new Set(lines);
    const wanted = ['.claude/notify/', '.claude/alert/', '.claude/settings.local.json'];
    const missing = wanted.filter((line) => !existing.has(line));
    if (missing.length === 0) return;

    const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
    const next = `${current}${prefix}${missing.join('\n')}\n`;
    await vscode.workspace.fs.createDirectory(infoDir);
    await vscode.workspace.fs.writeFile(excludeUri, new TextEncoder().encode(next));
  } catch {
    // non-fatal
  }
}
