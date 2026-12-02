export interface RetentionOptions {
  maxEvents: number;
  maxAgeDays: number;
  maxBytes: number;
}

/** Keeps the newest `maxEvents` values. maxEvents <= 0 disables trimming. */
export function trimEvents<T>(values: T[], maxEvents: number): T[] {
  if (maxEvents <= 0 || values.length <= maxEvents) return values;
  return values.slice(values.length - maxEvents);
}

export function serializeEvents(values: unknown[]): string {
  if (values.length === 0) return '';
  return `${values.map((value) => JSON.stringify(value)).join('\n')}\n`;
}

export function isOlderThan(mtimeMs: number, nowMs: number, maxAgeDays: number): boolean {
  if (maxAgeDays <= 0) return false;
  return nowMs - mtimeMs > maxAgeDays * 24 * 60 * 60 * 1000;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
