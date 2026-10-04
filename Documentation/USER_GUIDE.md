# ArchiveMaster — User Guide

**Document Version:** 1.0  
**Product:** ArchiveMaster  
**Status:** Official Release Documentation  
**Last Updated:** October 2026  
**Copyright:** Copyright © 2026 ArchiveMaster  

---

## 1. Introduction

ArchiveMaster is a high-performance desktop application designed to help users organize, analyze, manage, catalog, index, archive, and locate digital files across local drives, external storage devices, and optical media (CD/DVD/BD/BD-XL).

ArchiveMaster operates on an **offline-first, zero-telemetry** architecture that gives users complete sovereignty, visibility, and control over their digital collections.

---

## 2. Core Capabilities & Workflow

### A. Source Discovery & Analysis
- **Read-Only Authority:** Source folders are scanned with strict read-only access (`FILE_SHARE_READ | FILE_SHARE_WRITE`), ensuring original source files are never modified during scanning or indexing.
- **Deep File Identification:** Identifies exact duplicates, near duplicates, and category classifications (Images, Videos, Audio, Documents, Archives, RAW) using metadata and content hashing.
- **Visual Duplicate Detection:** Multi-tier image and media comparison with continuous sensitivity calibration.

### B. Duplicate Review & Comparison Workspace
- **Side-by-Side Comparison:** Interactive inspection of candidate pairs with visual difference highlighting, metadata alignment, and EXIF/codec comparison.
- **Keeper Selection:** Smart, deterministic selection of files to retain based on resolution, date, bitrate, or user preference.
- **Safe Cleanup:** Duplicate cleanup is strictly non-destructive by default, routing deleted files to the Windows Recycle Bin only upon explicit user confirmation.

### C. Archive Planning & Multi-Disc Bin Packing
- **Deterministic Packing:** "Never Split a Day" and capacity optimization algorithms partition files into disc-sized volumes (CD, DVD-5, DVD-9, BD-25, BD-50, BD-100, BD-128, or custom byte capacities).
- **Multi-Destination Handling:** Automatic overflow and multi-drive rollover across multiple connected backup disks or optical burners.
- **Resumption & Recovery:** Full checkpoint persistence (`.archive-state.json`) allowing interrupted archive builds to pause and resume seamlessly.

### D. Verification & Integrity
- **Multi-Algorithm Hashing:** Cryptographic checksums calculated using SHA-256 (canonical authority), SHA-512, SHA-1, MD5, BLAKE3, and XXH3.
- **Post-Build Verification:** Immediate multi-threaded verification of written media against calculated hashes.
- **Parity Protection:** Optional PAR2 parity volume creation for bit-rot recovery.

### E. Catalogs & Offline Search
- **Master Catalog & Disc Catalogs:** Generates standalone, portable HTML/JSON catalogs with embedded client-side search engines that can be opened on any standard web browser without software installation.
- **Catalog Viewer:** Built-in offline viewer running on a local loopback interface (`127.0.0.1`).
- **Global Search:** Central discovery interface across all registered projects:
  - **Instant Search:** Search across all indexed archives by filename, folder name, or full path.
  - **Wildcard Search:** Full support for `*` (matches zero or more characters) and `?` (matches exactly one character) pattern queries.
  - **Offline Availability:** Project metadata and file indices remain fully searchable even when physical disks or optical media are disconnected.
  - **Windows Shell Integration:** "Open File" launches files directly with their default Windows application when the physical drive is connected; "Show in Catalog" locates items in their respective disc catalogs; "Copy Path" copies file locations to the clipboard.
  - **Project Visual Identity:** Customize project accent colors (HEX/RGB/HSL, palette presets) and project icons for rapid visual identification.

---

## 3. Data Safety & File Operations

1. **No Automatic Deletion:** ArchiveMaster never deletes user files automatically. Duplicate detection merely identifies candidates for user review.
2. **Explicit User Authorization:** File removal operations require explicit user selection, confirmation modal review, and TOCTOU (Time-of-Check to Time-of-Use) hash re-verification.
3. **Recycle Bin Protection:** Deletions are sent to the Windows Recycle Bin by default, allowing file recovery.
4. **Physical Archive Immutability:** Global Search and Catalog operations treat completed archive discs and `.archive` databases as read-only. Unregistering a project removes it from the local search index without ever deleting or modifying physical files.

---

## 4. Recommended Best Practices

- **Independent Backups:** Maintain independent backup copies of critical files on distinct physical media.
- **Verify Before Removal:** Verify that archive builds and checksum verifications have completed successfully before cleaning up original source files.
- **Media Care:** Store optical discs and external hard drives in appropriate physical conditions to prevent hardware degradation.

---

## 5. Further Documentation

- [`DATA_SAFETY_AND_USER_RESPONSIBILITY.md`](DATA_SAFETY_AND_USER_RESPONSIBILITY.md)
- [`SOFTWARE_LIMITATIONS.md`](SOFTWARE_LIMITATIONS.md)
- [`END_USER_LICENSE_AGREEMENT.md`](END_USER_LICENSE_AGREEMENT.md)
- [`UPDATES_AND_SUPPORT_POLICY.md`](UPDATES_AND_SUPPORT_POLICY.md)
- [`PRIVACY_POLICY.md`](PRIVACY_POLICY.md)
- [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)
- [`DEVELOPER_NOTE.md`](DEVELOPER_NOTE.md)
- [`LEGAL_AND_IMPORTANT_INFORMATION.md`](LEGAL_AND_IMPORTANT_INFORMATION.md)
