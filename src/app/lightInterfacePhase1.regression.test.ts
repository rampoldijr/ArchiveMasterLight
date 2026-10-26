// ArchiveMaster Light Phase 1 — UI Simplification & Remote Independence Regression Tests
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(__dirname, "App.tsx"), "utf8");
const reviewView = readFileSync(join(__dirname, "components", "workspace", "WorkspaceReviewView.tsx"), "utf8");
const buildDash = readFileSync(join(__dirname, "components", "workspace", "WorkspaceBuildDashboard.tsx"), "utf8");
const completedView = readFileSync(join(__dirname, "components", "workspace", "WorkspaceCompletedView.tsx"), "utf8");
const settingsPage = readFileSync(join(__dirname, "components", "SettingsPage.tsx"), "utf8");
const helpPage = readFileSync(join(__dirname, "components", "HelpPage.tsx"), "utf8");
const mainProcess = readFileSync(join(__dirname, "..", "..", "electron", "main.cjs"), "utf8");
const buildEngine = readFileSync(join(__dirname, "..", "..", "electron", "buildExecution.cjs"), "utf8");
const buildState = readFileSync(join(__dirname, "..", "..", "electron", "buildState.cjs"), "utf8");
const recoveryEngine = readFileSync(join(__dirname, "..", "..", "electron", "recoveryEngine.cjs"), "utf8");
const fontsCss = readFileSync(join(__dirname, "..", "styles", "fonts.css"), "utf8");
const themeCss = readFileSync(join(__dirname, "..", "styles", "theme.css"), "utf8");
const indexHtml = readFileSync(join(__dirname, "..", "..", "index.html"), "utf8");

describe("Light Interface Phase 1 — Navigation & Menus Simplification", () => {
  it("navGroups in App.tsx exposes only workspace, settings, and help (hides duplicates, search, reports, recovery)", () => {
    const navMatch = app.match(/const navGroups:[^=]*=\s*\[([\s\S]*?)\];/);
    expect(navMatch).not.toBeNull();
    const navContent = navMatch![1];

    expect(navContent).not.toContain('"find-duplicates"');
    expect(navContent).not.toContain('"recovery"');
    expect(navContent).not.toContain('"search"');
    expect(navContent).not.toContain('"reports"');

    expect(navContent).toContain('"workspace"');
    expect(navContent).toContain('"settings"');
    expect(navContent).toContain('"help"');
  });

  it("FILE_MENU_ITEMS does not expose Save, Save As, Open, or Recent Projects", () => {
    const fileMenuMatch = app.match(/const FILE_MENU_ITEMS:[^=]*=\s*\[([\s\S]*?)\];/);
    expect(fileMenuMatch).not.toBeNull();
    const fileMenuContent = fileMenuMatch![1];

    expect(fileMenuContent).not.toContain('"Open Project"');
    expect(fileMenuContent).not.toContain('"Save Project"');
    expect(fileMenuContent).not.toContain('"Save Project As..."');
    expect(fileMenuContent).not.toContain('"Recent Projects"');

    expect(fileMenuContent).toContain('"New Project"');
    expect(fileMenuContent).toContain('"Exit"');
  });

  it("keyboard shortcuts do not register accelerators for Save, Open, or hidden pages (2-8)", () => {
    const shortcutsMatch = app.match(/const shortcuts:\s*Record<string,\s*\(\)\s*=>\s*void>\s*=\s*\{([\s\S]*?)\};/);
    expect(shortcutsMatch).not.toBeNull();
    const shortcutsContent = shortcutsMatch![1];

    expect(shortcutsContent).not.toContain('"o":');
    expect(shortcutsContent).not.toContain('"s":');
    expect(shortcutsContent).not.toContain('"S":');
    expect(shortcutsContent).not.toContain('"2":');
    expect(shortcutsContent).not.toContain('"3":');
    expect(shortcutsContent).not.toContain('"4":');
    expect(shortcutsContent).not.toContain('"5":');
    expect(shortcutsContent).not.toContain('"6":');
    expect(shortcutsContent).not.toContain('"7":');
    expect(shortcutsContent).not.toContain('"8":');

    expect(shortcutsContent).toContain('"n":');
    expect(shortcutsContent).toContain('"1":');
    expect(shortcutsContent).toContain('"l":');
    expect(shortcutsContent).toContain('","');
  });

  it("View and Tools menus do not expose links to advanced or hidden features", () => {
    const viewMenuMatch = app.match(/\{\/\* View Menu \*\/\}[\s\S]*?\{\/\* Tools Menu \*\/\}/);
    expect(viewMenuMatch).not.toBeNull();
    expect(viewMenuMatch![0]).not.toContain('setActivePage("find-duplicates")');
    expect(viewMenuMatch![0]).not.toContain('setActivePage("catalog")');
    expect(viewMenuMatch![0]).not.toContain('setActivePage("search")');
    expect(viewMenuMatch![0]).not.toContain('setActivePage("history")');
    expect(viewMenuMatch![0]).not.toContain('setActivePage("recovery")');

    const toolsMenuMatch = app.match(/\{\/\* Tools Menu \*\/\}[\s\S]*?\{\/\* Help Menu \*\/\}/);
    expect(toolsMenuMatch).not.toBeNull();
    expect(toolsMenuMatch![0]).not.toContain('findCompareDuplicates');
  });

  it("Edit, View, and Tools menus are guarded behind !isLightEdition in App.tsx", () => {
    expect(app).toMatch(/\{!isLightEdition\s*&&\s*\(\s*<>[\s\S]*?\{\/\* Edit Menu \*\/\}[\s\S]*?\{\/\* View Menu \*\/\}[\s\S]*?\{\/\* Tools Menu \*\/\}[\s\S]*?<\/>\s*\)\}/);
  });
});

