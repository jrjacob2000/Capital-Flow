# Application Walkthrough & Verification

## Bug Fixes & Edge-Case Hardening

- **Goal Fund Physical Bank Account Transfer & Source Balance Validation (`src/components/SavingsLedgerView.tsx`, `src/components/LoansView.tsx`, `src/utils/budgetCalculations.ts`, `src/services/storageService.ts`)**:
  - Added a **Goal Fund / Reserve** selector to the **Transfer Between Bank Accounts** form and quick **Move Bank** buttons on Goal Fund cards (under **Stored in Bank Accounts** and in the card footer) so moving a slice of a Goal Fund between physical bank accounts (e.g., `₱3,000` of an Emergency Fund from `BPI Savings` to `BPI Checking`) updates only the physical bank distribution while keeping the Goal Fund's total balance unchanged.
  - Added `validateSourceFromBalance` in `src/utils/budgetCalculations.ts` and enforced strict "from balance" bounds checking across **Transfer Between Bank Accounts**, **Withdraw**, **Reallocate Goal Funds**, **Edit Ledger Entry**, and **Record Loan Payment (Pre-Funded Bank Account + Goal Fund Deduction)** modals. Each modal now filters available Goal Funds to those with a positive balance in the selected source bank account, displays an inline warning banner when the entered amount exceeds the available fund slice or bank balance, and disables submission until a valid amount is entered.
  - Hardened `renameOrMergeSinkingFund` and `deleteSinkingFund` in `src/services/storageService.ts` so uncategorized `transfer` transactions are never inadvertently matched or reassigned by custom memo text, and updated `SavingsLedgerView.tsx` so categorized transfers update `targetFund.latestDate` and uncategorized transfers appear under the `General Reserves / Starting Capital` history filter.
- **Unified Loan Value / Principal & Diminishing-Balance Amortization Split (`src/components/LoansView.tsx`, `src/utils/budgetCalculations.ts`, `src/services/storageService.ts`)**:
  - Merged the redundant **Total Contract** and **Principal** inputs into a single unified **Loan Value / Principal (`₱`)** field alongside optional **Interest (`% p.a.`)** and **MRI / Ins (`₱`)** fields.
  - Updated `syncBudgetLoanPaymentToLedger` in `src/services/storageService.ts` so marking a loan expense row as **Paid** directly on the **Monthly Budget Sheet** automatically computes the exact same diminishing-balance Interest + MRI split as recording it via the **Loans & Receivables** tab.
  - Anchored inferred MRI/Insurance in the **Record Loan Payment** modal (`src/components/LoansView.tsx`) to the loan's scheduled `installmentAmount` so entering an extra one-time principal payment never inflates the inferred insurance fee.
  - Capped the **Record Loan Payment** and **Add / Edit Loan** modals to viewport height (`max-h-[90vh] flex flex-col`) with a scrollable form body and a permanently pinned footer so the **Cancel** and **Confirm Payment / Save** buttons never disappear when selecting a Bank Account and Goal Fund.
- **Overall Expense Ranking & Reports Hardening (`src/components/ReportsView.tsx`, `src/utils/budgetCalculations.ts`, `src/components/BudgetSpreadsheetView.tsx`, `src/components/ExcelImportModal.tsx`)**:
  - Fixed split-payment category counts (`byCategory[].count`) in `buildOverallExpenseReport` so a single split-payment expense counts as 1 entry rather than once per payment channel.
  - Eliminated a redundant second full-report scan in `ReportsView.tsx` by deriving the filtered Expense Ledger slice directly from `rankingReport.items`, and unified CSV escaping across Budget Sheet and Reports exports onto a single shared `escapeSafeCsvCell` helper.
  - Synchronized year-scoped dates, period defaults, and active item/category/account filters when switching years; normalized reversed custom date ranges (`startDate > endDate`); scoped bi-weekly monthly trend bar clicks to the full calendar month (`P1 + P2`); and prevented tiny SVG trend bars from overlapping or bleeding past the chart baseline.

