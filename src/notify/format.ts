import type { AlertEvent } from '../events/types';

export interface NotificationContent {
  title: string;
  body: string;
}

export type Translator = (message: string, ...args: Array<string | number | boolean>) => string;

const identity: Translator = (message, ...args) =>
  message.replace(/\{(\d+)\}/g, (_match, index) => String(args[Number(index)] ?? ''));

const MAX_BODY = 140;

export function formatEvent(event: AlertEvent, t: Translator = identity): NotificationContent | undefined {
  const project = projectName(event.cwd);

  switch (event.hookEventName) {
    case 'Stop':
      return {
        title: t('Claude finished a task'),
        body: join(project, t('Waiting for your next instruction')),
      };
    case 'PermissionRequest':
      return {
        title: t('Claude needs permission'),
        body: join(
          event.toolName ? t('Tool: {0}', event.toolName) : t('A tool call is waiting for approval'),
          project,
        ),
      };
    case 'Elicitation':
      return {
        title: t('Claude needs your answer'),
        body: join(project, sanitize(event.message), t('Return to Claude to answer')),
      };
    case 'Notification':
      return {
        title: t('Claude notification'),
        body: sanitize(event.message) || join(project, t('Claude is waiting for your input')),
      };
    default:
      return undefined;
  }
}

function projectName(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  const trimmed = cwd.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]+/);
  return parts[parts.length - 1] || undefined;
}

function join(...parts: Array<string | undefined>): string {
  return parts.filter((p): p is string => Boolean(p && p.length > 0)).join(' · ');
}

function sanitize(message: string | undefined): string | undefined {
  if (!message) return undefined;
  const oneLine = message.replace(/\s+/g, ' ').trim();
  if (!oneLine) return undefined;
  return oneLine.length > MAX_BODY ? `${oneLine.slice(0, MAX_BODY - 1)}…` : oneLine;
}