describe("Light Interface Phase 1 — Cancel Presentation & Non-Resumability", () => {
  it("Cancel dialog communicates permanent termination and does not present 'Save Project & Close'", () => {
    const cancelDialogMatch = app.match(/\{\/\* ─── Cancel Build Dialog ─── \*\/\}[\s\S]*?<\/Dialog>/);
    expect(cancelDialogMatch).not.toBeNull();
    expect(cancelDialogMatch![0]).toContain("Cancel Archive Project?");
    expect(cancelDialogMatch![0]).toContain("Cancelling permanently terminates the project. It cannot be resumed later.");
    expect(cancelDialogMatch![0]).toContain("Continue Execution");
    expect(cancelDialogMatch![0]).toContain("Cancel Definitely");
    expect(cancelDialogMatch![0]).not.toContain("Save Project & Close");
  });
});

describe("Light Interface Phase 1 — Workspace Action Button Suppression", () => {
  it("WorkspaceReviewView conditionally renders Save Project and App.tsx omits it", () => {
    expect(reviewView).toContain("{onSaveProject && (");
    expect(app).not.toMatch(/onSaveProject=\{[^}]*saveProject[^}]*\}/);
  });

  it("WorkspaceBuildDashboard conditionally renders Save Project and App.tsx omits it", () => {
    expect(buildDash).toContain("{onSave && (");
    expect(app).not.toMatch(/onSave=\{[^}]*saveCurrentOperation[^}]*\}/);
  });

  it("WorkspaceCompletedView conditionally renders Global Search and Reports and App.tsx omits them", () => {
    expect(completedView).toContain("{onOpenGlobalSearch && (");
    expect(completedView).toContain("{onOpenReports && (");
    expect(app).not.toContain("onOpenGlobalSearch={");
    expect(app).not.toContain("onOpenReports={");
  });
});

