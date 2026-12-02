import * as vscode from 'vscode';

/** Resolves the configured event file inside a workspace folder (any scheme). */
export function eventFileUri(folder: vscode.WorkspaceFolder, eventFile: string): vscode.Uri | undefined {
  const parts = eventFile.replace(/\\/g, '/').split('/').filter((part) => part.length > 0);
  if (parts.length === 0) return undefined;
  return vscode.Uri.joinPath(folder.uri, ...parts);
}
