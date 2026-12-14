import {
  BudgetEntry,
  BudgetItemTemplate,
  EntryFrequency,
  EntryType,
  LoanRecord,
  PaymentMethod,
  SavingsLedgerData,
  TemplateBudgetVisibility,
  YearBudgetData,
} from '../types/finance';
import {
  BIWEEKLY_PERIODS,
  DEFAULT_SINKING_FUND_NAMES,
  MONTH_NAMES,
  resolveCanonicalSinkingFundName,
  isTemplateValidForPeriod,
} from '../services/sampleData';

/**
 * Determines whether an income item/category represents regular Salary/Paycheck.
 * Irregular income sources (Extra Income, 13th Month, Bonus, Rental, Apartment, Freelance, Side Hustle)
 * return false so they are only displayed on the sheet when actual income (> 0) is recorded.
 */
export function isRegularSalaryIncome(itemName?: string, categoryName?: string): boolean {
  const itemLower = (itemName || '').toLowerCase().trim();
  const catLower = (categoryName || '').toLowerCase().trim();
  if (
    itemLower.includes('extra income') ||
    itemLower.includes('13th month') ||
    itemLower.includes('bonus') ||
    itemLower.includes('rental') ||
    itemLower.includes('apartment') ||
    itemLower.includes('freelance') ||
    itemLower.includes('side hustle') ||
    itemLower.includes('side income')
  ) {
    return false;
  }
  return (
    itemLower === 'salary' ||
    itemLower.includes('salary') ||
    itemLower.includes('paycheck') ||
    catLower === 'salary' ||
    catLower === 'salary & wages'
  );
}

/**
 * Resolves the effective budget display mode of a template item:
 * - 'displayed': Automatically appears on the budget list every matching period
 * - 'optional': Appears on the budget list marked as Optional (can be toggled on/off on the budget sheet)
 * - 'hidden': Does not automatically display on the budget sheet (available via "From Template" when adding manually)
 */
export function resolveTemplateBudgetVisibility(
  tpl: BudgetItemTemplate
): TemplateBudgetVisibility {
  if (tpl.showInBudget === false) {
    return 'hidden';
  }
  if (tpl.isOptional === true) {
    return 'optional';
  }
  if (tpl.showInBudget === true) {
    return 'displayed';
  }
  // Default fallback when neither showInBudget nor isOptional is explicitly set:
  if (tpl.type === 'income' && !isRegularSalaryIncome(tpl.item, tpl.category)) {
    return 'hidden';
  }
  return 'displayed';
}

/**
 * Applies a TemplateBudgetVisibility mode ('displayed' | 'optional' | 'hidden') to a template item.
 */
export function applyTemplateBudgetVisibility(
  tpl: BudgetItemTemplate,
  mode: TemplateBudgetVisibility
): BudgetItemTemplate {
  if (mode === 'hidden') {
    return {
      ...tpl,
      showInBudget: false,
      isOptional: false,
    };
  }
  if (mode === 'optional') {
    return {
      ...tpl,
      showInBudget: true,
      isOptional: true,
    };
  }
  return {
    ...tpl,
    showInBudget: true,
    isOptional: false,
  };
}

/**
 * Determines whether a template item should automatically display on the budget sheet
 * given whether optional items are currently enabled on the sheet.
 */
export function shouldTemplateDisplayInBudget(
  tpl: BudgetItemTemplate,
  includeOptional: boolean = true
): boolean {
  const mode = resolveTemplateBudgetVisibility(tpl);
  if (mode === 'hidden') return false;
  if (mode === 'optional') return includeOptional;
  return true;
}

/**
 * Aggregates settled (non-Pending) cashflow metrics by period for CashflowChart.
 */
export function aggregateCashflowByPeriod(
  entries: BudgetEntry[],
  frequency: EntryFrequency
): Array<{
  label: string;
  idx: number;
  income: number;
  expense: number;
  saving: number;
  net: number;
  savingsRate: number;
}> {
  const periodLabels =
    frequency === 'monthly' ? MONTH_NAMES : BIWEEKLY_PERIODS.map((p) => p.id);

  const isBiWeeklyPeriod = (p: string) => p.includes('-P1') || p.includes('-P2');
  const hasMonthlyEntries = entries.some((e) => !isBiWeeklyPeriod(e.period) && e.status !== 'Pending');
  const hasBiWeeklyEntries = entries.some((e) => isBiWeeklyPeriod(e.period) && e.status !== 'Pending');

  return periodLabels.map((label, idx) => {
    let income = 0;
    let expense = 0;
    let saving = 0;

    entries.forEach((entry) => {
      if (entry.status === 'Pending') return;
      const matchesDirectly = entry.period === label;
      const matchesMonthlyRollup =
        frequency === 'monthly' &&
        !hasMonthlyEntries &&
        hasBiWeeklyEntries &&
        entry.period.replace(/-P[12]$/i, '') === label;

      if (matchesDirectly || matchesMonthlyRollup) {
        const amt = entry.actualCost ?? entry.amount ?? 0;
        if (entry.type === 'income') income += amt;
        if (entry.type === 'expense') expense += amt;
        if (entry.type === 'saving') saving += amt;
      }
    });

    const net = income - expense;
    const savingsRate = income > 0 ? (saving / income) * 100 : 0;

    return {
      label,
      idx,
      income,
      expense,
      saving,
      net,
      savingsRate,
    };
  });
}

/**
 * Aggregates settled (non-Pending) entries by category for CategoryDonutChart.
 * Prioritizes actualCost ?? amount ?? 0 and filters out zero/negative categories.
 */
