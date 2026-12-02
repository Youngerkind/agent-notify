export type Language = 'en' | 'zh-cn';
export type Catalog = Record<string, string>;
export type TranslationArgs = Array<string | number | boolean>;

/** Resolve the language setting; anything not starting with "zh" falls back to English. */
export function normalizeLanguage(value: unknown): Language {
  return typeof value === 'string' && value.toLowerCase().startsWith('zh') ? 'zh-cn' : 'en';
}

/** Replace `{0}`, `{1}`, ... placeholders, leaving unknown indexes untouched. */
export function formatMessage(message: string, args: TranslationArgs): string {
  if (args.length === 0) return message;
  return message.replace(/\{(\d+)\}/g, (match, index: string) => {
    const value = args[Number(index)];
    return value === undefined ? match : String(value);
  });
}

/** Translate one message. Missing catalog entries fall back to the English source string. */
export function translate(message: string, args: TranslationArgs, language: Language, catalog: Catalog): string {
  const template = language === 'zh-cn' ? (catalog[message] ?? message) : message;
  return formatMessage(template, args);
}
