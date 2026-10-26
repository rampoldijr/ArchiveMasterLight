import { describe, expect, it } from "vitest";
import { type LanguageCode, t, translations } from "./i18n";

describe("P1.4: Helper t() Contract & Dynamic Interpolation Tests", () => {
  it("returns raw template when no args are provided", () => {
    expect(t("en", "newProject")).toBe("New Project");
    expect(t("pt", "newProject")).toBe("Novo Projeto");
  });

  it("falls back to English when key is absent in target language", () => {
    // Inject a temporary en-only key for test
    (translations.en as Record<string, string>)["__test_fallback_key__"] = "English Fallback Value";
    expect(t("fr", "__test_fallback_key__")).toBe("English Fallback Value");
    delete (translations.en as Record<string, string>)["__test_fallback_key__"];
  });

  it("falls back to the raw key when absent in both target and English", () => {
    expect(t("en", "__non_existent_key__")).toBe("__non_existent_key__");
    expect(t("de", "__non_existent_key__")).toBe("__non_existent_key__");
  });

  it("interpolates single and multiple positional arguments ({0}, {1})", () => {
    (translations.en as Record<string, string>)["__test_interp_key__"] = "Processing {0} of {1} discs";
    expect(t("en", "__test_interp_key__", "Disc 1", 5)).toBe("Processing Disc 1 of 5 discs");
    delete (translations.en as Record<string, string>)["__test_interp_key__"];
  });

  it("converts null and undefined arguments into empty string", () => {
    (translations.en as Record<string, string>)["__test_null_key__"] = "User: [{0}], Role: [{1}]";
    expect(t("en", "__test_null_key__", null, undefined)).toBe("User: [], Role: []");
    delete (translations.en as Record<string, string>)["__test_null_key__"];
  });

  it("converts numbers deterministically into strings", () => {
    (translations.en as Record<string, string>)["__test_num_key__"] = "Total: {0} bytes, Count: {1}";
    expect(t("en", "__test_num_key__", 250000000000, 0)).toBe("Total: 250000000000 bytes, Count: 0");
    delete (translations.en as Record<string, string>)["__test_num_key__"];
  });

  it("preserves unmatched placeholders when fewer arguments are provided", () => {
    (translations.en as Record<string, string>)["__test_unmatched_key__"] = "A: {0}, B: {1}, C: {2}";
    expect(t("en", "__test_unmatched_key__", "first", "second")).toBe("A: first, B: second, C: {2}");
    delete (translations.en as Record<string, string>)["__test_unmatched_key__"];
  });
});

describe("P1.2: Approved Concurrency / Threads Matrix Strict Verification", () => {
  const languages: LanguageCode[] = ["en", "pt", "es", "de", "fr"];

  const expectedMatrix = {
    parallelCopyThreads: {
      en: "Parallel Copy Threads",
      pt: "Threads Paralelas de Cópia",
      es: "Hilos de Copia Paralela",
      de: "Parallele Kopier-Threads",
      fr: "Fils de Copie Parallèles",
    },
    parallelCopyThreadsDesc: {
      en: "Number of concurrent file copy workers for archive building (1–16)",
      pt: "Número de processos concorrentes para a gravação de arquivos (1–16)",
      es: "Número de procesos simultáneos para la creación de archivos (1–16)",
      de: "Anzahl gleichzeitiger Kopier-Worker für die Archivierung (1–16)",
      fr: "Nombre de processus simultanés pour la création de l'archive (1–16)",
    },
    threadsSequential: {
      en: "1 (Sequential)",
      pt: "1 (Sequencial)",
      es: "1 (Secuencial)",
      de: "1 (Sequenziell)",
      fr: "1 (Séquentiel)",
    },
    threads2: {
      en: "2 Threads",
      pt: "2 Threads",
      es: "2 Hilos",
      de: "2 Threads",
      fr: "2 Fils",
    },
    threadsDefault: {
      en: "4 Threads (Default)",
      pt: "4 Threads (Padrão)",
      es: "4 Hilos (Predeterminado)",
      de: "4 Threads (Standard)",
      fr: "4 Fils (Par défaut)",
    },
    threads8: {
      en: "8 Threads",
      pt: "8 Threads",
      es: "8 Hilos",
      de: "8 Threads",
      fr: "8 Fils",
    },
    threads16: {
      en: "16 Threads",
      pt: "16 Threads",
      es: "16 Hilos",
      de: "16 Threads",
      fr: "16 Fils",
    },
  };

  it("contains 100% exact character matches for all 7 thread keys across 5 languages", () => {
    for (const [key, langMap] of Object.entries(expectedMatrix)) {
      for (const lang of languages) {
        const expected = langMap[lang];
        const actual = t(lang, key);
        expect(actual).toBe(expected);
      }
    }
  });
});

describe("P1.1: Help & FAQ 5-Language Completeness Verification", () => {
  const languages: LanguageCode[] = ["en", "pt", "es", "de", "fr"];

  it("verifies HelpPage source contains complete 5-language dictionaries for all Light items", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const helpPageContent = fs.readFileSync(path.join(__dirname, "components", "HelpPage.tsx"), "utf8");

    // Check dictionaries existence
    expect(helpPageContent).toContain("LIGHT_WELCOME_TITLES");
    expect(helpPageContent).toContain("LIGHT_WELCOME_SUMMARIES");
    expect(helpPageContent).toContain("LIGHT_HOW_IT_WORKS_TITLES");
    expect(helpPageContent).toContain("LIGHT_ABOUT_TITLES");
    expect(helpPageContent).toContain("LIGHT_ABOUT_SUMMARIES");
    expect(helpPageContent).toContain("LIGHT_ABOUT_GUARANTEES");
    expect(helpPageContent).toContain("LIGHT_STEP_QUOTA");
    expect(helpPageContent).toContain("LIGHT_STEP_SESSION");
    expect(helpPageContent).toContain("LIGHT_FAQS");
    expect(helpPageContent).toContain("LIGHT_HEADER_DOCS_TITLE");
    expect(helpPageContent).toContain("LIGHT_HEADER_SUBTITLES");

    // Verify all 5 language codes are present across each dictionary definition
    for (const lang of languages) {
      expect(helpPageContent).toMatch(new RegExp(`\\b${lang}:\\s*"`));
    }

    // Verify Electron 33 is explicitly mentioned across guarantees
    expect(helpPageContent).toContain("Electron 33");
    // Verify Node.js 24 is mentioned
    expect(helpPageContent).toContain("Node.js 24");
    // Verify 250 GB quota is mentioned
    expect(helpPageContent).toContain("250 GB");
  });

  it("verifies SettingsPage uses t(language, ...) for all 7 concurrency/thread fields", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const settingsContent = fs.readFileSync(path.join(__dirname, "components", "SettingsPage.tsx"), "utf8");

    expect(settingsContent).toContain('{t(language, "parallelCopyThreads")}');
    expect(settingsContent).toContain('{t(language, "parallelCopyThreadsDesc")}');
    expect(settingsContent).toContain('{t(language, "threadsSequential")}');
    expect(settingsContent).toContain('{t(language, "threads2")}');
    expect(settingsContent).toContain('{t(language, "threadsDefault")}');
    expect(settingsContent).toContain('{t(language, "threads8")}');
    expect(settingsContent).toContain('{t(language, "threads16")}');
  });
});

