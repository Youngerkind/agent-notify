import * as vscode from 'vscode';
import { splitJsonObjects } from './jsonStream';
import { eventFileUri } from './paths';
import { formatBytes, isOlderThan, serializeEvents, trimEvents, type RetentionOptions } from './retention';
import { t } from '../l10n';

export interface ClearResult {
  uri: vscode.Uri;
  events: number;
  bytes: number;
}

/**
 * Keeps event logs bounded. Runs are silent: results only go to the output
 * channel. Rewriting the file calls `onRewritten` so the reader can resync its
 * offset and avoid replaying the retained events as new notifications.
 */
export class EventLogMaintenance {
  private readonly checkedSizes = new Map<string, number>();

  constructor(
    private readonly log: vscode.OutputChannel,
    private readonly getOptions: () => RetentionOptions,
    private readonly getEventFile: () => string,
    private readonly onRewritten: (uri: vscode.Uri) => void,
    private readonly isReaderBusy: () => boolean,
  ) {}

  async runAll(): Promise<void> {
    if (this.isReaderBusy()) return;
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const uri = eventFileUri(folder, this.getEventFile());
      if (!uri) continue;
      await this.check(uri);
    }
  }

  private async check(uri: vscode.Uri): Promise<void> {
    const key = uri.toString();
    let stat: vscode.FileStat;
    try {
      stat = await vscode.workspace.fs.stat(uri);
    } catch {
      this.checkedSizes.delete(key);
      return;
    }

    const options = this.getOptions();

    if (options.maxBytes > 0 && stat.size > options.maxBytes) {
      await this.clear(uri, `over the byte limit (${formatBytes(stat.size)})`);
      return;
    }

    if (isOlderThan(stat.mtime, Date.now(), options.maxAgeDays)) {
      await this.clear(uri, `not written for ${options.maxAgeDays} days`);
      return;
    }

    if (options.maxEvents <= 0) return;
    if (this.checkedSizes.get(key) === stat.size) return;

    let text: string;
    try {
      text = new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
    } catch {
      return;
    }

    const { values } = splitJsonObjects(text);
    if (values.length <= options.maxEvents) {
      this.checkedSizes.set(key, stat.size);
      return;
    }

    const kept = trimEvents(values, options.maxEvents);
    const encoded = new TextEncoder().encode(serializeEvents(kept));
    try {
      await vscode.workspace.fs.writeFile(uri, encoded);
    } catch (err) {
      this.log.appendLine(t('[maintenance] failed to trim event log: {0}', String(err)));
      return;
    }

    this.checkedSizes.set(key, encoded.byteLength);
    this.log.appendLine(
      t('[maintenance] kept the newest {0} of {1} events: {2}', kept.length, values.length, key),
    );
    this.onRewritten(uri);
  }

  private async clear(uri: vscode.Uri, reason: string): Promise<void> {
    try {
      await vscode.workspace.fs.writeFile(uri, new Uint8Array(0));
      this.checkedSizes.set(uri.toString(), 0);
      this.log.appendLine(t('[maintenance] cleared event log ({0}): {1}', reason, uri.toString()));
      this.onRewritten(uri);
    } catch (err) {
      this.log.appendLine(t('[maintenance] failed to clear event log: {0}', String(err)));
    }
  }
}

/** Manual clear used by the command; the caller resyncs the reader. */
export async function clearEventLog(
  folder: vscode.WorkspaceFolder,
  eventFile: string,
  log: vscode.OutputChannel,
): Promise<ClearResult | undefined> {
  const uri = eventFileUri(folder, eventFile);
  if (!uri) {
    void vscode.window.showErrorMessage(t('Agent Notify: The event file path is invalid.'));
    return undefined;
  }

  let stat: vscode.FileStat;
  try {
    stat = await vscode.workspace.fs.stat(uri);
  } catch {
    void vscode.window.showInformationMessage(t('Agent Notify: "{0}" has no event log.', folder.name));
    return undefined;
  }

  let values: unknown[] = [];
  try {
    const text = new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
    values = splitJsonObjects(text).values;
  } catch {
    // Counting is best effort; clearing still works.
  }

  const clearLabel = t('Clear');
  const choice = await vscode.window.showWarningMessage(
    t(
      'Clear the event log for "{0}"? {1} events, about {2}.',
      folder.name,
      String(values.length),
      formatBytes(stat.size),
    ),
    { modal: true },
    clearLabel,
  );
  if (choice !== clearLabel) return undefined;

  await vscode.workspace.fs.writeFile(uri, new Uint8Array(0));
  log.appendLine(
    t('[clear] cleared event log ({0} events, {1}): {2}', values.length, formatBytes(stat.size), uri.toString()),
  );
  return { uri, events: values.length, bytes: stat.size };
}
