import * as fs from 'node:fs';
import type { HookShell } from './hookCommand';
import type { HookShellSetting } from '../config';

/**
 * Claude Code runs hook commands through a shell. On Linux/macOS bash is
 * always there; on Windows Claude Code uses bash when Git Bash is present and
 * PowerShell otherwise. In a remote window we cannot query the remote OS from
 * the UI extension, so `auto` assumes Linux (override with the hookShell
 * setting when the remote is Windows).
 */
export function resolveShell(setting: HookShellSetting, isRemote: boolean): HookShell {
  if (setting === 'bash' || setting === 'powershell') return setting;
  if (isRemote) return 'bash';
  if (process.platform !== 'win32') return 'bash';
  return hasGitBash() ? 'bash' : 'powershell';
}

function hasGitBash(): boolean {
  const candidates = [
    process.env.CLAUDE_CODE_GIT_BASH_PATH,
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files\\Git\\usr\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\bash.exe',
  ].filter((p): p is string => Boolean(p));

  return candidates.some((candidate) => {
    try {
      return fs.existsSync(candidate);
    } catch {
      return false;
    }
  });
}
