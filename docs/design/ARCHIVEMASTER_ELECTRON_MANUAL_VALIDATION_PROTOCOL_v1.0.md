# ARCHIVEMASTER — ELECTRON MANUAL VALIDATION PROTOCOL v1.0

**Document:** ARCHIVEMASTER_ELECTRON_MANUAL_VALIDATION_PROTOCOL_v1.0.md
**Purpose:** Deterministic manual test procedure for Windows development machine
**Date:** 2026-08-29

---

## 1. Environment Setup

### Prerequisites
- Windows 10/11
- Node.js 18+ installed
- npm or pnpm installed
- Git installed

### Setup Steps
```bash
cd C:\ronaldo-dev\ArchiveMaster
npm install
npm run dev:desktop
```

### Test Dataset
Location: `C:\ronaldo-dev\Arquivos para Teste\Geral`
- 1,625 files / 173 directories / ~3.4 GB
- Contains JPG, HEIC, PDF, video, and other file types

---

## 2. Test A — Manual Save During Build

### Setup
1. Launch ArchiveMaster
2. Create new project
3. Set source to `C:\ronaldo-dev\Arquivos para Teste\Geral`
4. Set destination to `C:\ronaldo-dev\Arquivos para Teste\Teste Realizado`
5. Scan Source
6. Start Build

### Actions
1. Wait for build to progress (at least 10%)
2. Click **Pause** in Current Operation
3. Click **Save** in Current Operation
4. Verify "Build progress saved" message appears in logs
5. Close ArchiveMaster completely
6. Reopen ArchiveMaster
7. Go to File → Open Project
8. Navigate to destination folder
9. Select the `.archive` file

### Expected Result
- Project opens with all configuration restored
- Application recognizes interrupted build
- Resume prompt appears (Continue Project / Start New Project / Cancel)
- Source and destination are validated
- Build can resume from checkpoint

### Failure Condition
- Project does not open
- Configuration is lost
- No resume prompt appears
- Resume fails with error

### Evidence to Capture
- Screenshot of save confirmation
- Screenshot of reopen state
- Screenshot of resume prompt

---

## 3. Test B — Auto-Save

### Setup
1. Launch ArchiveMaster
2. Go to Settings
3. Enable Auto-save (default: enabled)
4. Set interval to 1 minute (for testing)
5. Create new project and start Build

### Actions
1. Wait for auto-save to trigger (1 minute)
2. Verify auto-save log message appears
3. Close ArchiveMaster during build
4. Reopen ArchiveMaster
5. Open the project
6. Verify resume state exists

### Expected Result
- Auto-save triggers at configured interval
- Project state is saved automatically
- Resume works after auto-save

### Failure Condition
- No auto-save log message
- Resume state missing
- Resume fails

---

## 4. Test C — Cancel

### Setup
1. Launch ArchiveMaster
2. Create new project
3. Scan Source
4. Start Build

### Actions
1. Wait for build to start copying files
2. Click **Cancel** in Current Operation
3. Verify UI responds immediately
4. Verify build status changes to idle
5. Verify no files continue being copied
6. Verify application remains responsive

### Expected Result
- Build stops promptly
- UI shows idle state
- No ongoing file operations
- Application responsive

### Failure Condition
- Build continues after cancel
- UI stuck in running state
- Application unresponsive

---

## 5. Test D — Resume After Close

### Setup
1. Launch ArchiveMaster
2. Create new project
3. Scan Source
4. Start Build
5. Allow progress to reach ~30%

### Actions
1. Click **Pause**
2. Click **Save**
3. Close ArchiveMaster
4. Reopen ArchiveMaster
5. File → Open Project
6. Select the project `.archive` file

### Expected Result
- Resume prompt appears
- Select "Continue Project"
- Build resumes from checkpoint
- Already-copied files are skipped
- Build continues to completion

### Failure Condition
- No resume prompt
- Build restarts from beginning
- Files re-copied unnecessarily

---

## 6. Test E — Capacity Failure

### Setup
1. Launch ArchiveMaster
2. Create new project
3. Set Custom Size to 100 MB (very small)
4. Enable Safety Margin (10%)
5. Scan Source (large dataset)

### Actions
1. Start Build
2. Allow thumbnails to generate
3. Observe capacity error

### Expected Result
- Build fails with clear error message
- Error explains: "Thumbnail storage exceeded capacity"
- Suggestion: "Adjust Custom Size or reduce thumbnail quality"
- Application remains responsive
- No files corrupted

### Failure Condition
- Build stuck at 99%
- No error message
- Application unresponsive
- Files corrupted

---

## 7. Test F — Project Name Collision

### Setup
1. Launch ArchiveMaster
2. Create project named "TestArchive"
3. Scan and Build into destination

### Actions
1. Create another project named "TestArchive"
2. Scan and attempt to Build
3. Verify collision resolution

### Expected Result
- Destination resolves to "TestArchive-01" or similar
- Project Name displayed in Archive Project updates to resolved name
- Build uses resolved name
- No conflict