export function aggregateCategoryDistribution(
  entries: BudgetEntry[],
  type: EntryType = 'expense'
): {
  categories: Array<{ category: string; amount: number; percentage: number }>;
  totalAmount: number;
} {
  const filteredEntries = entries.filter((e) => e.type === type && e.status !== 'Pending');
  const categoryTotals: Record<string, number> = {};

  filteredEntries.forEach((e) => {
    const amt = e.actualCost ?? e.amount ?? 0;
    if (amt > 0) {
      categoryTotals[e.category] = (categoryTotals[e.category] || 0) + amt;
    }
  });

  const sorted = Object.entries(categoryTotals)
    .map(([category, amount]) => ({ category, amount }))
    .filter((item) => item.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const totalAmount = sorted.reduce((sum, item) => sum + item.amount, 0);

  const categories = sorted.map((item) => ({
    category: item.category,
    amount: item.amount,
    percentage: totalAmount > 0 ? (item.amount / totalAmount) * 100 : 0,
  }));

  return { categories, totalAmount };
}

/**
 * Computes the exported CSV actual amount and variance for a sheet row,
 * ensuring only settled ('Paid') rows with an actual cost contribute to exported actuals.
 */
export function computeCsvRowExportValues(row: {
  type: EntryType;
  estimatedCost?: number;
  actualCost?: number;
  hasActualCost: boolean;
  status?: 'Paid' | 'Pending' | 'Scheduled';
}): { est: number; act: number; diff: number } {
  const est = row.estimatedCost || 0;
  const act = row.hasActualCost && row.status === 'Paid' ? (row.actualCost ?? 0) : 0;
  const diff = row.type === 'income' ? act - est : est - act;
  return { est, act, diff };
}

/**
 * Computes how much was saved this year for each canonical Sinking Fund from budget entries.
 * Uses `entry.actualCost ?? entry.amount ?? 0` and excludes `Pending` entries.
 */
export function computeSinkingFundSavedThisYear(
  entries: BudgetEntry[],
  knownCanonicalPool: string[] = [...DEFAULT_SINKING_FUND_NAMES]
): Map<string, number> {
  const savedByFundKey = new Map<string, number>();

  entries
    .filter((e) => e.type === 'saving')
    .forEach((entry) => {
      const rawItem = (entry.item || entry.description || '').trim();
      if (rawItem.toLowerCase() === 'general reserves / starting capital') {
        return;
      }
      const fundName = resolveCanonicalSinkingFundName(rawItem, entry.category, knownCanonicalPool);
      const trimmed = fundName.trim();
      if (trimmed.toLowerCase() === 'general reserves / starting capital') {
        return;
      }
      const key = trimmed.toLowerCase();
      if (entry.status !== 'Pending') {
        const amt = entry.actualCost ?? entry.amount ?? 0;
        savedByFundKey.set(key, (savedByFundKey.get(key) || 0) + amt);
      }
    });

  return savedByFundKey;
}

/**
 * Normalizes a user-edited monthly target into a template's per-period `defaultEstimatedCost`.
 * Bi-weekly templates occurring in both P1 & P2 divide the monthly target by 2.
 */
export function normalizeMonthlyTargetToTemplateCost(
  monthlyTarget: number,
  frequency?: 'monthly' | 'bi-weekly' | 'both',
  biweeklyPeriod?: 'P1' | 'P2' | 'both'
): number {
  const isBiweeklyBoth =
    frequency === 'bi-weekly' && (!biweeklyPeriod || biweeklyPeriod === 'both');
  return isBiweeklyBoth ? monthlyTarget / 2 : monthlyTarget;
}

/**
 * Computes the annual planned target from a saving template's `defaultEstimatedCost`.
 */
export function computeAnnualTargetFromTemplate(
  defaultEstimatedCost: number,
  frequency?: 'monthly' | 'bi-weekly' | 'both',
  biweeklyPeriod?: 'P1' | 'P2' | 'both'
): number {
  const annualMultiplier =
    frequency === 'bi-weekly' && (!biweeklyPeriod || biweeklyPeriod === 'both') ? 24 : 12;
  return (defaultEstimatedCost || 0) * annualMultiplier;
}

/**
 * Computes the effective principal/contract amount reduced by a LoanPayment.
 * When `interestAmount` is specified on a payment (e.g., an amortization payment where
 * the loan's Remaining Balance tracks principal balance, while the full check/amortization
 * `amount` is deducted from the Bank Account & Goal Fund), only `amount - interestAmount`
 * reduces the loan's Remaining Balance.
 */
export function getLoanPaymentPrincipalPortion(payment: {
  amount?: number;
  interestAmount?: number;
}): number {
  const amt = roundCurrency(Number(payment?.amount) || 0);
  if (amt <= 0) return amt;
  const interest = roundCurrency(
    Math.max(0, Math.min(amt, Number(payment?.interestAmount) || 0))
  );
  return roundCurrency(Math.max(0, amt - interest));
}

/**
 * Computes the diminishing-balance periodic interest for an amortizing loan given its current
 * remaining principal balance and annual interest rate (% p.a.).
 */
export function computePeriodicLoanInterest(
  remainingBalance: number,
  annualInterestRate?: number,
  frequency: 'monthly' | 'bi-weekly' = 'monthly',
  biweeklyPeriod: 'P1' | 'P2' | 'both' = 'both'
): number {
  const bal = Math.max(0, Number(remainingBalance) || 0);
  const rate = Math.max(0, Number(annualInterestRate) || 0);
  if (bal <= 0 || rate <= 0) return 0;
  const periodsPerYear = frequency === 'bi-weekly' && biweeklyPeriod === 'both' ? 24 : 12;
  return roundCurrency((bal * (rate / 100)) / periodsPerYear);
}

/**
 * Computes the standard diminishing-balance P&I annuity and simulates `termsPaid` installments
 * from the original loan principal (`principalAmount`), returning the exact remaining
 * principal balance and prior principal paid (matching Pag-IBIG / bank amortization schedules).
 */
export function computeAmortizingLoanScheduleSummary(
  principalAmount: number,
  annualInterestRate: number,
  totalInstallments: number,
  termsPaid: number = 0,
  frequency: 'monthly' | 'bi-weekly' = 'monthly',
  biweeklyPeriod: 'P1' | 'P2' | 'both' = 'both'
): {
  baseAnnuityPI: number;
  outstandingBalance: number;
  priorPrincipalPaid: number;
} {
  const principal = roundCurrency(Math.max(0, Number(principalAmount) || 0));
  const annualRate = Math.max(0, Number(annualInterestRate) || 0);
  const totalTerms = Math.max(1, Math.floor(Number(totalInstallments) || 1));
  const paidCount = Math.max(0, Math.min(totalTerms, Math.floor(Number(termsPaid) || 0)));

  if (principal <= 0 || annualRate <= 0) {
    return {
      baseAnnuityPI: 0,
      outstandingBalance: principal,
      priorPrincipalPaid: 0,
    };
  }

  const periodsPerYear = frequency === 'bi-weekly' && biweeklyPeriod === 'both' ? 24 : 12;
  const r = annualRate / 100 / periodsPerYear;
  const pow = Math.pow(1 + r, totalTerms);
  const exactAnnuity = (principal * (r * pow)) / (pow - 1);
  const baseAnnuityPI = Math.ceil(exactAnnuity * 100) / 100;

  let balance = principal;
  for (let i = 1; i <= paidCount; i++) {
    const interest = roundCurrency(balance * r);
    const principalPortion = roundCurrency(Math.max(0, baseAnnuityPI - interest));
    balance = roundCurrency(Math.max(0, balance - principalPortion));
  }

  const priorPrincipalPaid = roundCurrency(Math.max(0, principal - balance));
  return {
    baseAnnuityPI,
    outstandingBalance: balance,
    priorPrincipalPaid,
  };
}

/**
 * Computes the complete periodic amortization breakdown (Pure Interest, Monthly Insurance/MRI/Fees,
 * Total Non-Principal Deduction, and Principal Applied) for a loan payment.
 * Uses the remaining principal balance and remaining terms so it stays accurate both initially
 * and after interest-rate repricing.
 */
export function computePeriodicLoanBreakdown(params: {
  remainingBalance: number;
  annualInterestRate?: number;
  periodicInsuranceFee?: number;
  remainingTerms?: number;
  installmentAmount?: number;
  frequency?: 'monthly' | 'bi-weekly';
  biweeklyPeriod?: 'P1' | 'P2' | 'both';
}): {
  interestOnly: number;
  insuranceAndFees: number;
  inferredInsuranceAndFees: number;
  totalNonPrincipal: number;
  baseAnnuityPI: number;
  principalPortion: number;
} {
  const bal = roundCurrency(Math.max(0, Number(params.remainingBalance) || 0));
  const annualRate = Math.max(0, Number(params.annualInterestRate) || 0);
  const instAmt = roundCurrency(Math.max(0, Number(params.installmentAmount) || 0));
  const remTerms = Math.max(0, Math.floor(Number(params.remainingTerms) || 0));
  const frequency = params.frequency || 'monthly';
  const biweeklyPeriod = params.biweeklyPeriod || 'both';
  const hasExplicitMri =
    params.periodicInsuranceFee !== undefined &&
    params.periodicInsuranceFee !== null &&
    !Number.isNaN(Number(params.periodicInsuranceFee));
  const explicitMri = hasExplicitMri
    ? roundCurrency(Math.max(0, Number(params.periodicInsuranceFee) || 0))
    : undefined;

  if (bal <= 0 || (annualRate <= 0 && !explicitMri)) {
    return {
      interestOnly: 0,
      insuranceAndFees: 0,
      inferredInsuranceAndFees: 0,
      totalNonPrincipal: 0,
      baseAnnuityPI: instAmt,
      principalPortion: instAmt,
    };
  }

  const periodsPerYear = frequency === 'bi-weekly' && biweeklyPeriod === 'both' ? 24 : 12;
  const r = annualRate / 100 / periodsPerYear;
  const interestOnly = annualRate > 0 ? roundCurrency(bal * r) : 0;

  let baseAnnuityPI = instAmt;
  if (annualRate > 0 && remTerms > 0) {
    const pow = Math.pow(1 + r, remTerms);
    if (pow > 1) {
      const exactAnnuity = (bal * (r * pow)) / (pow - 1);
      baseAnnuityPI = Math.ceil(exactAnnuity * 100) / 100;
    }
  }

  const inferredInsuranceAndFees =
    annualRate > 0 && instAmt > baseAnnuityPI + 0.005
      ? roundCurrency(instAmt - baseAnnuityPI)
      : 0;

  // Use explicit periodicInsuranceFee if provided (including 0 when the user specifies no MRI);
  // otherwise fall back to inferred difference (Installment - Base P&I) for legacy/auto-detected loans.
  const insuranceAndFees =
    explicitMri !== undefined ? explicitMri : inferredInsuranceAndFees;
  const totalNonPrincipal = roundCurrency(interestOnly + insuranceAndFees);
  const effectiveInstallment = instAmt > 0 ? instAmt : baseAnnuityPI;
  const principalPortion = roundCurrency(Math.max(0, effectiveInstallment - totalNonPrincipal));

  return {
    interestOnly,
    insuranceAndFees,
    inferredInsuranceAndFees,
    totalNonPrincipal,
    baseAnnuityPI,
    principalPortion,
  };
}

/**
 * Computes derived loan metrics including remaining balance, completion status,
 * installment progress, and normalized monthly commitment.
 */
export function computeLoanMetrics(
  loan: LoanRecord,
  itemTemplates: BudgetItemTemplate[] = []
) {
  const paymentsSum = roundCurrency(
    (loan.payments || []).reduce(
      (sum, p) => roundCurrency(sum + getLoanPaymentPrincipalPortion(p)),
      0
    )
  );
  const totalInterestPaid = roundCurrency(
    (loan.payments || []).reduce((sum, p) => {
      const amt = roundCurrency(Math.max(0, Number(p.amount) || 0));
      const interest = roundCurrency(Math.max(0, Math.min(amt, Number(p.interestAmount) || 0)));
      return roundCurrency(sum + interest);
    }, 0)
  );
  const totalCashPaid = roundCurrency(
    (loan.initialPaidAmount || 0) +
      (loan.payments || []).reduce((sum, p) => roundCurrency(sum + (p.amount || 0)), 0)
  );
  const totalPaid = roundCurrency((loan.initialPaidAmount || 0) + paymentsSum);
  const totalContract = roundCurrency(loan.totalContractAmount || 0);
  const remainingBalance = Math.max(0, roundCurrency(totalContract - totalPaid));
  const progressPct = totalContract > 0 ? Math.min(100, (totalPaid / totalContract) * 100) : 0;

  const recordedPaymentsCount = (loan.payments || []).length;
  const initialTerms = loan.initialInstallmentsPaid || 0;
  const estimatedTermsPaid =
    loan.installmentAmount > 0
      ? Math.min(
          loan.totalInstallments || 0,
          Math.floor((totalPaid + 0.01) / loan.installmentAmount)
        )
      : initialTerms + recordedPaymentsCount;
  const termsPaid = Math.max(initialTerms + recordedPaymentsCount, estimatedTermsPaid);
  const totalTerms = loan.totalInstallments || 0;
  const remainingTerms = totalTerms > 0 ? Math.max(0, totalTerms - termsPaid) : 0;
  const isCompleted =
    loan.status === 'completed' || (totalContract > 0 && remainingBalance <= 0.005);

  const monthlyCommitment = isCompleted
    ? 0
    : loan.frequency === 'bi-weekly'
    ? loan.biweeklyPeriod === 'both'
      ? (loan.installmentAmount || 0) * 2
      : loan.installmentAmount || 0
    : loan.installmentAmount || 0;

  const targetTplType = loan.direction === 'borrowed' ? 'expense' : 'income';
  const hasLinkedTemplate = Boolean(
    itemTemplates.some(
      (t) =>
        (loan.linkedTemplateId && t.id === loan.linkedTemplateId) ||
        (t.loanId && t.loanId === loan.id) ||
        (t.type === targetTplType && t.item.trim().toLowerCase() === loan.name.trim().toLowerCase())
    )
  );

  return {
    paymentsSum,
    totalPaid,
    totalInterestPaid,
    totalCashPaid,
    totalContract,
    remainingBalance,
    progressPct,
    termsPaid,
    totalTerms,
    remainingTerms,
    isCompleted,
    monthlyCommitment,
    hasLinkedTemplate,
  };
}

/**
 * Parses a YYYY-MM-DD payment/transaction date string into year, period, and periodIndex
 * without UTC-midnight timezone shift.
 */
export function parseDateToYearAndPeriod(
  dateStr: string,
  fallbackYear: number,
  frequency: EntryFrequency
): {
  year: number;
  monthIdx: number;
  dayOfMonth: number;
  period: string;
  periodIndex: number;
} {
  const dateParts = (dateStr || '').split('-').map((n) => parseInt(n, 10));
  const now = new Date();
  const year =
    dateParts.length === 3 && !isNaN(dateParts[0]) ? dateParts[0] : fallbackYear;
  const monthIdx =
    dateParts.length === 3 && !isNaN(dateParts[1])
      ? Math.max(0, Math.min(11, dateParts[1] - 1))
      : now.getMonth();
  const dayOfMonth =
    dateParts.length === 3 && !isNaN(dateParts[2]) ? dateParts[2] : now.getDate();
  const monthName = MONTH_NAMES[monthIdx] || 'Jan';
  const period =
    frequency === 'bi-weekly'
      ? `${monthName}-${dayOfMonth <= 15 ? 'P1' : 'P2'}`
      : monthName;
  const periodIndex =
    frequency === 'bi-weekly'
      ? Math.max(0, BIWEEKLY_PERIODS.findIndex((p) => p.id === period))
      : monthIdx;

  return {
    year,
    monthIdx,
    dayOfMonth,
    period,
    periodIndex,
  };
}

/**
 * Builds canonical exclusion keys for a budget item/template within a period so that
 * deleting a row from a specific period hides both its templateId and its normalized type:item key.
 */
export function getPeriodItemExclusionKeys(input: {
  templateId?: string;
  type: EntryType;
  item: string;
  loanId?: string;
}): string[] {
  const keys: string[] = [];
  if (input.templateId && input.templateId.trim()) {
    keys.push(input.templateId.trim());
  }
  if (input.loanId && input.loanId.trim()) {
    keys.push(`loan:${input.loanId.trim()}`);
  }
  const cleanItem = (input.item || '').trim().toLowerCase();
  if (cleanItem) {
    keys.push(`${input.type}:${cleanItem}`);
  }
  return Array.from(new Set(keys));
}

/**
 * Checks whether a template item has been explicitly deleted/excluded for a specific period.
 */
export function isTemplateExcludedInPeriod(
  tpl: BudgetItemTemplate,
  period: string,
  excludedPeriodItems?: Record<string, string[]>
): boolean {
  const list = excludedPeriodItems?.[period];
  if (!Array.isArray(list) || list.length === 0) return false;
  const tplKeys = getPeriodItemExclusionKeys({
    templateId: tpl.id,
    type: tpl.type,
    item: tpl.item,
    loanId: tpl.loanId,
  });
  return tplKeys.some((k) => list.includes(k));
}

/**
 * Generates Pending placeholder budget entries for a target period from all valid recurring
 * templates that have not yet been recorded or deleted in that period.
 */
export function buildAutoFillPeriodEntries(
  itemTemplates: BudgetItemTemplate[],
  existingEntries: BudgetEntry[],
  year: number,
  selectedPeriod: string,
  frequency: EntryFrequency,
  accounts: Array<{ id: string; name: string }>,
  isTemplateValidFn: (
    tpl: BudgetItemTemplate,
    freq: EntryFrequency,
    period: string
  ) => boolean,
  options?: {
    includeOptional?: boolean;
    excludedPeriodItems?: Record<string, string[]>;
  }
): {
  validTemplatesCount: number;
  newEntries: Omit<BudgetEntry, 'id' | 'createdAt'>[];
} {
  const includeOptional = options?.includeOptional ?? true;
  const validTemplates = itemTemplates.filter(
    (t) =>
      isTemplateValidFn(t, frequency, selectedPeriod) &&
      shouldTemplateDisplayInBudget(t, includeOptional) &&
      !isTemplateExcludedInPeriod(t, selectedPeriod, options?.excludedPeriodItems)
  );

  if (validTemplates.length === 0) {
    return { validTemplatesCount: 0, newEntries: [] };
  }

  const existingInPeriod = existingEntries.filter((e) => e.period === selectedPeriod);
  const unpopulated = validTemplates.filter((t) => {
    return !existingInPeriod.some(
      (e) =>
        e.type === t.type &&
        (Boolean(t.loanId && e.loanId === t.loanId) ||
          (e.item || e.description || '').toLowerCase().trim() === t.item.toLowerCase().trim())
    );
  });

  if (unpopulated.length === 0) {
    return { validTemplatesCount: validTemplates.length, newEntries: [] };
  }

  let periodIndex = 0;
  let periodDate = `${year}-01-01`;
  if (frequency === 'monthly') {
    periodIndex = Math.max(0, MONTH_NAMES.indexOf(selectedPeriod));
    periodDate = `${year}-${String(periodIndex + 1).padStart(2, '0')}-01`;
  } else {
    const bwIdx = BIWEEKLY_PERIODS.findIndex((p) => p.id === selectedPeriod);
    periodIndex = bwIdx >= 0 ? bwIdx : 0;
    const bw = BIWEEKLY_PERIODS[periodIndex];
    const mIdx = Math.max(0, MONTH_NAMES.indexOf(bw?.approxMonth || 'Jan'));
    const isP2 = bw?.id.endsWith('-P2');
    periodDate = `${year}-${String(mIdx + 1).padStart(2, '0')}-${isP2 ? '16' : '01'}`;
  }

  const defaultAcc = accounts[0];
  const newEntries: Omit<BudgetEntry, 'id' | 'createdAt'>[] = unpopulated.map((t) => {
    const targetAcc = t.defaultSavingAccountId
      ? accounts.find((a) => a.id === t.defaultSavingAccountId) || defaultAcc
      : defaultAcc;
    const estCost = t.defaultEstimatedCost || 0;

    return {
      year,
      period: selectedPeriod,
      periodIndex,
      date: periodDate,
      type: t.type,
      category: t.category,
      item: t.item,
      estimatedCost: estCost,
      actualCost: 0,
      amount: 0,
      paymentMethod: t.defaultPaymentMethod || 'Bank Transfer',
      difference: t.type === 'income' ? -estCost : estCost,
      status: 'Pending',
      reference: 'Auto-filled from template',
      toBeWithdrawn: Boolean(t.toBeWithdrawn),
      isOptional: Boolean(t.isOptional),
      description: t.item || t.category,
      savingAccountId: t.type === 'saving' ? targetAcc?.id : undefined,
      savingAccountName: t.type === 'saving' ? targetAcc?.name : undefined,
      loanId: t.loanId,
    };
  });

  return { validTemplatesCount: validTemplates.length, newEntries };
}

export interface ExpenseSubtotalRowInput {
  estimatedCost: number;
  actualCost: number;
  hasActualCost: boolean;
  status?: 'Paid' | 'Pending' | 'Scheduled';
  paymentMethod?: PaymentMethod;
  paymentBreakdown?: BudgetEntry['paymentBreakdown'];
}

/**
 * Resolves the exact amount to pay/receive for a Pending or Scheduled row:
 * uses the explicit Actual amount when entered (actualCost !== 0), otherwise falls back to Estimated.
 */
export function getPendingAmountToPay(row: {
  estimatedCost?: number;
  actualCost?: number;
  hasActualCost?: boolean;
}): number {
  if (row.hasActualCost && row.actualCost !== undefined && row.actualCost !== 0) {
    return row.actualCost;
  }
  return row.estimatedCost || 0;
}

/**
 * Returns the settled amount allocated to a specific payment channel for a row,
 * supporting both single-channel and 6-channel split payment breakdowns.
 */
export function getChannelAmountForRow(
  row: ExpenseSubtotalRowInput,
  method: PaymentMethod
): number {
  if (!row.hasActualCost || row.status !== 'Paid') return 0;
  if (row.paymentBreakdown) {
    switch (method) {
      case 'Cash':
        return row.paymentBreakdown.cash || 0;
      case 'Credit Card':
        return row.paymentBreakdown.creditCard || 0;
      case 'GCash Transfer':
        return row.paymentBreakdown.gcashTransfer || 0;
      case 'Kath Account':
        return row.paymentBreakdown.kathAccount || 0;
      case 'Checking Account':
        return row.paymentBreakdown.checkAccount || 0;
      case 'Bank Transfer':
        return row.paymentBreakdown.bankTransfer || 0;
      default:
        return 0;
    }
  }
  const effectiveMethod = row.paymentMethod || 'Bank Transfer';
  return effectiveMethod === method ? row.actualCost : 0;
}

/**
 * Computes both Paid actual totals and Projected totals (Paid actuals + Pending/Scheduled actual-or-estimate)
 * per PaymentMethod across a period's expense/saving rows.
 */
export function computePaymentChannelSubtotals(rows: ExpenseSubtotalRowInput[]): {
  paidTotals: Record<PaymentMethod, number>;
  projectedTotals: Record<PaymentMethod, number>;
} {
  const paidTotals: Record<PaymentMethod, number> = {
    Cash: 0,
    'Credit Card': 0,
    'GCash Transfer': 0,
    'Kath Account': 0,
    'Checking Account': 0,
    'Bank Transfer': 0,
    Other: 0,
  };
  const projectedTotals: Record<PaymentMethod, number> = {
    Cash: 0,
    'Credit Card': 0,
    'GCash Transfer': 0,
    'Kath Account': 0,
    'Checking Account': 0,
    'Bank Transfer': 0,
    Other: 0,
  };

  rows.forEach((e) => {
    const isSettled = e.hasActualCost && e.status === 'Paid';
    if (isSettled) {
      if (e.paymentBreakdown) {
        const cash = e.paymentBreakdown.cash || 0;
        const cc = e.paymentBreakdown.creditCard || 0;
        const gcash = e.paymentBreakdown.gcashTransfer || 0;
        const kath = e.paymentBreakdown.kathAccount || 0;
        const check = e.paymentBreakdown.checkAccount || 0;
        const bank = e.paymentBreakdown.bankTransfer || 0;

        paidTotals.Cash += cash;
        paidTotals['Credit Card'] += cc;
        paidTotals['GCash Transfer'] += gcash;
        paidTotals['Kath Account'] += kath;
        paidTotals['Checking Account'] += check;
        paidTotals['Bank Transfer'] += bank;

        projectedTotals.Cash += cash;
        projectedTotals['Credit Card'] += cc;
        projectedTotals['GCash Transfer'] += gcash;
        projectedTotals['Kath Account'] += kath;
        projectedTotals['Checking Account'] += check;
        projectedTotals['Bank Transfer'] += bank;
      } else {
        const method: PaymentMethod = e.paymentMethod || 'Bank Transfer';
        paidTotals[method] = (paidTotals[method] || 0) + e.actualCost;
        projectedTotals[method] = (projectedTotals[method] || 0) + e.actualCost;
      }
    } else if (e.paymentBreakdown) {
      const cash = e.paymentBreakdown.cash || 0;
      const cc = e.paymentBreakdown.creditCard || 0;
      const gcash = e.paymentBreakdown.gcashTransfer || 0;
      const kath = e.paymentBreakdown.kathAccount || 0;
      const check = e.paymentBreakdown.checkAccount || 0;
      const bank = e.paymentBreakdown.bankTransfer || 0;
      const splitSum = cash + cc + gcash + kath + check + bank;
      if (splitSum !== 0) {
        projectedTotals.Cash += cash;
        projectedTotals['Credit Card'] += cc;
        projectedTotals['GCash Transfer'] += gcash;
        projectedTotals['Kath Account'] += kath;
        projectedTotals['Checking Account'] += check;
        projectedTotals['Bank Transfer'] += bank;
      } else {
        const method: PaymentMethod = e.paymentMethod || 'Bank Transfer';
        projectedTotals[method] = (projectedTotals[method] || 0) + getPendingAmountToPay(e);
      }
    } else {
      const method: PaymentMethod = e.paymentMethod || 'Bank Transfer';
      projectedTotals[method] = (projectedTotals[method] || 0) + getPendingAmountToPay(e);
    }
  });

  (Object.keys(paidTotals) as PaymentMethod[]).forEach((k) => {
    paidTotals[k] = Math.round(paidTotals[k] * 100) / 100;
    projectedTotals[k] = Math.round(projectedTotals[k] * 100) / 100;
  });

  return { paidTotals, projectedTotals };
}

/**
 * Returns the pending/scheduled amount allocated to a specific payment channel for a row,
 * supporting both single-channel and 6-channel split payment breakdowns.
 */
export function getPendingChannelAmountForRow(
  row: ExpenseSubtotalRowInput,
  method: PaymentMethod
): number {
  if (row.hasActualCost && row.status === 'Paid') return 0;
  if (row.paymentBreakdown) {
    const cash = row.paymentBreakdown.cash || 0;
    const cc = row.paymentBreakdown.creditCard || 0;
    const gcash = row.paymentBreakdown.gcashTransfer || 0;
    const kath = row.paymentBreakdown.kathAccount || 0;
    const check = row.paymentBreakdown.checkAccount || 0;
    const bank = row.paymentBreakdown.bankTransfer || 0;
    const splitSum = cash + cc + gcash + kath + check + bank;
    if (splitSum !== 0) {
      switch (method) {
        case 'Cash':
          return cash;
        case 'Credit Card':
          return cc;
        case 'GCash Transfer':
          return gcash;
        case 'Kath Account':
          return kath;
        case 'Checking Account':
          return check;
        case 'Bank Transfer':
          return bank;
        default:
          return 0;
      }
    }
  }
  const effectiveMethod = row.paymentMethod || 'Bank Transfer';
  return effectiveMethod === method ? getPendingAmountToPay(row) : 0;
}

/**
 * Computes Estimated, Paid (Actual), Projected (Paid + Pending Actual/Estimates), and Variance
 * for a filtered selection of expense rows, respecting split payment channels when filtered by method.
 */
export function computeFilteredExpenseSubtotals(
  filteredRows: ExpenseSubtotalRowInput[],
  paymentMethodFilter?: PaymentMethod | null
): {
  estimated: number;
  actual: number;
  projected: number;
  pendingToPay: number;
  variance: number;
  paidCount: number;
  totalCount: number;
} {
  let estimated = 0;
  let actual = 0;
  let projected = 0;
  let pendingToPay = 0;
  let paidCount = 0;

  filteredRows.forEach((r) => {
    estimated += r.estimatedCost || 0;
    const isSettled = r.hasActualCost && r.status === 'Paid';
    if (isSettled) {
      paidCount += 1;
      const settledAmt = paymentMethodFilter
        ? getChannelAmountForRow(r, paymentMethodFilter)
        : r.actualCost;
      actual += settledAmt;
      projected += settledAmt;
    } else {
      const pendingAmt = paymentMethodFilter
        ? getPendingChannelAmountForRow(r, paymentMethodFilter)
        : getPendingAmountToPay(r);
      pendingToPay += pendingAmt;
      projected += pendingAmt;
    }
  });

  return {
    estimated: Math.round(estimated * 100) / 100,
    actual: Math.round(actual * 100) / 100,
    projected: Math.round(projected * 100) / 100,
    pendingToPay: Math.round(pendingToPay * 100) / 100,
    variance: Math.round((estimated - projected) * 100) / 100,
    paidCount,
    totalCount: filteredRows.length,
  };
}

/**
 * Resolves the effective estimated, actual, and variance amounts when saving a budget entry
 * (handling "Sync to template" when Estimate was left blank, or Paid items when Actual was left blank).
 */
export function resolveSyncedEntryAndTemplateAmounts(input: {
  rawEstimated: string;
  rawActual: string;
  saveToTemplate: boolean;
  type: EntryType;
  status: 'Paid' | 'Pending' | 'Scheduled';
  itemName: string;
  categoryName: string;
}): { estNum: number; actNum: number; diff: number } {
  let estNum = parseFloat(input.rawEstimated) || 0;
  const trimmedActual = (input.rawActual || '').trim();
  const hasExplicitActual = trimmedActual !== '' && !isNaN(parseFloat(trimmedActual));
  let actNum = hasExplicitActual ? parseFloat(trimmedActual) : 0;

  // If user checked "Sync to template" and only typed Actual (leaving Estimate blank/0),
  // automatically use Actual as Estimate so neither the budget entry nor the template has a blank/0 estimate.
  if (input.saveToTemplate && estNum === 0 && actNum !== 0) {
    estNum = actNum;
  }

  // If user typed into Estimated while leaving Actual blank (not '0' or negative) on a Paid item (or irregular income),
  // automatically copy Estimated to Actual so Paid entries don't accidentally save as ₱0.
  if (
    !hasExplicitActual &&
    estNum !== 0 &&
    (input.status === 'Paid' ||
      (input.type === 'income' && !isRegularSalaryIncome(input.itemName, input.categoryName)))
  ) {
    actNum = estNum;
  }

  const roundedEst = Math.round(estNum * 100) / 100;
  const roundedAct = Math.round(actNum * 100) / 100;
  const diff =
    input.type === 'income'
      ? Math.round((roundedAct - roundedEst) * 100) / 100
      : Math.round((roundedEst - roundedAct) * 100) / 100;
  return { estNum: roundedEst, actNum: roundedAct, diff };
}

/**
 * Computes the settled cashflow surplus from the immediately preceding period
 * and whether it has already been carried over into the selected period.
 */
export function computeCarryOverSurplus(
  entries: BudgetEntry[],
  periodList: string[],
  selectedPeriod: string
): {
  surplus: number;
  hasBeenCarriedOver: boolean;
  prevPeriodName: string;
} {
  const currentIndex = periodList.indexOf(selectedPeriod);
  if (currentIndex <= 0) {
    return { surplus: 0, hasBeenCarriedOver: true, prevPeriodName: '' };
  }
  const prevPeriod = periodList[currentIndex - 1];
  const prevEntries = entries.filter((e) => e.period === prevPeriod && e.status === 'Paid');
  const incAct = prevEntries
    .filter((e) => e.type === 'income')
    .reduce((sum, e) => sum + (e.actualCost ?? e.amount ?? 0), 0);
  const expAct = prevEntries
    .filter((e) => e.type === 'expense' || e.type === 'saving')
    .reduce((sum, e) => sum + (e.actualCost ?? e.amount ?? 0), 0);
  const surplus = incAct - expAct;
  const hasBeenCarriedOver = entries.some(
    (e) => e.period === selectedPeriod && (e.description || e.item || '').includes('Carry-over')
  );
  return { surplus, hasBeenCarriedOver, prevPeriodName: prevPeriod };
}

/**
 * Computes the remaining cash for the current period based on settled income (or estimated starting income
 * if income has not yet been marked Paid) minus settled expenses.
 * When all items are reverted back to pending (0 settled expenses), the remaining cash accurately
 * reverts back to the starting amount (total income).
 */
export function computeCurrentRemainingPaid(input: {
  hasAnyIncomeRecorded: boolean;
  totalIncomeActual: number;
  totalIncomeEstimated: number;
  totalExpensePaid: number;
}): number {
  const baseIncome = input.hasAnyIncomeRecorded
    ? input.totalIncomeActual
    : input.totalIncomeEstimated;
  return Math.round((baseIncome - input.totalExpensePaid) * 100) / 100;
}

/**
 * Formats a monetary number with thousands separators, including 2 decimal places
 * if fractional cents/centavos exist, or when forceDecimals is true.
 */
export function formatCurrency(
  num: number | undefined | null,
  options?: { forceDecimals?: boolean; locale?: string }
): string {
  if (num === undefined || num === null || isNaN(num)) return '0';
  const hasFraction = Math.abs(num - Math.round(num)) > 0.0001;
  const showDecimals = Boolean(options?.forceDecimals || hasFraction);
  return new Intl.NumberFormat(options?.locale || 'en-PH', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(num);
}

/**
 * Computes the active period's projected surplus (Projected Income - Projected Outflows [expenses + savings]),
 * exactly matching the calculation in the Budget Spreadsheet.
 */
export function computePeriodProjectedSurplus(
  budget: {
    entries?: BudgetEntry[];
    itemTemplates?: BudgetItemTemplate[];
    excludedPeriodItems?: Record<string, string[]>;
  },
  period: string,
  frequency: EntryFrequency
): {
  projectedIncome: number;
  projectedExpense: number;
  projectedSurplus: number;
  hasRecordedEntries: boolean;
  hasPaidEntries: boolean;
  currentRemainingPaid: number;
  totalIncomeActual: number;
  totalIncomeEstimated: number;
  totalExpensePaid: number;
  hasAnyIncomeRecorded: boolean;
} {
  const recordedEntries = (budget.entries || []).filter((e) => e.period === period);
  const usedEntryIds = new Set<string>();
  const templates = budget.itemTemplates || [];
  const excludedItems = budget.excludedPeriodItems;

  let projectedIncome = 0;
  let projectedExpense = 0;
  let hasPaidEntries = false;
  let totalIncomeActual = 0;
  let totalIncomeEstimated = 0;
  let hasAnyIncomeRecorded = false;
  let totalExpensePaid = 0;

  // 1. Process templates valid for this period and not excluded
  templates
    .filter((tpl) => isTemplateValidForPeriod(tpl, frequency, period))
    .forEach((tpl) => {
      if (isTemplateExcludedInPeriod(tpl, period, excludedItems)) {
        return;
      }
      const shouldDisplay = shouldTemplateDisplayInBudget(tpl, true);
      const tplItemLower = tpl.item.toLowerCase().trim();
      const tplCanonicalFundLower =
        tpl.type === 'saving'
          ? resolveCanonicalSinkingFundName(tpl.item, tpl.category).toLowerCase()
          : '';
      const matchingCandidates = recordedEntries.filter(
        (e) =>
          !usedEntryIds.has(e.id) &&
          e.type === tpl.type &&
          (Boolean(tpl.loanId && e.loanId === tpl.loanId) ||
            (e.item || e.description || '').toLowerCase().trim() === tplItemLower ||
            (tpl.type === 'saving' &&
              tplCanonicalFundLower.length > 0 &&
              resolveCanonicalSinkingFundName(
                e.item || e.description,
                e.category
              ).toLowerCase() === tplCanonicalFundLower))
      );

      const matchedEntry =
        matchingCandidates.find(
          (e) =>
            (e.actualCost !== undefined ? e.actualCost : e.amount) !== 0 ||
            e.status === 'Paid'
        ) || matchingCandidates[0];

      if (matchedEntry) {
        usedEntryIds.add(matchedEntry.id);
        matchingCandidates.forEach((cand) => {
          const candAct = cand.actualCost !== undefined ? cand.actualCost : cand.amount;
          if (
            cand.id !== matchedEntry.id &&
            cand.reference === 'Auto-filled from template' &&
            cand.status === 'Pending' &&
            candAct === 0
          ) {
            usedEntryIds.add(cand.id);
          }
        });

        const est =
          matchedEntry.estimatedCost !== undefined && matchedEntry.estimatedCost > 0
            ? matchedEntry.estimatedCost
            : tpl.defaultEstimatedCost || 0;
        const act =
          matchedEntry.actualCost !== undefined
            ? matchedEntry.actualCost
            : (matchedEntry.amount || 0);
        const isUneditedAutoFillPlaceholder =
          matchedEntry.reference === 'Auto-filled from template' &&
          matchedEntry.status === 'Pending' &&
          act === 0;
        if (isUneditedAutoFillPlaceholder && !shouldDisplay) {
          return;
        }
        const isPaid = matchedEntry.status === 'Paid';
        if (isPaid) hasPaidEntries = true;

        const cost = isPaid
          ? act
          : getPendingAmountToPay({
              estimatedCost: est,
              actualCost: act,
              hasActualCost: Boolean(act !== 0),
            });

        if (tpl.type === 'income') {
          const isUserManual = matchedEntry.reference !== 'Auto-filled from template';
          if (shouldDisplay || act !== 0 || isUserManual) {
            projectedIncome += cost;
            totalIncomeEstimated += est;
            if (isPaid) {
              totalIncomeActual += act;
              hasAnyIncomeRecorded = true;
            }
          }
        } else {
          projectedExpense += cost;
          if (isPaid) {
            totalExpensePaid += act;
          }
        }
      } else {
        // Virtual estimate pre-populated from template
        if (!shouldDisplay) return;
        const est = tpl.defaultEstimatedCost || 0;
        if (tpl.type === 'income') {
          projectedIncome += est;
          totalIncomeEstimated += est;
        } else {
          projectedExpense += est;
        }
      }
    });

  // 2. Custom recorded entries not matched with any template
  recordedEntries.forEach((entry) => {
    if (!usedEntryIds.has(entry.id)) {
      const est = entry.estimatedCost ?? 0;
      const act =
        entry.actualCost !== undefined ? entry.actualCost : (entry.amount || 0);
      const isPaid = entry.status === 'Paid';
      if (isPaid) hasPaidEntries = true;

      const cost = isPaid
        ? act
        : getPendingAmountToPay({
            estimatedCost: est,
            actualCost: act,
            hasActualCost: Boolean(act !== 0),
          });

      if (entry.type === 'income') {
        const isUserManual = entry.reference !== 'Auto-filled from template';
        if (isRegularSalaryIncome(entry.item, entry.category) || act !== 0 || est !== 0 || isUserManual) {
          projectedIncome += cost;
          totalIncomeEstimated += est;
          if (isPaid) {
            totalIncomeActual += act;
            hasAnyIncomeRecorded = true;
          }
        }
      } else {
        projectedExpense += cost;
        if (isPaid) {
          totalExpensePaid += act;
        }
      }
    }
  });

  const currentRemainingPaid = computeCurrentRemainingPaid({
    hasAnyIncomeRecorded,
    totalIncomeActual: Math.round(totalIncomeActual * 100) / 100,
    totalIncomeEstimated: Math.round(totalIncomeEstimated * 100) / 100,
    totalExpensePaid: Math.round(totalExpensePaid * 100) / 100,
  });

  return {
    projectedIncome: Math.round(projectedIncome * 100) / 100,
    projectedExpense: Math.round(projectedExpense * 100) / 100,
    projectedSurplus: Math.round((projectedIncome - projectedExpense) * 100) / 100,
    hasRecordedEntries: recordedEntries.length > 0,
    hasPaidEntries,
    currentRemainingPaid,
    totalIncomeActual: Math.round(totalIncomeActual * 100) / 100,
    totalIncomeEstimated: Math.round(totalIncomeEstimated * 100) / 100,
    totalExpensePaid: Math.round(totalExpensePaid * 100) / 100,
    hasAnyIncomeRecorded,
  };
}

/**
 * Rounds a currency value to 2 decimal places (centavos) to eliminate IEEE 754 floating-point drift.
 */
export function roundCurrency(val: number): number {
  const num = Number(val) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export interface ReallocateFundSliceLike {
  accountId: string;
  amount: number;
}

export interface ReallocateFundSummaryLike {
  id?: string;
  name: string;
  currentBalance: number;
  accounts: ReallocateFundSliceLike[];
}

/**
 * Resolves the default source Goal Fund when opening the Reallocate modal.
 * Prioritizes an explicit fromFund if provided; otherwise defaults to General Reserves
 * when unallocated balance > 0, or the first Goal Fund with a positive balance.
 */
export function resolveDefaultReallocateSourceFund(
  categoryFunds: ReallocateFundSummaryLike[],
  unallocatedFund?: ReallocateFundSummaryLike,
  explicitFromFund?: string
): string {
  if (explicitFromFund && explicitFromFund.trim()) {
    return explicitFromFund.trim();
  }
  if (unallocatedFund && unallocatedFund.currentBalance > 0) {
    return 'General Reserves / Starting Capital';
  }
  const firstPositiveFund = categoryFunds.find((f) => f.currentBalance > 0);
  if (firstPositiveFund) {
    return firstPositiveFund.name;
  }
  return 'General Reserves / Starting Capital';
}

/**
 * Returns the subset of Bank Accounts where the given Goal Fund holds a positive balance (> 0),
 * ordered by the fund's holding slices (highest balance first).
 */
export function getHoldingAccountsForReallocateFund<T extends { id: string }>(
  fundName: string,
  allAccounts: T[],
  categoryFunds: ReallocateFundSummaryLike[],
  unallocatedFund?: ReallocateFundSummaryLike
): T[] {
  const sourceFundObj =
    fundName.trim().toLowerCase() === 'general reserves / starting capital'
      ? unallocatedFund
      : categoryFunds.find((f) => f.name === fundName);

  if (!sourceFundObj || !Array.isArray(sourceFundObj.accounts)) {
    return [];
  }

  const positiveSlices = sourceFundObj.accounts.filter((a) => a.amount > 0);
  const result: T[] = [];
  for (const slice of positiveSlices) {
    const matchedAcc = allAccounts.find((acc) => acc.id === slice.accountId);
    if (matchedAcc && !result.some((r) => r.id === matchedAcc.id)) {
      result.push(matchedAcc);
    }
  }
  return result;
}

/**
 * Resolves the Bank Account holding a Goal Fund and the available balance to allocate:
 * - When preferredAccountId is undefined (opening modal, changing From Fund, or switching direction):
 *   defaults to the primary Bank Account where the fund resides (highest positive slice) and its available balance.
 * - When preferredAccountId is a specific accountId that holds a positive balance (> 0) for the fund:
 *   uses that accountId and defaults the amount to the fund's available balance in that account.
 * - When preferredAccountId is a specific accountId with 0 balance for the fund:
 *   falls back to the primary Bank Account where the fund resides so a non-holding account cannot be selected.
 * - When preferredAccountId is '' ('All / Unspecified Account'):
 *   uses '' and defaults the amount to the fund's total currentBalance.
 */
export function resolveReallocateFundAccountAndAmount(
  fundName: string,
  categoryFunds: ReallocateFundSummaryLike[],
  unallocatedFund?: ReallocateFundSummaryLike,
  preferredAccountId?: string,
  explicitAmount?: number
): { accountId: string; availableAmount: number; amountStr: string } {
  const sourceFundObj =
    fundName.trim().toLowerCase() === 'general reserves / starting capital'
      ? unallocatedFund
      : categoryFunds.find((f) => f.name === fundName);

  if (preferredAccountId === '') {
    const totalAvail = roundCurrency(
      explicitAmount !== undefined ? explicitAmount : sourceFundObj?.currentBalance ?? 0
    );
    return {
      accountId: '',
      availableAmount: totalAvail,
      amountStr: totalAvail > 0 ? String(totalAvail) : '',
    };
  }

  if (preferredAccountId !== undefined) {
    const specificSlice = sourceFundObj?.accounts.find(
      (a) => a.accountId === preferredAccountId && a.amount > 0
    );
    if (specificSlice) {
      const sliceAvail = roundCurrency(
        explicitAmount !== undefined ? explicitAmount : specificSlice.amount
      );
      return {
        accountId: preferredAccountId,
        availableAmount: sliceAvail,
        amountStr: sliceAvail > 0 ? String(sliceAvail) : '',
      };
    }
  }

  const primarySlice =
    sourceFundObj?.accounts.find((a) => a.amount > 0) || sourceFundObj?.accounts?.[0];
  const resolvedAccId = primarySlice && primarySlice.amount > 0 ? primarySlice.accountId : '';
  const availAmount = roundCurrency(
    explicitAmount !== undefined
      ? explicitAmount
      : primarySlice && primarySlice.amount > 0
      ? primarySlice.amount
      : sourceFundObj?.currentBalance ?? 0
  );

  return {
    accountId: resolvedAccId,
    availableAmount: availAmount,
    amountStr: availAmount > 0 ? String(availAmount) : '',
  };
}

/**
 * Returns the strictly filtered list of Goal Funds (and Unallocated balance if > 0)
 * that currently hold a positive balance (> 0) inside the selected Bank Account for the Withdraw modal.
 */
export function getWithdrawFundsForSelectedAccount<
  TFund extends {
    id: string;
    name: string;
    currentBalance: number;
    accounts: { accountId: string; amount: number }[];
  }
>(
  accountId: string | undefined,
  categoryFunds: TFund[],
  unallocatedFund?: TFund
): {
  namedFundsInAccount: { fund: TFund; inBankAmount: number }[];
  unallocatedInAccount: number;
  hasFundsInSelectedBank: boolean;
} {
  const targetAccId = (accountId || '').trim();
  const namedFunds = categoryFunds.filter((f) => f.id !== 'fund-general-unallocated');
  const namedFundsInAccount = namedFunds
    .map((f) => {
      const slice = f.accounts.find((a) => a.accountId === targetAccId);
      return { fund: f, inBankAmount: roundCurrency(slice?.amount || 0) };
    })
    .filter((item) => item.inBankAmount > 0.005);

  const unallocatedInAccount = roundCurrency(
    unallocatedFund?.accounts.find((a) => a.accountId === targetAccId)?.amount || 0
  );

  return {
    namedFundsInAccount,
    unallocatedInAccount: unallocatedInAccount > 0.005 ? unallocatedInAccount : 0,
    hasFundsInSelectedBank:
      namedFundsInAccount.length > 0 || unallocatedInAccount > 0.005,
  };
}

/**
 * Resolves the default Goal Fund to select in the Withdraw modal for a given Bank Account,
 * ensuring the selected fund always resides in that Bank Account when available.
 */
export function resolveDefaultWithdrawFundForAccount<
  TFund extends {
    id: string;
    name: string;
    currentBalance: number;
    accounts: { accountId: string; amount: number }[];
  }
>(
  accountId: string | undefined,
  categoryFunds: TFund[],
  unallocatedFund?: TFund,
  currentWithdrawCategory?: string,
  preferredFund?: string
): string {
  const { namedFundsInAccount, unallocatedInAccount } =
    getWithdrawFundsForSelectedAccount(accountId, categoryFunds, unallocatedFund);

  if (preferredFund) {
    const isPrefUnalloc =
      preferredFund.trim().toLowerCase() === 'general reserves / starting capital';
    if (
      (isPrefUnalloc && unallocatedInAccount > 0) ||
      namedFundsInAccount.some((item) => item.fund.name === preferredFund)
    ) {
      return preferredFund;
    }
  }

  if (currentWithdrawCategory) {
    const isCurrUnalloc =
      currentWithdrawCategory.trim().toLowerCase() === 'general reserves / starting capital';
    if (namedFundsInAccount.some((item) => item.fund.name === currentWithdrawCategory)) {
      return currentWithdrawCategory;
    }
    if (isCurrUnalloc && unallocatedInAccount > 0) {
      return 'General Reserves / Starting Capital';
    }
  }

  if (namedFundsInAccount.length > 0) {
    return namedFundsInAccount[0].fund.name;
  }

  return 'General Reserves / Starting Capital';
}

/**
 * Resolves the default Goal Fund / Reserve to select in the Transfer Between Bank Accounts modal.
 * Unlike Withdraw (which prioritizes named Goal Funds), generic Bank Account transfers prioritize
 * General Reserves / Unallocated when available in the source Bank Account unless a specific Goal Fund
 * was explicitly requested or is currently selected and present in that account.
 */
export function resolveDefaultTransferFundForAccount<
  TFund extends {
    id: string;
    name: string;
    currentBalance: number;
    accounts: { accountId: string; amount: number }[];
  }
>(
  accountId: string | undefined,
  categoryFunds: TFund[],
  unallocatedFund?: TFund,
  currentTransferCategory?: string,
  preferredFund?: string
): string {
  const { namedFundsInAccount, unallocatedInAccount } =
    getWithdrawFundsForSelectedAccount(accountId, categoryFunds, unallocatedFund);

  if (preferredFund) {
    const isPrefUnalloc =
      preferredFund.trim().toLowerCase() === 'general reserves / starting capital';
    if (isPrefUnalloc && unallocatedInAccount > 0) {
      return 'General Reserves / Starting Capital';
    }
    if (namedFundsInAccount.some((item) => item.fund.name === preferredFund)) {
      return preferredFund;
    }
  }

  if (currentTransferCategory) {
    const isCurrUnalloc =
      currentTransferCategory.trim().toLowerCase() === 'general reserves / starting capital';
    if (isCurrUnalloc && unallocatedInAccount > 0) {
      return 'General Reserves / Starting Capital';
    }
    if (namedFundsInAccount.some((item) => item.fund.name === currentTransferCategory)) {
      return currentTransferCategory;
    }
  }

  if (unallocatedInAccount > 0) {
    return 'General Reserves / Starting Capital';
  }

  if (namedFundsInAccount.length > 0) {
    return namedFundsInAccount[0].fund.name;
  }

  return 'General Reserves / Starting Capital';
}

export interface FundAccountSliceEntry {
  accountId: string;
  accountName: string;
  amount: number;
}

export interface ReconcilableFundInput {
  id: string;
  name: string;
  category: string;
  color: string;
  inflow: number;
  outflow: number;
  accounts: Map<string, FundAccountSliceEntry>;
  txCount: number;
  latestDate?: string;
  plannedAnnualTarget?: number;
  savedThisYear?: number;
  explicitTargetAccountIds?: string[];
}

export interface ReconciledFundAccountSlice {
  accountId: string;
  accountName: string;
  accountType?: string;
  accountColor?: string;
  amount: number;
  percentage: number;
}

export interface ReconciledFundSummary {
  id: string;
  name: string;
  category: string;
  color: string;
  totalInflow: number;
  totalOutflow: number;
  currentBalance: number;
  percentageOfTotal: number;
  accounts: ReconciledFundAccountSlice[];
  transactionCount: number;
  latestDate?: string;
  plannedAnnualTarget?: number;
  savedThisYear?: number;
}

/**
 * Sorts ledger transactions chronologically ascending, ordering same-day transactions
 * as: inflows (budget_sync, manual_deposit, interest_yield) -> transfer/reallocation (by creation timestamp if available, or reallocation before transfer when reallocating into the transferred fund) -> withdrawal.
 */
export function sortLedgerTransactionsForAggregation<
  T extends {
    id?: string;
    date: string;
    source: string;
    category?: string;
    toCategory?: string;
  }
>(transactions: T[]): T[] {
  const sourceOrder = (source: string): number => {
    if (
      source === 'budget_sync' ||
      source === 'manual_deposit' ||
      source === 'interest_yield'
    ) {
      return 0;
    }
    if (source === 'transfer') return 1;
    if (source === 'reallocation') return 2;
    if (source === 'withdrawal') return 3;
    return 4;
  };

  const extractManualTimestamp = (id?: string): number | null => {
    if (!id) return null;
    const match = /^tx-manual-(\d{10,})-/.exec(id);
    return match ? Number(match[1]) : null;
  };

  return [...transactions].sort((a, b) => {
    const timeA = new Date(a.date).getTime();
    const timeB = new Date(b.date).getTime();
    const safeA = Number.isNaN(timeA) ? 0 : timeA;
    const safeB = Number.isNaN(timeB) ? 0 : timeB;
    if (safeA !== safeB) {
      return safeA - safeB;
    }
    const tsA = extractManualTimestamp(a.id);
    const tsB = extractManualTimestamp(b.id);
    if (tsA !== null && tsB !== null && tsA !== tsB) {
      return tsA - tsB;
    }
    const orderA = sourceOrder(a.source);
    const orderB = sourceOrder(b.source);
    if (
      (orderA === 1 || orderA === 2) &&
      (orderB === 1 || orderB === 2)
    ) {
      // If a same-day reallocation credits the exact fund that a same-day transfer moves (and timestamps don't order them), run the reallocation first
      const aCat = (a.category || '').trim().toLowerCase();
      const aToCat = (a.toCategory || '').trim().toLowerCase();
      const bCat = (b.category || '').trim().toLowerCase();
      const bToCat = (b.toCategory || '').trim().toLowerCase();
      if (
        a.source === 'reallocation' &&
        b.source === 'transfer' &&
        aToCat &&
        aToCat === bCat
      ) {
        return -1;
      }
      if (
        b.source === 'reallocation' &&
        a.source === 'transfer' &&
        bToCat &&
        bToCat === aCat
      ) {
        return 1;
      }
    }
    return orderA - orderB;
  });
}

/**
 * Normalizes a Goal Fund's per-account slices against its current net balance:
 * - Clears any negative slices (< 0) to 0 when currentNetBalance > 0
 * - Clamps positive slices so sum(positiveSlices) never exceeds currentNetBalance,
 *   preserving slices in preferredKeepAccountIds (such as explicit transfer targets) first.
 */
export function normalizeFundAccountSlices(
  accountsMap: Map<string, FundAccountSliceEntry>,
  currentNetBalance: number,
  preferredKeepAccountIds?: string[]
): void {
  const net = roundCurrency(Math.max(0, currentNetBalance));
  if (net <= 0.005) return;

  for (const [accId, entry] of accountsMap.entries()) {
    if (entry.amount < 0) {
      entry.amount = 0;
      accountsMap.set(accId, entry);
    }
  }

  const keepSet = new Set(preferredKeepAccountIds || []);
  const positiveEntries = Array.from(accountsMap.values()).filter(
    (s) => s.amount > 0.005
  );
  const posSum = roundCurrency(
    positiveEntries.reduce((sum, s) => sum + s.amount, 0)
  );
  if (posSum <= net + 0.005) return;

  let excess = roundCurrency(posSum - net);
  // Deduct excess from non-preferred accounts first, then from smaller slices
  const orderedForDeduction = [...positiveEntries].sort((a, b) => {
    const aKeep = keepSet.has(a.accountId);
    const bKeep = keepSet.has(b.accountId);
    if (aKeep !== bKeep) return aKeep ? 1 : -1;
    return a.amount - b.amount;
  });

  for (const entry of orderedForDeduction) {
    if (excess <= 0.005) break;
    const deduct = roundCurrency(Math.min(entry.amount, excess));
    entry.amount = roundCurrency(entry.amount - deduct);
    accountsMap.set(entry.accountId, entry);
    excess = roundCurrency(excess - deduct);
  }
}

/**
 * Moves a Goal Fund's slice from `fromAccountId` to `toAccountId` during a categorized bank transfer.
 * Unlike withdrawals, a transfer never creates negative slices when the fund has a positive net balance,
 * never deducts from `toAccountId` only to re-add it, and never inflates positive slices above the fund's net balance.
 */
export function applyFundSliceTransfer(
  accountsMap: Map<string, FundAccountSliceEntry>,
  currentNetBalance: number,
  fromAccountId: string | undefined,
  fromAccountName: string,
  toAccountId: string | undefined,
  toAccountName: string,
  amount: number,
  explicitTargetAccountIds?: string[]
): void {
  const transferAmt = roundCurrency(Math.max(0, amount));
  const fromId = (fromAccountId || '').trim();
  const toId = (toAccountId || '').trim();
  if (transferAmt <= 0 || !toId || fromId === toId) return;

  const net = roundCurrency(Math.max(0, currentNetBalance));
  if (net > 0.005) {
    normalizeFundAccountSlices(accountsMap, net, explicitTargetAccountIds);
  }

  if (explicitTargetAccountIds) {
    const fromIdx = explicitTargetAccountIds.indexOf(fromId);
    if (fromIdx !== -1) {
      explicitTargetAccountIds.splice(fromIdx, 1);
    }
    const existingToIdx = explicitTargetAccountIds.indexOf(toId);
    if (existingToIdx !== -1) {
      explicitTargetAccountIds.splice(existingToIdx, 1);
    }
    explicitTargetAccountIds.unshift(toId);
  }

  const effectiveCap =
    net > 0.005 ? roundCurrency(Math.min(transferAmt, net)) : transferAmt;
  let rem = effectiveCap;
  let deductedFromNonTarget = 0;

  if (fromId) {
    const fromSlice = accountsMap.get(fromId);
    if (fromSlice && fromSlice.amount > 0.005) {
      const take = roundCurrency(Math.min(rem, fromSlice.amount));
      fromSlice.amount = roundCurrency(fromSlice.amount - take);
      accountsMap.set(fromId, fromSlice);
      rem = roundCurrency(rem - take);
      deductedFromNonTarget = roundCurrency(deductedFromNonTarget + take);
    }
  }

  if (rem > 0.005) {
    const otherHolders = Array.from(accountsMap.values())
      .filter(
        (s) => s.amount > 0.005 && s.accountId !== fromId && s.accountId !== toId
      )
      .sort((a, b) => b.amount - a.amount);

    for (const holder of otherHolders) {
      if (rem <= 0.005) break;
      const take = roundCurrency(Math.min(rem, holder.amount));
      holder.amount = roundCurrency(holder.amount - take);
      accountsMap.set(holder.accountId, holder);
      rem = roundCurrency(rem - take);
      deductedFromNonTarget = roundCurrency(deductedFromNonTarget + take);
    }
  }

  if (deductedFromNonTarget > 0.005) {
    const toSlice = accountsMap.get(toId) || {
      accountId: toId,
      accountName: toAccountName,
      amount: 0,
    };
    toSlice.accountName = toAccountName || toSlice.accountName;
    toSlice.amount = roundCurrency(toSlice.amount + deductedFromNonTarget);
    accountsMap.set(toId, toSlice);
  } else if (net <= 0.005) {
    // Transfer occurred chronologically before the fund's inflow transactions: record pending shift
    if (fromId) {
      const fromSlice = accountsMap.get(fromId) || {
        accountId: fromId,
        accountName: fromAccountName,
        amount: 0,
      };
      fromSlice.amount = roundCurrency(fromSlice.amount - effectiveCap);
      accountsMap.set(fromId, fromSlice);
    }
    const toSlice = accountsMap.get(toId) || {
      accountId: toId,
      accountName: toAccountName,
      amount: 0,
    };
    toSlice.accountName = toAccountName || toSlice.accountName;
    toSlice.amount = roundCurrency(toSlice.amount + effectiveCap);
    accountsMap.set(toId, toSlice);
  }

  if (net > 0.005) {
    normalizeFundAccountSlices(accountsMap, net, explicitTargetAccountIds);
  }
}

/**
 * Deducts an outflow (withdrawal, transfer, or reallocation) from a Goal Fund's per-account slices.
 * Prioritizes preferredAccountId up to its positive slice balance, then spills over to any other
 * bank account slices holding a positive balance for this fund so ghost positive slices are never left behind.
 * Returns the exact account deductions made so reallocations can credit the target fund in the holding account(s).
 */
export function applyFundSliceOutflow(
  accountsMap: Map<string, FundAccountSliceEntry>,
  preferredAccountId: string | undefined,
  preferredAccountName: string,
  amount: number
): FundAccountSliceEntry[] {
  let rem = roundCurrency(Math.max(0, amount));
  const deductions: FundAccountSliceEntry[] = [];
  if (rem <= 0) return deductions;

  const prefId = (preferredAccountId || '').trim();
  if (prefId) {
    const prefSlice = accountsMap.get(prefId);
    if (prefSlice && prefSlice.amount > 0.005) {
      const take = roundCurrency(Math.min(rem, prefSlice.amount));
      prefSlice.amount = roundCurrency(prefSlice.amount - take);
      accountsMap.set(prefId, prefSlice);
      rem = roundCurrency(rem - take);
      deductions.push({
        accountId: prefId,
        accountName: prefSlice.accountName || preferredAccountName,
        amount: take,
      });
    }
  }

  if (rem > 0.005) {
    const positiveHolders = Array.from(accountsMap.values())
      .filter((s) => s.amount > 0.005 && s.accountId !== prefId)
      .sort((a, b) => b.amount - a.amount);

    for (const holder of positiveHolders) {
      if (rem <= 0.005) break;
      const take = roundCurrency(Math.min(rem, holder.amount));
      holder.amount = roundCurrency(holder.amount - take);
      accountsMap.set(holder.accountId, holder);
      rem = roundCurrency(rem - take);
      deductions.push({
        accountId: holder.accountId,
        accountName: holder.accountName,
        amount: take,
      });
    }
  }

  if (rem > 0.005 && prefId) {
    const fallback = accountsMap.get(prefId) || {
      accountId: prefId,
      accountName: preferredAccountName,
      amount: 0,
    };
    fallback.amount = roundCurrency(fallback.amount - rem);
    accountsMap.set(prefId, fallback);
    deductions.push({
      accountId: prefId,
      accountName: fallback.accountName || preferredAccountName,
      amount: rem,
    });
  }

  return deductions;
}

/**
 * Reconciles Goal Fund balances and per-Bank-Account slices:
 * 1. Any Goal Fund with net balance <= 0 has its account slices cleared (never shows as Earmarked when zeroed).
 * 2. Any Goal Fund where positive slices exceed its net balance has the excess absorbed so sum(slices) === net.
 * 3. Any Bank Account where earmarked slices exceed the account's physical balance shifts the overflow
 *    to receiving/available Bank Accounts with free unallocated capacity, or caps slices at the account's balance.
 */
export interface CrossAccountFundSpillover {
  fromAccountId: string;
  absorbedByAccountId: string;
  amount: number;
}

export function reconcileFundAndAccountSlices(
  rawFunds: ReconcilableFundInput[],
  accounts: {
    id: string;
    name: string;
    type?: string;
    color?: string;
    balance: number;
  }[],
  totalCapital: number,
  transfers?: { accountId: string; toAccountId?: string; amount: number }[],
  spillovers?: CrossAccountFundSpillover[]
): {
  reconciledFunds: ReconciledFundSummary[];
  categorizedNetSum: number;
} {
  const reconciledFunds: ReconciledFundSummary[] = [];
  const explicitTargetByFundId = new Map<string, Set<string>>();

  // Map: sourceAccountId -> Map<absorbedByAccountId, remainingCredit>
  const spilloverCredits = new Map<string, Map<string, number>>();
  const recordSpilloverCredit = (
    fromAccountId: string,
    absorbedByAccountId: string,
    amount: number
  ) => {
    if (
      !fromAccountId ||
      !absorbedByAccountId ||
      fromAccountId === absorbedByAccountId ||
      amount <= 0.005
    ) {
      return;
    }
    let inner = spilloverCredits.get(fromAccountId);
    if (!inner) {
      inner = new Map<string, number>();
      spilloverCredits.set(fromAccountId, inner);
    }
    inner.set(
      absorbedByAccountId,
      roundCurrency((inner.get(absorbedByAccountId) || 0) + amount)
    );
  };

  (spillovers || []).forEach((s) => {
    recordSpilloverCredit(s.fromAccountId, s.absorbedByAccountId, s.amount);
  });

  for (const f of rawFunds) {
    if (
      f.category?.trim().toLowerCase() === 'unallocated cash pool' ||
      f.name.trim().toLowerCase() === 'unallocated cash pool' ||
      f.name.trim().toLowerCase() === 'general reserves / starting capital'
    ) {
      continue;
    }

    const explicitTargets = new Set(f.explicitTargetAccountIds || []);
    explicitTargetByFundId.set(f.id, explicitTargets);

    const net = Math.max(0, roundCurrency(f.inflow - f.outflow));

    const negativeSlices = Array.from(f.accounts.values())
      .filter((a) => a.amount < -0.005)
      .map((a) => ({
        accountId: a.accountId,
        deficit: roundCurrency(Math.abs(a.amount)),
      }));

    // Guarantee 1: A zeroed Goal Fund (net <= 0.005) has zero slices in any bank account
    if (net <= 0.005) {
      if (negativeSlices.length > 0) {
        const posWhenZeroed = Array.from(f.accounts.values())
          .filter((a) => a.amount > 0.005)
          .map((a) => ({
            accountId: a.accountId,
            avail: roundCurrency(a.amount),
          }));
        for (const neg of negativeSlices) {
          for (const pos of posWhenZeroed) {
            if (neg.deficit <= 0.005) break;
            if (pos.avail <= 0.005 || pos.accountId === neg.accountId) continue;
            const paired = roundCurrency(Math.min(neg.deficit, pos.avail));
            recordSpilloverCredit(neg.accountId, pos.accountId, paired);
            neg.deficit = roundCurrency(neg.deficit - paired);
            pos.avail = roundCurrency(pos.avail - paired);
          }
        }
      }

      reconciledFunds.push({
        id: f.id,
        name: f.name,
        category: f.category,
        color: f.color,
        totalInflow: roundCurrency(f.inflow),
        totalOutflow: roundCurrency(f.outflow),
        currentBalance: 0,
        percentageOfTotal: 0,
        accounts: [],
        transactionCount: f.txCount,
        latestDate: f.latestDate,
        plannedAnnualTarget: f.plannedAnnualTarget,
        savedThisYear: f.savedThisYear,
      });
      continue;
    }

    // Collect positive slices for existing accounts (or fallback), putting explicit transfer targets first so Guarantee 2 preserves them
    const positiveSlices = Array.from(f.accounts.values())
      .filter((a) => a.amount > 0.005)
      .map((a) => ({
        accountId: a.accountId,
        accountName: a.accountName,
        amount: roundCurrency(a.amount),
      }))
      .sort((a, b) => {
        const aExplicit = explicitTargets.has(a.accountId);
        const bExplicit = explicitTargets.has(b.accountId);
        if (aExplicit !== bExplicit) return aExplicit ? -1 : 1;
        return b.amount - a.amount;
      });

    // Guarantee 2: Sum of positive account slices for a fund never exceeds its net balance
    const posSum = roundCurrency(
      positiveSlices.reduce((sum, s) => sum + s.amount, 0)
    );
    if (posSum > net + 0.005) {
      let excess = roundCurrency(posSum - net);
      for (let i = positiveSlices.length - 1; i >= 0 && excess > 0.005; i--) {
        const deduct = roundCurrency(Math.min(positiveSlices[i].amount, excess));
        positiveSlices[i].amount = roundCurrency(positiveSlices[i].amount - deduct);
        excess = roundCurrency(excess - deduct);

        let remToPair = deduct;
        for (const neg of negativeSlices) {
          if (remToPair <= 0.005) break;
          if (neg.deficit <= 0.005 || neg.accountId === positiveSlices[i].accountId) continue;
          const paired = roundCurrency(Math.min(remToPair, neg.deficit));
          recordSpilloverCredit(neg.accountId, positiveSlices[i].accountId, paired);
          neg.deficit = roundCurrency(neg.deficit - paired);
          remToPair = roundCurrency(remToPair - paired);
        }
      }
    }

    const accList: ReconciledFundAccountSlice[] = positiveSlices
      .filter((a) => a.amount > 0.005)
      .map((a) => {
        const accInfo = accounts.find((acc) => acc.id === a.accountId);
        return {
          accountId: a.accountId,
          accountName: accInfo ? accInfo.name : a.accountName,
          accountType: accInfo?.type,
          accountColor: accInfo?.color || '#10b981',
          amount: a.amount,
          percentage: net > 0 ? (a.amount / net) * 100 : 0,
        };
      })
      .sort((a, b) => b.amount - a.amount);

    reconciledFunds.push({
      id: f.id,
      name: f.name,
      category: f.category,
      color: f.color,
      totalInflow: roundCurrency(f.inflow),
      totalOutflow: roundCurrency(f.outflow),
      currentBalance: net,
      percentageOfTotal: totalCapital > 0 ? (net / totalCapital) * 100 : 0,
      accounts: accList,
      transactionCount: f.txCount,
      latestDate: f.latestDate,
      plannedAnnualTarget: f.plannedAnnualTarget,
      savedThisYear: f.savedThisYear,
    });
  }

  // Guarantee 3: Per-Bank-Account capacity & transfer/spillover overflow reconciliation
  const getUsedInAccount = (accountId: string): number =>
    roundCurrency(
      reconciledFunds.reduce((sum, rf) => {
        const match = rf.accounts.find((a) => a.accountId === accountId);
        return sum + (match ? match.amount : 0);
      }, 0)
    );

  const shiftSliceToTarget = (
    rf: ReconciledFundSummary,
    sourceSlice: ReconciledFundAccountSlice,
    targetAcc: {
      id: string;
      name: string;
      type?: string;
      color?: string;
      balance: number;
    },
    shiftAmt: number
  ) => {
    sourceSlice.amount = roundCurrency(sourceSlice.amount - shiftAmt);
    const existingTargetSlice = rf.accounts.find(
      (a) => a.accountId === targetAcc.id
    );
    if (existingTargetSlice) {
      existingTargetSlice.amount = roundCurrency(
        existingTargetSlice.amount + shiftAmt
      );
    } else {
      rf.accounts.push({
        accountId: targetAcc.id,
        accountName: targetAcc.name,
        accountType: targetAcc.type,
        accountColor: targetAcc.color || '#10b981',
        amount: shiftAmt,
        percentage: 0,
      });
    }
  };

  for (const acc of accounts) {
    const accCap = Math.max(0, roundCurrency(acc.balance));
    const usedInAcc = getUsedInAccount(acc.id);
    if (usedInAcc <= accCap + 0.005) continue;

    let overflow = roundCurrency(usedInAcc - accCap);

    // Prioritize destination accounts that received transfers from this account
    const transferTargetIds = new Set(
      (transfers || [])
        .filter((t) => t.accountId === acc.id && t.toAccountId)
        .map((t) => t.toAccountId!)
    );

    const accSpilloverMap = spilloverCredits.get(acc.id);

    // Shift non-explicitly-anchored funds out of this account first so explicitly transferred Goal Funds remain in their target bank
    const fundsInAccOrdered = [...reconciledFunds].sort((a, b) => {
      const aAnchored = Boolean(explicitTargetByFundId.get(a.id)?.has(acc.id));
      const bAnchored = Boolean(explicitTargetByFundId.get(b.id)?.has(acc.id));
      if (aAnchored !== bAnchored) return aAnchored ? 1 : -1;
      return 0;
    });

    for (const rf of fundsInAccOrdered) {
      if (overflow <= 0.005) break;
      const sliceIdx = rf.accounts.findIndex((a) => a.accountId === acc.id);
      if (sliceIdx === -1) continue;

      const slice = rf.accounts[sliceIdx];
      let sliceToMove = roundCurrency(Math.min(slice.amount, overflow));
      if (sliceToMove <= 0.005) continue;

      // Pass 1: Direct 1-to-1 swap into the exact Bank Account(s) where the withdrawn Goal Fund was deducted via spillover
      if (accSpilloverMap && accSpilloverMap.size > 0) {
        const spilloverTargets = accounts
          .filter((other) => other.id !== acc.id)
          .map((other) => ({
            acc: other,
            free: Math.max(0, roundCurrency(other.balance - getUsedInAccount(other.id))),
            credit: roundCurrency(accSpilloverMap.get(other.id) || 0),
          }))
          .filter((c) => c.free > 0.005 && c.credit > 0.005)
          .sort((a, b) => b.credit - a.credit);

        for (const target of spilloverTargets) {
          if (sliceToMove <= 0.005) break;
          const shiftAmt = roundCurrency(
            Math.min(sliceToMove, target.free, target.credit)
          );
          if (shiftAmt <= 0.005) continue;

          shiftSliceToTarget(rf, slice, target.acc, shiftAmt);
          sliceToMove = roundCurrency(sliceToMove - shiftAmt);
          overflow = roundCurrency(overflow - shiftAmt);
          accSpilloverMap.set(
            target.acc.id,
            roundCurrency(target.credit - shiftAmt)
          );
        }
      }

      // Pass 2: If overflow still remains (e.g. withdrawal exceeded the Goal Fund's total balance across all accounts), use Transfer Targets & Unallocated capacity
      if (sliceToMove > 0.005) {
        const candidateTargets = accounts
          .filter((other) => other.id !== acc.id)
          .map((other) => ({
            acc: other,
            free: Math.max(0, roundCurrency(other.balance - getUsedInAccount(other.id))),
            isTransferTarget: transferTargetIds.has(other.id),
          }))
          .filter((c) => c.free > 0.005)
          .sort((a, b) => {
            if (a.isTransferTarget !== b.isTransferTarget) {
              return a.isTransferTarget ? -1 : 1;
            }
            return b.free - a.free;
          });

        for (const target of candidateTargets) {
          if (sliceToMove <= 0.005) break;
          const shiftAmt = roundCurrency(Math.min(sliceToMove, target.free));
          if (shiftAmt <= 0.005) continue;

          shiftSliceToTarget(rf, slice, target.acc, shiftAmt);
          sliceToMove = roundCurrency(sliceToMove - shiftAmt);
          overflow = roundCurrency(overflow - shiftAmt);
        }
      }

      // If overflow still remains in this account because total account balances are lower than earmarked sums, cap the slice
      if (sliceToMove > 0.005 && overflow > 0.005) {
        const capDeduct = roundCurrency(Math.min(slice.amount, sliceToMove));
        slice.amount = roundCurrency(slice.amount - capDeduct);
        overflow = roundCurrency(overflow - capDeduct);
      }
    }
  }

  let categorizedNetSum = 0;
  for (const rf of reconciledFunds) {
    rf.accounts = rf.accounts
      .filter((a) => a.amount > 0.005)
      .sort((a, b) => b.amount - a.amount);

    const slicesSum = roundCurrency(
      rf.accounts.reduce((sum, a) => sum + a.amount, 0)
    );
    // Keep currentBalance synced if slices were capped by a zeroed bank account
    if (rf.accounts.length === 0 && accounts.length > 0 && totalCapital < rf.currentBalance) {
      rf.currentBalance = 0;
    } else if (slicesSum > 0 && slicesSum < rf.currentBalance) {
      rf.currentBalance = slicesSum;
    }

    rf.percentageOfTotal =
      totalCapital > 0 ? (rf.currentBalance / totalCapital) * 100 : 0;
    for (const a of rf.accounts) {
      a.percentage =
        rf.currentBalance > 0 ? (a.amount / rf.currentBalance) * 100 : 0;
    }
    categorizedNetSum = roundCurrency(categorizedNetSum + rf.currentBalance);
  }

  return { reconciledFunds, categorizedNetSum };
}

export interface SourceFromBalanceValidationResult {
  accountBalance: number;
  fundInAccountBalance: number;
  fundTotalBalance: number;
  maxAvailable: number;
  exceedsFundInAccount: boolean;
  exceedsAccountBalance: boolean;
  isValidAmount: boolean;
}

/**
 * Validates that a transfer, withdrawal, or reallocation amount does not exceed:
 * 1. The selected Goal Fund's balance held inside the selected "From" Bank Account (`fundInAccountBalance`)
 * 2. The selected "From" Bank Account's physical balance (`accountBalance`)
 */
export function validateSourceFromBalance<T extends ReallocateFundSummaryLike>(
  amount: number,
  fromAccount: { id: string; balance: number } | undefined,
  fundCategory: string | undefined,
  categoryFunds: T[],
  unallocatedFund: T | undefined,
  priorSameAccountRefund: number = 0,
  priorSameFundInAccountRefund: number = 0
): SourceFromBalanceValidationResult {
  const safeAmt = Number.isFinite(amount) ? roundCurrency(amount) : 0;
  const accountBalance = roundCurrency(
    Math.max(0, (fromAccount?.balance || 0) + priorSameAccountRefund)
  );
  const rawCat = (fundCategory || 'General Reserves / Starting Capital').trim();
  const isGeneral = rawCat.toLowerCase() === 'general reserves / starting capital' || !rawCat;
  const targetFundObj = isGeneral
    ? unallocatedFund
    : categoryFunds.find((f) => f.name.toLowerCase() === rawCat.toLowerCase());
  const rawSlice = fromAccount
    ? targetFundObj?.accounts.find((a) => a.accountId === fromAccount.id)?.amount ?? 0
    : targetFundObj?.currentBalance ?? 0;
  const fundInAccountBalance = roundCurrency(
    Math.max(0, rawSlice + priorSameFundInAccountRefund)
  );
  const fundTotalBalance = roundCurrency(
    Math.max(0, (targetFundObj?.currentBalance || 0) + priorSameFundInAccountRefund)
  );
  const maxAvailable = roundCurrency(Math.max(0, Math.min(accountBalance, fundInAccountBalance)));
  const exceedsFundInAccount = safeAmt > fundInAccountBalance + 0.005;
  const exceedsAccountBalance = safeAmt > accountBalance + 0.005;
  const isValidAmount =
    safeAmt > 0 && !exceedsFundInAccount && !exceedsAccountBalance && maxAvailable > 0;

  return {
    accountBalance,
    fundInAccountBalance,
    fundTotalBalance,
    maxAvailable,
    exceedsFundInAccount,
    exceedsAccountBalance,
    isValidAmount,
  };
}

export type ExpenseReportTimeframe = 'year' | 'period' | 'all_time' | 'custom';
export type ExpenseReportSourceFilter = 'all' | 'budget' | 'withdrawal';
export type UnifiedExpenseSourceType =
  | 'budget_expense'
  | 'budget_loan'
  | 'bank_withdrawal'
  | 'bank_loan';

export interface UnifiedExpenseItem {
  id: string;
  parentId: string;
  date: string; // YYYY-MM-DD
  year: number;
  monthIndex: number; // 0-11
  monthKey: string; // YYYY-MM
  period: string;
  title: string;
  category: string;
  accountKey: string;
  accountLabel: string;
  accountType: 'bank_account' | 'budget_channel';
  accountColor: string;
  sourceGroup: 'budget' | 'withdrawal';
  sourceType: UnifiedExpenseSourceType;
  status: 'Paid' | 'Pending' | 'Scheduled';
  amount: number;
  note: string;
}

export interface ExpenseAccountSummary {
  key: string;
  label: string;
  type: 'bank_account' | 'budget_channel';
  color: string;
  amount: number;
  count: number;
  sharePct: number;
}

export interface ExpenseCategorySummary {
  name: string;
  amount: number;
  count: number;
  sharePct: number;
  budgetAmount: number;
  withdrawalAmount: number;
}

export interface ExpenseItemRanking {
  rank: number;
  key: string;
  name: string;
  amount: number;
  count: number;
  averageAmount: number;
  sharePct: number;
  categories: string[];
  accounts: string[];
  lastDate: string;
  budgetAmount: number;
  withdrawalAmount: number;
}

export interface RankedSingleExpense {
  rank: number;
  id: string;
  date: string;
  period: string;
  title: string;
  category: string;
  accounts: string[];
  sourceGroup: 'budget' | 'withdrawal';
  sourceType: UnifiedExpenseSourceType;
  status: 'Paid' | 'Pending' | 'Scheduled';
  amount: number;
  sharePct: number;
  note: string;
}

export interface ExpenseMonthlyTrendPoint {
  key: string; // YYYY-MM
  label: string; // e.g. "Jan" or "Jan 26"
  budgetAmount: number;
  withdrawalAmount: number;
  total: number;
}

export interface OverallExpenseReportOptions {
  selectedYear: number;
  frequency: EntryFrequency;
  timeframe: ExpenseReportTimeframe;
  selectedPeriod?: string;
  startDate?: string;
  endDate?: string;
  sourceFilter?: ExpenseReportSourceFilter;
  accountKeyFilter?: string;
  categoryFilter?: string;
  itemKeyFilter?: string;
  searchQuery?: string;
  includePendingBudget?: boolean;
}

export interface OverallExpenseReport {
  items: UnifiedExpenseItem[];
  totalExpenses: number;
  budgetExpensesTotal: number;
  bankWithdrawalsTotal: number;
  loanExpensesTotal: number;
  budgetSharePct: number;
  withdrawalSharePct: number;
  transactionCount: number;
  activeMonthCount: number;
  monthlyAverage: number;
  topAccount: ExpenseAccountSummary | null;
  topCategory: ExpenseCategorySummary | null;
  topExpenseItem: ExpenseItemRanking | null;
  byItem: ExpenseItemRanking[];
  singleExpensesRanked: RankedSingleExpense[];
  byAccount: ExpenseAccountSummary[];
  byCategory: ExpenseCategorySummary[];
  monthlyTrend: ExpenseMonthlyTrendPoint[];
  availableAccounts: {
    key: string;
    label: string;
    type: 'bank_account' | 'budget_channel';
    color: string;
  }[];
  availableCategories: string[];
}

const REPORT_MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const BUDGET_CHANNEL_COLORS: Record<string, string> = {
  Cash: '#10b981',
  'Credit Card': '#6366f1',
  'GCash Transfer': '#0ea5e9',
  'Kath Account': '#ec4899',
  'Checking Account': '#3b82f6',
  'Bank Transfer': '#f59e0b',
  Other: '#64748b',
};

function resolveMonthIndexFromPeriodOrDate(dateStr?: string, periodStr?: string): number {
  if (dateStr && /^\d{4}-\d{2}/.test(dateStr)) {
    const m = parseInt(dateStr.slice(5, 7), 10);
    if (!isNaN(m) && m >= 1 && m <= 12) return m - 1;
  }
  const cleanPeriod = (periodStr || '').replace(/-P[12]$/i, '').trim().toLowerCase();
  const idx = REPORT_MONTH_SHORT.findIndex((m) => m.toLowerCase() === cleanPeriod);
  return idx >= 0 ? idx : 0;
}

function normalizeIsoDate(dateStr: string | undefined, year: number, monthIndex: number): string {
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
    return dateStr.trim();
  }
  const mm = String(monthIndex + 1).padStart(2, '0');
  return `${year}-${mm}-01`;
}

/**
 * Builds a unified Overall Expense Report combining:
 * 1. Budget Sheet expenses (split cleanly by paymentBreakdown / paymentMethod), AND
 * 2. Bank Account & Goal Fund withdrawals (including bank-deducted loan payments).
 * Excludes internal transfers, fund reallocations, and savings deposits (`budget_sync`)
 * to prevent double-counting.
 */
export function buildOverallExpenseReport(
  budgets: YearBudgetData[],
  ledger: SavingsLedgerData,
  options: OverallExpenseReportOptions
): OverallExpenseReport {
  const {
    selectedYear,
    frequency,
    timeframe,
    selectedPeriod,
    startDate,
    endDate,
    sourceFilter = 'all',
    accountKeyFilter = 'all',
    categoryFilter = 'all',
    itemKeyFilter = 'all',
    searchQuery = '',
    includePendingBudget = false,
  } = options;

  const isBiWeeklyPeriod = (p: string) => /-P[12]$/i.test(p || '');
  const accountsById = new Map(
    (ledger.accounts || []).map((a) => [a.id, a])
  );
  const loanWithdrawalTxIds = new Set<string>();
  for (const loan of ledger.loans || []) {
    for (const pay of loan.payments || []) {
      if (pay.ledgerTransactionId) {
        loanWithdrawalTxIds.add(pay.ledgerTransactionId);
      }
    }
  }

  const rawItems: UnifiedExpenseItem[] = [];

  // 1. Budget Sheet Expenses
  const budgetsToScan =
    timeframe === 'year' || timeframe === 'period'
      ? budgets.filter((b) => b.year === selectedYear)
      : budgets;

  for (const b of budgetsToScan) {
    const entries = Array.isArray(b.entries) ? b.entries : [];
    const modeEntries = entries.filter((e) =>
      frequency === 'bi-weekly' ? isBiWeeklyPeriod(e.period) : !isBiWeeklyPeriod(e.period)
    );
    const activeEntries = modeEntries.length > 0 ? modeEntries : entries;

    for (const entry of activeEntries) {
      if (entry.type !== 'expense') continue;
      const status: 'Paid' | 'Pending' | 'Scheduled' =
        entry.status === 'Pending' || entry.status === 'Scheduled' ? entry.status : 'Paid';
      if (!includePendingBudget && status !== 'Paid') continue;

      const effectiveAmount = roundCurrency(
        status === 'Paid'
          ? entry.actualCost !== undefined
            ? entry.actualCost
            : entry.amount || 0
          : entry.actualCost !== undefined && entry.actualCost > 0
          ? entry.actualCost
          : entry.estimatedCost !== undefined
          ? entry.estimatedCost
          : entry.amount || 0
      );
      if (effectiveAmount <= 0) continue;

      const monthIdx = resolveMonthIndexFromPeriodOrDate(entry.date, entry.period);
      const entryYear =
        entry.date && /^\d{4}-/.test(entry.date)
          ? parseInt(entry.date.slice(0, 4), 10) || entry.year || b.year
          : entry.year || b.year;
      const isoDate = normalizeIsoDate(entry.date, entryYear, monthIdx);
      const monthKey = `${entryYear}-${String(monthIdx + 1).padStart(2, '0')}`;
      const category = (entry.category || 'Uncategorized').trim() || 'Uncategorized';
      const title =
        (entry.item || '').trim() ||
        (entry.description || '').trim() ||
        category;
      const note =
        (entry.reference || '').trim() ||
        (entry.description && entry.description.trim() !== title ? entry.description.trim() : '');
      const sourceType: UnifiedExpenseSourceType = entry.loanId ? 'budget_loan' : 'budget_expense';

      // Expand split paymentBreakdown cleanly so channel totals sum to effectiveAmount
      const pb = entry.paymentBreakdown;
      const splitChannels: { label: string; amount: number }[] = [];
      if (pb) {
        if ((pb.cash || 0) > 0) splitChannels.push({ label: 'Cash', amount: pb.cash! });
        if ((pb.creditCard || 0) > 0)
          splitChannels.push({ label: 'Credit Card', amount: pb.creditCard! });
        if ((pb.gcashTransfer || 0) > 0)
          splitChannels.push({ label: 'GCash Transfer', amount: pb.gcashTransfer! });
        if ((pb.kathAccount || 0) > 0)
          splitChannels.push({ label: 'Kath Account', amount: pb.kathAccount! });
        if ((pb.checkAccount || 0) > 0)
          splitChannels.push({ label: 'Checking Account', amount: pb.checkAccount! });
        if ((pb.bankTransfer || 0) > 0)
          splitChannels.push({ label: 'Bank Transfer', amount: pb.bankTransfer! });
      }

      if (splitChannels.length > 0) {
        const splitSum = roundCurrency(
          splitChannels.reduce((s, c) => roundCurrency(s + c.amount), 0)
        );
        const scale = splitSum > effectiveAmount + 0.005 ? effectiveAmount / splitSum : 1;
        let allocated = 0;

        splitChannels.forEach((sc, idx) => {
          const isLast = idx === splitChannels.length - 1;
          const partAmt =
            scale < 1
              ? isLast
                ? roundCurrency(effectiveAmount - allocated)
                : roundCurrency(sc.amount * scale)
              : roundCurrency(sc.amount);
          allocated = roundCurrency(allocated + partAmt);
          if (partAmt <= 0) return;

          rawItems.push({
            id: `budget:${entry.id}:${idx}`,
            parentId: `budget:${entry.id}`,
            date: isoDate,
            year: entryYear,
            monthIndex: monthIdx,
            monthKey,
            period: entry.period || REPORT_MONTH_SHORT[monthIdx] || 'Jan',
            title,
            category,
            accountKey: `channel:${sc.label}`,
            accountLabel: sc.label,
            accountType: 'budget_channel',
            accountColor: BUDGET_CHANNEL_COLORS[sc.label] || '#64748b',
            sourceGroup: 'budget',
            sourceType,
            status,
            amount: partAmt,
            note,
          });
        });

        const remainder = roundCurrency(effectiveAmount - allocated);
        if (remainder > 0.005) {
          const fallbackChannel = (entry.paymentMethod || 'Cash').trim() || 'Cash';
          rawItems.push({
            id: `budget:${entry.id}:rem`,
            parentId: `budget:${entry.id}`,
            date: isoDate,
            year: entryYear,
            monthIndex: monthIdx,
            monthKey,
            period: entry.period || REPORT_MONTH_SHORT[monthIdx] || 'Jan',
            title,
            category,
            accountKey: `channel:${fallbackChannel}`,
            accountLabel: fallbackChannel,
            accountType: 'budget_channel',
            accountColor: BUDGET_CHANNEL_COLORS[fallbackChannel] || '#64748b',
            sourceGroup: 'budget',
            sourceType,
            status,
            amount: remainder,
            note,
          });
        }
      } else {
        const channelLabel = (entry.paymentMethod || 'Cash').trim() || 'Cash';
        rawItems.push({
          id: `budget:${entry.id}`,
          parentId: `budget:${entry.id}`,
          date: isoDate,
          year: entryYear,
          monthIndex: monthIdx,
          monthKey,
          period: entry.period || REPORT_MONTH_SHORT[monthIdx] || 'Jan',
          title,
          category,
          accountKey: `channel:${channelLabel}`,
          accountLabel: channelLabel,
          accountType: 'budget_channel',
          accountColor: BUDGET_CHANNEL_COLORS[channelLabel] || '#64748b',
          sourceGroup: 'budget',
          sourceType,
          status,
          amount: effectiveAmount,
          note,
        });
      }
    }
  }

  // 2. Bank Account & Goal Fund Withdrawals (strictly source === 'withdrawal')
  for (const tx of ledger.transactions || []) {
    if (tx.source !== 'withdrawal') continue;
    const amt = roundCurrency(tx.amount || 0);
    if (amt <= 0) continue;

    const monthIdx = resolveMonthIndexFromPeriodOrDate(tx.date, tx.period);
    const txYear =
      tx.date && /^\d{4}-/.test(tx.date)
        ? parseInt(tx.date.slice(0, 4), 10) || tx.year || selectedYear
        : tx.year || selectedYear;
    const isoDate = normalizeIsoDate(tx.date, txYear, monthIdx);
    const monthKey = `${txYear}-${String(monthIdx + 1).padStart(2, '0')}`;
    const matchedAcc = tx.accountId ? accountsById.get(tx.accountId) : undefined;
    const accountLabel =
      (matchedAcc?.name || tx.accountName || 'Bank Account').trim() || 'Bank Account';
    const accountKey = `bank:${matchedAcc?.id || tx.accountId || accountLabel.toLowerCase()}`;
    const accountColor = sanitizeHexColor(matchedAcc?.color, '#f43f5e');

    const rawCat = (tx.category || '').trim();
    const isUnallocCat =
      !rawCat ||
      rawCat.toLowerCase() === 'general reserves / starting capital' ||
      rawCat.toLowerCase() === 'general unallocated withdrawal';
    const category = isUnallocCat ? 'Unallocated Withdrawal' : rawCat;
    const cleanNote = (tx.note || '').replace(/^Withdrawal:\s*/i, '').trim();
    const title = cleanNote || category;
    const isLoanWithdrawal = loanWithdrawalTxIds.has(tx.id);

    rawItems.push({
      id: `ledger:${tx.id}`,
      parentId: `ledger:${tx.id}`,
      date: isoDate,
      year: txYear,
      monthIndex: monthIdx,
      monthKey,
      period: tx.period || REPORT_MONTH_SHORT[monthIdx] || 'Jan',
      title,
      category,
      accountKey,
      accountLabel,
      accountType: 'bank_account',
      accountColor,
      sourceGroup: 'withdrawal',
      sourceType: isLoanWithdrawal ? 'bank_loan' : 'bank_withdrawal',
      status: 'Paid',
      amount: amt,
      note: cleanNote && cleanNote !== title ? cleanNote : '',
    });
  }

  // 3. Apply Timeframe Filter
  const normalizedSelectedMonth = (selectedPeriod || '').replace(/-P[12]$/i, '').trim().toLowerCase();
  const isSelectedPeriodBiWeekly = isBiWeeklyPeriod(selectedPeriod || '');
  const selectedPeriodLower = (selectedPeriod || '').trim().toLowerCase();

  const normalizedStartDate =
    startDate && endDate && startDate > endDate ? endDate : startDate;
  const normalizedEndDate =
    startDate && endDate && startDate > endDate ? startDate : endDate;

  const timeframeItems = rawItems.filter((item) => {
    if (timeframe === 'year') {
      return item.year === selectedYear;
    }
    if (timeframe === 'period') {
      if (item.year !== selectedYear) return false;
      if (!selectedPeriodLower) return true;
      if (item.sourceGroup === 'budget' && isSelectedPeriodBiWeekly) {
        return item.period.trim().toLowerCase() === selectedPeriodLower;
      }
      if (item.sourceGroup === 'withdrawal' && isSelectedPeriodBiWeekly) {
        if (isBiWeeklyPeriod(item.period)) {
          return item.period.trim().toLowerCase() === selectedPeriodLower;
        }
        const itemMonthShort = (REPORT_MONTH_SHORT[item.monthIndex] || '').toLowerCase();
        if (itemMonthShort !== normalizedSelectedMonth) return false;
        const day = parseInt(item.date.slice(8, 10), 10) || 1;
        const isP2 = selectedPeriodLower.endsWith('-p2');
        return isP2 ? day > 15 : day <= 15;
      }
      const itemMonthShort = (REPORT_MONTH_SHORT[item.monthIndex] || '').toLowerCase();
      return (
        item.period.replace(/-P[12]$/i, '').trim().toLowerCase() === normalizedSelectedMonth ||
        itemMonthShort === normalizedSelectedMonth
      );
    }
    if (timeframe === 'custom') {
      if (normalizedStartDate && item.date < normalizedStartDate) return false;
      if (normalizedEndDate && item.date > normalizedEndDate) return false;
      return true;
    }
    return true; // all_time
  });

  // Collect available dropdown options within the timeframe
  const accountOptionsMap = new Map<
    string,
    { key: string; label: string; type: 'bank_account' | 'budget_channel'; color: string }
  >();
  const categoryOptionsSet = new Set<string>();
  for (const item of timeframeItems) {
    if (!accountOptionsMap.has(item.accountKey)) {
      accountOptionsMap.set(item.accountKey, {
        key: item.accountKey,
        label: item.accountLabel,
        type: item.accountType,
        color: item.accountColor,
      });
    }
    categoryOptionsSet.add(item.category);
  }

  // 4. Apply Source, Account/Channel, Category, Item, and Search Filters
  const q = searchQuery.trim().toLowerCase();
  const normalizedItemFilter = itemKeyFilter.trim().toLowerCase();
  const filteredItems = timeframeItems
    .filter((item) => {
      if (sourceFilter === 'budget' && item.sourceGroup !== 'budget') return false;
      if (sourceFilter === 'withdrawal' && item.sourceGroup !== 'withdrawal') return false;
      if (accountKeyFilter !== 'all' && item.accountKey !== accountKeyFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (normalizedItemFilter !== 'all' && item.title.trim().toLowerCase() !== normalizedItemFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.title} ${item.category} ${item.accountLabel} ${item.note} ${item.period} ${item.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return b.amount - a.amount;
    });

  // 5. Aggregate KPIs, Account Breakdown, Category Breakdown, Expense Item Ranking, Monthly Trend
  let totalExpenses = 0;
  let budgetExpensesTotal = 0;
  let bankWithdrawalsTotal = 0;
  let loanExpensesTotal = 0;
  const activeMonths = new Set<string>();

  const accountAggMap = new Map<string, ExpenseAccountSummary>();
  const categoryAggMap = new Map<
    string,
    {
      name: string;
      amount: number;
      parentIds: Set<string>;
      budgetAmount: number;
      withdrawalAmount: number;
    }
  >();
  const trendMap = new Map<string, ExpenseMonthlyTrendPoint>();
  const singleExpenseMap = new Map<
    string,
    {
      id: string;
      date: string;
      period: string;
      title: string;
      category: string;
      accounts: Set<string>;
      sourceGroup: 'budget' | 'withdrawal';
      sourceType: UnifiedExpenseSourceType;
      status: 'Paid' | 'Pending' | 'Scheduled';
      amount: number;
      note: string;
    }
  >();
  const itemAggMap = new Map<
    string,
    {
      key: string;
      name: string;
      amount: number;
      parentIds: Set<string>;
      categories: Set<string>;
      accounts: Set<string>;
      lastDate: string;
      budgetAmount: number;
      withdrawalAmount: number;
    }
  >();

  if (timeframe === 'year') {
    for (let m = 0; m < 12; m++) {
      const key = `${selectedYear}-${String(m + 1).padStart(2, '0')}`;
      trendMap.set(key, {
        key,
        label: REPORT_MONTH_SHORT[m],
        budgetAmount: 0,
        withdrawalAmount: 0,
        total: 0,
      });
    }
  }

  for (const item of filteredItems) {
    totalExpenses = roundCurrency(totalExpenses + item.amount);
    if (item.sourceGroup === 'budget') {
      budgetExpensesTotal = roundCurrency(budgetExpensesTotal + item.amount);
    } else {
      bankWithdrawalsTotal = roundCurrency(bankWithdrawalsTotal + item.amount);
    }
    if (item.sourceType === 'budget_loan' || item.sourceType === 'bank_loan') {
      loanExpensesTotal = roundCurrency(loanExpensesTotal + item.amount);
    }
    activeMonths.add(item.monthKey);

    const accEntry = accountAggMap.get(item.accountKey) || {
      key: item.accountKey,
      label: item.accountLabel,
      type: item.accountType,
      color: item.accountColor,
      amount: 0,
      count: 0,
      sharePct: 0,
    };
    accEntry.amount = roundCurrency(accEntry.amount + item.amount);
    accEntry.count += 1;
    accountAggMap.set(item.accountKey, accEntry);

    const catEntry = categoryAggMap.get(item.category) || {
      name: item.category,
      amount: 0,
      parentIds: new Set<string>(),
      budgetAmount: 0,
      withdrawalAmount: 0,
    };
    catEntry.amount = roundCurrency(catEntry.amount + item.amount);
    catEntry.parentIds.add(item.parentId);
    if (item.sourceGroup === 'budget') {
      catEntry.budgetAmount = roundCurrency(catEntry.budgetAmount + item.amount);
    } else {
      catEntry.withdrawalAmount = roundCurrency(catEntry.withdrawalAmount + item.amount);
    }
    categoryAggMap.set(item.category, catEntry);

    // Merge split-payment parts of the same entry into 1 single expense
    const single = singleExpenseMap.get(item.parentId) || {
      id: item.parentId,
      date: item.date,
      period: item.period,
      title: item.title,
      category: item.category,
      accounts: new Set<string>(),
      sourceGroup: item.sourceGroup,
      sourceType: item.sourceType,
      status: item.status,
      amount: 0,
      note: item.note,
    };
    single.amount = roundCurrency(single.amount + item.amount);
    single.accounts.add(item.accountLabel);
    singleExpenseMap.set(item.parentId, single);

    // Group by normalized expense title regardless of account or budget sheet
    const itemNormKey = item.title.trim().toLowerCase();
    const itemEntry = itemAggMap.get(itemNormKey) || {
      key: itemNormKey,
      name: item.title.trim(),
      amount: 0,
      parentIds: new Set<string>(),
      categories: new Set<string>(),
      accounts: new Set<string>(),
      lastDate: item.date,
      budgetAmount: 0,
      withdrawalAmount: 0,
    };
    itemEntry.amount = roundCurrency(itemEntry.amount + item.amount);
    itemEntry.parentIds.add(item.parentId);
    itemEntry.categories.add(item.category);
    itemEntry.accounts.add(item.accountLabel);
    if (item.date > itemEntry.lastDate) {
      itemEntry.lastDate = item.date;
    }
    if (item.sourceGroup === 'budget') {
      itemEntry.budgetAmount = roundCurrency(itemEntry.budgetAmount + item.amount);
    } else {
      itemEntry.withdrawalAmount = roundCurrency(itemEntry.withdrawalAmount + item.amount);
    }
    itemAggMap.set(itemNormKey, itemEntry);

    const existingTrend = trendMap.get(item.monthKey) || {
      key: item.monthKey,
      label:
        timeframe === 'year'
          ? REPORT_MONTH_SHORT[item.monthIndex]
          : `${REPORT_MONTH_SHORT[item.monthIndex]} '${String(item.year).slice(-2)}`,
      budgetAmount: 0,
      withdrawalAmount: 0,
      total: 0,
    };
    if (item.sourceGroup === 'budget') {
      existingTrend.budgetAmount = roundCurrency(existingTrend.budgetAmount + item.amount);
    } else {
      existingTrend.withdrawalAmount = roundCurrency(existingTrend.withdrawalAmount + item.amount);
    }
    existingTrend.total = roundCurrency(existingTrend.budgetAmount + existingTrend.withdrawalAmount);
    trendMap.set(item.monthKey, existingTrend);
  }

  const byItem: ExpenseItemRanking[] = Array.from(itemAggMap.values())
    .sort((a, b) => b.amount - a.amount || b.parentIds.size - a.parentIds.size)
    .map((entry, idx) => {
      const count = Math.max(1, entry.parentIds.size);
      return {
        rank: idx + 1,
        key: entry.key,
        name: entry.name,
        amount: entry.amount,
        count,
        averageAmount: roundCurrency(entry.amount / count),
        sharePct: totalExpenses > 0 ? roundCurrency((entry.amount / totalExpenses) * 100) : 0,
        categories: Array.from(entry.categories),
        accounts: Array.from(entry.accounts),
        lastDate: entry.lastDate,
        budgetAmount: entry.budgetAmount,
        withdrawalAmount: entry.withdrawalAmount,
      };
    });

  const singleExpensesRanked: RankedSingleExpense[] = Array.from(singleExpenseMap.values())
    .sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date))
    .map((entry, idx) => ({
      rank: idx + 1,
      id: entry.id,
      date: entry.date,
      period: entry.period,
      title: entry.title,
      category: entry.category,
      accounts: Array.from(entry.accounts),
      sourceGroup: entry.sourceGroup,
      sourceType: entry.sourceType,
      status: entry.status,
      amount: entry.amount,
      sharePct: totalExpenses > 0 ? roundCurrency((entry.amount / totalExpenses) * 100) : 0,
      note: entry.note,
    }));

  const byAccount = Array.from(accountAggMap.values())
    .map((a) => ({
      ...a,
      sharePct: totalExpenses > 0 ? roundCurrency((a.amount / totalExpenses) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const byCategory: ExpenseCategorySummary[] = Array.from(categoryAggMap.values())
    .map((c) => ({
      name: c.name,
      amount: c.amount,
      count: Math.max(1, c.parentIds.size),
      sharePct: totalExpenses > 0 ? roundCurrency((c.amount / totalExpenses) * 100) : 0,
      budgetAmount: c.budgetAmount,
      withdrawalAmount: c.withdrawalAmount,
    }))
    .sort((a, b) => b.amount - a.amount);

  const monthlyTrend = Array.from(trendMap.values()).sort((a, b) => a.key.localeCompare(b.key));
  const activeMonthCount = activeMonths.size;
  const monthlyAverage =
    activeMonthCount > 0 ? roundCurrency(totalExpenses / activeMonthCount) : 0;

  return {
    items: filteredItems,
    totalExpenses,
    budgetExpensesTotal,
    bankWithdrawalsTotal,
    loanExpensesTotal,
    budgetSharePct: totalExpenses > 0 ? roundCurrency((budgetExpensesTotal / totalExpenses) * 100) : 0,
    withdrawalSharePct:
      totalExpenses > 0 ? roundCurrency((bankWithdrawalsTotal / totalExpenses) * 100) : 0,
    transactionCount: singleExpensesRanked.length,
    activeMonthCount,
    monthlyAverage,
    topAccount: byAccount[0] || null,
    topCategory: byCategory[0] || null,
    topExpenseItem: byItem[0] || null,
    byItem,
    singleExpensesRanked,
    byAccount,
    byCategory,
    monthlyTrend,
    availableAccounts: Array.from(accountOptionsMap.values()).sort((a, b) =>
      a.label.localeCompare(b.label)
    ),
    availableCategories: Array.from(categoryOptionsSet).sort((a, b) => a.localeCompare(b)),
  };
}

/**
 * Validates a hex color string against a strict allowlist (#RGB, #RGBA, #RRGGBB, #RRGGBBAA)
 * before it is used in inline CSS styles. Falls back to a safe default color otherwise.
 */
export const sanitizeHexColor = (rawColor: unknown, fallback: string = '#10b981'): string => {
  if (typeof rawColor !== 'string') return fallback;
  const trimmed = rawColor.trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)
    ? trimmed
    : fallback;
};

/**
 * Sanitizes and escapes a CSV cell per RFC 4180 while preventing spreadsheet
 * formula injection (including leading whitespace/newline bypasses and null bytes).
 */
export function escapeSafeCsvCell(value: string | number | null | undefined): string {
  let str = String(value ?? '').replace(/\0/g, '');
  if (/^[=+\-@\t\r\n]/.test(str) || /^[=+\-@]/.test(str.trimStart())) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates an RFC 4180 CSV string for the filtered expense report with formula-injection protection.
 */
export function buildExpenseReportCsv(items: UnifiedExpenseItem[]): string {
  const headers = [
    'Date',
    'Period',
    'Source',
    'Account / Channel',
    'Account Type',
    'Category / Fund',
    'Item',
    'Status',
    'Amount',
    'Note',
  ];
  const sourceLabels: Record<UnifiedExpenseSourceType, string> = {
    budget_expense: 'Budget Sheet',
    budget_loan: 'Budget Sheet (Loan)',
    bank_withdrawal: 'Bank Withdrawal',
    bank_loan: 'Bank Withdrawal (Loan)',
  };

  const lines = [headers.map(escapeSafeCsvCell).join(',')];
  for (const item of items) {
    lines.push(
      [
        item.date,
        item.period,
        sourceLabels[item.sourceType],
        item.accountLabel,
        item.accountType === 'bank_account' ? 'Bank Account' : 'Budget Payment Channel',
        item.category,
        item.title,
        item.status,
        item.amount.toFixed(2),
        item.note,
      ]
        .map(escapeSafeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}


