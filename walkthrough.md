# Application Walkthrough & Verification

## Bug Fixes & Edge-Case Hardening

- **Unified Loan Value / Principal & Diminishing-Balance Amortization Split (`src/components/LoansView.tsx`, `src/utils/budgetCalculations.ts`, `src/services/storageService.ts`)**:
  - Merged the redundant **Total Contract** and **Principal** inputs into a single unified **Loan Value / Principal (`₱`)** field alongside optional **Interest (`% p.a.`)** and **MRI / Ins (`₱`)** fields.
  - Updated `syncBudgetLoanPaymentToLedger` in `src/services/storageService.ts` so marking a loan expense row as **Paid** directly on the **Monthly Budget Sheet** automatically computes the exact same diminishing-balance Interest + MRI split as recording it via the **Loans & Receivables** tab.
  - Anchored inferred MRI/Insurance in the **Record Loan Payment** modal (`src/components/LoansView.tsx`) to the loan's scheduled `installmentAmount` so entering an extra one-time principal payment never inflates the inferred insurance fee.
  - Capped the **Record Loan Payment** and **Add / Edit Loan** modals to viewport height (`max-h-[90vh] flex flex-col`) with a scrollable form body and a permanently pinned footer so the **Cancel** and **Confirm Payment / Save** buttons never disappear when selecting a Bank Account and Goal Fund.

# Security Summary

**Reviewed Files**: 16
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Google Drive REST Path & Query ID Validation | `src/services/driveService.ts` | 25 | File and folder IDs passed to Google Drive REST URLs and `q=` search queries were not validated against an allowlist pattern in all helper functions. | Medium | Fixed | Added `sanitizeDriveId` (`/^[a-zA-Z0-9_\-]+$/`) and `escapeDriveQueryLiteral` across all Drive API endpoints and folder queries. |
| Google Drive JSON Restore Sanitization | `src/services/storageService.ts` | 3610 | JSON payloads downloaded from Google Drive in `fetchBudgetFromDrive`, `fetchLedgerFromDrive`, and `fetchTemplateFromDrive` bypassed `sanitizeImportedJson`. | Medium | Fixed | Wrapped all downloaded Google Drive JSON payloads in `FinanceStorageService.sanitizeImportedJson` to strip `__proto__`, `constructor`, and `prototype` keys. |
| Browser Storage Token Exposure | `src/services/firebase.ts` | 593 | Google Drive OAuth bearer tokens were previously cached in `sessionStorage` / `localStorage`. | High | Fixed | Isolated `cachedAccessToken` strictly in JS module memory and scrubbed legacy storage keys on startup and sign-out. |
| Spreadsheet Import Sanitization & Bounds | `src/utils/excelImportParser.ts` | 21 | Imported spreadsheet headers and cell values were not stripped of prototype-pollution keys or bounded in size before parsing. | Medium | Fixed | Added `sanitizeSpreadsheetCell` and `sanitizeSpreadsheetRows` to block `__proto__`, `constructor`, and `prototype` keys and enforce row, column, and cell length limits. |
| CSV Export Formula Injection & Blob Cleanup | `src/components/BudgetSpreadsheetView.tsx` | 1521 | CSV export formula escaping did not check leading newlines or leading whitespace before `=`, `+`, `-`, `@`, and temporary object URLs were not revoked after download. | Low | Fixed | Extended `formatCsvCell` to escape leading whitespace/newline formula prefixes with a single quote (`'`) and added `URL.revokeObjectURL(url)` after download. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| OAuth Bearer Token Storage | `src/services/firebase.ts` | Google Drive OAuth access tokens live strictly in JS module memory (`cachedAccessToken`) and are automatically cleared upon expiration or sign-out. |
| Firestore Access Control & Schema Validation | `firestore.rules` | Enforces verified-email sign-in (`request.auth.token.email_verified == true`), strict per-user document isolation (`request.auth.uid == userId`), immutable ownership fields, and strict schema validation. |
| Google Drive API & JSON Restore Sanitization | `src/services/driveService.ts`, `src/services/storageService.ts` | Every Drive file/folder ID is validated via `sanitizeDriveId`, and all imported or Drive-restored JSON files pass through `sanitizeImportedJson` to strip prototype-pollution keys. |
| Safe React Rendering & Iframe Compliance | `src/components/LoansView.tsx`, `src/components/SavingsLedgerView.tsx` | All user inputs (loan names, fund names, account names, transaction memos) are rendered via safe JSX text bindings without `dangerouslySetInnerHTML`, `innerHTML`, or blocking `window.alert` / `window.open` calls. |

## PoC Verification

### 1. Google Drive Resource ID & Query Sanitization

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unvalidated Resource ID in Outbound REST Path & Query |
| Impact | Medium |
| Affected File | `src/services/driveService.ts:25` |
| Test Scenario | Pass `../../etc/passwd` or `"folder123' or trashed = true"` into `sanitizeDriveId` / `listFilesInFolder` / `downloadJsonFile`. |

#### How It Was Fixed
Added `sanitizeDriveId(rawId)` in `src/services/driveService.ts` enforcing `/^[a-zA-Z0-9_\-]+$/` (max 256 chars) and `encodeURIComponent`, along with `escapeDriveQueryLiteral` for Drive search queries, and applied them across `getFolderById`, `listFilesInFolder`, `trashDriveFileOrFolder`, `moveFileToFolder`, `downloadJsonFile`, `saveJsonToDrive`, and `deleteDriveFile`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Untrusted or corrupted `fileId` / `folderId` (`"../../etc/passwd"` or `"folder123' or trashed = true"`) is passed to a Drive service call | Input enters `sanitizeDriveId` |
| 2 | Reaches `!DRIVE_ID_PATTERN.test(clean)` at `src/services/driveService.ts:27` | Rejects the malformed ID and throws `Invalid Google Drive resource ID format.` before any `fetch` call is made |
| 3 | Valid Drive IDs (`1aBcD_eFgH-987654321`) pass validation | **Handled Safely** |

#### Conclusion
**Fix Verified** - Crafted file or folder IDs cannot alter Google Drive API paths or inject search predicates.

### 2. Google Drive JSON Restore Prototype-Pollution Guard

#### Summary
| Field | Value |
|---|---|
| Issue Type | Prototype Pollution via Restored Cloud JSON |
| Impact | Medium |
| Affected File | `src/services/storageService.ts:3610` |
| Test Scenario | Restore a JSON file from Google Drive containing `{"__proto__": {"polluted": true}, "year": 2026, "entries": []}`. |

#### How It Was Fixed
Wrapped the parsed responses of `downloadJsonFile` inside `fetchBudgetFromDrive`, `fetchLedgerFromDrive`, and `fetchTemplateFromDrive` with `FinanceStorageService.sanitizeImportedJson(...)`, recursively stripping `__proto__`, `constructor`, and `prototype` keys before state normalization.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | JSON payload is downloaded from Google Drive in `fetchBudgetFromDrive` / `fetchLedgerFromDrive` / `fetchTemplateFromDrive` | Raw parsed object enters `FinanceStorageService.sanitizeImportedJson` |
| 2 | Reaches `if (key === '__proto__' \|\| key === 'constructor' \|\| key === 'prototype') continue;` at `src/services/storageService.ts:1477` | Forbidden prototype keys are recursively stripped at every nesting level |
| 3 | Sanitized object is normalized and saved | **Handled Safely** |

#### Conclusion
**Fix Verified** - JSON backups restored from Google Drive are sanitized with the same prototype-pollution guard as local file uploads.

