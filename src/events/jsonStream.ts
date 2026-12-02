/**
 * Splits a text stream into complete top-level JSON objects.
 *
 * Hook events are appended to the event file as concatenated JSON values. The
 * last value may still be partial when we read the file, so the caller keeps
 * `rest` and prepends it to the next chunk.
 *
 * Handles nested objects/arrays, escaped quotes and newlines inside strings.
 */
export interface SplitResult {
  values: unknown[];
  rest: string;
}

export function splitJsonObjects(text: string): SplitResult {
  const values: unknown[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
      continue;
    }

    if (ch === '}') {
      if (depth === 0) continue; // stray closing brace, ignore
      depth--;
      if (depth === 0 && start >= 0) {
        const slice = text.slice(start, i + 1);
        try {
          values.push(JSON.parse(slice));
        } catch {
          // Ignore malformed value, keep scanning.
        }
        start = -1;
      }
      continue;
    }
  }

  const rest = depth > 0 && start >= 0 ? text.slice(start) : '';
  return { values, rest };
}
