import * as vscode from 'vscode';
import { t } from './l10n';

export class StatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private enabled = true;
  private unread = false;
  private lastMessage = '';

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.item.command = 'agentNotify.toggle';
    this.render();
    this.item.show();
  }

  refresh(): void {
    this.render();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.render();
  }

  note(title: string): void {
    this.lastMessage = `${new Date().toLocaleTimeString()} · ${title}`;
    this.unread = true;
    this.render();
  }

  clearUnread(): void {
    if (!this.unread) return;
    this.unread = false;
    this.render();
  }

  dispose(): void {
    this.item.dispose();
  }

  private render(): void {
    if (!this.enabled) {
      this.item.text = '$(bell-slash) Agent Notify';
      this.item.tooltip = t('Agent Notify: disabled (click to enable)');
      return;
    }
    this.item.text = this.unread ? '$(bell-dot) Agent Notify' : '$(bell) Agent Notify';
    this.item.tooltip = this.lastMessage
      ? t('Agent Notify: last event {0}\nClick to disable notifications', this.lastMessage)
      : t('Agent Notify: enabled\nClick to disable notifications');
  }
}