### Failure Condition
- Project Name does not update
- Build uses wrong name
- Conflict error

---

## 8. Test G — Catalog Viewer View

### Setup
1. Launch ArchiveMaster
2. Build an archive
3. Open Catalog Viewer

### Actions
1. Select a JPG file
2. Click View
3. Test PNG, PDF, TXT files

### Expected Result
- Viewer opens for each supported type
- JPG/PNG display in-app
- PDF opens in app or system viewer
- Text files display content

### Failure Condition
- View does nothing
- Viewer opens empty
- Error without explanation

---

## 9. Test H — Files View

### Setup
1. Launch ArchiveMaster
2. Navigate to Files page

### Actions
1. Browse to a folder with files
2. Select a file
3. Click View

### Expected Result
- File opens in appropriate viewer
- Supported types display correctly
- Unsupported types show fallback

### Failure Condition
- View does nothing
- Error without explanation

---

## 10. Test I — Image Preview

### Setup
1. Open Catalog Viewer with built archive

### Actions
1. Click on JPG file thumbnail
2. Verify Quick View opens
3. Test PNG, HEIC files

### Expected Result
- JPG displays correctly
- PNG displays correctly
- HEIC displays if supported
- Preview area shows image

### Failure Condition
- Preview empty
- "No preview available" for supported types

---

## 11. Test J — Text/Document Preview

### Setup
1. Open Catalog Viewer with built archive containing text files

### Actions
1. Click on TXT file
2. Test CSV, JSON files

### Expected Result
- Text content displayed
- Or "Preview unavailable" with explanation
- Open button available

### Failure Condition
- Empty preview
- Silent failure

---

## 12. Test K — PDF Preview

### Setup
1. Open Catalog Viewer with archive containing PDFs

### Actions
1. Click on PDF file

### Expected Result
- PDF displays in viewer
- Or opens in system viewer
- Preview area shows PDF

### Failure Condition
- Empty preview
- Error without explanation

---

## 13. Test L — Thumbnail Display

### Setup
1. Build archive with thumbnails enabled
2. Open Catalog Viewer

### Actions
1. Browse archive contents
2. Verify thumbnails appear for image files

### Expected Result
- JPG thumbnails display
- PNG thumbnails display
- HEIC thumbnails display if supported
- Non-image files show appropriate icon

### Failure Condition
- Thumbnails missing for supported types
- Broken image icons

---

## 14. Test M — Dark Theme Inputs

### Setup
1. Launch ArchiveMaster
2. Set theme to Dark

### Actions
1. Navigate to Workspace
2. Check input fields
3. Check select dropdowns
4. Check settings controls

### Expected Result
- Inputs clearly distinguishable from background
- Borders visible
- Focus states visible
- Text readable

### Failure Condition
- Inputs blend into background
- Borders invisible
- Text unreadable

---

## 15. Test N — Light Theme Surfaces

### Setup
1. Launch ArchiveMaster
2. Set theme to Light

### Actions
1. Navigate through pages
2. Check surface hierarchy

### Expected Result
- Page background distinct from cards
- Inputs clearly identifiable
- Professional appearance
- Good contrast

### Failure Condition
- Excessive whiteness
- Poor hierarchy
- Low contrast

---

## 16. Test O — Tooltip Behavior

### Setup
1. Launch ArchiveMaster
2. Navigate to Workspace

### Actions
1. Hover over "Archive Project" title
2. Hover over section titles

### Expected Result
- Tooltip appears on hover
- Tooltip shows explanatory text
- Tooltip dismisses on mouse leave
- Keyboard focus also triggers tooltip

### Failure Condition
- No tooltip appears
- Tooltip stays visible permanently
- Tooltip clips at window edges

---

## 17. Test P — Double Scrollbar

### Setup
1. Launch ArchiveMaster
2. Navigate to Workspace
3. Navigate to Files

### Actions
1. Scroll content
2. Check for duplicate scrollbars

### Expected Result
- Only one scrollbar per scrollable area
- Scrolling works correctly
- No visual glitches

### Failure Condition
- Two scrollbars visible
- Scrolling broken

---

## 18. Evidence Collection

For each test, capture:
- Screenshot of initial state
- Screenshot of action result
- Screenshot of any error
- Log output if relevant

## 19. Test Results Template

| Test | Status | Notes | Screenshots |
|------|--------|-------|-------------|
| A - Manual Save | | | |
| B - Auto-Save | | | |
| C - Cancel | | | |
| D - Resume | | | |
| E - Capacity | | | |
| F - Collision | | | |
| G - Catalog View | | | |
| H - Files View | | | |
| I - Image Preview | | | |
| J - Text Preview | | | |
| K - PDF Preview | | | |
| L - Thumbnails | | | |
| M - Dark Theme | | | |
| N - Light Theme | | | |
| O - Tooltips | | | |
| P - Scrollbar | | | |