describe("Light Interface Phase 1 — Settings & Help Surface", () => {
  it("App.tsx forwards lightEdition prop to Settings component", () => {
    const settingsInvocationMatch = app.match(/<SettingsPageComponent[\s\S]*?\/>/);
    expect(settingsInvocationMatch).not.toBeNull();
    expect(settingsInvocationMatch![0]).toMatch(/\blightEdition\b/);
  });

  it("SettingsPage supports full edition by default with lightEdition = false", () => {
    expect(settingsPage).toMatch(/interface\s+SettingsPageProps\s*\{[\s\S]*?lightEdition\?:\s*boolean;/);
    expect(settingsPage).toMatch(/export\s+function\s+SettingsPage\s*\([\s\S]*?lightEdition\s*=\s*false[\s\S]*?\)/);
  });

  it("SettingsPage conditionally hides Default Paths behind !lightEdition", () => {
    const defaultPathsMatch = settingsPage.match(
      /\{\/\*\s*2\.\s*Default Paths[^*]*\*\/\}\s*\{!lightEdition\s*&&\s*\([\s\S]*?\{t\(language,\s*"defaultPaths"\)\}[\s\S]*?\n\s*\}\)/
    );
    expect(defaultPathsMatch).not.toBeNull();
  });

  it("SettingsPage conditionally hides Project Databases Registry behind !lightEdition", () => {
    const registrySectionMatch = settingsPage.match(
      /\{\/\*\s*3\.\s*Project Databases Registry[^*]*\*\/\}\s*\{!lightEdition\s*&&\s*\([\s\S]*?\{t\(language,\s*"databases"\)\}[\s\S]*?\n\s*\)\}/
    );
    expect(registrySectionMatch).not.toBeNull();
    const allDbMatches = [...settingsPage.matchAll(/\{t\(language,\s*"databases"\)\}/g)];
    expect(allDbMatches.length).toBe(1);
  });

  it("SettingsPage conditionally hides Diagnostics & Error History behind !lightEdition", () => {
    const diagnosticsSectionMatch = settingsPage.match(
      /\{\/\*\s*4\.\s*Diagnostics & Error History[^*]*\*\/\}\s*\{!lightEdition\s*&&\s*\([\s\S]*?\{t\(language,\s*"diagnostics"\)\}[\s\S]*?\n\s*\)\}/
    );
    expect(diagnosticsSectionMatch).not.toBeNull();
    const allDiagMatches = [...settingsPage.matchAll(/\{t\(language,\s*"diagnostics"\)\}/g)];
    expect(allDiagMatches.length).toBe(1);
  });

  it("SettingsPage conditionally hides Auto-Save Project and Auto-Save Interval behind !lightEdition", () => {
    const autoSaveMatch = settingsPage.match(
      /\{\/\*\s*Auto-Save\s*\*\/\}[\s\S]*?\{!lightEdition\s*&&\s*\(\s*<>[\s\S]*?Auto-Save Project[\s\S]*?Auto-Save Interval[\s\S]*?<\/>\s*\)\}/
    );
    expect(autoSaveMatch).not.toBeNull();
    const autoSaveOccurrences = [...settingsPage.matchAll(/Auto-Save Project/g)];
    expect(autoSaveOccurrences.length).toBe(1);
  });

  it("Light Help filters full-edition guides and permits navigation only back to Workspace", () => {
    expect(helpPage).toContain('section.id === "how-it-works"');
    expect(helpPage).toContain('"faq-readonly"');
    expect(helpPage).toContain('"faq-dest-exhaustion"');
    expect(app).toContain('if (p === "workspace") setActivePage("workspace")');
    expect(app).toContain("lightEdition");
  });

  it("keeps the Workspace entry point and internal persistence/copy services present", () => {
    expect(app).toContain('useState<Page>("workspace")');
    expect(mainProcess).toContain("project:writeFile");
    expect(mainProcess).toContain("build:saveProgress");
    expect(mainProcess).toContain("persistence:");
    expect(buildEngine).toContain("writeState");
    expect(buildState.length).toBeGreaterThan(0);
    expect(recoveryEngine.length).toBeGreaterThan(0);
  });
});

describe("Light Interface Phase 1 — Remote Independence & Offline Styling", () => {
  it("fonts.css and theme.css contain zero external web font or stylesheet URLs", () => {
    expect(fontsCss).not.toMatch(/https?:\/\//);
    expect(fontsCss).not.toMatch(/@import/);
    expect(themeCss).not.toContain("fonts.googleapis.com");
    expect(themeCss).not.toContain("fonts.gstatic.com");
    expect(themeCss).toMatch(/font-family:\s*'Segoe UI Variable', 'Segoe UI', system-ui, -apple-system, sans-serif;/);
    expect(indexHtml).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
    expect(indexHtml).not.toMatch(/<link[^>]+href=["']https?:\/\//i);
  });
});

describe("Light Interface — ArchiveMaster Light 1.0 Branding & Help Simplification", () => {
  it("Top Bar branding and window title show ArchiveMaster Light 1.0", () => {
    expect(app).toContain('{isLightEdition ? "ArchiveMaster Light 1.0" : "ArchiveMaster"}');
    expect(app).toContain('document.title = isLightEdition ? "ArchiveMaster Light 1.0" : "ArchiveMaster"');
    expect(mainProcess).toContain("title: 'ArchiveMaster Light 1.0'");
    expect(indexHtml).toContain("<title>ArchiveMaster Light 1.0</title>");
  });

  it("AboutModal supports lightEdition and displays ArchiveMaster Light 1.0 and 250 GB quota", () => {
    const aboutModal = readFileSync(join(__dirname, "components", "AboutModal.tsx"), "utf8");
    expect(aboutModal).toContain("ArchiveMaster Light 1.0");
    expect(aboutModal).toContain("250 GB per project");
    expect(app).toContain("<AboutModal open={aboutOpen} onOpenChange={setAboutOpen} language={language} lightEdition={isLightEdition} />");
  });

  it("Help documentation reflects Light 1.0 and omits Pro features", () => {
    expect(helpPage).toContain('lightAllowedIds = ["welcome", "how-it-works", "safety", "troubleshooting", "about"]');
    expect(helpPage).toContain("faq-light-pause-resume");
    expect(helpPage).toContain("faq-light-quota");
    expect(helpPage).toContain("ArchiveMaster Light 1.0 Documentation");
  });
});
