import * as vscode from 'vscode';
import type { FilterOptions } from './events/filter';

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
}

export function getConfig(): AlertConfig {
  const c = vscode.workspace.getConfiguration('claudeAlert');
  return {
    enabled: c.get<boolean>('enabled', true),
    onlyWhenUnfocused: c.get<boolean>('onlyWhenUnfocused', true),
    notifyOnStop: c.get<boolean>('notifyOnStop', true),
    notifyOnPermission: c.get<boolean>('notifyOnPermission', true),
    notifyOnNotification: c.get<boolean>('notifyOnNotification', true),
    notifyOnElicitation: c.get<boolean>('notifyOnElicitation', true),
    cooldownMs: Math.max(0, c.get<number>('cooldownMs', 3000)),
    pollIntervalMs: Math.max(250, c.get<number>('pollIntervalMs', 1000)),
    eventFile: c.get<string>('eventFile', '.claude/alert/events.jsonl'),
    hookShell: c.get<HookShellSetting>('hookShell', 'auto'),
    autoPromptInstall: c.get<boolean>('autoPromptInstall', true),
    sound: c.get<boolean>('sound', false),
    toastAppId: c.get<string>('toastAppId', 'Microsoft.VisualStudioCode'),
    eventLogMaxEvents: Math.max(0, c.get<number>('eventLogMaxEvents', 300)),
    eventLogMaxAgeDays: Math.max(0, c.get<number>('eventLogMaxAgeDays', 7)),
    eventLogMaxBytes: Math.max(0, c.get<number>('eventLogMaxBytes', 2_097_152)),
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
