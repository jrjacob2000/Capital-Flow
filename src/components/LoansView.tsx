import React, { useState, useMemo } from 'react';
import {
  Plus,
  Search,
  CheckCircle2,
  ArrowUpRight,
  ArrowDownLeft,
  Calendar,
  Edit3,
  Trash2,
  Receipt,
  History,
  Link2,
  X,
  ChevronDown,
  ChevronUp,
  Landmark,
  Wallet,
  Scale,
  FileSpreadsheet,
  AlertCircle,
} from 'lucide-react';
import {
  LoanRecord,
  LoanDirection,
  YearBudgetData,
  SavingsLedgerData,
  BudgetItemTemplate,
  BudgetEntry,
  SavingsTransaction,
} from '../types/finance';
import {
  resolveCanonicalSinkingFundName,
  findClosestSinkingFundMatch,
  DEFAULT_SINKING_FUND_NAMES,
} from '../services/sampleData';
import { AccountSelectDropdown } from './AccountSelectDropdown';
import { CustomSelect } from './CustomSelect';
import {
  formatCurrency,
  roundCurrency,
  sortLedgerTransactionsForAggregation,
  applyFundSliceOutflow,
  reconcileFundAndAccountSlices,
  getLoanPaymentPrincipalPortion,
  computePeriodicLoanInterest,
  computeAmortizingLoanScheduleSummary,
  computePeriodicLoanBreakdown,
} from '../utils/budgetCalculations';

interface LoansViewProps {
  ledger: SavingsLedgerData;
  budget: YearBudgetData;
  onSaveLoan: (
    loan: LoanRecord,
    options?: {
      syncToTemplate?: boolean;
      disburseFromAccountId?: string;
    }
  ) => void;
  onDeleteLoan: (loanId: string) => void;
  onRecordLoanPayment: (
    loanId: string,
    paymentData: {
      amount: number;
      interestAmount?: number;
      date: string;
      note: string;
      recordInBudget?: boolean;
      depositToAccountId?: string;
      deductFromAccountId?: string;
      deductFromFundCategory?: string;
    }
  ) => void;
  onDeleteLoanPayment: (loanId: string, paymentId: string) => void;
  onLinkLoanToTemplate: (loan: LoanRecord) => void;
  currencySymbol?: string;
}

const BORROWED_CATEGORIES = [
  'Government Loan (SSS / Pag-IBIG)',
  'Credit Card Installment',
  'Auto / Vehicle Loan',
  'Housing / Mortgage',
  'Personal / Cash Loan',
  'Gadget / Appliance Installment',
  'Other Payable',
];

const LENT_CATEGORIES = [
  'Personal Receivable (Family / Friend)',
  'Cash Advance / Employee Loan',
  'Shared Expense / Split Receivable',
  'Business / Project Receivable',
  'Other Receivable',
];

