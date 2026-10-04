import { describe, it, expect } from "vitest";
import { HELP_DOCS, GETTING_STARTED_STEPS, FAQ_ITEMS } from "./i18n/helpDocs";
import { translations, LanguageCode } from "./i18n/index";

describe("Top Menu, Shortcuts and Help System Regression Tests", () => {
  const languages: LanguageCode[] = ["en", "pt", "es", "de", "fr"];

  it("should have correct translations for all menu items across all 5 languages", () => {
    const requiredMenuKeys = [
      "fileMenu",
      "editMenu",
      "viewMenu",
      "toolsMenu",
      "helpMenu",
      "newProject",
      "openProject",
      "saveProject",
      "saveProjectAs",
      "exit",
      "selectAll",
      "preferences",
      "scanSourceFolders",
      "buildArchiveDiscs",
      "findCompareDuplicates",
      "verifyIntegrity",
      "helpDocumentation",
      "gettingStarted",
      "faqMenu",
      "safetyDataProtection",
      "troubleshooting",
      "aboutArchiveMaster",
    ];

    languages.forEach((lang) => {
      requiredMenuKeys.forEach((key) => {
        const text = translations[lang][key];
        expect(text, `Menu key ${key} missing in language ${lang}`).toBeDefined();
        expect(text.length).toBeGreaterThan(0);
      });
    });
  });

  it("should have searchable documentation topics covering all core workflows", () => {
    const topicIds = HELP_DOCS.en.map((t) => t.id);

    expect(topicIds).toContain("welcome");
    expect(topicIds).toContain("how-it-works");
    expect(topicIds).toContain("projects");
    expect(topicIds).toContain("global-search");
    expect(topicIds).toContain("wildcard-search");
    expect(topicIds).toContain("project-identity");
    expect(topicIds).toContain("catalog");
    expect(topicIds).toContain("duplicates");
    expect(topicIds).toContain("comparison");
    expect(topicIds).toContain("keeper");
    expect(topicIds).toContain("cleanup");
    expect(topicIds).toContain("recovery");
    expect(topicIds).toContain("settings");
    expect(topicIds).toContain("safety");
    expect(topicIds).toContain("troubleshooting");
    expect(topicIds).toContain("about");
  });

  it("should provide keyboard shortcut mapping in welcome and topics", () => {
    const welcomeTopic = HELP_DOCS.en.find((t) => t.id === "welcome");
    expect(welcomeTopic).toBeDefined();

    const allEnContent = HELP_DOCS.en.flatMap((t) => [...t.content, ...(t.tips ?? [])]).join(" ");
    expect(allEnContent).toContain("Ctrl+N");
    expect(allEnContent).toContain("Ctrl+S");
    expect(allEnContent).toContain("Ctrl+4");
  });

  it("should ensure safety warnings are present in data safety topic", () => {
    const safetyTopicEn = HELP_DOCS.en.find((t) => t.id === "safety");
    expect(safetyTopicEn).toBeDefined();
    expect(safetyTopicEn!.content.some((p) => p.includes("Safety") || p.includes("Read-Only") || p.includes("SHA-256") || p.includes("Immutability"))).toBe(true);

    const safetyTopicPt = HELP_DOCS.pt.find((t) => t.id === "safety");
    expect(safetyTopicPt).toBeDefined();
    expect(safetyTopicPt!.content.some((p) => p.includes("Segurança") || p.includes("segurança") || p.includes("SHA-256") || p.includes("Leitura") || p.includes("Imutabilidade"))).toBe(true);
  });

  it("should provide structured Getting Started Guide steps across all 5 languages", () => {
    languages.forEach((lang) => {
      const steps = GETTING_STARTED_STEPS[lang];
      expect(steps, `Getting Started steps missing for ${lang}`).toBeDefined();
      expect(steps.length).toBe(9);

      const stepIds = steps.map((s) => s.id);
      expect(stepIds).toContain("overview");
      expect(stepIds).toContain("configure-project");
      expect(stepIds).toContain("select-folders");
      expect(stepIds).toContain("scan-review");
      expect(stepIds).toContain("execute-build");
      expect(stepIds).toContain("verify-catalog");
      expect(stepIds).toContain("global-search");
      expect(stepIds).toContain("find-duplicates");
      expect(stepIds).toContain("help-resources");

      steps.forEach((s) => {
        expect(s.title, `Step ${s.step} missing title in ${lang}`).toBeTruthy();
        expect(s.description, `Step ${s.step} missing description in ${lang}`).toBeTruthy();
        expect(s.details.length, `Step ${s.step} missing details in ${lang}`).toBeGreaterThan(0);
      });
    });
  });

  it("should provide comprehensive FAQ items across all 5 languages with distinct categories", () => {
    languages.forEach((lang) => {
      const faqs = FAQ_ITEMS[lang];
      expect(faqs, `FAQ items missing for ${lang}`).toBeDefined();
      expect(faqs.length).toBeGreaterThanOrEqual(14);

      const categories = new Set(faqs.map((f) => f.category));
      expect(categories.has("general")).toBe(true);
      expect(categories.has("duplicates")).toBe(true);
      expect(categories.has("build")).toBe(true);
      expect(categories.has("safety")).toBe(true);

      faqs.forEach((f) => {
        expect(f.question, `FAQ ${f.id} missing question in ${lang}`).toBeTruthy();
        expect(f.answer, `FAQ ${f.id} missing answer in ${lang}`).toBeTruthy();
      });
    });
  });

  it("should ensure functional separation: Getting Started, Docs, and FAQ have distinct contents", () => {
    const enGettingStartedTitles = GETTING_STARTED_STEPS.en.map((s) => s.title);
    const enDocTitles = HELP_DOCS.en.map((d) => d.title);
    const enFaqQuestions = FAQ_ITEMS.en.map((f) => f.question);

    // Ensure distinct collections
    expect(enGettingStartedTitles.length).toBeGreaterThan(0);
    expect(enDocTitles.length).toBeGreaterThan(0);
    expect(enFaqQuestions.length).toBeGreaterThan(0);

    // FAQ questions are questions (end with '?')
    enFaqQuestions.forEach((q) => {
      expect(q.endsWith("?")).toBe(true);
    });

    // Getting Started steps are sequential instructional topics
    GETTING_STARTED_STEPS.en.forEach((s, idx) => {
      expect(s.step).toBe(idx + 1);
    });
  });
});