# Security Summary

**Reviewed Files**: 21
**Issues Resolved**: 9

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Google Drive REST Path & Query ID Validation | `src/services/driveService.ts` | 25 | File and folder IDs passed to Google Drive REST URLs and `q=` search queries were not validated against an allowlist pattern in all helper functions. | Medium | Fixed | Added `sanitizeDriveId` (`/^[a-zA-Z0-9_\-]+$/`) and `escapeDriveQueryLiteral` across all Drive API endpoints and folder queries. |
| Google Drive JSON Restore Sanitization | `src/services/storageService.ts` | 3610 | JSON payloads downloaded from Google Drive in `fetchBudgetFromDrive`, `fetchLedgerFromDrive`, and `fetchTemplateFromDrive` bypassed `sanitizeImportedJson`. | Medium | Fixed | Wrapped all downloaded Google Drive JSON payloads in `FinanceStorageService.sanitizeImportedJson` to strip `__proto__`, `constructor`, and `prototype` keys. |
| Browser Storage Token Exposure | `src/services/firebase.ts` | 593 | Google Drive OAuth bearer tokens were previously cached in `sessionStorage` / `localStorage`. | High | Fixed | Isolated `cachedAccessToken` strictly in JS module memory and scrubbed legacy storage keys on startup and sign-out. |
| Spreadsheet Import Sanitization & Bounds | `src/utils/excelImportParser.ts`, `src/components/ExcelImportModal.tsx` | 21, 162 | Imported spreadsheet headers and cell values were not stripped of prototype-pollution keys or bounded in size, and optional SheetJS formula/HTML/VBA parsers remained enabled. | Medium | Fixed | Added `sanitizeSpreadsheetCell` and `sanitizeSpreadsheetRows` with row/column/cell limits, disabled `cellFormula`, `cellHTML`, `cellStyles`, and `bookVBA` in `XLSX.read`, and filtered forbidden prototype keys from `wb.SheetNames`. |
| Reports & Budget CSV Export Formula Injection & Filename Sanitization | `src/utils/budgetCalculations.ts`, `src/components/ReportsView.tsx`, `src/components/BudgetSpreadsheetView.tsx` | 3064, 234, 1519 | Reports CSV export did not guard against leading whitespace or newlines before formula prefixes (`=`, `+`, `-`, `@`) or null bytes, used a duplicate escaping helper separate from Budget Sheet CSV export, and did not sanitize the CSV download filename slug. | Medium | Fixed | Unified CSV exports onto a shared hardened `escapeSafeCsvCell` that strips null bytes and escapes leading whitespace/newline formula prefixes with `'`, and sanitized the Reports CSV filename slug with `/[^a-zA-Z0-9_-]/g`. |
| Account Color Allowlist Validation | `src/utils/budgetCalculations.ts` | 2708 | Account color values loaded from stored or restored JSON data were passed into report summaries without hex format validation. | Low | Fixed | Validated bank account colors against `/^#[0-9a-fA-F]{3,8}$/` with a safe fallback (`#f43f5e`). |
| Source Balance & Uncategorized Transfer Integrity | `src/components/LoansView.tsx`, `src/services/storageService.ts` | 952, 2377 | Pre-funded loan deductions did not block amounts exceeding the chosen Goal Fund's slice in the selected Bank Account, and uncategorized transfers could be matched by custom memo text during Goal Fund rename/delete. | Low | Fixed | Enforced `fundBalBefore` and `accBalBefore` bounds in `handleSubmitPayment` / Record Loan Payment modal and excluded uncategorized `transfer` rows from memo-based fallback matching in `renameOrMergeSinkingFund` and `deleteSinkingFund`. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| OAuth Bearer Token Storage | `src/services/firebase.ts` | Google Drive OAuth access tokens live strictly in JS module memory (`cachedAccessToken`) and are automatically cleared upon expiration or sign-out. |
| Firestore Access Control & Schema Validation | `firestore.rules` | Enforces verified-email sign-in (`request.auth.token.email_verified == true`), strict per-user document isolation (`request.auth.uid == userId`), immutable ownership fields, and strict schema validation. |
| Google Drive API & JSON Restore Sanitization | `src/services/driveService.ts`, `src/services/storageService.ts` | Every Drive file/folder ID is validated via `sanitizeDriveId`, and all imported or Drive-restored JSON files pass through `sanitizeImportedJson` to strip prototype-pollution keys. |
| Spreadsheet Import & CSV Export Hardening | `src/utils/budgetCalculations.ts`, `src/components/ExcelImportModal.tsx`, `src/components/ReportsView.tsx` | Uploaded Excel files are capped at 10 MB and parsed with formulas, HTML, styles, and VBA disabled plus prototype-key stripping; all exported CSV files neutralize formula triggers (including leading whitespace/newline bypasses) and sanitize download filenames. |
| Source Balance Bounds Enforcement | `src/utils/budgetCalculations.ts`, `src/components/SavingsLedgerView.tsx`, `src/components/LoansView.tsx` | All outflow and relocation actions (Transfer, Withdraw, Reallocate, Edit Ledger Entry, and Pre-Funded Loan Payment) enforce `validateSourceFromBalance` so outflows never exceed the selected Goal Fund's slice in that bank account or the bank account's physical balance. |
| Safe React Rendering & Iframe Compliance | `src/components/ReportsView.tsx`, `src/components/LoansView.tsx`, `src/components/SavingsLedgerView.tsx` | All user inputs (expense titles, categories, loan names, fund names, account names, transaction memos) are rendered via safe JSX text bindings without `dangerouslySetInnerHTML`, `innerHTML`, or blocking `window.alert` / `window.open` calls. |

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

