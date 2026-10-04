# ArchiveMaster — Software Limitations

**Document Version:** 1.0  
**Product:** ArchiveMaster  
**Status:** Official Release Documentation  
**Last Updated:** October 2026  
**Copyright:** Copyright © 2026 ArchiveMaster  

---

## 1. Scope & Operating Environment

ArchiveMaster is engineered for 64-bit and ARM64 Windows operating systems (Windows 10, Windows 11). While designed for high reliability and resilience, software operations are subject to physical, hardware, and environmental constraints.

---

## 2. Hardware & Storage Media

- **Optical Burning:** Hardware optical burning (CD/DVD/BD/BD-XL) depends on connected burner hardware, system driver support, and media quality. ArchiveMaster supports ISO generation and system-level burning integration; burning speed and disc finalization are constrained by physical hardware.
- **Physical Media Longevity:** ArchiveMaster creates bit-exact archives and parity recovery records, but cannot prevent physical degradation, optical dye decay, magnetic bit-rot, or physical damage to storage media over time.
- **Disconnected Media:** When external drives or optical discs are disconnected, ArchiveMaster can search cached metadata and catalogs offline, but cannot physically open, copy, or verify the underlying files until the media is reconnected.

---

## 3. Filesystem & OS Permissions

- **Access Rights:** ArchiveMaster operates with standard user permissions (`asInvoker`). Reading protected system files or writing to restricted directories requires appropriate Windows permissions or administrative authorization.
- **Filesystem Constraints:** File paths exceeding Windows MAX_PATH (260 characters) are handled via Extended-Length Path prefixes (`\\?\`), but third-party tools or external viewers may have separate length constraints.
- **File Locks:** Files locked exclusively by third-party applications cannot be copied or moved until unlocked.

---

## 4. Analysis & Duplicate Detection

- **Exact Duplicates:** Exact match detection uses SHA-256 hash comparison and provides 100% cryptographic certainty.
- **Visual & Media Similarity:** Near-duplicate and visual comparison algorithms evaluate visual features, resolution, and metadata. Because visual perception can be subjective, similarity scores and classifications are advisory; final decisions rest with the user.
- **Unsupported Formats:** Non-standard or corrupted file types may not generate visual previews or deep metadata extracts, falling back to standard file-level attributes.

---

## 5. Catalog & Search Architecture

- **Search Capabilities:** Global Search provides instant substring and wildcard (`*`, `?`) matching across indexed project metadata. Search does not perform deep full-text OCR indexing of document contents.
- **Catalog Viewer:** The offline Catalog Viewer operates via a local loopback server (`127.0.0.1`). External browser security extensions or third-party firewall configurations that block loopback connections may require local allowance.
