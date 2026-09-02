// Test-only IPC dialog stub. Active exclusively when ARCHIVEMASTER_E2E=1.
// Replaces ONLY native OS pickers with scripted answers read from
// %TEMP%/archivemaster-e2e/dialog-answers.json so Playwright can drive the
// real renderer/main flow deterministically. No other behavior is altered.
const { ipcMain, app } = require('electron');
const fs = require('fs');
const path = require('path');

const ANSWERS_PATH = path.join(app.getPath('temp'), 'archivemaster-e2e', 'dialog-answers.json');

function readAnswer(channel) {
  try {
    const raw = fs.readFileSync(ANSWERS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed[channel] || null;
  } catch {
    return null;
  }
}

function overrideChannel(channel) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, async () => {
    const answer = readAnswer(channel);
    if (!answer) return { canceled: true };
    return answer;
  });
}

function install() {
  const channels = ['project:saveDialog', 'project:openDialog', 'dialog:openDirectory', 'dialog:openDirectories', 'dialog:saveReport'];
  for (const channel of channels) overrideChannel(channel);
  // Test-only recovery bridge (MEGA BATCH 35): lets the E2E drive the real
  // main-process Recovery Service. Active exclusively under ARCHIVEMASTER_E2E=1;
  // it returns structured results only and is never present in production.
  const recoveryService = require('./recoveryService.cjs');
  ipcMain.handle('e2e:recovery', async (_event, payload) => {
    try {
      const svc = recoveryService.createRecoveryService();
      const { action, entry, candidatePath, candidatePaths } = payload || {};
      if (action === 'restoreItem') return await svc.restoreItem({ entry, candidatePath });
      if (action === 'restoreItems') return await svc.restoreItems({ entry, candidatePaths });
      if (action === 'getStatus') return await svc.getRecoveryStatus({ entry, candidatePath });
      return { ok: false, error: 'unknown e2e:recovery action' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'e2e:recovery failed' };
    }
  });
  console.log('[e2e-bridge] native dialog overrides installed');
}

module.exports = { install, ANSWERS_PATH };
