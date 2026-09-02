## IMPLEMENTATION 14.9-R0 STATUS — LIFECYCLE / RESUME / DUPLICATE RULE / UI HARDENING

| Item | Status | Notes |
|------|:------:|-------|
| False resume error root cause | FIXED | Output-path collision reused a FOREIGN interrupted state because resume eligibility ignored project identity. `evaluateResume` now binds `projectId`; `fs:buildTargetStatus` returns `stateProjectId`/`belongsToOtherProject` and only offers resumable when identity matches |
| Build-state ownership | PASS | `.archive-state.json` carries `projectId`+`projectName` alongside buildId/outputPath/plan/copied |
| New Project isolation | PASS | Foreign state → fresh suffixed `-01` folder; foreign state file left untouched (E2E s3) |
| Resume choice UI | PASS | Matching interrupted build now asks Continue Project / Start New Project / Cancel via the existing tri-state dialog (never silent) |
| Detailed source validation | PASS | Rejection now reports exact diff: "Source files changed since the build checkpoint (Changed: N. Missing: M. Added: K)." — safety NOT weakened |
| Automatic checkpoints | PASS | Atomic per-file batch checkpoints (every ≤25 files) + DISC/master-catalog phase boundaries + existing 3 s timer; SIGKILL at 18% left a valid 300-file checkpoint with projectId bound (E2E s1) |
| Idempotent resume | PASS | `copied` set skip + `.part` tolerance; resumed run completed 1365/1365 exactly once, `report.resumed=true`, state removed on success (E2E s2) |
| Detect Duplicates rule | FIXED | Exact-hash stage ran even when OFF (perceptual was already gated). Scan pipeline now gates BOTH stages behind `options.detectDuplicates`; OFF ⇒ engine work not performed, no groups produced/displayed |
| Duplicate config through resume | PASS | Config persisted in project rules; resumed build replays the plan created under that config |
| Generate Thumbnails layout | PASS | Own bordered sub-section below Capacity/Effective (`data-thumbnails-section`); checkbox+Quality grouped; margin/capacity block intact — locked by 3 new check-build-ui invariants |

---