export const LoansView: React.FC<LoansViewProps> = ({
  ledger,
  budget,
  onSaveLoan,
  onDeleteLoan,
  onRecordLoanPayment,
  onDeleteLoanPayment,
  onLinkLoanToTemplate,
  currencySymbol = '₱',
}) => {
  const loans = useMemo(() => ledger.loans || [], [ledger.loans]);

  const [filterTab, setFilterTab] = useState<'all_active' | 'borrowed' | 'lent' | 'completed'>('all_active');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Record<string, boolean>>({});

  // Add / Edit Loan Modal State
  const [isLoanModalOpen, setIsLoanModalOpen] = useState(false);
  const [editingLoan, setEditingLoan] = useState<LoanRecord | null>(null);
  const [formDirection, setFormDirection] = useState<LoanDirection>('borrowed');
  const [formName, setFormName] = useState('');
  const [formCounterparty, setFormCounterparty] = useState('');
  const [formCategory, setFormCategory] = useState(BORROWED_CATEGORIES[0]);
  const [formPrincipal, setFormPrincipal] = useState('');
  const [formAnnualInterestRate, setFormAnnualInterestRate] = useState('');
  const [formPeriodicInsuranceFee, setFormPeriodicInsuranceFee] = useState('');
  const [isMriManuallyEdited, setIsMriManuallyEdited] = useState(false);
  const [formInstallmentAmount, setFormInstallmentAmount] = useState('');
  const [formTotalInstallments, setFormTotalInstallments] = useState('12');
  const [formTotalContract, setFormTotalContract] = useState('');
  const [formFrequency, setFormFrequency] = useState<'monthly' | 'bi-weekly'>('monthly');
  const [formBiweeklyPeriod, setFormBiweeklyPeriod] = useState<'P1' | 'P2' | 'both'>('both');
  const [formInitialTermsPaid, setFormInitialTermsPaid] = useState('0');
  const [formInitialAmountPaid, setFormInitialAmountPaid] = useState('0');
  const [formOutstandingBalance, setFormOutstandingBalance] = useState('');
  const [formStartDate, setFormStartDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [formDueDay, setFormDueDay] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formSyncTemplate, setFormSyncTemplate] = useState(true);
  const [formDisburseAccountId, setFormDisburseAccountId] = useState('');

  // Record Payment / Collection Modal State
  const [paymentModalLoan, setPaymentModalLoan] = useState<LoanRecord | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payInterestAmount, setPayInterestAmount] = useState('');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [payNote, setPayNote] = useState('');
  const [payRecordInBudget, setPayRecordInBudget] = useState(true);
  const [payDepositAccountId, setPayDepositAccountId] = useState('');
  const [payDeductAccountId, setPayDeductAccountId] = useState('');
  const [payDeductFundCategory, setPayDeductFundCategory] = useState('General Reserves / Starting Capital');

  const formatNumber = (num: number) => formatCurrency(num);

  // Compute Goal Fund balances per Bank Account so borrowed loan payments can deduct from a specific Goal Fund
  const goalFundsBreakdown = useMemo(() => {
    const includeDefaults = !budget?.isPersonalizedTemplate;
    const basePool = includeDefaults ? DEFAULT_SINKING_FUND_NAMES : [];
    const knownCanonicalPool = Array.from(
      new Set([
        ...basePool,
        ...(budget.itemTemplates || [])
          .filter((t) => t.type === 'saving')
          .map((t) =>
            resolveCanonicalSinkingFundName(t.item, t.category, basePool, includeDefaults)
          ),
      ])
    );

    const fundMap = new Map<
      string,
      {
        id: string;
        name: string;
        category: string;
        color: string;
        inflow: number;
        outflow: number;
        accounts: Map<string, { accountId: string; accountName: string; amount: number }>;
        txCount: number;
      }
    >();

    const getOrCreate = (rawName: string, category?: string) => {
      const canonical = resolveCanonicalSinkingFundName(
        rawName,
        category,
        knownCanonicalPool,
        includeDefaults
      ).trim();
      const key = canonical.toLowerCase();
      if (!knownCanonicalPool.some((p) => p.toLowerCase() === key)) {
        knownCanonicalPool.push(canonical);
      }
      if (!fundMap.has(key)) {
        fundMap.set(key, {
          id: `loan-fund-${fundMap.size + 1}`,
          name: canonical,
          category: category || 'General Savings',
          color: '#10b981',
          inflow: 0,
          outflow: 0,
          accounts: new Map(),
          txCount: 0,
        });
      }
      return fundMap.get(key)!;
    };

    (budget.itemTemplates || [])
      .filter((t) => t.type === 'saving')
      .forEach((tpl) => {
        if (
          tpl.item.trim().toLowerCase() !== 'general reserves / starting capital' &&
          (tpl.category || '').trim().toLowerCase() !== 'unallocated cash pool'
        ) {
          getOrCreate(tpl.item, tpl.category);
        }
      });

    const chronologicalTxs = sortLedgerTransactionsForAggregation(ledger.transactions || []);
    const transferTxs: { accountId: string; toAccountId?: string; amount: number }[] = [];
    const spilloverTxs: {
      fromAccountId: string;
      absorbedByAccountId: string;
      amount: number;
    }[] = [];

    chronologicalTxs.forEach((tx) => {
      const amt = tx.amount || 0;
      if (amt <= 0) return;
      const accObj = (ledger.accounts || []).find((a) => a.id === tx.accountId);
      const accName = accObj ? accObj.name : tx.accountName;

      if (tx.source === 'transfer') {
        transferTxs.push({
          accountId: tx.accountId,
          toAccountId: tx.toAccountId,
          amount: amt,
        });
        if (tx.category && tx.category.trim().toLowerCase() !== 'general reserves / starting capital') {
          const f = getOrCreate(tx.category, tx.category);
          f.txCount += 1;
          applyFundSliceOutflow(f.accounts, tx.accountId, accName, amt);
          if (tx.toAccountId) {
            const toAccObj = (ledger.accounts || []).find((a) => a.id === tx.toAccountId);
            const toAccName = toAccObj ? toAccObj.name : (tx.toAccountName || 'Account');
            const toSlice = f.accounts.get(tx.toAccountId) || {
              accountId: tx.toAccountId,
              accountName: toAccName,
              amount: 0,
            };
            toSlice.amount = roundCurrency(toSlice.amount + amt);
            f.accounts.set(tx.toAccountId, toSlice);
          }
        }
        return;
      }

      if (tx.source === 'reallocation') {
        const fromCat = (tx.category || 'General Reserves / Starting Capital').trim();
        const toCat = (tx.toCategory || 'General Reserves / Starting Capital').trim();
        const isFromUnallocated = fromCat.toLowerCase() === 'general reserves / starting capital';
        const isToUnallocated = toCat.toLowerCase() === 'general reserves / starting capital';
        let deductedSlices: { accountId: string; accountName: string; amount: number }[] = [];

        if (!isFromUnallocated) {
          const fromF = getOrCreate(fromCat, fromCat);
          fromF.txCount += 1;
          fromF.outflow = roundCurrency(fromF.outflow + amt);
          deductedSlices = applyFundSliceOutflow(fromF.accounts, tx.accountId, accName, amt);
        }
        if (!isToUnallocated) {
          const toF = getOrCreate(toCat, toCat);
          toF.txCount += 1;
          toF.inflow = roundCurrency(toF.inflow + amt);
          if (!isFromUnallocated && deductedSlices.length > 0) {
            deductedSlices.forEach((slice) => {
              const toSlice = toF.accounts.get(slice.accountId) || {
                accountId: slice.accountId,
                accountName: slice.accountName,
                amount: 0,
              };
              toSlice.amount = roundCurrency(toSlice.amount + slice.amount);
              toF.accounts.set(slice.accountId, toSlice);
            });
          } else if (tx.accountId) {
            const toSlice = toF.accounts.get(tx.accountId) || {
              accountId: tx.accountId,
              accountName: accName,
              amount: 0,
            };
            toSlice.amount = roundCurrency(toSlice.amount + amt);
            toF.accounts.set(tx.accountId, toSlice);
          }
        }
        return;
      }

      const rawCat = (tx.category || '').trim();
      if (rawCat.toLowerCase() === 'general reserves / starting capital') {
        return;
      }

      let fundName = '';
      if (tx.source === 'interest_yield') {
        fundName = rawCat || 'Compounding Yields & Dividend';
      } else if (tx.source === 'withdrawal') {
        if (!rawCat || rawCat.toLowerCase() === 'general unallocated withdrawal') {
          return;
        }
        const matched = findClosestSinkingFundMatch(rawCat, knownCanonicalPool);
        fundName =
          matched ||
          resolveCanonicalSinkingFundName(rawCat, rawCat, knownCanonicalPool, includeDefaults);
      } else {
        const linkedEntry = tx.budgetEntryId
          ? (budget.entries || []).find((e) => e.id === tx.budgetEntryId)
          : undefined;
        if (linkedEntry) {
          const rawItem = (linkedEntry.item || linkedEntry.description || '').trim();
          if (!rawItem || rawItem.toLowerCase() === 'general reserves / starting capital') return;
          fundName = resolveCanonicalSinkingFundName(
            rawItem,
            linkedEntry.category,
            knownCanonicalPool,
            includeDefaults
          );
        } else if (rawCat) {
          fundName = resolveCanonicalSinkingFundName(
            rawCat,
            rawCat,
            knownCanonicalPool,
            includeDefaults
          );
        } else {
          if (
            tx.source === 'manual_deposit' &&
            !/^(Budget Sync|Manual Deposit|Direct Deposit):\s*/i.test(tx.note || '')
          ) {
            return;
          }
          const cleanNote = (tx.note || '')
            .replace(/^Budget Sync:\s*/i, '')
            .replace(/^Manual Deposit:\s*/i, '')
            .replace(/^Direct Deposit:\s*/i, '')
            .split(' — ')[0]
            .trim();
          if (!cleanNote) return;
          const canonNote = resolveCanonicalSinkingFundName(
            cleanNote,
            undefined,
            knownCanonicalPool,
            includeDefaults
          );
          if (fundMap.has(canonNote.toLowerCase())) {
            fundName = canonNote;
          } else {
            return;
          }
        }
      }

      if (!fundName || fundName.trim().toLowerCase() === 'general reserves / starting capital') {
        return;
      }

      const f = getOrCreate(fundName, rawCat);
      f.txCount += 1;
      if (tx.source === 'withdrawal') {
        f.outflow = roundCurrency(f.outflow + amt);
        const deductedSlices = applyFundSliceOutflow(f.accounts, tx.accountId, accName, amt);
        if (tx.accountId) {
          deductedSlices.forEach((d) => {
            if (d.accountId && d.accountId !== tx.accountId && d.amount > 0.005) {
              spilloverTxs.push({
                fromAccountId: tx.accountId,
                absorbedByAccountId: d.accountId,
                amount: d.amount,
              });
            }
          });
        }
      } else {
        f.inflow = roundCurrency(f.inflow + amt);
        const cur = f.accounts.get(tx.accountId) || {
          accountId: tx.accountId,
          accountName: accName,
          amount: 0,
        };
        cur.amount = roundCurrency(cur.amount + amt);
        f.accounts.set(tx.accountId, cur);
      }
    });

    const totalAccountCapital = roundCurrency(
      (ledger.accounts || []).reduce((sum, a) => sum + (a.balance || 0), 0)
    );
    const { reconciledFunds } = reconcileFundAndAccountSlices(
      Array.from(fundMap.values()),
      ledger.accounts || [],
      totalAccountCapital,
      transferTxs,
      spilloverTxs
    );

    const namedFunds = reconciledFunds.map((rf) => {
      const accountBalances = new Map<string, number>();
      rf.accounts.forEach((slice) => {
        if (slice.amount > 0.005) {
          accountBalances.set(slice.accountId, roundCurrency(slice.amount));
        }
      });
      return {
        name: rf.name,
        currentBalance: rf.currentBalance,
        accountBalances,
      };
    });

    const unallocatedByAccount = new Map<string, number>();
    let totalUnallocated = 0;
    (ledger.accounts || []).forEach((acc) => {
      let usedInAcc = 0;
      namedFunds.forEach((nf) => {
        usedInAcc += nf.accountBalances.get(acc.id) || 0;
      });
      const unalloc = Math.max(0, Math.round((acc.balance - usedInAcc) * 100) / 100);
      unallocatedByAccount.set(acc.id, unalloc);
      totalUnallocated = Math.round((totalUnallocated + unalloc) * 100) / 100;
    });

    return {
      namedFunds: namedFunds.sort((a, b) => b.currentBalance - a.currentBalance),
      unallocatedByAccount,
      totalUnallocated,
    };
  }, [
    ledger.transactions,
    ledger.accounts,
    budget.itemTemplates,
    budget.entries,
    budget.isPersonalizedTemplate,
  ]);

  // Helper to compute derived loan metrics
  const getLoanMetrics = (loan: LoanRecord) => {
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

    // Installment count math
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
    const isCompleted = loan.status === 'completed' || (totalContract > 0 && remainingBalance <= 0.005);

    // Monthly commitment normalization
    const monthlyCommitment =
      isCompleted
        ? 0
        : loan.frequency === 'bi-weekly'
        ? loan.biweeklyPeriod === 'both'
          ? roundCurrency((loan.installmentAmount || 0) * 2)
          : roundCurrency(loan.installmentAmount || 0)
        : roundCurrency(loan.installmentAmount || 0);

    // Check if linked to an active template
    const targetTplType = loan.direction === 'borrowed' ? 'expense' : 'income';
    const hasLinkedTemplate = Boolean(
      (budget.itemTemplates || []).some(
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
  };

  // Summary KPIs across all loans
  const summaryStats = useMemo(() => {
    let borrowedRemaining = 0;
    let borrowedPaid = 0;
    let borrowedContract = 0;
    let borrowedMonthlyCommitment = 0;
    let activeBorrowedCount = 0;

    let lentRemaining = 0;
    let lentCollected = 0;
    let lentContract = 0;
    let lentMonthlyExpected = 0;
    let activeLentCount = 0;

    let completedCount = 0;

    loans.forEach((ln) => {
      const m = getLoanMetrics(ln);
      if (m.isCompleted) {
        completedCount += 1;
      }
      if (ln.direction === 'borrowed') {
        borrowedPaid = roundCurrency(borrowedPaid + m.totalPaid);
        borrowedContract = roundCurrency(borrowedContract + m.totalContract);
        if (!m.isCompleted) {
          borrowedRemaining = roundCurrency(borrowedRemaining + m.remainingBalance);
          borrowedMonthlyCommitment = roundCurrency(borrowedMonthlyCommitment + m.monthlyCommitment);
          activeBorrowedCount += 1;
        }
      } else {
        lentCollected = roundCurrency(lentCollected + m.totalPaid);
        lentContract = roundCurrency(lentContract + m.totalContract);
        if (!m.isCompleted) {
          lentRemaining = roundCurrency(lentRemaining + m.remainingBalance);
          lentMonthlyExpected = roundCurrency(lentMonthlyExpected + m.monthlyCommitment);
          activeLentCount += 1;
        }
      }
    });

    const netLoanPosition = roundCurrency(lentRemaining - borrowedRemaining);
    const totalAllContract = roundCurrency(borrowedContract + lentContract);
    const totalAllPaid = roundCurrency(borrowedPaid + lentCollected);
    const overallProgress = totalAllContract > 0 ? (totalAllPaid / totalAllContract) * 100 : 0;

    return {
      borrowedRemaining,
      borrowedPaid,
      borrowedContract,
      borrowedMonthlyCommitment,
      activeBorrowedCount,
      lentRemaining,
      lentCollected,
      lentContract,
      lentMonthlyExpected,
      activeLentCount,
      completedCount,
      netLoanPosition,
      totalAllPaid,
      overallProgress,
    };
  }, [loans, budget.itemTemplates]);

  // Filtered loans
  const filteredLoans = useMemo(() => {
    return loans
      .filter((ln) => {
        const m = getLoanMetrics(ln);
        if (filterTab === 'all_active' && m.isCompleted) return false;
        if (filterTab === 'borrowed' && (ln.direction !== 'borrowed' || m.isCompleted)) return false;
        if (filterTab === 'lent' && (ln.direction !== 'lent' || m.isCompleted)) return false;
        if (filterTab === 'completed' && !m.isCompleted) return false;

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchName = ln.name.toLowerCase().includes(q);
          const matchCounterparty = (ln.counterparty || '').toLowerCase().includes(q);
          const matchCat = (ln.category || '').toLowerCase().includes(q);
          return matchName || matchCounterparty || matchCat;
        }
        return true;
      })
      .sort((a, b) => {
        const ma = getLoanMetrics(a);
        const mb = getLoanMetrics(b);
        return mb.remainingBalance - ma.remainingBalance;
      });
  }, [loans, filterTab, searchQuery, budget.itemTemplates]);

  // Open Add Loan Modal
  const handleOpenAddModal = (defaultDir: LoanDirection = 'borrowed') => {
    setEditingLoan(null);
    setFormDirection(defaultDir);
    setFormName('');
    setFormCounterparty('');
    setFormCategory(defaultDir === 'borrowed' ? BORROWED_CATEGORIES[0] : LENT_CATEGORIES[0]);
    setFormPrincipal('');
    setFormAnnualInterestRate('');
    setFormPeriodicInsuranceFee('');
    setIsMriManuallyEdited(false);
    setFormInstallmentAmount('');
    setFormTotalInstallments('12');
    setFormTotalContract('');
    setFormFrequency('monthly');
    setFormBiweeklyPeriod('both');
    setFormInitialTermsPaid('0');
    setFormInitialAmountPaid('0');
    setFormOutstandingBalance('');
    setFormStartDate(new Date().toISOString().split('T')[0]);
    setFormDueDay('');
    setFormNotes('');
    setFormSyncTemplate(defaultDir === 'borrowed');
    setFormDisburseAccountId('');
    setIsLoanModalOpen(true);
  };

  // Open Edit Loan Modal
  const handleOpenEditModal = (loan: LoanRecord) => {
    const m = getLoanMetrics(loan);
    setEditingLoan(loan);
    setFormDirection(loan.direction);
    setFormName(loan.name);
    setFormCounterparty(loan.counterparty || '');
    setFormCategory(loan.category || (loan.direction === 'borrowed' ? BORROWED_CATEGORIES[0] : LENT_CATEGORIES[0]));
    const unifiedLoanValue = String(loan.totalContractAmount || loan.principalAmount || '');
    setFormPrincipal(unifiedLoanValue);
    setFormAnnualInterestRate(
      loan.annualInterestRate && loan.annualInterestRate > 0 ? String(loan.annualInterestRate) : ''
    );
    if (loan.periodicInsuranceFee !== undefined) {
      setFormPeriodicInsuranceFee(
        loan.periodicInsuranceFee > 0 ? String(loan.periodicInsuranceFee) : ''
      );
      setIsMriManuallyEdited(true);
    } else if (loan.annualInterestRate && loan.annualInterestRate > 0) {
      const b = computePeriodicLoanBreakdown({
        remainingBalance: m.remainingBalance,
        annualInterestRate: loan.annualInterestRate,
        remainingTerms: m.remainingTerms,
        installmentAmount: loan.installmentAmount,
        frequency: loan.frequency,
        biweeklyPeriod: loan.biweeklyPeriod,
      });
      setFormPeriodicInsuranceFee(
        b.inferredInsuranceAndFees > 0 ? String(b.inferredInsuranceAndFees) : ''
      );
      setIsMriManuallyEdited(false);
    } else {
      setFormPeriodicInsuranceFee('');
      setIsMriManuallyEdited(false);
    }
    setFormInstallmentAmount(String(loan.installmentAmount || ''));
    setFormTotalInstallments(String(loan.totalInstallments || '12'));
    setFormTotalContract(unifiedLoanValue);
    setFormFrequency(loan.frequency || 'monthly');
    setFormBiweeklyPeriod(loan.biweeklyPeriod || 'both');
    setFormInitialTermsPaid(String(loan.initialInstallmentsPaid || 0));
    setFormInitialAmountPaid(String(loan.initialPaidAmount || 0));
    setFormOutstandingBalance(
      loan.totalContractAmount > 0
        ? String(roundCurrency(Math.max(0, loan.totalContractAmount - (loan.initialPaidAmount || 0))))
        : ''
    );
    setFormStartDate(loan.startDate || new Date().toISOString().split('T')[0]);
    setFormDueDay(loan.dueDay || '');
    setFormNotes(loan.notes || '');
    setFormSyncTemplate(m.hasLinkedTemplate);
    setIsLoanModalOpen(true);
  };

  const applyAmortizingScheduleIfApplicable = (
    prinStr: string,
    rateStr: string,
    totalTermsStr: string,
    initTermsStr: string,
    freq: 'monthly' | 'bi-weekly' = formFrequency,
    biweekly: 'P1' | 'P2' | 'both' = formBiweeklyPeriod,
    instStr: string = formInstallmentAmount
  ): boolean => {
    const rateNum = parseFloat(rateStr);
    const prinNum = parseFloat(prinStr) || parseFloat(formTotalContract);
    const totalTermsNum = parseInt(totalTermsStr, 10);
    const initTermsNum = parseInt(initTermsStr, 10);
    if (!isNaN(rateNum) && rateNum > 0 && !isNaN(prinNum) && prinNum > 0 && !isNaN(totalTermsNum) && totalTermsNum > 0) {
      const safeInitTerms = !isNaN(initTermsNum) && initTermsNum >= 0 ? initTermsNum : 0;
      const summary = computeAmortizingLoanScheduleSummary(
        prinNum,
        rateNum,
        totalTermsNum,
        safeInitTerms,
        freq,
        biweekly
      );
      setFormTotalContract(String(roundCurrency(prinNum)));
      setFormOutstandingBalance(String(summary.outstandingBalance));
      setFormInitialAmountPaid(String(summary.priorPrincipalPaid));
      if (!isMriManuallyEdited) {
        const instNum = parseFloat(instStr) || 0;
        const inferredMri =
          instNum > summary.baseAnnuityPI + 0.005
            ? roundCurrency(instNum - summary.baseAnnuityPI)
            : 0;
        setFormPeriodicInsuranceFee(inferredMri > 0 ? String(inferredMri) : '');
      }
      return true;
    }
    return false;
  };

  // Auto-compute Total Contract Amount when Fixed Installment or Total Installments changes
  const handleInstallmentOrTermsChange = (newInstallmentStr: string, newTermsStr: string) => {
    setFormInstallmentAmount(newInstallmentStr);
    setFormTotalInstallments(newTermsStr);

    if (
      !editingLoan &&
      applyAmortizingScheduleIfApplicable(
        formPrincipal,
        formAnnualInterestRate,
        newTermsStr,
        formInitialTermsPaid,
        formFrequency,
        formBiweeklyPeriod,
        newInstallmentStr
      )
    ) {
      return;
    }

    const hasInterestRate = (parseFloat(formAnnualInterestRate) || 0) > 0;
    if (hasInterestRate) return;

    const inst = parseFloat(newInstallmentStr);
    const terms = parseInt(newTermsStr, 10);
    if (!isNaN(inst) && inst > 0 && !isNaN(terms) && terms > 0) {
      const nextContract = roundCurrency(inst * terms);
      setFormTotalContract(String(nextContract));
      setFormPrincipal(String(nextContract));
      const initTerms = parseInt(formInitialTermsPaid, 10);
      if (!isNaN(initTerms) && initTerms >= 0 && !formOutstandingBalance) {
        const nextInitPaid = roundCurrency(inst * initTerms);
        setFormInitialAmountPaid(String(nextInitPaid));
      }
    }
  };

  const handleInitialTermsChange = (newInitTermsStr: string) => {
    setFormInitialTermsPaid(newInitTermsStr);
    if (
      applyAmortizingScheduleIfApplicable(
        formPrincipal,
        formAnnualInterestRate,
        formTotalInstallments,
        newInitTermsStr
      )
    ) {
      return;
    }

    const hasInterestRate = (parseFloat(formAnnualInterestRate) || 0) > 0;
    if (hasInterestRate || formOutstandingBalance) return;

    const initTerms = parseInt(newInitTermsStr, 10);
    const inst = parseFloat(formInstallmentAmount);
    if (!isNaN(initTerms) && initTerms >= 0 && !isNaN(inst) && inst > 0) {
      setFormInitialAmountPaid(String(roundCurrency(initTerms * inst)));
    }
  };

  const handlePrincipalChange = (newPrincipalStr: string) => {
    setFormPrincipal(newPrincipalStr);
    setFormTotalContract(newPrincipalStr);
    if (
      applyAmortizingScheduleIfApplicable(
        newPrincipalStr,
        formAnnualInterestRate,
        formTotalInstallments,
        formInitialTermsPaid
      )
    ) {
      return;
    }
    const prinNum = parseFloat(newPrincipalStr);
    if (!isNaN(prinNum) && prinNum > 0) {
      const outBal = parseFloat(formOutstandingBalance);
      if (!isNaN(outBal) && outBal >= 0) {
        setFormInitialAmountPaid(String(roundCurrency(Math.max(0, prinNum - outBal))));
      }
    }
  };

  const handleAnnualInterestRateChange = (newRateStr: string) => {
    setFormAnnualInterestRate(newRateStr);
    if (editingLoan && (editingLoan.payments || []).length > 0) return;
    if (
      applyAmortizingScheduleIfApplicable(
        formPrincipal || formTotalContract,
        newRateStr,
        formTotalInstallments,
        formInitialTermsPaid
      )
    ) {
      return;
    }
    const rateNum = parseFloat(newRateStr);
    const prinNum = parseFloat(formPrincipal);
    if (!isNaN(rateNum) && rateNum > 0 && !isNaN(prinNum) && prinNum > 0) {
      setFormTotalContract(String(roundCurrency(prinNum)));
      const outBal = parseFloat(formOutstandingBalance);
      if (!isNaN(outBal) && outBal >= 0) {
        setFormInitialAmountPaid(String(roundCurrency(Math.max(0, prinNum - outBal))));
      }
    }
  };

  const handleOutstandingBalanceChange = (newOutBalStr: string) => {
    setFormOutstandingBalance(newOutBalStr);
    const outBal = parseFloat(newOutBalStr);
    const baseContract = parseFloat(formTotalContract) || parseFloat(formPrincipal) || 0;
    if (!isNaN(outBal) && outBal >= 0 && baseContract > 0) {
      setFormInitialAmountPaid(String(roundCurrency(Math.max(0, baseContract - outBal))));
    }
  };

  const handleInitialAmountPaidChange = (newPaidStr: string) => {
    setFormInitialAmountPaid(newPaidStr);
    const paidNum = parseFloat(newPaidStr);
    const baseContract = parseFloat(formTotalContract) || parseFloat(formPrincipal) || 0;
    if (!isNaN(paidNum) && paidNum >= 0 && baseContract > 0) {
      setFormOutstandingBalance(String(roundCurrency(Math.max(0, baseContract - paidNum))));
    }
  };

  const handleSubmitLoanForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const cleanName = formName.trim();
    if (!cleanName) return;

    const instAmt = Math.max(0, parseFloat(formInstallmentAmount) || 0);
    const totalTerms = Math.max(1, parseInt(formTotalInstallments, 10) || 1);
    const annualRate = Math.max(0, parseFloat(formAnnualInterestRate) || 0);
    const periodicMri = roundCurrency(Math.max(0, parseFloat(formPeriodicInsuranceFee) || 0));
    const parsedPrincipal = Math.max(0, parseFloat(formTotalContract) || parseFloat(formPrincipal) || 0);
    const totalContract = Math.max(
      0,
      parsedPrincipal || Math.round(instAmt * totalTerms * 100) / 100
    );
    const principal = totalContract;
    const initialPaid = Math.max(0, parseFloat(formInitialAmountPaid) || 0);
    const initialTerms = Math.max(0, parseInt(formInitialTermsPaid, 10) || 0);

    const existingPayments = editingLoan ? editingLoan.payments || [] : [];
    const paymentsSum = existingPayments.reduce(
      (s, p) => roundCurrency(s + getLoanPaymentPrincipalPortion(p)),
      0
    );
    const isCompleted = totalContract > 0 && initialPaid + paymentsSum + 0.005 >= totalContract;

    const nowIso = new Date().toISOString();
    const savedLoan: LoanRecord = {
      id: editingLoan ? editingLoan.id : `loan-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: cleanName,
      direction: formDirection,
      category: formCategory.trim() || (formDirection === 'borrowed' ? 'Other Payable' : 'Other Receivable'),
      counterparty: formCounterparty.trim() || undefined,
      principalAmount: principal,
      totalContractAmount: totalContract,
      ...(annualRate > 0 ? { annualInterestRate: annualRate } : {}),
      ...(annualRate > 0 || periodicMri > 0 ? { periodicInsuranceFee: periodicMri } : {}),
      installmentAmount: instAmt,
      totalInstallments: totalTerms,
      frequency: formFrequency,
      biweeklyPeriod: formFrequency === 'bi-weekly' ? formBiweeklyPeriod : 'both',
      initialPaidAmount: initialPaid,
      initialInstallmentsPaid: initialTerms,
      startDate: formStartDate || nowIso.split('T')[0],
      dueDay: formDueDay.trim() || undefined,
      status: isCompleted ? 'completed' : 'active',
      linkedTemplateId: editingLoan?.linkedTemplateId,
      payments: existingPayments,
      notes: formNotes.trim() || undefined,
      createdAt: editingLoan ? editingLoan.createdAt : nowIso,
      updatedAt: nowIso,
    };

    onSaveLoan(savedLoan, {
      syncToTemplate: formSyncTemplate,
      disburseFromAccountId:
        formDirection === 'lent' && !editingLoan && formDisburseAccountId ? formDisburseAccountId : undefined,
    });
    setIsLoanModalOpen(false);
  };

  // Open Record Payment / Collection Modal
  const handleOpenPaymentModal = (loan: LoanRecord) => {
    const m = getLoanMetrics(loan);
    const defaultPay =
      loan.installmentAmount > 0
        ? loan.installmentAmount
        : m.remainingBalance;

    const breakdown = computePeriodicLoanBreakdown({
      remainingBalance: m.remainingBalance,
      annualInterestRate: loan.annualInterestRate,
      periodicInsuranceFee: loan.periodicInsuranceFee,
      remainingTerms: m.remainingTerms,
      installmentAmount: defaultPay,
      frequency: loan.frequency,
      biweeklyPeriod: loan.biweeklyPeriod,
    });
    const clampedAutoInterest =
      breakdown.totalNonPrincipal > 0 && defaultPay > 0
        ? roundCurrency(Math.min(defaultPay, breakdown.totalNonPrincipal))
        : breakdown.totalNonPrincipal;

    setPaymentModalLoan(loan);
    setPayAmount(defaultPay > 0 ? String(defaultPay) : '');
    setPayInterestAmount(clampedAutoInterest > 0 ? String(clampedAutoInterest) : '');
    setPayDate(new Date().toISOString().split('T')[0]);
    setPayNote(
      loan.direction === 'borrowed'
        ? `Installment payment — ${loan.name}`
        : `Repayment received — ${loan.name}`
    );
    setPayRecordInBudget(true);
    setPayDepositAccountId('');
    setPayDeductAccountId('');
    setPayDeductFundCategory('General Reserves / Starting Capital');
  };

  const handleSubmitPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (!paymentModalLoan) return;
    const amt = parseFloat(payAmount);
    if (isNaN(amt) || amt <= 0) return;

    if (paymentModalLoan.direction === 'borrowed' && payDeductAccountId) {
      const selAcc = ledger.accounts.find((a) => a.id === payDeductAccountId);
      if (!selAcc) return;
      const isGeneral =
        payDeductFundCategory.trim().toLowerCase() === 'general reserves / starting capital';
      const selectedNamedFund = isGeneral
        ? undefined
        : goalFundsBreakdown.namedFunds.find((nf) => nf.name === payDeductFundCategory);
      const unallocInBank = goalFundsBreakdown.unallocatedByAccount.get(payDeductAccountId) || 0;
      const fundInBankBefore = isGeneral
        ? unallocInBank
        : selectedNamedFund?.accountBalances.get(payDeductAccountId) ?? 0;
      const maxDeductible = roundCurrency(Math.min(selAcc.balance, fundInBankBefore));
      if (amt > maxDeductible + 0.005 || maxDeductible <= 0) {
        return;
      }
    }

    const rawInterest = parseFloat(payInterestAmount);
    const interestAmt =
      !isNaN(rawInterest) && rawInterest > 0
        ? roundCurrency(Math.min(amt, rawInterest))
        : undefined;

    onRecordLoanPayment(paymentModalLoan.id, {
      amount: amt,
      interestAmount: interestAmt,
      date: payDate || new Date().toISOString().split('T')[0],
      note: payNote.trim() || `${paymentModalLoan.name} payment`,
      recordInBudget: payRecordInBudget,
      depositToAccountId:
        paymentModalLoan.direction === 'lent' && payDepositAccountId ? payDepositAccountId : undefined,
      deductFromAccountId:
        paymentModalLoan.direction === 'borrowed' && payDeductAccountId ? payDeductAccountId : undefined,
      deductFromFundCategory:
        paymentModalLoan.direction === 'borrowed' && payDeductAccountId
          ? payDeductFundCategory || 'General Reserves / Starting Capital'
          : undefined,
    });
    setPaymentModalLoan(null);
  };

  const toggleHistory = (loanId: string) => {
    setExpandedHistoryIds((prev) => ({
      ...prev,
      [loanId]: !prev[loanId],
    }));
  };

  return (
    <div className="space-y-6">
      {/* Page Header & Actions */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Loans &amp; Receivables Ledger
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Track fixed-installment borrowed liabilities (I Owe) and lent receivables (Owed to Me) with automatic Budget Sheet synchronization.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => handleOpenAddModal('lent')}
            className="px-3 sm:px-3.5 py-2.5 sm:py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowDownLeft className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Add Lent</span>
          </button>
          <button
            type="button"
            onClick={() => handleOpenAddModal('borrowed')}
            className="px-3 sm:px-4 py-2.5 sm:py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add Borrowed</span>
          </button>
        </div>
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {/* 1. Total Borrowed (Payables) */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-tight">
              Borrowed (I Owe)
            </span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div className="mt-2 sm:mt-3 flex items-baseline gap-2">
            <span className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
              {currencySymbol}{formatNumber(summaryStats.borrowedRemaining)}
            </span>
          </div>
          <div className="mt-1.5 sm:mt-2 flex items-center gap-1 text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            <span>{summaryStats.activeBorrowedCount} active</span>
            <span aria-hidden="true">&middot;</span>
            <span className="truncate">{currencySymbol}{formatNumber(summaryStats.borrowedMonthlyCommitment)}/mo</span>
          </div>
        </div>

        {/* 2. Total Lent (Receivables) */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-tight">
              Lent (Owed to Me)
            </span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ArrowDownLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div className="mt-2 sm:mt-3 flex items-baseline gap-2">
            <span className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
              {currencySymbol}{formatNumber(summaryStats.lentRemaining)}
            </span>
          </div>
          <div className="mt-1.5 sm:mt-2 flex items-center gap-1 text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            <span>{summaryStats.activeLentCount} active</span>
            <span aria-hidden="true">&middot;</span>
            <span className="truncate">{currencySymbol}{formatNumber(summaryStats.lentMonthlyExpected)}/mo</span>
          </div>
        </div>

        {/* 3. Total Paid & Collected */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-tight">
              Paid &amp; Collected
            </span>
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div className="mt-2 sm:mt-3 flex items-baseline gap-2">
            <span className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
              {currencySymbol}{formatNumber(summaryStats.totalAllPaid)}
            </span>
          </div>
          <div className="mt-1.5 sm:mt-2 flex items-center gap-1 text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            <span>Paid: {currencySymbol}{formatNumber(summaryStats.borrowedPaid)}</span>
          </div>
        </div>

        {/* 4. Net Loan Position */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-tight">
              Net Loan Position
            </span>
            <div
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0 ${
                summaryStats.netLoanPosition > 0.005
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                  : summaryStats.netLoanPosition < -0.005
                  ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              <Scale className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div className="mt-2 sm:mt-3 flex items-baseline gap-2">
            {summaryStats.netLoanPosition > 0.005 ? (
              <span className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 truncate">
                +{currencySymbol}{formatNumber(summaryStats.netLoanPosition)}
              </span>
            ) : summaryStats.netLoanPosition < -0.005 ? (
              <span className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 truncate">
                -{currencySymbol}{formatNumber(Math.abs(summaryStats.netLoanPosition))}
              </span>
            ) : (
              <span className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                {currencySymbol}0.00
              </span>
            )}
          </div>
          <div className="mt-1.5 sm:mt-2 flex items-center gap-1 text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
            {summaryStats.netLoanPosition > 0.005 ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Net Receivable</span>
            ) : summaryStats.netLoanPosition < -0.005 ? (
              <span className="text-rose-600 dark:text-rose-400 font-semibold">Net Debt</span>
            ) : (
              <span className="text-slate-600 dark:text-slate-400 font-medium">Balanced</span>
            )}
            <span aria-hidden="true">&middot;</span>
            <span>{summaryStats.completedCount} settled</span>
          </div>
        </div>
      </div>

      {/* Filter Bar & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-xl overflow-x-auto">
          <button
            type="button"
            onClick={() => setFilterTab('all_active')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filterTab === 'all_active'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            All Active ({summaryStats.activeBorrowedCount + summaryStats.activeLentCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('borrowed')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filterTab === 'borrowed'
                ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Borrowed &middot; I Owe ({summaryStats.activeBorrowedCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('lent')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filterTab === 'lent'
                ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Lent &middot; Owed to Me ({summaryStats.activeLentCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab('completed')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filterTab === 'completed'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Settled / Completed ({summaryStats.completedCount})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search loans, lender, borrower..."
            className="w-full pl-9 pr-8 py-2 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Loans Grid */}
      {filteredLoans.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredLoans.map((loan) => {
            const m = getLoanMetrics(loan);
            const isBorrowed = loan.direction === 'borrowed';
            const isHistoryOpen = Boolean(expandedHistoryIds[loan.id]);
            const sortedPayments = [...(loan.payments || [])].sort(
              (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
            );

            return (
              <div
                key={loan.id}
                className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 flex flex-col justify-between space-y-4 transition-colors hover:border-slate-300 dark:hover:border-slate-700"
              >
                {/* Top Header */}
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <span
                          className={
                            isBorrowed
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          }
                        >
                          {isBorrowed ? 'Borrowed · Payable' : 'Lent · Receivable'}
                        </span>
                        <span aria-hidden="true">&middot;</span>
                        <span className="truncate">{loan.category}</span>
                      </div>
                      <h3
                        className="text-base font-bold text-slate-900 dark:text-white mt-0.5 truncate"
                        title={loan.name}
                      >
                        {loan.name}
                      </h3>
                      {(loan.counterparty || loan.dueDay) && (
                        <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {loan.counterparty && (
                            <span>
                              {isBorrowed ? 'Lender: ' : 'Borrower: '}
                              <strong className="font-medium text-slate-700 dark:text-slate-300">
                                {loan.counterparty}
                              </strong>
                            </span>
                          )}
                          {loan.counterparty && loan.dueDay && <span aria-hidden="true">&middot;</span>}
                          {loan.dueDay && <span>Due: {loan.dueDay}</span>}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenEditModal(loan)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                        title="Edit loan contract"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteLoan(loan.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        title="Delete loan contract"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Remaining Balance & Contract Metrics */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-baseline justify-between gap-2">
                    <div>
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                        {m.isCompleted ? 'Settled Balance' : 'Remaining Balance'}
                      </span>
                      <span
                        className={`text-2xl font-bold font-mono tabular-nums ${
                          m.isCompleted
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {currencySymbol}{formatNumber(m.remainingBalance)}
                      </span>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 block">
                        {isBorrowed
                          ? m.totalInterestPaid > 0
                            ? 'Principal Paid / Total'
                            : 'Paid / Total Contract'
                          : 'Collected / Total'}
                      </span>
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {currencySymbol}{formatNumber(m.totalPaid)} / {currencySymbol}{formatNumber(m.totalContract)}
                      </span>
                      {m.totalInterestPaid > 0 && (
                        <span className="text-[10px] text-amber-600 dark:text-amber-400 block">
                          +{currencySymbol}{formatNumber(m.totalInterestPaid)} interest paid
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Progress Bar & Installment Counter */}
                  <div className="space-y-1.5">
                    <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          m.isCompleted
                            ? 'bg-emerald-500'
                            : isBorrowed
                            ? 'bg-indigo-600'
                            : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, m.progressPct))}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>
                        {m.totalTerms > 0
                          ? `${m.termsPaid} of ${m.totalTerms} installments (${m.remainingTerms} left)`
                          : `${(loan.payments || []).length} payments recorded`}
                      </span>
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {m.progressPct.toFixed(0)}%
                      </span>
                    </div>
                  </div>

                  {/* Fixed Installment Schedule & Template Sync Status */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 text-xs">
                    <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <span className="text-slate-400 dark:text-slate-500 font-sans">Installment: </span>
                      <strong className="font-semibold">
                        {currencySymbol}{formatNumber(loan.installmentAmount)}
                      </strong>
                      <span className="text-slate-400 dark:text-slate-500 font-sans">
                        {' '}
                        / {loan.frequency === 'bi-weekly' ? `cutoff (${loan.biweeklyPeriod || 'both'})` : 'month'}
                      </span>
                    </div>

                    {m.hasLinkedTemplate ? (
                      <span
                        className="text-[11px] text-indigo-600 dark:text-indigo-400 flex items-center gap-1 font-medium whitespace-nowrap shrink-0"
                        title="Linked to your Estimate Budget Template for automatic Budget Sheet sync"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>Budget Linked</span>
                      </span>
                    ) : !m.isCompleted ? (
                      <button
                        type="button"
                        onClick={() => onLinkLoanToTemplate(loan)}
                        className="text-[11px] text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 flex items-center gap-1 underline cursor-pointer whitespace-nowrap shrink-0"
                        title="Add this fixed installment to your Estimate Budget Templates"
                      >
                        <Link2 className="w-3 h-3" />
                        <span>Link to Template</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Action Footer */}
                <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    {!m.isCompleted && (
                      <button
                        type="button"
                        onClick={() => handleOpenPaymentModal(loan)}
                        className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                          isBorrowed
                            ? 'bg-indigo-600 hover:bg-indigo-500'
                            : 'bg-emerald-600 hover:bg-emerald-500'
                        }`}
                      >
                        <Receipt className="w-3.5 h-3.5" />
                        <span>{isBorrowed ? 'Record Payment' : 'Record Collection'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleHistory(loan.id)}
                      className="py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <History className="w-3.5 h-3.5 text-slate-400" />
                      <span>History ({sortedPayments.length})</span>
                      {isHistoryOpen ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                  </div>

                  {/* Expandable Payment Ledger History */}
                  {isHistoryOpen && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5 max-h-48 overflow-y-auto">
                      {loan.initialPaidAmount > 0 && (
                        <div className="flex items-center justify-between text-[11px] py-1 px-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400">
                          <span>
                            Prior Paid Balance ({loan.initialInstallmentsPaid || 0} terms)
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                            {currencySymbol}{formatNumber(loan.initialPaidAmount)}
                          </span>
                        </div>
                      )}
                      {sortedPayments.length > 0 ? (
                        sortedPayments.map((pay) => {
                          const hasInterestSplit = Boolean(pay.interestAmount && pay.interestAmount > 0);
                          const principalPortion = getLoanPaymentPrincipalPortion(pay);
                          return (
                            <div
                              key={pay.id}
                              className="flex items-center justify-between gap-2 text-[11px] py-1.5 px-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {pay.note || 'Installment payment'}
                                </div>
                                <div className="text-[10px] text-slate-400 flex items-center gap-1 flex-wrap font-mono tabular-nums">
                                  <span>{pay.date}</span>
                                  <span aria-hidden="true">&middot;</span>
                                  <span>
                                    {pay.source === 'budget_sync' ? 'Budget Sheet Sync' : 'Direct Entry'}
                                  </span>
                                  {(pay.accountName || pay.accountId) && (
                                    <>
                                      <span aria-hidden="true">&middot;</span>
                                      <span className="text-indigo-600 dark:text-indigo-400 font-sans font-medium truncate">
                                        {pay.accountName ||
                                          ledger.accounts.find((a) => a.id === pay.accountId)?.name ||
                                          'Bank Account'}
                                        {pay.fundCategory &&
                                        pay.fundCategory.trim().toLowerCase() !==
                                          'general reserves / starting capital'
                                          ? ` (${pay.fundCategory})`
                                          : ''}
                                      </span>
                                    </>
                                  )}
                                </div>
                                {hasInterestSplit && (
                                  <div className="text-[10px] text-amber-600 dark:text-amber-400 font-mono tabular-nums mt-0.5">
                                    Principal: {currencySymbol}{formatNumber(principalPortion)} &middot; Interest: {currencySymbol}{formatNumber(pay.interestAmount || 0)}
                                  </div>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <div className="text-right">
                                  <span className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 block">
                                    +{currencySymbol}{formatNumber(pay.amount)}
                                  </span>
                                  {hasInterestSplit && (
                                    <span className="text-[9px] font-mono tabular-nums text-slate-400 block">
                                      -{currencySymbol}{formatNumber(principalPortion)} bal
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onDeleteLoanPayment(loan.id, pay.id)}
                                  className="p-1 text-slate-400 hover:text-rose-600 rounded transition-colors cursor-pointer"
                                  title="Remove payment record"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <p className="text-[11px] text-slate-400 italic py-2 text-center">
                          No payments recorded yet. Mark the loan Paid in your Budget Sheet or click Record Payment.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Clean Empty State */
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-10 border border-slate-200 dark:border-slate-800 text-center max-w-xl mx-auto my-4 space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
            <Landmark className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {searchQuery
                ? 'No matching loans found'
                : filterTab === 'completed'
                ? 'No settled loans yet'
                : 'No active loans or receivables tracked yet'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Add your fixed-installment loans (SSS, Pag-IBIG, Car, Credit Card) or money lent to others. Link them to your Estimate Budget Template so marking an installment Paid in the Budget Sheet automatically updates your remaining balance.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => handleOpenAddModal('borrowed')}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Borrowed Loan (I Owe)</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenAddModal('lent')}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowDownLeft className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Add Lent Loan (Owed to Me)</span>
            </button>
          </div>
        </div>
      )}

      {/* Add / Edit Loan Modal */}
      {isLoanModalOpen && (
        <div className="fixed inset-0 m-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-2.5 sm:p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[88vh]">
            <div className="px-3.5 py-2.5 sm:px-5 sm:py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  {editingLoan
                    ? `Edit ${editingLoan.name}`
                    : formDirection === 'borrowed'
                    ? 'Add Borrowed Loan (I Owe)'
                    : 'Add Lent Loan (Owed to Me)'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {formDirection === 'borrowed'
                    ? 'Track fixed-installment debt, interest total, and payoff progress'
                    : 'Track money lent to others and schedule repayment collections'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsLoanModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitLoanForm} className="flex flex-col flex-1 min-h-0 text-xs">
              <div className="p-3.5 sm:p-5 space-y-2.5 sm:space-y-3.5 overflow-y-auto flex-1 min-h-0">
              {/* Direction Selector */}
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setFormDirection('borrowed');
                    if (!BORROWED_CATEGORIES.includes(formCategory)) {
                      setFormCategory(BORROWED_CATEGORIES[0]);
                    }
                  }}
                  className={`h-8 sm:h-9 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    formDirection === 'borrowed'
                      ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Borrowed (I Owe)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormDirection('lent');
                    if (!LENT_CATEGORIES.includes(formCategory)) {
                      setFormCategory(LENT_CATEGORIES[0]);
                    }
                  }}
                  className={`h-8 sm:h-9 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    formDirection === 'lent'
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ArrowDownLeft className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">Lent (Owed to Me)</span>
                </button>
              </div>

              {/* Loan Name & Counterparty */}
              <div className="grid grid-cols-2 gap-2 sm:gap-3">
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                      {formDirection === 'borrowed' ? 'Loan Name *' : 'Receivable Name *'}
                    </label>
                  </div>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder={
                      formDirection === 'borrowed'
                        ? 'e.g. SSS Loan, Car Loan'
                        : 'e.g. Lent to Mark'
                    }
                    className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                      {formDirection === 'borrowed' ? 'Lender / Bank' : 'Borrower Name'}
                    </label>
                  </div>
                  <input
                    type="text"
                    value={formCounterparty}
                    onChange={(e) => setFormCounterparty(e.target.value)}
                    placeholder={
                      formDirection === 'borrowed'
                        ? 'e.g. SSS, Pag-IBIG, BPI'
                        : 'e.g. Mark, Alex'
                    }
                    className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* Category & Start Date */}
              <div className="grid grid-cols-2 gap-2 sm:gap-3">
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                      Loan Category
                    </label>
                  </div>
                  <CustomSelect
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 text-[11px] sm:text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {Array.from(
                      new Set([
                        ...(formDirection === 'borrowed' ? BORROWED_CATEGORIES : LENT_CATEGORIES),
                        ...(formCategory.trim() ? [formCategory.trim()] : []),
                      ])
                    ).map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </CustomSelect>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                      Start / Issue Date
                    </label>
                  </div>
                  <input
                    type="date"
                    value={formStartDate}
                    onChange={(e) => setFormStartDate(e.target.value)}
                    className="block w-full max-w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 text-[11px] sm:text-xs font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {/* Fixed Installment Math Box */}
              <div className="p-3 sm:p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-2.5">
                <div className="flex items-center justify-between gap-1">
                  <div className="text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white truncate">
                    Installment &amp; Loan Value Schedule
                  </div>
                  <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium shrink-0">
                    {(parseFloat(formAnnualInterestRate) || 0) > 0
                      ? 'Amortizing Principal + Interest'
                      : 'Contract = Inst × Terms'}
                  </span>
                </div>

                {/* Row 1: Fixed Installment & Total Installments */}
                <div className="grid grid-cols-2 gap-2 sm:gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Installment ({currencySymbol}) *
                      </label>
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      required
                      value={formInstallmentAmount}
                      onChange={(e) => handleInstallmentOrTermsChange(e.target.value, formTotalInstallments)}
                      placeholder="e.g. 34337.31"
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Total Terms (Months) *
                      </label>
                    </div>
                    <input
                      type="number"
                      min="1"
                      max="600"
                      required
                      value={formTotalInstallments}
                      onChange={(e) => handleInstallmentOrTermsChange(formInstallmentAmount, e.target.value)}
                      placeholder="e.g. 276 (23 yrs × 12)"
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                {/* Row 2: Unified Loan Value / Principal & Interest Rate (% p.a.) */}
                <div className="grid grid-cols-2 gap-2 sm:gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        {(parseFloat(formAnnualInterestRate) || 0) > 0
                          ? `Loan Value / Principal (${currencySymbol}) *`
                          : `Total Loan / Contract (${currencySymbol}) *`}
                      </label>
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      required
                      value={formTotalContract}
                      onChange={(e) => handlePrincipalChange(e.target.value)}
                      placeholder="e.g. 4778820"
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs font-mono tabular-nums font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Interest (% p.a.) — Optional
                      </label>
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      max="100"
                      value={formAnnualInterestRate}
                      onChange={(e) => handleAnnualInterestRateChange(e.target.value)}
                      placeholder="e.g. 6.25 (or 0)"
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                {/* Row 3: MRI / Insurance (Optional), Payment Frequency & Due Date */}
                <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1 gap-1">
                      <label
                        className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate"
                        title="Optional Monthly MRI / Fire Insurance / Fee included in your installment. Leave blank or 0 for loans without MRI."
                      >
                        MRI / Ins ({currencySymbol})
                      </label>
                      {(() => {
                        const rateNum = parseFloat(formAnnualInterestRate) || 0;
                        const prinNum = parseFloat(formPrincipal) || parseFloat(formTotalContract) || 0;
                        const termsNum = parseInt(formTotalInstallments, 10) || 0;
                        const instNum = parseFloat(formInstallmentAmount) || 0;
                        if (rateNum > 0 && prinNum > 0 && termsNum > 0 && instNum > 0) {
                          const s = computeAmortizingLoanScheduleSummary(
                            prinNum,
                            rateNum,
                            termsNum,
                            0,
                            formFrequency,
                            formBiweeklyPeriod
                          );
                          const autoMri =
                            instNum > s.baseAnnuityPI + 0.005
                              ? roundCurrency(instNum - s.baseAnnuityPI)
                              : 0;
                          const currMri = roundCurrency(parseFloat(formPeriodicInsuranceFee) || 0);
                          if (autoMri > 0 && Math.abs(currMri - autoMri) > 0.005) {
                            return (
                              <button
                                type="button"
                                onClick={() => {
                                  setFormPeriodicInsuranceFee(String(autoMri));
                                  setIsMriManuallyEdited(true);
                                }}
                                className="text-[9px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer shrink-0"
                                title={`Auto-fill inferred MRI/Insurance (${currencySymbol}${formatNumber(autoMri)})`}
                              >
                                Auto
                              </button>
                            );
                          }
                        }
                        return null;
                      })()}
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={formPeriodicInsuranceFee}
                      onChange={(e) => {
                        setIsMriManuallyEdited(true);
                        setFormPeriodicInsuranceFee(e.target.value);
                      }}
                      placeholder="0 (No MRI)"
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Frequency
                      </label>
                    </div>
                    <CustomSelect
                      value={formFrequency}
                      onChange={(e) => setFormFrequency(e.target.value as 'monthly' | 'bi-weekly')}
                      className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 text-[11px] sm:text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="monthly">Monthly</option>
                      <option value="bi-weekly">Bi-Weekly (Cutoff)</option>
                    </CustomSelect>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Due Day / Schedule
                      </label>
                    </div>
                    <input
                      type="text"
                      value={formDueDay}
                      onChange={(e) => setFormDueDay(e.target.value)}
                      placeholder="e.g. 15th, 30th"
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-[11px] sm:text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                {/* Row 4: Bi-Weekly Cutoff Allocation (only if bi-weekly) */}
                {formFrequency === 'bi-weekly' && (
                  <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Bi-Weekly Cutoff Allocation
                      </label>
                    </div>
                    <CustomSelect
                      value={formBiweeklyPeriod}
                      onChange={(e) => setFormBiweeklyPeriod(e.target.value as 'P1' | 'P2' | 'both')}
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-[11px] sm:text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="both">Both Cutoffs (Period 1 and Period 2)</option>
                      <option value="P1">1st Cutoff Only (Period 1)</option>
                      <option value="P2">2nd Cutoff Only (Period 2)</option>
                    </CustomSelect>
                  </div>
                )}
              </div>

              {/* Prior Paid Balance (For migrating ongoing loans) */}
              <div className="p-3 sm:p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-2">
                <div className="text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white">
                  Prior Progress (If Started Before Tracking)
                </div>
                <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Terms Paid
                      </label>
                    </div>
                    <input
                      type="number"
                      min="0"
                      value={formInitialTermsPaid}
                      onChange={(e) => handleInitialTermsChange(e.target.value)}
                      placeholder="0"
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Outstanding Bal ({currencySymbol})
                      </label>
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={formOutstandingBalance}
                      onChange={(e) => handleOutstandingBalanceChange(e.target.value)}
                      placeholder="e.g. 4623633.62"
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Prior {formDirection === 'borrowed' ? 'Paid' : 'Collected'} ({currencySymbol})
                      </label>
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={formInitialAmountPaid}
                      onChange={(e) => handleInitialAmountPaidChange(e.target.value)}
                      placeholder="0"
                      className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs font-mono tabular-nums rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </div>

              {/* Notes / Reference */}
              <div className="min-w-0">
                <div className="flex items-center justify-between h-4 mb-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                    Notes / Reference (Optional)
                  </label>
                </div>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Account/PN #, special conditions..."
                  className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Auto-Sync to Recurring Templates Checkbox */}
              <label className="flex items-start gap-2.5 p-2.5 sm:p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formSyncTemplate}
                  onChange={(e) => setFormSyncTemplate(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 shrink-0"
                />
                <div className="text-[11px]">
                  <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                    Sync with Recurring Templates ({formDirection === 'borrowed' ? 'Expense → Loans' : 'Income → Other Income'})
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 text-[10px] leading-snug block mt-0.5">
                    Pre-populates this installment in your Budget and updates loan balance when marked Paid.
                  </span>
                </div>
              </label>

              {/* Optional Bank Account Deduction for Lent Loans */}
              {formDirection === 'lent' && !editingLoan && ledger.accounts.length > 0 && (
                <div className="p-3 sm:p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-800/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white">
                      Disburse Principal from Bank Account (Optional)
                    </span>
                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold px-1.5 py-0.5 rounded bg-emerald-100/70 dark:bg-emerald-900/50">
                      Bank Accounts
                    </span>
                  </div>
                  <p className="text-[10px] sm:text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                    Which Bank Account did this lent money come from? Select a Bank Account below to deduct the principal ({currencySymbol}{formatNumber(parseFloat(formPrincipal) || parseFloat(formTotalContract) || 0)}) from its balance now, or leave unselected to track the receivable agreement without moving Bank Account funds.
                  </p>
                  <AccountSelectDropdown
                    value={formDisburseAccountId}
                    onChange={setFormDisburseAccountId}
                    accounts={ledger.accounts}
                    currencySymbol={currencySymbol}
                    variant="white"
                    emptyOption={{
                      value: '',
                      label: 'Do not deduct from a Bank Account (track agreement only)',
                    }}
                    getAccountLabelSuffix={(acc) =>
                      ` — Current Balance: ${currencySymbol}${formatNumber(acc.balance)}`
                    }
                  />
                </div>
              )}

              </div>

              <div className="px-3.5 py-2.5 sm:px-5 sm:py-3 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsLoanModalOpen(false)}
                  className="h-8 sm:h-9 px-3.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-8 sm:h-9 px-4 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-xs transition-colors cursor-pointer"
                >
                  {editingLoan ? 'Save Changes' : formDirection === 'borrowed' ? 'Save Borrowed Loan' : 'Save Lent Receivable'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Payment / Collection Modal */}
      {paymentModalLoan && (
        <div className="fixed inset-0 m-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-2.5 sm:p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full overflow-hidden shadow-2xl flex flex-col max-h-[90vh] sm:max-h-[88vh]">
            <div className="px-3.5 py-2.5 sm:px-5 sm:py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                  {paymentModalLoan.direction === 'borrowed'
                    ? `Record Loan Payment — ${paymentModalLoan.name}`
                    : `Record Collection — ${paymentModalLoan.name}`}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Deducts from the remaining contract balance
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalLoan(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitPayment} className="flex flex-col flex-1 min-h-0 text-xs">
              <div className="p-3.5 sm:p-5 space-y-2.5 sm:space-y-3 overflow-y-auto flex-1 min-h-0">
              <div className="grid grid-cols-2 gap-2 sm:gap-3">
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                      Total Payment ({currencySymbol}) *
                    </label>
                  </div>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2.5 text-xs font-mono tabular-nums font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                      Payment Date *
                    </label>
                  </div>
                  <div className="flex items-center w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden focus-within:ring-2 focus-within:ring-indigo-500">
                    <input
                      type="date"
                      required
                      value={payDate}
                      onChange={(e) => setPayDate(e.target.value)}
                      className="w-full max-w-full min-w-0 h-full bg-transparent border-0 p-0 m-0 text-[11px] sm:text-xs font-mono text-slate-900 dark:text-white outline-none appearance-none"
                    />
                  </div>
                </div>
              </div>

              {/* Optional Interest Included in Payment (Amortization Split) */}
              {(() => {
                const modalMetrics = getLoanMetrics(paymentModalLoan);
                const totalPayNum = Math.max(0, parseFloat(payAmount) || 0);
                const rawIntNum = Math.max(0, parseFloat(payInterestAmount) || 0);
                const clampedIntNum = roundCurrency(Math.min(totalPayNum, rawIntNum));
                const principalAppliedNum = roundCurrency(Math.max(0, totalPayNum - clampedIntNum));
                const remBefore = modalMetrics.remainingBalance;
                const remAfter = Math.max(0, roundCurrency(remBefore - principalAppliedNum));
                const autoBreakdown = computePeriodicLoanBreakdown({
                  remainingBalance: remBefore,
                  annualInterestRate: paymentModalLoan.annualInterestRate,
                  periodicInsuranceFee: paymentModalLoan.periodicInsuranceFee,
                  remainingTerms: modalMetrics.remainingTerms,
                  installmentAmount: paymentModalLoan.installmentAmount || totalPayNum,
                  frequency: paymentModalLoan.frequency,
                  biweeklyPeriod: paymentModalLoan.biweeklyPeriod,
                });

                return (
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/70 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
                          Interest &amp; Insurance Included ({currencySymbol}) — Optional
                        </label>
                        <span className="text-[10px] text-slate-500 dark:text-slate-400 block leading-tight">
                          Deducted from Bank/Fund, but excluded from Loan Balance reduction
                        </span>
                      </div>
                      <input
                        type="number"
                        step="any"
                        min="0"
                        max={totalPayNum > 0 ? totalPayNum : undefined}
                        placeholder="0.00"
                        value={payInterestAmount}
                        onChange={(e) => setPayInterestAmount(e.target.value)}
                        className="w-28 sm:w-32 shrink-0 h-8 px-2.5 text-xs font-mono tabular-nums font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 text-right"
                      />
                    </div>
                    {totalPayNum > 0 && (
                      <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70 space-y-1 text-[11px]">
                        {autoBreakdown.insuranceAndFees > 0 && (
                          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            <span className="font-sans">
                              Auto Split ({paymentModalLoan.annualInterestRate}% p.a. + MRI/FII):
                            </span>
                            <span>
                              Int {currencySymbol}{formatNumber(autoBreakdown.interestOnly)} + Ins{' '}
                              {currencySymbol}{formatNumber(autoBreakdown.insuranceAndFees)}
                            </span>
                          </div>
                        )}
                        {clampedIntNum > 0 && (
                          <div className="flex items-center justify-between text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                            <span className="font-sans text-slate-500 dark:text-slate-400">
                              Amortization Split:
                            </span>
                            <span>
                              Principal <strong>{currencySymbol}{formatNumber(principalAppliedNum)}</strong> + Non-Principal{' '}
                              <strong className="text-amber-600 dark:text-amber-400">
                                {currencySymbol}{formatNumber(clampedIntNum)}
                              </strong>
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                          <span className="font-sans text-slate-500 dark:text-slate-400">
                            Loan Remaining Balance:
                          </span>
                          <span>
                            {currencySymbol}{formatNumber(remBefore)} &rarr;{' '}
                            <strong className="text-indigo-600 dark:text-indigo-400">
                              {currencySymbol}{formatNumber(remAfter)}
                            </strong>
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div>
                <div className="flex items-center justify-between h-4 mb-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Reference / Note
                  </label>
                </div>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder="e.g. Monthly installment or extra payment"
                  className="w-full h-8 sm:h-9 px-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {/* Optional Deduct from Bank Account & Goal Fund for Borrowed Loans */}
              {paymentModalLoan.direction === 'borrowed' && ledger.accounts.length > 0 && (
                <div className="space-y-2.5 p-2.5 sm:p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70">
                  <div>
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        Deduct from Bank Account (Pre-Funded Envelope)
                      </label>
                      {payDeductAccountId ? (
                        <span className="text-[9px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                          Pre-Funded Deduction
                        </span>
                      ) : payRecordInBudget ? (
                        <span className="text-[9px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 px-1.5 py-0.5 rounded border border-indigo-200 dark:border-indigo-800">
                          Budget Expense Active
                        </span>
                      ) : null}
                    </div>
                    <AccountSelectDropdown
                      value={payDeductAccountId}
                      onChange={(nextAccId) => {
                        setPayDeductAccountId(nextAccId);
                        if (nextAccId) {
                          // Automatically uncheck and lock Budget Sheet Expense so we don't double-deduct from Period Salary
                          setPayRecordInBudget(false);
                          // Auto-select the top Goal Fund held in this Bank Account (or General Reserves)
                          const topFundInBank = goalFundsBreakdown.namedFunds
                            .map((nf) => ({
                              name: nf.name,
                              amt: nf.accountBalances.get(nextAccId) || 0,
                            }))
                            .filter((item) => item.amt > 0.005)
                            .sort((a, b) => b.amt - a.amt)[0];
                          setPayDeductFundCategory(
                            topFundInBank ? topFundInBank.name : 'General Reserves / Starting Capital'
                          );
                        } else {
                          setPayRecordInBudget(true);
                          setPayDeductFundCategory('General Reserves / Starting Capital');
                        }
                      }}
                      accounts={ledger.accounts}
                      currencySymbol={currencySymbol}
                      showBalance={true}
                      variant="white"
                      emptyOption={{
                        value: '',
                        label: 'Do not deduct from a Bank Account (Pay via Budget Sheet Expense)',
                      }}
                    />
                  </div>

                  {payDeductAccountId && (() => {
                    const selAcc = ledger.accounts.find((a) => a.id === payDeductAccountId);
                    const accLabel = selAcc?.name || 'Selected Account';
                    const fundsInSelectedBank = goalFundsBreakdown.namedFunds
                      .map((nf) => ({
                        name: nf.name,
                        inBankAmount: nf.accountBalances.get(payDeductAccountId) || 0,
                        totalAmount: nf.currentBalance,
                      }))
                      .filter((item) => item.inBankAmount > 0.005);

                    const unallocInBank =
                      goalFundsBreakdown.unallocatedByAccount.get(payDeductAccountId) || 0;
                    const hasFundsInSelectedBank =
                      fundsInSelectedBank.length > 0 || unallocInBank > 0.005;

                    const pAmt = parseFloat(payAmount) || 0;
                    const isGeneral =
                      payDeductFundCategory.trim().toLowerCase() ===
                      'general reserves / starting capital';
                    const selectedNamedFund = isGeneral
                      ? undefined
                      : goalFundsBreakdown.namedFunds.find((nf) => nf.name === payDeductFundCategory);
                    const fundBalBefore = isGeneral
                      ? unallocInBank
                      : selectedNamedFund?.accountBalances.get(payDeductAccountId) ?? 0;
                    const fundBalAfter = Math.max(0, Math.round((fundBalBefore - pAmt) * 100) / 100);
                    const accBalBefore = selAcc?.balance || 0;
                    const accBalAfter = Math.max(0, Math.round((accBalBefore - pAmt) * 100) / 100);
                    const exceedsFundInBank = pAmt > roundCurrency(fundBalBefore) + 0.005;
                    const exceedsAccBal = pAmt > roundCurrency(accBalBefore) + 0.005;

                    return (
                      <>
                        <div>
                          <div className="flex items-center justify-between h-4 mb-1">
                            <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                              Deduct from Goal Fund / Reserve
                            </label>
                          </div>
                          <CustomSelect
                            value={payDeductFundCategory}
                            onChange={(e) => setPayDeductFundCategory(e.target.value)}
                            className="w-full h-8 sm:h-9 px-2.5 text-[11px] sm:text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            {hasFundsInSelectedBank ? (
                              <>
                                {fundsInSelectedBank.map((f) => (
                                  <option key={`in-${f.name}`} value={f.name}>
                                    {f.name} — {currencySymbol}
                                    {formatNumber(f.inBankAmount)} (in {accLabel})
                                  </option>
                                ))}
                                {unallocInBank > 0.005 && (
                                  <option value="General Reserves / Starting Capital">
                                    General Reserves / Unallocated — {currencySymbol}
                                    {formatNumber(unallocInBank)} (in {accLabel})
                                  </option>
                                )}
                              </>
                            ) : (
                              <option value="General Reserves / Starting Capital">
                                No available funds in {accLabel} ({currencySymbol}0)
                              </option>
                            )}
                          </CustomSelect>
                        </div>

                        <div className="p-2 rounded-lg bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 space-y-1 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-500 dark:text-slate-400 truncate">
                              Bank: <strong className="text-slate-800 dark:text-slate-200">{accLabel}</strong>
                            </span>
                            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                              {currencySymbol}{formatNumber(accBalBefore)} &rarr;{' '}
                              <strong className="text-rose-600 dark:text-rose-400">
                                {currencySymbol}{formatNumber(accBalAfter)}
                              </strong>
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-slate-500 dark:text-slate-400 truncate">
                              Fund:{' '}
                              <strong className="text-slate-800 dark:text-slate-200">
                                {isGeneral ? 'General Reserves' : payDeductFundCategory}
                              </strong>
                            </span>
                            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                              {currencySymbol}{formatNumber(fundBalBefore)} &rarr;{' '}
                              <strong className="text-rose-600 dark:text-rose-400">
                                {currencySymbol}{formatNumber(fundBalAfter)}
                              </strong>
                            </span>
                          </div>
                        </div>

                        {pAmt > 0 && (exceedsFundInBank || exceedsAccBal) && (
                          <div className="p-2 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
                            <span>
                              {exceedsFundInBank
                                ? `Exceeds ${isGeneral ? 'General Reserves (Unallocated)' : payDeductFundCategory} balance in ${accLabel} (${currencySymbol}${formatNumber(fundBalBefore)} available).`
                                : `Exceeds ${accLabel} account balance (${currencySymbol}${formatNumber(accBalBefore)} available).`}
                            </span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}

              {/* Optional Sync to Current Budget */}
              <label
                className={`flex items-start gap-2.5 p-2.5 sm:p-3 rounded-xl border transition-all ${
                  paymentModalLoan.direction === 'borrowed' && payDeductAccountId
                    ? 'bg-slate-100/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 cursor-not-allowed opacity-75'
                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200/70 dark:border-slate-700/70 cursor-pointer hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <input
                  type="checkbox"
                  checked={payRecordInBudget}
                  disabled={paymentModalLoan.direction === 'borrowed' && Boolean(payDeductAccountId)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setPayRecordInBudget(checked);
                    if (checked && paymentModalLoan.direction === 'borrowed') {
                      setPayDeductAccountId('');
                    }
                  }}
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <div className="text-[11px] min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {paymentModalLoan.direction === 'borrowed'
                        ? `Record in ${budget.year} Budget (Expense Sheet)`
                        : `Record in ${budget.year} Budget (Income)`}
                    </span>
                    {paymentModalLoan.direction === 'borrowed' && payDeductAccountId && (
                      <span className="text-[9px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/80 px-1.5 py-0.2 rounded border border-amber-300 dark:border-amber-700">
                        Locked Off
                      </span>
                    )}
                  </div>
                  <span className="text-slate-500 dark:text-slate-400 text-[10px] leading-snug block mt-0.5">
                    {paymentModalLoan.direction === 'borrowed'
                      ? payDeductAccountId
                        ? 'Disabled to prevent double deduction. This payment is already deducted from your Bank Account / Goal Fund above.'
                        : 'Logs a Paid Expense (Loans) entry in your Budget for this period, deducting from current salary.'
                      : 'Logs a Paid Income entry in your Budget for this period (same cashflow pool as your salary).'}
                  </span>
                </div>
              </label>

              {/* Optional Deposit to Bank Account for Lent Receivables */}
              {paymentModalLoan.direction === 'lent' && ledger.accounts.length > 0 && (
                <div>
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                      Deposit to Bank Account — General Reserves (Optional)
                    </label>
                  </div>
                  <AccountSelectDropdown
                    value={payDepositAccountId}
                    onChange={setPayDepositAccountId}
                    accounts={ledger.accounts}
                    currencySymbol={currencySymbol}
                    showBalance={true}
                    variant="white"
                    emptyOption={{
                      value: '',
                      label: 'Do not deposit to a Bank Account (Budget only)',
                    }}
                    getAccountLabelSuffix={(acc) =>
                      ` (${currencySymbol}${formatNumber(acc.balance)}) → General Reserves`
                    }
                  />
                </div>
              )}

              </div>

              <div className="px-3.5 py-2.5 sm:px-5 sm:py-3 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPaymentModalLoan(null)}
                  className="h-8 sm:h-9 px-3.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={(() => {
                    const pAmt = parseFloat(payAmount) || 0;
                    if (pAmt <= 0) return true;
                    if (paymentModalLoan.direction === 'borrowed' && payDeductAccountId) {
                      const selAcc = ledger.accounts.find((a) => a.id === payDeductAccountId);
                      if (!selAcc) return true;
                      const isGeneral =
                        payDeductFundCategory.trim().toLowerCase() === 'general reserves / starting capital';
                      const selectedNamedFund = isGeneral
                        ? undefined
                        : goalFundsBreakdown.namedFunds.find((nf) => nf.name === payDeductFundCategory);
                      const unallocInBank =
                        goalFundsBreakdown.unallocatedByAccount.get(payDeductAccountId) || 0;
                      const fundInBankBefore = isGeneral
                        ? unallocInBank
                        : selectedNamedFund?.accountBalances.get(payDeductAccountId) ?? 0;
                      const maxDeductible = roundCurrency(Math.min(selAcc.balance, fundInBankBefore));
                      if (pAmt > maxDeductible + 0.005 || maxDeductible <= 0) {
                        return true;
                      }
                    }
                    return false;
                  })()}
                  className="h-8 sm:h-9 px-4 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white shadow-xs transition-colors cursor-pointer"
                >
                  Confirm {paymentModalLoan.direction === 'borrowed' ? 'Payment' : 'Collection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
