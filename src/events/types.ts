export interface RawHookPayload {
  hook_event_name?: string;
  session_id?: string;
  cwd?: string;
  message?: string;
  tool_name?: string;
  notification_type?: string;
  [key: string]: unknown;
}

export interface AlertEvent {
  receivedAt: number;
  source: string;
  hookEventName: string;
  sessionId?: string;
  cwd?: string;
  message?: string;
  toolName?: string;
  notificationType?: string;
  raw: RawHookPayload;
}
