import * as vscode from 'vscode';

/**
 * Thin wrapper around VS Code's runtime localization. The source strings are
 * English; `l10n/bundle.l10n.<locale>.json` provides translations.
 */
export function t(message: string, ...args: Array<string | number | boolean>): string {
  return vscode.l10n.t(message, ...args);
}
