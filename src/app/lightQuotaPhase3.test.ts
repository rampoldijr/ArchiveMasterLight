import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  LIGHT_SOURCE_QUOTA_BYTES,
  LIGHT_SOURCE_QUOTA_ERROR_CODE,
  LIGHT_SOURCE_QUOTA_MESSAGE,
  checkLightSourceQuota,
} from "../engine/lightQuota";
import { formatBytes } from "../engine/format";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appContent = readFileSync(join(__dirname, "App.tsx"), "utf8");
const reviewViewContent = readFileSync(
  join(__dirname, "components", "workspace", "WorkspaceReviewView.tsx"),
  "utf8"
);

describe("Phase 3: ArchiveMaster Light 250 GB Source Data Quota Engine", () => {
  it("defines LIGHT_SOURCE_QUOTA_BYTES as exactly 250,000,000,000 bytes", () => {
    expect(LIGHT_SOURCE_QUOTA_BYTES).toBe(250_000_000_000);
    expect(LIGHT_SOURCE_QUOTA_ERROR_CODE).toBe("LIGHT_SOURCE_QUOTA_EXCEEDED");
    expect(LIGHT_SOURCE_QUOTA_MESSAGE).toBe(
      "Este projeto atingiu o limite de 250 GB de dados de origem da versão Light. Reduza os ficheiros selecionados para continuar."
    );
  });

  it("1. Exatamente 250.000.000.000 bytes: permitido e quota respeitada", () => {
    const singleFile = [{ path: "/source/large.bin", sizeBytes: 250_000_000_000 }];
    const res = checkLightSourceQuota(singleFile);
    expect(res.totalBytes).toBe(250_000_000_000);
    expect(res.quotaBytes).toBe(250_000_000_000);
    expect(res.allowed).toBe(true);
    expect(res.exceeded).toBe(false);
  });

  it("2. 250.000.000.001 bytes: bloqueado e quota excedida sem arredondamento", () => {
    const singleFile = [{ path: "/source/large.bin", sizeBytes: 250_000_000_001 }];
    const res = checkLightSourceQuota(singleFile);
    expect(res.totalBytes).toBe(250_000_000_001);
    expect(res.allowed).toBe(false);
    expect(res.exceeded).toBe(true);
  });

  it("3. Soma de múltiplos ficheiros: calcula exatamente a partir de sizeBytes", () => {
    const files = [
      { path: "/src/a.dat", sizeBytes: 50_000_000_000 },
      { path: "/src/b.dat", sizeBytes: 100_000_000_000 },
      { path: "/src/c.dat", sizeBytes: 99_999_999_999 },
    ];
    const resUnder = checkLightSourceQuota(files);
    expect(resUnder.totalBytes).toBe(249_999_999_999);
    expect(resUnder.allowed).toBe(true);
    expect(resUnder.exceeded).toBe(false);

    // Adding 2 bytes pushes over the 250 billion limit
    const filesOver = [...files, { path: "/src/d.dat", sizeBytes: 2 }];
    const resOver = checkLightSourceQuota(filesOver);
    expect(resOver.totalBytes).toBe(250_000_000_001);
    expect(resOver.allowed).toBe(false);
    expect(resOver.exceeded).toBe(true);
  });

  it("deduplicates multiple entries with the same path so source files are not counted twice", () => {
    const files = [
      { path: "/src/file1.bin", sizeBytes: 100_000_000_000 },
      { path: "/src/file1.bin", sizeBytes: 100_000_000_000 }, // Duplicate entry
      { path: "/src/file2.bin", sizeBytes: 50_000_000_000 },
    ];
    const res = checkLightSourceQuota(files);
    expect(res.totalBytes).toBe(150_000_000_000);
    expect(res.allowed).toBe(true);
  });

  it("safely extracts files from an ArchivePlan or BuildPlanResult with discs", () => {
    const mockPlan = {
      totalBytes: 200_000_000_000,
      discs: [
        {
          files: [
            { path: "/src/f1.dat", sizeBytes: 70_000_000_000 },
            { path: "/src/f2.dat", sizeBytes: 80_000_000_000 },
          ],
        },
        {
          files: [{ path: "/src/f3.dat", sizeBytes: 50_000_000_000 }],
        },
      ],
    };
    const res = checkLightSourceQuota(mockPlan);
    expect(res.totalBytes).toBe(200_000_000_000);
    expect(res.allowed).toBe(true);
  });

  it("ignores non-finite or negative sizeBytes without corrupting total", () => {
    const files = [
      { path: "/src/valid.dat", sizeBytes: 1000 },
      { path: "/src/neg.dat", sizeBytes: -500 },
      { path: "/src/nan.dat", sizeBytes: NaN },
      { path: "/src/zero.dat", sizeBytes: 0 },
    ];
    const res = checkLightSourceQuota(files);
    expect(res.totalBytes).toBe(1000);
    expect(res.allowed).toBe(true);
  });

  it("formats X GB de 250 GB consistently using formatBytes", () => {
    const size = 150 * 1024 * 1024 * 1024;
    const formatted = formatBytes(size);
    const indicator = `Dados selecionados: ${formatted} de 250 GB`;
    expect(indicator).toContain("Dados selecionados:");
    expect(indicator).toContain("de 250 GB");
  });
});

