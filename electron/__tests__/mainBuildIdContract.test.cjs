// AM-OPENCODE-009 regression — build:start must always yield a non-null buildId.
//
// Root cause (proven live): in the normal UI flow the plan resolves from
// planDatabases (line `let plan = options.plan || (planId ? planDatabases.get(planId) : null)`),
// so the `if (!plan)` fresh-build block that assigns `buildId` was skipped.
// buildId therefore stayed null, `activeBuilds.set(null, active)` was registered,
// and the renderer stored `activeBuildIdRef.current = null`. The renderer guards
// `if (activeBuildIdRef.current && window.archiveMaster?.pauseBuild)` then never
// invoked build:pause / build:cancel / build:saveProgress — Pause/Cancel/Save were
// UI-only and physical copying continued after Cancel.
//
// This source-contract test pins the structural guarantee: before the active build
// is registered there MUST be a branch that assigns a non-null buildId when one is
// missing (either restored from the persisted state or freshly generated).
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');

describe('build:start handler buildId contract (AM-OPENCODE-009)', () => {
  const startIdx = mainSource.indexOf("ipcMain.handle('build:start'");
  const cancelIdx = mainSource.indexOf("ipcMain.handle('build:cancel'");
  const block = startIdx >= 0 && cancelIdx > startIdx ? mainSource.slice(startIdx, cancelIdx) : '';

  it('build:start handler is present and assigns a non-null buildId before registering the active build', () => {
    assert.ok(startIdx >= 0, 'build:start handler must exist');
    assert.ok(block.includes('let buildId = null;'), 'buildId must be declared');
    assert.ok(block.includes('activeBuilds.set(buildId, active)'), 'active build must be registered');
    const guard = block.indexOf('if (!buildId)');
    const setIdx = block.indexOf('activeBuilds.set(buildId, active)');
    assert.ok(guard >= 0, 'a `if (!buildId)` guarantee must exist (resume-restored or freshly generated)');
    assert.ok(setIdx > guard, 'buildId guarantee must run BEFORE activeBuilds.set(buildId, active)');
    assert.ok(/build_/.test(block), 'fresh buildId must be generated as build_<random>');
  });
});