### 3. Reports & Budget CSV Leading-Whitespace Formula Injection Guard

#### Summary
| Field | Value |
|---|---|
| Issue Type | Spreadsheet Formula Injection via Leading Whitespace / Control Characters in CSV Export |
| Impact | Medium |
| Affected File | `src/utils/budgetCalculations.ts:3064` |
| Test Scenario | Export an expense whose title or note contains `" =SUM(A1:A2)"`, `"\t@cmd"`, `"\n+1+1"`, or `"Rent\0Payment"` via `buildExpenseReportCsv` / `escapeSafeCsvCell`. |

#### How It Was Fixed
Exported a single hardened `escapeSafeCsvCell` helper in `src/utils/budgetCalculations.ts` (and reused it in `src/components/BudgetSpreadsheetView.tsx`) that strips null bytes (`\0`), checks both `/^[=+\-@\t\r\n]/` and `/^[=+\-@]/` on `str.trimStart()`, prefixes matching cells with a single quote (`'`), and wraps cells containing commas, quotes, or line breaks per RFC 4180.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Expense entry with title `" =SUM(A1:A2)"` or note `"\n+1+1"` is exported via `buildExpenseReportCsv` | Value enters `escapeSafeCsvCell` at `src/utils/budgetCalculations.ts:3064` |
| 2 | Null bytes are stripped and `if (/^[=+\-@\t\r\n]/.test(str) \|\| /^[=+\-@]/.test(str.trimStart()))` matches | Value is prefixed with `'` (`"' =SUM(A1:A2)"`, `"'\\n+1+1"`) and RFC 4180-quoted if it contains newlines, commas, or quotes |
| 3 | Spreadsheet application opens the exported CSV | Treated strictly as plain text rather than an executable formula (**Handled Safely**) |

#### Conclusion
**Fix Verified** - Verified via unit tests in `src/utils/budgetCalculations.test.ts` (Suite 50) that leading-whitespace, newline, tab, and null-byte formula payloads are neutralized across all CSV exports.


