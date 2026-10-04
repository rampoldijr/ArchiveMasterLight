# ArchiveMaster — Privacy Policy

**Document Version:** 1.0  
**Effective Date:** October 2026  
**Product:** ArchiveMaster  
**Operator:** Ronaldo Rampoldi Junior  
**Website:** [www.rampoldi.com](https://www.rampoldi.com)  
**Privacy Contact Email:** contato@rampoldi.com  

---

## 1. Executive Summary & Privacy Principles

ArchiveMaster is engineered with a strict **local-first, zero-telemetry architecture**. We believe your files, digital archives, and usage habits are strictly private.

**ArchiveMaster processes user files within the user's local storage environment and does not transmit user files, archived data, catalog data, search data, or other user content to external servers or third parties.**

- **Zero Telemetry:** We do not collect, track, or transmit telemetry, usage analytics, device statistics, or behavioral data.
- **Zero Crash Reporting Endpoints:** ArchiveMaster contains no remote error-tracking SDKs (no Sentry, Bugsnag, or Firebase).
- **Zero Cloud Storage / Remote Transmission:** Your files, filenames, folder hierarchies, checksums, duplicate comparison results, and archive metadata are never uploaded to any remote server or cloud infrastructure.
- **100% Offline-Isolated:** The application does not require an active internet connection to organize, scan, duplicate-check, build archives, or search catalogs. All external font requests have been eliminated in favor of native system fonts.

---

## 2. Information We Do NOT Collect

ArchiveMaster does not collect or transmit:
- Names, email addresses, or contact information from your desktop.
- File contents, file names, folder paths, EXIF data, or cryptographic hashes.
- IP addresses, MAC addresses, machine GUIDs, or hardware fingerprints.
- Application usage metrics, feature click-streams, or session durations.
- Diagnostics, crash dumps, or system event logs.

---

## 3. Local-Only Network Interfaces

ArchiveMaster utilizes local loopback network interfaces strictly on the machine itself (`127.0.0.1`):
1. **Catalog Viewer:** The offline Catalog Viewer spins up an ephemeral local loopback HTTP server on `127.0.0.1` solely to render generated master and disc catalogs in your browser without external internet access.
2. **Optional Local AI (Ollama):** If you opt into local intelligence features, ArchiveMaster communicates strictly with your locally installed Ollama instance at `http://127.0.0.1:11434`. No prompt data or file metadata is ever sent to external cloud AI providers.

---

## 4. Purchase and Customer Support Data

When you purchase a license or contact customer support:
- **Purchases:** Transactions are processed by authorized payment providers. Payment providers handle your billing details in accordance with their respective privacy policies.
- **Support Communications:** If you email support at `contato@rampoldi.com`, we retain your correspondence solely to assist you and maintain records of your license purchase. We never sell or share your contact information with third parties.

---

## 5. Security of Local Data

Because all file processing, indexing, and hashing occur locally on your machine, the security of your archived data is governed by your operating system permissions, local storage security, and encryption practices.

---

## 6. Privacy Rights & Inquiries

Under UK GDPR, EU GDPR, and applicable privacy laws, you have rights regarding your personal information. For any privacy-related questions:
- **Email:** contato@rampoldi.com
- **Operator:** Ronaldo Rampoldi Junior, ArchiveMaster
