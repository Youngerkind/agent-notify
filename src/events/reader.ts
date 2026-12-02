import { TextDecoder } from 'node:util';
import * as vscode from 'vscode';
import { t } from '../l10n';
import { splitJsonObjects } from './jsonStream';
import { eventFileUri } from './paths';
import type { AlertEvent, RawHookPayload } from './types';

interface FileState {
  offset: number;
  pending: string;
  lastSize: number;
  missing: boolean;
  decoder: TextDecoder;
}

const MAX_FILE_BYTES = 2_000_000;

/**
 * Polls `<workspace>/.claude/notify/events.jsonl` in every workspace folder.
 *
 * `workspace.fs` works with any scheme, so the same code reads local files and
 * `vscode-remote://` files when the extension runs on the UI side of a
 * Remote-SSH window.
 */
export class EventReader implements vscode.Disposable {
  private readonly states = new Map<string, FileState>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy = false;
  private disposed = false;
  private handler: ((event: AlertEvent) => void) | undefined;

  constructor(
    private readonly log: vscode.OutputChannel,
    private readonly nonce: string,
    private eventFile: string,
    private intervalMs: number,
  ) {}

  onEvent(handler: (event: AlertEvent) => void): void {
    this.handler = handler;
  }

  async start(): Promise<void> {
    await this.reset();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
  }

  setEventFile(eventFile: string, intervalMs: number): void {
    const fileChanged = eventFile !== this.eventFile;
    this.eventFile = eventFile;
    if (intervalMs !== this.intervalMs) {
      this.intervalMs = intervalMs;
      if (this.timer) {
        clearInterval(this.timer);
        this.timer = setInterval(() => void this.tick(), this.intervalMs);
      }
    }
    if (fileChanged) void this.reset();
  }

  /** True while a poll is in progress; maintenance skips instead of racing it. */
  get isBusy(): boolean {
    return this.busy;
  }

  /**
   * Re-reads the file size and treats current content as backlog. Call after a
   * rewrite/clear so retained events are not replayed as new notifications.
   */
  async resync(uri: vscode.Uri): Promise<void> {
    const key = uri.toString();
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      this.states.set(key, {
        offset: stat.size,
        pending: '',
        lastSize: stat.size,
        missing: false,
        decoder: new TextDecoder('utf-8'),
      });
    } catch {
      this.states.set(key, {
        offset: 0,
        pending: '',
        lastSize: 0,
        missing: true,
        decoder: new TextDecoder('utf-8'),
      });
    }
  }

  /** Forget offsets; existing content is treated as backlog and skipped. */
  async reset(): Promise<void> {
    this.states.clear();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const uri = eventFileUri(folder, this.eventFile);
      if (!uri) continue;
      const key = uri.toString();
      try {
        const stat = await vscode.workspace.fs.stat(uri);
        this.states.set(key, {
          offset: stat.size,
          pending: '',
          lastSize: stat.size,
          missing: false,
          decoder: new TextDecoder('utf-8'),
        });
      } catch {
        // File does not exist yet: start from zero so the first event is seen.
        this.states.set(key, {
          offset: 0,
          pending: '',
          lastSize: 0,
          missing: true,
          decoder: new TextDecoder('utf-8'),
        });
      }
    }
  }

  private async tick(): Promise<void> {
    if (this.busy || this.disposed) return;
    this.busy = true;
    try {
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        const uri = eventFileUri(folder, this.eventFile);
        if (!uri) continue;
        await this.poll(uri);
      }
    } catch (err) {
      this.log.appendLine(`[poll] ${String(err)}`);
    } finally {
      this.busy = false;
    }
  }

  private async poll(uri: vscode.Uri): Promise<void> {
    const key = uri.toString();
    let stat: vscode.FileStat;
    try {
      stat = await vscode.workspace.fs.stat(uri);
    } catch {
      return; // missing file: keep state, retry next tick
    }

    let st = this.states.get(key);
    if (!st) {
      st = { offset: 0, pending: '', lastSize: 0, missing: true, decoder: new TextDecoder('utf-8') };
      this.states.set(key, st);
    }

    if (!st.missing && stat.size === st.lastSize) return;

    let data: Uint8Array;
    try {
      data = await vscode.workspace.fs.readFile(uri);
    } catch (err) {
      this.log.appendLine(t('[poll] failed to read {0}: {1}', key, String(err)));
      return;
    }

    if (st.missing) {
      st.offset = 0;
      st.pending = '';
      st.decoder = new TextDecoder('utf-8');
      st.missing = false;
    }
    if (data.byteLength < st.offset) {
      // File was truncated or rotated.
      st.offset = 0;
      st.pending = '';
      st.decoder = new TextDecoder('utf-8');
    }
    st.lastSize = data.byteLength;
    if (data.byteLength === st.offset) return;

    const text = st.decoder.decode(data.subarray(st.offset), { stream: true });
    st.offset = data.byteLength;

    const { values, rest } = splitJsonObjects(st.pending + text);
    st.pending = rest;
    for (const value of values) this.handle(value, key);

    if (data.byteLength > MAX_FILE_BYTES) {
      this.log.appendLine(t('[poll] {0} exceeds 2 MB; cleared the event file', key));
      await vscode.workspace.fs.writeFile(uri, new Uint8Array(0));
      st.offset = 0;
      st.pending = '';
      st.lastSize = 0;
      st.decoder = new TextDecoder('utf-8');
    }
  }

  private handle(value: unknown, source: string): void {
    const wrapped = asRecord(value);
    if (!wrapped) return;

    if (wrapped.alert !== 1 || wrapped.nonce !== this.nonce) {
      this.log.appendLine(t('[event] ignored: nonce mismatch or unknown format'));
      return;
    }

    const payload = asRecord(wrapped.payload);
    if (!payload) {
      this.log.appendLine(t('[event] ignored: payload is not an object'));
      return;
    }

    const eventName =
      typeof wrapped.event === 'string'
        ? wrapped.event
        : typeof payload.hook_event_name === 'string'
          ? payload.hook_event_name
          : 'unknown';

    const typed = payload as RawHookPayload;
    const event: AlertEvent = {
      receivedAt: Date.now(),
      source,
      hookEventName: eventName,
      sessionId: asString(typed.session_id),
      cwd: asString(typed.cwd),
      message: asString(typed.message),
      toolName: asString(typed.tool_name),
      notificationType: asString(typed.notification_type),
      raw: typed,
    };

    try {
      this.handler?.(event);
    } catch (err) {
      this.log.appendLine(t('[event] handler failed: {0}', String(err)));
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
