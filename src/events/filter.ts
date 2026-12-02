import type { AlertEvent } from './types';

export interface FilterOptions {
  cooldownMs: number;
  notifyOnStop: boolean;
  notifyOnPermission: boolean;
  notifyOnNotification: boolean;
  notifyOnElicitation: boolean;
}

const FOLLOWUP_SUPPRESS_MS = 20000;
const PERMISSION_MESSAGE_WINDOW_MS = 5 * 60 * 1000;
const PERMISSION_MESSAGE = /needs your permission/i;

/**
 * Decides whether an event should surface as a notification.
 *
 * - Per-event toggles.
 * - Global cooldown.
 * - A PermissionRequest / Elicitation absorbs the Notification and Stop that
 *   arrive right after it for the same session (Claude emits "needs your
 *   permission" as a Notification too, and the turn ends immediately after
 *   Claude asks something), so the user gets one notification instead of two.
 */
export class EventFilter {
  private lastShownAt = Number.NEGATIVE_INFINITY;
  private readonly followUpUntil = new Map<string, number>();
  private readonly permissionRequestAt = new Map<string, number>();

  constructor(
    private options: FilterOptions,
    private readonly now: () => number = Date.now,
  ) {}

  setOptions(options: FilterOptions): void {
    this.options = options;
  }

  accept(event: AlertEvent): boolean {
    const at = this.now();

    switch (event.hookEventName) {
      case 'Stop':
        if (!this.options.notifyOnStop) return false;
        if (this.isFollowUp(event, at)) return false;
        break;
      case 'PermissionRequest':
        if (!this.options.notifyOnPermission) return false;
        this.markFollowUp(event, at);
        this.permissionRequestAt.set(event.sessionId ?? '', at);
        break;
      case 'Elicitation':
        if (!this.options.notifyOnElicitation) return false;
        this.markFollowUp(event, at);
        break;
      case 'Notification':
        if (!this.options.notifyOnNotification) return false;
        if (this.isFollowUp(event, at)) return false;
        if (
          PERMISSION_MESSAGE.test(event.message ?? '') &&
          at - (this.permissionRequestAt.get(event.sessionId ?? '') ?? Number.NEGATIVE_INFINITY) < PERMISSION_MESSAGE_WINDOW_MS
        ) {
          return false;
        }
        break;
      default:
        return false;
    }

    if (at - this.lastShownAt < this.options.cooldownMs) return false;
    this.lastShownAt = at;
    return true;
  }

  private isFollowUp(event: AlertEvent, at: number): boolean {
    return (this.followUpUntil.get(event.sessionId ?? '') ?? 0) > at;
  }

  private markFollowUp(event: AlertEvent, at: number): void {
    this.followUpUntil.set(event.sessionId ?? '', at + FOLLOWUP_SUPPRESS_MS);
    if (this.followUpUntil.size > 64) {
      for (const [session, until] of this.followUpUntil) {
        if (until <= at) this.followUpUntil.delete(session);
      }
    }
  }
}
