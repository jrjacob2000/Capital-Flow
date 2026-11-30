# Application Walkthrough & Verification

## Bug Fixes & Edge-Case Hardening

- **Direct Deposit Bank Account & Memo Isolation (`src/components/SavingsLedgerView.tsx`, `src/components/DashboardView.tsx`, `src/services/sampleData.ts`, `src/services/storageService.ts`)**:
  - Removed the automatic overwrite of `depositAccountId` when selecting a **Goal Fund** in the Direct Deposit modal so the user's chosen **Destination Bank Account** stays selected.
  - Prevented free-text **Memo** values on Direct Deposit transactions (`manual_deposit`) from being passed as a category fallback into `resolveCanonicalSinkingFundName`, ensuring deposits into `General Savings` or any selected Goal Fund never spawn a new Goal Fund named after the memo text.
  - Hardened `renameOrMergeSinkingFund`, `deleteSinkingFund`, and `healLegacyLedgerTransactions` so custom transaction memos are preserved and never cause transactions on one Goal Fund to be misclassified as belonging to another Goal Fund.
- **Loans Tab Goal Fund & Bank Account Slice Parity (`src/components/LoansView.tsx`)**:
  - Upgraded `goalFundsBreakdown` in `LoansView.tsx` to run `sortLedgerTransactionsForAggregation`, `applyFundSliceOutflow`, and `reconcileFundAndAccountSlices`, ensuring per-account Goal Fund and Unallocated balances on the **Loans** tab stay 100% synchronized with the **Funds** tab.
- **Iframe-Safe Withdrawal Validation & Active Fund Synchronization (`src/components/SavingsLedgerView.tsx`)**:
  - Removed blocking browser `alert()` calls in `handleRecordWithdrawal`, applied `roundCurrency(acc.balance) + 0.005` tolerance across validation and submission, and synchronized the **Deduct From Goal Fund** selector with `resolveDefaultWithdrawFundForAccount`.

# Security Summary

**Reviewed Files**: 14
**Issues Resolved**: 3

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Browser Storage Token Exposure | `src/services/firebase.ts` | 15 | Google Drive OAuth bearer tokens were cached in `sessionStorage` / `localStorage`. | High | Fixed | Isolated `cachedAccessToken` strictly in JS module memory and scrubbed legacy storage keys on startup and sign-out. |
| Spreadsheet Import Sanitization & Bounds | `src/utils/excelImportParser.ts` | 21 | Imported spreadsheet headers and cell values were not stripped of prototype-pollution keys or bounded in size before parsing. | Medium | Fixed | Added `sanitizeSpreadsheetCell` and `sanitizeSpreadsheetRows` to block `__proto__`, `constructor`, and `prototype` keys and enforce row, column, and cell length limits. |
| CSV Export Formula Injection & Blob Cleanup | `src/components/BudgetSpreadsheetView.tsx` | 1521 | CSV export formula escaping did not check leading newlines or leading whitespace before `=`, `+`, `-`, `@`, and temporary object URLs were not revoked after download. | Low | Fixed | Extended `formatCsvCell` to escape leading whitespace/newline formula prefixes with a single quote (`'`) and added `URL.revokeObjectURL(url)` after download. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| OAuth Bearer Token Storage | `src/services/firebase.ts` | Google Drive OAuth access tokens live strictly in JS module memory (`cachedAccessToken`) and are automatically cleared upon expiration or sign-out. |
| Firestore Access Control & Schema Validation | `firestore.rules` | Enforces verified-email sign-in (`request.auth.token.email_verified == true`), strict per-user document isolation (`request.auth.uid == userId`), immutable ownership fields, and strict schema validation. |
| JSON Backup & Restore Sanitization | `src/services/storageService.ts` | `sanitizeImportedJson` recursively strips `__proto__`, `constructor`, and `prototype` keys and enforces a 10 MB upload size limit in `DriveFilesManagerView.tsx`. |
| Safe React Rendering & Iframe Compliance | `src/components/SavingsLedgerView.tsx` | All user inputs (fund names, account names, transaction memos) are rendered via safe JSX text bindings without `dangerouslySetInnerHTML`, `innerHTML`, or blocking `window.alert` / `window.open` calls. |

## PoC Verification

### 1. In-Memory OAuth Token Isolation

