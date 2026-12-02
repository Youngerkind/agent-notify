import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import { t } from '../l10n';
import type { NotificationContent } from './format';

/**
 * Windows: renders a toast with a bundled PowerShell script (no third-party
 * dependency, no shell string interpolation — values are passed as argv).
 * Other platforms: falls back to a VS Code notification so the extension stays
 * usable when developing on macOS/Linux.
 */
export class Notifier {
  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly log: vscode.OutputChannel,
  ) {}

  async notify(content: NotificationContent, sound: boolean, appId: string): Promise<void> {
    if (process.platform !== 'win32') {
      await vscode.window.showInformationMessage(`${content.title} — ${content.body}`);
      return;
    }

    const script = vscode.Uri.joinPath(this.extensionUri, 'resources', 'toast.ps1').fsPath;
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      script,
      '-Title',
      content.title,
      '-Body',
      content.body,
      '-AppId',
      appId,
    ];
    if (sound) args.push('-Sound');

    await new Promise<void>((resolve) => {
      const child = spawn('powershell.exe', args, { windowsHide: true });
      let stderr = '';
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('error', (err) => {
        this.log.appendLine(t('[toast] failed to start PowerShell: {0}', String(err)));
        resolve();
      });
      child.on('close', (code) => {
        if (code !== 0) {
          this.log.appendLine(t('[toast] PowerShell exited with code {0}: {1}', String(code), stderr.trim()));
        }
        resolve();
      });
    });
  }
}