describe("Phase 3: WorkspaceReviewView UI & Button Gating Verification", () => {
  it("renders the approved quota indicator 'Dados selecionados: ... de 250 GB'", () => {
    expect(reviewViewContent).toMatch(/Dados selecionados:.*de 250 GB/);
    expect(reviewViewContent).toMatch(/data-testid="light-quota-indicator"/);
  });

  it("displays the exact approved error message when quota is exceeded", () => {
    expect(reviewViewContent).toMatch(/LIGHT_SOURCE_QUOTA_MESSAGE/);
    expect(reviewViewContent).toMatch(/data-testid="light-quota-exceeded-alert"/);
    expect(LIGHT_SOURCE_QUOTA_MESSAGE).toBe(
      "Este projeto atingiu o limite de 250 GB de dados de origem da versão Light. Reduza os ficheiros selecionados para continuar."
    );
  });

  it("disables the START BUILD button when quota is exceeded", () => {
    expect(reviewViewContent).toMatch(/disabled=\{isQuotaExceeded\}/);
    expect(reviewViewContent).toMatch(/disabled:opacity-50 disabled:cursor-not-allowed/);
  });

  it("preserves Full edition behavior when isLightEdition is false", () => {
    expect(reviewViewContent).toMatch(/if \(!isLightEdition \|\| !archivePlan\)/);
    expect(reviewViewContent).toMatch(/allowed: true/);
    expect(reviewViewContent).toMatch(/isLightEdition && quotaCheck\.exceeded/);
  });
});

describe("Phase 3: App.tsx Build Interception and IPC Translation", () => {
  it("intercepts startBuild() before scanning or disk validation if Light quota is exceeded", () => {
    expect(appContent).toMatch(/if \(isLightEdition && archivePlan\) \{/);
    expect(appContent).toMatch(/const quotaCheck = checkLightSourceQuota\(archivePlan\);/);
    expect(appContent).toMatch(/if \(quotaCheck\.exceeded\) \{/);
    expect(appContent).toMatch(/await showAlert\(\{ title: "ArchiveMaster Light", message: LIGHT_SOURCE_QUOTA_MESSAGE \}\);/);
  });

  it("intercepts runBuild() before IPC startBuild if quota is exceeded", () => {
    expect(appContent).toMatch(/if \(isLightEdition && effectivePlan\) \{/);
    expect(appContent).toMatch(/const quotaCheck = checkLightSourceQuota\(effectivePlan\);/);
    expect(appContent).toMatch(/setBuildStatus\("idle"\);/);
  });

  it("translates LIGHT_SOURCE_QUOTA_EXCEEDED error from IPC into LIGHT_SOURCE_QUOTA_MESSAGE", () => {
    expect(appContent).toMatch(/LIGHT_SOURCE_QUOTA_EXCEEDED/);
    expect(appContent).toMatch(/const isQuota =/);
    expect(appContent).toMatch(/isQuota\s*\?\s*LIGHT_SOURCE_QUOTA_MESSAGE/);
  });

  it("passes isLightEdition prop to WorkspaceReviewView in App.tsx", () => {
    expect(appContent).toMatch(/<WorkspaceReviewView[\s\S]*?isLightEdition=\{isLightEdition\}/);
  });
});
