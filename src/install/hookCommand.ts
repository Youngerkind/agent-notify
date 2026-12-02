export type HookShell = 'bash' | 'powershell';

export const HOOK_MARKER = 'AGENT_NOTIFY_HOOK_V1';
export const LEGACY_HOOK_MARKER = 'CLAUDE_ALERT_HOOK_V1';

export interface HookCommandOptions {
  /** Workspace-relative event file path, e.g. ".claude/notify/events.jsonl". */
  eventFile: string;
  /** Hex nonce generated at install time; events without it are ignored. */
  nonce: string;
  shell: HookShell;
  /** Hook event name, embedded in the wrapper so classification never depends on payload shape. */
  eventName: string;
}

const SAFE_PATH = /^[A-Za-z0-9._/-]+$/;
const NONCE = /^[a-f0-9]{16,64}$/;
const EVENT_NAME = /^[A-Za-z]+$/;

export function buildHookCommand(options: HookCommandOptions): string {
  const eventFile = options.eventFile.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!eventFile || eventFile.startsWith('/') || eventFile.split('/').includes('..') || !SAFE_PATH.test(eventFile)) {
    throw new Error(`Invalid agentNotify.eventFile path: ${options.eventFile}`);
  }
  if (!NONCE.test(options.nonce)) {
    throw new Error('Invalid agentNotify nonce');
  }
  if (!EVENT_NAME.test(options.eventName)) {
    throw new Error(`Invalid agentNotify event name: ${options.eventName}`);
  }

  const { dir, file } = splitEventFile(eventFile);
  // Wrapper prefix; stdin JSON is appended verbatim and the object is closed afterwards.
  const wrapper = `{"alert":1,"nonce":"${options.nonce}","event":"${options.eventName}","payload":`;

  if (options.shell === 'bash') {
    return `D="\${CLAUDE_PROJECT_DIR:-$PWD}"; mkdir -p "$D/${dir}" && { printf '${wrapper}'; cat; printf '}\\n'; } >> "$D/${eventFile}" # ${HOOK_MARKER}`;
  }

  return [
    `$d = Join-Path $(if ($env:CLAUDE_PROJECT_DIR) { $env:CLAUDE_PROJECT_DIR } else { (Get-Location).Path }) '${dir}'`,
    'New-Item -ItemType Directory -Force $d | Out-Null',
    '$j = [Console]::In.ReadToEnd()',
    `('${wrapper}' + $j + '}') | Add-Content -Encoding UTF8 (Join-Path $d '${file}')`,
    '# AGENT_NOTIFY_HOOK_V1',
  ].join('; ');
}

export function splitEventFile(eventFile: string): { dir: string; file: string } {
  const parts = eventFile.split('/').filter((p) => p.length > 0);
  const file = parts.pop();
  if (!file) throw new Error(`Invalid agentNotify.eventFile: ${eventFile}`);
  return { dir: parts.length > 0 ? parts.join('/') : '.', file };
}