#### Summary
| Field | Value |
|---|---|
| Issue Type | Browser Storage Token Exposure |
| Impact | High |
| Affected File | `src/services/firebase.ts:15` |
| Test Scenario | Seed `localStorage.setItem('capitalflow_drive_access_token', 'legacy-leaked-token')` and acquire a new token via `setInMemoryAccessTokenForTest('mem-only-oauth-token-123')`. |

#### How It Was Fixed
Moved `cachedAccessToken` and `cachedTokenTimestamp` strictly into module-scoped variables in `src/services/firebase.ts` and added `scrubLegacyTokenStorage()` to purge any legacy `localStorage` or `sessionStorage` keys.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Legacy token exists in `localStorage` and a new OAuth token is received in `src/services/firebase.ts` | Enters token cache handler |
| 2 | Reaches `scrubLegacyTokenStorage()` in `src/services/firebase.ts:19` | Removes `capitalflow_drive_access_token` and `capitalflow_drive_token_time` from `sessionStorage` and `localStorage` |
| 3 | Token is read via `getAccessToken()` and cleared via `clearCachedToken()` | **Handled Safely** (served from memory only, never persisted to web storage) |

#### Conclusion
**Fix Verified** - Google Drive OAuth bearer tokens are kept strictly in JavaScript memory and never written to browser storage.

### 2. Spreadsheet Prototype-Pollution & Oversized Input Guard

#### Summary
| Field | Value |
|---|---|
| Issue Type | Prototype Pollution & Unbounded Spreadsheet Input |
| Impact | Medium |
| Affected File | `src/utils/excelImportParser.ts:21` |
| Test Scenario | Pass spreadsheet rows containing `['__proto__', 'Water Bill', '650']`, `['constructor', 'prototype', '1200']`, and a 55,000-character currency string to `sanitizeSpreadsheetRows` and `parseCurrencyNumber`. |

#### How It Was Fixed
Added `sanitizeSpreadsheetCell` and `sanitizeSpreadsheetRows` to strip forbidden prototype keys (`__proto__`, `constructor`, `prototype`), cap cell strings at `MAX_CELL_STRING_LENGTH = 500`, cap worksheets at `5000` rows by `50` columns, and bound `parseCurrencyNumber` input length before regex evaluation.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Adversarial spreadsheet rows arrive at `analyzeExcelSheet` / `sanitizeSpreadsheetRows` | Input enters parser |
| 2 | Reaches `FORBIDDEN_OBJECT_KEYS.has(trimmed.toLowerCase())` at `src/utils/excelImportParser.ts:28` | Replaces `__proto__`, `constructor`, and `prototype` with `""` and slices strings to 500 characters |
| 3 | `parseCurrencyNumber` processes bounded string at `src/utils/excelImportParser.ts:69` | **Handled Safely** (executes in < 5ms with zero prototype mutation) |

#### Conclusion
**Fix Verified** - Maliciously crafted spreadsheet cells cannot pollute object prototypes or trigger slow regex evaluation.

### 3. CSV Export Formula Injection Guard

#### Summary
| Field | Value |
|---|---|
| Issue Type | CSV Formula Injection |
| Impact | Low |
| Affected File | `src/components/BudgetSpreadsheetView.tsx:1521` |
| Test Scenario | Export a budget entry whose item or reference contains `" =CMD|' /C calc'!A0"` or `"\n=HYPERLINK(\"http://example.com\")"`. |

#### How It Was Fixed
Updated `formatCsvCell` in `src/components/BudgetSpreadsheetView.tsx` to check both `/^[=+\-@\t\r\n]/` on the raw string and `/^[=+\-@]/` on `clean.trimStart()`, prefixing a single quote (`'`) so spreadsheet applications treat the cell as a literal string, and added `URL.revokeObjectURL(url)` after download.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | User exports period budget to CSV via `handleExportCSV` | Entry text enters `formatCsvCell` |
| 2 | Reaches `/^[=+\-@\t\r\n]/.test(clean) \|\| /^[=+\-@]/.test(clean.trimStart())` at `src/components/BudgetSpreadsheetView.tsx:1524` | Prefixes leading `'` inside quotes (`"' =CMD..."`) |
| 3 | Temporary blob URL is downloaded and revoked at `src/components/BudgetSpreadsheetView.tsx:1585` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Leading-whitespace and newline-prefixed formula strings are neutralized in CSV exports and temporary blob URLs are immediately revoked.
