# ArchiveMaster — Data Safety & User Responsibility

**Document Version:** 1.0  
**Product:** ArchiveMaster  
**Status:** Official Release Documentation  
**Last Updated:** October 2026  
**Copyright:** Copyright © 2026 ArchiveMaster  

---

## 1. Core Principle

ArchiveMaster is designed around the fundamental principle of **data safety and user sovereignty**.

The software operates on user-selected files and storage locations. Users remain the ultimate authority for understanding, reviewing, and authorizing all consequential file operations.

---

## 2. No Automatic File Deletion

- **Identification is Not Permission:** Duplicate detection and media analysis identify potential duplicates for informational and organization purposes only.
- **Explicit Confirmation Required:** ArchiveMaster will never delete, move, or modify original files automatically. A file removal operation requires explicit user selection and affirmative confirmation.
- **Recycle Bin Integration:** All file deletions performed via Duplicate Cleanup are sent directly to the Windows Recycle Bin by default, ensuring that actions can be reversed if necessary.

---

## 3. Pre-Operation & Runtime Safeguards

ArchiveMaster incorporates multiple automated layers of protection before and during file operations:

1. **Read-Only Source Scanning:** Source drives and folders are scanned with non-exclusive read permissions to prevent file locking or modification.
2. **TOCTOU Protection:** Time-of-Check to Time-of-Use verification ensures that files selected for cleanup have not been modified or replaced by external processes since the initial scan.
3. **SHA-256 Revalidation:** Critical cleanup operations re-verify cryptographic checksums prior to taking action.
4. **Physical Archive Immutability:** Generated archive volumes, `.archive` database indexes, and project registries are treated as immutable payloads. Safe unregistration from Global Search removes index visibility without modifying or deleting physical files.

---

## 4. User Responsibilities

The user is responsible for:

- Reviewing duplicate comparison results and confirming keeper selections before initiating cleanup.
- Maintaining independent, redundant backup copies of critical or irreplaceable files.
- Ensuring destination storage media (hard drives, SSDs, optical discs) have sufficient capacity and are functioning properly.
- Verifying completion and hash verification reports before altering original data.
- Maintaining appropriate physical storage conditions for long-term optical and magnetic media.

---

## 5. Hardware & Environmental Limitations

ArchiveMaster cannot control external hardware failures, drive disconnections, filesystem corruption, power interruptions, or operating system errors.

For critical archives, users should utilize multi-destination archiving and checksum verification to ensure physical data longevity.
