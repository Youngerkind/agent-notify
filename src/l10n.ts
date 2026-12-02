import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  normalizeLanguage,
  translate,
  type Catalog,
  type Language,
  type TranslationArgs,
} from './i18n';

let language: Language = 'en';
let catalog: Catalog = {};

/**
 * Loads the Chinese catalog once at activation. English uses the source strings
 * directly, so there is no English catalog file.
 */
export function initL10n(extensionPath: string, setting: string): void {
  setLanguage(setting);
  catalog = readCatalog(extensionPath);
}

export function setLanguage(setting: string): void {
  language = normalizeLanguage(setting);
}

export function getLanguage(): Language {
  return language;
}

/** Runtime translation: follows the extension setting instead of VS Code's display language. */
export function t(message: string, ...args: TranslationArgs): string {
  return translate(message, args, language, catalog);
}

function readCatalog(extensionPath: string): Catalog {
  try {
    const file = path.join(extensionPath, 'l10n', 'bundle.l10n.zh-cn.json');
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Catalog = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}
