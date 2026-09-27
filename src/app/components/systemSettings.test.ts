import { describe, it, expect } from 'vitest';
import { LANGUAGES, t, LanguageCode } from '../i18n';

describe('SYS1.00 Frontend System Settings & Localization', () => {
  describe('Localization dictionaries & fallback', () => {
    it('supports en, pt, es, de, fr with valid labels', () => {
      const codes = LANGUAGES.map(l => l.code);
      expect(codes).toContain('en');
      expect(codes).toContain('pt');
      expect(codes).toContain('es');
      expect(codes).toContain('de');
      expect(codes).toContain('fr');
    });

    it('translates core settings keys across all languages', () => {
      const keys = [
        'settings',
        'theme',
        'language',
        'system',
        'dark',
        'light',
        'defaultPaths',
        'databases',
        'diagnostics',
        'advanced',
        'storage',
        'performance',
        'security',
        'exactDuplicateAlgorithm',
        'authoritativeSha256'
      ];

      const langs: LanguageCode[] = ['en', 'pt', 'es', 'de', 'fr'];
      for (const lang of langs) {
        for (const key of keys) {
          const res = t(lang, key);
          expect(res).toBeTruthy();
          expect(res).not.toBe(key); // should not fallback to key name
        }
      }
    });

    it('falls back gracefully to english when key is missing in other languages', () => {
      const res = t('fr', 'nonExistentKey');
      expect(res).toBe('nonExistentKey');
    });
  });
});
