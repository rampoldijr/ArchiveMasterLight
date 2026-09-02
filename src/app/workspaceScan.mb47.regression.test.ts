// MB47 — Workspace Scan job continuity (source-lock regression).
// Verifies the scan is registered in the shared application job registry as a
// `workspace-scan` job, that navigation/unmount never auto-cancels it, and that
// the renderer can reconnect from the registry.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const main = readFileSync(join(__dirname, "..", "..", "electron", "main.cjs"), "utf8");
const app = readFileSync(join(__dirname, "App.tsx"), "utf8");

describe("MB47 — main registers workspace-scan in the shared job registry", () => {
  it("creates a workspace-scan job at scan:start (reuses analysisJobs, no second registry)", () => {
    expect(main).toMatch(/createJob\(\{ type: 'workspace-scan'/);
    expect(main).toMatch(/jobRegistry\.createJob/);
    expect(main).toMatch(/meta: \{ scanId, paths: targetPaths \}/);
  });

  it("routes scan progress into the job (status/phase/counters) and returns a jobId", () => {
    expect(main).toMatch(/jobRegistry\.update\(st\.jobId/);
    expect(main).toMatch(/return \{ scanId, jobId: scanJob\.id \};/);
  });

  it("persists completed/cancelled/failed workspace scans to scan history", () => {
    expect(main).toMatch(/scanHistoryStore\.add/);
    expect(main).toMatch(/type: 'workspace-scan'/);
    expect(main).toMatch(/status: jobStatus/);
  });
});

describe("MB47 — cancellation is explicit, never unmount-driven", () => {
  it("scan:cancel is the explicit cancellation path (no unmount coupling)", () => {
    expect(main).toMatch(/ipcMain\.handle\('scan:cancel'/);
    expect(main).toMatch(/state\.canceled = true/);
  });

  it("renderer cancel uses explicit IPC (not navigation)", () => {
    expect(app).toMatch(/cancelScan\(activeScanIdRef\.current\)/);
  });
});

describe("MB47 — App.tsx reconnects from the job registry", () => {
  it("queries jobs:list for workspace-scan and restores an active scan", () => {
    expect(app).toMatch(/listJobs\(\)/);
    expect(app).toMatch(/type === "workspace-scan"/);
    expect(app).toMatch(/activeScanIdRef\.current = scanId/);
  });

  it("restores a completed scan via scanId + loadScanPage without starting a second scan", () => {
    expect(app).toMatch(/loadScanPage\(scanId, 0, 250\)/);
    expect(app).toMatch(/setScanStatus\("complete"\)/);
  });

  it("never resurrects cancelled/failed jobs (only running/completed are considered)", () => {
    const reconnect = app.slice(app.indexOf("MB47: reconnect"), app.indexOf("MB47: reconnect") + 2200);
    expect(reconnect).not.toMatch(/status === "cancelled"/);
    expect(reconnect).toMatch(/status === "running"/);
    expect(reconnect).toMatch(/status === "completed"/);
  });

  it("keeps the onScanProgress subscription App-level (survives page navigation)", () => {
    expect(app).toMatch(/onScanProgress\(\(payload\)/);
  });
});

describe("MB47-B F1 — main-process single-active-workspace-scan guard", () => {
  it("scan:start rejects while a scan is active, BEFORE creating any job/scanId", () => {
    const startIdx = main.indexOf("ipcMain.handle('scan:start'");
    const createIdx = main.indexOf("createJob({ type: 'workspace-scan'");
    const guardIdx = main.indexOf("activeScans.size > 0");
    expect(startIdx).toBeGreaterThan(-1);
    expect(createIdx).toBeGreaterThan(-1);
    expect(guardIdx).toBeGreaterThan(-1);
    expect(guardIdx).toBeLessThan(createIdx); // guard runs BEFORE job creation
    expect(guardIdx).toBeLessThan(main.indexOf("const scanId ="));
    expect(main).toMatch(/A workspace scan is already running\./);
  });

  it("releases the guard on every terminal path (activeScans.delete on complete/cancel/error/close)", () => {
    const deleteCount = (main.match(/activeScans\.delete\(scanId\);/g) || []).length;
    expect(deleteCount).toBeGreaterThanOrEqual(5); // cancel(3) + complete + error + close
    // scan:close also clears the active entry so the UI close-before-restart flow works.
    expect(main).toMatch(/activeScans\.delete\(scanId\);\s*\n\s*if \(scanDatabases\.has\(scanId\)\)/);
  });
});