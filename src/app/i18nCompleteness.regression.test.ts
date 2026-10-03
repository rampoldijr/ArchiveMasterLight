import { describe, it, expect } from "vitest";
import { translations, t, LanguageCode } from "./i18n/index";
import { HELP_DOCS } from "./i18n/helpDocs";

describe("i18n Completeness and Consistency Regression", () => {
  const languages: LanguageCode[] = ["en", "pt", "es", "de", "fr"];
  const enKeys = Object.keys(translations.en);

  it("should have all 5 supported languages defined in translations", () => {
    languages.forEach((lang) => {
      expect(translations[lang]).toBeDefined();
      expect(typeof translations[lang]).toBe("object");
    });
  });

  it("should contain all English keys in every translated language", () => {
    languages.forEach((lang) => {
      if (lang === "en") return;
      const langKeys = Object.keys(translations[lang]);
      const missingKeys = enKeys.filter((key) => !(key in translations[lang]));
      
      expect(missingKeys, `Language ${lang} is missing keys: ${missingKeys.join(", ")}`).toEqual([]);
      expect(langKeys.length).toBeGreaterThanOrEqual(enKeys.length);
    });
  });

  it("should not return empty string for any translation key in any language", () => {
    languages.forEach((lang) => {
      enKeys.forEach((key) => {
        const val = translations[lang][key];
        expect(val, `Empty value for key "${key}" in language "${lang}"`).toBeTruthy();
        expect(typeof val).toBe("string");
        expect(val.trim().length).toBeGreaterThan(0);
      });
    });
  });

  it("t() helper should return translation or fallback gracefully without crash", () => {
    expect(t("en", "fileMenu")).toBe("File");
    expect(t("pt", "fileMenu")).toBe("Arquivo");
    expect(t("de", "newProject")).toBe("Neues Projekt");
    expect(t("fr", "helpTitle")).toBe("Aide et Documentation du Produit");
    
    // Non-existent key should return key itself
    expect(t("en", "non.existent.key.xyz")).toBe("non.existent.key.xyz");
  });

  it("HELP_DOCS should contain comprehensive topics across all 5 languages", () => {
    languages.forEach((lang) => {
      const docs = HELP_DOCS[lang];
      expect(docs, `Missing help docs for ${lang}`).toBeDefined();
      expect(docs.length).toBeGreaterThanOrEqual(10);

      const topicIds = docs.map((d) => d.id);
      expect(topicIds).toContain("welcome");
      expect(topicIds).toContain("how-it-works");
      expect(topicIds).toContain("projects");
      expect(topicIds).toContain("duplicates");
      expect(topicIds).toContain("comparison");
      expect(topicIds).toContain("keeper");
      expect(topicIds).toContain("cleanup");
      expect(topicIds).toContain("recovery");
      expect(topicIds).toContain("settings");
      expect(topicIds).toContain("safety");
      expect(topicIds).toContain("troubleshooting");
      expect(topicIds).toContain("about");

      docs.forEach((topic) => {
        expect(topic.title, `Topic ${topic.id} missing title in ${lang}`).toBeTruthy();
        expect(topic.summary, `Topic ${topic.id} missing summary in ${lang}`).toBeTruthy();
        expect(topic.content.length, `Topic ${topic.id} has no content in ${lang}`).toBeGreaterThan(0);
      });
    });
  });
});
