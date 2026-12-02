import * as vscode from 'vscode';
import type { FilterOptions } from './events/filter';
import { normalizeLanguage, type Language } from './i18n';

export type HookShellSetting = 'auto' | 'bash' | 'powershell';

export interface AlertConfig {
  enabled: boolean;
  onlyWhenUnfocused: boolean;
  notifyOnStop: boolean;
  notifyOnPermission: boolean;
  notifyOnNotification: boolean;
  notifyOnElicitation: boolean;
  cooldownMs: number;
  pollIntervalMs: number;
  eventFile: string;
  hookShell: HookShellSetting;
  autoPromptInstall: boolean;
  sound: boolean;
  toastAppId: string;
  eventLogMaxEvents: number;
  eventLogMaxAgeDays: number;
  eventLogMaxBytes: number;
  language: Language;
}

/**
 * Reads `agentNotify.*`. Values explicitly stored under the legacy
 * `claudeAlert.*` prefix are used as a fallback, so existing user settings
 * keep working while stale defaults from the old manifest are ignored.
 */
export function getConfig(): AlertConfig {
  const c = vscode.workspace.getConfiguration('agentNotify');
  const legacy = vscode.workspace.getConfiguration('claudeAlert');
  const read = <T>(key: string, fallback: T): T => {
    const current = explicitValue<T>(c, key);
    if (current !== undefined) return current;
    const legacyValue = explicitValue<T>(legacy, key);
    if (legacyValue !== undefined) return legacyValue;
    return c.get<T>(key, fallback);
  };

  return {
    enabled: read('enabled', true),
    onlyWhenUnfocused: read('onlyWhenUnfocused', true),
    notifyOnStop: read('notifyOnStop', true),
    notifyOnPermission: read('notifyOnPermission', true),
    notifyOnNotification: read('notifyOnNotification', true),
    notifyOnElicitation: read('notifyOnElicitation', true),
    cooldownMs: Math.max(0, read('cooldownMs', 3000)),
    pollIntervalMs: Math.max(250, read('pollIntervalMs', 1000)),
    eventFile: read('eventFile', '.claude/notify/events.jsonl'),
    hookShell: read<HookShellSetting>('hookShell', 'auto'),
    autoPromptInstall: read('autoPromptInstall', true),
    sound: read('sound', false),
    toastAppId: read('toastAppId', 'Microsoft.VisualStudioCode'),
    eventLogMaxEvents: Math.max(0, read('eventLogMaxEvents', 300)),
    eventLogMaxAgeDays: Math.max(0, read('eventLogMaxAgeDays', 7)),
    eventLogMaxBytes: Math.max(0, read('eventLogMaxBytes', 2_097_152)),
    language: normalizeLanguage(read('language', 'en')),
  };
}

export function toFilterOptions(config: AlertConfig): FilterOptions {
  return {
    cooldownMs: config.cooldownMs,
    notifyOnStop: config.notifyOnStop,
    notifyOnPermission: config.notifyOnPermission,
    notifyOnNotification: config.notifyOnNotification,
    notifyOnElicitation: config.notifyOnElicitation,
  };
}

/**
 * Returns only a value the user actually set (workspace folder, workspace or
 * global), never the default contributed by a previous extension version.
 */
function explicitValue<T>(configuration: vscode.WorkspaceConfiguration, key: string): T | undefined {
  const inspected = configuration.inspect<T>(key);
  if (!inspected) return undefined;
  return inspected.workspaceFolderValue ?? inspected.workspaceValue ?? inspected.globalValue;
}
