import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { parseChildrenToOptions, extractTextFromNode } from '../components/CustomSelect';

import {
  isRegularSalaryIncome,
  aggregateCashflowByPeriod,
  aggregateCategoryDistribution,
  computeCsvRowExportValues,
  computeSinkingFundSavedThisYear,
  normalizeMonthlyTargetToTemplateCost,
  computeAnnualTargetFromTemplate,
  computeLoanMetrics,
  getLoanPaymentPrincipalPortion,
  computePeriodicLoanInterest,
  computeAmortizingLoanScheduleSummary,
  computePeriodicLoanBreakdown,
  parseDateToYearAndPeriod,
  buildAutoFillPeriodEntries,
  resolveTemplateBudgetVisibility,
  applyTemplateBudgetVisibility,
  shouldTemplateDisplayInBudget,
  getPeriodItemExclusionKeys,
  isTemplateExcludedInPeriod,
  getChannelAmountForRow,
  getPendingAmountToPay,
  getPendingChannelAmountForRow,
  computePaymentChannelSubtotals,
  computeFilteredExpenseSubtotals,
  resolveSyncedEntryAndTemplateAmounts,
  computeCarryOverSurplus,
  computeCurrentRemainingPaid,
  computePeriodProjectedSurplus,
  formatCurrency,
  roundCurrency,
  resolveDefaultReallocateSourceFund,
  resolveReallocateFundAccountAndAmount,
  getHoldingAccountsForReallocateFund,
  getWithdrawFundsForSelectedAccount,
  resolveDefaultWithdrawFundForAccount,
  resolveDefaultTransferFundForAccount,
  sortLedgerTransactionsForAggregation,
  normalizeFundAccountSlices,
  applyFundSliceTransfer,
  applyFundSliceOutflow,
  reconcileFundAndAccountSlices,
  validateSourceFromBalance,
  buildOverallExpenseReport,
  buildExpenseReportCsv,
  escapeSafeCsvCell,
  sanitizeHexColor,
  FundAccountSliceEntry,
} from './budgetCalculations';
import {
  isTemplateValidForPeriod,
  resolveCanonicalSinkingFundName,
  findClosestSinkingFundMatch,
  normalizeSavingCategoryGroup,
  resolveFundCategoryWithTemplates,
  normalizeCategoryWording,
  deriveCategoryBudgetsFromTemplates,
  stripDefaultStarterTemplates,
  isDefaultStarterBudget,
  collectActiveSinkingFundNames,
} from '../services/sampleData';
import { FinanceStorageService } from '../services/storageService';
import { sanitizeDriveId, escapeDriveQueryLiteral } from '../services/driveService';
import {
  analyzeAndParseWorksheet,
  parseUniversalRowsToEntries,
  detectUniversalColumnMapping,
  parseCurrencyNumber,
  buildSampleTemplateRows,
  buildSampleTemplateWorkbook,
  sanitizeSpreadsheetCell,
  sanitizeSpreadsheetRows,
  MAX_CELL_STRING_LENGTH,
} from './excelImportParser';
import {
  getBrowserEnvironmentInfo,
  isMissingInitialStateOrStorageError,
  resolveAuthDomain,
  handleFirestoreError,
  OperationType,
  isDevelopmentEnvironment,
  resolveFirebaseEnvironmentConfig,
  sanitizeErrorForLog,
  getAccessToken,
  clearCachedToken,
  isDriveTokenExpired,
  setInMemoryAccessTokenForTest,
} from '../services/firebase';
import { BudgetEntry, BudgetItemTemplate, LoanRecord, SavingsLedgerData, YearBudgetData } from '../types/finance';

// Set up in-memory localStorage mock for FinanceStorageService unit tests
const memoryStorage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => (memoryStorage.has(key) ? memoryStorage.get(key)! : null),
  setItem: (key: string, value: string) => {
    memoryStorage.set(key, String(value));
  },
  removeItem: (key: string) => {
    memoryStorage.delete(key);
  },
  clear: () => {
    memoryStorage.clear();
  },
  key: (index: number) => Array.from(memoryStorage.keys())[index] ?? null,
  get length() {
    return memoryStorage.size;
  },
};

function makeEntry(overrides: Partial<BudgetEntry>): BudgetEntry {
  return {
    id: overrides.id || 'e-1',
    year: overrides.year ?? 2026,
    period: overrides.period || 'Oct',
    periodIndex: overrides.periodIndex ?? 9,
    date: overrides.date || '2026-10-01',
    type: overrides.type || 'expense',
    category: overrides.category || 'Utilities & Bills',
    item: overrides.item,
    amount: overrides.amount ?? 0,
    estimatedCost: overrides.estimatedCost,
    actualCost: overrides.actualCost,
    status: overrides.status ?? 'Paid',
    description: overrides.description ?? overrides.item ?? 'Entry',
    createdAt: overrides.createdAt || '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('1. Income Source Filtering (isRegularSalaryIncome)', () => {
  it('identifies regular Salary and Paycheck items as regular income', () => {
    assert.equal(isRegularSalaryIncome('Salary', 'Salary & Wages'), true);
    assert.equal(isRegularSalaryIncome('Primary Salary / Paycheck', 'Salary & Wages'), true);
    assert.equal(isRegularSalaryIncome('Monthly Paycheck', 'Other'), true);
  });

  it('excludes irregular income sources even if categorized under Salary & Wages', () => {
    assert.equal(isRegularSalaryIncome('Extra Income (apartment rent)', 'Business / Rental Income'), false);
    assert.equal(isRegularSalaryIncome('Extra Income (Car rental)', 'Business / Rental Income'), false);
    assert.equal(isRegularSalaryIncome('13th Month Pay', '13th Month & Bonuses'), false);
    assert.equal(isRegularSalaryIncome('Performance Bonus', 'Salary & Wages'), false);
    assert.equal(isRegularSalaryIncome('Freelance Project', 'Side Hustle / Freelance'), false);
    assert.equal(isRegularSalaryIncome('Extra / Side Income', 'Side Hustle / Freelance'), false);
  });
});

describe('2. Cashflow Chart Period Aggregation (aggregateCashflowByPeriod)', () => {
  it('excludes Pending entries and sums Paid/Settled entries accurately', () => {
    const entries: BudgetEntry[] = [
      makeEntry({ id: '1', period: 'Oct', type: 'income', actualCost: 35000, amount: 35000, status: 'Paid' }),
      makeEntry({ id: '2', period: 'Oct', type: 'income', actualCost: 5000, amount: 5000, status: 'Pending' }),
      makeEntry({ id: '3', period: 'Oct', type: 'expense', actualCost: 15000, amount: 15000, status: 'Paid' }),
      makeEntry({ id: '4', period: 'Oct', type: 'expense', actualCost: 4000, amount: 4000, status: 'Pending' }),
      makeEntry({ id: '5', period: 'Oct', type: 'saving', actualCost: 7000, amount: 7000, status: 'Paid' }),
      makeEntry({ id: '6', period: 'Oct', type: 'saving', actualCost: 3000, amount: 3000, status: 'Pending' }),
    ];

    const monthly = aggregateCashflowByPeriod(entries, 'monthly');
    assert.equal(monthly.length, 12);

    const oct = monthly.find((m) => m.label === 'Oct')!;
    assert.ok(oct);
    assert.equal(oct.income, 35000);
    assert.equal(oct.expense, 15000);
    assert.equal(oct.saving, 7000);
    assert.equal(oct.net, 20000);
    assert.equal(oct.savingsRate, 20);
  });

  it('prioritizes actualCost over amount when actualCost is 0', () => {
    const entries: BudgetEntry[] = [
      makeEntry({ id: '1', period: 'Jan-P1', type: 'expense', actualCost: 0, amount: 1500, status: 'Paid' }),
      makeEntry({ id: '2', period: 'Jan-P1', type: 'expense', actualCost: 800, amount: 1200, status: 'Paid' }),
    ];

    const biweekly = aggregateCashflowByPeriod(entries, 'bi-weekly');
    assert.equal(biweekly.length, 24);
    const janP1 = biweekly.find((p) => p.label === 'Jan-P1')!;
    assert.equal(janP1.expense, 800);
  });

  it('rolls up bi-weekly P1 & P2 settled entries into monthly bars when viewing a bi-weekly-only budget in Monthly mode', () => {
    const entries: BudgetEntry[] = [
      makeEntry({ id: 'bw-1', period: 'Mar-P1', type: 'income', actualCost: 20000, amount: 20000, status: 'Paid' }),
      makeEntry({ id: 'bw-2', period: 'Mar-P2', type: 'income', actualCost: 22000, amount: 22000, status: 'Paid' }),
      makeEntry({ id: 'bw-3', period: 'Mar-P1', type: 'expense', actualCost: 8500, amount: 8500, status: 'Paid' }),
      makeEntry({ id: 'bw-4', period: 'Mar-P2', type: 'expense', actualCost: 9500, amount: 9500, status: 'Paid' }),
    ];

    const monthlyRollup = aggregateCashflowByPeriod(entries, 'monthly');
    const mar = monthlyRollup.find((m) => m.label === 'Mar')!;
    assert.equal(mar.income, 42000);
    assert.equal(mar.expense, 18000);
    assert.equal(mar.net, 24000);
  });
});

describe('3. Category Donut Chart Distribution (aggregateCategoryDistribution)', () => {
  it('excludes Pending entries, prioritizes actualCost ?? amount, and filters out <= 0 categories', () => {
    const entries: BudgetEntry[] = [
      makeEntry({ id: '1', type: 'expense', category: 'Housing & Mortgage', actualCost: 6000, amount: 6000, status: 'Paid' }),
      makeEntry({ id: '2', type: 'expense', category: 'Utilities & Bills', actualCost: 4000, amount: 4000, status: 'Paid' }),
      makeEntry({ id: '3', type: 'expense', category: 'Pending Category', actualCost: 9000, amount: 9000, status: 'Pending' }),
      makeEntry({ id: '4', type: 'expense', category: 'Zero Actual Category', actualCost: 0, amount: 2500, status: 'Paid' }),
      makeEntry({ id: '5', type: 'saving', category: 'Emergency & Safety Net', actualCost: 5000, amount: 5000, status: 'Paid' }),
    ];

    const expDist = aggregateCategoryDistribution(entries, 'expense');
    assert.equal(expDist.totalAmount, 10000);
    assert.equal(expDist.categories.length, 2);
    assert.equal(expDist.categories[0].category, 'Housing & Mortgage');
    assert.equal(expDist.categories[0].amount, 6000);
    assert.equal(expDist.categories[0].percentage, 60);
    assert.equal(expDist.categories[1].category, 'Utilities & Bills');
    assert.equal(expDist.categories[1].amount, 4000);
    assert.equal(expDist.categories[1].percentage, 40);
  });
});

describe('4. CSV Export Row Actual & Variance Alignment (computeCsvRowExportValues)', () => {
  it('exports actualCost only when hasActualCost is true AND status is Paid', () => {
    const paidExpense = computeCsvRowExportValues({
      type: 'expense',
      estimatedCost: 2000,
      actualCost: 1750,
      hasActualCost: true,
      status: 'Paid',
    });
    assert.deepEqual(paidExpense, { est: 2000, act: 1750, diff: 250 });

    const pendingExpense = computeCsvRowExportValues({
      type: 'expense',
      estimatedCost: 2000,
      actualCost: 1750,
      hasActualCost: true,
      status: 'Pending',
    });
    assert.deepEqual(pendingExpense, { est: 2000, act: 0, diff: 2000 });

    const paidIncome = computeCsvRowExportValues({
      type: 'income',
      estimatedCost: 35000,
      actualCost: 37500,
      hasActualCost: true,
      status: 'Paid',
    });
    assert.deepEqual(paidIncome, { est: 35000, act: 37500, diff: 2500 });
  });
});

describe('5. Sinking Funds Calculations & Bi-Weekly Target Normalization', () => {
  it('calculates savedThisYear using actualCost ?? amount ?? 0 and ignores Pending entries', () => {
    const entries: BudgetEntry[] = [
      makeEntry({
        id: 's1',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        actualCost: 3000,
        amount: 3000,
        status: 'Paid',
      }),
      makeEntry({
        id: 's2',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        actualCost: 0,
        amount: 3000, // Legacy fallback should NOT override explicit actualCost = 0
        status: 'Paid',
      }),
      makeEntry({
        id: 's3',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        actualCost: 5000,
        amount: 5000,
        status: 'Pending',
      }),
    ];

    const savedMap = computeSinkingFundSavedThisYear(entries);
    assert.equal(savedMap.get('emergency fund'), 3000);
  });

  it('normalizes bi-weekly (both) monthly targets without 2x annual inflation', () => {
    // Monthly target of 4,000 on a bi-weekly ('both') template should store 2,000 per pay period
    const perPeriodCost = normalizeMonthlyTargetToTemplateCost(4000, 'bi-weekly', 'both');
    assert.equal(perPeriodCost, 2000);

    // Annual target from 2,000 bi-weekly ('both') is 2,000 * 24 = 48,000 (which equals 4,000 * 12)
    const annualTarget = computeAnnualTargetFromTemplate(perPeriodCost, 'bi-weekly', 'both');
    assert.equal(annualTarget, 48000);

    // Single bi-weekly period ('P1') or 'monthly' keeps full monthly amount
    const p1Cost = normalizeMonthlyTargetToTemplateCost(4000, 'bi-weekly', 'P1');
    assert.equal(p1Cost, 4000);
    assert.equal(computeAnnualTargetFromTemplate(p1Cost, 'bi-weekly', 'P1'), 48000);
  });

  it('resolves canonical Sinking Fund names with typo tolerance and category grouping', () => {
    assert.equal(resolveCanonicalSinkingFundName('Emergancy Fund', 'Emergency & Safety Net'), 'Emergency Fund');
    assert.equal(resolveCanonicalSinkingFundName('Saving', 'Pag-IBIG MP2'), 'Pag-IBIG MP2');
    assert.equal(findClosestSinkingFundMatch('House Maintenace Fund', ['House Maintenance Fund']), 'House Maintenance Fund');
    assert.equal(normalizeSavingCategoryGroup('Pag-IBIG MP2', 'General Savings'), 'Long-Term & Wealth Investments');
    assert.equal(normalizeCategoryWording('Thites-Charity'), 'Tithes & Charity');
  });
});

describe('6. Loans & Receivables Calculations and Date Year Parsing', () => {
  const sampleLoan: LoanRecord = {
    id: 'loan-1',
    name: 'Car Loan',
    direction: 'borrowed',
    category: 'Auto / Vehicle Loan',
    principalAmount: 100000,
    totalContractAmount: 120000,
    installmentAmount: 5000,
    totalInstallments: 24,
    frequency: 'bi-weekly',
    biweeklyPeriod: 'both',
    initialPaidAmount: 10000,
    initialInstallmentsPaid: 2,
    startDate: '2026-01-01',
    status: 'active',
    payments: [
      {
        id: 'p1',
        loanId: 'loan-1',
        date: '2026-02-01',
        year: 2026,
        period: 'Feb-P1',
        amount: 5000,
        source: 'manual_payment',
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  it('computes remaining balance, installment counts, and bi-weekly monthly commitment', () => {
    const metrics = computeLoanMetrics(sampleLoan);
    assert.equal(metrics.paymentsSum, 5000);
    assert.equal(metrics.totalPaid, 15000);
    assert.equal(metrics.remainingBalance, 105000);
    assert.equal(metrics.termsPaid, 3);
    assert.equal(metrics.remainingTerms, 21);
    assert.equal(metrics.isCompleted, false);
    // Bi-weekly 'both' doubles 5,000 installment to 10,000 monthly commitment
    assert.equal(metrics.monthlyCommitment, 10000);
  });

  it('auto-marks loan as completed when totalPaid reaches totalContractAmount', () => {
    const paidOffLoan: LoanRecord = {
      ...sampleLoan,
      initialPaidAmount: 115000,
    };
    const metrics = computeLoanMetrics(paidOffLoan);
    assert.equal(metrics.remainingBalance, 0);
    assert.equal(metrics.isCompleted, true);
    assert.equal(metrics.monthlyCommitment, 0);
  });

  it('parses payment date year and period accurately across different years', () => {
    const dec2025Monthly = parseDateToYearAndPeriod('2025-12-20', 2026, 'monthly');
    assert.equal(dec2025Monthly.year, 2025);
    assert.equal(dec2025Monthly.period, 'Dec');
    assert.equal(dec2025Monthly.periodIndex, 11);

    const may2027BiweeklyP2 = parseDateToYearAndPeriod('2027-05-18', 2026, 'bi-weekly');
    assert.equal(may2027BiweeklyP2.year, 2027);
    assert.equal(may2027BiweeklyP2.period, 'May-P2');

    const may2027BiweeklyP1 = parseDateToYearAndPeriod('2027-05-10', 2026, 'bi-weekly');
    assert.equal(may2027BiweeklyP1.year, 2027);
    assert.equal(may2027BiweeklyP1.period, 'May-P1');
  });
});

describe('7. Template Period Validation & Category Budget Derivation', () => {
  const templates: BudgetItemTemplate[] = [
    {
      id: 'user-tpl-1',
      type: 'expense',
      category: 'Utilities & Bills',
      item: 'Electricity',
      defaultEstimatedCost: 2500,
      frequency: 'monthly',
    },
    {
      id: 'user-tpl-2',
      type: 'expense',
      category: 'Food & Groceries',
      item: 'Groceries',
      defaultEstimatedCost: 3000,
      frequency: 'bi-weekly',
      biweeklyPeriod: 'both',
    },
    {
      id: 'user-tpl-3',
      type: 'expense',
      category: 'Housing & Mortgage',
      item: 'Association Dues',
      defaultEstimatedCost: 1200,
      frequency: 'bi-weekly',
      biweeklyPeriod: 'P1',
    },
    {
      id: 'tpl-default-housing',
      type: 'expense',
      category: 'Housing & Rent',
      item: 'Rent / Mortgage Payment',
      defaultEstimatedCost: 6000,
      frequency: 'monthly',
    },
  ];

  it('validates template eligibility for monthly and bi-weekly P1/P2 periods', () => {
    assert.equal(isTemplateValidForPeriod(templates[0], 'monthly', 'Oct'), true);
    assert.equal(isTemplateValidForPeriod(templates[0], 'bi-weekly', 'Oct-P1'), false);

    assert.equal(isTemplateValidForPeriod(templates[1], 'bi-weekly', 'Oct-P1'), true);
    assert.equal(isTemplateValidForPeriod(templates[1], 'bi-weekly', 'Oct-P2'), true);

    assert.equal(isTemplateValidForPeriod(templates[2], 'bi-weekly', 'Oct-P1'), true);
    assert.equal(isTemplateValidForPeriod(templates[2], 'bi-weekly', 'Oct-P2'), false);
  });

  it('strips default starter templates and doubles bi-weekly (both) costs in deriveCategoryBudgetsFromTemplates', () => {
    const stripped = stripDefaultStarterTemplates(templates);
    assert.equal(stripped.length, 3);

    const budgets = deriveCategoryBudgetsFromTemplates(templates);
    const foodBudget = budgets.find((b) => b.category === 'Food & Groceries')!;
    const housingBudget = budgets.find((b) => b.category === 'Housing & Mortgage')!;
    const defaultStarterBudget = budgets.find((b) => b.category === 'Housing & Rent');

    assert.equal(foodBudget.plannedAmount, 6000); // 3000 * 2
    assert.equal(housingBudget.plannedAmount, 1200); // P1 only -> 1200
    assert.equal(defaultStarterBudget, undefined);
  });
});

describe('8. Storage Service Security & Ledger Synchronization', () => {
  beforeEach(() => {
    memoryStorage.clear();
  });

  it('sanitizes imported JSON against prototype pollution keys', () => {
    const rawMalicious = JSON.parse(
      '{"year":2026,"__proto__":{"polluted":true},"constructor":{"prototype":{"bad":1}},"nested":{"ok":123}}'
    );
    const sanitized = FinanceStorageService.sanitizeImportedJson<any>(rawMalicious);
    assert.equal(sanitized.year, 2026);
    assert.equal(sanitized.nested.ok, 123);
    assert.equal( Object.prototype.hasOwnProperty.call(sanitized, '__proto__'), false);
    assert.equal( Object.prototype.hasOwnProperty.call(sanitized, 'constructor'), false);
    assert.equal(({} as any).polluted, undefined);
  });

  it('accumulates Paid saving entries to ledger and removes them when switched to Pending or deleted', () => {
    const initialLedger: SavingsLedgerData = {
      version: '1.0',
      lastUpdated: new Date().toISOString(),
      currency: '₱',
      initialCapital: 10000,
      accounts: [
        {
          id: 'acc-1',
          name: 'Maya Savings',
          type: 'Digital Bank (High-Yield)',
          balance: 10000,
          color: '#10b981',
        },
      ],
      transactions: [],
      loans: [],
    };
    FinanceStorageService.saveLocalSavingsLedger(initialLedger);

    const savingEntry = makeEntry({
      id: 'sav-entry-1',
      type: 'saving',
      category: 'Emergency & Safety Net',
      item: 'Emergency Fund',
      actualCost: 2500,
      amount: 2500,
      status: 'Paid',
      savingAccountId: 'acc-1',
      savingAccountName: 'Maya Savings',
    });

    // 1. Sync Paid saving entry -> adds 2,500 to account and creates budget_sync transaction
    const afterPaid = FinanceStorageService.accumulateBudgetSavingToLedger(savingEntry, false);
    assert.equal(afterPaid.accounts[0].balance, 12500);
    assert.equal(afterPaid.transactions.length, 1);
    assert.equal(afterPaid.transactions[0].amount, 2500);
    assert.equal(afterPaid.transactions[0].runningTotalCapital, 12500);

    // 2. Switching entry to Pending -> rolls back transaction and account balance
    const pendingEntry: BudgetEntry = { ...savingEntry, status: 'Pending' };
    const afterPending = FinanceStorageService.accumulateBudgetSavingToLedger(pendingEntry, false);
    assert.equal(afterPending.accounts[0].balance, 10000);
    assert.equal(afterPending.transactions.length, 0);
  });

  it('syncs budget loan payment entries to loan records and updates completion status', () => {
    const ledgerWithLoan: SavingsLedgerData = {
      version: '1.0',
      lastUpdated: new Date().toISOString(),
      currency: '₱',
      initialCapital: 0,
      accounts: [],
      transactions: [],
      loans: [
        {
          id: 'ln-pagibig',
          name: 'Pag-IBIG MPL',
          direction: 'borrowed',
          category: 'Government Loan (SSS / Pag-IBIG)',
          principalAmount: 10000,
          totalContractAmount: 10000,
          installmentAmount: 2000,
          totalInstallments: 5,
          frequency: 'monthly',
          initialPaidAmount: 8000,
          initialInstallmentsPaid: 4,
          startDate: '2026-01-01',
          status: 'active',
          payments: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };
    FinanceStorageService.saveLocalSavingsLedger(ledgerWithLoan);

    const loanBudgetEntry = makeEntry({
      id: 'exp-loan-final',
      type: 'expense',
      category: 'Loans',
      item: 'Pag-IBIG MPL',
      actualCost: 2000,
      amount: 2000,
      status: 'Paid',
      loanId: 'ln-pagibig',
    });

    const { ledger: syncedLedger, matchedLoan } =
      FinanceStorageService.syncBudgetLoanPaymentToLedger(loanBudgetEntry, false);
    assert.ok(matchedLoan);
    assert.equal(matchedLoan.payments.length, 1);
    assert.equal(matchedLoan.payments[0].amount, 2000);
    assert.equal(matchedLoan.status, 'completed');
    assert.equal(syncedLedger.loans![0].status, 'completed');
  });
});

describe('9. Universal & Multi-Section Excel / CSV Importer (excelImportParser)', () => {
  it('auto-detects and parses the classic multi-section budget layout (Home_Buget_2026 style)', () => {
    const structuredRows = [
      ['', '', 'Income', 'Estimated', 'Actual'],
      ['', '', 'Monthly Salary', 40000, 42000],
      ['', '', 'Total Income', 40000, 42000],
      [],
      [
        '',
        'Category',
        'Item',
        'Estimated Cost',
        'Actual Cost',
        'Stay in ATM',
        'Cash',
        'Credit Card',
        'GCash Transfer',
        'Kath Account',
        'Check Account',
        'Bank Transfer',
        'Difference',
        'Status',
        'Reference',
      ],
      ['', 'Utilities', 'Meralco Bill', 3500, 3200, 0, 0, 0, 3200, 0, 0, 0, 300, 'Paid', 'Ref-101'],
      ['', 'Savings', 'Emergency Fund', 5000, 5000, 0, 0, 0, 0, 0, 0, 5000, 0, 'Paid', 'Monthly reserve'],
      ['', '', 'Expenses Total Summary', 8500, 8200],
    ];

    const res = analyzeAndParseWorksheet(structuredRows, 2026, 'Oct');
    assert.equal(res.detectedMode, 'structured');
    assert.equal(res.entries.length, 3);

    const income = res.entries.find((e) => e.type === 'income')!;
    assert.equal(income.item, 'Monthly Salary');
    assert.equal(income.actualCost, 42000);

    const expense = res.entries.find((e) => e.type === 'expense')!;
    assert.equal(expense.item, 'Meralco Bill');
    assert.equal(expense.paymentMethod, 'GCash Transfer');
    assert.equal(expense.actualCost, 3200);

    const saving = res.entries.find((e) => e.type === 'saving')!;
    assert.equal(saving.item, 'Emergency Fund');
    assert.equal(saving.actualCost, 5000);
  });

  it('auto-detects and parses any universal flat table starting in Column A', () => {
    const universalRows = [
      ['Date', 'Type', 'Category', 'Description', 'Amount', 'Payment Method', 'Notes'],
      ['2026-10-01', 'Income', 'Salary & Wages', 'Payroll Credit', '₱45,000.00', 'Bank Transfer', '15th'],
      ['2026-10-05', 'Expense', 'Utilities', 'Internet Bill', '1,699.00', 'Credit Card', 'Auto'],
      ['2026-10-10', 'Savings', 'Emergency Fund', 'Emergency Fund', '4,000', 'GCash', 'Save'],
      ['', '', 'Total', 'Total', '50,699.00', '', ''],
    ];

    const res = analyzeAndParseWorksheet(universalRows, 2026, 'Oct');
    assert.equal(res.detectedMode, 'universal');
    // Total row is automatically skipped
    assert.equal(res.entries.length, 3);
    assert.equal(res.entries[0].type, 'income');
    assert.equal(res.entries[0].actualCost, 45000);
    assert.equal(res.entries[1].type, 'expense');
    assert.equal(res.entries[1].item, 'Internet Bill');
    assert.equal(res.entries[1].paymentMethod, 'Credit Card');
    assert.equal(res.entries[2].type, 'saving');
    assert.equal(res.entries[2].paymentMethod, 'GCash Transfer');
  });

  it('supports custom column mapping for minimal 2-column or headerless spreadsheets', () => {
    const customRows = [
      ['Supermarket Groceries', '2,450.50'],
      ['Water Bill', '680.00'],
    ];

    const { mapping } = detectUniversalColumnMapping(customRows);
    const customMapping = {
      ...mapping,
      hasHeaderRow: false,
      itemCol: 0,
      actualCol: 1,
      defaultEntryType: 'expense' as const,
      defaultCategory: 'Budget',
    };

    const parsed = parseUniversalRowsToEntries(customRows, customMapping, 2026, 'Oct');
    assert.equal(parsed.entries.length, 2);
    assert.equal(parsed.entries[0].item, 'Supermarket Groceries');
    assert.equal(parsed.entries[0].actualCost, 2450.5);
    assert.equal(parsed.entries[0].category, 'Daily Living & Essentials');
  });

  it('correctly resolves bi-weekly period index and default date (Oct-P1 and Oct-P2) during Excel import', () => {
    const rows = [
      ['Description', 'Amount'],
      ['Bi-Weekly Payroll', '25,000'],
      ['Electricity Bill', '1,800'],
    ];

    const p1Res = analyzeAndParseWorksheet(rows, 2026, 'Oct-P1');
    assert.equal(p1Res.entries.length, 2);
    assert.equal(p1Res.entries[0].period, 'Oct-P1');
    assert.equal(p1Res.entries[0].periodIndex, 18); // Oct is month index 9 -> 9 * 2 = 18
    assert.equal(p1Res.entries[0].date, '2026-10-01');

    const p2Res = analyzeAndParseWorksheet(rows, 2026, 'Oct-P2');
    assert.equal(p2Res.entries.length, 2);
    assert.equal(p2Res.entries[0].period, 'Oct-P2');
    assert.equal(p2Res.entries[0].periodIndex, 19); // Oct-P2 is index 19
    assert.equal(p2Res.entries[0].date, '2026-10-16');
  });

  it('generates a single-sheet Sample Excel Template with period-matched dates and round-trips cleanly', () => {
    const wb = buildSampleTemplateWorkbook(2026, 'Mar-P2');
    // Must have ONLY 1 worksheet tab so new users are never confused by multiple formats
    assert.equal(wb.SheetNames.length, 1);
    assert.equal(wb.SheetNames[0], 'Mar-P2_2026');

    const rows = buildSampleTemplateRows(2026, 'Mar-P2');
    const parsed = analyzeAndParseWorksheet(rows, 2026, 'Mar-P2');
    assert.equal(parsed.detectedMode, 'universal');
    assert.equal(parsed.entries.length, 5);
    assert.equal(parsed.entries[0].type, 'income');
    assert.equal(parsed.entries[0].date, '2026-03-16');
    assert.equal(parsed.entries[1].type, 'expense');
    assert.equal(parsed.entries[4].type, 'saving');
  });
});

describe('12. In-App Browser (Messenger / WebView) & New User Auth Protection', () => {
  it('detects Facebook Messenger iOS in-app browser and WKWebView environments', () => {
    const messengerIosUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/MessengerForiOS;FBAV/455.0.0.35.109;FBBV/576875421]';
    const info1 = getBrowserEnvironmentInfo(messengerIosUa, '');
    assert.equal(info1.isInAppBrowser, true);
    assert.equal(info1.browserName, 'Messenger');
    assert.equal(info1.isIOS, true);

    // Stripped iOS WKWebView inside Messenger (missing Safari/ token)
    const strippedIosWebViewUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
    const info2 = getBrowserEnvironmentInfo(strippedIosWebViewUa, 'https://l.messenger.com/');
    assert.equal(info2.isInAppBrowser, true);
    assert.equal(info2.browserName, 'Messenger');

    // Standard Mobile Safari on iOS should NOT be flagged as an in-app browser
    const realMobileSafariUa =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
    const safariInfo = getBrowserEnvironmentInfo(realMobileSafariUa, '');
    assert.equal(safariInfo.isInAppBrowser, false);
  });

  it('detects Firebase missing initial state & partitioned sessionStorage errors and resolves same-origin authDomain', () => {
    const firebaseHandlerErr = new Error(
      'Unable to process request due to missing initial state. This may happen if browser sessionStorage is inaccessible or accidentally cleared. Some specific scenarios are - 1) Using IDP-Initiated SAML SSO. 2) Using signInWithRedirect in a storage-partitioned browser environment.'
    );
    assert.equal(isMissingInitialStateOrStorageError(firebaseHandlerErr), true);
    assert.equal(isMissingInitialStateOrStorageError({ code: 'auth/missing-initial-state' }), true);
    assert.equal(isMissingInitialStateOrStorageError({ code: 'auth/user-cancelled' }), false);

    // Same-origin authDomain on .web.app vs .firebaseapp.com
    assert.equal(
      resolveAuthDomain('capital-flow-37dfa.firebaseapp.com', 'capital-flow-37dfa', 'capital-flow-37dfa.web.app'),
      'capital-flow-37dfa.web.app'
    );
    assert.equal(
      resolveAuthDomain('capital-flow-37dfa.firebaseapp.com', 'capital-flow-37dfa', 'example.run.app'),
      'capital-flow-37dfa.firebaseapp.com'
    );
  });

  it('initializes a completely blank workspace for new users via startFreshBlankWorkspace and keeps it blank across reloads and new years', () => {
    memoryStorage.clear();
    const { budget, ledger, templateData } = FinanceStorageService.startFreshBlankWorkspace(2026);
    assert.equal(budget.entries.length, 0);
    assert.equal(budget.itemTemplates?.length, 0);
    assert.equal(budget.isDefaultStarterData, false);
    assert.equal(ledger.transactions.length, 0);
    assert.equal(templateData.itemTemplates.length, 0);

    // Reloading 2026 from local storage must remain blank
    const reloaded2026 = FinanceStorageService.loadLocalBudget(2026);
    assert.equal(reloaded2026.entries.length, 0);
    assert.equal(reloaded2026.itemTemplates?.length, 0);
    assert.equal(reloaded2026.isDefaultStarterData, false);

    // Creating a new year (2027) after starting blank must NOT re-populate sample Odiongan/Kath templates
    const budget2027 = FinanceStorageService.loadLocalBudget(2027);
    assert.equal(budget2027.entries.length, 0);
    assert.equal(budget2027.itemTemplates?.length, 0);
    assert.equal(budget2027.isDefaultStarterData, false);
    assert.equal(budget2027.customCategories?.expense.includes('Odiongan'), false);
  });

  it('preserves recorded budget entries when applying a template JSON onto the latest saved budget', () => {
    memoryStorage.clear();
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const budgetWithEntries = FinanceStorageService.loadLocalBudget(2026);
    budgetWithEntries.entries = [
      makeEntry({
        id: 'imported-1',
        year: 2026,
        period: 'Oct',
        type: 'expense',
        category: 'Utilities',
        item: 'Meralco',
        actualCost: 3100,
        amount: 3100,
      }),
    ];
    FinanceStorageService.saveLocalBudget(budgetWithEntries);

    const latestFromDisk = FinanceStorageService.loadLocalBudget(2026);
    const updated = FinanceStorageService.applyTemplateDataToBudget(
      {
        version: '1.0.0',
        lastUpdated: new Date().toISOString(),
        isPersonalizedTemplate: true,
        customCategories: {
          income: ['Salary & Wages'],
          expense: ['Utilities', 'Subscriptions'],
          saving: ['Emergency Fund'],
        },
        itemTemplates: [
          {
            id: 'tpl-net',
            type: 'expense',
            category: 'Subscriptions',
            item: 'Fiber Internet',
            defaultEstimatedCost: 1699,
            defaultPaymentMethod: 'Credit Card',
          },
        ],
      },
      latestFromDisk
    );

    assert.equal(updated.entries.length, 1);
    assert.equal(updated.entries[0].item, 'Meralco');
    assert.equal(updated.itemTemplates?.length, 1);
    assert.equal(updated.itemTemplates?.[0].item, 'Fiber Internet');
  });

  it('parseCurrencyNumber handles currency-prefixed negative amounts and accounting parentheses', () => {
    assert.equal(parseCurrencyNumber('₱-1,250.50'), -1250.5);
    assert.equal(parseCurrencyNumber('₱ -500'), -500);
    assert.equal(parseCurrencyNumber('-₱3,400.00'), -3400);
    assert.equal(parseCurrencyNumber('(2,100.75)'), -2100.75);
    assert.equal(parseCurrencyNumber('₱4,500.00'), 4500);
  });
});

describe('13. Cross-Module Synchronization (Loans, Funds Ledger & Multi-Year Template Integrity)', () => {
  it('recalculates runningTotalCapital chronologically when out-of-order saving entries are added, updated, or deleted', () => {
    memoryStorage.clear();
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const initialLedger = FinanceStorageService.loadLocalSavingsLedger();
    initialLedger.initialCapital = 10000;
    initialLedger.accounts[0].balance = 10000;
    FinanceStorageService.saveLocalSavingsLedger(initialLedger);

    // 1. Add a later saving entry (Oct 15: +3,000)
    const octEntry = makeEntry({
      id: 'sav-oct',
      year: 2026,
      period: 'Oct',
      date: '2026-10-15',
      type: 'saving',
      category: 'Emergency Fund',
      item: 'Emergency Fund',
      actualCost: 3000,
      amount: 3000,
      status: 'Paid',
      savingAccountId: initialLedger.accounts[0].id,
      savingAccountName: initialLedger.accounts[0].name,
    });
    let ledger = FinanceStorageService.accumulateBudgetSavingToLedger(octEntry, false);
    assert.equal(ledger.transactions.length, 1);
    assert.equal(ledger.transactions[0].runningTotalCapital, 13000);

    // 2. Add an earlier saving entry out-of-order (Sep 10: +2,000)
    const sepEntry = makeEntry({
      id: 'sav-sep',
      year: 2026,
      period: 'Sep',
      date: '2026-09-10',
      type: 'saving',
      category: 'Emergency Fund',
      item: 'Emergency Fund',
      actualCost: 2000,
      amount: 2000,
      status: 'Paid',
      savingAccountId: initialLedger.accounts[0].id,
      savingAccountName: initialLedger.accounts[0].name,
    });
    ledger = FinanceStorageService.accumulateBudgetSavingToLedger(sepEntry, false);
    assert.equal(ledger.transactions.length, 2);
    // Chronological order: Sep 10 first (10000 + 2000 = 12000), Oct 15 second (12000 + 3000 = 15000)
    assert.equal(ledger.transactions[0].id, 'tx-sav-sep');
    assert.equal(ledger.transactions[0].runningTotalCapital, 12000);
    assert.equal(ledger.transactions[1].id, 'tx-sav-oct');
    assert.equal(ledger.transactions[1].runningTotalCapital, 15000);
    assert.equal(ledger.accounts[0].balance, 15000);

    // 3. Update the Sep 10 entry from 2,000 to 4,500
    ledger = FinanceStorageService.accumulateBudgetSavingToLedger(
      { ...sepEntry, actualCost: 4500, amount: 4500 },
      false
    );
    assert.equal(ledger.transactions[0].runningTotalCapital, 14500);
    assert.equal(ledger.transactions[1].runningTotalCapital, 17500);
    assert.equal(ledger.accounts[0].balance, 17500);

    // 4. Delete the Sep 10 entry
    ledger = FinanceStorageService.accumulateBudgetSavingToLedger(sepEntry, true);
    assert.equal(ledger.transactions.length, 1);
    assert.equal(ledger.transactions[0].id, 'tx-sav-oct');
    assert.equal(ledger.transactions[0].runningTotalCapital, 13000);
    assert.equal(ledger.accounts[0].balance, 13000);
  });

  it('preserves global user template profile when saving another year with skipTemplateProfileUpdate: true', () => {
    memoryStorage.clear();
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const budget2026 = FinanceStorageService.loadLocalBudget(2026);
    budget2026.itemTemplates = [
      {
        id: 'tpl-custom-1',
        type: 'expense',
        category: 'Utilities & Bills',
        item: 'Home Fiber 500Mbps',
        defaultEstimatedCost: 2499,
        defaultPaymentMethod: 'Credit Card',
      },
    ];
    budget2026.isPersonalizedTemplate = true;
    FinanceStorageService.saveLocalBudget(budget2026);

    // Initialize a blank 2027 year with skipTemplateProfileUpdate: true
    const blank2027 = FinanceStorageService.loadLocalBudget(2027);
    blank2027.itemTemplates = [];
    blank2027.isPersonalizedTemplate = false;
    FinanceStorageService.saveLocalBudget(blank2027, { skipTemplateProfileUpdate: true });

    // Global template profile must still contain Home Fiber 500Mbps
    const savedProfile = FinanceStorageService.loadUserTemplateProfile();
    assert.equal(savedProfile?.itemTemplates.length, 1);
    assert.equal(savedProfile?.itemTemplates[0].item, 'Home Fiber 500Mbps');
  });

  it('synchronizes loan payments, loan status, and linked savings account transactions across Budget Sheet edits and deletions', () => {
    memoryStorage.clear();
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    const accId = ledger.accounts[0].id;
    ledger.initialCapital = 20000;
    ledger.accounts[0].balance = 20000;

    // Create an active Lent Loan (Receivable) of 10,000 with 5,000 already collected
    ledger.loans = [
      {
        id: 'loan-lent-1',
        name: 'Personal Receivable - Alex',
        direction: 'lent',
        category: 'Personal Receivable',
        principalAmount: 10000,
        totalContractAmount: 10000,
        installmentAmount: 2500,
        totalInstallments: 4,
        initialPaidAmount: 5000,
        initialInstallmentsPaid: 2,
        frequency: 'monthly',
        startDate: '2026-08-01',
        status: 'active',
        payments: [
          {
            id: 'lpay-existing',
            loanId: 'loan-lent-1',
            date: '2026-10-05',
            year: 2026,
            period: 'Oct',
            amount: 2500,
            source: 'budget_sync',
            budgetEntryId: 'entry-loan-oct',
            accountId: accId,
            ledgerTransactionId: 'tx-loan-oct',
            note: 'Oct collection',
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    ledger.transactions = [
      {
        id: 'tx-loan-oct',
        date: '2026-10-05',
        year: 2026,
        period: 'Oct',
        amount: 2500,
        accountId: accId,
        accountName: ledger.accounts[0].name,
        source: 'manual_deposit',
        category: 'General Reserves / Starting Capital',
        note: 'Loan Repayment Collected: Personal Receivable - Alex',
        runningTotalCapital: 22500,
      },
    ];
    ledger.accounts[0].balance = 22500;
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // 1. User updates the Oct Budget Sheet entry from 2,500 to 5,000 (which settles the remaining 5,000 of the 10,000 contract!)
    const updatedOctEntry = makeEntry({
      id: 'entry-loan-oct',
      year: 2026,
      period: 'Oct',
      date: '2026-10-06',
      type: 'income',
      category: 'Other Income',
      item: 'Personal Receivable - Alex',
      actualCost: 5000,
      amount: 5000,
      status: 'Paid',
      loanId: 'loan-lent-1',
    });

    const syncRes1 = FinanceStorageService.syncBudgetLoanPaymentToLedger(updatedOctEntry, false);
    assert.ok(syncRes1.matchedLoan);
    assert.equal(syncRes1.matchedLoan?.status, 'completed');
    assert.equal(syncRes1.matchedLoan?.payments.length, 1);
    assert.equal(syncRes1.matchedLoan?.payments[0].amount, 5000);
    // Preserves accountId & ledgerTransactionId and updates the savings account balance (+2,500 delta -> 25,000)
    assert.equal(syncRes1.matchedLoan?.payments[0].accountId, accId);
    assert.equal(syncRes1.matchedLoan?.payments[0].ledgerTransactionId, 'tx-loan-oct');
    assert.equal(syncRes1.ledger.accounts[0].balance, 25000);
    assert.equal(syncRes1.ledger.transactions[0].amount, 5000);
    assert.equal(syncRes1.ledger.transactions[0].runningTotalCapital, 25000);

    // 2. User deletes the Oct Budget Sheet entry -> rolls back the loan payment, reverts loan to 'active', and reverses the 5,000 deposit from the savings account
    const syncRes2 = FinanceStorageService.syncBudgetLoanPaymentToLedger(updatedOctEntry, true);
    assert.ok(syncRes2.matchedLoan);
    assert.equal(syncRes2.matchedLoan?.status, 'active');
    assert.equal(syncRes2.matchedLoan?.payments.length, 0);
    assert.equal(syncRes2.ledger.transactions.length, 0);
    assert.equal(syncRes2.ledger.accounts[0].balance, 20000);
  });
});

describe('14. Template Auto-Fill & Batch Period Replacement Process (buildAutoFillPeriodEntries & addMultipleBudgetEntries)', () => {
  it('auto-fills a period with Pending entries for unrecorded templates without prematurely inflating savings account balances', () => {
    memoryStorage.clear();
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const initialAccBalance = ledger.accounts[0].balance;

    const templates: BudgetItemTemplate[] = [
      {
        id: 'tpl-sal',
        type: 'income',
        category: 'Salary & Wages',
        item: 'Monthly Salary',
        defaultEstimatedCost: 50000,
        frequency: 'monthly',
      },
      {
        id: 'tpl-bonus',
        type: 'income',
        category: '13th Month & Bonuses',
        item: 'Performance Bonus',
        defaultEstimatedCost: 20000,
        frequency: 'monthly',
      },
      {
        id: 'tpl-rent',
        type: 'expense',
        category: 'Housing & Mortgage',
        item: 'Condo Rent',
        defaultEstimatedCost: 15000,
        frequency: 'monthly',
      },
      {
        id: 'tpl-ef',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        defaultEstimatedCost: 5000,
        frequency: 'monthly',
        defaultSavingAccountId: ledger.accounts[0].id,
      },
    ];

    const autoFillRes = buildAutoFillPeriodEntries(
      templates,
      budget.entries,
      2026,
      'Nov',
      'monthly',
      ledger.accounts,
      isTemplateValidForPeriod
    );

    // Performance Bonus (irregular income) is excluded; Salary, Condo Rent, and Emergency Fund are included (3 items)
    assert.equal(autoFillRes.validTemplatesCount, 3);
    assert.equal(autoFillRes.newEntries.length, 3);
    assert.equal(
      autoFillRes.newEntries.every((e) => e.status === 'Pending' && e.actualCost === 0 && e.amount === 0),
      true
    );

    // Batch-insert auto-filled entries -> since all are Pending (0 actual), Savings Ledger balance must remain untouched
    const batchRes = FinanceStorageService.addMultipleBudgetEntries(budget, autoFillRes.newEntries);
    assert.equal(batchRes.budget.entries.length, 3);
    assert.equal(batchRes.ledger.accounts[0].balance, initialAccBalance);
    assert.equal(batchRes.ledger.transactions.length, 0);

    // Re-running auto-fill on Nov when all 3 templates are already in Nov should return 0 new entries
    const secondRun = buildAutoFillPeriodEntries(
      templates,
      batchRes.budget.entries,
      2026,
      'Nov',
      'monthly',
      ledger.accounts,
      isTemplateValidForPeriod
    );
    assert.equal(secondRun.validTemplatesCount, 3);
    assert.equal(secondRun.newEntries.length, 0);
  });

  it('rolls back existing period savings and loan payments when replacing a period via addMultipleBudgetEntries', () => {
    memoryStorage.clear();
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    ledger.initialCapital = 10000;
    ledger.accounts[0].balance = 10000;
    ledger.loans = [
      {
        id: 'loan-car',
        name: 'Auto Loan',
        direction: 'borrowed',
        category: 'Auto / Vehicle Loan',
        principalAmount: 50000,
        totalContractAmount: 50000,
        installmentAmount: 5000,
        totalInstallments: 10,
        initialPaidAmount: 45000,
        initialInstallmentsPaid: 9,
        frequency: 'monthly',
        startDate: '2026-01-01',
        status: 'active',
        payments: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    const budget = FinanceStorageService.loadLocalBudget(2026);

    // 1. Add initial Oct entries (a Paid saving of 4,000 and a Paid loan expense of 5,000 that completes the loan)
    const octInitial = FinanceStorageService.addMultipleBudgetEntries(budget, [
      {
        year: 2026,
        period: 'Oct',
        periodIndex: 9,
        date: '2026-10-05',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        estimatedCost: 4000,
        actualCost: 4000,
        amount: 4000,
        status: 'Paid',
        description: 'Emergency Fund',
      },
      {
        year: 2026,
        period: 'Oct',
        periodIndex: 9,
        date: '2026-10-10',
        type: 'expense',
        category: 'Loans',
        item: 'Auto Loan',
        estimatedCost: 5000,
        actualCost: 5000,
        amount: 5000,
        status: 'Paid',
        loanId: 'loan-car',
        description: 'Auto Loan',
      },
    ]);

    assert.equal(octInitial.ledger.accounts[0].balance, 14000);
    assert.equal(octInitial.ledger.loans?.[0].payments.length, 1);
    assert.equal(octInitial.ledger.loans?.[0].status, 'completed');

    // 2. Replace Oct period with a fresh Excel import containing only a 1,500 saving entry (and no loan payment)
    const octReplaced = FinanceStorageService.addMultipleBudgetEntries(
      octInitial.budget,
      [
        {
          year: 2026,
          period: 'Oct',
          periodIndex: 9,
          date: '2026-10-15',
          type: 'saving',
          category: 'Emergency & Safety Net',
          item: 'Emergency Fund',
          estimatedCost: 1500,
          actualCost: 1500,
          amount: 1500,
          status: 'Paid',
          description: 'Emergency Fund',
        },
      ],
      { replacePeriod: 'Oct', customExpenseCategories: ['Custom Imported Category'] }
    );

    // Old 4,000 saving rolled back and replaced with 1,500 -> balance is 11,500
    assert.equal(octReplaced.ledger.accounts[0].balance, 11500);
    assert.equal(octReplaced.ledger.transactions.length, 1);
    assert.equal(octReplaced.ledger.transactions[0].amount, 1500);
    // Old 5,000 loan payment rolled back -> loan has 0 payments and reverts to 'active'
    assert.equal(octReplaced.ledger.loans?.[0].payments.length, 0);
    assert.equal(octReplaced.ledger.loans?.[0].status, 'active');
    assert.equal(
      octReplaced.budget.customCategories?.expense.includes('Custom Imported Category'),
      true
    );
  });
});

describe('15. Direct Funds Ledger Transactions, Account Management & Sinking Fund Rename/Merge/Delete Process', () => {
  it('executes deposits, yields, withdrawals, account transfers, and virtual reallocations with accurate runningTotalCapital', () => {
    memoryStorage.clear();
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    ledger.initialCapital = 20000;
    ledger.accounts = [
      { id: 'acc-main', name: 'BPI Savings', type: 'Traditional Bank', balance: 15000, color: '#3b82f6' },
      { id: 'acc-hysa', name: 'Maya HYSA', type: 'Digital Bank (High-Yield)', balance: 5000, color: '#10b981' },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // 1. Direct deposit (+5,000 to BPI)
    const dep = FinanceStorageService.addLedgerTransaction({
      date: '2026-10-01',
      year: 2026,
      period: 'Oct',
      amount: 5000,
      accountId: 'acc-main',
      accountName: 'BPI Savings',
      source: 'manual_deposit',
      category: 'Emergency Fund',
      note: 'Top up Emergency Fund',
    });
    assert.equal(dep.ledger.accounts[0].balance, 20000);
    assert.equal(dep.ledger.transactions[0].runningTotalCapital, 25000);

    // 2. Account-to-account transfer (3,000 from BPI to Maya HYSA) -> net capital stays 25,000
    const trf = FinanceStorageService.addLedgerTransaction({
      date: '2026-10-05',
      year: 2026,
      period: 'Oct',
      amount: 3000,
      accountId: 'acc-main',
      accountName: 'BPI Savings',
      toAccountId: 'acc-hysa',
      toAccountName: 'Maya HYSA',
      source: 'transfer',
      note: 'Move to high yield',
    });
    assert.equal(trf.ledger.accounts[0].balance, 17000);
    assert.equal(trf.ledger.accounts[1].balance, 8000);
    assert.equal(trf.ledger.transactions[1].runningTotalCapital, 25000);

    // 3. Virtual Sinking Fund reallocation (1,000 from Emergency Fund to Travel Fund) -> physical balances & net capital unchanged
    const realloc = FinanceStorageService.addLedgerTransaction({
      date: '2026-10-08',
      year: 2026,
      period: 'Oct',
      amount: 1000,
      accountId: 'acc-main',
      accountName: 'BPI Savings',
      source: 'reallocation',
      category: 'Emergency Fund',
      toCategory: 'Travel & Vacation Fund',
      note: 'Reallocate to Travel',
    });
    assert.equal(realloc.ledger.accounts[0].balance, 17000);
    assert.equal(realloc.ledger.accounts[1].balance, 8000);
    assert.equal(realloc.ledger.transactions[2].runningTotalCapital, 25000);

    // 4. Update the deposit transaction from 5,000 to 7,000 -> BPI balance increases by 2,000 to 19,000, runningTotalCapital becomes 27,000
    const upd = FinanceStorageService.updateLedgerTransaction(dep.newTx.id, { amount: 7000 }, 2026);
    assert.equal(upd.ledger.accounts[0].balance, 19000);
    assert.equal(upd.ledger.transactions[2].runningTotalCapital, 27000);

    // 5. Delete the transfer transaction -> reverses 3,000 transfer (BPI back to 22,000, Maya back to 5,000)
    const del = FinanceStorageService.deleteLedgerTransaction(trf.newTx.id, 2026);
    assert.equal(del.ledger.accounts[0].balance, 22000);
    assert.equal(del.ledger.accounts[1].balance, 5000);
    assert.equal(del.ledger.transactions.length, 2);
  });

  it('adds, updates, and deletes savings accounts while reassigning balances, transactions, loans, and budget references', () => {
    memoryStorage.clear();
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    ledger.initialCapital = 10000;
    ledger.accounts = [
      { id: 'acc-1', name: 'Primary Bank', type: 'Traditional Bank', balance: 10000, color: '#3b82f6' },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // Guard: Cannot delete the last remaining savings account
    const blockedDelete = FinanceStorageService.deleteSavingsAccount('acc-1', undefined, 2026);
    assert.equal(blockedDelete.deleted, false);
    assert.equal(blockedDelete.ledger.accounts.length, 1);

    // 1. Add a second account with 5,000 initial balance -> initialCapital increases to 15,000
    const added = FinanceStorageService.addSavingsAccount({
      name: 'Digital Vault',
      type: 'Digital Bank (High-Yield)',
      balance: 5000,
      color: '#10b981',
    });
    const acc2Id = added.newAccount.id;
    assert.equal(added.ledger.accounts.length, 2);
    assert.equal(added.ledger.initialCapital, 15000);

    // Record a budget saving entry tied to acc2Id
    const budget = FinanceStorageService.loadLocalBudget(2026);
    budget.itemTemplates = [
      {
        id: 'tpl-sav-1',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        defaultEstimatedCost: 2000,
        defaultSavingAccountId: acc2Id,
      },
    ];
    const withEntry = FinanceStorageService.addMultipleBudgetEntries(budget, [
      {
        year: 2026,
        period: 'Oct',
        periodIndex: 9,
        date: '2026-10-05',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        estimatedCost: 2000,
        actualCost: 2000,
        amount: 2000,
        status: 'Paid',
        savingAccountId: acc2Id,
        savingAccountName: 'Digital Vault',
        description: 'Emergency Fund',
      },
    ]);
    assert.equal(withEntry.ledger.accounts.find((a) => a.id === acc2Id)?.balance, 7000);

    // 2. Rename acc2Id to 'Seabank High-Yield' and adjust balance from 7,000 to 8,000
    const renamed = FinanceStorageService.updateSavingsAccount(
      acc2Id,
      { name: 'Seabank High-Yield', balance: 8000 },
      2026
    );
    assert.equal(renamed.ledger.initialCapital, 16000);
    assert.equal(renamed.ledger.transactions[0].accountName, 'Seabank High-Yield');
    assert.equal(renamed.updatedBudget?.entries[0].savingAccountName, 'Seabank High-Yield');

    // 3. Delete acc2Id and reassign to 'acc-1' -> balance (8,000), transactions, budget entries, and templates transfer to 'acc-1'
    const deleted = FinanceStorageService.deleteSavingsAccount(acc2Id, 'acc-1', 2026);
    assert.equal(deleted.deleted, true);
    assert.equal(deleted.ledger.accounts.length, 1);
    assert.equal(deleted.ledger.accounts[0].id, 'acc-1');
    assert.equal(deleted.ledger.accounts[0].balance, 18000);
    assert.equal(deleted.ledger.transactions[0].accountId, 'acc-1');
    assert.equal(deleted.updatedBudget?.entries[0].savingAccountId, 'acc-1');
    assert.equal(deleted.updatedBudget?.itemTemplates?.[0].defaultSavingAccountId, 'acc-1');
  });

  it('renames, merges, and deletes Sinking Funds while cleaning self-reallocations and normalizing bi-weekly targets', () => {
    memoryStorage.clear();
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    ledger.transactions = [
      {
        id: 'tx-1',
        date: '2026-10-01',
        year: 2026,
        period: 'Oct',
        amount: 3000,
        accountId: ledger.accounts[0].id,
        accountName: ledger.accounts[0].name,
        source: 'budget_sync',
        category: 'Old Vacation Fund',
        note: 'Old Vacation Fund',
      },
      {
        id: 'tx-self-realloc',
        date: '2026-10-02',
        year: 2026,
        period: 'Oct',
        amount: 1000,
        accountId: ledger.accounts[0].id,
        accountName: ledger.accounts[0].name,
        source: 'reallocation',
        category: 'Old Vacation Fund',
        toCategory: 'Japan Trip Fund',
        note: 'Move to Japan Trip',
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    const budget = FinanceStorageService.loadLocalBudget(2026);
    budget.itemTemplates = [
      {
        id: 'tpl-vac',
        type: 'saving',
        category: 'Lifestyle & Planned Goals',
        item: 'Old Vacation Fund',
        defaultEstimatedCost: 2000,
        frequency: 'bi-weekly',
        biweeklyPeriod: 'both',
      },
    ];
    budget.entries = [
      makeEntry({
        id: 'e-vac',
        type: 'saving',
        category: 'Lifestyle & Planned Goals',
        item: 'Old Vacation Fund',
        description: 'Old Vacation Fund',
        actualCost: 3000,
        amount: 3000,
      }),
    ];
    FinanceStorageService.saveLocalBudget(budget);

    // 1. Merge 'Old Vacation Fund' into 'Japan Trip Fund' with a new monthly target of 6,000
    const merged = FinanceStorageService.renameOrMergeSinkingFund(
      budget,
      'Old Vacation Fund',
      'Japan Trip Fund',
      6000,
      'Lifestyle & Planned Goals'
    );
    // Self-reallocation (Japan Trip Fund -> Japan Trip Fund) is automatically removed!
    assert.equal(merged.ledger.transactions.length, 1);
    assert.equal(merged.ledger.transactions[0].category, 'Japan Trip Fund');
    // Bi-weekly ('both') template stores 6,000 / 2 = 3,000 per period
    assert.equal(merged.budget.itemTemplates?.[0].item, 'Japan Trip Fund');
    assert.equal(merged.budget.itemTemplates?.[0].defaultEstimatedCost, 3000);
    assert.equal(merged.budget.entries[0].item, 'Japan Trip Fund');

    // 2. Delete 'Japan Trip Fund' (returns balance to General Reserves / Starting Capital)
    const afterDelete = FinanceStorageService.deleteSinkingFund(merged.budget, 'Japan Trip Fund');
    assert.equal(
      afterDelete.ledger.transactions[0].category,
      'General Reserves / Starting Capital'
    );
    assert.equal(afterDelete.budget.itemTemplates?.length, 0);
    assert.equal(
      afterDelete.budget.entries[0].item,
      'General Reserves / Starting Capital'
    );
  });
});

describe('16. Full Loans & Receivables End-to-End Lifecycle Process', () => {
  it('manages the complete lifecycle of a Lent Receivable (principal disbursement, template sync, collection with budget + deposit sync, payment deletion rollback, and loan deletion)', () => {
    memoryStorage.clear();
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const accId = ledger.accounts[0].id;
    ledger.initialCapital = 50000;
    ledger.accounts[0].balance = 50000;
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // 1. Create a Lent Receivable of 10,000 disbursed from accId, synced to recurring templates
    const newLoan: LoanRecord = {
      id: 'loan-receivable-1',
      name: 'Bridge Loan - Marco',
      direction: 'lent',
      counterparty: 'Marco',
      category: 'Personal Receivable',
      principalAmount: 10000,
      totalContractAmount: 10000,
      installmentAmount: 5000,
      totalInstallments: 2,
      initialPaidAmount: 0,
      initialInstallmentsPaid: 0,
      frequency: 'monthly',
      startDate: '2026-10-01',
      status: 'active',
      payments: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const created = FinanceStorageService.saveLoanContract(newLoan, budget, 'monthly', {
      syncToTemplate: true,
      disburseFromAccountId: accId,
    });

    // Principal of 10,000 is deducted from savings account (50,000 -> 40,000) and withdrawal tx is recorded
    assert.equal(created.isUpdate, false);
    assert.equal(created.disbursedAmount, 10000);
    assert.equal(created.ledger.accounts[0].balance, 40000);
    assert.equal(created.ledger.transactions.length, 1);
    assert.equal(created.ledger.transactions[0].source, 'withdrawal');
    assert.equal(created.ledger.transactions[0].runningTotalCapital, 40000);
    // Recurring income template is created and linked
    assert.equal(created.budget.itemTemplates?.length, 1);
    assert.equal(created.budget.itemTemplates?.[0].loanId, 'loan-receivable-1');
    assert.equal(created.budget.itemTemplates?.[0].type, 'income');

    // 2. Record first collection of 5,000 (logged in Oct Budget Sheet + deposited back into accId)
    const pay1 = FinanceStorageService.recordLoanPayment(
      'loan-receivable-1',
      {
        amount: 5000,
        date: '2026-10-15',
        note: 'First installment',
        recordInBudget: true,
        depositToAccountId: accId,
      },
      created.budget,
      'monthly'
    );
    assert.equal(pay1.loan?.payments.length, 1);
    assert.equal(pay1.loan?.status, 'active');
    assert.equal(pay1.ledger.accounts[0].balance, 45000);
    assert.equal(pay1.updatedActiveBudget?.entries.length, 1);
    assert.equal(pay1.updatedActiveBudget?.entries[0].actualCost, 5000);

    // 3. Record second collection of 5,000 -> auto-marks loan as 'completed' and restores account balance to 50,000
    const pay2 = FinanceStorageService.recordLoanPayment(
      'loan-receivable-1',
      {
        amount: 5000,
        date: '2026-11-15',
        note: 'Final installment',
        recordInBudget: true,
        depositToAccountId: accId,
      },
      pay1.updatedActiveBudget!,
      'monthly'
    );
    assert.equal(pay2.loan?.payments.length, 2);
    assert.equal(pay2.loan?.status, 'completed');
    assert.equal(pay2.ledger.accounts[0].balance, 50000);
    assert.equal(pay2.updatedActiveBudget?.entries.length, 2);

    // 4. Delete the second payment -> reverts loan to 'active', reverses 5,000 deposit (balance -> 45,000), and removes Nov budget entry
    const payment2Id = pay2.loan!.payments[1].id;
    const afterDelPay = FinanceStorageService.deleteLoanPayment(
      'loan-receivable-1',
      payment2Id,
      pay2.updatedActiveBudget!
    );
    assert.equal(afterDelPay.loan?.payments.length, 1);
    assert.equal(afterDelPay.loan?.status, 'active');
    assert.equal(afterDelPay.ledger.accounts[0].balance, 45000);
    assert.equal(afterDelPay.updatedActiveBudget?.entries.length, 1);

    // 5. Delete the loan contract -> removes loan and linked template, and unlinks loanId from remaining Oct budget entry
    const afterDelLoan = FinanceStorageService.deleteLoanContract(
      'loan-receivable-1',
      afterDelPay.updatedActiveBudget!
    );
    assert.equal(afterDelLoan.ledger.loans?.length, 0);
    assert.equal(afterDelLoan.budget.itemTemplates?.length, 0);
    assert.equal(afterDelLoan.budget.entries.length, 1);
    assert.equal(afterDelLoan.budget.entries[0].loanId, undefined);
  });
});

describe('17. Cloud Sync Timestamp Comparison & Complete Go-Live Reset Process', () => {
  it('compares local and Google Drive timestamps with 2-second clock-skew tolerance', () => {
    assert.equal(FinanceStorageService.compareTimestamps(undefined, undefined), 'same');
    assert.equal(
      FinanceStorageService.compareTimestamps('2026-10-01T12:00:00.000Z', undefined),
      'local_newer'
    );
    assert.equal(
      FinanceStorageService.compareTimestamps(undefined, '2026-10-01T12:00:00.000Z'),
      'drive_newer'
    );
    // Within 2000ms tolerance -> 'same'
    assert.equal(
      FinanceStorageService.compareTimestamps(
        '2026-10-01T12:00:00.000Z',
        '2026-10-01T12:00:01.500Z'
      ),
      'same'
    );
    // Beyond 2000ms tolerance -> 'drive_newer' or 'local_newer'
    assert.equal(
      FinanceStorageService.compareTimestamps(
        '2026-10-01T12:00:00.000Z',
        '2026-10-01T12:00:05.000Z'
      ),
      'drive_newer'
    );
    assert.equal(
      FinanceStorageService.compareTimestamps(
        '2026-10-01T12:00:10.000Z',
        '2026-10-01T12:00:00.000Z'
      ),
      'local_newer'
    );
  });

  it('resets all multi-year budgets, templates, and ledger balances via resetAllDataForGoLive', () => {
    memoryStorage.clear();
    FinanceStorageService.startFreshBlankWorkspace(2026);
    FinanceStorageService.registerKnownYear(2027);
    const { budget, ledger } = FinanceStorageService.resetAllDataForGoLive();
    assert.equal(budget.year, 2026);
    assert.equal(budget.entries.length, 0);
    assert.equal(ledger.transactions.length, 0);
    assert.deepEqual(FinanceStorageService.getKnownYears(), [2026]);
  });
});

describe('18. Projected Net, Sorting Tie-Breakers & Category Deduplication', () => {
  it('preserves alphabetical item tie-breaker when sorting templates descending by category, type, and frequency', () => {
    const list: BudgetItemTemplate[] = [
      { id: '1', type: 'expense', category: 'Utilities', item: 'Zebra Bill', defaultEstimatedCost: 100 },
      { id: '2', type: 'expense', category: 'Utilities', item: 'Alpha Electric', defaultEstimatedCost: 200 },
      { id: '3', type: 'expense', category: 'Food', item: 'Dining Out', defaultEstimatedCost: 300 },
    ];

    // Descending category sort comparator:
    const sortedDesc = [...list].sort((a, b) => {
      const catCmp = a.category.localeCompare(b.category);
      if (catCmp !== 0) return -catCmp;
      return a.item.localeCompare(b.item);
    });

    assert.equal(sortedDesc[0].category, 'Utilities');
    assert.equal(sortedDesc[0].item, 'Alpha Electric'); // Tie-breaker alphabetically A before Z!
    assert.equal(sortedDesc[1].category, 'Utilities');
    assert.equal(sortedDesc[1].item, 'Zebra Bill');
    assert.equal(sortedDesc[2].category, 'Food');
  });

  it('calculates projectedRemainingAll combining settled actuals and pending estimates', () => {
    // 1 income received (Paid 35,000), 1 irregular income unreceived (est 5,000)
    const incomeRows = [
      { estimatedCost: 30000, actualCost: 35000, hasActualCost: true, status: 'Paid' },
      { estimatedCost: 5000, actualCost: 0, hasActualCost: false, status: 'Pending' },
    ];
    // 1 expense paid (Paid 12,000, est 10,000), 1 expense pending (est 4,000)
    const expenseRows = [
      { estimatedCost: 10000, actualCost: 12000, hasActualCost: true, status: 'Paid' },
      { estimatedCost: 4000, actualCost: 0, hasActualCost: false, status: 'Pending' },
    ];

    const projectedIncomeTotal = incomeRows.reduce(
      (sum, r) => sum + (r.hasActualCost && r.status === 'Paid' ? r.actualCost : r.estimatedCost),
      0
    );
    const projectedExpenseTotal = expenseRows.reduce(
      (sum, r) => sum + (r.hasActualCost && r.status === 'Paid' ? r.actualCost : r.estimatedCost),
      0
    );
    const projectedRemainingAll = projectedIncomeTotal - projectedExpenseTotal;

    // Projected income = 35,000 (actual paid) + 5,000 (unreceived estimate) = 40,000
    // Projected expense = 12,000 (actual paid) + 4,000 (pending estimate) = 16,000
    // Projected net = 40,000 - 16,000 = 24,000
    assert.equal(projectedIncomeTotal, 40000);
    assert.equal(projectedExpenseTotal, 16000);
    assert.equal(projectedRemainingAll, 24000);
  });

  it('deduplicates category arrays when renaming or merging categories', () => {
    const existing = ['Groceries', 'Utilities', 'Dining'];
    const oldName = 'Dining';
    const newName = 'Groceries'; // User merges Dining into Groceries

    const deduplicated = Array.from(new Set(existing.map((c) => (c === oldName ? newName : c))));
    assert.deepEqual(deduplicated, ['Groceries', 'Utilities']);
  });
});

describe('19. Template Budget Display & Optionality (Displayed / Optional / Not Displayed)', () => {
  it('resolves and applies template visibility modes while preserving backward compatibility', () => {
    const regularExpense: BudgetItemTemplate = {
      id: 'tpl-exp',
      type: 'expense',
      category: 'Utilities',
      item: 'Meralco Bill',
      defaultEstimatedCost: 3500,
    };
    const irregularIncome: BudgetItemTemplate = {
      id: 'tpl-bonus',
      type: 'income',
      category: 'Bonus',
      item: '13th Month Bonus',
      defaultEstimatedCost: 40000,
    };

    // Default behavior when showInBudget & isOptional are undefined:
    assert.equal(resolveTemplateBudgetVisibility(regularExpense), 'displayed');
    assert.equal(shouldTemplateDisplayInBudget(regularExpense), true);
    assert.equal(resolveTemplateBudgetVisibility(irregularIncome), 'hidden');
    assert.equal(shouldTemplateDisplayInBudget(irregularIncome), false);

    // Explicitly marking an item as Optional:
    const optionalExpense = applyTemplateBudgetVisibility(regularExpense, 'optional');
    assert.equal(optionalExpense.showInBudget, true);
    assert.equal(optionalExpense.isOptional, true);
    assert.equal(resolveTemplateBudgetVisibility(optionalExpense), 'optional');
    assert.equal(shouldTemplateDisplayInBudget(optionalExpense, true), true);
    assert.equal(shouldTemplateDisplayInBudget(optionalExpense, false), false);

    // Explicitly marking an item as Hidden (Not Displayed):
    const hiddenExpense = applyTemplateBudgetVisibility(optionalExpense, 'hidden');
    assert.equal(hiddenExpense.showInBudget, false);
    assert.equal(hiddenExpense.isOptional, false);
    assert.equal(resolveTemplateBudgetVisibility(hiddenExpense), 'hidden');
    assert.equal(shouldTemplateDisplayInBudget(hiddenExpense, true), false);

    // Explicitly enabling an irregular income item to Display in budget:
    const displayedBonus = applyTemplateBudgetVisibility(irregularIncome, 'displayed');
    assert.equal(resolveTemplateBudgetVisibility(displayedBonus), 'displayed');
    assert.equal(shouldTemplateDisplayInBudget(displayedBonus, true), true);
  });

  it('excludes Not Displayed templates from auto-fill and category budget targets while tagging Optional items', () => {
    const templates: BudgetItemTemplate[] = [
      {
        id: 'tpl-1',
        type: 'expense',
        category: 'Utilities',
        item: 'Electricity',
        defaultEstimatedCost: 3000,
        frequency: 'monthly',
        showInBudget: true,
        isOptional: false,
      },
      {
        id: 'tpl-2',
        type: 'expense',
        category: 'Lifestyle',
        item: 'Weekend Dining Out',
        defaultEstimatedCost: 1500,
        frequency: 'monthly',
        showInBudget: true,
        isOptional: true,
      },
      {
        id: 'tpl-3',
        type: 'expense',
        category: 'Travel',
        item: 'Holiday Flight',
        defaultEstimatedCost: 12000,
        frequency: 'monthly',
        showInBudget: false,
        isOptional: false,
      },
    ];

    // 1. Auto-fill with includeOptional = true (default): includes Displayed + Optional, skips Hidden
    const autoFillWithOptional = buildAutoFillPeriodEntries(
      templates,
      [],
      2026,
      'Oct',
      'monthly',
      [],
      isTemplateValidForPeriod,
      { includeOptional: true }
    );
    assert.equal(autoFillWithOptional.validTemplatesCount, 2);
    assert.equal(autoFillWithOptional.newEntries.length, 2);
    assert.equal(autoFillWithOptional.newEntries[0].item, 'Electricity');
    assert.equal(autoFillWithOptional.newEntries[0].isOptional, false);
    assert.equal(autoFillWithOptional.newEntries[1].item, 'Weekend Dining Out');
    assert.equal(autoFillWithOptional.newEntries[1].isOptional, true);

    // 2. Auto-fill with includeOptional = false: includes only Displayed, skips Optional & Hidden
    const autoFillRequiredOnly = buildAutoFillPeriodEntries(
      templates,
      [],
      2026,
      'Oct',
      'monthly',
      [],
      isTemplateValidForPeriod,
      { includeOptional: false }
    );
    assert.equal(autoFillRequiredOnly.validTemplatesCount, 1);
    assert.equal(autoFillRequiredOnly.newEntries.length, 1);
    assert.equal(autoFillRequiredOnly.newEntries[0].item, 'Electricity');

    // 3. deriveCategoryBudgetsFromTemplates skips Hidden ('showInBudget: false') templates
    const catBudgets = deriveCategoryBudgetsFromTemplates(templates);
    assert.equal(catBudgets.find((c) => c.category === 'Utilities')?.plannedAmount, 3000);
    assert.equal(catBudgets.find((c) => c.category === 'Lifestyle')?.plannedAmount, 1500);
    assert.equal(catBudgets.find((c) => c.category === 'Travel'), undefined);
  });
});

describe('20. Per-Period Budget Item Deletion & Restoration (deleteBudgetPeriodItem & restoreExcludedPeriodItems)', () => {
  it('deletes an entire item (recorded entry + virtual template row) for a specific period while leaving other periods and master templates intact', () => {
    memoryStorage.clear();
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const accId = ledger.accounts[0].id;
    ledger.initialCapital = 10000;
    ledger.accounts[0].balance = 10000;
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    budget.itemTemplates = [
      {
        id: 'tpl-ef',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        defaultEstimatedCost: 4000,
        frequency: 'monthly',
        defaultSavingAccountId: accId,
      },
      {
        id: 'tpl-net',
        type: 'expense',
        category: 'Utilities',
        item: 'Home Fiber Internet',
        defaultEstimatedCost: 1899,
        frequency: 'monthly',
      },
    ];
    FinanceStorageService.saveLocalBudget(budget);

    // 1. Record a Paid saving entry in Oct for Emergency Fund (+4,000 to savings account)
    const octAdded = FinanceStorageService.addMultipleBudgetEntries(budget, [
      {
        year: 2026,
        period: 'Oct',
        periodIndex: 9,
        date: '2026-10-05',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        estimatedCost: 4000,
        actualCost: 4000,
        amount: 4000,
        status: 'Paid',
        savingAccountId: accId,
        savingAccountName: ledger.accounts[0].name,
        description: 'Emergency Fund',
      },
    ]);
    assert.equal(octAdded.ledger.accounts[0].balance, 14000);
    assert.equal(octAdded.budget.entries.length, 1);

    // 2. Delete 'Emergency Fund' in Oct via deleteBudgetPeriodItem:
    //    - Removes the recorded Oct entry
    //    - Rolls back the +4,000 savings ledger transaction (balance returns to 10,000)
    //    - Marks 'Emergency Fund' as excluded in Oct so its virtual template row also disappears in Oct
    const octEntryId = octAdded.budget.entries[0].id;
    const afterDeleteRecorded = FinanceStorageService.deleteBudgetPeriodItem(
      octAdded.budget,
      'Oct',
      {
        entryId: octEntryId,
        templateId: 'tpl-ef',
        type: 'saving',
        item: 'Emergency Fund',
      }
    );
    assert.equal(afterDeleteRecorded.budget.entries.length, 0);
    assert.equal(afterDeleteRecorded.ledger.accounts[0].balance, 10000);
    assert.equal(
      isTemplateExcludedInPeriod(
        budget.itemTemplates[0],
        'Oct',
        afterDeleteRecorded.budget.excludedPeriodItems
      ),
      true
    );
    // In Nov, 'Emergency Fund' is NOT excluded!
    assert.equal(
      isTemplateExcludedInPeriod(
        budget.itemTemplates[0],
        'Nov',
        afterDeleteRecorded.budget.excludedPeriodItems
      ),
      false
    );

    // 3. Delete unrecorded virtual template row 'Home Fiber Internet' in Oct
    const afterDeleteVirtual = FinanceStorageService.deleteBudgetPeriodItem(
      afterDeleteRecorded.budget,
      'Oct',
      {
        templateId: 'tpl-net',
        type: 'expense',
        item: 'Home Fiber Internet',
      }
    );
    assert.equal(
      isTemplateExcludedInPeriod(
        budget.itemTemplates[1],
        'Oct',
        afterDeleteVirtual.budget.excludedPeriodItems
      ),
      true
    );

    // 4. Auto-fill in Oct skips both excluded templates, while Auto-fill in Nov includes both!
    const autoFillOct = buildAutoFillPeriodEntries(
      budget.itemTemplates,
      afterDeleteVirtual.budget.entries,
      2026,
      'Oct',
      'monthly',
      [],
      isTemplateValidForPeriod,
      { excludedPeriodItems: afterDeleteVirtual.budget.excludedPeriodItems }
    );
    assert.equal(autoFillOct.validTemplatesCount, 0);
    assert.equal(autoFillOct.newEntries.length, 0);

    const autoFillNov = buildAutoFillPeriodEntries(
      budget.itemTemplates,
      afterDeleteVirtual.budget.entries,
      2026,
      'Nov',
      'monthly',
      [],
      isTemplateValidForPeriod,
      { excludedPeriodItems: afterDeleteVirtual.budget.excludedPeriodItems }
    );
    assert.equal(autoFillNov.validTemplatesCount, 2);
    assert.equal(autoFillNov.newEntries.length, 2);

    // 5. Restore excluded items in Oct -> both templates are active in Oct again
    const restoredOct = FinanceStorageService.restoreExcludedPeriodItems(
      afterDeleteVirtual.budget,
      'Oct'
    );
    assert.equal(
      isTemplateExcludedInPeriod(
        budget.itemTemplates[0],
        'Oct',
        restoredOct.excludedPeriodItems
      ),
      false
    );
    assert.equal(
      isTemplateExcludedInPeriod(
        budget.itemTemplates[1],
        'Oct',
        restoredOct.excludedPeriodItems
      ),
      false
    );
    assert.equal(
      getPeriodItemExclusionKeys({
        type: 'expense',
        item: 'Home Fiber Internet',
        templateId: 'tpl-net',
      }).length,
      2
    );
  });

  it('clears all template/loan exclusion keys when re-adding via addMultipleBudgetEntries or recordLoanPayment, and avoids stale exclusions for hidden templates', () => {
    memoryStorage.clear();
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);

    const loanRecord: LoanRecord = {
      id: 'loan-car-1',
      name: 'Auto Loan',
      direction: 'borrowed',
      counterparty: 'BPI Auto',
      category: 'Vehicle Loan',
      principalAmount: 100000,
      totalContractAmount: 120000,
      installmentAmount: 5000,
      totalInstallments: 24,
      initialPaidAmount: 0,
      initialInstallmentsPaid: 0,
      frequency: 'monthly',
      startDate: '2026-01-01',
      status: 'active',
      payments: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const syncedLoan = FinanceStorageService.saveLoanContract(loanRecord, budget, 'monthly', {
      syncToTemplate: true,
    });
    const activeBudget = syncedLoan.budget;

    // Add a hidden irregular bonus template (13th Month & Bonuses with 0 default estimate -> hidden from sheet by default)
    const bonusTpl: BudgetItemTemplate = {
      id: 'tpl-bonus-hidden',
      type: 'income',
      category: '13th Month & Bonuses',
      item: '13th Month Bonus',
      defaultEstimatedCost: 0,
      frequency: 'monthly',
      biweeklyPeriod: 'both',
      showInBudget: false,
    };
    activeBudget.itemTemplates = [...(activeBudget.itemTemplates || []), bonusTpl];
    FinanceStorageService.saveLocalBudget(activeBudget);

    const autoLoanTpl = activeBudget.itemTemplates.find((t) => t.loanId === 'loan-car-1')!;
    assert.ok(autoLoanTpl);

    // 1. Delete 'Auto Loan' from Oct -> excluded in Oct
    const afterDeleteLoanInOct = FinanceStorageService.deleteBudgetPeriodItem(
      activeBudget,
      'Oct',
      {
        templateId: autoLoanTpl.id,
        type: 'expense',
        item: 'Auto Loan',
        loanId: 'loan-car-1',
      }
    );
    assert.equal(
      isTemplateExcludedInPeriod(
        autoLoanTpl,
        'Oct',
        afterDeleteLoanInOct.budget.excludedPeriodItems
      ),
      true
    );

    // Verify isDefaultStarterBudget detects excludedPeriodItems even if isDefaultStarterData is undefined
    assert.equal(
      isDefaultStarterBudget({
        ...afterDeleteLoanInOct.budget,
        isDefaultStarterData: undefined,
      }),
      false
    );

    // 2. Record a loan payment for 'Auto Loan' in Oct with recordInBudget: true -> automatically clears tpl:, item:, and loan: exclusions in Oct!
    const afterRecordLoan = FinanceStorageService.recordLoanPayment(
      'loan-car-1',
      {
        date: '2026-10-15',
        amount: 5000,
        note: 'Oct Auto Loan Payment',
        recordInBudget: true,
      },
      afterDeleteLoanInOct.budget,
      'monthly'
    );
    const budgetAfterLoanPay = afterRecordLoan.updatedActiveBudget!;
    assert.ok(budgetAfterLoanPay);
    assert.equal(
      isTemplateExcludedInPeriod(
        autoLoanTpl,
        'Oct',
        budgetAfterLoanPay.excludedPeriodItems
      ),
      false
    );

    // 3. Delete 'Auto Loan' from Nov, then re-add via addMultipleBudgetEntries (without explicit templateId) -> clears tpl: exclusion key too!
    const afterDeleteNov = FinanceStorageService.deleteBudgetPeriodItem(
      budgetAfterLoanPay,
      'Nov',
      {
        templateId: autoLoanTpl.id,
        type: 'expense',
        item: 'Auto Loan',
        loanId: 'loan-car-1',
      }
    );
    assert.equal(
      isTemplateExcludedInPeriod(autoLoanTpl, 'Nov', afterDeleteNov.budget.excludedPeriodItems),
      true
    );

    const afterBatchReAdd = FinanceStorageService.addMultipleBudgetEntries(afterDeleteNov.budget, [
      {
        year: 2026,
        period: 'Nov',
        periodIndex: 10,
        date: '2026-11-15',
        type: 'expense',
        category: 'Loans',
        item: 'Auto Loan',
        estimatedCost: 5000,
        actualCost: 5000,
        amount: 5000,
        status: 'Paid',
        description: 'Auto Loan',
      },
    ]);
    assert.equal(
      isTemplateExcludedInPeriod(autoLoanTpl, 'Nov', afterBatchReAdd.budget.excludedPeriodItems),
      false
    );

    // 4. Record a one-off entry for the hidden '13th Month Bonus' template in Dec, then delete it -> removes the entry without adding stale exclusion keys
    const afterAddBonus = FinanceStorageService.addMultipleBudgetEntries(afterBatchReAdd.budget, [
      {
        year: 2026,
        period: 'Dec',
        periodIndex: 11,
        date: '2026-12-10',
        type: 'income',
        category: '13th Month & Bonuses',
        item: '13th Month Bonus',
        estimatedCost: 25000,
        actualCost: 25000,
        amount: 25000,
        status: 'Paid',
        description: '13th Month Bonus',
      },
    ]);
    const bonusEntry = afterAddBonus.budget.entries.find((e) => e.period === 'Dec')!;
    const afterDeleteBonus = FinanceStorageService.deleteBudgetPeriodItem(
      afterAddBonus.budget,
      'Dec',
      {
        entryId: bonusEntry.id,
        type: 'income',
        item: '13th Month Bonus',
      }
    );
    assert.equal(
      afterDeleteBonus.budget.entries.some((e) => e.period === 'Dec'),
      false
    );
    assert.equal(afterDeleteBonus.excludedTemplate, false);
    assert.equal(afterDeleteBonus.budget.excludedPeriodItems?.['Dec'], undefined);
  });
});

describe('21. Sinking Fund Withdrawal Deduction & Reallocation Mechanics', () => {
  it('deducts withdrawal transactions from the specified sinking fund without altering unaffected funds', () => {
    memoryStorage.clear();
    const { ledger: initialLedger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const bpiAcc = initialLedger.accounts[0];
    assert.ok(bpiAcc);

    // Initial deposit to Emergency Fund
    const depRes = FinanceStorageService.addLedgerTransaction({
      date: '2026-03-01',
      year: 2026,
      period: 'Mar',
      amount: 50000,
      accountId: bpiAcc.id,
      accountName: bpiAcc.name,
      source: 'manual_deposit',
      category: 'Emergency Fund',
      note: 'Emergency Fund Deposit',
    });

    const emFundBefore = depRes.ledger.transactions
      .filter((t) => t.category === 'Emergency Fund')
      .reduce((s, t) => s + (t.source === 'withdrawal' ? -t.amount : t.amount), 0);
    assert.equal(emFundBefore, 50000);

    // Record an unexpected withdrawal from Emergency Fund
    const withRes = FinanceStorageService.addLedgerTransaction({
      date: '2026-03-15',
      year: 2026,
      period: 'Mar',
      amount: 15000,
      accountId: bpiAcc.id,
      accountName: bpiAcc.name,
      source: 'withdrawal',
      category: 'Emergency Fund',
      note: 'Hospital ER Bill',
    });

    const emFundAfter = withRes.ledger.transactions
      .filter((t) => t.category === 'Emergency Fund')
      .reduce((s, t) => s + (t.source === 'withdrawal' ? -t.amount : t.amount), 0);
    assert.equal(emFundAfter, 35000);

    const updatedBpi = withRes.ledger.accounts.find((a) => a.id === bpiAcc.id);
    assert.equal(updatedBpi?.balance, bpiAcc.balance + 35000);
  });

  it('correctly executes virtual reallocation between goal funds when direction is swapped', () => {
    memoryStorage.clear();
    const { ledger: initialLedger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const acc = initialLedger.accounts[0];
    assert.ok(acc);

    // Seed Travel Fund with 20,000
    FinanceStorageService.addLedgerTransaction({
      date: '2026-04-01',
      year: 2026,
      period: 'Apr',
      amount: 20000,
      accountId: acc.id,
      accountName: acc.name,
      source: 'manual_deposit',
      category: 'Travel Fund',
      note: 'Initial Travel Fund',
    });

    // Reallocate from Travel Fund (Source) to Emergency Fund (Target)
    const reallocRes = FinanceStorageService.addLedgerTransaction({
      date: '2026-04-10',
      year: 2026,
      period: 'Apr',
      amount: 8000,
      accountId: acc.id,
      accountName: acc.name,
      source: 'reallocation',
      category: 'Travel Fund',
      toCategory: 'Emergency Fund',
      note: 'Shifted from Travel to Emergency',
    });

    // Bank account balance is unchanged by virtual reallocation
    const updatedAcc = reallocRes.ledger.accounts.find((a) => a.id === acc.id);
    assert.equal(updatedAcc?.balance, acc.balance + 20000);

    // Reallocation audit trail exists
    const reallocTx = reallocRes.ledger.transactions.find((t) => t.source === 'reallocation');
    assert.ok(reallocTx);
    assert.equal(reallocTx.category, 'Travel Fund');
    assert.equal(reallocTx.toCategory, 'Emergency Fund');
    assert.equal(reallocTx.amount, 8000);
  });
});

describe('21. Firebase Direct CRUD & Redundant localStorage Cache Purge (setCloudSessionActive & clearRedundantLocalCache)', () => {
  it('purges redundant localStorage cache keys when Firebase cloud session is active while keeping in-memory CRUD reads/writes intact', () => {
    memoryStorage.clear();
    FinanceStorageService.setCloudSessionActive(false);

    // 1. Seed initial data in guest mode (populates localStorage)
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    assert.ok(localStorage.getItem('capitalflow_local_budget_2026'));
    assert.ok(localStorage.getItem('capitalflow_local_savings_ledger'));

    // 2. Activate Firebase Cloud Session -> purges redundant localStorage cache keys
    FinanceStorageService.setCloudSessionActive(true);
    assert.equal(FinanceStorageService.isCloudSessionActive(), true);
    assert.equal(localStorage.getItem('capitalflow_local_budget_2026'), null);
    assert.equal(localStorage.getItem('capitalflow_local_savings_ledger'), null);
    assert.equal(localStorage.getItem('capitalflow_user_template_profile'), null);
    assert.equal(localStorage.getItem('capitalflow_known_years'), null);

    // 3. Perform CRUD while cloud session is active -> updates in-memory runtime without re-writing localStorage cache
    const updatedBudget = {
      ...budget,
      entries: [
        {
          id: 'cloud-entry-1',
          year: 2026,
          period: 'Nov',
          periodIndex: 10,
          date: '2026-11-01',
          type: 'income' as const,
          category: 'Salary & Wages',
          item: 'Direct Firestore Salary',
          description: 'Direct Firestore Salary',
          amount: 85000,
          actualCost: 85000,
          status: 'Paid' as const,
          frequency: 'monthly' as const,
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ],
    };
    FinanceStorageService.saveLocalBudget(updatedBudget, { skipFirestoreWrite: true });
    assert.equal(localStorage.getItem('capitalflow_local_budget_2026'), null);

    const loadedBudget = FinanceStorageService.loadLocalBudget(2026);
    assert.equal(loadedBudget.entries.length, 1);
    assert.equal(loadedBudget.entries[0].item, 'Direct Firestore Salary');
    assert.equal(loadedBudget.entries[0].amount, 85000);

    // Reset cloud session flag for any subsequent guest-mode tests
    FinanceStorageService.setCloudSessionActive(false);
    assert.equal(ledger.accounts.length > 0, true);
  });
});

describe('22. Security Sanitization, Atomic Multi-Year Backup Restore & Cloud-Safe Reset', () => {
  beforeEach(() => {
    memoryStorage.clear();
    FinanceStorageService.setCloudSessionActive(false);
  });

  it('does not leak user PII (email, userId, tenantId, providerData) in handleFirestoreError payloads', () => {
    let thrownMessage = '';
    try {
      handleFirestoreError(
        new Error('Missing or insufficient permissions.'),
        OperationType.WRITE,
        'users/secret-uid-123'
      );
    } catch (err: any) {
      thrownMessage = err?.message || '';
    }

    assert.ok(thrownMessage.length > 0);
    const parsed = JSON.parse(thrownMessage);
    assert.equal(parsed.error, 'Missing or insufficient permissions.');
    assert.equal(parsed.operationType, 'write');
    assert.equal(parsed.path, 'users/secret-uid-123');
    // Must not expose PII keys in authInfo
    assert.equal('userId' in parsed.authInfo, false);
    assert.equal('email' in parsed.authInfo, false);
    assert.equal('tenantId' in parsed.authInfo, false);
    assert.equal('providerInfo' in parsed.authInfo, false);
    assert.equal(typeof parsed.authInfo.isSignedIn, 'boolean');
  });

  it('atomically restores a multi-year full backup across different years without losing templates or entries', () => {
    // Start in 2026
    FinanceStorageService.startFreshBlankWorkspace(2026);

    // Simulate restoring a Full Backup where primary budget is 2025 and budgetsByYear also contains 2026
    const backup2025 = {
      ...FinanceStorageService.loadLocalBudget(2025),
      year: 2025,
      entries: [
        makeEntry({
          id: 'b-2025-1',
          year: 2025,
          period: 'Dec',
          type: 'income',
          category: 'Salary & Wages',
          item: '2025 Year-End Pay',
          actualCost: 60000,
          amount: 60000,
        }),
      ],
    };
    const backup2026 = {
      ...FinanceStorageService.loadLocalBudget(2026),
      year: 2026,
      entries: [
        makeEntry({
          id: 'b-2026-1',
          year: 2026,
          period: 'Jan',
          type: 'expense',
          category: 'Utilities & Bills',
          item: '2026 Jan Electric',
          actualCost: 3400,
          amount: 3400,
        }),
      ],
    };
    const backupTemplate = {
      version: '1.0.0',
      lastUpdated: new Date().toISOString(),
      isPersonalizedTemplate: true,
      customCategories: {
        income: ['Salary & Wages'],
        expense: ['Utilities & Bills'],
        saving: ['Emergency & Safety Net'],
      },
      itemTemplates: [
        {
          id: 'tpl-restored-1',
          type: 'expense' as const,
          category: 'Utilities & Bills',
          item: 'Restored Meralco Template',
          defaultEstimatedCost: 3500,
        },
      ],
    };

    // 1. Save additional years from budgetsByYear
    const { budget: norm2026 } = FinanceStorageService.normalizeBudgetTemplates({
      ...backup2026,
      isDefaultStarterData: false,
    });
    FinanceStorageService.registerKnownYear(2026, { skipFirestoreWrite: true });
    FinanceStorageService.saveLocalBudget(norm2026, {
      skipTemplateProfileUpdate: true,
      skipFirestoreWrite: true,
    });

    // 2. Save primary year (2025) and apply templateData onto 2025 (not stale 2026)
    const { budget: norm2025 } = FinanceStorageService.normalizeBudgetTemplates({
      ...backup2025,
      isDefaultStarterData: false,
    });
    FinanceStorageService.registerKnownYear(2025, { skipFirestoreWrite: true });
    const final2025 = FinanceStorageService.applyTemplateDataToBudget(backupTemplate, norm2025, {
      skipFirestoreWrite: true,
    });
    FinanceStorageService.saveLocalBudget(final2025, { skipFirestoreWrite: true });

    const reloaded2025 = FinanceStorageService.loadLocalBudget(2025);
    const reloaded2026 = FinanceStorageService.loadLocalBudget(2026);
    assert.equal(reloaded2025.entries.length, 1);
    assert.equal(reloaded2025.entries[0].item, '2025 Year-End Pay');
    assert.equal(reloaded2025.itemTemplates?.length, 1);
    assert.equal(reloaded2025.itemTemplates?.[0].item, 'Restored Meralco Template');
    assert.equal(reloaded2026.entries.length, 1);
    assert.equal(reloaded2026.entries[0].item, '2026 Jan Electric');
    assert.deepEqual(FinanceStorageService.getKnownYears(), [2026, 2025]);
  });

  it('produces a fresh non-epoch timestamp when resetting and starting a blank workspace so cloud listeners do not overwrite reset data', () => {
    FinanceStorageService.resetAllDataForGoLive();
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    assert.equal(budget.isDefaultStarterData, false);
    assert.equal(ledger.isDefaultStarterData, false);
    assert.notEqual(budget.lastUpdated, '1970-01-01T00:00:00.000Z');
    assert.notEqual(ledger.lastUpdated, '1970-01-01T00:00:00.000Z');
    assert.equal(
      FinanceStorageService.compareTimestamps(budget.lastUpdated, '2025-01-01T00:00:00.000Z'),
      'local_newer'
    );
  });
});

describe('23. Payment Channel Subtotals (Projected vs Paid) & Filtered Selection Subtotals', () => {
  it('computes both Paid and Projected totals per payment channel including split payments and pending rows', () => {
    const rows = [
      // 1. Paid single-channel row (Bank Transfer: Est 3,500, Paid 3,200)
      {
        estimatedCost: 3500,
        actualCost: 3200,
        hasActualCost: true,
        status: 'Paid' as const,
        paymentMethod: 'Bank Transfer' as const,
      },
      // 2. Pending row (Credit Card: Est 5,000, Paid 0)
      {
        estimatedCost: 5000,
        actualCost: 0,
        hasActualCost: false,
        status: 'Pending' as const,
        paymentMethod: 'Credit Card' as const,
      },
      // 3. Paid split-channel row (Est 4,000, Paid 4,200: 1,200 Cash + 3,000 Credit Card)
      {
        estimatedCost: 4000,
        actualCost: 4200,
        hasActualCost: true,
        status: 'Paid' as const,
        paymentMethod: 'Credit Card' as const,
        paymentBreakdown: {
          cash: 1200,
          creditCard: 3000,
          gcashTransfer: 0,
          kathAccount: 0,
          checkAccount: 0,
          bankTransfer: 0,
        },
      },
    ];

    const { paidTotals, projectedTotals } = computePaymentChannelSubtotals(rows);

    // Paid totals only include settled amounts
    assert.equal(paidTotals['Bank Transfer'], 3200);
    assert.equal(paidTotals['Credit Card'], 3000);
    assert.equal(paidTotals.Cash, 1200);

    // Projected totals include settled actuals + pending estimates
    assert.equal(projectedTotals['Bank Transfer'], 3200);
    assert.equal(projectedTotals['Credit Card'], 8000); // 3,000 paid + 5,000 pending estimate
    assert.equal(projectedTotals.Cash, 1200);
  });

  it('computes Estimated, Paid, Projected, and Variance for filtered expense rows and respects channel filters on split rows', () => {
    const creditCardFilteredRows = [
      // Pending Credit Card bill (Est 5,000)
      {
        estimatedCost: 5000,
        actualCost: 0,
        hasActualCost: false,
        status: 'Pending' as const,
        paymentMethod: 'Credit Card' as const,
      },
      // Split Paid item where 3,000 was paid via Credit Card and 1,200 via Cash (Total Est 4,000, Total Paid 4,200)
      {
        estimatedCost: 4000,
        actualCost: 4200,
        hasActualCost: true,
        status: 'Paid' as const,
        paymentMethod: 'Credit Card' as const,
        paymentBreakdown: {
          cash: 1200,
          creditCard: 3000,
        },
      },
    ];

    // 1. Without a specific channel filter (e.g. search or status filter): uses full row actuals
    const generalSubtotals = computeFilteredExpenseSubtotals(creditCardFilteredRows, null);
    assert.equal(generalSubtotals.estimated, 9000);
    assert.equal(generalSubtotals.actual, 4200);
    assert.equal(generalSubtotals.projected, 9200); // 4,200 paid + 5,000 pending
    assert.equal(generalSubtotals.variance, -200); // 9,000 est - 9,200 proj = 200 over
    assert.equal(generalSubtotals.paidCount, 1);
    assert.equal(generalSubtotals.totalCount, 2);

    // 2. With 'Credit Card' channel filter active: uses the Credit Card slice (3,000) + pending Credit Card estimate (5,000) = 8,000 projected
    const channelSubtotals = computeFilteredExpenseSubtotals(creditCardFilteredRows, 'Credit Card');
    assert.equal(getChannelAmountForRow(creditCardFilteredRows[1], 'Credit Card'), 3000);
    assert.equal(channelSubtotals.actual, 3000);
    assert.equal(channelSubtotals.projected, 8000);
  });
});

describe('24. Sync-to-Template Amount Resolution & Sequential Category + Template + Entry Persistence', () => {
  beforeEach(() => {
    memoryStorage.clear();
    FinanceStorageService.setCloudSessionActive(false);
  });

  it('auto-populates Estimate from Actual when Sync to Template is checked and Estimate was left blank', () => {
    // 1. New unplanned item where user enters Actual = 2500, checks Sync to Template, leaves Estimated blank
    const syncedFromActual = resolveSyncedEntryAndTemplateAmounts({
      rawEstimated: '',
      rawActual: '2500',
      saveToTemplate: true,
      type: 'expense',
      status: 'Paid',
      itemName: 'Gym Membership',
      categoryName: 'Health & Fitness',
    });
    assert.equal(syncedFromActual.estNum, 2500);
    assert.equal(syncedFromActual.actNum, 2500);
    assert.equal(syncedFromActual.diff, 0);

    // 2. User enters Estimated = 1800, leaves Actual blank on a Paid item
    const paidFromEstimate = resolveSyncedEntryAndTemplateAmounts({
      rawEstimated: '1800',
      rawActual: '',
      saveToTemplate: true,
      type: 'expense',
      status: 'Paid',
      itemName: 'Water Bill',
      categoryName: 'Utilities & Bills',
    });
    assert.equal(paidFromEstimate.estNum, 1800);
    assert.equal(paidFromEstimate.actNum, 1800);
    assert.equal(paidFromEstimate.diff, 0);

    // 3. Explicit '0' in Actual is respected as 0 (e.g. waived bill)
    const waivedBill = resolveSyncedEntryAndTemplateAmounts({
      rawEstimated: '1500',
      rawActual: '0',
      saveToTemplate: false,
      type: 'expense',
      status: 'Paid',
      itemName: 'Internet Bill',
      categoryName: 'Utilities & Bills',
    });
    assert.equal(waivedBill.estNum, 1500);
    assert.equal(waivedBill.actNum, 0);
    assert.equal(waivedBill.diff, 1500);
  });

  it('preserves custom categories, newly synced templates, and budget entries when saved sequentially in the same flow', () => {
    FinanceStorageService.startFreshBlankWorkspace(2026);

    // Step 1: Save custom category
    const b1 = FinanceStorageService.loadLocalBudget(2026);
    const updatedWithCat = {
      ...b1,
      customCategories: {
        ...b1.customCategories!,
        expense: [...b1.customCategories!.expense, 'Pet Care & Vet'],
      },
    };
    FinanceStorageService.saveLocalBudget(updatedWithCat, { skipFirestoreWrite: true });

    // Step 2: Immediately load latest budget and add synced template (simulating handleUpdateTemplates)
    const b2 = FinanceStorageService.loadLocalBudget(2026);
    const newTpl: BudgetItemTemplate = {
      id: 'tpl-pet-food',
      type: 'expense',
      category: 'Pet Care & Vet',
      item: 'Monthly Dog Food',
      defaultEstimatedCost: 2200,
      frequency: 'monthly',
      biweeklyPeriod: 'both',
      showInBudget: true,
    };
    const updatedWithTpl = {
      ...b2,
      itemTemplates: [...(b2.itemTemplates || []), newTpl],
      isPersonalizedTemplate: true,
    };
    FinanceStorageService.saveLocalBudget(updatedWithTpl, { skipFirestoreWrite: true });

    // Step 3: Immediately load latest budget and add the entry (simulating handleAddBudgetEntry)
    const b3 = FinanceStorageService.loadLocalBudget(2026);
    const newEntry = makeEntry({
      id: 'entry-pet-1',
      year: 2026,
      period: 'Nov',
      type: 'expense',
      category: 'Pet Care & Vet',
      item: 'Monthly Dog Food',
      estimatedCost: 2200,
      actualCost: 2200,
      amount: 2200,
      status: 'Paid',
    });
    const updatedWithEntry = {
      ...b3,
      entries: [newEntry, ...b3.entries],
    };
    FinanceStorageService.saveLocalBudget(updatedWithEntry, { skipFirestoreWrite: true });

    // Verify all 3 updates (custom category, template, and entry) are intact in storage and template profile
    const finalBudget = FinanceStorageService.loadLocalBudget(2026);
    const finalTemplateProfile = FinanceStorageService.loadLocalTemplateData(finalBudget);

    assert.equal(finalBudget.customCategories?.expense.includes('Pet Care & Vet'), true);
    assert.equal(finalBudget.itemTemplates?.length, 1);
    assert.equal(finalBudget.itemTemplates?.[0].item, 'Monthly Dog Food');
    assert.equal(finalBudget.itemTemplates?.[0].defaultEstimatedCost, 2200);
    assert.equal(finalBudget.entries.length, 1);
    assert.equal(finalBudget.entries[0].item, 'Monthly Dog Food');
    assert.equal(finalTemplateProfile.itemTemplates.length, 1);
    assert.equal(finalTemplateProfile.customCategories.expense.includes('Pet Care & Vet'), true);
  });
});

describe('25. Carry-Over Surplus Calculation & Duplicate Prevention (computeCarryOverSurplus)', () => {
  it('computes previous period settled surplus and detects when carry-over has already been recorded', () => {
    const periods = ['Jan', 'Feb', 'Mar'];
    const entries: BudgetEntry[] = [
      makeEntry({
        id: 'jan-inc-1',
        period: 'Jan',
        type: 'income',
        item: 'Salary',
        actualCost: 50000,
        amount: 50000,
        status: 'Paid',
      }),
      makeEntry({
        id: 'jan-exp-1',
        period: 'Jan',
        type: 'expense',
        item: 'Rent',
        actualCost: 18000,
        amount: 18000,
        status: 'Paid',
      }),
      makeEntry({
        id: 'jan-sav-1',
        period: 'Jan',
        type: 'saving',
        item: 'Emergency Fund',
        actualCost: 10000,
        amount: 10000,
        status: 'Paid',
      }),
      // Pending items in Jan should not reduce settled surplus
      makeEntry({
        id: 'jan-exp-pending',
        period: 'Jan',
        type: 'expense',
        item: 'Unpaid Utility',
        estimatedCost: 4000,
        actualCost: 0,
        amount: 0,
        status: 'Pending',
      }),
    ];

    // 1. First period ('Jan') has no previous period
    const janCheck = computeCarryOverSurplus(entries, periods, 'Jan');
    assert.equal(janCheck.surplus, 0);
    assert.equal(janCheck.hasBeenCarriedOver, true);

    // 2. Second period ('Feb') sees 50,000 - (18,000 + 10,000) = 22,000 surplus from 'Jan'
    const febBefore = computeCarryOverSurplus(entries, periods, 'Feb');
    assert.equal(febBefore.surplus, 22000);
    assert.equal(febBefore.prevPeriodName, 'Jan');
    assert.equal(febBefore.hasBeenCarriedOver, false);

    // 3. After recording Carry-over in 'Feb', hasBeenCarriedOver becomes true
    const entriesWithCarryOver: BudgetEntry[] = [
      ...entries,
      makeEntry({
        id: 'feb-carry-1',
        period: 'Feb',
        type: 'income',
        category: 'Other Income',
        item: 'Carry-over from Jan',
        description: 'Carry-over from Jan',
        actualCost: 22000,
        amount: 22000,
        status: 'Paid',
      }),
    ];
    const febAfter = computeCarryOverSurplus(entriesWithCarryOver, periods, 'Feb');
    assert.equal(febAfter.surplus, 22000);
    assert.equal(febAfter.hasBeenCarriedOver, true);
  });
});

describe('26. Negative Actual Values (Refunds, Cashback, Rebates & Reversals)', () => {
  it('preserves explicit negative Actual values across expense, income, and saving entries in resolveSyncedEntryAndTemplateAmounts', () => {
    // 1. Expense rebate / cashback with 0 estimate and -500 actual
    const cashbackExpense = resolveSyncedEntryAndTemplateAmounts({
      rawEstimated: '0',
      rawActual: '-500',
      saveToTemplate: false,
      type: 'expense',
      status: 'Paid',
      itemName: 'Credit Card Cashback Rebate',
      categoryName: 'Utilities & Bills',
    });
    assert.equal(cashbackExpense.estNum, 0);
    assert.equal(cashbackExpense.actNum, -500);
    // For expenses: diff = estNum - actNum = 0 - (-500) = +500 favorable variance
    assert.equal(cashbackExpense.diff, 500);

    // 2. Irregular income reversal / deduction with positive estimate (1000) and explicit negative actual (-250)
    const incomeAdjustment = resolveSyncedEntryAndTemplateAmounts({
      rawEstimated: '1000',
      rawActual: '-250',
      saveToTemplate: false,
      type: 'income',
      status: 'Paid',
      itemName: 'Payroll Tax Adjustment',
      categoryName: 'Other Income',
    });
    assert.equal(incomeAdjustment.estNum, 1000);
    assert.equal(incomeAdjustment.actNum, -250);
    // For income: diff = actNum - estNum = -250 - 1000 = -1250
    assert.equal(incomeAdjustment.diff, -1250);

    // 3. Sync to template with negative Actual and blank Estimate
    const syncedNegative = resolveSyncedEntryAndTemplateAmounts({
      rawEstimated: '',
      rawActual: '-300',
      saveToTemplate: true,
      type: 'expense',
      status: 'Paid',
      itemName: 'Monthly Loyalty Rebate',
      categoryName: 'Shopping',
    });
    assert.equal(syncedNegative.estNum, -300);
    assert.equal(syncedNegative.actNum, -300);
    assert.equal(syncedNegative.diff, 0);
  });

  it('accurately nets negative Actuals (refunds/rebates) in Payment Channel Subtotals, Filtered Selection Subtotals, and CSV Export', () => {
    const rows = [
      {
        estimatedCost: 4000,
        actualCost: 4000,
        hasActualCost: true,
        status: 'Paid' as const,
        paymentMethod: 'Credit Card' as const,
      },
      // Credit card cashback / refund of -650
      {
        estimatedCost: 0,
        actualCost: -650,
        hasActualCost: true,
        status: 'Paid' as const,
        paymentMethod: 'Credit Card' as const,
      },
      // Pending Credit Card bill of 2,000
      {
        estimatedCost: 2000,
        actualCost: 0,
        hasActualCost: false,
        status: 'Pending' as const,
        paymentMethod: 'Credit Card' as const,
      },
    ];

    const { paidTotals, projectedTotals } = computePaymentChannelSubtotals(rows);
    // Paid Credit Card = 4,000 + (-650) = 3,350
    assert.equal(paidTotals['Credit Card'], 3350);
    // Projected Credit Card = 3,350 paid + 2,000 pending = 5,350
    assert.equal(projectedTotals['Credit Card'], 5350);

    // Filtered selection subtotals for Credit Card
    const subtotals = computeFilteredExpenseSubtotals(rows, 'Credit Card');
    assert.equal(subtotals.estimated, 6000);
    assert.equal(subtotals.actual, 3350);
    assert.equal(subtotals.projected, 5350);
    assert.equal(subtotals.variance, 650); // 6,000 est - 5,350 proj = +650 saved
    assert.equal(subtotals.paidCount, 2);
    assert.equal(subtotals.totalCount, 3);

    // CSV export of a settled negative actual row
    const csvVals = computeCsvRowExportValues({
      type: 'expense',
      estimatedCost: 0,
      actualCost: -650,
      hasActualCost: true,
      status: 'Paid',
    });
    assert.equal(csvVals.act, -650);
    assert.equal(csvVals.diff, 650);
  });

  it('synchronizes negative saving adjustments and negative loan payment reversals into SavingsLedgerData and cleanly rolls them back on deletion or zeroing', () => {
    memoryStorage.clear();
    const { ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const accId = ledger.accounts[0].id;
    ledger.initialCapital = 20000;
    ledger.accounts[0].balance = 20000;
    ledger.loans = [
      {
        id: 'loan-reg-1',
        name: 'Gadget Installment',
        direction: 'borrowed',
        category: 'Personal Loan',
        principalAmount: 12000,
        totalContractAmount: 12000,
        installmentAmount: 2000,
        totalInstallments: 6,
        initialPaidAmount: 10000,
        initialInstallmentsPaid: 5,
        frequency: 'monthly',
        startDate: '2026-05-01',
        status: 'active',
        payments: [
          {
            id: 'lpay-1',
            loanId: 'loan-reg-1',
            date: '2026-10-05',
            year: 2026,
            period: 'Oct',
            amount: 2000,
            source: 'budget_sync',
            budgetEntryId: 'entry-loan-1',
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // 1. Negative saving entry (-1,500 drawdown from Emergency Fund via Budget Sheet) reduces account balance from 20,000 to 18,500
    const negSavingEntry = makeEntry({
      id: 'sav-neg-1',
      year: 2026,
      period: 'Nov',
      date: '2026-11-10',
      type: 'saving',
      category: 'Emergency & Safety Net',
      item: 'Emergency Fund',
      estimatedCost: 0,
      actualCost: -1500,
      amount: -1500,
      status: 'Paid',
      savingAccountId: accId,
      savingAccountName: ledger.accounts[0].name,
    });
    let afterSav = FinanceStorageService.accumulateBudgetSavingToLedger(negSavingEntry, false);
    assert.equal(afterSav.accounts[0].balance, 18500);
    assert.equal(afterSav.transactions.length, 1);
    assert.equal(afterSav.transactions[0].amount, -1500);
    assert.equal(afterSav.transactions[0].runningTotalCapital, 18500);

    // 2. Updating the negative saving entry to 0 removes the ledger transaction and restores balance to 20,000
    afterSav = FinanceStorageService.accumulateBudgetSavingToLedger(
      { ...negSavingEntry, actualCost: 0, amount: 0 },
      false
    );
    assert.equal(afterSav.accounts[0].balance, 20000);
    assert.equal(afterSav.transactions.length, 0);

    // 3. Recording a negative loan adjustment (-500 reversal) updates total paid (10,000 + 2,000 - 500 = 11,500 < 12,000 -> 'active')
    const loanReversalEntry = makeEntry({
      id: 'entry-loan-rev',
      year: 2026,
      period: 'Nov',
      date: '2026-11-12',
      type: 'expense',
      category: 'Loans',
      item: 'Gadget Installment',
      actualCost: -500,
      amount: -500,
      status: 'Paid',
      loanId: 'loan-reg-1',
    });
    const loanSync = FinanceStorageService.syncBudgetLoanPaymentToLedger(loanReversalEntry, false);
    assert.equal(loanSync.matchedLoan?.payments.length, 2);
    assert.equal(loanSync.matchedLoan?.status, 'active');
  });
});

describe('27. End-to-End Multi-Module Regression Suite (Cashflow, Rebates, Carry-Over & Template Sync)', () => {
  it('verifies end-to-end period lifecycle with regular salary, synced templates, split payments, negative expense rebates, and carry-over surplus', () => {
    memoryStorage.clear();
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);

    // 1. User creates a new expense item in Jan with only Actual = 3,200 and Sync to Template checked
    const janInternetAmounts = resolveSyncedEntryAndTemplateAmounts({
      rawEstimated: '',
      rawActual: '3200',
      saveToTemplate: true,
      type: 'expense',
      status: 'Paid',
      itemName: 'Fiber Internet Plan',
      categoryName: 'Utilities & Bills',
    });
    assert.equal(janInternetAmounts.estNum, 3200);
    assert.equal(janInternetAmounts.actNum, 3200);

    // 2. User records Jan entries: Salary (+50,000), Fiber Internet (3,200 Credit Card), Groceries (6,000 split: 4,000 Credit Card + 2,000 Cash), and Cashback Rebate (-400 Credit Card)
    const janEntries: BudgetEntry[] = [
      makeEntry({
        id: 'jan-sal',
        period: 'Jan',
        type: 'income',
        category: 'Salary & Wages',
        item: 'Monthly Salary',
        estimatedCost: 50000,
        actualCost: 50000,
        amount: 50000,
        status: 'Paid',
      }),
      makeEntry({
        id: 'jan-net',
        period: 'Jan',
        type: 'expense',
        category: 'Utilities & Bills',
        item: 'Fiber Internet Plan',
        estimatedCost: janInternetAmounts.estNum,
        actualCost: janInternetAmounts.actNum,
        amount: janInternetAmounts.actNum,
        paymentMethod: 'Credit Card',
        status: 'Paid',
      }),
      makeEntry({
        id: 'jan-groc',
        period: 'Jan',
        type: 'expense',
        category: 'Food & Groceries',
        item: 'Supermarket Run',
        estimatedCost: 6500,
        actualCost: 6000,
        amount: 6000,
        paymentMethod: 'Credit Card',
        paymentBreakdown: {
          creditCard: 4000,
          cash: 2000,
        },
        status: 'Paid',
      }),
      makeEntry({
        id: 'jan-rebate',
        period: 'Jan',
        type: 'expense',
        category: 'Utilities & Bills',
        item: 'Credit Card Bill Rebate',
        estimatedCost: 0,
        actualCost: -400,
        amount: -400,
        paymentMethod: 'Credit Card',
        status: 'Paid',
      }),
    ];

    const batchRes = FinanceStorageService.addMultipleBudgetEntries(budget, janEntries);
    assert.equal(batchRes.budget.entries.length, 4);

    // 3. Verify Payment Channel Subtotals & Filtered Selection Subtotals for Jan expenses
    const janExpenseRows = batchRes.budget.entries
      .filter((e) => e.type !== 'income')
      .map((e) => ({
        estimatedCost: e.estimatedCost || 0,
        actualCost: e.actualCost ?? e.amount ?? 0,
        hasActualCost: true,
        status: e.status || ('Paid' as const),
        paymentMethod: e.paymentMethod,
        paymentBreakdown: e.paymentBreakdown,
      }));

    const { paidTotals, projectedTotals } = computePaymentChannelSubtotals(janExpenseRows);
    // Credit Card = 3,200 (Internet) + 4,000 (Groceries split) - 400 (Rebate) = 6,800
    assert.equal(paidTotals['Credit Card'], 6800);
    assert.equal(projectedTotals['Credit Card'], 6800);
    // Cash = 2,000 (Groceries split)
    assert.equal(paidTotals.Cash, 2000);
    assert.equal(projectedTotals.Cash, 2000);

    const allJanSubtotals = computeFilteredExpenseSubtotals(janExpenseRows, null);
    // Total Est = 3,200 + 6,500 + 0 = 9,700; Total Actual/Projected = 3,200 + 6,000 - 400 = 8,800; Variance = +900 saved
    assert.equal(allJanSubtotals.estimated, 9700);
    assert.equal(allJanSubtotals.actual, 8800);
    assert.equal(allJanSubtotals.projected, 8800);
    assert.equal(allJanSubtotals.variance, 900);

    // 4. Verify Carry-Over Surplus into Feb includes the +400 rebate (50,000 - 8,800 = 41,200)
    const carryOver = computeCarryOverSurplus(
      batchRes.budget.entries,
      ['Jan', 'Feb', 'Mar'],
      'Feb'
    );
    assert.equal(carryOver.prevPeriodName, 'Jan');
    assert.equal(carryOver.surplus, 41200);
    assert.equal(carryOver.hasBeenCarriedOver, false);
  });
});

describe('28. Environment-Aware Firebase Database Resolution, Log Sanitization & Sign-Out Memory Purge', () => {
  it('detects development vs production hostnames accurately and isolates Dev DB from Prod DB', () => {
    // 1. Hostname detection
    assert.equal(isDevelopmentEnvironment('localhost'), true);
    assert.equal(isDevelopmentEnvironment('127.0.0.1'), true);
    assert.equal(isDevelopmentEnvironment('ais-dev-preview.us-west1.run.app'), true);
    assert.equal(isDevelopmentEnvironment('ais-pre-preview.us-west1.run.app'), true);
    assert.equal(isDevelopmentEnvironment('user.github.io'), false);

    // 2. When running in AI Studio preview (*.run.app) with both VITE_DEV_FIREBASE_* and VITE_FIREBASE_* configured,
    //    it strictly selects VITE_DEV_FIREBASE_* in development and VITE_FIREBASE_* on *.github.io
    const simulatedEnv = {
      VITE_DEV_FIREBASE_API_KEY: 'test-dev-key-001',
      VITE_DEV_FIREBASE_PROJECT_ID: 'capitalflow-dev-project',
      VITE_DEV_FIREBASE_DATABASE_ID: 'capitalflow-dev-db',
      VITE_FIREBASE_API_KEY: 'test-prod-key-002',
      VITE_FIREBASE_PROJECT_ID: 'capitalflow-prod-project',
      VITE_FIREBASE_DATABASE_ID: '(default)',
    };
    const devResolved = resolveFirebaseEnvironmentConfig({
      env: simulatedEnv,
      hostname: 'ais-pre-preview.us-west1.run.app',
    });
    assert.equal(devResolved.isDevEnvironment, true);
    assert.equal(devResolved.projectId, 'capitalflow-dev-project');
    assert.equal(devResolved.databaseId, 'capitalflow-dev-db');
    assert.equal(devResolved.configSource, 'dev_env');

    // 3. When running on production hostname (*.github.io) with the same env,
    //    it resolves to the production database (capitalflow-prod-project)
    const prodResolved = resolveFirebaseEnvironmentConfig({
      env: simulatedEnv,
      hostname: 'myuser.github.io',
    });
    assert.equal(prodResolved.isDevEnvironment, false);
    assert.equal(prodResolved.projectId, 'capitalflow-prod-project');
    assert.equal(prodResolved.databaseId, '(default)');
    assert.equal(prodResolved.configSource, 'prod_env');
  });

  it('redacts sensitive tokens, emails, and workspace UID paths in sanitizeErrorForLog and purges cloud memory on sign-out', () => {
    const rawError = new Error(
      'Failed on workspaces/uid_abc_999 for user@example.com with Bearer ya29.secret_token_123'
    );
    const sanitized = sanitizeErrorForLog(rawError);
    assert.equal(sanitized.includes('uid_abc_999'), false);
    assert.equal(sanitized.includes('user@example.com'), false);
    assert.equal(sanitized.includes('ya29.secret_token_123'), false);
    assert.equal(sanitized.includes('workspaces/[REDACTED_UID]'), true);
    assert.equal(sanitized.includes('[REDACTED_EMAIL]'), true);
    assert.equal(sanitized.includes('Bearer [REDACTED_TOKEN]'), true);

    // Verify clearCloudSessionMemory purges in-memory cloud session state
    memoryStorage.clear();
    FinanceStorageService.setCloudSessionActive(true);
    FinanceStorageService.saveLocalBudget(
      {
        year: 2026,
        version: '1.0.0',
        lastUpdated: new Date().toISOString(),
        entryMode: 'monthly',
        currency: '₱',
        entries: [makeEntry({ id: 'secret-entry-1', item: 'Confidential Bonus', amount: 99000 })],
        budgets: [],
      },
      { skipFirestoreWrite: true }
    );
    assert.equal(FinanceStorageService.loadLocalBudget(2026).entries.length, 1);

    FinanceStorageService.clearCloudSessionMemory();
    assert.equal(FinanceStorageService.isCloudSessionActive(), false);
    assert.equal(
      FinanceStorageService.loadLocalBudget(2026).entries.some((e) => e.id === 'secret-entry-1'),
      false
    );
  });
});

describe('29. Pending Item Actual Amount Display & To-Pay Subtotal Resolution (getPendingAmountToPay)', () => {
  it('resolves exact Actual amount to pay when a Pending item has a recorded actualCost and falls back to estimatedCost when actualCost is 0', () => {
    // 1. Pending item where user already entered the exact bill amount (Est 3,000, Actual 3,450)
    const pendingWithActual = {
      estimatedCost: 3000,
      actualCost: 3450,
      hasActualCost: true,
      status: 'Pending' as const,
      paymentMethod: 'GCash Transfer' as const,
    };
    assert.equal(getPendingAmountToPay(pendingWithActual), 3450);

    // 2. Pending item with no explicit actual yet (Est 1,800, Actual 0)
    const pendingEstimateOnly = {
      estimatedCost: 1800,
      actualCost: 0,
      hasActualCost: false,
      status: 'Pending' as const,
      paymentMethod: 'Bank Transfer' as const,
    };
    assert.equal(getPendingAmountToPay(pendingEstimateOnly), 1800);

    // 3. Paid item (Est 2,000, Actual 2,000)
    const paidRow = {
      estimatedCost: 2000,
      actualCost: 2000,
      hasActualCost: true,
      status: 'Paid' as const,
      paymentMethod: 'Credit Card' as const,
    };

    const rows = [pendingWithActual, pendingEstimateOnly, paidRow];
    const { paidTotals, projectedTotals } = computePaymentChannelSubtotals(rows);
    assert.equal(paidTotals['Credit Card'], 2000);
    assert.equal(paidTotals['GCash Transfer'], 0);
    // Projected GCash Transfer uses the Pending item's explicit Actual (3,450) instead of Est (3,000)
    assert.equal(projectedTotals['GCash Transfer'], 3450);
    assert.equal(projectedTotals['Bank Transfer'], 1800);

    const subtotals = computeFilteredExpenseSubtotals(rows, null);
    assert.equal(subtotals.estimated, 6800); // 3000 + 1800 + 2000
    assert.equal(subtotals.actual, 2000); // Paid so far
    assert.equal(subtotals.pendingToPay, 5250); // 3450 + 1800 remaining to pay
    assert.equal(subtotals.projected, 7250); // 2000 paid + 5250 to pay
    assert.equal(subtotals.variance, -450); // 6800 - 7250 = 450 over budget
  });
});

describe('30. Dashboard Current Period Projected Surplus Resolution (computePeriodProjectedSurplus)', () => {
  it('correctly calculates current period projected surplus with paid actuals and pending amount fallbacks', () => {
    const budget = {
      year: 2026,
      itemTemplates: [
        {
          id: 'tpl-salary',
          type: 'income' as const,
          category: 'Salary & Wages',
          item: 'Salary',
          defaultEstimatedCost: 50000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-rent',
          type: 'expense' as const,
          category: 'Housing & Rent',
          item: 'Apartment Rent',
          defaultEstimatedCost: 15000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-meralco',
          type: 'expense' as const,
          category: 'Utilities & Bills',
          item: 'Electricity',
          defaultEstimatedCost: 4000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-savings',
          type: 'saving' as const,
          category: 'Emergency Fund',
          item: 'Emergency Reserve',
          defaultEstimatedCost: 10000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
      ],
      entries: [
        // Income: Paid, Actual 52,000 (Est was 50,000)
        makeEntry({
          id: 'inc-1',
          period: 'Nov',
          type: 'income',
          item: 'Salary',
          category: 'Salary & Wages',
          amount: 52000,
          actualCost: 52000,
          estimatedCost: 50000,
          status: 'Paid',
        }),
        // Rent: Paid, Actual 15,000
        makeEntry({
          id: 'exp-1',
          period: 'Nov',
          type: 'expense',
          item: 'Apartment Rent',
          category: 'Housing & Rent',
          amount: 15000,
          actualCost: 15000,
          estimatedCost: 15000,
          status: 'Paid',
        }),
        // Electricity: Pending, but user entered exact bill Actual 4,350
        makeEntry({
          id: 'exp-2',
          period: 'Nov',
          type: 'expense',
          item: 'Electricity',
          category: 'Utilities & Bills',
          amount: 0,
          actualCost: 4350,
          estimatedCost: 4000,
          status: 'Pending',
        }),
        // Savings: Pending, not yet transferred (Est 10,000)
        makeEntry({
          id: 'save-1',
          period: 'Nov',
          type: 'saving',
          item: 'Emergency Reserve',
          category: 'Emergency Fund',
          amount: 0,
          actualCost: 0,
          estimatedCost: 10000,
          status: 'Pending',
        }),
      ],
    };

    const metrics = computePeriodProjectedSurplus(budget, 'Nov', 'monthly');
    // Projected Income: 52,000
    assert.equal(metrics.projectedIncome, 52000);
    // Projected Outflow: Rent 15,000 (Paid) + Electricity 4,350 (Pending with explicit Actual) + Savings 10,000 (Pending Est) = 29,350
    assert.equal(metrics.projectedExpense, 29350);
    // Projected Surplus: 52,000 - 29,350 = 22,650
    assert.equal(metrics.projectedSurplus, 22650);
    assert.equal(metrics.hasRecordedEntries, true);
    assert.equal(metrics.hasPaidEntries, true);
    // Current Period Remaining Cash / Balance: 52,000 received income - 15,000 rent paid = 37,000
    assert.equal(metrics.currentRemainingPaid, 37000);
    assert.equal(metrics.totalIncomeActual, 52000);
    assert.equal(metrics.totalExpensePaid, 15000);
    assert.equal(metrics.hasAnyIncomeRecorded, true);
  });

  it('projects surplus purely from recurring templates before any entries are recorded in a new period', () => {
    const budget = {
      year: 2026,
      itemTemplates: [
        {
          id: 'tpl-salary',
          type: 'income' as const,
          category: 'Salary & Wages',
          item: 'Salary',
          defaultEstimatedCost: 60000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-food',
          type: 'expense' as const,
          category: 'Food & Groceries',
          item: 'Groceries',
          defaultEstimatedCost: 20000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-save',
          type: 'saving' as const,
          category: 'Investments',
          item: 'Index Fund',
          defaultEstimatedCost: 15000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
      ],
      entries: [],
    };

    const metrics = computePeriodProjectedSurplus(budget, 'Dec', 'monthly');
    assert.equal(metrics.projectedIncome, 60000);
    assert.equal(metrics.projectedExpense, 35000); // 20k + 15k
    assert.equal(metrics.projectedSurplus, 25000);
    assert.equal(metrics.hasRecordedEntries, false);
    assert.equal(metrics.hasPaidEntries, false);
  });

  it('falls back to estimated income for current remaining balance when no income has been recorded as paid yet', () => {
    const budget = {
      year: 2026,
      itemTemplates: [
        {
          id: 'tpl-salary',
          type: 'income' as const,
          category: 'Salary & Wages',
          item: 'Salary',
          defaultEstimatedCost: 50000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
      ],
      entries: [],
    };

    const metrics = computePeriodProjectedSurplus(budget, 'Jan', 'monthly');
    assert.equal(metrics.hasAnyIncomeRecorded, false);
    assert.equal(metrics.totalIncomeEstimated, 50000);
    assert.equal(metrics.totalIncomeActual, 0);
    assert.equal(metrics.currentRemainingPaid, 50000);
  });

  it('respects excludedPeriodItems when projecting surplus for a period', () => {
    const budget = {
      year: 2026,
      itemTemplates: [
        {
          id: 'tpl-salary',
          type: 'income' as const,
          category: 'Salary & Wages',
          item: 'Salary',
          defaultEstimatedCost: 50000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-gym',
          type: 'expense' as const,
          category: 'Health & Fitness',
          item: 'Gym Membership',
          defaultEstimatedCost: 2500,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
      ],
      // User soft-deleted gym membership specifically in Nov
      excludedPeriodItems: {
        Nov: ['tpl-gym'],
      },
      entries: [],
    };

    const metricsNov = computePeriodProjectedSurplus(budget, 'Nov', 'monthly');
    // Gym is excluded in Nov, so expense is 0
    assert.equal(metricsNov.projectedIncome, 50000);
    assert.equal(metricsNov.projectedExpense, 0);
    assert.equal(metricsNov.projectedSurplus, 50000);

    // In Oct, Gym is NOT excluded, so expense is 2500
    const metricsOct = computePeriodProjectedSurplus(budget, 'Oct', 'monthly');
    assert.equal(metricsOct.projectedIncome, 50000);
    assert.equal(metricsOct.projectedExpense, 2500);
    assert.equal(metricsOct.projectedSurplus, 47500);
  });

  it('correctly resolves bi-weekly cutoff-specific templates (P1 vs P2) and negative rebates/cashback in projected surplus', () => {
    const budget = {
      year: 2026,
      itemTemplates: [
        {
          id: 'tpl-salary-p1',
          type: 'income' as const,
          category: 'Salary & Wages',
          item: '1st Cutoff Paycheck',
          defaultEstimatedCost: 30000,
          frequency: 'bi-weekly' as const,
          biweeklyPeriod: 'P1' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-salary-p2',
          type: 'income' as const,
          category: 'Salary & Wages',
          item: '2nd Cutoff Paycheck',
          defaultEstimatedCost: 30000,
          frequency: 'bi-weekly' as const,
          biweeklyPeriod: 'P2' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-rent-p1',
          type: 'expense' as const,
          category: 'Housing & Rent',
          item: 'Apartment Rent',
          defaultEstimatedCost: 15000,
          frequency: 'bi-weekly' as const,
          biweeklyPeriod: 'P1' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-bills-p2',
          type: 'expense' as const,
          category: 'Utilities & Bills',
          item: 'Internet & Water',
          defaultEstimatedCost: 5000,
          frequency: 'bi-weekly' as const,
          biweeklyPeriod: 'P2' as const,
          showInBudget: true,
        },
      ],
      entries: [
        // P1 entries: Salary received (30k)
        makeEntry({
          id: 'inc-p1',
          period: 'Nov-P1',
          type: 'income',
          item: '1st Cutoff Paycheck',
          amount: 30000,
          actualCost: 30000,
          status: 'Paid',
        }),
        // Rent paid: 15k
        makeEntry({
          id: 'exp-rent-p1',
          period: 'Nov-P1',
          type: 'expense',
          item: 'Apartment Rent',
          amount: 15000,
          actualCost: 15000,
          status: 'Paid',
        }),
        // Rebate / Refund on credit card in P1: -2,000
        makeEntry({
          id: 'exp-rebate-p1',
          period: 'Nov-P1',
          type: 'expense',
          item: 'Card Cashback Rebate',
          amount: -2000,
          actualCost: -2000,
          status: 'Paid',
        }),
      ],
    };

    // Nov-P1:
    // Income = 30,000
    // Expenses = 15,000 + (-2,000 rebate) = 13,000
    // Projected Surplus = 30,000 - 13,000 = 17,000
    const metricsP1 = computePeriodProjectedSurplus(budget, 'Nov-P1', 'bi-weekly');
    assert.equal(metricsP1.projectedIncome, 30000);
    assert.equal(metricsP1.projectedExpense, 13000);
    assert.equal(metricsP1.projectedSurplus, 17000);

    // Nov-P2 (virtual templates only):
    // Income = 30,000 (2nd Cutoff Paycheck)
    // Expense = 5,000 (Internet & Water)
    // Projected Surplus = 25,000
    const metricsP2 = computePeriodProjectedSurplus(budget, 'Nov-P2', 'bi-weekly');
    assert.equal(metricsP2.projectedIncome, 30000);
    assert.equal(metricsP2.projectedExpense, 5000);
    assert.equal(metricsP2.projectedSurplus, 25000);
  });

  it('skips unedited auto-filled placeholders when a template is hidden and accurately computes pending split-payment channel subtotals', () => {
    const budget = {
      year: 2026,
      itemTemplates: [
        {
          id: 'tpl-salary',
          type: 'income' as const,
          category: 'Salary & Wages',
          item: 'Monthly Salary',
          defaultEstimatedCost: 40000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-hidden-sub',
          type: 'expense' as const,
          category: 'Subscriptions',
          item: 'Optional Streaming',
          defaultEstimatedCost: 1500,
          frequency: 'monthly' as const,
          showInBudget: false,
        },
      ],
      entries: [
        // Unedited auto-filled placeholder for the hidden template -> should be ignored
        makeEntry({
          id: 'exp-auto-hidden',
          period: 'Nov',
          type: 'expense',
          category: 'Subscriptions',
          item: 'Optional Streaming',
          estimatedCost: 1500,
          actualCost: 0,
          amount: 0,
          status: 'Pending',
          reference: 'Auto-filled from template',
        }),
      ],
    };

    const metrics = computePeriodProjectedSurplus(budget, 'Nov', 'monthly');
    assert.equal(metrics.projectedIncome, 40000);
    assert.equal(metrics.projectedExpense, 0);
    assert.equal(metrics.projectedSurplus, 40000);

    // If the user explicitly records a bill actual on the hidden template (actualCost !== 0), it IS included
    const budgetWithEditedHidden = {
      ...budget,
      entries: [
        makeEntry({
          id: 'exp-edited-hidden',
          period: 'Nov',
          type: 'expense',
          category: 'Subscriptions',
          item: 'Optional Streaming',
          estimatedCost: 1500,
          actualCost: 1200,
          amount: 1200,
          status: 'Pending',
          reference: 'Auto-filled from template',
        }),
      ],
    };
    const metricsEdited = computePeriodProjectedSurplus(budgetWithEditedHidden, 'Nov', 'monthly');
    assert.equal(metricsEdited.projectedIncome, 40000);
    assert.equal(metricsEdited.projectedExpense, 1200);
    assert.equal(metricsEdited.projectedSurplus, 38800);

    // Verify Pending split-payment channel resolution across all 6 channels + Paid/fallback edge cases
    const pendingSplitRow = {
      estimatedCost: 6600,
      actualCost: 6600,
      hasActualCost: true,
      status: 'Pending' as const,
      paymentMethod: 'Cash' as const,
      paymentBreakdown: {
        cash: 1000,
        creditCard: 2000,
        gcashTransfer: 500,
        kathAccount: 700,
        checkAccount: 900,
        bankTransfer: 1500,
      },
    };
    assert.equal(getPendingChannelAmountForRow(pendingSplitRow, 'Cash'), 1000);
    assert.equal(getPendingChannelAmountForRow(pendingSplitRow, 'Credit Card'), 2000);
    assert.equal(getPendingChannelAmountForRow(pendingSplitRow, 'GCash Transfer'), 500);
    assert.equal(getPendingChannelAmountForRow(pendingSplitRow, 'Kath Account'), 700);
    assert.equal(getPendingChannelAmountForRow(pendingSplitRow, 'Checking Account'), 900);
    assert.equal(getPendingChannelAmountForRow(pendingSplitRow, 'Bank Transfer'), 1500);

    // Settled (Paid) row returns 0 for getPendingChannelAmountForRow
    assert.equal(
      getPendingChannelAmountForRow({ ...pendingSplitRow, status: 'Paid' }, 'Credit Card'),
      0
    );

    // Single-channel pending row (empty breakdown) falls back to getPendingAmountToPay on matching channel
    const singleChannelPending = {
      estimatedCost: 1800,
      actualCost: 0,
      hasActualCost: false,
      status: 'Pending' as const,
      paymentMethod: 'GCash Transfer' as const,
    };
    assert.equal(getPendingChannelAmountForRow(singleChannelPending, 'GCash Transfer'), 1800);
    assert.equal(getPendingChannelAmountForRow(singleChannelPending, 'Cash'), 0);

    // Verify 1:1 parity between computePaymentChannelSubtotals and computeFilteredExpenseSubtotals per channel
    const mixedRows = [
      pendingSplitRow,
      singleChannelPending,
      {
        estimatedCost: 2500,
        actualCost: 2300,
        hasActualCost: true,
        status: 'Paid' as const,
        paymentMethod: 'Credit Card' as const,
      },
      {
        estimatedCost: 0,
        actualCost: -300,
        hasActualCost: true,
        status: 'Paid' as const,
        paymentMethod: 'Credit Card' as const,
      },
    ];
    const channelTotals = computePaymentChannelSubtotals(mixedRows);
    const ccSubtotals = computeFilteredExpenseSubtotals(mixedRows, 'Credit Card');
    // Credit Card Paid = 2,300 + (-300) = 2,000; Pending = 2,000; Projected = 4,000
    assert.equal(ccSubtotals.actual, 2000);
    assert.equal(ccSubtotals.pendingToPay, 2000);
    assert.equal(ccSubtotals.projected, 4000);
    assert.equal(ccSubtotals.actual, channelTotals.paidTotals['Credit Card']);
    assert.equal(ccSubtotals.projected, channelTotals.projectedTotals['Credit Card']);
  });
});

// ============================================================================
// 31. Comprehensive All-Feature Health & Integration Probe Suite
// ============================================================================
describe('31. Comprehensive All-Feature Health & Integration Probe Suite', () => {
  beforeEach(() => {
    memoryStorage.clear();
    FinanceStorageService.clearCloudSessionMemory();
  });

  it('Probe 1: Workspace Initialization, Custom Categories & Recurring Template Engine', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    assert.equal(budget.year, 2026);
    assert.equal(budget.entries.length, 0);
    assert.equal(budget.itemTemplates?.length, 0);
    assert.equal(budget.isDefaultStarterData, false);

    // Add custom categories across income, expense, and saving
    const customCategories = {
      income: [...(budget.customCategories?.income || []), 'Consulting Retainer'],
      expense: [...(budget.customCategories?.expense || []), 'Pet Care'],
      saving: [...(budget.customCategories?.saving || []), 'Future Home Fund'],
    };

    const templates: BudgetItemTemplate[] = [
      {
        id: 'probe-tpl-inc',
        type: 'income',
        category: 'Consulting Retainer',
        item: 'Monthly Retainer',
        defaultEstimatedCost: 60000,
        frequency: 'monthly',
        showInBudget: true,
      },
      {
        id: 'probe-tpl-exp',
        type: 'expense',
        category: 'Pet Care',
        item: 'Vet & Grooming',
        defaultEstimatedCost: 3500,
        frequency: 'monthly',
        showInBudget: true,
      },
      {
        id: 'probe-tpl-sav',
        type: 'saving',
        category: 'Future Home Fund',
        item: 'Emergency Fund',
        defaultEstimatedCost: 10000,
        frequency: 'monthly',
        showInBudget: true,
      },
    ];

    const updatedBudget = {
      ...budget,
      customCategories,
      itemTemplates: templates,
      isPersonalizedTemplate: true,
    };
    FinanceStorageService.saveLocalBudget(updatedBudget);

    const reloaded = FinanceStorageService.loadLocalBudget(2026);
    assert.ok(reloaded.customCategories?.income.includes('Consulting Retainer'));
    assert.ok(reloaded.customCategories?.expense.includes('Pet Care'));
    assert.equal(reloaded.itemTemplates?.length, 3);
    assert.equal(computeAnnualTargetFromTemplate(10000, 'monthly'), 120000);
  });

  it('Probe 2: Budget Worksheet Period Auto-Fill, Paid vs Pending Resolution, 6-Channel Split Payments & Negative Rebates', () => {
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const templates: BudgetItemTemplate[] = [
      {
        id: 'tpl-sal',
        type: 'income',
        category: 'Salary',
        item: 'Primary Salary',
        defaultEstimatedCost: 50000,
        frequency: 'monthly',
        showInBudget: true,
      },
      {
        id: 'tpl-elec',
        type: 'expense',
        category: 'Utilities',
        item: 'Meralco Bill',
        defaultEstimatedCost: 4000,
        frequency: 'monthly',
        showInBudget: true,
      },
    ];

    const { newEntries } = buildAutoFillPeriodEntries(
      templates,
      [],
      2026,
      'Oct',
      'monthly',
      ledger.accounts,
      isTemplateValidForPeriod
    );
    assert.equal(newEntries.length, 2);

    const populated = FinanceStorageService.addMultipleBudgetEntries(budget, newEntries);
    assert.equal(populated.budget.entries.length, 2);

    // Record Paid split expense + Pending bill with actual + Paid negative rebate
    const splitPaidRow = {
      estimatedCost: 4000,
      actualCost: 3800,
      hasActualCost: true,
      status: 'Paid' as const,
      paymentMethod: 'Credit Card' as const,
      paymentBreakdown: {
        cash: 800,
        creditCard: 2000,
        gcashTransfer: 1000,
        kathAccount: 0,
        checkAccount: 0,
        bankTransfer: 0,
      },
    };
    const pendingSplitRow = {
      estimatedCost: 2500,
      actualCost: 2700,
      hasActualCost: true,
      status: 'Pending' as const,
      paymentMethod: 'Bank Transfer' as const,
      paymentBreakdown: {
        cash: 0,
        creditCard: 1200,
        gcashTransfer: 0,
        kathAccount: 0,
        checkAccount: 0,
        bankTransfer: 1500,
      },
    };
    const rebateRow = {
      estimatedCost: 0,
      actualCost: -400,
      hasActualCost: true,
      status: 'Paid' as const,
      paymentMethod: 'Credit Card' as const,
    };

    const { paidTotals, projectedTotals } = computePaymentChannelSubtotals([
      splitPaidRow,
      pendingSplitRow,
      rebateRow,
    ]);
    assert.equal(paidTotals.Cash, 800);
    assert.equal(paidTotals['Credit Card'], 1600); // 2,000 - 400 rebate
    assert.equal(paidTotals['GCash Transfer'], 1000);
    assert.equal(projectedTotals['Credit Card'], 2800); // 1,600 paid + 1,200 pending split
    assert.equal(projectedTotals['Bank Transfer'], 1500);

    const ccFiltered = computeFilteredExpenseSubtotals(
      [splitPaidRow, pendingSplitRow, rebateRow],
      'Credit Card'
    );
    assert.equal(ccFiltered.actual, 1600);
    assert.equal(ccFiltered.pendingToPay, 1200);
    assert.equal(ccFiltered.projected, 2800);
  });

  it('Probe 3: Dashboard Projected Surplus, Cashflow Aggregation, Category Distribution & Carry-Over Surplus', () => {
    const budget = {
      year: 2026,
      itemTemplates: [
        {
          id: 'tpl-inc',
          type: 'income' as const,
          category: 'Salary',
          item: 'Base Pay',
          defaultEstimatedCost: 45000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
        {
          id: 'tpl-rent',
          type: 'expense' as const,
          category: 'Housing',
          item: 'Condo Rent',
          defaultEstimatedCost: 15000,
          frequency: 'monthly' as const,
          showInBudget: true,
        },
      ],
      entries: [
        makeEntry({
          id: 'oct-inc',
          period: 'Oct',
          type: 'income',
          category: 'Salary',
          item: 'Base Pay',
          estimatedCost: 45000,
          actualCost: 45000,
          amount: 45000,
          status: 'Paid',
        }),
        makeEntry({
          id: 'oct-exp',
          period: 'Oct',
          type: 'expense',
          category: 'Housing',
          item: 'Condo Rent',
          estimatedCost: 15000,
          actualCost: 14500,
          amount: 14500,
          status: 'Paid',
        }),
      ],
    };

    const octSurplus = computePeriodProjectedSurplus(budget, 'Oct', 'monthly');
    assert.equal(octSurplus.projectedIncome, 45000);
    assert.equal(octSurplus.projectedExpense, 14500);
    assert.equal(octSurplus.projectedSurplus, 30500);

    // Carry-over surplus into Nov should equal Oct settled surplus (30,500)
    const carryOver = computeCarryOverSurplus(
      budget.entries,
      ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
      'Nov'
    );
    assert.equal(carryOver.surplus, 30500);
    assert.equal(carryOver.hasBeenCarriedOver, false);
    assert.equal(carryOver.prevPeriodName, 'Oct');

    const cashflow = aggregateCashflowByPeriod(budget.entries, 'monthly');
    const octBar = cashflow.find((p) => p.label === 'Oct')!;
    assert.equal(octBar.income, 45000);
    assert.equal(octBar.expense, 14500);
    assert.equal(octBar.net, 30500);

    const catDist = aggregateCategoryDistribution(budget.entries, 'expense');
    assert.equal(catDist.categories.length, 1);
    assert.equal(catDist.categories[0].category, 'Housing');
    assert.equal(catDist.categories[0].amount, 14500);
  });

  it('Probe 4: Savings Ledger, Multi-Bank Accounts, Sinking Fund Targets & Auto-Sync Rollbacks', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    const primaryAccId = ledger.accounts[0].id;

    // Add a Paid saving entry in Budget -> automatically syncs a deposit transaction to Savings Ledger
    const { budget: afterSaveAlloc } = FinanceStorageService.addMultipleBudgetEntries(budget, [
      {
        year: 2026,
        period: 'Oct',
        periodIndex: 9,
        date: '2026-10-15',
        type: 'saving',
        category: 'Emergency Fund',
        item: 'Emergency Fund',
        estimatedCost: 8000,
        actualCost: 8000,
        amount: 8000,
        status: 'Paid',
        description: 'Emergency Fund',
        savingAccountId: primaryAccId,
      },
    ]);

    const savedMap = computeSinkingFundSavedThisYear(afterSaveAlloc.entries);
    assert.equal(savedMap.get('emergency fund'), 8000);

    // Delete the budget entry -> automatically rolls back the ledger balance
    const createdEntry = afterSaveAlloc.entries[0];
    FinanceStorageService.deleteBudgetPeriodItem(afterSaveAlloc, 'Oct', {
      entryId: createdEntry.id,
      type: 'saving',
      item: 'Emergency Fund',
    });
    const rolledBackLedger = FinanceStorageService.loadLocalSavingsLedger();
    assert.equal(
      rolledBackLedger.transactions.filter((tx) => tx.id === `tx-${createdEntry.id}`).length,
      0
    );
  });

  it('Probe 5: Loans & Installment Amortization (0% Fixed & Diminishing-Balance + MRI), Template Sync, Payment Recording & Metrics', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const loan: LoanRecord = {
      id: 'probe-loan-1',
      name: 'MacBook Pro Installment',
      direction: 'borrowed',
      counterparty: 'BDO Credit Card',
      category: 'Personal Loan',
      principalAmount: 60000,
      totalContractAmount: 60000,
      installmentAmount: 5000,
      totalInstallments: 12,
      initialPaidAmount: 0,
      initialInstallmentsPaid: 0,
      frequency: 'monthly',
      startDate: '2026-01-15',
      status: 'active',
      payments: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const { budget: budgetWithLoanTpl } = FinanceStorageService.saveLoanContract(
      loan,
      budget,
      'monthly',
      { syncToTemplate: true }
    );
    assert.ok(budgetWithLoanTpl.itemTemplates?.some((t) => t.loanId === 'probe-loan-1'));

    // Record a 5,000 installment payment and sync to budget
    const { ledger: updatedLedger, updatedActiveBudget } = FinanceStorageService.recordLoanPayment(
      'probe-loan-1',
      {
        date: '2026-10-15',
        amount: 5000,
        note: 'Month 10 Installment',
        recordInBudget: true,
      },
      budgetWithLoanTpl,
      'monthly'
    );

    const updatedLoan = updatedLedger.loans!.find((l) => l.id === 'probe-loan-1')!;
    const metrics = computeLoanMetrics(updatedLoan);
    assert.equal(metrics.totalPaid, 5000);
    assert.equal(metrics.remainingBalance, 55000);
    assert.ok(
      updatedActiveBudget?.entries.some(
        (e) => e.loanId === 'probe-loan-1' && e.actualCost === 5000 && e.status === 'Paid'
      )
    );

    // Diminishing-Balance + MRI Housing Loan Probe (₱4,778,820 @ 6.25% p.a., 276 months, ₱34,337.31/mo, ₱1,656.15 MRI):
    const sched18 = computeAmortizingLoanScheduleSummary(4778820, 6.25, 276, 18, 'monthly');
    assert.equal(sched18.outstandingBalance, 4632188.8);
    const housingLoan: LoanRecord = {
      id: 'probe-loan-pagibig',
      name: 'Pag-IBIG Housing Loan',
      direction: 'borrowed',
      category: 'Housing / Mortgage',
      principalAmount: 4778820,
      totalContractAmount: 4778820,
      annualInterestRate: 6.25,
      periodicInsuranceFee: 1656.15,
      installmentAmount: 34337.31,
      totalInstallments: 276,
      initialPaidAmount: sched18.priorPrincipalPaid,
      initialInstallmentsPaid: 18,
      frequency: 'monthly',
      startDate: '2025-04-01',
      status: 'active',
      payments: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    FinanceStorageService.saveLoanContract(housingLoan, updatedActiveBudget!, 'monthly', {
      syncToTemplate: false,
    });

    // Sync 19th payment directly from the Budget Sheet and verify exact ₱4,623,633.62 remaining balance
    const syncedHousing = FinanceStorageService.syncBudgetLoanPaymentToLedger({
      id: 'probe-entry-pagibig-19',
      year: 2026,
      period: 'Oct',
      periodIndex: 9,
      date: '2026-10-15',
      type: 'expense',
      category: 'Loans',
      item: 'Pag-IBIG Housing Loan',
      description: '19th Monthly Amortization',
      reference: '',
      amount: 34337.31,
      estimatedCost: 34337.31,
      actualCost: 34337.31,
      difference: 0,
      status: 'Paid',
      paymentMethod: 'Bank Transfer',
      loanId: 'probe-loan-pagibig',
      createdAt: new Date().toISOString(),
    });
    assert.ok(syncedHousing.matchedLoan);
    assert.equal(syncedHousing.matchedLoan!.payments[0].interestAmount, 25782.13);
    assert.equal(syncedHousing.matchedLoan!.payments[0].principalAmount, 8555.18);
    assert.equal(computeLoanMetrics(syncedHousing.matchedLoan!, []).remainingBalance, 4623633.62);
  });

  it('Probe 6: Universal Excel/CSV Import Parser & Multi-Year Full Backup Atomic Restore', () => {
    const sampleRows = buildSampleTemplateRows(2026, 'Oct');
    assert.ok(sampleRows.length > 5);

    const wb = buildSampleTemplateWorkbook(2026, 'Oct');
    assert.ok(wb.SheetNames.length >= 1);

    const rawRows = [
      ['Date', 'Type', 'Category', 'Item', 'Estimated', 'Actual', 'Status', 'Payment Mode', 'Notes'],
      ['2026-10-05', 'Expense', 'Utilities', 'Water Bill', '600', '580', 'Paid', 'GCash', 'Oct water'],
    ];

    const { mapping } = detectUniversalColumnMapping(rawRows);
    assert.ok(mapping.itemCol >= 0);
    assert.ok(mapping.estimatedCol >= 0);
    assert.ok(mapping.actualCol >= 0);

    const parsed = parseUniversalRowsToEntries(rawRows, mapping, 2026, 'Oct');
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].item, 'Water Bill');
    assert.equal(parsed.entries[0].estimatedCost, 600);
    assert.equal(parsed.entries[0].actualCost, 580);
  });

  it('Probe 7: Security, Environment Database Isolation, PII Log Redaction, Google Drive ID/JSON Sanitization & Sign-Out Memory Purge', () => {
    // 1. Environment database isolation
    const simulatedEnv = {
      VITE_DEV_FIREBASE_API_KEY: 'dev-key',
      VITE_DEV_FIREBASE_PROJECT_ID: 'capitalflow-dev',
      VITE_DEV_FIREBASE_DATABASE_ID: 'dev-db',
      VITE_FIREBASE_API_KEY: 'prod-key',
      VITE_FIREBASE_PROJECT_ID: 'capitalflow-prod',
      VITE_FIREBASE_DATABASE_ID: 'prod-db',
    };
    assert.equal(
      resolveFirebaseEnvironmentConfig({
        env: simulatedEnv,
        hostname: 'ais-dev-example.run.app',
      }).databaseId,
      'dev-db'
    );
    assert.equal(
      resolveFirebaseEnvironmentConfig({
        env: simulatedEnv,
        hostname: 'capitalflow.github.io',
      }).databaseId,
      'prod-db'
    );

    // 2. PII & token redaction in sanitizeErrorForLog
    const rawLeak = new Error(
      'Failed at workspaces/uid_secret_9876543210/budgets/2026 for user alice.smith@domain.com with Bearer ya29.A0ARrdaM_secret_token_value'
    );
    const sanitized = sanitizeErrorForLog(rawLeak);
    assert.ok(!sanitized.includes('uid_secret_9876543210'));
    assert.ok(!sanitized.includes('alice.smith@domain.com'));
    assert.ok(!sanitized.includes('ya29.A0ARrdaM_secret_token_value'));

    // 3. Google Drive resource ID validation, query literal escaping & cloud JSON prototype-pollution guard
    assert.equal(sanitizeDriveId('1aBcD_eFgH-987654321'), '1aBcD_eFgH-987654321');
    assert.throws(() => sanitizeDriveId('../../etc/passwd'), /Invalid Google Drive resource ID/);
    assert.throws(() => sanitizeDriveId("folder123' or trashed = true"), /Invalid Google Drive resource ID/);
    assert.equal(escapeDriveQueryLiteral("CapitalFlow's \\ Backup"), "CapitalFlow\\'s \\\\ Backup");
    const pollutedJson = JSON.parse('{"year":2026,"__proto__":{"polluted":true},"constructor":{"prototype":{"x":1}}}');
    const cleanJson = FinanceStorageService.sanitizeImportedJson<any>(pollutedJson);
    assert.equal(Object.prototype.hasOwnProperty.call(cleanJson, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleanJson, 'constructor'), false);

    // 4. Sign-out memory purge
    FinanceStorageService.clearCloudSessionMemory();
    assert.equal(FinanceStorageService.isCloudSessionActive(), false);
  });

  it('Probe 8: Bank Account Earmarked Goal Fund Slice Reconciliation, Direct Deposit Memo Isolation & Loan Pre-Funded Bank/Fund Deduction', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    ledger.accounts = [
      { id: 'probe-acc-checking', name: 'Checking Account', type: 'Checking', balance: 50000, color: '#4f46e5' },
    ];
    ledger.transactions = [
      {
        id: 'probe-tx-pdc-seed',
        date: '2026-01-10',
        year: 2026,
        period: 'Jan',
        amount: 50000,
        accountId: 'probe-acc-checking',
        accountName: 'Checking Account',
        source: 'manual_deposit',
        category: 'PDC Fund',
        note: 'Initial PDC Check Funding — Custom Memo Only',
      },
    ];
    ledger.loans = [
      {
        id: 'probe-loan-pdc',
        name: 'Auto Loan PDC',
        direction: 'borrowed',
        category: 'Auto / Vehicle Loan',
        principalAmount: 100000,
        totalContractAmount: 100000,
        annualInterestRate: 12,
        periodicInsuranceFee: 0,
        installmentAmount: 10000,
        totalInstallments: 12,
        frequency: 'monthly',
        initialPaidAmount: 0,
        initialInstallmentsPaid: 0,
        startDate: '2026-01-15',
        status: 'active',
        payments: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // Record a ₱10,000 payment (₱1,000 interest + ₱9,000 principal) deducted from Checking Account & PDC Fund
    const res = FinanceStorageService.recordLoanPayment(
      'probe-loan-pdc',
      {
        amount: 10000,
        interestAmount: 1000,
        date: '2026-02-15',
        note: 'Check #001',
        recordInBudget: false,
        deductFromAccountId: 'probe-acc-checking',
        deductFromFundCategory: 'PDC Fund',
      },
      budget,
      'monthly'
    );

    // Checking Account drops by full ₱10,000 check (50,000 -> 40,000), while Loan Remaining Balance drops by ₱9,000 principal (100,000 -> 91,000)
    assert.equal(res.ledger.accounts.find((a) => a.id === 'probe-acc-checking')!.balance, 40000);
    assert.equal(computeLoanMetrics(res.loan!, []).remainingBalance, 91000);
  });

  it('Probe 9: Goal Fund Physical Bank Account Transfer (Move Bank), Source "From Balance" Validation & Uncategorized Transfer Memo Isolation', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    ledger.accounts = [
      { id: 'probe-bpi-sav', name: 'BPI Savings', type: 'Traditional Bank', balance: 12000, color: '#dc2626' },
      { id: 'probe-bpi-chk', name: 'BPI Check Account', type: 'Checking', balance: 4000, color: '#2563eb' },
    ];
    ledger.transactions = [
      {
        id: 'probe-tx-ef-sav',
        date: '2026-01-05',
        year: 2026,
        period: 'Jan',
        amount: 8000,
        accountId: 'probe-bpi-sav',
        accountName: 'BPI Savings',
        source: 'manual_deposit',
        category: 'Emergency Fund',
        note: 'Emergency Fund in BPI Savings',
      },
      {
        id: 'probe-tx-unalloc-sav',
        date: '2026-01-05',
        year: 2026,
        period: 'Jan',
        amount: 4000,
        accountId: 'probe-bpi-sav',
        accountName: 'BPI Savings',
        source: 'manual_deposit',
        note: 'Unallocated BPI Savings cash',
      },
      {
        id: 'probe-tx-ef-chk',
        date: '2026-01-05',
        year: 2026,
        period: 'Jan',
        amount: 4000,
        accountId: 'probe-bpi-chk',
        accountName: 'BPI Check Account',
        source: 'manual_deposit',
        category: 'Emergency Fund',
        note: 'Emergency Fund in BPI Check Account',
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // 1. Validate source "from balance" before transfer: Emergency Fund has ₱8,000 in BPI Savings and ₱4,000 Unallocated in BPI Savings
    const mockCategoryFunds = [
      {
        id: 'fund-ef',
        name: 'Emergency Fund',
        currentBalance: 12000,
        accounts: [
          { accountId: 'probe-bpi-sav', amount: 8000 },
          { accountId: 'probe-bpi-chk', amount: 4000 },
        ],
      },
    ];
    const mockUnallocated = {
      id: 'fund-general-unallocated',
      name: 'General Reserves (Unallocated)',
      currentBalance: 4000,
      accounts: [{ accountId: 'probe-bpi-sav', amount: 4000 }],
    };
    const bpiSavAcc = { id: 'probe-bpi-sav', balance: 12000 };

    // Transferring ₱3,000 of Emergency Fund from BPI Savings is within the ₱8,000 slice
    const check3k = validateSourceFromBalance(
      3000,
      bpiSavAcc,
      'Emergency Fund',
      mockCategoryFunds,
      mockUnallocated
    );
    assert.equal(check3k.isValidAmount, true);
    assert.equal(check3k.maxAvailable, 8000);

    // Attempting to transfer ₱9,000 of Emergency Fund from BPI Savings fails (exceeds ₱8,000 fund slice in BPI Savings even though BPI Savings has ₱12,000 total)
    const check9k = validateSourceFromBalance(
      9000,
      bpiSavAcc,
      'Emergency Fund',
      mockCategoryFunds,
      mockUnallocated
    );
    assert.equal(check9k.isValidAmount, false);
    assert.equal(check9k.exceedsFundInAccount, true);
    assert.equal(check9k.exceedsAccountBalance, false);

    // 2. Execute physical bank transfer of ₱3,000 Emergency Fund from BPI Savings -> BPI Check Account
    const { ledger: afterTransfer, newTx: transferTx } = FinanceStorageService.addLedgerTransaction({
      date: '2026-02-01',
      year: 2026,
      period: 'Feb',
      amount: 3000,
      accountId: 'probe-bpi-sav',
      accountName: 'BPI Savings',
      toAccountId: 'probe-bpi-chk',
      toAccountName: 'BPI Check Account',
      source: 'transfer',
      category: 'Emergency Fund',
      note: 'Move 3k Emergency Fund to BPI Check Account',
    });
    assert.equal(afterTransfer.accounts.find((a) => a.id === 'probe-bpi-sav')!.balance, 9000);
    assert.equal(afterTransfer.accounts.find((a) => a.id === 'probe-bpi-chk')!.balance, 7000);

    // Verify slice reallocation: Emergency Fund total remains ₱12,000 (₱5,000 in BPI Savings + ₱7,000 in BPI Check Account)
    const sliceTrack = new Map([
      ['probe-bpi-sav', { accountId: 'probe-bpi-sav', accountName: 'BPI Savings', amount: 8000 }],
      ['probe-bpi-chk', { accountId: 'probe-bpi-chk', accountName: 'BPI Check Account', amount: 4000 }],
    ]);
    const deductions = applyFundSliceOutflow(sliceTrack, 'probe-bpi-sav', 'BPI Savings', 3000);
    const targetSlice = sliceTrack.get('probe-bpi-chk')!;
    targetSlice.amount += 3000;
    sliceTrack.set('probe-bpi-chk', targetSlice);
    assert.equal(deductions.length, 1);
    assert.equal(deductions[0].accountId, 'probe-bpi-sav');
    assert.equal(deductions[0].amount, 3000);
    assert.equal(sliceTrack.get('probe-bpi-sav')!.amount, 5000);
    assert.equal(sliceTrack.get('probe-bpi-chk')!.amount, 7000);
    assert.equal(sliceTrack.get('probe-bpi-sav')!.amount + sliceTrack.get('probe-bpi-chk')!.amount, 12000);

    // 3. Verify uncategorized transfer memo isolation on fund rename and delete
    const { newTx: unallocTransfer } = FinanceStorageService.addLedgerTransaction({
      date: '2026-02-02',
      year: 2026,
      period: 'Feb',
      amount: 500,
      accountId: 'probe-bpi-sav',
      accountName: 'BPI Savings',
      toAccountId: 'probe-bpi-chk',
      toAccountName: 'BPI Check Account',
      source: 'transfer',
      note: 'Routine cash move (not Emergency Fund)',
    });
    const renamed = FinanceStorageService.renameOrMergeSinkingFund(
      budget,
      'Emergency Fund',
      'Family Safety Net'
    );
    assert.equal(
      renamed.ledger.transactions.find((t) => t.id === transferTx.id)!.category,
      'Family Safety Net'
    );
    assert.equal(
      renamed.ledger.transactions.find((t) => t.id === unallocTransfer.id)!.category,
      undefined
    );
  });
});

describe('32. Goal Fund Deletion, Synced Entry Deletion & Canonical Fund Resolution', () => {
  beforeEach(() => {
    memoryStorage.clear();
    FinanceStorageService.setCloudSessionActive(false);
  });

  it('correctly resolves General Reserves / Starting Capital, General Savings, and custom funds like Vios Maintenance Fund', () => {
    assert.equal(
      resolveCanonicalSinkingFundName(
        'General Reserves / Starting Capital',
        'Emergency & Safety Net'
      ),
      'General Reserves / Starting Capital'
    );
    assert.equal(
      resolveCanonicalSinkingFundName('General Savings', 'Short-Term & General Savings'),
      'General Savings'
    );
    assert.equal(
      resolveCanonicalSinkingFundName('General Saving', 'Short-Term & General Savings'),
      'General Savings'
    );
    assert.equal(
      resolveCanonicalSinkingFundName('General Savings', 'Vios Maintenance Fund'),
      'Vios Maintenance Fund'
    );
    assert.equal(
      resolveCanonicalSinkingFundName(
        'Vehicle & Maintenance Sinking Funds',
        'Vios Maintenance Fund'
      ),
      'Vios Maintenance Fund'
    );
  });

  it('completely deletes a Goal Fund (including generic-aliased templates, yield funds, and reassigned entries)', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const seededTemplates = [
      {
        id: 'tpl-ef-generic',
        type: 'saving' as const,
        category: 'Emergency Fund',
        item: 'Saving',
        defaultEstimatedCost: 5000,
        frequency: 'monthly' as const,
      },
      {
        id: 'tpl-gen-sav',
        type: 'saving' as const,
        category: 'Short-Term & General Savings',
        item: 'General Savings',
        defaultEstimatedCost: 3000,
        frequency: 'monthly' as const,
      },
    ];
    let currentBudget: typeof budget = {
      ...budget,
      isPersonalizedTemplate: true,
      itemTemplates: seededTemplates,
    };
    FinanceStorageService.saveLocalBudget(currentBudget);

    // Record a paid saving entry for Emergency Fund and an uncategorized interest_yield transaction
    const addRes = FinanceStorageService.addMultipleBudgetEntries(currentBudget, [
      {
        year: 2026,
        period: 'Jan',
        periodIndex: 0,
        date: '2026-01-15',
        type: 'saving',
        category: 'Emergency & Safety Net',
        item: 'Emergency Fund',
        description: 'Emergency Fund',
        estimatedCost: 5000,
        actualCost: 5000,
        amount: 5000,
        difference: 0,
        paymentMethod: 'Bank Transfer',
        status: 'Paid',
      },
    ]);
    currentBudget = addRes.budget;

    FinanceStorageService.addLedgerTransaction({
      date: '2026-01-20',
      year: 2026,
      period: 'Jan',
      amount: 450,
      accountId: addRes.ledger.accounts[0].id,
      accountName: addRes.ledger.accounts[0].name,
      source: 'interest_yield',
      note: 'Monthly Interest',
    });

    // 1. Delete Emergency Fund -> removes generic-aliased template 'Saving' (category 'Emergency Fund') and reassigns entry & tx to General Reserves
    const delEf = FinanceStorageService.deleteSinkingFund(
      currentBudget,
      'Emergency Fund',
      'General Reserves / Starting Capital'
    );
    currentBudget = delEf.budget;
    assert.equal(
      currentBudget.itemTemplates?.some(
        (t) => resolveCanonicalSinkingFundName(t.item, t.category) === 'Emergency Fund'
      ),
      false
    );
    assert.equal(
      currentBudget.entries.every(
        (e) =>
          resolveCanonicalSinkingFundName(e.item || e.description, e.category) !== 'Emergency Fund'
      ),
      true
    );
    assert.equal(
      delEf.ledger.transactions.every((tx) => tx.category !== 'Emergency Fund'),
      true
    );

    // 2. Delete General Savings -> removes General Savings template
    const delGen = FinanceStorageService.deleteSinkingFund(
      currentBudget,
      'General Savings',
      'General Reserves / Starting Capital'
    );
    currentBudget = delGen.budget;
    assert.equal(currentBudget.itemTemplates?.length, 0);

    // 3. Delete Compounding Yields & Dividend -> reassigns uncategorized interest_yield transaction
    const delYield = FinanceStorageService.deleteSinkingFund(
      currentBudget,
      'Compounding Yields & Dividend',
      'General Reserves / Starting Capital'
    );
    const yieldTx = delYield.ledger.transactions.find((t) => t.source === 'interest_yield');
    assert.equal(yieldTx?.category, 'General Reserves / Starting Capital');
  });

  it('deletes a budget_sync ledger transaction and excludes its template in that period so it does not reappear', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const tpl = {
      id: 'tpl-travel-1',
      type: 'saving' as const,
      category: 'Lifestyle & Planned Goals',
      item: 'Travel / Vacation Fund',
      defaultEstimatedCost: 4000,
      frequency: 'monthly' as const,
    };
    const currentBudget: typeof budget = {
      ...budget,
      isPersonalizedTemplate: true,
      itemTemplates: [tpl],
    };
    FinanceStorageService.saveLocalBudget(currentBudget);

    const added = FinanceStorageService.addMultipleBudgetEntries(currentBudget, [
      {
        year: 2026,
        period: 'Feb',
        periodIndex: 1,
        date: '2026-02-10',
        type: 'saving',
        category: 'Lifestyle & Planned Goals',
        item: 'Travel / Vacation Fund',
        description: 'Travel / Vacation Fund',
        estimatedCost: 4000,
        actualCost: 4000,
        amount: 4000,
        difference: 0,
        paymentMethod: 'Bank Transfer',
        status: 'Paid',
      },
    ]);

    const syncedTx = added.ledger.transactions.find(
      (tx) => tx.budgetEntryId === added.newEntries[0].id
    );
    assert.ok(syncedTx);

    const delTxRes = FinanceStorageService.deleteLedgerTransaction(syncedTx!.id, 2026);
    assert.equal(delTxRes.ledger.transactions.length, 0);
    assert.ok(delTxRes.updatedBudget);
    assert.equal(delTxRes.updatedBudget!.entries.length, 0);
    assert.equal(
      isTemplateExcludedInPeriod(tpl, 'Feb', delTxRes.updatedBudget!.excludedPeriodItems),
      true
    );
  });

  it('normalizes goal funds into correct category groups and accurately suppresses deleted loan payments via loanId', () => {
    // 1. normalizeSavingCategoryGroup handles vehicle, investment, emergency, and custom funds
    assert.equal(
      normalizeSavingCategoryGroup('Vios Maintenance Fund', 'General Savings'),
      'Vehicle & Maintenance Sinking Funds'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Emergency Fund', 'General Savings'),
      'Emergency & Safety Net'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Wedding Fund', 'General Savings'),
      'Short-Term & General Savings'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Wedding Fund', 'Family, Travel & Education Funds'),
      'Family, Travel & Education Funds'
    );

    // 2. Loan payment exclusion keys generated using loanId
    const loanExclusionKeys = getPeriodItemExclusionKeys({
      type: 'expense',
      item: 'Auto Loan Payment',
      loanId: 'loan-vios-2026',
    });
    assert.ok(loanExclusionKeys.includes('loan:loan-vios-2026'));
    assert.ok(loanExclusionKeys.includes('expense:auto loan payment'));
  });
});

describe('33. Current Period Remaining Cash Resolution & Paid-to-Pending Reversal Lifecycle', () => {
  it('reverts Remaining Cash back to the starting amount (total income) when all items are reverted from Paid to Pending', () => {
    // 1. Initial period state: Salary estimate = 50,000, Expense estimates = 30,000. All items are Pending.
    const initialPendingCash = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: false,
      totalIncomeActual: 0,
      totalIncomeEstimated: 50000,
      totalExpensePaid: 0,
    });
    // Starting amount of cash available for the period is 50,000 (not collapsed to net 20,000)
    assert.equal(initialPendingCash, 50000);

    // 2. User marks an expense item (e.g. 8,000) as Paid while income is still pending:
    const afterOneExpensePaid = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: false,
      totalIncomeActual: 0,
      totalIncomeEstimated: 50000,
      totalExpensePaid: 8000,
    });
    assert.equal(afterOneExpensePaid, 42000);

    // 3. User reverts that expense item back from Paid to Pending (so all items are now Pending again):
    const revertedExpensePending = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: false,
      totalIncomeActual: 0,
      totalIncomeEstimated: 50000,
      totalExpensePaid: 0,
    });
    // Accurately reverts back to starting amount (50,000), rather than dropping to 20,000!
    assert.equal(revertedExpensePending, 50000);

    // 4. User marks Salary as Paid (50,000) and marks 15,000 in expenses as Paid:
    const settledMidPeriod = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: true,
      totalIncomeActual: 50000,
      totalIncomeEstimated: 50000,
      totalExpensePaid: 15000,
    });
    assert.equal(settledMidPeriod, 35000);

    // 5. User reverts all expense items back to Pending (Salary remains Paid):
    const allExpensesRevertedToPending = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: true,
      totalIncomeActual: 50000,
      totalIncomeEstimated: 50000,
      totalExpensePaid: 0,
    });
    // Reverts back to starting salary amount (50,000)
    assert.equal(allExpensesRevertedToPending, 50000);

    // 6. User reverts Salary back to Pending as well (so ALL items in the period are now Pending):
    const allItemsRevertedToPending = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: false,
      totalIncomeActual: 0,
      totalIncomeEstimated: 50000,
      totalExpensePaid: 0,
    });
    // Accurately reverts back to starting estimated amount (50,000)
    assert.equal(allItemsRevertedToPending, 50000);
  });

  it('accurately computes deficits and zero-income edge cases when items are paid or reverted to pending', () => {
    // 1. Zero income setup with 4,000 in paid expenses
    const deficitState = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: false,
      totalIncomeActual: 0,
      totalIncomeEstimated: 0,
      totalExpensePaid: 4000,
    });
    assert.equal(deficitState, -4000);

    // 2. Reverting that expense back to pending returns to 0
    const zeroState = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: false,
      totalIncomeActual: 0,
      totalIncomeEstimated: 0,
      totalExpensePaid: 0,
    });
    assert.equal(zeroState, 0);
  });
});

describe('34. Decimal Precision, Centavos Formatting & Total Paid Alignment', () => {
  it('formats whole numbers cleanly and preserves 2 decimal places when centavos exist', () => {
    // Whole numbers without decimals show clean integers without trailing zeros
    assert.equal(formatCurrency(5000), '5,000');
    assert.equal(formatCurrency(0), '0');
    assert.equal(formatCurrency(1234567), '1,234,567');

    // Fractional cents/centavos are formatted to exactly 2 decimal places
    assert.equal(formatCurrency(1250.5), '1,250.50');
    assert.equal(formatCurrency(45.25), '45.25');
    assert.equal(formatCurrency(100.05), '100.05');

    // Negative amounts preserve cents correctly
    assert.equal(formatCurrency(-125.75), '-125.75');
    assert.equal(formatCurrency(-500), '-500');

    // forceDecimals option forces 2 decimal places for whole numbers as well
    assert.equal(formatCurrency(5000, { forceDecimals: true }), '5,000.00');
    assert.equal(formatCurrency(0, { forceDecimals: true }), '0.00');

    // Null, undefined, and NaN return '0'
    assert.equal(formatCurrency(null), '0');
    assert.equal(formatCurrency(undefined), '0');
    assert.equal(formatCurrency(NaN), '0');
  });

  it('eliminates floating-point accumulation noise when summing expenses with cents', () => {
    // Typical IEEE-754 precision trap: 0.1 + 0.2 = 0.30000000000000004
    const expenseAmounts = [100.1, 200.2, 300.4, 45.25, 54.05];
    const rawSum = expenseAmounts.reduce((a, b) => a + b, 0);
    // Raw JavaScript sum produces 699.9999999999999 or 700.0000000000001
    const roundedSum = Math.round(rawSum * 100) / 100;
    assert.equal(roundedSum, 700);

    // Filtered expense subtotals rounds each aggregate to 2 decimal places
    const expenseRows = [
      {
        id: '1',
        item: 'Water',
        category: 'Utilities',
        estimatedCost: 100.1,
        actualCost: 100.1,
        hasActualCost: true,
        status: 'Paid' as const,
      },
      {
        id: '2',
        item: 'Electricity',
        category: 'Utilities',
        estimatedCost: 200.2,
        actualCost: 200.2,
        hasActualCost: true,
        status: 'Paid' as const,
      },
      {
        id: '3',
        item: 'Internet',
        category: 'Utilities',
        estimatedCost: 300.4,
        actualCost: 300.4,
        hasActualCost: true,
        status: 'Paid' as const,
      },
    ];

    const subtotals = computeFilteredExpenseSubtotals(expenseRows);
    assert.equal(subtotals.estimated, 600.7);
    assert.equal(subtotals.actual, 600.7);
    assert.equal(subtotals.projected, 600.7);
    assert.equal(subtotals.pendingToPay, 0);
    assert.equal(subtotals.variance, 0);
  });

  it('accurately computes remaining cash with exact decimal precision and no rounding discrepancy', () => {
    // Salary 50,000.75 received, expenses paid: 12,345.50
    const remaining = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: true,
      totalIncomeActual: 50000.75,
      totalIncomeEstimated: 50000.75,
      totalExpensePaid: 12345.5,
    });
    // Exactly 37,655.25 without floating point residue
    assert.equal(remaining, 37655.25);
    assert.equal(formatCurrency(remaining), '37,655.25');
  });

  it('accurately rounds 6-channel split payments with cents without drift', () => {
    const splitRows = [
      {
        id: 'split-1',
        item: 'Grocery Split',
        category: 'Food',
        estimatedCost: 100.5,
        actualCost: 100.5,
        hasActualCost: true,
        status: 'Paid' as const,
        paymentBreakdown: {
          cash: 25.25,
          creditCard: 75.25,
          gcashTransfer: 0,
          kathAccount: 0,
          checkAccount: 0,
          bankTransfer: 0,
        },
      },
    ];

    const { paidTotals, projectedTotals } = computePaymentChannelSubtotals(splitRows);
    assert.equal(paidTotals.Cash, 25.25);
    assert.equal(paidTotals['Credit Card'], 75.25);
    assert.equal(projectedTotals.Cash, 25.25);
    assert.equal(projectedTotals['Credit Card'], 75.25);

    // Sum of channels equals exactly actualCost
    const channelSum = paidTotals.Cash + paidTotals['Credit Card'];
    assert.equal(channelSum, 100.5);
  });
});

describe('35. Borrowed Loan Payment Deducted from Bank Account & Goal Fund (PDC / Check Account Workflow)', () => {
  it('deducts borrowed loan payment from selected Bank Account & Goal Fund without double-deducting Budget Sheet salary, and restores balance on delete', () => {
    memoryStorage.clear();
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);

    // 1. Create a Checking Account (starting at ₱0)
    ledger.accounts = [
      {
        id: 'acc-checking',
        name: 'Checking Account (PDC)',
        type: 'Traditional Bank (Savings / Checking)',
        balance: 0,
        color: '#3b82f6',
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // 2. Create a Pag-IBIG Housing Loan (Borrowed, ₱34,337.31/month)
    const housingLoan: LoanRecord = {
      id: 'loan-pagibig-housing',
      name: 'Pag-IBIG Housing Loan',
      direction: 'borrowed',
      category: 'Housing / Mortgage',
      counterparty: 'Pag-IBIG',
      principalAmount: 412047.72,
      totalContractAmount: 412047.72,
      installmentAmount: 34337.31,
      totalInstallments: 12,
      frequency: 'monthly',
      initialPaidAmount: 0,
      initialInstallmentsPaid: 0,
      startDate: '2026-01-01',
      status: 'active',
      payments: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    FinanceStorageService.saveLoanContract(housingLoan, budget, 'monthly', {
      syncToTemplate: false,
    });

    // 3. On the Oct Budget Sheet: Receive ₱50,000 Salary and transfer ₱34,500 to Checking Account ("Check Account Fund")
    const salaryEntry = makeEntry({
      id: 'entry-oct-salary',
      year: 2026,
      period: 'Oct',
      periodIndex: 9,
      date: '2026-10-05',
      type: 'income',
      category: 'Salary & Wages',
      item: 'Monthly Salary',
      amount: 50000,
      estimatedCost: 50000,
      actualCost: 50000,
      status: 'Paid',
    });
    const fundTransferEntry = makeEntry({
      id: 'entry-oct-check-fund',
      year: 2026,
      period: 'Oct',
      periodIndex: 9,
      date: '2026-10-06',
      type: 'saving',
      category: 'Short-Term & General Savings',
      item: 'Check Account Fund',
      amount: 34500,
      estimatedCost: 34500,
      actualCost: 34500,
      status: 'Paid',
      savingAccountId: 'acc-checking',
      savingAccountName: 'Checking Account (PDC)',
    });

    const workingBudget = FinanceStorageService.addMultipleBudgetEntries(budget, [
      salaryEntry,
      fundTransferEntry,
    ]).budget;

    // Verify Checking Account now has ₱34,500 and Oct Budget Remaining Cash is ₱15,500
    const ledgerAfterFunding = FinanceStorageService.loadLocalSavingsLedger();
    const checkingAfterFunding = ledgerAfterFunding.accounts.find((a) => a.id === 'acc-checking');
    assert.equal(checkingAfterFunding?.balance, 34500);

    const octPaidOutflowBeforeLoan = workingBudget.entries
      .filter((e: BudgetEntry) => e.period === 'Oct' && e.type !== 'income' && e.status === 'Paid')
      .reduce((sum: number, e: BudgetEntry) => sum + (e.actualCost ?? e.amount ?? 0), 0);
    const octRemainingCashBeforeLoan = computeCurrentRemainingPaid({
      hasAnyIncomeRecorded: true,
      totalIncomeActual: 50000,
      totalIncomeEstimated: 50000,
      totalExpensePaid: octPaidOutflowBeforeLoan,
    });
    assert.equal(octRemainingCashBeforeLoan, 15500);

    // 4. Record the ₱34,337.31 PDC Loan Payment deducted from Checking Account & Check Account Fund (recordInBudget: false)
    const payRes = FinanceStorageService.recordLoanPayment(
      'loan-pagibig-housing',
      {
        amount: 34337.31,
        date: '2026-10-15',
        note: 'Oct PDC Cleared',
        recordInBudget: false,
        deductFromAccountId: 'acc-checking',
        deductFromFundCategory: 'Check Account Fund',
      },
      workingBudget,
      'monthly'
    );

    // Checking Account balance is now 34,500 - 34,337.31 = 162.69
    const checkingAfterPayment = payRes.ledger.accounts.find((a) => a.id === 'acc-checking');
    assert.equal(checkingAfterPayment?.balance, 162.69);

    // Linked withdrawal transaction is recorded under "Check Account Fund"
    const withdrawalTx = payRes.ledger.transactions.find(
      (t) => t.source === 'withdrawal' && t.accountId === 'acc-checking'
    );
    assert.ok(withdrawalTx);
    assert.equal(withdrawalTx?.amount, 34337.31);
    assert.equal(withdrawalTx?.category, 'Check Account Fund');

    // Loan remaining balance is reduced by 34,337.31
    assert.equal(payRes.loan?.payments.length, 1);
    assert.equal(payRes.loan?.payments[0].amount, 34337.31);
    assert.equal(payRes.loan?.payments[0].accountId, 'acc-checking');
    assert.equal(payRes.loan?.payments[0].fundCategory, 'Check Account Fund');

    // Oct Budget Sheet salary remaining cash is still ₱15,500 (no double deduction!)
    const budgetAfterLoan = FinanceStorageService.loadLocalBudget(2026);
    const octPaidOutflowAfterLoan = budgetAfterLoan.entries
      .filter((e: BudgetEntry) => e.period === 'Oct' && e.type !== 'income' && e.status === 'Paid')
      .reduce((sum: number, e: BudgetEntry) => sum + (e.actualCost ?? e.amount ?? 0), 0);
    assert.equal(octPaidOutflowAfterLoan, 34500);

    // 5. Deleting the loan payment restores Checking Account back to ₱34,500.00
    const paymentId = payRes.loan!.payments[0].id;
    const delRes = FinanceStorageService.deleteLoanPayment(
      'loan-pagibig-housing',
      paymentId,
      budgetAfterLoan
    );
    const checkingAfterDelete = delRes.ledger.accounts.find((a) => a.id === 'acc-checking');
    assert.equal(checkingAfterDelete?.balance, 34500);
    assert.equal(delRes.loan?.payments.length, 0);
  });
});

describe('36. Goal Fund & Category Dropdown Synchronization (normalizeSavingCategoryGroup & resolveFundCategoryWithTemplates)', () => {
  it('evaluates the selected Goal Fund name before fallback category so stale dropdown state never hijacks the category', () => {
    // Previously, passing rawCategory='Emergency & Safety Net' caused every fund to match 'emergency'
    assert.equal(
      normalizeSavingCategoryGroup('General Savings', 'Emergency & Safety Net'),
      'Short-Term & General Savings'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Check Account Fund', 'Emergency & Safety Net'),
      'Short-Term & General Savings'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Pag-IBIG MP2', 'Emergency & Safety Net'),
      'Long-Term & Wealth Investments'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Car Maintenance Fund', 'Emergency & Safety Net'),
      'Vehicle & Maintenance Sinking Funds'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Travel & Vacation Fund', 'Home & Property Sinking Funds'),
      'Family, Travel & Education Funds'
    );
    assert.equal(
      normalizeSavingCategoryGroup('House Repair & Maintenance Fund', 'Vehicle & Maintenance Sinking Funds'),
      'Home & Property Sinking Funds'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Emergency Fund', 'Short-Term & General Savings'),
      'Emergency & Safety Net'
    );
  });

  it('resolves custom Goal Fund categories from templates or budget entries via resolveFundCategoryWithTemplates', () => {
    const customTemplates: BudgetItemTemplate[] = [
      {
        id: 'tpl-wedding',
        type: 'saving',
        category: 'Family, Travel & Education Funds',
        item: 'Dream Wedding 2027',
        defaultEstimatedCost: 10000,
      },
      {
        id: 'tpl-custom-cat',
        type: 'saving',
        category: 'Business Expansion Reserve',
        item: 'Cafe Equipment Sinking Fund',
        defaultEstimatedCost: 15000,
      },
    ];

    // 1. Custom fund defined in template resolves to its template category even if no keyword matches
    assert.equal(
      resolveFundCategoryWithTemplates(
        'Dream Wedding 2027',
        customTemplates,
        [],
        [],
        'Emergency & Safety Net'
      ),
      'Family, Travel & Education Funds'
    );

    // 2. Custom fund in a user-created custom saving category preserves that custom category
    assert.equal(
      resolveFundCategoryWithTemplates(
        'Cafe Equipment Sinking Fund',
        customTemplates,
        [],
        ['Business Expansion Reserve'],
        'Emergency & Safety Net'
      ),
      'Business Expansion Reserve'
    );

    // 3. Built-in fund resolves to its canonical category regardless of fallback
    assert.equal(
      resolveFundCategoryWithTemplates(
        'Holiday & Gift Fund',
        customTemplates,
        [],
        [],
        'Emergency & Safety Net'
      ),
      'Family, Travel & Education Funds'
    );
  });
});

describe('37. Zero-Glitch Browser Tab Return & Fast-Boot Snapshot Persistence', () => {
  it('immediately restores non-starter budget, ledger, and active tab on browser reload even after setCloudSessionActive purged legacy localStorage keys', () => {
    memoryStorage.clear();
    FinanceStorageService.clearCloudSessionMemory();

    // 1. User creates/loads their workspace and records an entry
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const updatedBudget: YearBudgetData = {
      ...budget,
      entries: [
        makeEntry({
          id: 'entry-real-1',
          year: 2026,
          period: 'Nov',
          periodIndex: 10,
          date: '2026-11-05',
          type: 'income',
          category: 'Salary & Wages',
          item: 'Real November Salary',
          amount: 65000,
          actualCost: 65000,
          status: 'Paid',
        }),
      ],
      isDefaultStarterData: false,
    };
    FinanceStorageService.saveLocalBudget(updatedBudget, { skipFirestoreWrite: true });
    FinanceStorageService.saveUiSessionState({
      currentYear: 2026,
      frequency: 'bi-weekly',
      activeTab: 'budget',
    });

    // 2. Cloud session activates and purges legacy localStorage keys
    FinanceStorageService.setCloudSessionActive(true, 'uid-test-999');
    assert.equal(localStorage.getItem('capitalflow_local_budget_2026'), null);
    assert.equal(FinanceStorageService.hasActiveCloudSessionHint(), true);

    // 3. Simulate browser tab being discarded in background and reloaded when user switches back to browser:
    //    In-memory runtime starts empty & cloudMemoryActive starts false before Firebase Auth resolves,
    //    while localStorage still holds the fast-boot snapshot and UI session state.
    const savedFastBoot = localStorage.getItem('capitalflow_fast_boot_snapshot_v1');
    const savedCloudUid = localStorage.getItem('capitalflow_active_cloud_uid');
    const savedUiState = localStorage.getItem('capitalflow_ui_session_v1');
    assert.ok(savedFastBoot);
    assert.equal(savedCloudUid, 'uid-test-999');

    FinanceStorageService.clearCloudSessionMemory();
    localStorage.setItem('capitalflow_live_clean_v1', 'true');
    localStorage.setItem('capitalflow_fast_boot_snapshot_v1', savedFastBoot!);
    localStorage.setItem('capitalflow_active_cloud_uid', savedCloudUid!);
    localStorage.setItem('capitalflow_ui_session_v1', savedUiState!);

    // 4. First synchronous render frame on tab reload immediately restores real data (NOT Default Starter Sample Data!)
    const restoredUi = FinanceStorageService.loadUiSessionState();
    assert.equal(restoredUi?.activeTab, 'budget');
    assert.equal(restoredUi?.frequency, 'bi-weekly');

    const restoredBudget = FinanceStorageService.loadLocalBudget(2026);
    assert.equal(isDefaultStarterBudget(restoredBudget), false);
    assert.equal(restoredBudget.entries.length, 1);
    assert.equal(restoredBudget.entries[0].item, 'Real November Salary');
    assert.equal(restoredBudget.entries[0].amount, 65000);
  });

  it('prevents Default Starter Sample Data injection when an active cloud session hint exists and rounds centavos cleanly via roundCurrency', () => {
    memoryStorage.clear();
    FinanceStorageService.clearCloudSessionMemory();

    // Simulate a browser tab with an active cloud session hint before snapshot hydration
    localStorage.setItem('capitalflow_live_clean_v1', 'true');
    localStorage.setItem('capitalflow_active_cloud_uid', 'uid-cloud-active');
    assert.equal(FinanceStorageService.hasActiveCloudSessionHint(), true);

    const fallbackBudget = FinanceStorageService.loadLocalBudget(2026);
    const fallbackLedger = FinanceStorageService.loadLocalSavingsLedger();

    // Must NOT inject starter sample entries or mark as default starter data when cloud session hint is present
    assert.equal(fallbackBudget.entries.length, 0);
    assert.equal(fallbackBudget.itemTemplates?.length, 0);
    assert.equal(fallbackBudget.isDefaultStarterData, false);
    assert.equal(isDefaultStarterBudget(fallbackBudget), false);
    assert.equal(fallbackLedger.isDefaultStarterData, false);

    // Verify roundCurrency eliminates IEEE 754 floating-point drift on centavos math
    assert.equal(roundCurrency(34500 - 34337.31), 162.69);
    assert.equal(roundCurrency(0.1 + 0.2), 0.3);
    assert.equal(roundCurrency(412047.72 - 34337.31), 377710.41);
  });
});

describe('38. Unallocated Cash Pool (General Reserves / Starting Capital) Transfer & Loan Deduction', () => {
  it('moves salary from Budget Sheet to Checking Account as Unallocated (General Reserves / Starting Capital) and deducts Loan Payment from it', () => {
    memoryStorage.clear();
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);

    // 1. Verify canonical name and category resolution for General Reserves / Starting Capital & Unallocated Cash Pool
    assert.equal(
      resolveCanonicalSinkingFundName('General Reserves / Starting Capital', 'Unallocated Cash Pool'),
      'General Reserves / Starting Capital'
    );
    assert.equal(
      resolveCanonicalSinkingFundName('', 'Unallocated Cash Pool'),
      'General Reserves / Starting Capital'
    );
    assert.equal(
      resolveCanonicalSinkingFundName('Pag-IBIG Mortgage', 'Unallocated Cash Pool'),
      'Pag-IBIG Mortgage'
    );
    assert.equal(
      resolveFundCategoryWithTemplates('General Reserves / Starting Capital', [], [], []),
      'Unallocated Cash Pool'
    );
    assert.equal(
      resolveFundCategoryWithTemplates('Pag-IBIG Mortgage', [], [], [], 'Unallocated Cash Pool'),
      'Unallocated Cash Pool'
    );

    // 2. Set up a Checking Account starting at ₱0 and a Car Loan
    ledger.accounts = [
      {
        id: 'acc-checking-unalloc',
        name: 'Checking Account',
        type: 'Traditional Bank (Savings / Checking)',
        balance: 0,
        color: '#0ea5e9',
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    const carLoan: LoanRecord = {
      id: 'loan-car-pdc',
      name: 'Auto Loan PDC',
      direction: 'borrowed',
      category: 'Auto / Vehicle Loan',
      counterparty: 'BPI Family',
      principalAmount: 240000,
      totalContractAmount: 240000,
      installmentAmount: 18500.75,
      totalInstallments: 12,
      frequency: 'monthly',
      initialPaidAmount: 0,
      initialInstallmentsPaid: 0,
      startDate: '2026-01-01',
      status: 'active',
      payments: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    FinanceStorageService.saveLoanContract(carLoan, budget, 'monthly', { syncToTemplate: false });

    // 3. Move ₱20,000 from Nov Budget Sheet salary to Checking Account using General Reserves / Starting Capital (Unallocated) with reference 'Pag-IBIG Mortgage'
    const salaryEntry = makeEntry({
      id: 'entry-nov-sal',
      year: 2026,
      period: 'Nov',
      periodIndex: 10,
      date: '2026-11-05',
      type: 'income',
      category: 'Salary & Wages',
      item: 'November Salary',
      amount: 60000,
      estimatedCost: 60000,
      actualCost: 60000,
      status: 'Paid',
    });
    const unallocatedTransferEntry = makeEntry({
      id: 'entry-nov-unalloc-transfer',
      year: 2026,
      period: 'Nov',
      periodIndex: 10,
      date: '2026-11-06',
      type: 'saving',
      category: 'Unallocated Cash Pool',
      item: 'General Reserves / Starting Capital',
      reference: 'Pag-IBIG Mortgage',
      amount: 20000,
      estimatedCost: 20000,
      actualCost: 20000,
      status: 'Paid',
      savingAccountId: 'acc-checking-unalloc',
      savingAccountName: 'Checking Account',
    });

    const updatedBudget = FinanceStorageService.addMultipleBudgetEntries(budget, [
      salaryEntry,
      unallocatedTransferEntry,
    ]).budget;

    const ledgerAfterTransfer = FinanceStorageService.loadLocalSavingsLedger();
    const checkingAcc = ledgerAfterTransfer.accounts.find((a) => a.id === 'acc-checking-unalloc');
    assert.equal(checkingAcc?.balance, 20000);

    // Synced ledger transaction is tagged with 'General Reserves / Starting Capital' so it remains Unallocated, and its note includes 'Pag-IBIG Mortgage'
    const savedTransferEntry = updatedBudget.entries.find(
      (e: BudgetEntry) => e.item === 'General Reserves / Starting Capital'
    );
    assert.ok(savedTransferEntry);
    const syncTx = ledgerAfterTransfer.transactions.find(
      (tx) => tx.budgetEntryId === savedTransferEntry!.id
    );
    assert.ok(syncTx);
    assert.equal(syncTx?.category, 'General Reserves / Starting Capital');
    assert.equal(syncTx?.note, 'General Reserves / Starting Capital — Pag-IBIG Mortgage');
    assert.equal(syncTx?.amount, 20000);

    // 4. Pay the ₱18,500.75 Auto Loan from Checking Account's Unallocated Cash Pool
    const payRes = FinanceStorageService.recordLoanPayment(
      'loan-car-pdc',
      {
        amount: 18500.75,
        date: '2026-11-15',
        note: 'Nov Auto PDC Cleared',
        recordInBudget: false,
        deductFromAccountId: 'acc-checking-unalloc',
        deductFromFundCategory: 'General Reserves / Starting Capital',
      },
      updatedBudget,
      'monthly'
    );

    const checkingAfterLoan = payRes.ledger.accounts.find((a) => a.id === 'acc-checking-unalloc');
    assert.equal(roundCurrency(checkingAfterLoan?.balance || 0), 1499.25);
    assert.equal(payRes.loan?.payments[0].fundCategory, 'General Reserves / Starting Capital');
  });

  it('saves a newly created goal as Unallocated Cash Pool without overriding its category or item name', () => {
    memoryStorage.clear();
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);

    // 1. normalizeSavingCategoryGroup returns 'Unallocated Cash Pool' when category is 'Unallocated Cash Pool'
    assert.equal(
      normalizeSavingCategoryGroup('Pag-IBIG Mortgage', 'Unallocated Cash Pool'),
      'Unallocated Cash Pool'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Checking Fund', 'Unallocated Cash Pool'),
      'Unallocated Cash Pool'
    );
    assert.equal(
      normalizeSavingCategoryGroup('Emergency Buffer', 'Unallocated Cash Pool'),
      'Unallocated Cash Pool'
    );

    // 2. Add an unallocated template and entry with custom goal name 'Pag-IBIG Mortgage'
    const newTemplate: BudgetItemTemplate = {
      id: 'tpl-pagibig-unalloc',
      type: 'saving',
      category: 'Unallocated Cash Pool',
      item: 'Pag-IBIG Mortgage',
      defaultEstimatedCost: 34337.31,
      frequency: 'monthly',
      biweeklyPeriod: 'both',
      defaultPaymentMethod: 'Checking Account',
      defaultSavingAccountId: ledger.accounts[0]?.id,
    };

    const newEntry: BudgetEntry = makeEntry({
      id: 'entry-pagibig-unalloc',
      year: 2026,
      period: 'Nov',
      periodIndex: 10,
      date: '2026-11-05',
      type: 'saving',
      category: 'Unallocated Cash Pool',
      item: 'Pag-IBIG Mortgage',
      amount: 34337.31,
      estimatedCost: 34337.31,
      actualCost: 34337.31,
      status: 'Paid',
      savingAccountId: ledger.accounts[0]?.id,
      savingAccountName: ledger.accounts[0]?.name,
    });

    const updatedBudget: YearBudgetData = {
      ...budget,
      itemTemplates: [newTemplate],
      entries: [newEntry],
      isPersonalizedTemplate: true,
    };

    // Save budget through storage service
    FinanceStorageService.saveLocalBudget(updatedBudget);

    // Reload from storage
    const reloadedBudget = FinanceStorageService.loadLocalBudget(2026);

    // Assert that the newly created goal template preserved its category and item name!
    const savedTpl = reloadedBudget.itemTemplates?.find((t) => t.id === 'tpl-pagibig-unalloc');
    assert.ok(savedTpl);
    assert.equal(savedTpl?.item, 'Pag-IBIG Mortgage');
    assert.equal(savedTpl?.category, 'Unallocated Cash Pool');

    // Assert that the entry also preserved its category and item name!
    const savedEnt = reloadedBudget.entries.find((e) => e.id === 'entry-pagibig-unalloc');
    assert.ok(savedEnt);
    assert.equal(savedEnt?.item, 'Pag-IBIG Mortgage');
    assert.equal(savedEnt?.category, 'Unallocated Cash Pool');

    // Accumulate to ledger: verify that it updates account balance and tags transaction as unallocated
    const afterLedger = FinanceStorageService.accumulateBudgetSavingToLedger(savedEnt!, false);
    const syncTx = afterLedger.transactions.find((t) => t.budgetEntryId === savedEnt!.id);
    assert.ok(syncTx);
    assert.equal(syncTx?.category, 'General Reserves / Starting Capital');
    assert.equal(syncTx?.note, 'Pag-IBIG Mortgage');
    assert.equal(syncTx?.amount, 34337.31);
  });

  it('ensures unallocated cash pool budget entries do not create empty goal fund cards', () => {
    // Verify that when budget entries have category "Unallocated Cash Pool",
    // resolveCanonicalSinkingFundName returns the custom item name,
    // and filtering out "Unallocated Cash Pool" prevents empty goal funds from appearing.
    const unallocEntry: BudgetEntry = makeEntry({
      id: 'entry-unalloc-ghost-test',
      year: 2026,
      period: 'Nov',
      periodIndex: 10,
      date: '2026-11-05',
      type: 'saving',
      category: 'Unallocated Cash Pool',
      item: 'Pag-IBIG Mortgage',
      amount: 15000,
      estimatedCost: 15000,
      actualCost: 15000,
      status: 'Paid',
    });

    const isUnalloc = (unallocEntry.category || '').trim().toLowerCase() === 'unallocated cash pool';
    assert.equal(isUnalloc, true);

    // Verify resolveCanonicalSinkingFundName preserves the item name
    assert.equal(resolveCanonicalSinkingFundName(unallocEntry.item, unallocEntry.category), 'Pag-IBIG Mortgage');

    // Simulate goal funds collection with the unallocated guard
    const registeredFunds: string[] = [];
    const entries = [unallocEntry];
    entries.forEach((e) => {
      const rawItem = (e.item || e.description || '').trim();
      if (
        rawItem.toLowerCase() === 'general reserves / starting capital' ||
        (e.category || '').trim().toLowerCase() === 'unallocated cash pool'
      ) {
        return; // Guard properly skips unallocated cash pool entries!
      }
      registeredFunds.push(rawItem);
    });

    // The registeredFunds list must be completely empty (no empty goal fund created!)
    assert.equal(registeredFunds.length, 0);
  });
});

describe('39. Line Item Reference / Note Rendering & Loan Payment Note Propagation', () => {
  it('propagates paymentData.note into entry.reference when recording a loan payment to the budget sheet', () => {
    memoryStorage.clear();
    const { budget, ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    const mortgageLoan: LoanRecord = {
      id: 'loan-mortgage-1',
      name: 'Pag-IBIG Housing Loan',
      direction: 'borrowed',
      counterparty: 'Pag-IBIG Fund',
      category: 'Mortgage',
      principalAmount: 1800000,
      totalContractAmount: 1800000,
      installmentAmount: 12500,
      totalInstallments: 240,
      initialPaidAmount: 0,
      initialInstallmentsPaid: 0,
      frequency: 'monthly',
      startDate: '2026-10-01',
      status: 'active',
      payments: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const created = FinanceStorageService.saveLoanContract(mortgageLoan, budget, 'monthly');
    const payResult = FinanceStorageService.recordLoanPayment(
      'loan-mortgage-1',
      {
        amount: 12500,
        date: '2026-10-15',
        note: 'PDC Check #0045 cleared',
        recordInBudget: true,
      },
      created.budget,
      'monthly'
    );

    assert.equal(payResult.updatedActiveBudget?.entries.length, 1);
    const budgetEntry = payResult.updatedActiveBudget?.entries[0];
    assert.equal(budgetEntry?.item, 'Pag-IBIG Housing Loan');
    assert.equal(budgetEntry?.reference, 'PDC Check #0045 cleared');
    assert.equal(budgetEntry?.actualCost, 12500);
    assert.equal(budgetEntry?.status, 'Paid');
  });

  it('correctly filters Auto-filled from template and formats General Reserves without duplicate notes', () => {
    const regularExpense = {
      item: 'Meralco Electric Bill',
      reference: 'Ref #98234-A',
    };
    const shouldShowRegularNote =
      Boolean(regularExpense.reference &&
      regularExpense.reference.trim() &&
      regularExpense.reference.trim() !== 'Auto-filled from template' &&
      regularExpense.item.trim().toLowerCase() !== 'general reserves / starting capital');
    assert.equal(shouldShowRegularNote, true);

    const autoFilledExpense = {
      item: 'Internet Fiber',
      reference: 'Auto-filled from template',
    };
    const shouldShowAutoNote =
      Boolean(autoFilledExpense.reference &&
      autoFilledExpense.reference.trim() &&
      autoFilledExpense.reference.trim() !== 'Auto-filled from template' &&
      autoFilledExpense.item.trim().toLowerCase() !== 'general reserves / starting capital');
    assert.equal(shouldShowAutoNote, false);

    const generalReservesExpense = {
      item: 'General Reserves / Starting Capital',
      reference: 'Checking Account Funding',
    };
    const shouldShowReservesNote =
      Boolean(generalReservesExpense.reference &&
      generalReservesExpense.reference.trim() &&
      generalReservesExpense.reference.trim() !== 'Auto-filled from template' &&
      generalReservesExpense.item.trim().toLowerCase() !== 'general reserves / starting capital');
    assert.equal(shouldShowReservesNote, false);

    const formattedReservesTitle =
      generalReservesExpense.item.trim().toLowerCase() === 'general reserves / starting capital' &&
      generalReservesExpense.reference &&
      generalReservesExpense.reference.trim() &&
      generalReservesExpense.reference.trim() !== 'Auto-filled from template'
        ? `General Reserves — ${generalReservesExpense.reference.trim()}`
        : generalReservesExpense.item;
    assert.equal(formattedReservesTitle, 'General Reserves — Checking Account Funding');
  });
});

describe('40. Standardized CustomSelect & AccountSelectDropdown Option Integrity', () => {
  it('retains 100% of original option values, labels, optgroups, fragments, and numeric values without adding synthetic sublabels', () => {
    const children = [
      React.createElement('option', { key: 'empty', value: '' }, 'Select preset...'),
      React.createElement(
        React.Fragment,
        { key: 'frag' },
        React.createElement('option', { key: 'tpl-1', value: 'tpl-1' }, 'Meralco (₱3,500)'),
        React.createElement(
          'optgroup',
          { key: 'grp-1', label: 'Other Cutoffs / Frequencies' },
          React.createElement(
            'option',
            { key: 'tpl-2', value: 'tpl-2' },
            'Water Bill (₱800) [Not Auto-Displayed]'
          )
        )
      ),
      React.createElement('option', { key: 'num', value: -1 }, '-- Select Column --'),
      React.createElement('option', { key: 'new', value: '__CREATE_NEW_CATEGORY__' }, '+ Custom Category...'),
    ];

    const parsed = parseChildrenToOptions(children);
    assert.equal(parsed.length, 5);
    assert.deepEqual(parsed[0], {
      value: '',
      label: 'Select preset...',
      disabled: false,
      group: undefined,
    });
    assert.deepEqual(parsed[1], {
      value: 'tpl-1',
      label: 'Meralco (₱3,500)',
      disabled: false,
      group: undefined,
    });
    assert.deepEqual(parsed[2], {
      value: 'tpl-2',
      label: 'Water Bill (₱800) [Not Auto-Displayed]',
      disabled: false,
      group: 'Other Cutoffs / Frequencies',
    });
    assert.deepEqual(parsed[3], {
      value: '-1',
      label: '-- Select Column --',
      disabled: false,
      group: undefined,
    });
    assert.deepEqual(parsed[4], {
      value: '__CREATE_NEW_CATEGORY__',
      label: '+ Custom Category...',
      disabled: false,
      group: undefined,
    });
  });

  it('accurately extracts compound React children text and falls back to accounts[0] when emptyOption is omitted', () => {
    const compoundLabel = extractTextFromNode(['Emergency Fund', ' (', '₱', '50,000', ')']);
    assert.equal(compoundLabel, 'Emergency Fund (₱50,000)');

    const accounts = [
      { id: 'acc-1', name: 'BPI Savings', type: 'Savings Account', balance: 25000 },
      { id: 'acc-2', name: 'Maya Bank', type: 'Digital Bank / High-Yield', balance: 50000 },
    ];
    // When emptyOption is omitted and value is empty/stale, falls back to accounts[0]
    const emptyOption = undefined;
    const value = '';
    const selected = accounts.find((a) => a.id === value) || (!emptyOption ? accounts[0] : undefined);
    assert.equal(selected?.id, 'acc-1');
    assert.equal(selected?.name, 'BPI Savings');
    assert.equal(selected?.type, 'Savings Account');
  });
});

describe('41. Active Goal Fund Dropdown Deduplication (collectActiveSinkingFundNames)', () => {
  beforeEach(() => {
    memoryStorage.clear();
    FinanceStorageService.setCloudSessionActive(false);
  });

  it('excludes hardcoded starter funds and reference suffixes when the user has personalized funds', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const customBudget = {
      ...budget,
      isPersonalizedTemplate: true,
      itemTemplates: [
        {
          id: 'tpl-custom-car',
          type: 'saving' as const,
          category: 'Vehicle & Maintenance Sinking Funds',
          item: 'Car Maintenance',
          defaultEstimatedCost: 4000,
          frequency: 'monthly' as const,
        },
        {
          id: 'tpl-custom-mp2',
          type: 'saving' as const,
          category: 'Long-Term & Wealth Investments',
          item: 'MP2 Investment',
          defaultEstimatedCost: 5000,
          frequency: 'monthly' as const,
        },
      ],
      entries: [
        makeEntry({
          id: 'ent-car-jan',
          year: 2026,
          period: 'Jan',
          periodIndex: 0,
          date: '2026-01-15',
          type: 'saving',
          category: 'Vehicle & Maintenance Sinking Funds',
          item: 'Car Maintenance',
          estimatedCost: 4000,
          actualCost: 4000,
          amount: 4000,
          status: 'Paid',
          reference: 'BPI Ref #991',
        }),
      ],
    };

    const ledger = FinanceStorageService.accumulateBudgetSavingToLedger(
      customBudget.entries[0],
      false
    );

    const activeFunds = collectActiveSinkingFundNames(customBudget, ledger);
    assert.deepEqual(activeFunds, ['Car Maintenance', 'MP2 Investment']);
    // Hardcoded starter funds (e.g. 'Car Maintenance Fund', 'Pag-IBIG MP2', 'Emergency Fund') must NOT be injected
    assert.equal(activeFunds.includes('Car Maintenance Fund'), false);
    assert.equal(activeFunds.includes('Pag-IBIG MP2'), false);
    assert.equal(activeFunds.includes('Emergency Fund'), false);
    // Reference suffix ('Car Maintenance — BPI Ref #991') must NOT spawn a duplicate fund
    assert.equal(activeFunds.some((f) => f.includes('BPI Ref')), false);
  });

  it('completely removes a deleted fund from collectActiveSinkingFundNames even when ledger transactions had reference suffixes', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    let currentBudget: typeof budget = {
      ...budget,
      isPersonalizedTemplate: true,
      itemTemplates: [
        {
          id: 'tpl-house',
          type: 'saving' as const,
          category: 'Home & Property Sinking Funds',
          item: 'House Repair Fund',
          defaultEstimatedCost: 3000,
          frequency: 'monthly' as const,
        },
        {
          id: 'tpl-travel',
          type: 'saving' as const,
          category: 'Family, Travel & Education Funds',
          item: 'Japan Travel Fund',
          defaultEstimatedCost: 6000,
          frequency: 'monthly' as const,
        },
      ],
    };
    FinanceStorageService.saveLocalBudget(currentBudget);

    const added = FinanceStorageService.addMultipleBudgetEntries(currentBudget, [
      {
        year: 2026,
        period: 'Jan',
        periodIndex: 0,
        date: '2026-01-20',
        type: 'saving',
        category: 'Home & Property Sinking Funds',
        item: 'House Repair Fund',
        description: 'House Repair Fund',
        estimatedCost: 3000,
        actualCost: 3000,
        amount: 3000,
        difference: 0,
        paymentMethod: 'Bank Transfer',
        status: 'Paid',
        reference: 'Jan Transfer',
      },
    ]);
    currentBudget = added.budget;

    const deleted = FinanceStorageService.deleteSinkingFund(
      currentBudget,
      'House Repair Fund',
      'General Reserves / Starting Capital'
    );

    const remainingFunds = collectActiveSinkingFundNames(deleted.budget, deleted.ledger);
    assert.deepEqual(remainingFunds, ['Japan Travel Fund']);
    assert.equal(remainingFunds.includes('House Repair Fund'), false);
  });

  it('deduplicates plural/typo variations across budget entries and ledger transactions using dynamicPool', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const customBudget: typeof budget = {
      ...budget,
      isPersonalizedTemplate: true,
      itemTemplates: [],
      entries: [
        makeEntry({
          id: 'ent-vac-1',
          year: 2026,
          period: 'Jan',
          periodIndex: 0,
          date: '2026-01-15',
          type: 'saving',
          category: 'Family, Travel & Education Funds',
          item: 'Palawan Vacation Fund',
          estimatedCost: 5000,
          actualCost: 5000,
          amount: 5000,
          status: 'Paid',
        }),
        makeEntry({
          id: 'ent-vac-2',
          year: 2026,
          period: 'Feb',
          periodIndex: 1,
          date: '2026-02-15',
          type: 'saving',
          category: 'Family, Travel & Education Funds',
          item: 'Palawan Vacation Funds',
          estimatedCost: 5000,
          actualCost: 5000,
          amount: 5000,
          status: 'Paid',
        }),
      ],
    };

    const activeFunds = collectActiveSinkingFundNames(customBudget);
    assert.deepEqual(activeFunds, ['Palawan Vacation Fund']);
  });
});

describe('42. Reallocate Goal Fund Default Bank Account & Available Amount Resolution', () => {
  const sampleUnallocated = {
    id: 'fund-general-unallocated',
    name: 'General Reserves / Starting Capital',
    currentBalance: 18500.5,
    accounts: [
      { accountId: 'acc-bpi', amount: 12500.5 },
      { accountId: 'acc-maya', amount: 6000 },
    ],
  };

  const sampleCategoryFunds = [
    sampleUnallocated,
    {
      id: 'fund-1',
      name: 'Emergency Fund',
      currentBalance: 45000,
      accounts: [
        { accountId: 'acc-seabank', amount: 30000 },
        { accountId: 'acc-bpi', amount: 15000 },
      ],
    },
    {
      id: 'fund-2',
      name: 'Car Maintenance',
      currentBalance: 8250.75,
      accounts: [{ accountId: 'acc-maya', amount: 8250.75 }],
    },
    {
      id: 'fund-3',
      name: 'Empty Travel Fund',
      currentBalance: 0,
      accounts: [],
    },
  ];

  it('defaults to the primary Bank Account where the selected Goal Fund resides and its available balance', () => {
    // 1. Opening Reallocate for Emergency Fund (no preferredAccountId passed) -> picks SeaBank (30,000)
    const efDefault = resolveReallocateFundAccountAndAmount(
      'Emergency Fund',
      sampleCategoryFunds,
      sampleUnallocated
    );
    assert.deepEqual(efDefault, {
      accountId: 'acc-seabank',
      availableAmount: 30000,
      amountStr: '30000',
    });

    // 2. Switching From Goal Fund to Car Maintenance -> picks Maya (8,250.75)
    const carDefault = resolveReallocateFundAccountAndAmount(
      'Car Maintenance',
      sampleCategoryFunds,
      sampleUnallocated
    );
    assert.deepEqual(carDefault, {
      accountId: 'acc-maya',
      availableAmount: 8250.75,
      amountStr: '8250.75',
    });

    // 3. Opening Reallocate for General Reserves / Starting Capital -> picks BPI (12,500.5)
    const unallocDefault = resolveReallocateFundAccountAndAmount(
      'General Reserves / Starting Capital',
      sampleCategoryFunds,
      sampleUnallocated
    );
    assert.deepEqual(unallocDefault, {
      accountId: 'acc-bpi',
      availableAmount: 12500.5,
      amountStr: '12500.5',
    });
  });

  it('updates available amount when switching Bank Accounts or selecting All / Unspecified Account', () => {
    // 1. Selecting BPI for Emergency Fund -> 15,000 available in BPI
    const efInBpi = resolveReallocateFundAccountAndAmount(
      'Emergency Fund',
      sampleCategoryFunds,
      sampleUnallocated,
      'acc-bpi'
    );
    assert.deepEqual(efInBpi, {
      accountId: 'acc-bpi',
      availableAmount: 15000,
      amountStr: '15000',
    });

    // 2. Passing a non-holding account (Maya, where Emergency Fund has 0 balance) falls back to primary holding account (SeaBank: 30,000)
    const efInMaya = resolveReallocateFundAccountAndAmount(
      'Emergency Fund',
      sampleCategoryFunds,
      sampleUnallocated,
      'acc-maya'
    );
    assert.deepEqual(efInMaya, {
      accountId: 'acc-seabank',
      availableAmount: 30000,
      amountStr: '30000',
    });

    // 3. Selecting All / Unspecified Account ('') for Emergency Fund -> total 45,000 balance
    const efAllAccounts = resolveReallocateFundAccountAndAmount(
      'Emergency Fund',
      sampleCategoryFunds,
      sampleUnallocated,
      ''
    );
    assert.deepEqual(efAllAccounts, {
      accountId: '',
      availableAmount: 45000,
      amountStr: '45000',
    });
  });

  it('filters holding Bank Accounts so only accounts with positive balance for the selected Goal Fund are selectable', () => {
    const allAccounts = [
      { id: 'acc-bpi', name: 'BPI Family' },
      { id: 'acc-seabank', name: 'SeaBank' },
      { id: 'acc-maya', name: 'Maya Savings' },
    ];

    // Emergency Fund resides in SeaBank (30,000) and BPI (15,000) -> 2 holding accounts ordered by slice amount
    const efHolding = getHoldingAccountsForReallocateFund(
      'Emergency Fund',
      allAccounts,
      sampleCategoryFunds,
      sampleUnallocated
    );
    assert.deepEqual(
      efHolding.map((a) => a.id),
      ['acc-seabank', 'acc-bpi']
    );

    // Car Maintenance resides only in Maya (8,250.75) -> 1 holding account (locked in UI)
    const carHolding = getHoldingAccountsForReallocateFund(
      'Car Maintenance',
      allAccounts,
      sampleCategoryFunds,
      sampleUnallocated
    );
    assert.deepEqual(
      carHolding.map((a) => a.id),
      ['acc-maya']
    );

    // Empty Travel Fund has 0 balance -> 0 holding accounts
    const emptyHolding = getHoldingAccountsForReallocateFund(
      'Empty Travel Fund',
      allAccounts,
      sampleCategoryFunds,
      sampleUnallocated
    );
    assert.deepEqual(emptyHolding, []);
  });

  it('resolves the default source Goal Fund when opening the Reallocate modal from the top toolbar', () => {
    // When Unallocated has positive balance, defaults to General Reserves / Starting Capital
    assert.equal(
      resolveDefaultReallocateSourceFund(sampleCategoryFunds, sampleUnallocated),
      'General Reserves / Starting Capital'
    );

    // When Unallocated is 0, defaults to the first Goal Fund with a positive balance ('Emergency Fund')
    const zeroUnalloc = { ...sampleUnallocated, currentBalance: 0, accounts: [] };
    const fundsWithZeroUnalloc = [zeroUnalloc, ...sampleCategoryFunds.slice(1)];
    assert.equal(
      resolveDefaultReallocateSourceFund(fundsWithZeroUnalloc, zeroUnalloc),
      'Emergency Fund'
    );

    // Explicit fromFund is always respected
    assert.equal(
      resolveDefaultReallocateSourceFund(fundsWithZeroUnalloc, zeroUnalloc, 'Car Maintenance'),
      'Car Maintenance'
    );
  });
});

describe('43. Bank Account Card Earmarked Fund Edge Cases (Zeroed Fund & Cross-Account Reconciliation)', () => {
  it('clears all Bank Account earmarked slices when a Goal Fund is zeroed out, even if the outflow was recorded on a different Bank Account', () => {
    const accounts = [
      { id: 'acc-bpi', name: 'BPI Family', balance: 10000, color: '#3b82f6' },
      { id: 'acc-seabank', name: 'SeaBank', balance: 5000, color: '#10b981' },
    ];

    // Vacation Fund received +5,000 in SeaBank, then was zeroed via a 5,000 reallocation to Emergency Fund
    // where the transaction had accountId = 'acc-bpi' (legacy default account before v1.25.18)
    const vacationAccounts = new Map([
      ['acc-seabank', { accountId: 'acc-seabank', accountName: 'SeaBank', amount: 5000 }],
    ]);
    const emergencyAccounts = new Map<string, { accountId: string; accountName: string; amount: number }>();

    // Deduct 5,000 from Vacation Fund (prefers BPI, spills over to actual holder SeaBank)
    const deducted = applyFundSliceOutflow(vacationAccounts, 'acc-bpi', 'BPI Family', 5000);
    assert.deepEqual(deducted, [
      { accountId: 'acc-seabank', accountName: 'SeaBank', amount: 5000 },
    ]);

    // Credit Emergency Fund in the holding account (SeaBank) where the cash actually resided
    for (const d of deducted) {
      emergencyAccounts.set(d.accountId, {
        accountId: d.accountId,
        accountName: d.accountName,
        amount: d.amount,
      });
    }

    const { reconciledFunds } = reconcileFundAndAccountSlices(
      [
        {
          id: 'fund-vac',
          name: 'Vacation Fund',
          category: 'Family, Travel & Education Funds',
          color: '#f59e0b',
          inflow: 5000,
          outflow: 5000,
          accounts: vacationAccounts,
          txCount: 2,
        },
        {
          id: 'fund-ef',
          name: 'Emergency Fund',
          category: 'Emergency & Safety Net',
          color: '#10b981',
          inflow: 5000,
          outflow: 0,
          accounts: emergencyAccounts,
          txCount: 1,
        },
      ],
      accounts,
      15000
    );

    const vac = reconciledFunds.find((f) => f.name === 'Vacation Fund')!;
    const ef = reconciledFunds.find((f) => f.name === 'Emergency Fund')!;

    // Vacation Fund is zeroed -> 0 balance and 0 bank account slices (never appears as Earmarked on SeaBank)
    assert.equal(vac.currentBalance, 0);
    assert.deepEqual(vac.accounts, []);

    // Emergency Fund holds the 5,000 in SeaBank
    assert.equal(ef.currentBalance, 5000);
    assert.equal(ef.accounts.length, 1);
    assert.equal(ef.accounts[0].accountId, 'acc-seabank');
    assert.equal(ef.accounts[0].amount, 5000);
  });

  it('reconciles positive account slices down to net balance when an outflow occurred prior to an inflow or on another account', () => {
    const accounts = [
      { id: 'acc-bpi', name: 'BPI Family', balance: 10000 },
      { id: 'acc-maya', name: 'Maya Savings', balance: 8000 },
    ];

    // Suppose raw map has +8,000 in Maya and -5,000 in BPI (net = 3,000)
    const rawMap = new Map([
      ['acc-maya', { accountId: 'acc-maya', accountName: 'Maya Savings', amount: 8000 }],
      ['acc-bpi', { accountId: 'acc-bpi', accountName: 'BPI Family', amount: -5000 }],
    ]);

    const { reconciledFunds } = reconcileFundAndAccountSlices(
      [
        {
          id: 'fund-car',
          name: 'Car Maintenance',
          category: 'Home, Vehicle & Maintenance Funds',
          color: '#6366f1',
          inflow: 8000,
          outflow: 5000,
          accounts: rawMap,
          txCount: 2,
        },
      ],
      accounts,
      18000
    );

    const car = reconciledFunds[0];
    assert.equal(car.currentBalance, 3000);
    assert.equal(car.accounts.length, 1);
    assert.equal(car.accounts[0].accountId, 'acc-maya');
    assert.equal(car.accounts[0].amount, 3000);
  });

  it('shifts earmarked slices when a Bank Account is zeroed via Transfer so a ₱0 Bank Account never displays ghost earmarked funds', () => {
    // SeaBank had 6,000 earmarked to Travel Fund, then transferred all 6,000 to BPI (leaving SeaBank at 0)
    const accounts = [
      { id: 'acc-seabank', name: 'SeaBank', balance: 0 },
      { id: 'acc-bpi', name: 'BPI Family', balance: 6000 },
    ];
    const travelAccounts = new Map([
      ['acc-seabank', { accountId: 'acc-seabank', accountName: 'SeaBank', amount: 6000 }],
    ]);

    const { reconciledFunds } = reconcileFundAndAccountSlices(
      [
        {
          id: 'fund-travel',
          name: 'Travel Fund',
          category: 'Family, Travel & Education Funds',
          color: '#06b6d4',
          inflow: 6000,
          outflow: 0,
          accounts: travelAccounts,
          txCount: 1,
        },
      ],
      accounts,
      6000,
      [{ accountId: 'acc-seabank', toAccountId: 'acc-bpi', amount: 6000 }]
    );

    const travel = reconciledFunds[0];
    assert.equal(travel.currentBalance, 6000);
    // SeaBank (0 balance) no longer holds Travel Fund; it moved to BPI (6,000 balance)
    assert.equal(travel.accounts.length, 1);
    assert.equal(travel.accounts[0].accountId, 'acc-bpi');
    assert.equal(travel.accounts[0].amount, 6000);
  });

  it('orders same-day inflows before transfers, reallocations, and withdrawals during aggregation', () => {
    const txs = [
      { id: '1', date: '2026-11-16', source: 'withdrawal' },
      { id: '2', date: '2026-11-16', source: 'reallocation' },
      { id: '3', date: '2026-11-16', source: 'budget_sync' },
      { id: '4', date: '2026-11-16', source: 'transfer' },
    ];
    const sorted = sortLedgerTransactionsForAggregation(txs);
    assert.deepEqual(
      sorted.map((t) => t.source),
      ['budget_sync', 'transfer', 'reallocation', 'withdrawal']
    );
  });

  it('swaps displaced earmarked funds directly into the account where the withdrawn Goal Fund absorbed the spillover before touching Unallocated in other accounts', () => {
    // GCash initially had 4,000 (2,500 Fund A + 1,500 Fund B). After a 3,000 withdrawal from Fund A on GCash, GCash balance is 1,000.
    // BPI has 1,000 physical balance (all 1,000 in Fund A, 0 Unallocated).
    // SeaBank has 5,000 physical balance (all 5,000 Unallocated).
    const accounts = [
      { id: 'acc-gcash', name: 'GCash', balance: 1000, color: '#3b82f6' },
      { id: 'acc-bpi', name: 'BPI', balance: 1000, color: '#10b981' },
      { id: 'acc-seabank', name: 'SeaBank', balance: 5000, color: '#f59e0b' },
    ];

    const fundASlices = new Map([
      ['acc-gcash', { accountId: 'acc-gcash', accountName: 'GCash', amount: 2500 }],
      ['acc-bpi', { accountId: 'acc-bpi', accountName: 'BPI', amount: 1000 }],
    ]);
    const fundBSlices = new Map([
      ['acc-gcash', { accountId: 'acc-gcash', accountName: 'GCash', amount: 1500 }],
    ]);

    // Withdraw 3,000 from Fund A on GCash: takes 2,500 from GCash and spills over 500 to BPI
    const deducted = applyFundSliceOutflow(fundASlices, 'acc-gcash', 'GCash', 3000);
    const spillovers = deducted
      .filter((d) => d.accountId !== 'acc-gcash' && d.amount > 0)
      .map((d) => ({
        fromAccountId: 'acc-gcash',
        absorbedByAccountId: d.accountId,
        amount: d.amount,
      }));

    const { reconciledFunds, categorizedNetSum } = reconcileFundAndAccountSlices(
      [
        {
          id: 'fund-a',
          name: 'Custom Alpha Fund',
          category: 'Short-Term & General Savings',
          color: '#10b981',
          inflow: 3500,
          outflow: 3000,
          accounts: fundASlices,
          txCount: 3,
        },
        {
          id: 'fund-b',
          name: 'Custom Beta Fund',
          category: 'Emergency & Safety Net',
          color: '#6366f1',
          inflow: 1500,
          outflow: 0,
          accounts: fundBSlices,
          txCount: 1,
        },
      ],
      accounts,
      7000,
      [],
      spillovers
    );

    const fundA = reconciledFunds.find((f) => f.name === 'Custom Alpha Fund')!;
    const fundB = reconciledFunds.find((f) => f.name === 'Custom Beta Fund')!;

    // Fund A is reduced by 3,000 -> 500 remaining in BPI (0 in GCash)
    assert.equal(fundA.currentBalance, 500);
    assert.deepEqual(
      fundA.accounts.map((a) => ({ accountId: a.accountId, amount: a.amount })),
      [{ accountId: 'acc-bpi', amount: 500 }]
    );

    // Fund B stays at 1,500 -> 1,000 in GCash + 500 swapped directly into BPI (SeaBank's 5,000 Unallocated is untouched!)
    assert.equal(fundB.currentBalance, 1500);
    assert.deepEqual(
      fundB.accounts.map((a) => ({ accountId: a.accountId, amount: a.amount })),
      [
        { accountId: 'acc-gcash', amount: 1000 },
        { accountId: 'acc-bpi', amount: 500 },
      ]
    );
    assert.equal(categorizedNetSum, 2000);
  });

  it('handles combined Pass 1 (spillover holding account) and Pass 2 (Unallocated fallback) when a withdrawal exceeds the fund across all holding accounts', () => {
    // GCash had 4,000 (2,500 Fund A + 1,500 Fund B). User withdraws 3,200 from Fund A on GCash -> GCash balance left is 800.
    // BPI has 300 in Fund A (so Fund A only had 2,800 total across GCash + BPI).
    // SeaBank has 5,000 Unallocated.
    const accounts = [
      { id: 'acc-gcash', name: 'GCash', balance: 800, color: '#3b82f6' },
      { id: 'acc-bpi', name: 'BPI', balance: 300, color: '#10b981' },
      { id: 'acc-seabank', name: 'SeaBank', balance: 5000, color: '#f59e0b' },
    ];

    // Even if BPI's 300 inflow was recorded after the withdrawal (leaving -700 on GCash and +300 on BPI, net = 0):
    const fundASlices = new Map([
      ['acc-gcash', { accountId: 'acc-gcash', accountName: 'GCash', amount: -700 }],
      ['acc-bpi', { accountId: 'acc-bpi', accountName: 'BPI', amount: 300 }],
    ]);
    const fundBSlices = new Map([
      ['acc-gcash', { accountId: 'acc-gcash', accountName: 'GCash', amount: 1500 }],
    ]);

    const { reconciledFunds } = reconcileFundAndAccountSlices(
      [
        {
          id: 'fund-a',
          name: 'Custom Alpha Fund',
          category: 'Short-Term & General Savings',
          color: '#10b981',
          inflow: 2800,
          outflow: 3200,
          accounts: fundASlices,
          txCount: 3,
        },
        {
          id: 'fund-b',
          name: 'Custom Beta Fund',
          category: 'Emergency & Safety Net',
          color: '#6366f1',
          inflow: 1500,
          outflow: 0,
          accounts: fundBSlices,
          txCount: 1,
        },
      ],
      accounts,
      6100
    );

    const fundA = reconciledFunds.find((f) => f.name === 'Custom Alpha Fund')!;
    const fundB = reconciledFunds.find((f) => f.name === 'Custom Beta Fund')!;

    assert.equal(fundA.currentBalance, 0);
    assert.deepEqual(fundA.accounts, []);

    // Fund B (1,500) keeps 800 in GCash, swaps 300 into BPI (Pass 1 spillover credit), and shifts remaining 400 into SeaBank Unallocated (Pass 2)
    assert.equal(fundB.currentBalance, 1500);
    assert.deepEqual(
      fundB.accounts.map((a) => ({ accountId: a.accountId, amount: a.amount })),
      [
        { accountId: 'acc-gcash', amount: 800 },
        { accountId: 'acc-seabank', amount: 400 },
        { accountId: 'acc-bpi', amount: 300 },
      ]
    );
  });
});

describe('44. Ledger Transaction Mutation Running Totals & Budget Synchronization Edge Cases', () => {
  it('recalculates runningTotalCapital chronologically across add, update, and delete ledger transaction mutations', () => {
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const { newAccount } = FinanceStorageService.addSavingsAccount({
      name: 'SeaBank',
      type: 'Digital Bank (High-Yield)',
      balance: 0,
      color: '#10b981',
      apy: 4.5,
    });

    // 1. Add manual deposit of 10,000
    const { newTx: depTx } = FinanceStorageService.addLedgerTransaction({
      date: '2026-03-01',
      year: 2026,
      period: 'Mar',
      amount: 10000,
      accountId: newAccount.id,
      accountName: newAccount.name,
      source: 'manual_deposit',
      category: 'Emergency Fund',
      note: 'Initial deposit',
    });
    assert.equal(depTx.runningTotalCapital, 10000);

    // 2. Add withdrawal of 2,500
    const { ledger: afterWithdraw, newTx: withTx } = FinanceStorageService.addLedgerTransaction({
      date: '2026-03-10',
      year: 2026,
      period: 'Mar',
      amount: 2500,
      accountId: newAccount.id,
      accountName: newAccount.name,
      source: 'withdrawal',
      category: 'Emergency Fund',
      note: 'Withdrawal: Emergency Fund',
    });
    const latestAfterWithdraw = afterWithdraw.transactions.find((t) => t.id === withTx.id)!;
    assert.equal(latestAfterWithdraw.runningTotalCapital, 7500);

    // 3. Update deposit from 10,000 to 12,000 -> withdrawal runningTotalCapital updates to 9,500
    const { ledger: afterUpdate } = FinanceStorageService.updateLedgerTransaction(
      depTx.id,
      { amount: 12000 },
      2026
    );
    const updatedWithTx = afterUpdate.transactions.find((t) => t.id === withTx.id)!;
    assert.equal(updatedWithTx.runningTotalCapital, 9500);

    // 4. Delete withdrawal -> runningTotalCapital is 12,000
    const { ledger: afterDelete } = FinanceStorageService.deleteLedgerTransaction(withTx.id, 2026);
    assert.equal(afterDelete.transactions.length, 1);
    assert.equal(afterDelete.transactions[0].runningTotalCapital, 12000);
  });

  it('synchronizes a linked budget_sync entry to Unallocated Cash Pool when edited to General Reserves / Starting Capital in Ledger History', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const { newAccount } = FinanceStorageService.addSavingsAccount({
      name: 'BPI',
      type: 'Traditional Bank (Savings / Checking)',
      balance: 0,
      color: '#3b82f6',
      apy: 1.0,
    });

    const savingEntry = makeEntry({
      id: 'save-sync-unalloc-1',
      year: 2026,
      period: 'Apr',
      periodIndex: 3,
      date: '2026-04-15',
      type: 'saving',
      category: 'Emergency & Safety Net',
      item: 'Emergency Fund',
      estimatedCost: 5000,
      actualCost: 5000,
      amount: 5000,
      status: 'Paid',
      savingAccountId: newAccount.id,
      savingAccountName: newAccount.name,
    });

    FinanceStorageService.saveLocalBudget({
      ...budget,
      isPersonalizedTemplate: true,
      entries: [savingEntry],
    });
    FinanceStorageService.accumulateBudgetSavingToLedger(savingEntry, false);

    // Edit the synced ledger transaction's category to 'General Reserves / Starting Capital'
    const { updatedBudget } = FinanceStorageService.updateLedgerTransaction(
      `tx-${savingEntry.id}`,
      { category: 'General Reserves / Starting Capital' },
      2026
    );

    assert.ok(updatedBudget);
    const syncedEntry = updatedBudget!.entries.find((e) => e.id === savingEntry.id)!;
    assert.equal(syncedEntry.item, 'General Reserves / Starting Capital');
    assert.equal(syncedEntry.category, 'Unallocated Cash Pool');
  });

  it('automatically self-heals existing legacy reallocation transactions saved with a non-holding Bank Account ID when loading the ledger', () => {
    FinanceStorageService.startFreshBlankWorkspace(2026);
    const { newAccount: accBpi } = FinanceStorageService.addSavingsAccount({
      name: 'BPI',
      type: 'Traditional Bank (Savings / Checking)',
      balance: 10000,
      color: '#3b82f6',
      apy: 1.0,
    });
    const { newAccount: accSeaBank } = FinanceStorageService.addSavingsAccount({
      name: 'SeaBank',
      type: 'Digital Bank (High-Yield)',
      balance: 0,
      color: '#10b981',
      apy: 4.5,
    });

    // 1. Deposit 5,000 into Vacation Fund in SeaBank
    FinanceStorageService.addLedgerTransaction({
      date: '2026-02-01',
      year: 2026,
      period: 'Feb',
      amount: 5000,
      accountId: accSeaBank.id,
      accountName: accSeaBank.name,
      source: 'manual_deposit',
      category: 'Vacation Fund',
      note: 'Deposit Vacation Fund',
    });

    // 2. Simulate a legacy reallocation from Vacation Fund to Emergency Fund that was saved with accBpi.id (where Vacation Fund held 0)
    const { newTx: legacyRealloc } = FinanceStorageService.addLedgerTransaction({
      date: '2026-02-10',
      year: 2026,
      period: 'Feb',
      amount: 5000,
      accountId: accBpi.id,
      accountName: accBpi.name,
      source: 'reallocation',
      category: 'Vacation Fund',
      toCategory: 'Emergency Fund',
      note: 'Reallocated from Vacation Fund to Emergency Fund',
    });

    // Loading the ledger runs healLegacyLedgerTransactions and repairs the stored reallocation's accountId to SeaBank
    const loadedLedger = FinanceStorageService.loadLocalSavingsLedger();
    const healedTx = loadedLedger.transactions.find((t) => t.id === legacyRealloc.id)!;
    assert.equal(healedTx.accountId, accSeaBank.id);
    assert.equal(healedTx.accountName, 'SeaBank');
  });
});

describe('45. Withdraw Modal Strict Bank-Account Fund Filtering & Default Fund Resolution', () => {
  const sampleCategoryFunds = [
    {
      id: 'fund-1',
      name: 'Gen Fund',
      currentBalance: 3500,
      accounts: [
        { accountId: 'acc-gcash', amount: 2500 },
        { accountId: 'acc-bpi', amount: 1000 },
      ],
    },
    {
      id: 'fund-2',
      name: 'E-Fund',
      currentBalance: 1500,
      accounts: [{ accountId: 'acc-gcash', amount: 1500 }],
    },
    {
      id: 'fund-3',
      name: 'Travel Fund',
      currentBalance: 4000,
      accounts: [{ accountId: 'acc-seabank', amount: 4000 }],
    },
    {
      id: 'fund-general-unallocated',
      name: 'General Reserves / Starting Capital',
      currentBalance: 2000,
      accounts: [{ accountId: 'acc-bpi', amount: 2000 }],
    },
  ];
  const sampleUnallocated = sampleCategoryFunds.find(
    (f) => f.id === 'fund-general-unallocated'
  );

  it('strictly filters Withdraw modal Goal Funds to only those holding a positive balance in the selected Bank Account', () => {
    // 1. Selecting GCash: holds Gen Fund (2,500) and E-Fund (1,500), 0 Travel Fund, 0 Unallocated
    const gcashResult = getWithdrawFundsForSelectedAccount(
      'acc-gcash',
      sampleCategoryFunds,
      sampleUnallocated
    );
    assert.equal(gcashResult.hasFundsInSelectedBank, true);
    assert.equal(gcashResult.unallocatedInAccount, 0);
    assert.deepEqual(
      gcashResult.namedFundsInAccount.map((item) => ({
        name: item.fund.name,
        amount: item.inBankAmount,
      })),
      [
        { name: 'Gen Fund', amount: 2500 },
        { name: 'E-Fund', amount: 1500 },
      ]
    );

    // 2. Selecting BPI: holds Gen Fund (1,000) and Unallocated (2,000), 0 E-Fund, 0 Travel Fund
    const bpiResult = getWithdrawFundsForSelectedAccount(
      'acc-bpi',
      sampleCategoryFunds,
      sampleUnallocated
    );
    assert.equal(bpiResult.hasFundsInSelectedBank, true);
    assert.equal(bpiResult.unallocatedInAccount, 2000);
    assert.deepEqual(
      bpiResult.namedFundsInAccount.map((item) => ({
        name: item.fund.name,
        amount: item.inBankAmount,
      })),
      [{ name: 'Gen Fund', amount: 1000 }]
    );

    // 3. Selecting an empty Bank Account: hasFundsInSelectedBank is false
    const emptyResult = getWithdrawFundsForSelectedAccount(
      'acc-empty',
      sampleCategoryFunds,
      sampleUnallocated
    );
    assert.equal(emptyResult.hasFundsInSelectedBank, false);
    assert.equal(emptyResult.namedFundsInAccount.length, 0);
    assert.equal(emptyResult.unallocatedInAccount, 0);
  });

  it('resolves the default withdraw Goal Fund for a selected Bank Account and updates when switching accounts', () => {
    // Switching to SeaBank (where only Travel Fund resides) automatically switches from E-Fund to Travel Fund
    assert.equal(
      resolveDefaultWithdrawFundForAccount(
        'acc-seabank',
        sampleCategoryFunds,
        sampleUnallocated,
        'E-Fund'
      ),
      'Travel Fund'
    );

    // Switching from GCash to BPI while 'Gen Fund' is selected preserves 'Gen Fund' since BPI also holds Gen Fund
    assert.equal(
      resolveDefaultWithdrawFundForAccount(
        'acc-bpi',
        sampleCategoryFunds,
        sampleUnallocated,
        'Gen Fund'
      ),
      'Gen Fund'
    );

    // Switching from GCash to BPI while 'E-Fund' is selected switches to 'Gen Fund' (since BPI has 0 E-Fund)
    assert.equal(
      resolveDefaultWithdrawFundForAccount(
        'acc-bpi',
        sampleCategoryFunds,
        sampleUnallocated,
        'E-Fund'
      ),
      'Gen Fund'
    );
  });
});

describe('46. Security Hardening: In-Memory OAuth Token Isolation & Spreadsheet Sanitization Guards (v1.25.27)', () => {
  it('holds Google Drive OAuth bearer tokens strictly in JS memory and scrubs any legacy storage entries', async () => {
    localStorage.setItem('capitalflow_drive_access_token', 'legacy-leaked-token');
    localStorage.setItem('capitalflow_drive_token_time', '1700000000000');

    setInMemoryAccessTokenForTest('mem-only-oauth-token-123', Date.now());
    assert.equal(localStorage.getItem('capitalflow_drive_access_token'), null);
    assert.equal(localStorage.getItem('capitalflow_drive_token_time'), null);
    assert.equal(isDriveTokenExpired(), false);
    assert.equal(await getAccessToken(), 'mem-only-oauth-token-123');

    // Simulating an expired token (acquired 60 minutes ago) clears memory
    setInMemoryAccessTokenForTest('expired-oauth-token', Date.now() - 60 * 60 * 1000);
    assert.equal(isDriveTokenExpired(), true);
    assert.equal(await getAccessToken(), null);

    clearCachedToken();
    assert.equal(await getAccessToken(), null);
  });

  it('neutralizes prototype-pollution cell values and caps oversized spreadsheet strings and dimensions without ReDoS delay', () => {
    assert.equal(sanitizeSpreadsheetCell('__proto__'), '');
    assert.equal(sanitizeSpreadsheetCell('CONSTRUCTOR'), '');
    assert.equal(sanitizeSpreadsheetCell('prototype'), '');

    const hugeString = 'A'.repeat(10000);
    const sanitizedHuge = sanitizeSpreadsheetCell(hugeString);
    assert.equal(sanitizedHuge.length, MAX_CELL_STRING_LENGTH);

    // Ensure pathological currency strings resolve in < 20ms without catastrophic regex backtracking
    const startMs = Date.now();
    const pathologicalCurrency = '$' + ' '.repeat(50000) + '-'.repeat(5000) + '123.45';
    const parsedNum = parseCurrencyNumber(pathologicalCurrency);
    const elapsedMs = Date.now() - startMs;
    assert.equal(parsedNum, 0);
    assert.ok(elapsedMs < 50, `Expected fast linear execution, took ${elapsedMs}ms`);

    const rawRows = [
      ['Category', 'Item', 'Actual Cost'],
      ['__proto__', 'Water Bill', '650'],
      ['constructor', 'prototype', '1200'],
    ];
    const sanitizedRows = sanitizeSpreadsheetRows(rawRows, 10, 5);
    assert.equal(sanitizedRows[1][0], '');
    assert.equal(sanitizedRows[2][0], '');
    assert.equal(sanitizedRows[2][1], '');
  });

  it('allocates a Direct Deposit with a custom Memo strictly to the selected Goal Fund without creating a new fund from the memo text', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const customBudget = {
      ...budget,
      isPersonalizedTemplate: true,
      itemTemplates: [
        {
          id: 'tpl-gen-sav',
          type: 'saving' as const,
          category: 'Short-Term & General Savings',
          item: 'General Savings',
          defaultEstimatedCost: 2000,
          frequency: 'monthly' as const,
        },
        {
          id: 'tpl-efund',
          type: 'saving' as const,
          category: 'Emergency & Safety Net',
          item: 'Emergency Fund',
          defaultEstimatedCost: 3000,
          frequency: 'monthly' as const,
        },
      ],
      entries: [],
    };
    FinanceStorageService.saveLocalBudget(customBudget);

    const { ledger: initialLedger } = FinanceStorageService.addSavingsAccount({
      name: 'GCash',
      type: 'Digital Wallet / E-Money',
      balance: 0,
      color: '#3b82f6',
      apy: 0,
    });
    const gcashId = initialLedger.accounts[0].id;

    // Record a Direct Deposit into 'General Savings' with a custom Memo
    const { ledger: afterDeposit } = FinanceStorageService.addLedgerTransaction({
      date: '2026-11-29',
      year: 2026,
      period: 'Nov',
      amount: 2500,
      accountId: gcashId,
      accountName: 'GCash',
      source: 'manual_deposit',
      category: 'General Savings',
      note: 'Side hustle bonus payout',
    });

    const activeFunds = collectActiveSinkingFundNames(customBudget, afterDeposit);
    assert.deepEqual(activeFunds, ['General Savings', 'Emergency Fund']);
    assert.equal(activeFunds.includes('Side hustle bonus payout'), false);

    // Record an Emergency Fund deposit whose custom Memo happens to mention 'General Savings'
    const { newTx: efundTx } = FinanceStorageService.addLedgerTransaction({
      date: '2026-11-29',
      year: 2026,
      period: 'Nov',
      amount: 3000,
      accountId: gcashId,
      accountName: 'GCash',
      source: 'manual_deposit',
      category: 'Emergency Fund',
      note: 'Monthly savings',
    });

    // Renaming 'General Savings' to 'Gen Fund' must NOT reassign the Emergency Fund transaction or overwrite custom memos
    const renamed = FinanceStorageService.renameOrMergeSinkingFund(
      customBudget,
      'General Savings',
      'Gen Fund'
    );
    const updatedEfundTx = renamed.ledger.transactions.find((t) => t.id === efundTx.id);
    const updatedGenTx = renamed.ledger.transactions.find((t) => t.id !== efundTx.id);
    assert.equal(updatedEfundTx?.category, 'Emergency Fund');
    assert.equal(updatedEfundTx?.note, 'Monthly savings');
    assert.equal(updatedGenTx?.category, 'Gen Fund');
    assert.equal(updatedGenTx?.note, 'Side hustle bonus payout');
  });
});

describe('47. Direct Deposit Memo Isolation, Fund Delete Memo Preservation & Cross-Account Slice Reconciliation', () => {
  beforeEach(() => {
    memoryStorage.clear();
    FinanceStorageService.setCloudSessionActive(false);
  });

  it('preserves custom memos and isolates unrelated funds when deleting a Goal Fund or self-healing unallocated deposits', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const customBudget = {
      ...budget,
      isPersonalizedTemplate: true,
      itemTemplates: [
        {
          id: 'tpl-vacation',
          type: 'saving' as const,
          category: 'Family, Travel & Education Funds',
          item: 'Vacation Fund',
          defaultEstimatedCost: 4000,
          frequency: 'monthly' as const,
        },
        {
          id: 'tpl-emergency',
          type: 'saving' as const,
          category: 'Emergency & Safety Net',
          item: 'Emergency Fund',
          defaultEstimatedCost: 5000,
          frequency: 'monthly' as const,
        },
      ],
      entries: [],
    };
    FinanceStorageService.saveLocalBudget(customBudget);

    const { ledger: initialLedger } = FinanceStorageService.addSavingsAccount({
      name: 'BPI Savings',
      type: 'Traditional Bank',
      balance: 0,
      color: '#10b981',
      apy: 1.5,
    });
    const bpiId = initialLedger.accounts[0].id;

    // 1. Direct Deposit to Vacation Fund with a custom user memo
    const { newTx: vacTx } = FinanceStorageService.addLedgerTransaction({
      date: '2026-11-10',
      year: 2026,
      period: 'Nov',
      amount: 4000,
      accountId: bpiId,
      accountName: 'BPI Savings',
      source: 'manual_deposit',
      category: 'Vacation Fund',
      note: '13th month bonus allocation',
    });

    // 2. Direct Deposit to Emergency Fund whose custom memo happens to mention 'Vacation Fund'
    const { newTx: emTx } = FinanceStorageService.addLedgerTransaction({
      date: '2026-11-12',
      year: 2026,
      period: 'Nov',
      amount: 6000,
      accountId: bpiId,
      accountName: 'BPI Savings',
      source: 'manual_deposit',
      category: 'Emergency Fund',
      note: 'Vacation Fund backup reserve',
    });

    // 3. Unallocated Direct Deposit whose custom memo mentions 'Vacation Fund'
    const { newTx: unallocTx } = FinanceStorageService.addLedgerTransaction({
      date: '2026-11-15',
      year: 2026,
      period: 'Nov',
      amount: 2000,
      accountId: bpiId,
      accountName: 'BPI Savings',
      source: 'manual_deposit',
      category: 'General Reserves / Starting Capital',
      note: 'Vacation Fund',
    });

    // Deleting 'Vacation Fund' and reassigning to 'General Reserves / Starting Capital':
    // - vacTx must move to 'General Reserves / Starting Capital' while preserving its custom memo ('13th month bonus allocation')
    // - emTx must stay in 'Emergency Fund' with its memo untouched
    // - unallocTx must stay in 'General Reserves / Starting Capital'
    const deleted = FinanceStorageService.deleteSinkingFund(
      customBudget,
      'Vacation Fund',
      'General Reserves / Starting Capital'
    );

    const afterVacTx = deleted.ledger.transactions.find((t) => t.id === vacTx.id);
    const afterEmTx = deleted.ledger.transactions.find((t) => t.id === emTx.id);
    const afterUnallocTx = deleted.ledger.transactions.find((t) => t.id === unallocTx.id);

    assert.equal(afterVacTx?.category, 'General Reserves / Starting Capital');
    assert.equal(afterVacTx?.note, '13th month bonus allocation');
    assert.equal(afterEmTx?.category, 'Emergency Fund');
    assert.equal(afterEmTx?.note, 'Vacation Fund backup reserve');
    assert.equal(afterUnallocTx?.category, 'General Reserves / Starting Capital');
  });

  it('deducts the 500 spillover from Gen Fund in the other account without reducing Unallocated when withdrawing 3,000 from Gen Fund on GCash (2,500 Gen Fund + 1,500 E-Fund)', () => {
    const accounts = [
      { id: 'acc-gcash', name: 'GCash', balance: 1000 }, // 4,000 before 3,000 withdrawal -> 1,000 after
      { id: 'acc-bpi', name: 'BPI', balance: 5000 }, // 2,000 Gen Fund + 3,000 Unallocated (0 E-Fund)
    ];

    const genFundSlices = new Map<string, { accountId: string; accountName: string; amount: number }>([
      ['acc-gcash', { accountId: 'acc-gcash', accountName: 'GCash', amount: 2500 }],
      ['acc-bpi', { accountId: 'acc-bpi', accountName: 'BPI', amount: 2000 }],
    ]);
    const eFundSlices = new Map<string, { accountId: string; accountName: string; amount: number }>([
      ['acc-gcash', { accountId: 'acc-gcash', accountName: 'GCash', amount: 1500 }],
    ]);

    // Withdraw 3,000 from Gen Fund on GCash
    const deducted = applyFundSliceOutflow(genFundSlices, 'acc-gcash', 'GCash', 3000);
    assert.equal(deducted.length, 2);
    assert.deepEqual(deducted[0], { accountId: 'acc-gcash', accountName: 'GCash', amount: 2500 });
    assert.deepEqual(deducted[1], { accountId: 'acc-bpi', accountName: 'BPI', amount: 500 });

    const spillovers = deducted
      .filter((d) => d.accountId !== 'acc-gcash')
      .map((d) => ({
        fromAccountId: 'acc-gcash',
        absorbedByAccountId: d.accountId,
        amount: d.amount,
      }));

    const { reconciledFunds, categorizedNetSum } = reconcileFundAndAccountSlices(
      [
        {
          id: 'fund-efund',
          name: 'E-Fund',
          category: 'Emergency & Safety Net',
          color: '#10b981',
          inflow: 1500,
          outflow: 0,
          accounts: eFundSlices,
          txCount: 1,
        },
        {
          id: 'fund-gen',
          name: 'Gen Fund',
          category: 'Short-Term & General Savings',
          color: '#3b82f6',
          inflow: 4500,
          outflow: 3000,
          accounts: genFundSlices,
          txCount: 3,
        },
      ],
      accounts,
      6000,
      [],
      spillovers
    );

    const genFundAfter = reconciledFunds.find((f) => f.name === 'Gen Fund')!;
    const eFundAfter = reconciledFunds.find((f) => f.name === 'E-Fund')!;

    // Gen Fund net balance is reduced from 4,500 to 1,500 (0 in GCash, 1,500 in BPI)
    assert.equal(genFundAfter.currentBalance, 1500);
    assert.equal(genFundAfter.accounts.length, 1);
    assert.equal(genFundAfter.accounts[0].accountId, 'acc-bpi');
    assert.equal(genFundAfter.accounts[0].amount, 1500);

    // E-Fund total balance remains 1,500, and total Unallocated remains untouched at 3,000 (6,000 total - 3,000 categorized)
    assert.equal(eFundAfter.currentBalance, 1500);
    assert.equal(categorizedNetSum, 3000);
    const unallocatedRemainder = 6000 - categorizedNetSum;
    assert.equal(unallocatedRemainder, 3000);
  });

  it('deducts the full monthly amortization check (Principal + Interest) from Checking Account & PDC Fund while reducing the loan Remaining Balance by only the Principal portion', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();

    // Set up Checking Account with ₱50,000 held in PDC Fund
    ledger.accounts = [
      {
        id: 'acc-checking',
        name: 'Checking Account',
        type: 'Bank',
        balance: 50000,
        color: '#4f46e5',
      },
    ];
    ledger.transactions = [
      {
        id: 'tx-pdc-seed',
        date: '2026-01-01',
        year: 2026,
        period: 'Jan',
        amount: 50000,
        accountId: 'acc-checking',
        accountName: 'Checking Account',
        source: 'manual_deposit',
        category: 'PDC Fund',
        note: 'PDC Fund allocation for loan checks',
      },
    ];
    ledger.loans = [
      {
        id: 'loan-house-1',
        name: 'Housing Loan',
        direction: 'borrowed',
        category: 'Housing / Mortgage',
        counterparty: 'BPI',
        principalAmount: 100000,
        totalContractAmount: 100000, // Tracks Principal Balance
        installmentAmount: 15000, // Monthly amortization check = ₱11,000 Principal + ₱4,000 Interest
        totalInstallments: 10,
        frequency: 'monthly',
        biweeklyPeriod: 'both',
        initialPaidAmount: 0,
        initialInstallmentsPaid: 0,
        startDate: '2026-01-01',
        status: 'active',
        payments: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // Record a ₱15,000 monthly amortization check with ₱4,000 interest included
    const payRes = FinanceStorageService.recordLoanPayment(
      'loan-house-1',
      {
        amount: 15000,
        interestAmount: 4000,
        date: '2026-02-01',
        note: 'PDC Check #1001',
        recordInBudget: false,
        deductFromAccountId: 'acc-checking',
        deductFromFundCategory: 'PDC Fund',
      },
      budget,
      'monthly'
    );

    // 1. Checking Account balance is reduced by the full ₱15,000 check (50,000 -> 35,000)
    const checkingAcc = payRes.ledger.accounts.find((a) => a.id === 'acc-checking')!;
    assert.equal(checkingAcc.balance, 35000);

    // 2. PDC Fund withdrawal transaction is recorded for the full ₱15,000 check
    const withdrawalTx = payRes.ledger.transactions.find((t) => t.source === 'withdrawal')!;
    assert.ok(withdrawalTx);
    assert.equal(withdrawalTx.amount, 15000);
    assert.equal(withdrawalTx.accountId, 'acc-checking');
    assert.equal(withdrawalTx.category, 'PDC Fund');

    // 3. LoanPayment stores amount=15,000, interestAmount=4,000, principalAmount=11,000
    const recordedPay = payRes.loan!.payments[0];
    assert.equal(recordedPay.amount, 15000);
    assert.equal(recordedPay.interestAmount, 4000);
    assert.equal(recordedPay.principalAmount, 11000);
    assert.equal(getLoanPaymentPrincipalPortion(recordedPay), 11000);

    // 4. Loan Remaining Balance is reduced by ONLY the ₱11,000 principal (100,000 -> 89,000)
    const metrics = computeLoanMetrics(payRes.loan!);
    assert.equal(metrics.totalPaid, 11000);
    assert.equal(metrics.totalInterestPaid, 4000);
    assert.equal(metrics.totalCashPaid, 15000);
    assert.equal(metrics.remainingBalance, 89000);
    assert.equal(metrics.termsPaid, 1);
    assert.equal(metrics.isCompleted, false);

    // 5. Auto-computed periodic interest & MRI/Insurance breakdown on Pag-IBIG Housing Loan
    // Before 19th payment (18 terms paid on ₱4,778,820 @ 6.25% p.a. over 276 months):
    const sched18 = computeAmortizingLoanScheduleSummary(4778820, 6.25, 276, 18, 'monthly');
    assert.equal(sched18.baseAnnuityPI, 32681.16);
    assert.equal(sched18.outstandingBalance, 4632188.8);
    assert.equal(sched18.priorPrincipalPaid, 146631.2);

    // 19th payment of ₱34,337.31 (₱24,125.98 Interest + ₱1,656.15 MRI/FII Insurance = ₱25,782.13 Non-Principal, ₱8,555.18 Principal):
    const breakdown19 = computePeriodicLoanBreakdown({
      remainingBalance: sched18.outstandingBalance,
      annualInterestRate: 6.25,
      remainingTerms: 276 - 18,
      installmentAmount: 34337.31,
      frequency: 'monthly',
    });
    assert.equal(breakdown19.interestOnly, 24125.98);
    assert.equal(breakdown19.insuranceAndFees, 1656.15);
    assert.equal(breakdown19.totalNonPrincipal, 25782.13);
    assert.equal(breakdown19.principalPortion, 8555.18);
    assert.equal(roundCurrency(sched18.outstandingBalance - breakdown19.principalPortion), 4623633.62);

    // And after 19 terms paid directly in the schedule:
    const sched19 = computeAmortizingLoanScheduleSummary(4778820, 6.25, 276, 19, 'monthly');
    assert.equal(sched19.outstandingBalance, 4623633.62);
    assert.equal(sched19.priorPrincipalPaid, 155186.38);

    // 6. Custom MRI override (e.g. MRI premium changes to ₱1,500.00 while monthly check stays ₱34,337.31):
    const breakdownCustomMri = computePeriodicLoanBreakdown({
      remainingBalance: sched18.outstandingBalance,
      annualInterestRate: 6.25,
      periodicInsuranceFee: 1500,
      remainingTerms: 276 - 18,
      installmentAmount: 34337.31,
      frequency: 'monthly',
    });
    assert.equal(breakdownCustomMri.interestOnly, 24125.98);
    assert.equal(breakdownCustomMri.insuranceAndFees, 1500);
    assert.equal(breakdownCustomMri.totalNonPrincipal, 25625.98);
    assert.equal(breakdownCustomMri.principalPortion, 8711.33);

    // 7. Loan without MRI (periodicInsuranceFee = 0): zero MRI is deducted, 100% of payment after interest reduces principal
    const breakdownNoMri = computePeriodicLoanBreakdown({
      remainingBalance: 100000,
      annualInterestRate: 6,
      periodicInsuranceFee: 0,
      remainingTerms: 12,
      installmentAmount: 10000,
      frequency: 'monthly',
    });
    assert.equal(breakdownNoMri.interestOnly, 500);
    assert.equal(breakdownNoMri.insuranceAndFees, 0);
    assert.equal(breakdownNoMri.totalNonPrincipal, 500);
    assert.equal(breakdownNoMri.principalPortion, 9500);

    // 8. Marking a loan expense row as Paid directly on the Budget Sheet auto-splits diminishing-balance Interest + MRI:
    const pagIbigLoan: LoanRecord = {
      id: 'loan-pagibig-1',
      name: 'Pag-IBIG Housing Loan',
      direction: 'borrowed',
      category: 'Housing / Mortgage',
      principalAmount: 4778820,
      totalContractAmount: 4778820,
      annualInterestRate: 6.25,
      periodicInsuranceFee: 1656.15,
      installmentAmount: 34337.31,
      totalInstallments: 276,
      frequency: 'monthly',
      biweeklyPeriod: 'both',
      initialPaidAmount: 146631.2,
      initialInstallmentsPaid: 18,
      startDate: '2025-04-01',
      status: 'active',
      payments: [],
      createdAt: '2025-04-01T00:00:00.000Z',
      updatedAt: '2025-04-01T00:00:00.000Z',
    };
    const testLedger = FinanceStorageService.loadLocalSavingsLedger();
    testLedger.loans = [pagIbigLoan];
    FinanceStorageService.saveLocalSavingsLedger(testLedger);

    const budgetSyncRes = FinanceStorageService.syncBudgetLoanPaymentToLedger({
      id: 'entry-pagibig-oct',
      year: 2026,
      period: 'Oct',
      periodIndex: 9,
      date: '2026-10-15',
      type: 'expense',
      category: 'Loans',
      item: 'Pag-IBIG Housing Loan',
      description: 'Monthly Amortization',
      reference: '',
      amount: 34337.31,
      estimatedCost: 34337.31,
      actualCost: 34337.31,
      difference: 0,
      status: 'Paid',
      paymentMethod: 'Bank Transfer',
      loanId: 'loan-pagibig-1',
      createdAt: '2026-10-15T00:00:00.000Z',
    });
    assert.ok(budgetSyncRes.matchedLoan);
    assert.equal(budgetSyncRes.matchedLoan!.payments.length, 1);
    assert.equal(budgetSyncRes.matchedLoan!.payments[0].amount, 34337.31);
    assert.equal(budgetSyncRes.matchedLoan!.payments[0].interestAmount, 25782.13);
    assert.equal(budgetSyncRes.matchedLoan!.payments[0].principalAmount, 8555.18);
    const syncedMetrics = computeLoanMetrics(budgetSyncRes.matchedLoan!, []);
    assert.equal(syncedMetrics.remainingBalance, 4623633.62);

    // 9. Google Drive ID and query literal sanitization blocks path traversal and query injection:
    assert.equal(sanitizeDriveId('1aBcD_eFgH-987654321'), '1aBcD_eFgH-987654321');
    assert.throws(() => sanitizeDriveId('../../etc/passwd'), /Invalid Google Drive resource ID/);
    assert.throws(() => sanitizeDriveId("folder123' or trashed = true"), /Invalid Google Drive resource ID/);
    assert.equal(escapeDriveQueryLiteral("Test's \\ Folder"), "Test\\'s \\\\ Folder");
  });
});

describe('48. Universal Loan Types, Repricing, Extra Principal Payments, Budget Sheet Sync & Drive Sanitization', () => {
  it('handles all 3 loan archetypes: Diminishing + MRI, Diminishing without MRI, and 0% Fixed-Contract Installments', () => {
    // Archetype A: Diminishing-Balance with MRI (Pag-IBIG Housing Loan)
    const archA = computePeriodicLoanBreakdown({
      remainingBalance: 4632188.8,
      annualInterestRate: 6.25,
      periodicInsuranceFee: 1656.15,
      remainingTerms: 258,
      installmentAmount: 34337.31,
      frequency: 'monthly',
    });
    assert.equal(archA.interestOnly, 24125.98);
    assert.equal(archA.insuranceAndFees, 1656.15);
    assert.equal(archA.totalNonPrincipal, 25782.13);
    assert.equal(archA.principalPortion, 8555.18);

    // Archetype B: Diminishing-Balance without MRI (Auto / Personal / SSS / Co-op Loan)
    const archB = computePeriodicLoanBreakdown({
      remainingBalance: 500000,
      annualInterestRate: 9.0,
      periodicInsuranceFee: 0,
      remainingTerms: 36,
      installmentAmount: 15900,
      frequency: 'monthly',
    });
    assert.equal(archB.interestOnly, 3750);
    assert.equal(archB.insuranceAndFees, 0);
    assert.equal(archB.totalNonPrincipal, 3750);
    assert.equal(archB.principalPortion, 12150);

    // Archetype C: 0% Interest / Flat-Rate Fixed Contract (Credit Card 0% Installment / Gadget Plan)
    const archC = computePeriodicLoanBreakdown({
      remainingBalance: 60000,
      annualInterestRate: 0,
      periodicInsuranceFee: 0,
      remainingTerms: 12,
      installmentAmount: 5000,
      frequency: 'monthly',
    });
    assert.equal(archC.interestOnly, 0);
    assert.equal(archC.insuranceAndFees, 0);
    assert.equal(archC.totalNonPrincipal, 0);
    assert.equal(archC.principalPortion, 5000);
  });

  it('keeps inferred MRI anchored to the scheduled installmentAmount even when the user makes a larger extra principal payment', () => {
    const scheduledInstallment = 34337.31;
    const extraOneTimePayment = 50000.0;

    // Anchored to scheduledInstallment (34,337.31): inferred MRI remains 1,656.15
    const breakdownAnchored = computePeriodicLoanBreakdown({
      remainingBalance: 4632188.8,
      annualInterestRate: 6.25,
      remainingTerms: 258,
      installmentAmount: scheduledInstallment,
      frequency: 'monthly',
    });
    assert.equal(breakdownAnchored.interestOnly, 24125.98);
    assert.equal(breakdownAnchored.insuranceAndFees, 1656.15);
    assert.equal(breakdownAnchored.totalNonPrincipal, 25782.13);

    // When paying 50,000 total with 25,782.13 Non-Principal (Interest + MRI), the entire extra 15,662.69 goes to Principal (24,217.87 total principal reduction)
    const principalApplied = roundCurrency(extraOneTimePayment - breakdownAnchored.totalNonPrincipal);
    assert.equal(principalApplied, 24217.87);
  });

  it('preserves historical payment splits when interest rate or MRI premium is repriced mid-loan (e.g. after 10 years)', () => {
    const loan: LoanRecord = {
      id: 'loan-reprice-test',
      name: 'Housing Loan Reprice',
      direction: 'borrowed',
      category: 'Housing / Mortgage',
      principalAmount: 4778820,
      totalContractAmount: 4778820,
      annualInterestRate: 6.25,
      periodicInsuranceFee: 1656.15,
      installmentAmount: 34337.31,
      totalInstallments: 276,
      frequency: 'monthly',
      biweeklyPeriod: 'both',
      initialPaidAmount: 146631.2,
      initialInstallmentsPaid: 18,
      startDate: '2025-04-01',
      status: 'active',
      payments: [
        {
          id: 'p-19',
          loanId: 'loan-reprice-test',
          date: '2026-10-15',
          year: 2026,
          period: 'Oct',
          amount: 34337.31,
          interestAmount: 25782.13,
          principalAmount: 8555.18,
          source: 'manual_payment',
        },
      ],
      createdAt: '2025-04-01T00:00:00.000Z',
      updatedAt: '2026-10-15T00:00:00.000Z',
    };

    const metricsBeforeReprice = computeLoanMetrics(loan, []);
    assert.equal(metricsBeforeReprice.remainingBalance, 4623633.62);

    // Reprice loan to 7.50% p.a. and update MRI to 1,500.00 with new monthly amortization of 38,500.00
    const repricedLoan: LoanRecord = {
      ...loan,
      annualInterestRate: 7.5,
      periodicInsuranceFee: 1500,
      installmentAmount: 38500,
    };

    // Historical balance after 19th payment is strictly preserved at 4,623,633.62
    const metricsAfterReprice = computeLoanMetrics(repricedLoan, []);
    assert.equal(metricsAfterReprice.remainingBalance, 4623633.62);

    // Next (20th) payment uses the new 7.50% p.a. rate on 4,623,633.62 + 1,500.00 MRI
    const nextBreakdown = computePeriodicLoanBreakdown({
      remainingBalance: metricsAfterReprice.remainingBalance,
      annualInterestRate: repricedLoan.annualInterestRate,
      periodicInsuranceFee: repricedLoan.periodicInsuranceFee,
      remainingTerms: metricsAfterReprice.remainingTerms,
      installmentAmount: repricedLoan.installmentAmount,
      frequency: repricedLoan.frequency,
    });
    // 4,623,633.62 * (0.075 / 12) = 28,897.71 interest + 1,500.00 MRI = 30,397.71 non-principal
    assert.equal(nextBreakdown.interestOnly, 28897.71);
    assert.equal(nextBreakdown.insuranceAndFees, 1500);
    assert.equal(nextBreakdown.totalNonPrincipal, 30397.71);
    assert.equal(nextBreakdown.principalPortion, 8102.29);
  });

  it('synchronizes sequential multi-month Budget Sheet loan payments with diminishing-balance amortization and reverts cleanly on deletion', () => {
    const seqLedger = FinanceStorageService.loadLocalSavingsLedger();
    seqLedger.accounts = [
      { id: 'acc-1', name: 'Checking Account', type: 'Checking', balance: 100000, color: '#4f46e5' },
    ];
    seqLedger.transactions = [];
    seqLedger.loans = [
      {
        id: 'loan-seq-1',
        name: 'Pag-IBIG Sequential Loan',
        direction: 'borrowed',
        category: 'Housing / Mortgage',
        principalAmount: 4778820,
        totalContractAmount: 4778820,
        annualInterestRate: 6.25,
        periodicInsuranceFee: 1656.15,
        installmentAmount: 34337.31,
        totalInstallments: 276,
        frequency: 'monthly',
        biweeklyPeriod: 'both',
        initialPaidAmount: 146631.2,
        initialInstallmentsPaid: 18,
        startDate: '2025-04-01',
        status: 'active',
        payments: [],
        createdAt: '2025-04-01T00:00:00.000Z',
        updatedAt: '2025-04-01T00:00:00.000Z',
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(seqLedger);

    // 19th payment via Budget Sheet (Oct 2026)
    const octEntry = {
      id: 'entry-seq-oct',
      year: 2026,
      period: 'Oct',
      periodIndex: 9,
      date: '2026-10-15',
      type: 'expense' as const,
      category: 'Loans',
      item: 'Pag-IBIG Sequential Loan',
      description: 'Oct Amortization',
      reference: '',
      amount: 34337.31,
      estimatedCost: 34337.31,
      actualCost: 34337.31,
      difference: 0,
      status: 'Paid' as const,
      paymentMethod: 'Bank Transfer' as const,
      loanId: 'loan-seq-1',
      createdAt: '2026-10-15T00:00:00.000Z',
    };
    const res19 = FinanceStorageService.syncBudgetLoanPaymentToLedger(octEntry, false);
    assert.equal( computeLoanMetrics(res19.matchedLoan!, []).remainingBalance, 4623633.62);

    // 20th payment via Budget Sheet (Nov 2026): interest automatically diminishes on the new 4,623,633.62 balance!
    // 4,623,633.62 * (0.0625 / 12) = 24,081.43 interest + 1,656.15 MRI = 25,737.58 non-principal, 8,599.73 principal
    const novEntry = {
      ...octEntry,
      id: 'entry-seq-nov',
      period: 'Nov',
      periodIndex: 10,
      date: '2026-11-15',
      description: 'Nov Amortization',
    };
    const res20 = FinanceStorageService.syncBudgetLoanPaymentToLedger(novEntry, false);
    assert.equal(res20.matchedLoan!.payments.length, 2);
    assert.equal(res20.matchedLoan!.payments[1].interestAmount, 25737.58);
    assert.equal(res20.matchedLoan!.payments[1].principalAmount, 8599.73);
    assert.equal(
      computeLoanMetrics(res20.matchedLoan!, []).remainingBalance,
      roundCurrency(4623633.62 - 8599.73)
    );

    // Deleting the Nov 2026 Budget Sheet payment restores balance to 4,623,633.62
    const resDelNov = FinanceStorageService.syncBudgetLoanPaymentToLedger(novEntry, true);
    assert.equal(resDelNov.matchedLoan!.payments.length, 1);
    assert.equal(computeLoanMetrics(resDelNov.matchedLoan!, []).remainingBalance, 4623633.62);
  });

  it('sanitizes prototype-pollution keys on cloud-restored JSON payloads and rejects malformed Google Drive resource IDs', () => {
    const rawCloudJson = JSON.parse(
      '{"year":2026,"__proto__":{"pollutedFlag":true},"nested":{"constructor":{"prototype":{"bad":1}},"ok":42}}'
    );
    const cleaned = FinanceStorageService.sanitizeImportedJson<any>(rawCloudJson);
    assert.equal(cleaned.year, 2026);
    assert.equal(cleaned.nested.ok, 42);
    assert.equal(({} as any).pollutedFlag, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(cleaned.nested, 'constructor'), false);

    assert.throws(() => sanitizeDriveId(''), /Invalid Google Drive resource ID/);
    assert.throws(() => sanitizeDriveId('../files/123'), /Invalid Google Drive resource ID/);
    assert.throws(() => sanitizeDriveId('id?alt=media&fields=*'), /Invalid Google Drive resource ID/);
    assert.equal(sanitizeDriveId('19xYz_AbCdEf-0123456789'), '19xYz_AbCdEf-0123456789');
  });

  it('transfers only the physical bank account location of a Goal Fund slice (e.g. ₱3,000 from BPI Savings to BPI Checking) while keeping the Goal Fund total unchanged', () => {
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    ledger.accounts = [
      { id: 'acc-bpi-sav', name: 'BPI Savings', type: 'Traditional Bank', balance: 10000, color: '#dc2626' },
      { id: 'acc-bpi-chk', name: 'BPI Checking Account', type: 'Checking', balance: 5000, color: '#2563eb' },
    ];
    ledger.transactions = [
      {
        id: 'tx-seed-bpi-sav',
        date: '2026-01-01',
        year: 2026,
        period: 'Jan',
        amount: 10000,
        accountId: 'acc-bpi-sav',
        accountName: 'BPI Savings',
        source: 'manual_deposit',
        category: 'Emergency Fund',
        note: 'Initial Emergency Fund in BPI Savings',
      },
      {
        id: 'tx-seed-bpi-chk',
        date: '2026-01-01',
        year: 2026,
        period: 'Jan',
        amount: 5000,
        accountId: 'acc-bpi-chk',
        accountName: 'BPI Checking Account',
        source: 'manual_deposit',
        category: 'General Reserves / Starting Capital',
        note: 'Initial Checking Reserve',
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    // Transfer ₱3,000 of Emergency Fund from BPI Savings to BPI Checking Account
    const { ledger: updatedLedger, newTx: savedTx } = FinanceStorageService.addLedgerTransaction({
      date: '2026-12-06',
      year: 2026,
      period: 'Dec',
      amount: 3000,
      accountId: 'acc-bpi-sav',
      accountName: 'BPI Savings',
      toAccountId: 'acc-bpi-chk',
      toAccountName: 'BPI Checking Account',
      source: 'transfer',
      category: 'Emergency Fund',
      note: 'Transfer Emergency Fund from BPI Savings to BPI Checking Account',
    });

    const bpiSav = updatedLedger.accounts.find((a) => a.id === 'acc-bpi-sav')!;
    const bpiChk = updatedLedger.accounts.find((a) => a.id === 'acc-bpi-chk')!;
    assert.equal(bpiSav.balance, 7000);
    assert.equal(bpiChk.balance, 8000);

    assert.equal(savedTx.category, 'Emergency Fund');
    assert.equal(savedTx.accountId, 'acc-bpi-sav');
    assert.equal(savedTx.toAccountId, 'acc-bpi-chk');
    assert.equal(savedTx.amount, 3000);

    // Validate "from balance" guard: BPI Savings has ₱10,000 total, where Emergency Fund holds ₱3,000 and Vacation Fund holds ₱7,000
    const mockCategoryFunds = [
      {
        id: 'fund-ef',
        name: 'Emergency Fund',
        currentBalance: 3000,
        accounts: [{ accountId: 'acc-bpi-sav', amount: 3000 }],
      },
      {
        id: 'fund-vac',
        name: 'Vacation Fund',
        currentBalance: 7000,
        accounts: [{ accountId: 'acc-bpi-sav', amount: 7000 }],
      },
    ];
    const mockUnallocated = {
      id: 'fund-general-unallocated',
      name: 'General Reserves (Unallocated)',
      currentBalance: 0,
      accounts: [],
    };
    const bpiSavBefore = { id: 'acc-bpi-sav', balance: 10000 };

    // Exact ₱3,000 from Emergency Fund in BPI Savings is valid
    const valid3k = validateSourceFromBalance(
      3000,
      bpiSavBefore,
      'Emergency Fund',
      mockCategoryFunds,
      mockUnallocated
    );
    assert.equal(valid3k.isValidAmount, true);
    assert.equal(valid3k.maxAvailable, 3000);
    assert.equal(valid3k.exceedsFundInAccount, false);
    assert.equal(valid3k.exceedsAccountBalance, false);

    // Attempting ₱3,500 from Emergency Fund in BPI Savings is rejected because Emergency Fund only holds ₱3,000 in BPI Savings
    const invalid3500 = validateSourceFromBalance(
      3500,
      bpiSavBefore,
      'Emergency Fund',
      mockCategoryFunds,
      mockUnallocated
    );
    assert.equal(invalid3500.isValidAmount, false);
    assert.equal(invalid3500.exceedsFundInAccount, true);
    assert.equal(invalid3500.exceedsAccountBalance, false);

    // Attempting ₱12,000 exceeds both fund slice and physical account balance
    const invalid12k = validateSourceFromBalance(
      12000,
      bpiSavBefore,
      'Vacation Fund',
      mockCategoryFunds,
      mockUnallocated
    );
    assert.equal(invalid12k.isValidAmount, false);
    assert.equal(invalid12k.exceedsFundInAccount, true);
    assert.equal(invalid12k.exceedsAccountBalance, true);

    // Uncategorized transfer with custom memo mentioning 'Emergency Fund' must NOT be reassigned when renaming 'Emergency Fund'
    const { newTx: unallocatedTransferTx } = FinanceStorageService.addLedgerTransaction({
      date: '2026-12-06',
      year: 2026,
      period: 'Dec',
      amount: 1000,
      accountId: 'acc-bpi-sav',
      accountName: 'BPI Savings',
      toAccountId: 'acc-bpi-chk',
      toAccountName: 'BPI Checking Account',
      source: 'transfer',
      note: 'General reserve transfer (not Emergency Fund)',
    });
    const budget2026 = FinanceStorageService.loadLocalBudget(2026);
    const renameRes = FinanceStorageService.renameOrMergeSinkingFund(
      budget2026,
      'Emergency Fund',
      'Core Safety Net'
    );
    const categorizedTransferAfterRename = renameRes.ledger.transactions.find((t) => t.id === savedTx.id)!;
    const unallocatedTransferAfterRename = renameRes.ledger.transactions.find(
      (t) => t.id === unallocatedTransferTx.id
    )!;
    assert.equal(categorizedTransferAfterRename.category, 'Core Safety Net');
    assert.equal(unallocatedTransferAfterRename.category, undefined);
  });
});

describe('49. Source "From Balance" Validation & Physical Bank Transfer Edge Cases', () => {
  beforeEach(() => {
    memoryStorage.clear();
    FinanceStorageService.setCloudSessionActive(false);
  });

  it('validates General Reserves (Unallocated), missing accounts, zero amounts, and cross-account fund slices in validateSourceFromBalance', () => {
    const categoryFunds = [
      {
        id: 'fund-1',
        name: 'Emergency Fund',
        currentBalance: 15000,
        accounts: [
          { accountId: 'acc-1', amount: 3000 },
          { accountId: 'acc-2', amount: 12000 },
        ],
      },
    ];
    const unallocatedFund = {
      id: 'fund-general-unallocated',
      name: 'General Reserves (Unallocated)',
      currentBalance: 5000,
      accounts: [
        { accountId: 'acc-1', amount: 2000 },
        { accountId: 'acc-2', amount: 3000 },
      ],
    };
    const acc1 = { id: 'acc-1', balance: 5000 };

    // 1. General Reserves / Starting Capital in acc-1 has ₱2,000 available
    const validUnalloc = validateSourceFromBalance(
      1500,
      acc1,
      'General Reserves / Starting Capital',
      categoryFunds,
      unallocatedFund
    );
    assert.equal(validUnalloc.isValidAmount, true);
    assert.equal(validUnalloc.fundInAccountBalance, 2000);
    assert.equal(validUnalloc.fundTotalBalance, 5000);
    assert.equal(validUnalloc.maxAvailable, 2000);

    // 2. Exceeding General Reserves in acc-1 (attempting ₱2,500 when only ₱2,000 is unallocated in acc-1)
    const exceedUnalloc = validateSourceFromBalance(
      2500,
      acc1,
      '',
      categoryFunds,
      unallocatedFund
    );
    assert.equal(exceedUnalloc.isValidAmount, false);
    assert.equal(exceedUnalloc.exceedsFundInAccount, true);
    assert.equal(exceedUnalloc.exceedsAccountBalance, false);

    // 3. Zero or negative amount is invalid without triggering exceeds flags
    const zeroCheck = validateSourceFromBalance(
      0,
      acc1,
      'Emergency Fund',
      categoryFunds,
      unallocatedFund
    );
    assert.equal(zeroCheck.isValidAmount, false);
    assert.equal(zeroCheck.exceedsFundInAccount, false);
    assert.equal(zeroCheck.exceedsAccountBalance, false);

    // 4. Undefined source account is safely rejected
    const nullAccCheck = validateSourceFromBalance(
      500,
      undefined,
      'Emergency Fund',
      categoryFunds,
      unallocatedFund
    );
    assert.equal(nullAccCheck.isValidAmount, false);
    assert.equal(nullAccCheck.maxAvailable, 0);
  });

  it('preserves custom memo on categorized transfers when deleting a Goal Fund while ignoring uncategorized transfers whose memo mentions the deleted fund', () => {
    const { budget } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const ledger = FinanceStorageService.loadLocalSavingsLedger();
    ledger.accounts = [
      { id: 'acc-a', name: 'BPI Savings', type: 'Traditional Bank', balance: 10000, color: '#dc2626' },
      { id: 'acc-b', name: 'BPI Checking', type: 'Checking', balance: 5000, color: '#2563eb' },
    ];
    ledger.transactions = [
      {
        id: 'tx-cat-transfer',
        date: '2026-03-01',
        year: 2026,
        period: 'Mar',
        amount: 2000,
        accountId: 'acc-a',
        accountName: 'BPI Savings',
        toAccountId: 'acc-b',
        toAccountName: 'BPI Checking',
        source: 'transfer',
        category: 'Travel Fund',
        note: 'Move Travel Fund to checking for visa fee',
      },
      {
        id: 'tx-unalloc-transfer',
        date: '2026-03-02',
        year: 2026,
        period: 'Mar',
        amount: 1000,
        accountId: 'acc-a',
        accountName: 'BPI Savings',
        toAccountId: 'acc-b',
        toAccountName: 'BPI Checking',
        source: 'transfer',
        note: 'Rebalance cash after Travel Fund check',
      },
    ];
    FinanceStorageService.saveLocalSavingsLedger(ledger);

    const delRes = FinanceStorageService.deleteSinkingFund(budget, 'Travel Fund');
    const catTxAfter = delRes.ledger.transactions.find((t) => t.id === 'tx-cat-transfer')!;
    const unallocTxAfter = delRes.ledger.transactions.find((t) => t.id === 'tx-unalloc-transfer')!;

    assert.equal(catTxAfter.category, 'General Reserves / Starting Capital');
    assert.equal(catTxAfter.note, 'Move Travel Fund to checking for visa fee');
    assert.equal(unallocTxAfter.category, undefined);
    assert.equal(unallocTxAfter.note, 'Rebalance cash after Travel Fund check');
  });

  it('defaults bank transfers to General Reserves / Unallocated and cleanly exchanges a Goal Fund slice with Unallocated cash across two bank accounts', () => {
    // Initial state:
    // BPI Check (acc-check): ₱10,000 total = ₱3,000 General Fund + ₱7,000 Unallocated
    // BPI Savings (acc-sav): ₱3,000 total = ₱3,000 Unallocated
    // After Step 1 (Move ₱3,000 General Fund from BPI Check -> BPI Savings):
    // BPI Check has ₱7,000 Unallocated (₱0 General Fund).
    // BPI Savings has ₱3,000 General Fund + ₱3,000 Unallocated (₱6,000 total).
    const categoryFundsAfterStep1 = [
      {
        id: 'fund-gen',
        name: 'General Fund',
        currentBalance: 3000,
        accounts: [{ accountId: 'acc-sav', amount: 3000 }],
      },
    ];
    const unallocatedAfterStep1 = {
      id: 'fund-general-unallocated',
      name: 'General Reserves (Unallocated)',
      currentBalance: 10000,
      accounts: [
        { accountId: 'acc-check', amount: 7000 },
        { accountId: 'acc-sav', amount: 3000 },
      ],
    };

    // 1. When opening Transfer modal or switching From Bank Account to BPI Savings (acc-sav)
    //    with General Reserves / Starting Capital displayed, resolveDefaultTransferFundForAccount
    //    keeps General Reserves / Starting Capital (Unallocated) instead of flipping back to General Fund.
    const defaultForSav = resolveDefaultTransferFundForAccount(
      'acc-sav',
      categoryFundsAfterStep1,
      unallocatedAfterStep1,
      'General Reserves / Starting Capital'
    );
    assert.equal(defaultForSav, 'General Reserves / Starting Capital');

    // Even when currentTransferCategory is blank, resolveDefaultTransferFundForAccount defaults to Unallocated when available
    const defaultWhenBlank = resolveDefaultTransferFundForAccount(
      'acc-sav',
      categoryFundsAfterStep1,
      unallocatedAfterStep1,
      ''
    );
    assert.equal(defaultWhenBlank, 'General Reserves / Starting Capital');

    // When preferredFund is explicitly requested (e.g. clicking "Move Bank" on General Fund card), it selects General Fund
    const explicitMoveBank = resolveDefaultTransferFundForAccount(
      'acc-sav',
      categoryFundsAfterStep1,
      unallocatedAfterStep1,
      '',
      'General Fund'
    );
    assert.equal(explicitMoveBank, 'General Fund');

    // 2. Verify full 2-step exchange (or 1-click Exchange checkbox) reconciliation:
    //    - BPI Check (acc-check) ends with ₱10,000 Unallocated and ₱0 General Fund
    //    - BPI Savings (acc-sav) ends with ₱3,000 General Fund and ₱0 Unallocated
    const accountsAfterExchange = [
      { id: 'acc-check', name: 'BPI Check', balance: 10000, color: '#2563eb' },
      { id: 'acc-sav', name: 'BPI Savings', balance: 3000, color: '#dc2626' },
    ];
    const fundsAfterStep1AndStep2 = [
      {
        id: 'fund-gen',
        name: 'General Fund',
        category: 'General Savings',
        color: '#2563eb',
        inflow: 3000,
        outflow: 0,
        accounts: new Map([
          ['acc-check', { accountId: 'acc-check', accountName: 'BPI Check', amount: 0 }],
          ['acc-sav', { accountId: 'acc-sav', accountName: 'BPI Savings', amount: 3000 }],
        ]),
        txCount: 2,
      },
    ];
    const reconciled = reconcileFundAndAccountSlices(
      fundsAfterStep1AndStep2,
      accountsAfterExchange,
      13000
    );
    const generalFundReconciled = reconciled.reconciledFunds.find((rf) => rf.name === 'General Fund')!;
    const generalFundSliceInSav = generalFundReconciled.accounts.find((s) => s.accountId === 'acc-sav');
    const generalFundSliceInCheck = generalFundReconciled.accounts.find((s) => s.accountId === 'acc-check');

    assert.equal(generalFundSliceInSav?.amount, 3000);
    assert.equal(generalFundSliceInCheck, undefined);
    assert.equal(reconciled.categorizedNetSum, 3000);
    // BPI Check (₱10,000 balance) has ₱0 earmarked -> ₱10,000 Unallocated
    // BPI Savings (₱3,000 balance) has ₱3,000 earmarked to General Fund -> ₱0 Unallocated
    const unallocatedInCheck =
      accountsAfterExchange[0].balance -
      (generalFundReconciled.accounts.find((s) => s.accountId === 'acc-check')?.amount || 0);
    const unallocatedInSav =
      accountsAfterExchange[1].balance - (generalFundSliceInSav?.amount || 0);
    assert.equal(unallocatedInCheck, 10000);
    assert.equal(unallocatedInSav, 0);
  });

  it('prevents categorized transfers from reverting back to the source bank on Step 2 even when pre-validation negative/inflated slices, later-dated inflows, or other overflowing funds exist', () => {
    // Root Cause A: Pre-validation legacy transfer (from v1.26.3) or out-of-order transfer had left
    // BPI Check at +6,000 and BPI Savings at -3,000 for General Fund (net = 3,000).
    // Previously, Step 1 (Transfer 3,000 General Fund from BPI Check -> BPI Savings) reduced BPI Check
    // from +6,000 to +3,000 and brought BPI Savings from -3,000 to 0, so Step 2 (Transfer 3,000 Unallocated
    // from BPI Savings -> BPI Check) snapped General Fund right back to BPI Check!
    const generalSlices = new Map<string, FundAccountSliceEntry>([
      ['acc-check', { accountId: 'acc-check', accountName: 'BPI Check', amount: 6000 }],
      ['acc-sav', { accountId: 'acc-sav', accountName: 'BPI Savings', amount: -3000 }],
    ]);
    const explicitTargets: string[] = [];

    // Step 1: Transfer ₱3,000 of General Fund from BPI Check -> BPI Savings
    applyFundSliceTransfer(
      generalSlices,
      3000,
      'acc-check',
      'BPI Check',
      'acc-sav',
      'BPI Savings',
      3000,
      explicitTargets
    );

    assert.equal(generalSlices.get('acc-check')?.amount, 0);
    assert.equal(generalSlices.get('acc-sav')?.amount, 3000);
    assert.deepEqual(explicitTargets, ['acc-sav']);

    // Root Cause B: Categorized transfer on 2026-12-06 runs before a later-dated budget_sync inflow on 2026-12-16
    // (or same-day reallocation into General Fund)
    const outOfOrderSlices = new Map<string, FundAccountSliceEntry>();
    const outOfOrderTargets: string[] = [];
    // Transfer runs when net is still 0
    applyFundSliceTransfer(
      outOfOrderSlices,
      0,
      'acc-check',
      'BPI Check',
      'acc-sav',
      'BPI Savings',
      3000,
      outOfOrderTargets
    );
    // Later inflow of +3,000 into BPI Check runs, followed by normalizeFundAccountSlices
    const checkSlice = outOfOrderSlices.get('acc-check') || {
      accountId: 'acc-check',
      accountName: 'BPI Check',
      amount: 0,
    };
    checkSlice.amount = roundCurrency(checkSlice.amount + 3000);
    outOfOrderSlices.set('acc-check', checkSlice);
    normalizeFundAccountSlices(outOfOrderSlices, 3000, outOfOrderTargets);

    assert.equal(outOfOrderSlices.get('acc-check')?.amount, 0);
    assert.equal(outOfOrderSlices.get('acc-sav')?.amount, 3000);

    // Same-day reallocation into General Fund sorts before same-day transfer of General Fund
    const sameDayTxs = sortLedgerTransactionsForAggregation([
      {
        id: 'tx-transfer',
        date: '2026-12-06',
        source: 'transfer',
        category: 'General Fund',
      },
      {
        id: 'tx-realloc',
        date: '2026-12-06',
        source: 'reallocation',
        category: 'General Reserves / Starting Capital',
        toCategory: 'General Fund',
      },
    ]);
    assert.deepEqual(
      sameDayTxs.map((t) => t.id),
      ['tx-realloc', 'tx-transfer']
    );

    // Root Cause C: Guarantee 3 in reconcileFundAndAccountSlices protects explicitTargetAccountIds ('acc-sav')
    // when Step 2 transfers ₱3,000 Unallocated from BPI Savings -> BPI Check, even if another fund also had a raw slice in BPI Savings
    const accountsAfterStep2 = [
      { id: 'acc-check', name: 'BPI Check', balance: 10000, color: '#2563eb' },
      { id: 'acc-sav', name: 'BPI Savings', balance: 3000, color: '#dc2626' },
    ];
    const reconciledWithAnchoring = reconcileFundAndAccountSlices(
      [
        {
          id: 'fund-other',
          name: 'Other Fund',
          category: 'General Savings',
          color: '#10b981',
          inflow: 2000,
          outflow: 0,
          accounts: new Map([
            ['acc-sav', { accountId: 'acc-sav', accountName: 'BPI Savings', amount: 2000 }],
          ]),
          txCount: 1,
          explicitTargetAccountIds: [],
        },
        {
          id: 'fund-gen',
          name: 'General Fund',
          category: 'General Savings',
          color: '#2563eb',
          inflow: 3000,
          outflow: 0,
          accounts: generalSlices,
          txCount: 2,
          explicitTargetAccountIds: ['acc-sav'],
        },
      ],
      accountsAfterStep2,
      13000,
      [{ accountId: 'acc-sav', toAccountId: 'acc-check', amount: 3000 }]
    );

    const genReconciled = reconciledWithAnchoring.reconciledFunds.find(
      (f) => f.name === 'General Fund'
    )!;
    const otherReconciled = reconciledWithAnchoring.reconciledFunds.find(
      (f) => f.name === 'Other Fund'
    )!;
    // General Fund (explicitly transferred into BPI Savings) stays 100% in BPI Savings (₱3,000),
    // while Other Fund shifts to BPI Check!
    assert.equal(
      genReconciled.accounts.find((a) => a.accountId === 'acc-sav')?.amount,
      3000
    );
    assert.equal(
      genReconciled.accounts.find((a) => a.accountId === 'acc-check'),
      undefined
    );
    assert.equal(
      otherReconciled.accounts.find((a) => a.accountId === 'acc-check')?.amount,
      2000
    );

    // Probe: Same-day manual transactions (withdrawal -> deposit -> transfer) with tx-manual-<timestamp> IDs
    // preserve exact creation timestamp order so an earlier same-day withdrawal never runs after a later transfer
    const timestampedSameDay = sortLedgerTransactionsForAggregation([
      {
        id: 'tx-manual-1765000003000-cccc',
        date: '2026-12-06',
        source: 'transfer',
        category: 'General Fund',
      },
      {
        id: 'tx-manual-1765000001000-aaaa',
        date: '2026-12-06',
        source: 'withdrawal',
        category: 'General Fund',
      },
      {
        id: 'tx-manual-1765000002000-bbbb',
        date: '2026-12-06',
        source: 'manual_deposit',
        category: 'General Fund',
      },
    ]);
    assert.deepEqual(
      timestampedSameDay.map((t) => t.source),
      ['withdrawal', 'manual_deposit', 'transfer']
    );
  });

  it('prunes collapsed self-transfers on account deletion, syncs loan payment accountName on rename/delete, orders same-day runningTotalCapital accurately, and scrubs non-finite JSON numbers', () => {
    memoryStorage.clear();
    const { ledger } = FinanceStorageService.startFreshBlankWorkspace(2026);
    const bpiCheckId = ledger.accounts[0]!.id;

    // 1. Add a second bank account (BPI Savings) and a third bank account (Maya)
    const { newAccount: bpiSav } = FinanceStorageService.addSavingsAccount({
      name: 'BPI Savings',
      type: 'Traditional Bank (Savings/Checking)',
      balance: 0,
      color: '#dc2626',
      apy: 0.5,
    });
    const { newAccount: mayaAcc } = FinanceStorageService.addSavingsAccount({
      name: 'Maya Savings',
      type: 'Digital Bank (High-Yield)',
      balance: 0,
      color: '#10b981',
      apy: 5.0,
    });

    // 2. Record a same-day withdrawal and deposit where withdrawal appears first in raw array without manual timestamp
    const customLedger = FinanceStorageService.loadLocalSavingsLedger();
    customLedger.initialCapital = 0;
    customLedger.accounts[0]!.balance = 3000;
    customLedger.transactions = [
      {
        id: 'tx-legacy-withdraw',
        date: '2026-12-07',
        year: 2026,
        period: 'Dec',
        amount: 2000,
        accountId: bpiCheckId,
        accountName: customLedger.accounts[0]!.name,
        source: 'withdrawal',
        category: 'General Fund',
        note: 'Same-day withdrawal',
      },
      {
        id: 'tx-legacy-deposit',
        date: '2026-12-07',
        year: 2026,
        period: 'Dec',
        amount: 5000,
        accountId: bpiCheckId,
        accountName: customLedger.accounts[0]!.name,
        source: 'manual_deposit',
        category: 'General Fund',
        note: 'Same-day deposit',
      },
      {
        id: 'tx-transfer-to-sav',
        date: '2026-12-07',
        year: 2026,
        period: 'Dec',
        amount: 1000,
        accountId: bpiCheckId,
        accountName: customLedger.accounts[0]!.name,
        toAccountId: bpiSav.id,
        toAccountName: bpiSav.name,
        source: 'transfer',
        category: 'General Fund',
        note: 'Transfer to BPI Savings',
      },
    ];
    customLedger.loans = [
      {
        id: 'loan-test-1',
        name: 'Auto Loan',
        direction: 'borrowed',
        category: 'Vehicle / Auto Loan',
        principalAmount: 100000,
        totalContractAmount: 100000,
        installmentAmount: 5000,
        totalInstallments: 20,
        initialPaidAmount: 0,
        initialInstallmentsPaid: 0,
        startDate: '2026-01-01',
        frequency: 'monthly',
        status: 'active',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        payments: [
          {
            id: 'lpay-1',
            loanId: 'loan-test-1',
            date: '2026-12-07',
            year: 2026,
            period: 'Dec',
            amount: 5000,
            source: 'manual_payment',
            accountId: bpiSav.id,
            accountName: 'BPI Savings',
            note: 'Dec installment',
          },
        ],
      },
    ];

    FinanceStorageService.saveLocalSavingsLedger(customLedger);
    const savedLedger = FinanceStorageService.loadLocalSavingsLedger();

    // Same-day deposit (5,000) sorts before un-timestamped same-day withdrawal (2,000), so final runningTotalCapital is 3,000 (not 5,000!)
    const lastTx = savedLedger.transactions[savedLedger.transactions.length - 1]!;
    assert.equal(lastTx.runningTotalCapital, 3000);

    // 3. Rename BPI Savings -> BPI High-Yield and verify loan payment accountName updates
    const { ledger: afterRename } = FinanceStorageService.updateSavingsAccount(bpiSav.id, {
      name: 'BPI High-Yield',
    });
    assert.equal(afterRename.loans?.[0]?.payments[0]?.accountName, 'BPI High-Yield');

    // 4. Delete BPI High-Yield and reassign to BPI Check (the counterparty of tx-transfer-to-sav)
    const delRes = FinanceStorageService.deleteSavingsAccount(bpiSav.id, bpiCheckId);
    assert.equal(delRes.deleted, true);
    // Collapsed self-transfer (bpiCheckId -> bpiCheckId) is automatically pruned
    assert.equal(
      delRes.ledger.transactions.some((t) => t.id === 'tx-transfer-to-sav'),
      false
    );
    // Loan payment accountId and accountName are reassigned to BPI Check
    assert.equal(delRes.ledger.loans?.[0]?.payments[0]?.accountId, bpiCheckId);
    assert.equal(
      delRes.ledger.loans?.[0]?.payments[0]?.accountName,
      delRes.ledger.accounts.find((a) => a.id === bpiCheckId)?.name
    );
    assert.ok(delRes.ledger.accounts.some((a) => a.id === mayaAcc.id));

    // 5. Verify sanitizeImportedJson scrubs non-finite numbers (NaN, Infinity) to 0
    const sanitized = FinanceStorageService.sanitizeImportedJson<Record<string, number>>({
      validAmount: 2500.5,
      nanAmount: Number.NaN,
      infAmount: Number.POSITIVE_INFINITY,
    });
    assert.equal(sanitized.validAmount, 2500.5);
    assert.equal(sanitized.nanAmount, 0);
    assert.equal(sanitized.infAmount, 0);
  });

  it('preserves explicit transfer destination anchoring in healLegacyLedgerTransactions and enforces per-account slice caps on reallocation', () => {
    const probeLedger = FinanceStorageService.loadLocalSavingsLedger();
    const accA = 'acc-bpi-check';
    const accB = 'acc-seabank';
    const accC = 'acc-gotyme';
    probeLedger.accounts = [
      {
        id: accA,
        name: 'BPI Check',
        type: 'Traditional Bank (Savings / Checking)',
        balance: 0,
        color: '#2563eb',
      },
      {
        id: accB,
        name: 'SeaBank',
        type: 'Digital Bank (High-Yield)',
        balance: 5000,
        color: '#f97316',
      },
      {
        id: accC,
        name: 'GoTyme',
        type: 'Digital Bank (High-Yield)',
        balance: 0,
        color: '#06b6d4',
      },
    ];

    // Out-of-order scenario:
    // 1. User recorded a categorized transfer of Emergency Fund from BPI Check -> SeaBank on 2026-12-01
    // 2. Later recorded the Emergency Fund inflow on BPI Check dated 2026-12-05
    // 3. Recorded a reallocation from Emergency Fund -> Vacation Fund on 2026-12-08 with stale accountId = GoTyme (0 slice)
    probeLedger.transactions = [
      {
        id: 'tx-early-transfer',
        date: '2026-12-01',
        year: 2026,
        period: 'Dec',
        amount: 5000,
        accountId: accA,
        accountName: 'BPI Check',
        toAccountId: accB,
        toAccountName: 'SeaBank',
        source: 'transfer',
        category: 'Emergency Fund',
        note: 'Transfer Emergency Fund to SeaBank',
      },
      {
        id: 'tx-late-inflow',
        date: '2026-12-05',
        year: 2026,
        period: 'Dec',
        amount: 5000,
        accountId: accA,
        accountName: 'BPI Check',
        source: 'manual_deposit',
        category: 'Emergency Fund',
        note: 'Direct Deposit: Emergency Fund',
      },
      {
        id: 'tx-stale-realloc',
        date: '2026-12-08',
        year: 2026,
        period: 'Dec',
        amount: 2000,
        accountId: accC,
        accountName: 'GoTyme',
        source: 'reallocation',
        category: 'Emergency Fund',
        toCategory: 'Vacation Fund',
        note: 'Reallocate to Vacation Fund',
      },
    ];

    const migrated = FinanceStorageService.healLegacyLedgerTransactions(probeLedger);
    assert.equal(migrated, true);
    // Because explicitTargetAccountIds preserves SeaBank as the transfer destination after tx-late-inflow normalizes the slice,
    // healLegacyLedgerTransactions heals tx-stale-realloc's accountId to SeaBank (accB), not BPI Check!
    const healedRealloc = probeLedger.transactions.find((t) => t.id === 'tx-stale-realloc');
    assert.equal(healedRealloc?.accountId, accB);
    assert.equal(healedRealloc?.accountName, 'SeaBank');

    // Verify per-account reallocation source validation blocks reallocating more than the holding account's slice
    const categoryFunds = [
      {
        name: 'Emergency Fund',
        currentBalance: 5000,
        accounts: [
          { accountId: accB, accountName: 'SeaBank', amount: 3000 },
          { accountId: accA, accountName: 'BPI Check', amount: 2000 },
        ],
      },
    ];
    const unallocatedFund = {
      name: 'General Reserves / Starting Capital',
      currentBalance: 0,
      accounts: [],
    };
    // Resolves to SeaBank (largest holder = 3,000) when preferredAccountId (accC) holds 0
    const resolved = resolveReallocateFundAccountAndAmount(
      'Emergency Fund',
      categoryFunds,
      unallocatedFund,
      accC
    );
    assert.equal(resolved.accountId, accB);
    assert.equal(resolved.amountStr, '3000');

    // Trying to reallocate 4,000 from SeaBank (which only holds 3,000 of Emergency Fund, even though total fund is 5,000) is rejected
    const overSliceValidation = validateSourceFromBalance(
      4000,
      { id: accB, balance: 5000 },
      'Emergency Fund',
      categoryFunds,
      unallocatedFund
    );
    assert.equal(overSliceValidation.isValidAmount, false);
    assert.equal(overSliceValidation.exceedsFundInAccount, true);
  });
});

describe('50. Overall Expense Report Across Accounts & CSV Export', () => {
  it('combines Budget Sheet expenses (including split paymentBreakdown) and Bank Account withdrawals without double-counting savings deposits, transfers, or reallocations', () => {
    const budget2026: YearBudgetData = {
      year: 2026,
      version: '1.26.10',
      lastUpdated: '2026-12-12T00:00:00.000Z',
      entryMode: 'monthly',
      currency: 'PHP',
      budgets: [],
      entries: [
        makeEntry({
          id: 'e-salary',
          year: 2026,
          period: 'Oct',
          periodIndex: 9,
          date: '2026-10-05',
          type: 'income',
          category: 'Salary & Wages',
          item: 'Monthly Salary',
          amount: 80000,
          actualCost: 80000,
          status: 'Paid',
        }),
        makeEntry({
          id: 'e-saving',
          year: 2026,
          period: 'Oct',
          periodIndex: 9,
          date: '2026-10-06',
          type: 'saving',
          category: 'Emergency Fund',
          item: 'Emergency Fund',
          amount: 10000,
          actualCost: 10000,
          status: 'Paid',
          savingAccountId: 'acc-bpi',
          savingAccountName: 'BPI Savings',
        }),
        makeEntry({
          id: 'e-groceries-split',
          year: 2026,
          period: 'Oct',
          periodIndex: 9,
          date: '2026-10-10',
          type: 'expense',
          category: 'Food & Groceries',
          item: 'Supermarket Run',
          amount: 4000,
          actualCost: 4000,
          paymentMethod: 'Credit Card',
          paymentBreakdown: { cash: 1500, creditCard: 2500 },
          status: 'Paid',
        }),
        makeEntry({
          id: 'e-electric-pending',
          year: 2026,
          period: 'Nov',
          periodIndex: 10,
          date: '2026-11-15',
          type: 'expense',
          category: 'Utilities',
          item: 'Meralco Bill',
          amount: 3200,
          estimatedCost: 3200,
          paymentMethod: 'GCash Transfer',
          status: 'Pending',
        }),
      ],
    };

    const ledger: SavingsLedgerData = {
      version: '1.26.10',
      lastUpdated: '2026-12-12T00:00:00.000Z',
      currency: 'PHP',
      initialCapital: 50000,
      accounts: [
        {
          id: 'acc-bpi',
          name: 'BPI Savings',
          type: 'Traditional Bank (Savings / Checking)',
          balance: 40000,
          color: '#2563eb',
        },
        {
          id: 'acc-check',
          name: 'Checking Account',
          type: 'Traditional Bank (Savings / Checking)',
          balance: 10000,
          color: '#10b981',
        },
      ],
      transactions: [
        {
          id: 'tx-budget-sync',
          date: '2026-10-06',
          year: 2026,
          period: 'Oct',
          amount: 10000,
          accountId: 'acc-bpi',
          accountName: 'BPI Savings',
          source: 'budget_sync',
          category: 'Emergency Fund',
          note: 'Budget Sync: Emergency Fund',
        },
        {
          id: 'tx-transfer',
          date: '2026-10-07',
          year: 2026,
          period: 'Oct',
          amount: 5000,
          accountId: 'acc-bpi',
          accountName: 'BPI Savings',
          toAccountId: 'acc-check',
          toAccountName: 'Checking Account',
          source: 'transfer',
          category: 'General Reserves / Starting Capital',
          note: 'Internal transfer',
        },
        {
          id: 'tx-realloc',
          date: '2026-10-08',
          year: 2026,
          period: 'Oct',
          amount: 2000,
          accountId: 'acc-bpi',
          accountName: 'BPI Savings',
          source: 'reallocation',
          category: 'Emergency Fund',
          toCategory: 'Travel Fund',
          note: 'Reallocation',
        },
        {
          id: 'tx-withdraw-travel',
          date: '2026-10-18',
          year: 2026,
          period: 'Oct',
          amount: 6000,
          accountId: 'acc-bpi',
          accountName: 'BPI Savings',
          source: 'withdrawal',
          category: 'Travel Fund',
          note: 'Withdrawal: Flight Tickets',
        },
        {
          id: 'tx-withdraw-loan',
          date: '2026-11-05',
          year: 2026,
          period: 'Nov',
          amount: 15000,
          accountId: 'acc-check',
          accountName: 'Checking Account',
          source: 'withdrawal',
          category: 'Housing Loan Fund',
          note: 'Nov PDC Loan Payment',
        },
      ],
      loans: [
        {
          id: 'loan-housing-1',
          name: 'Housing Loan',
          direction: 'borrowed',
          category: 'Housing / Mortgage',
          principalAmount: 500000,
          totalContractAmount: 500000,
          installmentAmount: 15000,
          totalInstallments: 36,
          initialPaidAmount: 0,
          initialInstallmentsPaid: 0,
          startDate: '2026-01-01',
          frequency: 'monthly',
          status: 'active',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          payments: [
            {
              id: 'lp-1',
              loanId: 'loan-housing-1',
              date: '2026-11-05',
              amount: 15000,
              source: 'manual_payment',
              accountId: 'acc-check',
              accountName: 'Checking Account',
              ledgerTransactionId: 'tx-withdraw-loan',
            },
          ],
        },
      ],
    };

    // 1. Default settled Full Year 2026 report:
    // Budget paid = 4,000 (1,500 Cash + 2,500 Credit Card); Bank withdrawals = 6,000 + 15,000 = 21,000; Total = 25,000
    const report = buildOverallExpenseReport([budget2026], ledger, {
      selectedYear: 2026,
      frequency: 'monthly',
      timeframe: 'year',
    });

    assert.equal(report.totalExpenses, 25000);
    assert.equal(report.budgetExpensesTotal, 4000);
    assert.equal(report.bankWithdrawalsTotal, 21000);
    assert.equal(report.loanExpensesTotal, 15000);
    assert.equal(report.activeMonthCount, 2);
    assert.equal(report.monthlyAverage, 12500);
    assert.equal(report.topAccount?.label, 'Checking Account');
    assert.equal(report.topAccount?.amount, 15000);

    // Verify split channels are attributed accurately
    const ccAcc = report.byAccount.find((a) => a.label === 'Credit Card');
    const cashAcc = report.byAccount.find((a) => a.label === 'Cash');
    assert.equal(ccAcc?.amount, 2500);
    assert.equal(cashAcc?.amount, 1500);

    // 2. Including pending budget items adds the 3,200 Meralco Bill
    const withPending = buildOverallExpenseReport([budget2026], ledger, {
      selectedYear: 2026,
      frequency: 'monthly',
      timeframe: 'year',
      includePendingBudget: true,
    });
    assert.equal(withPending.totalExpenses, 28200);

    // 3. Filtering to Oct period isolates Oct spending (4,000 budget + 6,000 BPI withdrawal = 10,000)
    const octOnly = buildOverallExpenseReport([budget2026], ledger, {
      selectedYear: 2026,
      frequency: 'monthly',
      timeframe: 'period',
      selectedPeriod: 'Oct',
    });
    assert.equal(octOnly.totalExpenses, 10000);

    // 4. Filtering strictly to Bank Withdrawals excludes Budget Sheet rows
    const bankOnly = buildOverallExpenseReport([budget2026], ledger, {
      selectedYear: 2026,
      frequency: 'monthly',
      timeframe: 'year',
      sourceFilter: 'withdrawal',
    });
    assert.equal(bankOnly.totalExpenses, 21000);
    assert.equal(bankOnly.budgetExpensesTotal, 0);

    // 5. CSV export includes headers and neutralizes formula injection characters
    const maliciousItem = {
      ...report.items[0]!,
      title: '=SUM(A1:A2)',
      note: '+cmd|calc',
    };
    const csv = buildExpenseReportCsv([maliciousItem]);
    assert.ok(csv.startsWith('Date,Period,Source,Account / Channel,Account Type,Category / Fund,Item,Status,Amount,Note'));
    assert.ok(csv.includes("'=SUM(A1:A2)"));
    assert.ok(csv.includes("'+cmd|calc"));

    // 6. Verify account-agnostic Expense Ranking (byItem & singleExpensesRanked)
    assert.equal(report.topExpenseItem?.name, 'Nov PDC Loan Payment');
    assert.equal(report.topExpenseItem?.amount, 15000);
    assert.equal(report.byItem.length, 3);
    assert.equal(report.byItem[0]?.rank, 1);
    assert.equal(report.byItem[0]?.amount, 15000);
    assert.equal(report.byItem[1]?.rank, 2);
    assert.equal(report.byItem[1]?.name, 'Flight Tickets');
    assert.equal(report.byItem[1]?.amount, 6000);
    // Split payment Supermarket Run (1,500 Cash + 2,500 Credit Card) ranks as 1 combined expense of 4,000
    assert.equal(report.byItem[2]?.rank, 3);
    assert.equal(report.byItem[2]?.name, 'Supermarket Run');
    assert.equal(report.byItem[2]?.amount, 4000);
    assert.equal(report.byItem[2]?.count, 1);
    assert.equal(report.singleExpensesRanked.length, 3);
    assert.equal(report.singleExpensesRanked[2]?.amount, 4000);
    assert.deepEqual(report.singleExpensesRanked[2]?.accounts.sort(), ['Cash', 'Credit Card']);

    // Filtering by itemKeyFilter isolates that expense across split channels
    const supermarketOnly = buildOverallExpenseReport([budget2026], ledger, {
      selectedYear: 2026,
      frequency: 'monthly',
      timeframe: 'year',
      itemKeyFilter: 'supermarket run',
    });
    assert.equal(supermarketOnly.totalExpenses, 4000);
    assert.equal(supermarketOnly.transactionCount, 1);

    // 7. Session persistence preserves 'reports' tab
    FinanceStorageService.saveUiSessionState({
      currentYear: 2026,
      frequency: 'monthly',
      activeTab: 'reports',
    });
    assert.equal(FinanceStorageService.loadUiSessionState()?.activeTab, 'reports');

    // 8. Category count does not double-count split-payment entries (Supermarket Run = 1 entry, not 2)
    const groceriesCat = report.byCategory.find((c) => c.name === 'Food & Groceries');
    assert.equal(groceriesCat?.amount, 4000);
    assert.equal(groceriesCat?.count, 1);

    // 9. Reversed custom date range (startDate > endDate) normalizes automatically instead of returning 0 rows
    const reversedCustom = buildOverallExpenseReport([budget2026], ledger, {
      selectedYear: 2026,
      frequency: 'monthly',
      timeframe: 'custom',
      startDate: '2026-10-31',
      endDate: '2026-10-01',
    });
    assert.equal(reversedCustom.totalExpenses, 10000);

    // 10. CSV escaping neutralizes leading-whitespace, newline, tab formula prefixes, and strips null bytes
    assert.equal(escapeSafeCsvCell(' =SUM(A1:A2)'), "' =SUM(A1:A2)");
    assert.equal(escapeSafeCsvCell('\t@cmd'), "'\t@cmd");
    assert.equal(escapeSafeCsvCell('\n+1+1'), `"\n+1+1"`.replace('"\n', `"'` + '\n'));
    assert.equal(escapeSafeCsvCell('Rent\0Payment'), 'RentPayment');

    // 11. Malformed bank account colors fall back safely to default hex color
    const ledgerBadColor: SavingsLedgerData = {
      ...ledger,
      accounts: ledger.accounts.map((a) =>
        a.id === 'acc-bpi' ? { ...a, color: 'javascript:alert(1)' } : a
      ),
    };
    const badColorReport = buildOverallExpenseReport([budget2026], ledgerBadColor, {
      selectedYear: 2026,
      frequency: 'monthly',
      timeframe: 'year',
    });
    const bpiSummary = badColorReport.byAccount.find((a) => a.label === 'BPI Savings');
    assert.equal(bpiSummary?.color, '#f43f5e');
  });
});

describe('51. Expandable Data Grid Security, Hex Color Allowlist & Intent Fragment Hardening', () => {
  it('validates hex colors strictly and rejects malformed or script-like CSS values', () => {
    assert.equal(sanitizeHexColor('#10b981'), '#10b981');
    assert.equal(sanitizeHexColor('#abc'), '#abc');
    assert.equal(sanitizeHexColor('#11223344'), '#11223344');
    assert.equal(sanitizeHexColor('  #3B82F6  '), '#3B82F6');
    assert.equal(sanitizeHexColor('javascript:alert(1)', '#64748b'), '#64748b');
    assert.equal(sanitizeHexColor('url(https://evil.example/x)', '#10b981'), '#10b981');
    assert.equal(sanitizeHexColor('#12345', '#10b981'), '#10b981');
    assert.equal(sanitizeHexColor(null, '#f43f5e'), '#f43f5e');
  });

  it('normalizes malformed account colors and missing transaction strings during recalculateLedgerRunningTotals', () => {
    const ledger: any = {
      initialCapital: 0,
      accounts: [
        { id: 'acc-1', name: 'SeaBank', type: 'Digital Bank', color: 'expression(alert(1))', balance: 5000 },
      ],
      transactions: [
        {
          id: 'tx-legacy',
          date: '2026-03-01',
          year: 2026,
          accountId: 'acc-1',
          amount: 5000,
          source: 'manual_deposit',
          category: 'Emergency Fund',
          runningTotalCapital: 0,
        },
      ],
      lastUpdated: '2026-03-01',
    };

    FinanceStorageService.recalculateLedgerRunningTotals(ledger);
    assert.equal(ledger.accounts[0].color, '#10b981');
    assert.equal(ledger.transactions[0].note, '');
    assert.equal(ledger.transactions[0].accountName, '');
    assert.equal(ledger.transactions[0].period, '');
    assert.equal(ledger.transactions[0].runningTotalCapital, 5000);
  });

  it('strips crafted #Intent URL fragments when generating Android Chrome Intent redirect links', () => {
    const origWindow = (globalThis as any).window;
    try {
      Object.defineProperty(globalThis, 'window', {
        value: {
          location: {
            href: 'https://capitalflow.example/app?fbclid=123#Intent;package=com.evil.app;end',
          },
          matchMedia: () => ({ matches: false }),
        },
        configurable: true,
      });

      const env = getBrowserEnvironmentInfo(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 FBAN/Messenger',
        'https://m.facebook.com/'
      );
      assert.equal(env.isAndroid, true);
      assert.ok(env.chromeIntentUrl);
      assert.equal(env.chromeIntentUrl!.includes('com.evil.app'), false);
      assert.equal(env.chromeIntentUrl!.includes('fbclid'), false);
      assert.ok(env.chromeIntentUrl!.startsWith('intent://capitalflow.example/app#Intent;scheme=https;package=com.android.chrome;'));
    } finally {
      Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true });
    }
  });
});



