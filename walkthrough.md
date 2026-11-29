# Application Walkthrough & Verification

## Bug Fixes & Edge-Case Hardening (`v1.25.27`)

- **Iframe-Safe Withdrawal Validation & Rounding Tolerance**: Removed the blocking browser `alert()` in `handleRecordWithdrawal` (`src/components/SavingsLedgerView.tsx`) and aligned the inline warning banner, submit button disabled check, and submit handler to use `roundCurrency(acc.balance) + 0.005` tolerance so full-balance withdrawals are never blocked by floating-point rounding deltas.
- **Withdraw Modal Active Fund Synchronization**: Synchronized the **Deduct From Goal Fund** selector, **Max Fund** shortcut, live **Before -> After** preview, and withdrawal submission with `resolveDefaultWithdrawFundForAccount`, preventing stale fund selections when switching between Bank Accounts or after deleting/reallocating funds.
- **Edit Ledger Entry Validation Guards**: Added an inline warning and disabled **Save Changes** when editing a `reallocation` entry with identical source and destination Goal Funds or editing a `transfer` entry with identical source and destination Bank Accounts.

# Security Summary

- **In-Memory OAuth Token Isolation**: Google Drive OAuth bearer tokens (`cachedAccessToken`) are now held exclusively in JavaScript module memory in `src/services/firebase.ts` and are never written to `sessionStorage` or `localStorage`. Any legacy storage keys (`capitalflow_drive_access_token`, `capitalflow_drive_token_time`) are automatically scrubbed on startup and sign-out.
- **Spreadsheet Import Sanitization & Size Bounds**: Hardened `src/utils/excelImportParser.ts` and `src/components/ExcelImportModal.tsx` with prototype-pollution property guards (`__proto__`, `constructor`, `prototype`), worksheet row/column limits (`MAX_SPREADSHEET_ROWS = 5000`, `MAX_SPREADSHEET_COLS = 50`), and cell string length limits (`MAX_CELL_STRING_LENGTH = 500`) to prevent prototype pollution and slow regex evaluation on untrusted spreadsheets.
- **Firestore Access Control & Schema Rules**: Verified `/firestore.rules` and `/security_spec.md` enforce verified-email authentication (`request.auth.token.email_verified == true`), strict per-user workspace isolation (`request.auth.uid == userId`), immutable ownership and creation timestamps, and strict field allowlists.

## PoC Verification

### 1. In-Memory OAuth Token Isolation (`src/services/firebase.ts`)
- **Risk**: Persisting OAuth access tokens in browser storage (`sessionStorage` / `localStorage`) exposes Drive bearer tokens if any script or browser extension inspects web storage.
- **Verification**: Executed unit test `46. Security Hardening: In-Memory OAuth Token Isolation & Spreadsheet Sanitization Guards` (`npx tsx --test src/utils/budgetCalculations.test.ts`), confirming that seeding legacy `capitalflow_drive_access_token` keys and acquiring an in-memory token immediately purges storage keys (`localStorage.getItem('capitalflow_drive_access_token') === null`) while keeping the token available in memory until expiry or sign-out.

### 2. Spreadsheet Prototype-Pollution & Oversized Input Guard (`src/utils/excelImportParser.ts`)
- **Risk**: Maliciously crafted spreadsheets containing `__proto__` / `constructor` / `prototype` headers or multi-megabyte cell strings can pollute object prototypes or stall the UI thread during regex parsing.
- **Verification**: Executed unit test `46. Security Hardening: In-Memory OAuth Token Isolation & Spreadsheet Sanitization Guards` with adversarial cell values (`__proto__`, `CONSTRUCTOR`, `prototype`, and a 55,000-character currency string), confirming forbidden keys are stripped to `""`, cell strings are capped at 500 characters, and currency parsing completes in under 5ms.
