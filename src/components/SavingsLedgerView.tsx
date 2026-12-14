import React, { useState, useMemo, useEffect } from 'react';
import {
  PiggyBank,
  Plus,
  Coins,
  Calculator,
  ArrowRight,
  X,
  Sliders,
  Edit2,
  Trash2,
  AlertTriangle,
  Landmark,
  Wallet,
  Check,
  ArrowDownRight,
  ArrowLeftRight,
  Target,
  Search,
  History,
  Sparkles,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  ArrowUpDown,
} from 'lucide-react';
import {
  SavingsLedgerData,
  SavingsAccount,
  SavingsTransaction,
  YearBudgetData,
} from '../types/finance';
import {
  resolveCanonicalSinkingFundName,
  findClosestSinkingFundMatch,
  normalizeSavingCategoryGroup,
  resolveFundCategoryWithTemplates,
  stripDefaultStarterTemplates,
  collectActiveSinkingFundNames,
  SAVING_CATEGORIES,
  DEFAULT_SINKING_FUND_NAMES,
  MONTH_NAMES,
} from '../services/sampleData';
import {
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
  sanitizeHexColor,
} from '../utils/budgetCalculations';
import { AccountSelectDropdown } from './AccountSelectDropdown';
import { CustomSelect } from './CustomSelect';

const ACCOUNT_COLORS = [
  '#10b981', // Emerald
  '#3b82f6', // Blue
  '#8b5cf6', // Purple
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#06b6d4', // Cyan
  '#6366f1', // Indigo
  '#14b8a6', // Teal
  '#f43f5e', // Rose
  '#64748b', // Slate
];

const ACCOUNT_CATEGORIES: string[] = [
  'Digital Bank (High-Yield)',
  'Traditional Bank (Savings / Checking)',
  'E-Wallet',
  'Pag-IBIG MP2 & Gov\'t Savings',
  'Emergency Fund',
  'Time Deposit',
  'Stocks & Equities (PSE / Global)',
  'Mutual Funds & UITF',
  'Crypto & Digital Assets',
  'Cash on Hand',
];

const WITHDRAWAL_REASONS: string[] = [
  'Emergency Fund / Medical',
  'Bills & Living Expenses',
  'Tuition / School Fees',
  'Family Support / Remittance',
  'Major Purchase / Appliance',
  'Debt / Loan Settlement',
  'Home Maintenance / Repairs',
  'Travel / Vacation',
  'Cash on Hand',
  'Other',
];

const FUND_COLORS = [
  '#10b981', // Emerald
  '#6366f1', // Indigo
  '#f59e0b', // Amber
  '#06b6d4', // Cyan
  '#ec4899', // Pink
  '#8b5cf6', // Purple
  '#3b82f6', // Blue
  '#14b8a6', // Teal
  '#f43f5e', // Rose
  '#64748b', // Slate
];

export interface CategoryFundSummary {
  id: string;
  name: string;
  category: string;
  color: string;
  totalInflow: number;
  totalOutflow: number;
  currentBalance: number;
  percentageOfTotal: number;
  accounts: {
    accountId: string;
    accountName: string;
    accountType?: string;
    accountColor?: string;
    amount: number;
    percentage: number;
  }[];
  transactionCount: number;
  latestDate?: string;
  plannedAnnualTarget?: number;
  savedThisYear?: number;
}

interface SavingsLedgerViewProps {
  ledger: SavingsLedgerData;
  budget?: YearBudgetData;
  onAddTransaction: (tx: Omit<SavingsTransaction, 'id' | 'runningTotalCapital'>) => void;
  onUpdateTransaction?: (txId: string, updated: Partial<SavingsTransaction>) => void;
  onDeleteTransaction?: (txId: string) => void;
  onAddAccount: (account: Omit<SavingsAccount, 'id'>) => void;
  onUpdateAccount?: (accountId: string, updates: Partial<SavingsAccount>) => void;
  onDeleteAccount?: (accountId: string, reassignToAccountId?: string) => void;
  onRenameOrMergeFund?: (
    oldFundName: string,
    newFundName: string,
    newMonthlyTarget?: number,
    newSavingCategory?: string
  ) => void;
  onDeleteFund?: (fundName: string, reassignToFund?: string) => void;
  currencySymbol?: string;
}

export const SavingsLedgerView: React.FC<SavingsLedgerViewProps> = ({
  ledger,
  budget,
  onAddTransaction,
  onUpdateTransaction,
  onDeleteTransaction,
  onAddAccount,
  onUpdateAccount,
  onDeleteAccount,
  onRenameOrMergeFund,
  onDeleteFund,
  currencySymbol = '$',
}) => {
  // Primary sub-navigation: default to Sinking Funds for immediate goal visibility
  const [activeTab, setActiveTab] = useState<'sinking_funds' | 'accounts' | 'transactions' | 'calculator'>('sinking_funds');

  // Transaction modal state (Unified Deposit, Withdraw, Transfer)
  const [isTransactionModalOpen, setIsTransactionModalOpen] = useState(false);
  const [transactionMode, setTransactionMode] = useState<'deposit' | 'withdraw' | 'transfer'>('deposit');
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [isManageAccountsModalOpen, setIsManageAccountsModalOpen] = useState(false);
  const [isManageFundsModalOpen, setIsManageFundsModalOpen] = useState(false);
  const [hideZeroBalanceFunds, setHideZeroBalanceFunds] = useState(false);
  const [fundSearchQuery, setFundSearchQuery] = useState('');
  const [selectedFundCategoryGroup, setSelectedFundCategoryGroup] = useState<string>('all');
  const [expandedFundSliceCards, setExpandedFundSliceCards] = useState<Record<string, boolean>>({});
  const [fundSort, setFundSort] = useState<{
    key: 'name' | 'balance' | 'share' | 'banks';
    dir: 'asc' | 'desc';
  }>({ key: 'balance', dir: 'desc' });
  const [accountSearchQuery, setAccountSearchQuery] = useState('');
  const [selectedAccountTypeFilter, setSelectedAccountTypeFilter] = useState<string>('all');
  const [expandedAccountSliceCards, setExpandedAccountSliceCards] = useState<Record<string, boolean>>({});
  const [accountSort, setAccountSort] = useState<{
    key: 'name' | 'balance' | 'earmarked' | 'unallocated' | 'apy';
    dir: 'asc' | 'desc';
  }>({ key: 'balance', dir: 'desc' });

  // Fund edit/delete state
  const [editingFund, setEditingFund] = useState<CategoryFundSummary | null>(null);
  const [editFundName, setEditFundName] = useState('');
  const [editFundCategory, setEditFundCategory] = useState('Short-Term & General Savings');
  const [editFundMergeTarget, setEditFundMergeTarget] = useState('');
  const [editFundMonthlyTarget, setEditFundMonthlyTarget] = useState('');
  const [deletingFund, setDeletingFund] = useState<CategoryFundSummary | null>(null);
  const [deleteFundReassignTo, setDeleteFundReassignTo] = useState('General Reserves / Starting Capital');

  // Ledger history filters
  const [selectedFundFilter, setSelectedFundFilter] = useState<string>('all');
  const [selectedAccountFilter, setSelectedAccountFilter] = useState<string>('all');
  const [selectedSourceFilter, setSelectedSourceFilter] = useState<string>('all');
  const [txSearchQuery, setTxSearchQuery] = useState<string>('');

  // Form states - Deposit
  const [depositAmount, setDepositAmount] = useState('');
  const [depositType, setDepositType] = useState<'interest_yield' | 'manual_deposit'>('manual_deposit');
  const [depositAccountId, setDepositAccountId] = useState(ledger.accounts[0]?.id || '');
  const [depositCategory, setDepositCategory] = useState<string>('');
  const [depositCustomCategory, setDepositCustomCategory] = useState<string>('');
  const [depositNote, setDepositNote] = useState('');
  const [depositDate, setDepositDate] = useState(new Date().toISOString().split('T')[0]);

  // Form states - Withdraw
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawAccountId, setWithdrawAccountId] = useState(ledger.accounts[0]?.id || '');
  const [withdrawCategory, setWithdrawCategory] = useState('General Reserves / Starting Capital');
  const [withdrawNote, setWithdrawNote] = useState('');
  const [withdrawDate, setWithdrawDate] = useState(new Date().toISOString().split('T')[0]);

  // Form states - Transfer
  const [transferAmount, setTransferAmount] = useState('');
  const [transferFromAccountId, setTransferFromAccountId] = useState(ledger.accounts[0]?.id || '');
  const [transferToAccountId, setTransferToAccountId] = useState(ledger.accounts[1]?.id || ledger.accounts[0]?.id || '');
  const [transferCategory, setTransferCategory] = useState('General Reserves / Starting Capital');
  const [transferNote, setTransferNote] = useState('');
  const [transferDate, setTransferDate] = useState(new Date().toISOString().split('T')[0]);
  const [swapWithTargetUnallocated, setSwapWithTargetUnallocated] = useState(false);

  // Form states - Reallocate Category Funds
  const [isReallocateModalOpen, setIsReallocateModalOpen] = useState(false);
  const [reallocateFromCategory, setReallocateFromCategory] = useState<string>('General Reserves / Starting Capital');
  const [reallocateToCategory, setReallocateToCategory] = useState<string>('');
  const [reallocateCustomCategory, setReallocateCustomCategory] = useState<string>('');
  const [reallocateAmount, setReallocateAmount] = useState('');
  const [reallocateAccountId, setReallocateAccountId] = useState<string>('');
  const [reallocateNote, setReallocateNote] = useState('');
  const [reallocateDate, setReallocateDate] = useState(new Date().toISOString().split('T')[0]);

  // Account modal states - Add
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<string>('Digital Bank (High-Yield)');
  const [accInstitution, setAccInstitution] = useState('');
  const [accBalance, setAccBalance] = useState('');
  const [accApy, setAccApy] = useState('4.5');
  const [accColor, setAccColor] = useState(ACCOUNT_COLORS[0]);

  // Account modal states - Edit / Rename
  const [isEditAccountModalOpen, setIsEditAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<SavingsAccount | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<string>('Digital Bank (High-Yield)');
  const [editInstitution, setEditInstitution] = useState('');
  const [editBalance, setEditBalance] = useState('');
  const [editApy, setEditApy] = useState('');
  const [editColor, setEditColor] = useState(ACCOUNT_COLORS[0]);

  // Account modal states - Delete
  const [isDeleteAccountModalOpen, setIsDeleteAccountModalOpen] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState<SavingsAccount | null>(null);
  const [reassignAccountId, setReassignAccountId] = useState('');

  // Edit Transaction modal states
  const [editingTx, setEditingTx] = useState<SavingsTransaction | null>(null);
  const [editTxAmount, setEditTxAmount] = useState('');
  const [editTxDate, setEditTxDate] = useState('');
  const [editTxNote, setEditTxNote] = useState('');
  const [editTxAccountId, setEditTxAccountId] = useState('');
  const [editTxToAccountId, setEditTxToAccountId] = useState('');
  const [editTxCategory, setEditTxCategory] = useState('');
  const [editTxCustomCategory, setEditTxCustomCategory] = useState('');
  const [editTxToCategory, setEditTxToCategory] = useState('');
  const [editTxCustomToCategory, setEditTxCustomToCategory] = useState('');

  // Compound simulator state
  const [simYears, setSimYears] = useState(10);
  const [simMonthly, setSimMonthly] = useState(1200);
  const [simRate, setSimRate] = useState(7.5);

  // Keep selected account IDs valid when accounts are added, deleted, or imported
  useEffect(() => {
    const firstAcc = ledger.accounts[0]?.id || '';
    if (!ledger.accounts.some((a) => a.id === depositAccountId)) {
      setDepositAccountId(firstAcc);
    }
    if (!ledger.accounts.some((a) => a.id === withdrawAccountId)) {
      setWithdrawAccountId(firstAcc);
    }
    const validFrom = ledger.accounts.some((a) => a.id === transferFromAccountId)
      ? transferFromAccountId
      : firstAcc;
    if (validFrom !== transferFromAccountId) {
      setTransferFromAccountId(validFrom);
    }
    const validToExists =
      ledger.accounts.some((a) => a.id === transferToAccountId) &&
      (ledger.accounts.length <= 1 || transferToAccountId !== validFrom);
    if (!validToExists) {
      const other = ledger.accounts.find((a) => a.id !== validFrom);
      setTransferToAccountId(other ? other.id : firstAcc);
    }
  }, [ledger.accounts, depositAccountId, withdrawAccountId, transferFromAccountId, transferToAccountId]);

  const handleOpenEditTx = (tx: SavingsTransaction) => {
    setEditingTx(tx);
    setEditTxAmount(String(tx.amount));
    setEditTxDate(tx.date);
    setEditTxNote(tx.note);
    setEditTxAccountId(tx.accountId);
    setEditTxToAccountId(
      tx.toAccountId ||
        ledger.accounts.find((a) => a.id !== tx.accountId)?.id ||
        ledger.accounts[0]?.id ||
        ''
    );
    const rawCat = (tx.category || '').trim();
    setEditTxCategory(
      rawCat.toLowerCase() === 'general reserves / starting capital' ? '' : rawCat
    );
    setEditTxCustomCategory('');
    const rawToCat = (tx.toCategory || '').trim();
    setEditTxToCategory(
      rawToCat.toLowerCase() === 'general reserves / starting capital' ? '' : rawToCat
    );
    setEditTxCustomToCategory('');
  };

  const parseDateYearAndPeriod = (dateStr: string): { year: number; period: string } => {
    const parts = (dateStr || '').split('-').map((n) => parseInt(n, 10));
    if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      const mIdx = Math.max(0, Math.min(11, parts[1] - 1));
      return { year: parts[0], period: MONTH_NAMES[mIdx] || 'Jan' };
    }
    const now = new Date();
    return { year: now.getFullYear(), period: MONTH_NAMES[now.getMonth()] || 'Jan' };
  };

  const handleSaveEditTx = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTx || !onUpdateTransaction) return;
    const amt = parseFloat(editTxAmount);
    if (isNaN(amt) || amt <= 0) return;
    const targetAcc = ledger.accounts.find((a) => a.id === editTxAccountId) || ledger.accounts[0];
    const resolvedCategory =
      editTxCategory === '__custom__' ? editTxCustomCategory.trim() : editTxCategory.trim();
    const resolvedToCategory =
      editTxToCategory === '__custom__'
        ? editTxCustomToCategory.trim()
        : editTxToCategory.trim();
    const { year, period } = parseDateYearAndPeriod(editTxDate);

    const finalFromCat = resolvedCategory || 'General Reserves / Starting Capital';
    if (
      editingTx.source === 'transfer' ||
      editingTx.source === 'withdrawal' ||
      editingTx.source === 'reallocation'
    ) {
      const oldCat = (editingTx.category || 'General Reserves / Starting Capital').trim();
      const sameAcc = Boolean(targetAcc && targetAcc.id === editingTx.accountId);
      const sameFundInAcc =
        sameAcc && finalFromCat.toLowerCase() === oldCat.toLowerCase();
      const priorAccRefund =
        editingTx.source !== 'reallocation' && sameAcc ? editingTx.amount : 0;
      const priorFundRefund = sameFundInAcc ? editingTx.amount : 0;
      const fromCheck = validateSourceFromBalance(
        amt,
        targetAcc,
        finalFromCat,
        categoryFunds,
        unallocatedFund,
        editingTx.source === 'reallocation' ? priorFundRefund : priorAccRefund,
        priorFundRefund
      );
      if (editingTx.source === 'reallocation') {
        if (fromCheck.exceedsFundInAccount) return;
      } else if (!fromCheck.isValidAmount) {
        return;
      }
    }

    if (editingTx.source === 'transfer') {
      const targetToAcc =
        ledger.accounts.find((a) => a.id === editTxToAccountId) ||
        ledger.accounts.find((a) => a.id !== (targetAcc ? targetAcc.id : editingTx.accountId)) ||
        ledger.accounts[0];
      onUpdateTransaction(editingTx.id, {
        amount: amt,
        date: editTxDate,
        year,
        period,
        note: editTxNote.trim() || editingTx.note,
        category: finalFromCat,
        accountId: targetAcc ? targetAcc.id : editingTx.accountId,
        accountName: targetAcc ? targetAcc.name : editingTx.accountName,
        toAccountId: targetToAcc ? targetToAcc.id : editingTx.toAccountId,
        toAccountName: targetToAcc ? targetToAcc.name : editingTx.toAccountName,
      });
      setEditingTx(null);
      return;
    }

    if (editingTx.source === 'reallocation') {
      const finalToCat = resolvedToCategory || 'General Reserves / Starting Capital';
      if (finalFromCat.toLowerCase() === finalToCat.toLowerCase()) return;
      onUpdateTransaction(editingTx.id, {
        amount: amt,
        date: editTxDate,
        year,
        period,
        note: editTxNote.trim() || `Reallocated from ${finalFromCat} to ${finalToCat}`,
        category: finalFromCat,
        toCategory: finalToCat,
        accountId: targetAcc ? targetAcc.id : editingTx.accountId,
        accountName: targetAcc ? targetAcc.name : editingTx.accountName,
      });
      setEditingTx(null);
      return;
    }

    onUpdateTransaction(editingTx.id, {
      amount: amt,
      date: editTxDate,
      year,
      period,
      note: editTxNote.trim() || editingTx.note,
      category:
        resolvedCategory ||
        (editingTx.source === 'withdrawal' ||
        editingTx.source === 'budget_sync' ||
        Boolean(editingTx.category)
          ? 'General Reserves / Starting Capital'
          : undefined),
      accountId: targetAcc ? targetAcc.id : editingTx.accountId,
      accountName: targetAcc ? targetAcc.name : editingTx.accountName,
    });
    setEditingTx(null);
  };

  const transactions = useMemo(
    () =>
      [...ledger.transactions].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      ),
    [ledger.transactions]
  );

  const accountsBalanceSum = ledger.accounts.reduce((sum, a) => sum + (a.balance || 0), 0);
  const totalCapital =
    accountsBalanceSum > 0
      ? accountsBalanceSum
      : ledger.transactions.length > 0
      ? ledger.transactions[ledger.transactions.length - 1].runningTotalCapital ?? 0
      : ledger.initialCapital || 0;

  // Next milestone computation
  const milestones = [10000, 25000, 50000, 75000, 100000, 150000, 250000, 500000, 1000000];
  const nextMilestone = milestones.find((m) => m > totalCapital) || 1000000;
  const prevMilestone = milestones.slice().reverse().find((m) => m <= totalCapital) || 0;
  const milestoneProgress = Math.min(
    100,
    Math.max(0, ((totalCapital - prevMilestone) / (nextMilestone - prevMilestone)) * 100)
  );

  // Summary metrics
  const budgetSyncAdditions = ledger.transactions
    .filter((tx) => tx.source === 'budget_sync')
    .reduce((sum, tx) => sum + tx.amount, 0);

  const yieldAdditions = ledger.transactions
    .filter((tx) => tx.source === 'interest_yield')
    .reduce((sum, tx) => sum + tx.amount, 0);

  const totalWithdrawn = ledger.transactions
    .filter((tx) => tx.source === 'withdrawal')
    .reduce((sum, tx) => sum + tx.amount, 0);

  // Category & Sinking Funds Aggregation
  const categoryFunds = useMemo(() => {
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
        latestDate?: string;
        plannedAnnualTarget?: number;
        savedThisYear?: number;
        explicitTargetAccountIds?: string[];
      }
    >();

    const resolveSavingCategory = (fundName: string, fallbackCategory?: string): string =>
      resolveFundCategoryWithTemplates(
        fundName,
        budget?.itemTemplates,
        budget?.entries,
        budget?.customCategories?.saving,
        fallbackCategory
      );

    const activeSavingTemplates = (
      budget?.isPersonalizedTemplate
        ? stripDefaultStarterTemplates(budget.itemTemplates)
        : budget?.itemTemplates || []
    ).filter((t) => t.type === 'saving');

    const knownCanonicalPool = Array.from(
      new Set([
        ...(budget?.isPersonalizedTemplate ? [] : DEFAULT_SINKING_FUND_NAMES),
        ...activeSavingTemplates.map((t) =>
          resolveCanonicalSinkingFundName(
            t.item,
            t.category,
            budget?.isPersonalizedTemplate ? [] : DEFAULT_SINKING_FUND_NAMES,
            !budget?.isPersonalizedTemplate
          )
        ),
      ])
    );

    const getOrCreateFund = (name: string, category?: string, customColor?: string) => {
      const canonical = resolveCanonicalSinkingFundName(
        name,
        category,
        knownCanonicalPool,
        !budget?.isPersonalizedTemplate
      );
      const trimmed = canonical.trim();
      const key = trimmed.toLowerCase();
      if (!knownCanonicalPool.some((p) => p.toLowerCase() === key)) {
        knownCanonicalPool.push(trimmed);
      }
      const resolvedCat = resolveSavingCategory(trimmed, category);
      if (!fundMap.has(key)) {
        const assignedColor = customColor || FUND_COLORS[fundMap.size % FUND_COLORS.length];
        fundMap.set(key, {
          id: `fund-${fundMap.size + 1}`,
          name: trimmed,
          category: resolvedCat,
          color: assignedColor,
          inflow: 0,
          outflow: 0,
          accounts: new Map(),
          txCount: 0,
          explicitTargetAccountIds: [],
        });
      }
      return fundMap.get(key)!;
    };

    // 1. Pre-register known fund templates from budget
    activeSavingTemplates.forEach((tpl, idx) => {
      if (
        tpl.item.trim().toLowerCase() === 'general reserves / starting capital' ||
        (tpl.category || '').trim().toLowerCase() === 'unallocated cash pool'
      ) {
        return;
      }
      const fund = getOrCreateFund(
        tpl.item,
        tpl.category || 'General Savings',
        FUND_COLORS[idx % FUND_COLORS.length]
      );
      const annualMultiplier =
        tpl.frequency === 'bi-weekly' && (!tpl.biweeklyPeriod || tpl.biweeklyPeriod === 'both')
          ? 24
          : 12;
      fund.plannedAnnualTarget = Math.max(
        fund.plannedAnnualTarget || 0,
        (tpl.defaultEstimatedCost || 0) * annualMultiplier
      );
    });

    // 2. Track budget entries for this year
    if (budget?.entries) {
      budget.entries
        .filter((e) => e.type === 'saving')
        .forEach((entry) => {
          const rawItem = (entry.item || entry.description || '').trim();
          if (
            rawItem.toLowerCase() === 'general reserves / starting capital' ||
            (entry.category || '').trim().toLowerCase() === 'unallocated cash pool'
          ) {
            return;
          }
          const fundName = resolveCanonicalSinkingFundName(
            rawItem,
            entry.category,
            knownCanonicalPool,
            !budget?.isPersonalizedTemplate
          );
          if (
            fundName.trim().toLowerCase() === 'general reserves / starting capital' ||
            fundName.trim().toLowerCase() === 'unallocated cash pool'
          ) {
            return;
          }
          const fund = getOrCreateFund(fundName, entry.category || 'General Savings');
          if (entry.status !== 'Pending') {
            fund.savedThisYear = (fund.savedThisYear || 0) + (entry.actualCost ?? entry.amount ?? 0);
          }
        });
    }

    // 3. Process all ledger transactions in chronological order (inflows -> transfers -> reallocations -> withdrawals on same day)
    const chronologicalTxs = sortLedgerTransactionsForAggregation(ledger.transactions);
    const transferTxs: { accountId: string; toAccountId?: string; amount: number }[] = [];
    const spilloverTxs: {
      fromAccountId: string;
      absorbedByAccountId: string;
      amount: number;
    }[] = [];

    chronologicalTxs.forEach((tx) => {
      const amt = tx.amount || 0;
      if (amt <= 0) return;
      const accObj = ledger.accounts.find((a) => a.id === tx.accountId);
      const accName = accObj ? accObj.name : tx.accountName;

      if (tx.source === 'transfer') {
        if (
          tx.category &&
          tx.category.trim().toLowerCase() !== 'general reserves / starting capital'
        ) {
          const targetFund = getOrCreateFund(tx.category, tx.category);
          targetFund.txCount += 1;
          if (!targetFund.latestDate || new Date(tx.date) > new Date(targetFund.latestDate)) {
            targetFund.latestDate = tx.date;
          }
          const toAccObj = tx.toAccountId
            ? ledger.accounts.find((a) => a.id === tx.toAccountId)
            : undefined;
          const toAccName = toAccObj ? toAccObj.name : (tx.toAccountName || 'Account');
          if (!targetFund.explicitTargetAccountIds) {
            targetFund.explicitTargetAccountIds = [];
          }
          const currentNet = Math.max(
            0,
            roundCurrency(targetFund.inflow - targetFund.outflow)
          );
          applyFundSliceTransfer(
            targetFund.accounts,
            currentNet,
            tx.accountId,
            accName,
            tx.toAccountId,
            toAccName,
            amt,
            targetFund.explicitTargetAccountIds
          );
        } else {
          transferTxs.push({
            accountId: tx.accountId,
            toAccountId: tx.toAccountId,
            amount: amt,
          });
        }
        return;
      }

      if (tx.source === 'reallocation') {
        const fromFundName = tx.category || 'General Reserves / Starting Capital';
        const toFundName = tx.toCategory || 'General Reserves / Starting Capital';
        const isFromUnallocated =
          fromFundName.trim().toLowerCase() === 'general reserves / starting capital';
        const isToUnallocated =
          toFundName.trim().toLowerCase() === 'general reserves / starting capital';

        let deductedSlices: { accountId: string; accountName: string; amount: number }[] = [];

        if (!isFromUnallocated) {
          const fromFund = getOrCreateFund(fromFundName);
          fromFund.txCount += 1;
          if (!fromFund.latestDate || new Date(tx.date) > new Date(fromFund.latestDate)) {
            fromFund.latestDate = tx.date;
          }
          fromFund.outflow = roundCurrency(fromFund.outflow + amt);
          deductedSlices = applyFundSliceOutflow(
            fromFund.accounts,
            tx.accountId,
            accName,
            amt
          );
        }

        if (!isToUnallocated) {
          const toFund = getOrCreateFund(toFundName);
          toFund.txCount += 1;
          if (!toFund.latestDate || new Date(tx.date) > new Date(toFund.latestDate)) {
            toFund.latestDate = tx.date;
          }
          toFund.inflow = roundCurrency(toFund.inflow + amt);
          if (!isFromUnallocated && deductedSlices.length > 0) {
            deductedSlices.forEach((slice) => {
              const sliceAccObj = ledger.accounts.find((a) => a.id === slice.accountId);
              const sliceAccName = sliceAccObj ? sliceAccObj.name : slice.accountName;
              const toAcc = toFund.accounts.get(slice.accountId) || {
                accountId: slice.accountId,
                accountName: sliceAccName,
                amount: 0,
              };
              toAcc.amount = roundCurrency(toAcc.amount + slice.amount);
              toFund.accounts.set(slice.accountId, toAcc);
            });
          } else if (tx.accountId) {
            const toAcc = toFund.accounts.get(tx.accountId) || {
              accountId: tx.accountId,
              accountName: accName,
              amount: 0,
            };
            toAcc.amount = roundCurrency(toAcc.amount + amt);
            toFund.accounts.set(tx.accountId, toAcc);
          }
          if (Array.from(toFund.accounts.values()).some((s) => s.amount < 0)) {
            normalizeFundAccountSlices(
              toFund.accounts,
              Math.max(0, roundCurrency(toFund.inflow - toFund.outflow)),
              toFund.explicitTargetAccountIds
            );
          }
        }
        return;
      }

      let fundName = '';
      let category = tx.category || 'General Savings';

      if (tx.category && tx.category.trim().toLowerCase() === 'general reserves / starting capital') {
        return;
      }

      if (tx.source === 'interest_yield') {
        fundName = tx.category && tx.category.trim() ? tx.category.trim() : 'Compounding Yields & Dividend';
        category = tx.category && tx.category.trim() ? 'Savings / Yield' : 'Yield & Interest';
      } else if (tx.source === 'withdrawal') {
        const rawWithdrawCat = (tx.category || '').trim();
        const cleanedWithdrawNote = tx.note
          .replace(/^Withdrawal:\s*/i, '')
          .split(' — ')[0]
          .trim();
        if (
          !rawWithdrawCat ||
          rawWithdrawCat.toLowerCase() === 'general reserves / starting capital' ||
          rawWithdrawCat.toLowerCase() === 'general unallocated withdrawal' ||
          WITHDRAWAL_REASONS.some((r) => r.toLowerCase() === rawWithdrawCat.toLowerCase())
        ) {
          const matchedKnown =
            (rawWithdrawCat
              ? findClosestSinkingFundMatch(rawWithdrawCat, knownCanonicalPool)
              : null) ||
            (cleanedWithdrawNote &&
            cleanedWithdrawNote.toLowerCase() !== 'general reserves / starting capital' &&
            !WITHDRAWAL_REASONS.some((r) => r.toLowerCase() === cleanedWithdrawNote.toLowerCase())
              ? findClosestSinkingFundMatch(cleanedWithdrawNote, knownCanonicalPool)
              : null);
          if (!matchedKnown) {
            return;
          }
          fundName = matchedKnown;
          category = matchedKnown;
        } else {
          fundName =
            resolveCanonicalSinkingFundName(
              rawWithdrawCat || cleanedWithdrawNote,
              rawWithdrawCat,
              knownCanonicalPool,
              !budget?.isPersonalizedTemplate
            ) || 'General Withdrawal';
          category = rawWithdrawCat || 'Withdrawal';
        }
      } else {
        const linkedEntry = tx.budgetEntryId
          ? budget?.entries?.find((e) => e.id === tx.budgetEntryId)
          : undefined;
        if (linkedEntry) {
          if (
            linkedEntry.status === 'Pending' ||
            (linkedEntry.actualCost ?? linkedEntry.amount ?? 0) <= 0
          ) {
            return;
          }
          const rawLinkedItem = (linkedEntry.item || linkedEntry.description || '').trim();
          if (rawLinkedItem.toLowerCase() === 'general reserves / starting capital') {
            return;
          }
          fundName = resolveCanonicalSinkingFundName(
            rawLinkedItem,
            linkedEntry.category,
            knownCanonicalPool,
            !budget?.isPersonalizedTemplate
          );
          if (fundName.trim().toLowerCase() === 'general reserves / starting capital') {
            return;
          }
          category = linkedEntry.category || category;
        } else if (tx.source === 'manual_deposit' && !tx.category) {
          const safeNote = tx.note || '';
          if (!/^(Budget Sync|Manual Deposit|Direct Deposit):\s*/i.test(safeNote)) {
            return;
          }
          const cleanNote = safeNote
            .replace(/^Budget Sync:\s*/i, '')
            .replace(/^Manual Deposit:\s*/i, '')
            .replace(/^Direct Deposit:\s*/i, '')
            .split(' — ')[0]
            .trim();
          const canonicalNote = resolveCanonicalSinkingFundName(
            cleanNote,
            undefined,
            knownCanonicalPool,
            !budget?.isPersonalizedTemplate
          );
          if (cleanNote && fundMap.has(canonicalNote.toLowerCase())) {
            fundName = canonicalNote;
          } else {
            return;
          }
        } else {
          const cleanNote = (tx.note || '')
            .replace(/^Budget Sync:\s*/i, '')
            .replace(/^Manual Deposit:\s*/i, '')
            .replace(/^Direct Deposit:\s*/i, '')
            .split(' — ')[0]
            .trim();
          const rawCatTrim = (tx.category || '').trim();
          if (rawCatTrim.toLowerCase() === 'general reserves / starting capital') {
            return;
          }
          const legacySyncFundFromNote =
            tx.source === 'budget_sync' && cleanNote
              ? findClosestSinkingFundMatch(cleanNote, knownCanonicalPool)
              : null;
          fundName = rawCatTrim
            ? resolveCanonicalSinkingFundName(
                rawCatTrim,
                legacySyncFundFromNote || rawCatTrim,
                knownCanonicalPool,
                !budget?.isPersonalizedTemplate
              )
            : resolveCanonicalSinkingFundName(
                cleanNote,
                tx.category,
                knownCanonicalPool,
                !budget?.isPersonalizedTemplate
              );
          if (fundName.trim().toLowerCase() === 'general reserves / starting capital') {
            return;
          }
        }
      }

      const fund = getOrCreateFund(fundName, category);
      fund.txCount += 1;
      if (!fund.latestDate || new Date(tx.date) > new Date(fund.latestDate)) {
        fund.latestDate = tx.date;
      }

      if (tx.source === 'withdrawal') {
        fund.outflow = roundCurrency(fund.outflow + amt);
        const deductedSlices = applyFundSliceOutflow(fund.accounts, tx.accountId, accName, amt);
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
        fund.inflow = roundCurrency(fund.inflow + amt);
        const currentAcc = fund.accounts.get(tx.accountId) || {
          accountId: tx.accountId,
          accountName: accName,
          amount: 0,
        };
        currentAcc.amount = roundCurrency(currentAcc.amount + amt);
        fund.accounts.set(tx.accountId, currentAcc);
        if (Array.from(fund.accounts.values()).some((s) => s.amount < 0)) {
          normalizeFundAccountSlices(
            fund.accounts,
            Math.max(0, roundCurrency(fund.inflow - fund.outflow)),
            fund.explicitTargetAccountIds
          );
        }
      }
    });

    // 4. Reconcile fund net balances and per-account slices so zeroed funds or transferred accounts never leave ghost earmarked slices
    const { reconciledFunds: result, categorizedNetSum } = reconcileFundAndAccountSlices(
      Array.from(fundMap.values()),
      ledger.accounts,
      totalCapital,
      transferTxs,
      spilloverTxs
    );

    // Unallocated remainder (opening balances or unassigned capital)
    const rawUnallocatedRemainder = Math.max(0, Math.round((totalCapital - categorizedNetSum) * 100) / 100);
    const unallocatedAccounts: {
      accountId: string;
      accountName: string;
      accountType?: string;
      accountColor?: string;
      amount: number;
      percentage: number;
    }[] = [];

    let sumUnallocatedInAccounts = 0;
    ledger.accounts.forEach((acc) => {
      let usedInFunds = 0;
      result.forEach((rf) => {
        const match = rf.accounts.find((a) => a.accountId === acc.id);
        if (match) usedInFunds += match.amount;
      });
      const unallocatedInAcc = Math.max(0, Math.round((acc.balance - usedInFunds) * 100) / 100);
      if (unallocatedInAcc > 0.005) {
        sumUnallocatedInAccounts = Math.round((sumUnallocatedInAccounts + unallocatedInAcc) * 100) / 100;
        unallocatedAccounts.push({
          accountId: acc.id,
          accountName: acc.name,
          accountType: acc.type,
          accountColor: acc.color || '#64748b',
          amount: unallocatedInAcc,
          percentage: 0,
        });
      }
    });

    const unallocatedRemainder = Math.max(rawUnallocatedRemainder, sumUnallocatedInAccounts);
    unallocatedAccounts.forEach((ua) => {
      ua.percentage = unallocatedRemainder > 0 ? (ua.amount / unallocatedRemainder) * 100 : 0;
    });

    const unallocatedTxs = ledger.transactions.filter((tx) => {
      const cat = (tx.category || '').trim().toLowerCase();
      const toCat = (tx.toCategory || '').trim().toLowerCase();
      return (
        cat === 'general reserves / starting capital' ||
        toCat === 'general reserves / starting capital' ||
        ((tx.source === 'manual_deposit' || tx.source === 'transfer') && !cat)
      );
    });
    const unallocatedLatestDate = unallocatedTxs.reduce<string | undefined>(
      (latest, tx) => (!latest || new Date(tx.date) > new Date(latest) ? tx.date : latest),
      undefined
    );

    result.push({
      id: 'fund-general-unallocated',
      name: 'General Reserves / Starting Capital',
      category: 'Unallocated Capital',
      color: '#64748b',
      totalInflow: unallocatedRemainder,
      totalOutflow: 0,
      currentBalance: unallocatedRemainder,
      percentageOfTotal: totalCapital > 0 ? (unallocatedRemainder / totalCapital) * 100 : 0,
      accounts: unallocatedAccounts,
      transactionCount: unallocatedTxs.length,
      latestDate: unallocatedLatestDate,
    });

    return result.sort((a, b) => {
      if (a.id === 'fund-general-unallocated' && a.currentBalance === 0 && b.currentBalance > 0) return 1;
      if (b.id === 'fund-general-unallocated' && b.currentBalance === 0 && a.currentBalance > 0) return -1;
      return b.currentBalance - a.currentBalance;
    });
  }, [ledger.transactions, ledger.accounts, budget, totalCapital]);

  const unallocatedFund = useMemo(
    () => categoryFunds.find((f) => f.id === 'fund-general-unallocated'),
    [categoryFunds]
  );
  const earmarkedTotal = Math.max(0, totalCapital - (unallocatedFund?.currentBalance || 0));

  const allKnownGoalFundNames = useMemo(() => {
    const names = new Map<string, string>();
    const addFundName = (raw?: string) => {
      const trimmed = (raw || '').trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      if (
        lower === 'general reserves / starting capital' ||
        lower === 'unallocated cash pool' ||
        SAVING_CATEGORIES.some((sc) => sc.toLowerCase() === lower) ||
        (budget?.customCategories?.saving || []).some((sc) => sc.trim().toLowerCase() === lower)
      ) {
        return;
      }
      if (!names.has(lower)) {
        names.set(lower, trimmed);
      }
    };

    categoryFunds
      .filter((f) => f.id !== 'fund-general-unallocated')
      .forEach((f) => addFundName(f.name));
    collectActiveSinkingFundNames(budget, ledger).forEach((f) => addFundName(f));

    return Array.from(names.values());
  }, [categoryFunds, budget, ledger]);

  // Filtered transactions for Ledger History tab
  const filteredTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      if (selectedSourceFilter !== 'all') {
        if (selectedSourceFilter === 'inflow' && tx.source !== 'budget_sync' && tx.source !== 'manual_deposit' && tx.source !== 'interest_yield') {
          return false;
        }
        if (selectedSourceFilter === 'withdrawal' && tx.source !== 'withdrawal') {
          return false;
        }
        if (selectedSourceFilter === 'transfer' && tx.source !== 'transfer' && tx.source !== 'reallocation') {
          return false;
        }
      }
      if (selectedAccountFilter !== 'all' && tx.accountId !== selectedAccountFilter && tx.toAccountId !== selectedAccountFilter) {
        return false;
      }
      if (selectedFundFilter !== 'all') {
        const cleanNote = (tx.note || '').replace(/^(Budget Sync|Withdrawal|Manual Deposit):\s*/i, '').trim().toLowerCase();
        const categoryMatch = (tx.category || '').trim().toLowerCase();
        const toCategoryMatch = (tx.toCategory || '').trim().toLowerCase();
        const filterKey = selectedFundFilter.toLowerCase();
        const isUnallocatedDeposit =
          filterKey === 'general reserves / starting capital' &&
          (tx.source === 'manual_deposit' || tx.source === 'transfer') &&
          !categoryMatch;
        if (
          !isUnallocatedDeposit &&
          cleanNote !== filterKey &&
          categoryMatch !== filterKey &&
          toCategoryMatch !== filterKey &&
          !cleanNote.includes(filterKey)
        ) {
          return false;
        }
      }
      if (txSearchQuery.trim()) {
        const query = txSearchQuery.trim().toLowerCase();
        const matchNote = (tx.note || '').toLowerCase().includes(query);
        const matchAcc = (tx.accountName || '').toLowerCase().includes(query);
        const matchCategory = (tx.category || '').toLowerCase().includes(query);
        const matchToCategory = (tx.toCategory || '').toLowerCase().includes(query);
        const matchPeriod = (tx.period || '').toLowerCase().includes(query);
        if (!matchNote && !matchAcc && !matchCategory && !matchToCategory && !matchPeriod) {
          return false;
        }
      }
      return true;
    });
  }, [transactions, selectedSourceFilter, selectedAccountFilter, selectedFundFilter, txSearchQuery]);

  const accountTransactionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    ledger.transactions.forEach((tx) => {
      if (tx.accountId) {
        counts.set(tx.accountId, (counts.get(tx.accountId) || 0) + 1);
      }
      if (tx.toAccountId && tx.toAccountId !== tx.accountId) {
        counts.set(tx.toAccountId, (counts.get(tx.toAccountId) || 0) + 1);
      }
    });
    return counts;
  }, [ledger.transactions]);

  const getAccountTransactionCount = (accountId: string) =>
    accountTransactionCounts.get(accountId) || 0;

  const getDefaultFundForAccount = (accountId: string, preferredFund?: string): string =>
    resolveDefaultWithdrawFundForAccount(
      accountId,
      categoryFunds,
      unallocatedFund,
      withdrawCategory,
      preferredFund
    );

  const handleOpenTransactionModal = (
    mode: 'deposit' | 'withdraw' | 'transfer',
    accountId?: string,
    fundName?: string,
    amount?: number
  ) => {
    setTransactionMode(mode);
    if (mode === 'withdraw') {
      let targetAccId = accountId || withdrawAccountId || ledger.accounts[0]?.id || '';
      if (fundName && !accountId) {
        const targetFundObj = categoryFunds.find((f) => f.name === fundName);
        if (targetFundObj && targetFundObj.accounts.length > 0) {
          targetAccId = targetFundObj.accounts[0].accountId;
        }
      } else if (!accountId && !fundName) {
        const currAcc = ledger.accounts.find((a) => a.id === targetAccId);
        if (!currAcc || currAcc.balance <= 0) {
          const fundedAcc = ledger.accounts.find((a) => a.balance > 0);
          if (fundedAcc) targetAccId = fundedAcc.id;
        }
      }
      if (targetAccId) {
        setWithdrawAccountId(targetAccId);
      }
      setWithdrawCategory(getDefaultFundForAccount(targetAccId, fundName));
      if (amount !== undefined && amount > 0) {
        setWithdrawAmount(String(roundCurrency(amount)));
      } else {
        setWithdrawAmount('');
      }
    } else if (mode === 'transfer') {
      let targetFromAccId = accountId || transferFromAccountId || ledger.accounts[0]?.id || '';
      if (fundName && !accountId) {
        const targetFundObj = categoryFunds.find((f) => f.name === fundName);
        if (targetFundObj && targetFundObj.accounts.length > 0) {
          targetFromAccId = targetFundObj.accounts[0].accountId;
        }
      }
      if (targetFromAccId) {
        setTransferFromAccountId(targetFromAccId);
        if (!transferToAccountId || transferToAccountId === targetFromAccId) {
          const other = ledger.accounts.find((a) => a.id !== targetFromAccId);
          if (other) setTransferToAccountId(other.id);
        }
      }
      setTransferCategory(
        resolveDefaultTransferFundForAccount(
          targetFromAccId,
          categoryFunds,
          unallocatedFund,
          fundName ? transferCategory : 'General Reserves / Starting Capital',
          fundName
        )
      );
      setSwapWithTargetUnallocated(false);
      if (amount !== undefined && amount > 0) {
        setTransferAmount(String(roundCurrency(amount)));
      } else {
        setTransferAmount('');
      }
    } else if (accountId) {
      if (mode === 'deposit') {
        setDepositAccountId(accountId);
      }
    }
    setIsTransactionModalOpen(true);
  };

  const resolveSourceFundAccountAndAmount = (
    fundName: string,
    preferredAccountId?: string,
    explicitAmount?: number
  ): { accountId: string; amountStr: string } =>
    resolveReallocateFundAccountAndAmount(
      fundName,
      categoryFunds,
      unallocatedFund,
      preferredAccountId,
      explicitAmount
    );

  const handleOpenReallocateModal = (
    fromFund?: string,
    toFund?: string,
    accountId?: string,
    amount?: number
  ) => {
    const source = resolveDefaultReallocateSourceFund(
      categoryFunds,
      unallocatedFund,
      fromFund
    );
    setReallocateFromCategory(source);
    const otherNamedFund = categoryFunds.find(
      (f) => f.id !== 'fund-general-unallocated' && f.name !== source
    );
    if (toFund && toFund !== source) {
      setReallocateToCategory(toFund);
    } else if (otherNamedFund) {
      setReallocateToCategory(otherNamedFund.name);
    } else if (source !== 'General Reserves / Starting Capital') {
      setReallocateToCategory('General Reserves / Starting Capital');
    } else {
      setReallocateToCategory('__custom__');
    }

    const { accountId: nextAccId, amountStr: nextAmtStr } = resolveSourceFundAccountAndAmount(
      source,
      accountId,
      amount
    );
    setReallocateAccountId(nextAccId);
    setReallocateAmount(nextAmtStr);
    setIsReallocateModalOpen(true);
  };

  const handleSwapReallocateFunds = () => {
    if (!reallocateToCategory || reallocateToCategory === '__custom__') return;
    const prevFrom = reallocateFromCategory;
    const nextFrom = reallocateToCategory;
    setReallocateFromCategory(nextFrom);
    setReallocateToCategory(prevFrom);

    const { accountId: nextAccId, amountStr: nextAmtStr } = resolveSourceFundAccountAndAmount(
      nextFrom
    );
    setReallocateAccountId(nextAccId);
    setReallocateAmount(nextAmtStr);
  };

  const handleRecordDeposit = (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = parseFloat(depositAmount);
    if (isNaN(amountNum) || amountNum <= 0) return;

    const acc = ledger.accounts.find((a) => a.id === depositAccountId) || ledger.accounts[0];
    if (!acc) return;
    const { year, period } = parseDateYearAndPeriod(depositDate);
    const chosenCategory =
      depositCategory === '__custom__' ? depositCustomCategory.trim() : depositCategory.trim();

    onAddTransaction({
      date: depositDate,
      year,
      period,
      amount: amountNum,
      accountId: acc.id,
      accountName: acc.name,
      source: depositType,
      category:
        chosenCategory ||
        (depositType === 'manual_deposit' ? 'General Reserves / Starting Capital' : undefined),
      note:
        depositNote.trim() ||
        (chosenCategory && chosenCategory !== 'General Reserves / Starting Capital'
          ? `${depositType === 'interest_yield' ? 'Yield' : 'Direct Deposit'}: ${chosenCategory}`
          : depositType === 'interest_yield'
            ? 'Compound yield payout'
            : 'Direct capital injection'),
    });

    setDepositAmount('');
    setDepositCategory('');
    setDepositCustomCategory('');
    setDepositNote('');
    setIsTransactionModalOpen(false);
  };

  const handleRecordWithdrawal = (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = parseFloat(withdrawAmount);
    if (isNaN(amountNum) || amountNum <= 0) return;

    const acc = ledger.accounts.find((a) => a.id === withdrawAccountId) || ledger.accounts[0];
    if (!acc) return;
    const effectiveCategory = resolveDefaultWithdrawFundForAccount(
      acc.id,
      categoryFunds,
      unallocatedFund,
      withdrawCategory
    );
    const fromValidation = validateSourceFromBalance(
      amountNum,
      acc,
      effectiveCategory,
      categoryFunds,
      unallocatedFund
    );
    if (!fromValidation.isValidAmount) {
      return;
    }
    const { year, period } = parseDateYearAndPeriod(withdrawDate);

    onAddTransaction({
      date: withdrawDate,
      year,
      period,
      amount: amountNum,
      accountId: acc.id,
      accountName: acc.name,
      source: 'withdrawal',
      category: effectiveCategory,
      note: withdrawNote.trim() || `Withdrawal: ${effectiveCategory}`,
    });

    setWithdrawAmount('');
    setWithdrawNote('');
    setIsTransactionModalOpen(false);
  };

  const handleRecordTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = parseFloat(transferAmount);
    if (isNaN(amountNum) || amountNum <= 0) return;
    if (transferFromAccountId === transferToAccountId) return;

    const fromAcc = ledger.accounts.find((a) => a.id === transferFromAccountId) || ledger.accounts[0];
    if (!fromAcc) return;
    const toAcc =
      ledger.accounts.find((a) => a.id === transferToAccountId) ||
      ledger.accounts.find((a) => a.id !== fromAcc.id);
    if (!toAcc || fromAcc.id === toAcc.id) return;
    const effectiveCategory = resolveDefaultTransferFundForAccount(
      fromAcc.id,
      categoryFunds,
      unallocatedFund,
      transferCategory
    );
    const fromValidation = validateSourceFromBalance(
      amountNum,
      fromAcc,
      effectiveCategory,
      categoryFunds,
      unallocatedFund
    );
    if (!fromValidation.isValidAmount) return;

    const isGeneral =
      effectiveCategory.trim().toLowerCase() === 'general reserves / starting capital';
    const unallocInToBank =
      unallocatedFund?.accounts.find((a) => a.accountId === toAcc.id)?.amount || 0;
    const shouldSwapUnallocated =
      !isGeneral && swapWithTargetUnallocated && unallocInToBank > 0.005;
    if (shouldSwapUnallocated && amountNum > unallocInToBank + 0.005) {
      return;
    }

    const { year, period } = parseDateYearAndPeriod(transferDate);

    onAddTransaction({
      date: transferDate,
      year,
      period,
      amount: amountNum,
      accountId: fromAcc.id,
      accountName: fromAcc.name,
      toAccountId: toAcc.id,
      toAccountName: toAcc.name,
      source: 'transfer',
      category: effectiveCategory,
      note:
        transferNote.trim() ||
        (isGeneral
          ? `Transfer from ${fromAcc.name} to ${toAcc.name}`
          : `Transfer ${effectiveCategory} from ${fromAcc.name} to ${toAcc.name}`),
    });

    if (shouldSwapUnallocated) {
      onAddTransaction({
        date: transferDate,
        year,
        period,
        amount: amountNum,
        accountId: toAcc.id,
        accountName: toAcc.name,
        toAccountId: fromAcc.id,
        toAccountName: fromAcc.name,
        source: 'transfer',
        category: 'General Reserves / Starting Capital',
        note: `Exchange Unallocated with ${effectiveCategory} from ${toAcc.name} to ${fromAcc.name}`,
      });
    }

    setTransferAmount('');
    setTransferNote('');
    setTransferCategory('General Reserves / Starting Capital');
    setSwapWithTargetUnallocated(false);
    setIsTransactionModalOpen(false);
  };

  const handleRecordReallocation = (e: React.FormEvent) => {
    e.preventDefault();
    const amountNum = parseFloat(reallocateAmount);
    if (isNaN(amountNum) || amountNum <= 0) return;
    const targetCat =
      reallocateToCategory === '__custom__'
        ? reallocateCustomCategory.trim()
        : reallocateToCategory.trim();
    if (!targetCat || reallocateFromCategory === targetCat) return;

    const resolvedSource = resolveSourceFundAccountAndAmount(
      reallocateFromCategory,
      reallocateAccountId
    );
    const effectiveAccountId = resolvedSource.accountId || reallocateAccountId;
    const acc =
      ledger.accounts.find((a) => a.id === effectiveAccountId) || ledger.accounts[0];
    if (!acc) return;

    const fromValidation = validateSourceFromBalance(
      amountNum,
      acc,
      reallocateFromCategory,
      categoryFunds,
      unallocatedFund
    );
    if (!fromValidation.isValidAmount) return;

    const { year, period } = parseDateYearAndPeriod(reallocateDate);

    onAddTransaction({
      date: reallocateDate,
      year,
      period,
      amount: amountNum,
      accountId: acc.id,
      accountName: acc.name,
      source: 'reallocation',
      category: reallocateFromCategory,
      toCategory: targetCat,
      note: reallocateNote.trim() || `Reallocated from ${reallocateFromCategory} to ${targetCat}`,
    });

    setReallocateAmount('');
    setReallocateCustomCategory('');
    setReallocateNote('');
    setIsReallocateModalOpen(false);
  };

  const handleOpenAddAccount = () => {
    setAccName('');
    setAccType('Digital Bank (High-Yield)');
    setAccInstitution('');
    setAccBalance('');
    setAccApy('4.5');
    setAccColor(ACCOUNT_COLORS[ledger.accounts.length % ACCOUNT_COLORS.length]);
    setIsAccountModalOpen(true);
  };

  const handleCreateAccount = (e: React.FormEvent) => {
    e.preventDefault();
    if (!accName.trim()) return;
    const balanceNum = parseFloat(accBalance) || 0;
    const apyNum = parseFloat(accApy) || 0;

    onAddAccount({
      name: accName.trim(),
      type: accType,
      institution: accInstitution.trim() || undefined,
      balance: balanceNum,
      color: accColor || ACCOUNT_COLORS[ledger.accounts.length % ACCOUNT_COLORS.length],
      apy: apyNum,
    });

    setAccName('');
    setAccInstitution('');
    setAccBalance('');
    setIsAccountModalOpen(false);
  };

  const handleOpenEditAccount = (acc: SavingsAccount) => {
    setEditingAccount(acc);
    setEditName(acc.name);
    setEditType(acc.type || 'Digital Bank (High-Yield)');
    setEditInstitution(acc.institution || '');
    setEditBalance(String(acc.balance));
    setEditApy(acc.apy !== undefined ? String(acc.apy) : '');
    setEditColor(acc.color || ACCOUNT_COLORS[0]);
    setIsEditAccountModalOpen(true);
  };

  const handleSaveEditAccount = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount || !editName.trim()) return;

    const balNum = parseFloat(editBalance);
    const apyNum = parseFloat(editApy);

    if (onUpdateAccount) {
      onUpdateAccount(editingAccount.id, {
        name: editName.trim(),
        type: editType,
        institution: editInstitution.trim() || undefined,
        balance: !isNaN(balNum) ? balNum : editingAccount.balance,
        apy: !isNaN(apyNum) ? apyNum : undefined,
        color: editColor,
      });
    }

    setIsEditAccountModalOpen(false);
    setEditingAccount(null);
  };

  const handleOpenDeleteAccount = (acc: SavingsAccount) => {
    if (ledger.accounts.length <= 1) return;
    setDeletingAccount(acc);
    const otherAcc = ledger.accounts.find((a) => a.id !== acc.id);
    setReassignAccountId(otherAcc ? otherAcc.id : '');
    setIsDeleteAccountModalOpen(true);
  };

  const handleConfirmDeleteAccount = () => {
    if (!deletingAccount || !onDeleteAccount) return;
    onDeleteAccount(deletingAccount.id, reassignAccountId);
    setIsDeleteAccountModalOpen(false);
    setDeletingAccount(null);
  };

  const formatNumber = (num: number) => formatCurrency(num);

  // Compound projector calculation
  const compoundResult = useMemo(() => {
    let current = totalCapital;
    let totalContributed = totalCapital;
    const monthlyRate = simRate / 100 / 12;
    const months = simYears * 12;

    for (let m = 0; m < months; m++) {
      current = (current + simMonthly) * (1 + monthlyRate);
      totalContributed += simMonthly;
    }

    return {
      futureVal: current,
      contributed: totalContributed,
      interestEarned: current - totalContributed,
    };
  }, [totalCapital, simRate, simYears, simMonthly]);

  return (
    <div className="space-y-3.5 sm:space-y-4">
      {/* PRIMARY TOP-LEVEL VIEW SWITCHER: GOAL FUNDS vs BANK ACCOUNTS (Sticky while scrolling) */}
      <div className="sticky top-14 sm:top-16 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-1.5 rounded-2xl border border-slate-200/90 dark:border-slate-800/90 shadow-sm transition-all">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('sinking_funds')}
            className={`min-h-[44px] sm:min-h-[48px] px-3 py-1.5 sm:py-2 rounded-xl text-left transition-all flex items-center justify-between gap-2 cursor-pointer ${
              activeTab === 'sinking_funds'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Target
                className={`w-4 h-4 shrink-0 ${
                  activeTab === 'sinking_funds' ? 'text-white' : 'text-emerald-600 dark:text-emerald-400'
                }`}
              />
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold leading-tight truncate">
                  Goal Funds
                </div>
                <div
                  className={`text-[10px] leading-tight truncate mt-0.5 ${
                    activeTab === 'sinking_funds'
                      ? 'text-emerald-100'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  What it&apos;s for
                </div>
              </div>
            </div>
            <span
              className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full shrink-0 ${
                activeTab === 'sinking_funds'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              {categoryFunds.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('accounts')}
            className={`min-h-[44px] sm:min-h-[48px] px-3 py-1.5 sm:py-2 rounded-xl text-left transition-all flex items-center justify-between gap-2 cursor-pointer ${
              activeTab === 'accounts'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Landmark
                className={`w-4 h-4 shrink-0 ${
                  activeTab === 'accounts' ? 'text-white' : 'text-indigo-600 dark:text-indigo-400'
                }`}
              />
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold leading-tight truncate">
                  Bank Accounts
                </div>
                <div
                  className={`text-[10px] leading-tight truncate mt-0.5 ${
                    activeTab === 'accounts'
                      ? 'text-indigo-100'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Where it&apos;s stored
                </div>
              </div>
            </div>
            <span
              className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full shrink-0 ${
                activeTab === 'accounts'
                  ? 'bg-white/20 text-white'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              {ledger.accounts.length}
            </span>
          </button>
        </div>
      </div>

      {/* Compact Unified Capital & Action Header */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          {/* Left: Total Capital + Secondary Tool Pills (History & Projector) */}
          <div className="space-y-2 min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 font-medium">
                <PiggyBank className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Total Capital Across Bank Accounts</span>
              </div>

              {/* Compact Secondary Tools: History & Growth Projector */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveTab(activeTab === 'transactions' ? 'sinking_funds' : 'transactions')}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                    activeTab === 'transactions'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <History className="w-3 h-3 shrink-0" />
                  <span>History ({transactions.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab(activeTab === 'calculator' ? 'sinking_funds' : 'calculator')}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                    activeTab === 'calculator'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <Calculator className="w-3 h-3 shrink-0" />
                  <span>Projector</span>
                </button>
              </div>
            </div>

            <div className="flex items-baseline gap-3 flex-wrap">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-mono tabular-nums text-slate-900 dark:text-white">
                {currencySymbol}{formatNumber(totalCapital)}
              </h1>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Milestone: {currencySymbol}{nextMilestone / 1000}k ({milestoneProgress.toFixed(0)}%)
              </span>
            </div>

            <div className="w-full max-w-md h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                style={{ width: `${milestoneProgress}%` }}
              />
            </div>
          </div>

          {/* Right: Primary Quick Actions (4-button thumb-friendly grid on mobile) */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleOpenTransactionModal('deposit')}
              className="min-h-[40px] px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
            >
              <Coins className="w-3.5 h-3.5 shrink-0" />
              <span>Deposit</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenTransactionModal('withdraw')}
              className="min-h-[40px] px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs rounded-xl transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
            >
              <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
              <span>Withdraw</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenTransactionModal('transfer')}
              className="min-h-[40px] px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-xs rounded-xl border border-slate-200 dark:border-slate-700 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <span>Transfer</span>
            </button>
            <button
              type="button"
              onClick={() => handleOpenReallocateModal()}
              className="min-h-[40px] px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-xs rounded-xl border border-slate-200 dark:border-slate-700 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Target className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>Reallocate</span>
            </button>
          </div>
        </div>

        {/* Compact 4-Metric Strip */}
        <div className="mt-3.5 pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Assigned to Goal Funds</span>
            <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {currencySymbol}{formatNumber(earmarkedTotal)}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Added from Budget</span>
            <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              +{currencySymbol}{formatNumber(budgetSyncAdditions)}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Interest Earned</span>
            <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
              +{currencySymbol}{formatNumber(yieldAdditions)}
            </span>
          </div>
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Total Withdrawn</span>
            <span className="text-sm sm:text-base font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
              -{currencySymbol}{formatNumber(totalWithdrawn)}
            </span>
          </div>
        </div>
      </div>

      {/* TAB 1: SINKING FUNDS & ENVELOPES */}
      {activeTab === 'sinking_funds' && (() => {
        const zeroBalanceFundCount = categoryFunds.filter((f) => f.currentBalance <= 0.005).length;
        const baseFunds =
          hideZeroBalanceFunds && zeroBalanceFundCount < categoryFunds.length
            ? categoryFunds.filter((f) => f.currentBalance > 0.005)
            : categoryFunds;

        const categoryGroups = Array.from(
          new Set(baseFunds.map((f) => f.category || 'Short-Term & General Savings'))
        );

        const effectiveFundCategoryGroup =
          selectedFundCategoryGroup !== 'all' && !categoryGroups.includes(selectedFundCategoryGroup)
            ? 'all'
            : selectedFundCategoryGroup;

        const formatGroupChipLabel = (group: string) => {
          const lower = group.toLowerCase();
          if (lower.includes('emergency')) return 'Emergency';
          if (lower.includes('checking') || lower.includes('pdc')) return 'Checking & PDC';
          if (lower.includes('short-term') || lower.includes('general')) return 'Short-Term';
          if (lower.includes('investment') || lower.includes('wealth')) return 'Investments';
          if (lower.includes('unallocated')) return 'Unallocated';
          return group;
        };

        const searchTrimmed = fundSearchQuery.trim().toLowerCase();
        const displayedCategoryFunds = baseFunds.filter((fund) => {
          if (
            effectiveFundCategoryGroup !== 'all' &&
            (fund.category || 'Short-Term & General Savings') !== effectiveFundCategoryGroup
          ) {
            return false;
          }
          if (searchTrimmed) {
            const matchName = fund.name.toLowerCase().includes(searchTrimmed);
            const matchCat = (fund.category || '').toLowerCase().includes(searchTrimmed);
            const matchBank = fund.accounts.some((a) =>
              a.accountName.toLowerCase().includes(searchTrimmed)
            );
            if (!matchName && !matchCat && !matchBank) return false;
          }
          return true;
        });

        const sortedCategoryFunds = [...displayedCategoryFunds].sort((a, b) => {
          const mul = fundSort.dir === 'asc' ? 1 : -1;
          switch (fundSort.key) {
            case 'name':
              return mul * a.name.localeCompare(b.name);
            case 'banks':
              return mul * (a.accounts.length - b.accounts.length) || b.currentBalance - a.currentBalance;
            case 'share':
              return mul * (a.percentageOfTotal - b.percentageOfTotal);
            case 'balance':
            default:
              return mul * (a.currentBalance - b.currentBalance);
          }
        });

        const toggleFundSort = (key: 'name' | 'balance' | 'share' | 'banks') => {
          setFundSort((prev) =>
            prev.key === key
              ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
              : { key, dir: key === 'name' ? 'asc' : 'desc' }
          );
        };

        const renderFundSortIcon = (key: 'name' | 'balance' | 'share' | 'banks') => {
          if (fundSort.key !== key) return <ArrowUpDown className="w-3 h-3 opacity-50" />;
          return fundSort.dir === 'asc' ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-900 dark:text-white" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-900 dark:text-white" />
          );
        };

        const getFundAriaSort = (
          key: 'name' | 'balance' | 'share' | 'banks'
        ): 'ascending' | 'descending' | 'none' =>
          fundSort.key === key ? (fundSort.dir === 'asc' ? 'ascending' : 'descending') : 'none';

        const toggleFundRow = (fundId: string) => {
          setExpandedFundSliceCards((prev) => ({
            ...prev,
            [fundId]: !prev[fundId],
          }));
        };

        const jumpToBankAccount = (accountId: string) => {
          setAccountSearchQuery('');
          setSelectedAccountTypeFilter('all');
          setActiveTab('accounts');
          setExpandedAccountSliceCards((prev) => ({
            ...prev,
            [accountId]: true,
          }));
        };

        const allFundsExpanded =
          sortedCategoryFunds.length > 0 &&
          sortedCategoryFunds.every((f) => !!expandedFundSliceCards[f.id]);

        const handleToggleExpandAllFunds = () => {
          if (allFundsExpanded) {
            setExpandedFundSliceCards({});
          } else {
            const next: Record<string, boolean> = {};
            sortedCategoryFunds.forEach((f) => {
              next[f.id] = true;
            });
            setExpandedFundSliceCards(next);
          }
        };

        const filteredFundsTotalBalance = roundCurrency(
          sortedCategoryFunds.reduce((s, f) => s + f.currentBalance, 0)
        );
        const filteredFundsTotalShare = roundCurrency(
          sortedCategoryFunds.reduce((s, f) => s + f.percentageOfTotal, 0)
        );

        const renderFundExpandedDetails = (
          fund: CategoryFundSummary,
          isUnallocated: boolean,
          isCompact: boolean
        ) => (
          <div className="space-y-3">
            {/* Stored in Bank Accounts Breakdown */}
            <div>
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                Stored in Bank Accounts ({fund.accounts.length})
              </div>
              {fund.accounts.length > 0 ? (
                <div
                  className={`divide-y divide-slate-200/70 dark:divide-slate-700/60 ${
                    isCompact ? '' : 'border-t border-b border-slate-200/70 dark:border-slate-700/60'
                  }`}
                >
                  {fund.accounts.map((acc) => {
                    const slicePct =
                      fund.currentBalance > 0
                        ? (acc.amount / fund.currentBalance) * 100
                        : 0;
                    const safeAccColor = sanitizeHexColor(acc.accountColor, '#10b981');
                    return (
                      <div
                        key={acc.accountId}
                        className={`py-2 flex items-center justify-between ${isCompact ? 'gap-2' : 'gap-3'} text-xs`}
                      >
                        <button
                          type="button"
                          onClick={() => jumpToBankAccount(acc.accountId)}
                          title="Open this Bank Account row"
                          className="flex items-center gap-2 min-w-0 hover:underline text-left cursor-pointer"
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: safeAccColor }}
                          />
                          <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                            {acc.accountName}
                          </span>
                          {!isCompact && (
                            <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                              {slicePct.toFixed(0)}%
                            </span>
                          )}
                        </button>

                        <div className={`flex items-center ${isCompact ? 'gap-2' : 'gap-3'} shrink-0`}>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                            {currencySymbol}{formatNumber(acc.amount)}
                          </span>
                          {ledger.accounts.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenTransactionModal(
                                  'transfer',
                                  acc.accountId,
                                  isUnallocated
                                    ? 'General Reserves / Starting Capital'
                                    : fund.name,
                                  acc.amount
                                )
                              }
                              className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap cursor-pointer"
                            >
                              {isCompact ? 'Move' : 'Move Bank'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenReallocateModal(
                                isUnallocated
                                  ? 'General Reserves / Starting Capital'
                                  : fund.name,
                                undefined,
                                acc.accountId,
                                acc.amount
                              )
                            }
                            className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap cursor-pointer"
                          >
                            {isUnallocated ? 'Allocate' : isCompact ? 'Realloc' : 'Reallocate'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-400 italic">
                  No bank account balance assigned yet.
                </p>
              )}
            </div>

            {/* Row Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDepositType('manual_deposit');
                    setDepositCategory(isUnallocated ? '' : fund.name);
                    setDepositNote('');
                    const firstAcc = fund.accounts[0];
                    handleOpenTransactionModal(
                      'deposit',
                      firstAcc ? firstAcc.accountId : undefined
                    );
                  }}
                  className="min-h-[34px] px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  + Deposit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const firstAcc = fund.accounts[0];
                    handleOpenTransactionModal(
                      'withdraw',
                      firstAcc ? firstAcc.accountId : undefined,
                      isUnallocated ? 'General Reserves / Starting Capital' : fund.name
                    );
                  }}
                  className="min-h-[34px] px-3 py-1 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  - Withdraw
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFundFilter(fund.name);
                    setSelectedAccountFilter('all');
                    setActiveTab('transactions');
                  }}
                  className={`min-h-[34px] px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    isCompact ? 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700' : ''
                  }`}
                >
                  {isCompact ? 'History' : 'View History'}
                </button>
              </div>

              {!isUnallocated && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFund(fund);
                      setEditFundName(fund.name);
                      setEditFundCategory(fund.category || 'Short-Term & General Savings');
                      setEditFundMergeTarget('');
                      setEditFundMonthlyTarget(
                        fund.plannedAnnualTarget
                          ? String(Math.round(fund.plannedAnnualTarget / 12))
                          : '0'
                      );
                    }}
                    className="min-h-[34px] px-2.5 py-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>{isCompact ? 'Edit' : 'Edit / Merge'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeletingFund(fund);
                      setDeleteFundReassignTo('General Reserves / Starting Capital');
                    }}
                    className="min-h-[34px] px-2.5 py-1 inline-flex items-center gap-1 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        );

        return (
        <div className="space-y-3">
          {/* Streamlined Single-Line Section Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
              <span className="font-bold text-slate-900 dark:text-white">
                Goal Funds ({sortedCategoryFunds.length}
                {sortedCategoryFunds.length !== categoryFunds.length ? ` of ${categoryFunds.length}` : ''})
              </span>
              <span className="hidden sm:inline text-slate-400">
                {' '}
                &middot; Click any row to view bank accounts &amp; actions
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {sortedCategoryFunds.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleExpandAllFunds}
                  className="h-8 px-2.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold text-xs rounded-xl border border-slate-200 dark:border-slate-800 transition-colors flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0 shadow-2xs"
                >
                  {allFundsExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                      <span>Collapse All</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      <span>Expand All</span>
                    </>
                  )}
                </button>
              )}
              {(zeroBalanceFundCount > 0 || hideZeroBalanceFunds) && (
                <button
                  type="button"
                  onClick={() => setHideZeroBalanceFunds((prev) => !prev)}
                  title={
                    hideZeroBalanceFunds
                      ? 'Show all Goal Funds including zero-balance funds'
                      : `Hide ${zeroBalanceFundCount} zero-balance Goal Fund(s)`
                  }
                  className={`h-8 px-2.5 font-semibold text-xs rounded-xl border transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 shadow-2xs ${
                    hideZeroBalanceFunds
                      ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                      : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <span>
                    {hideZeroBalanceFunds
                      ? `Show All (${categoryFunds.length})`
                      : `Hide ${currencySymbol}0 (${zeroBalanceFundCount})`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsManageFundsModalOpen(true)}
                className="h-8 px-3 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs rounded-xl border border-slate-200 dark:border-slate-800 transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 shadow-2xs"
              >
                <Sliders className="w-3.5 h-3.5 shrink-0" />
                <span>Manage Goal Funds</span>
              </button>
            </div>
          </div>

          {/* Quick Search + Category Filter Bar */}
          {(categoryFunds.length > 3 || fundSearchQuery.trim() || effectiveFundCategoryGroup !== 'all') && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
                <button
                  type="button"
                  onClick={() => setSelectedFundCategoryGroup('all')}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    effectiveFundCategoryGroup === 'all'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  All ({baseFunds.length})
                </button>
                {categoryGroups.map((group) => {
                  const count = baseFunds.filter(
                    (f) => (f.category || 'Short-Term & General Savings') === group
                  ).length;
                  const isSelected = effectiveFundCategoryGroup === group;
                  return (
                    <button
                      key={group}
                      type="button"
                      onClick={() =>
                        setSelectedFundCategoryGroup(isSelected ? 'all' : group)
                      }
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {formatGroupChipLabel(group)} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-56 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={fundSearchQuery}
                  onChange={(e) => setFundSearchQuery(e.target.value)}
                  placeholder="Search fund or bank..."
                  aria-label="Search goal funds or bank accounts"
                  className="w-full h-8 pl-8 pr-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-800 dark:text-slate-200 outline-none"
                />
                {fundSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setFundSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {sortedCategoryFunds.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                No Goal Funds match your current filter
              </p>
              <button
                type="button"
                onClick={() => {
                  setFundSearchQuery('');
                  setSelectedFundCategoryGroup('all');
                  setHideZeroBalanceFunds(false);
                }}
                className="h-7 px-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {/* Desktop Expandable Data Grid */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <th scope="col" aria-sort={getFundAriaSort('name')} className="py-2.5 pl-4 pr-3">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('name')}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            fundSort.key === 'name' ? 'text-slate-900 dark:text-white' : ''
                          }`}
                        >
                          <span>Goal Fund</span>
                          {renderFundSortIcon('name')}
                        </button>
                      </th>
                      <th scope="col" aria-sort={getFundAriaSort('banks')} className="py-2.5 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('banks')}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            fundSort.key === 'banks' ? 'text-slate-900 dark:text-white' : ''
                          }`}
                        >
                          <span>Held In</span>
                          {renderFundSortIcon('banks')}
                        </button>
                      </th>
                      <th scope="col" className="py-2.5 px-3 whitespace-nowrap">Target / Progress</th>
                      <th scope="col" aria-sort={getFundAriaSort('share')} className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('share')}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            fundSort.key === 'share' ? 'text-slate-900 dark:text-white' : ''
                          }`}
                        >
                          <span>Share</span>
                          {renderFundSortIcon('share')}
                        </button>
                      </th>
                      <th scope="col" aria-sort={getFundAriaSort('balance')} className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleFundSort('balance')}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            fundSort.key === 'balance' ? 'text-slate-900 dark:text-white' : ''
                          }`}
                        >
                          <span>Balance</span>
                          {renderFundSortIcon('balance')}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {sortedCategoryFunds.map((fund) => {
                      const isUnallocated = fund.id === 'fund-general-unallocated';
                      const isExpanded = !!expandedFundSliceCards[fund.id];
                      const safeFundColor = sanitizeHexColor(fund.color, '#10b981');
                      const targetPct =
                        fund.plannedAnnualTarget && fund.plannedAnnualTarget > 0
                          ? Math.min(100, (fund.currentBalance / fund.plannedAnnualTarget) * 100)
                          : fund.percentageOfTotal;
                      const heldInLabel =
                        fund.accounts.length === 0
                          ? 'Unassigned'
                          : fund.accounts.length === 1
                          ? fund.accounts[0].accountName
                          : `${fund.accounts.length} bank accounts`;

                      return (
                        <React.Fragment key={fund.id}>
                          <tr
                            onClick={() => toggleFundRow(fund.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggleFundRow(fund.id);
                              }
                            }}
                            tabIndex={0}
                            className={`transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-indigo-50/60 dark:focus-visible:bg-indigo-950/30 ${
                              isExpanded
                                ? 'bg-slate-50/90 dark:bg-slate-800/40'
                                : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                            }`}
                          >
                            <td className="py-3 pl-4 pr-3 max-w-[300px]">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${fund.name}`}
                                  tabIndex={-1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleFundRow(fund.id);
                                  }}
                                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 cursor-pointer"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-4 h-4" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4" />
                                  )}
                                </button>
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: safeFundColor }}
                                />
                                <div className="min-w-0">
                                  <div
                                    className="font-semibold text-slate-900 dark:text-white truncate"
                                    title={fund.name}
                                  >
                                    {fund.name}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                    {fund.category}
                                    <span aria-hidden="true"> &middot; </span>
                                    <span className="font-mono tabular-nums">
                                      {fund.transactionCount} {fund.transactionCount === 1 ? 'entry' : 'entries'}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-3 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {heldInLabel}
                            </td>

                            <td className="py-3 px-3 min-w-[180px]">
                              <div className="space-y-1">
                                <div className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                                  {fund.plannedAnnualTarget && fund.plannedAnnualTarget > 0 ? (
                                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                      {((fund.currentBalance / fund.plannedAnnualTarget) * 100).toFixed(0)}% of {currencySymbol}{formatNumber(fund.plannedAnnualTarget)}/yr
                                    </span>
                                  ) : (
                                    <span className="font-sans text-slate-400">
                                      {isUnallocated ? 'Unassigned pool' : 'Open reserve'}
                                    </span>
                                  )}
                                </div>
                                <div className="w-36 bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 overflow-hidden">
                                  <div
                                    className="h-full rounded-full"
                                    style={{
                                      width: `${Math.min(100, Math.max(fund.currentBalance > 0 ? 3 : 0, targetPct))}%`,
                                      backgroundColor: safeFundColor,
                                    }}
                                  />
                                </div>
                              </div>
                            </td>

                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {fund.percentageOfTotal.toFixed(1)}%
                            </td>

                            <td className="py-3 pl-3 pr-4 text-right font-mono tabular-nums font-bold text-sm text-slate-900 dark:text-white whitespace-nowrap">
                              {currencySymbol}{formatNumber(fund.currentBalance)}
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-50/70 dark:bg-slate-800/25">
                              <td colSpan={5} className="px-4 py-3.5 pl-12">
                                {renderFundExpandedDetails(fund, isUnallocated, false)}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 text-xs font-bold text-slate-900 dark:text-white">
                      <td className="py-2.5 pl-4 pr-3" colSpan={3}>
                        Total ({sortedCategoryFunds.length}{' '}
                        {sortedCategoryFunds.length === 1 ? 'fund' : 'funds'})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {filteredFundsTotalShare.toFixed(1)}%
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right font-mono tabular-nums text-sm whitespace-nowrap">
                        {currencySymbol}{formatNumber(filteredFundsTotalBalance)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Mobile Expandable List */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800/80">
                <div className="px-3.5 py-2 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                    Sort by
                  </span>
                  <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
                    {(
                      [
                        { key: 'balance', label: 'Balance' },
                        { key: 'name', label: 'Name' },
                        { key: 'share', label: 'Share' },
                        { key: 'banks', label: 'Banks' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => toggleFundSort(opt.key)}
                        className={`h-6 px-2 rounded-md font-semibold inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer transition-colors ${
                          fundSort.key === opt.key
                            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/60'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {fundSort.key === opt.key &&
                          (fundSort.dir === 'asc' ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          ))}
                      </button>
                    ))}
                  </div>
                </div>
                {sortedCategoryFunds.map((fund) => {
                  const isUnallocated = fund.id === 'fund-general-unallocated';
                  const isExpanded = !!expandedFundSliceCards[fund.id];
                  const safeFundColor = sanitizeHexColor(fund.color, '#10b981');
                  const heldInLabel =
                    fund.accounts.length === 0
                      ? 'Unassigned'
                      : fund.accounts.length === 1
                      ? fund.accounts[0].accountName
                      : `${fund.accounts.length} banks`;

                  return (
                    <div key={fund.id}>
                      <button
                        type="button"
                        onClick={() => toggleFundRow(fund.id)}
                        aria-expanded={isExpanded}
                        className="w-full text-left p-3.5 flex items-start justify-between gap-3 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="text-slate-400 mt-0.5 shrink-0">
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </span>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: safeFundColor }}
                              />
                              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {fund.name}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {heldInLabel}
                              <span aria-hidden="true"> &middot; </span>
                              <span className="font-mono tabular-nums">
                                {fund.percentageOfTotal.toFixed(1)}%
                              </span>
                              {fund.plannedAnnualTarget && fund.plannedAnnualTarget > 0 && (
                                <>
                                  <span aria-hidden="true"> &middot; </span>
                                  <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                                    {((fund.currentBalance / fund.plannedAnnualTarget) * 100).toFixed(0)}% goal
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white shrink-0">
                          {currencySymbol}{formatNumber(fund.currentBalance)}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-3.5 pb-3.5 pt-2 bg-slate-50/70 dark:bg-slate-800/25 border-t border-slate-100 dark:border-slate-800">
                          {renderFundExpandedDetails(fund, isUnallocated, true)}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div className="p-3.5 bg-slate-50/80 dark:bg-slate-800/40 flex items-center justify-between text-xs font-bold text-slate-900 dark:text-white">
                  <span>Total ({sortedCategoryFunds.length})</span>
                  <span className="font-mono tabular-nums">
                    {currencySymbol}{formatNumber(filteredFundsTotalBalance)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* TAB 2: PHYSICAL ACCOUNTS */}
      {activeTab === 'accounts' && (() => {
        const accountTypes = Array.from(
          new Set(ledger.accounts.map((a) => a.type || 'Digital Bank (High-Yield)'))
        );

        const formatAccountTypeChip = (type: string) => {
          const lower = type.toLowerCase();
          if (lower.includes('digital')) return 'Digital Bank';
          if (lower.includes('traditional')) return 'Traditional';
          if (lower.includes('wallet')) return 'E-Wallet';
          if (lower.includes('mp2') || lower.includes('government')) return 'Gov / MP2';
          if (lower.includes('brokerage') || lower.includes('investment')) return 'Brokerage';
          return type;
        };

        const searchTrimmed = accountSearchQuery.trim().toLowerCase();
        const displayedAccounts = ledger.accounts.filter((acc) => {
          if (
            selectedAccountTypeFilter !== 'all' &&
            (acc.type || 'Digital Bank (High-Yield)') !== selectedAccountTypeFilter
          ) {
            return false;
          }
          if (searchTrimmed) {
            const matchName = acc.name.toLowerCase().includes(searchTrimmed);
            const matchInst = (acc.institution || '').toLowerCase().includes(searchTrimmed);
            const matchType = (acc.type || '').toLowerCase().includes(searchTrimmed);
            const matchFund = categoryFunds.some(
              (cf) =>
                cf.name.toLowerCase().includes(searchTrimmed) &&
                cf.accounts.some((a) => a.accountId === acc.id && a.amount > 0.005)
            );
            if (!matchName && !matchInst && !matchType && !matchFund) return false;
          }
          return true;
        });

        const accountRowsData = displayedAccounts.map((acc) => {
          const share = totalCapital > 0 ? (acc.balance / totalCapital) * 100 : 0;
          const txCount = getAccountTransactionCount(acc.id);
          const allocatedSlices = categoryFunds
            .filter((cf) => cf.id !== 'fund-general-unallocated' && cf.currentBalance > 0.005)
            .map((cf) => {
              const match = cf.accounts.find((a) => a.accountId === acc.id);
              return match && match.amount > 0.005
                ? {
                    id: cf.id,
                    name: cf.name,
                    color: sanitizeHexColor(cf.color, '#10b981'),
                    amount: roundCurrency(match.amount),
                  }
                : null;
            })
            .filter(Boolean) as { id: string; name: string; color: string; amount: number }[];
          const allocatedTotal = roundCurrency(
            allocatedSlices.reduce((s, item) => s + item.amount, 0)
          );
          const unallocatedAmt = Math.max(0, roundCurrency(acc.balance - allocatedTotal));
          const accountFundRows = [
            ...allocatedSlices.map((s) => ({
              fundId: s.id,
              name: s.name,
              categoryKey: s.name,
              color: s.color,
              amount: s.amount,
              isUnallocated: false,
            })),
            ...(unallocatedAmt > 0.005
              ? [
                  {
                    fundId: 'fund-general-unallocated',
                    name: 'General Reserves (Unallocated)',
                    categoryKey: 'General Reserves / Starting Capital',
                    color: '#64748b',
                    amount: unallocatedAmt,
                    isUnallocated: true,
                  },
                ]
              : []),
          ];

          return {
            acc,
            share,
            txCount,
            allocatedSlices,
            allocatedTotal,
            unallocatedAmt,
            accountFundRows,
          };
        });

        const sortedAccountRows = [...accountRowsData].sort((a, b) => {
          const mul = accountSort.dir === 'asc' ? 1 : -1;
          switch (accountSort.key) {
            case 'name':
              return mul * a.acc.name.localeCompare(b.acc.name);
            case 'earmarked':
              return mul * (a.allocatedTotal - b.allocatedTotal);
            case 'unallocated':
              return mul * (a.unallocatedAmt - b.unallocatedAmt);
            case 'apy':
              return mul * ((a.acc.apy || 0) - (b.acc.apy || 0));
            case 'balance':
            default:
              return mul * (a.acc.balance - b.acc.balance);
          }
        });

        const toggleAccountSort = (
          key: 'name' | 'balance' | 'earmarked' | 'unallocated' | 'apy'
        ) => {
          setAccountSort((prev) =>
            prev.key === key
              ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
              : { key, dir: key === 'name' ? 'asc' : 'desc' }
          );
        };

        const renderAccountSortIcon = (
          key: 'name' | 'balance' | 'earmarked' | 'unallocated' | 'apy'
        ) => {
          if (accountSort.key !== key) return <ArrowUpDown className="w-3 h-3 opacity-50" />;
          return accountSort.dir === 'asc' ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-900 dark:text-white" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-900 dark:text-white" />
          );
        };

        const getAccountAriaSort = (
          key: 'name' | 'balance' | 'earmarked' | 'unallocated' | 'apy'
        ): 'ascending' | 'descending' | 'none' =>
          accountSort.key === key ? (accountSort.dir === 'asc' ? 'ascending' : 'descending') : 'none';

        const toggleAccountRow = (accountId: string) => {
          setExpandedAccountSliceCards((prev) => ({
            ...prev,
            [accountId]: !prev[accountId],
          }));
        };

        const jumpToGoalFund = (fundId: string) => {
          setFundSearchQuery('');
          setSelectedFundCategoryGroup('all');
          setHideZeroBalanceFunds(false);
          setActiveTab('sinking_funds');
          setExpandedFundSliceCards((prev) => ({
            ...prev,
            [fundId]: true,
          }));
        };

        const allAccountsExpanded =
          sortedAccountRows.length > 0 &&
          sortedAccountRows.every((r) => !!expandedAccountSliceCards[r.acc.id]);

        const handleToggleExpandAllAccounts = () => {
          if (allAccountsExpanded) {
            setExpandedAccountSliceCards({});
          } else {
            const next: Record<string, boolean> = {};
            sortedAccountRows.forEach((r) => {
              next[r.acc.id] = true;
            });
            setExpandedAccountSliceCards(next);
          }
        };

        const totalFilteredBalance = roundCurrency(
          sortedAccountRows.reduce((s, r) => s + r.acc.balance, 0)
        );
        const totalFilteredEarmarked = roundCurrency(
          sortedAccountRows.reduce((s, r) => s + r.allocatedTotal, 0)
        );
        const totalFilteredUnallocated = roundCurrency(
          sortedAccountRows.reduce((s, r) => s + r.unallocatedAmt, 0)
        );

        const renderAccountExpandedDetails = (
          rowData: (typeof accountRowsData)[number],
          isCompact: boolean
        ) => {
          const { acc, allocatedSlices, accountFundRows } = rowData;
          return (
            <div className="space-y-3">
              {/* Allocation Mix Bar */}
              {acc.balance > 0 && (
                <div className="w-full h-1.5 bg-slate-200/80 dark:bg-slate-700/80 rounded-full overflow-hidden flex">
                  {allocatedSlices.map((slice, idx) => (
                    <div
                      key={`${slice.name}-${idx}`}
                      style={{
                        width: `${Math.min(100, (slice.amount / acc.balance) * 100)}%`,
                        backgroundColor: sanitizeHexColor(slice.color, '#10b981'),
                      }}
                      title={`${slice.name}: ${currencySymbol}${formatNumber(slice.amount)}`}
                      className="h-full"
                    />
                  ))}
                </div>
              )}

              {/* Goal Funds Stored Inside This Bank */}
              <div>
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  Funds Inside {acc.name} ({accountFundRows.length})
                </div>
                {accountFundRows.length > 0 ? (
                  <div
                    className={`divide-y divide-slate-200/70 dark:divide-slate-700/60 ${
                      isCompact ? '' : 'border-t border-b border-slate-200/70 dark:border-slate-700/60'
                    }`}
                  >
                    {accountFundRows.map((row) => {
                      const rowPct =
                        acc.balance > 0
                          ? (row.amount / acc.balance) * 100
                          : 0;
                      const safeRowColor = sanitizeHexColor(row.color, '#64748b');
                      return (
                        <div
                          key={row.categoryKey}
                          className={`py-2 flex items-center justify-between ${isCompact ? 'gap-2' : 'gap-3'} text-xs`}
                        >
                          <button
                            type="button"
                            onClick={() => jumpToGoalFund(row.fundId)}
                            title="Open this Goal Fund row"
                            className="flex items-center gap-2 min-w-0 hover:underline text-left cursor-pointer"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: safeRowColor }}
                            />
                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {row.name}
                            </span>
                            {!isCompact && (
                              <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                                {rowPct.toFixed(0)}%
                              </span>
                            )}
                          </button>

                          <div className={`flex items-center ${isCompact ? 'gap-2' : 'gap-3'} shrink-0`}>
                            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {currencySymbol}{formatNumber(row.amount)}
                            </span>
                            {ledger.accounts.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenTransactionModal(
                                    'transfer',
                                    acc.id,
                                    row.categoryKey,
                                    row.amount
                                  )
                                }
                                className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap cursor-pointer"
                              >
                                {isCompact ? 'Move' : 'Move Bank'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenReallocateModal(
                                  row.categoryKey,
                                  undefined,
                                  acc.id,
                                  row.amount
                                )
                              }
                              className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap cursor-pointer"
                            >
                              {row.isUnallocated ? 'Allocate' : isCompact ? 'Realloc' : 'Reallocate'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 italic">
                    No balance assigned in this account yet.
                  </p>
                )}
              </div>

              {/* Account Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenTransactionModal('deposit', acc.id)}
                    className="min-h-[34px] px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                  >
                    + Deposit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenTransactionModal('withdraw', acc.id)}
                    className="min-h-[34px] px-3 py-1 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                  >
                    - Withdraw
                  </button>
                  {ledger.accounts.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleOpenTransactionModal('transfer', acc.id)}
                      className="min-h-[34px] px-3 py-1 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Transfer
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedAccountFilter(acc.id);
                      setSelectedFundFilter('all');
                      setActiveTab('transactions');
                    }}
                    className={`min-h-[34px] px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      isCompact ? 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700' : ''
                    }`}
                  >
                    {isCompact ? 'History' : 'View History'}
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleOpenEditAccount(acc)}
                    className="min-h-[34px] px-2.5 py-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenDeleteAccount(acc)}
                    disabled={ledger.accounts.length <= 1}
                    title={
                      ledger.accounts.length <= 1
                        ? 'Cannot delete the last account'
                        : 'Delete Account'
                    }
                    className="min-h-[34px] px-2.5 py-1 inline-flex items-center gap-1 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            </div>
          );
        };

        return (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
              <span className="font-bold text-slate-900 dark:text-white">
                Bank Accounts ({sortedAccountRows.length}
                {sortedAccountRows.length !== ledger.accounts.length ? ` of ${ledger.accounts.length}` : ''})
              </span>
              <span className="hidden sm:inline text-slate-400">
                {' '}
                &middot; Click any row to view earmarked goal funds &amp; actions
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {sortedAccountRows.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleExpandAllAccounts}
                  className="h-8 px-2.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold rounded-xl flex items-center gap-1 cursor-pointer transition-colors border border-slate-200 dark:border-slate-800 whitespace-nowrap shadow-2xs"
                >
                  {allAccountsExpanded ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                      <span>Collapse All</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      <span>Expand All</span>
                    </>
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsManageAccountsModalOpen(true)}
                className="h-8 px-2.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors border border-slate-200 dark:border-slate-800 whitespace-nowrap shadow-2xs"
              >
                <Sliders className="w-3.5 h-3.5 shrink-0" />
                <span>Manage</span>
              </button>
              <button
                type="button"
                onClick={handleOpenAddAccount}
                className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl flex items-center gap-1 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Add Bank Account</span>
              </button>
            </div>
          </div>

          {/* Quick Search + Account-Type Filter Bar */}
          {(ledger.accounts.length > 3 || accountSearchQuery.trim() || selectedAccountTypeFilter !== 'all') && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
                <button
                  type="button"
                  onClick={() => setSelectedAccountTypeFilter('all')}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    selectedAccountTypeFilter === 'all'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  All ({ledger.accounts.length})
                </button>
                {accountTypes.map((type) => {
                  const count = ledger.accounts.filter(
                    (a) => (a.type || 'Digital Bank (High-Yield)') === type
                  ).length;
                  const isSelected = selectedAccountTypeFilter === type;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() =>
                        setSelectedAccountTypeFilter(isSelected ? 'all' : type)
                      }
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {formatAccountTypeChip(type)} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-56 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={accountSearchQuery}
                  onChange={(e) => setAccountSearchQuery(e.target.value)}
                  placeholder="Search bank or fund..."
                  aria-label="Search bank accounts or goal funds"
                  className="w-full h-8 pl-8 pr-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-800 dark:text-slate-200 outline-none"
                />
                {accountSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setAccountSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {sortedAccountRows.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 p-6 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {ledger.accounts.length === 0
                  ? 'No bank accounts configured yet'
                  : 'No Bank Accounts match your current filter'}
              </p>
              {ledger.accounts.length === 0 ? (
                <button
                  type="button"
                  onClick={handleOpenAddAccount}
                  className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  + Add First Bank Account
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAccountSearchQuery('');
                    setSelectedAccountTypeFilter('all');
                  }}
                  className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  Reset Filters
                </button>
              )}
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {/* Desktop Expandable Data Grid */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <th scope="col" aria-sort={getAccountAriaSort('name')} className="py-2.5 pl-4 pr-3">
                        <button
                          type="button"
                          onClick={() => toggleAccountSort('name')}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            accountSort.key === 'name' ? 'text-slate-900 dark:text-white' : ''
                          }`}
                        >
                          <span>Bank Account</span>
                          {renderAccountSortIcon('name')}
                        </button>
                      </th>
                      <th scope="col" aria-sort={getAccountAriaSort('apy')} className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleAccountSort('apy')}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            accountSort.key === 'apy' ? 'text-slate-900 dark:text-white' : ''
                          }`}
                        >
                          <span>APY</span>
                          {renderAccountSortIcon('apy')}
                        </button>
                      </th>
                      <th scope="col" aria-sort={getAccountAriaSort('earmarked')} className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleAccountSort('earmarked')}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            accountSort.key === 'earmarked' ? 'text-slate-900 dark:text-white' : ''
                          }`}
                        >
                          <span>Earmarked</span>
                          {renderAccountSortIcon('earmarked')}
                        </button>
                      </th>
                      <th scope="col" aria-sort={getAccountAriaSort('unallocated')} className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleAccountSort('unallocated')}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            accountSort.key === 'unallocated' ? 'text-slate-900 dark:text-white' : ''
                          }`}
                        >
                          <span>Unallocated</span>
                          {renderAccountSortIcon('unallocated')}
                        </button>
                      </th>
                      <th scope="col" aria-sort={getAccountAriaSort('balance')} className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleAccountSort('balance')}
                          className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ${
                            accountSort.key === 'balance' ? 'text-slate-900 dark:text-white' : ''
                          }`}
                        >
                          <span>Total Balance</span>
                          {renderAccountSortIcon('balance')}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {sortedAccountRows.map((rowData) => {
                      const { acc, share, txCount, allocatedSlices, allocatedTotal, unallocatedAmt } = rowData;
                      const isExpanded = !!expandedAccountSliceCards[acc.id];
                      const safeAccColor = sanitizeHexColor(acc.color, '#10b981');
                      return (
                        <React.Fragment key={acc.id}>
                          <tr
                            onClick={() => toggleAccountRow(acc.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggleAccountRow(acc.id);
                              }
                            }}
                            tabIndex={0}
                            className={`transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-indigo-50/60 dark:focus-visible:bg-indigo-950/30 ${
                              isExpanded
                                ? 'bg-slate-50/90 dark:bg-slate-800/40'
                                : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                            }`}
                          >
                            <td className="py-3 pl-4 pr-3 max-w-[300px]">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${acc.name}`}
                                  tabIndex={-1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleAccountRow(acc.id);
                                  }}
                                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 cursor-pointer"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-4 h-4" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4" />
                                  )}
                                </button>
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: safeAccColor }}
                                />
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 dark:text-white truncate">
                                    {acc.name}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                    {acc.type}
                                    {acc.institution ? ` · ${acc.institution}` : ''}
                                    <span aria-hidden="true"> &middot; </span>
                                    <span className="font-mono tabular-nums">
                                      {txCount} {txCount === 1 ? 'entry' : 'entries'}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {acc.apy !== undefined && acc.apy > 0 ? (
                                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                  {acc.apy}%
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>

                            <td className="py-3 px-3 text-right whitespace-nowrap">
                              <div className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200">
                                {currencySymbol}{formatNumber(allocatedTotal)}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {allocatedSlices.length}{' '}
                                {allocatedSlices.length === 1 ? 'fund' : 'funds'}
                              </div>
                            </td>

                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {currencySymbol}{formatNumber(unallocatedAmt)}
                            </td>

                            <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                              <div className="font-mono tabular-nums font-bold text-sm text-slate-900 dark:text-white">
                                {currencySymbol}{formatNumber(acc.balance)}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-400">
                                {share.toFixed(1)}% of capital
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-50/70 dark:bg-slate-800/25">
                              <td colSpan={5} className="px-4 py-3.5 pl-12">
                                {renderAccountExpandedDetails(rowData, false)}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 text-xs font-bold text-slate-900 dark:text-white">
                      <td className="py-2.5 pl-4 pr-3" colSpan={2}>
                        Total ({sortedAccountRows.length}{' '}
                        {sortedAccountRows.length === 1 ? 'account' : 'accounts'})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {currencySymbol}{formatNumber(totalFilteredEarmarked)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {currencySymbol}{formatNumber(totalFilteredUnallocated)}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right font-mono tabular-nums text-sm whitespace-nowrap">
                        {currencySymbol}{formatNumber(totalFilteredBalance)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Mobile Expandable List */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800/80">
                <div className="px-3.5 py-2 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                    Sort by
                  </span>
                  <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
                    {(
                      [
                        { key: 'balance', label: 'Balance' },
                        { key: 'name', label: 'Name' },
                        { key: 'earmarked', label: 'Earmarked' },
                        { key: 'unallocated', label: 'Free' },
                        { key: 'apy', label: 'APY' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => toggleAccountSort(opt.key)}
                        className={`h-6 px-2 rounded-md font-semibold inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer transition-colors ${
                          accountSort.key === opt.key
                            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/60'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {accountSort.key === opt.key &&
                          (accountSort.dir === 'asc' ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          ))}
                      </button>
                    ))}
                  </div>
                </div>
                {sortedAccountRows.map((rowData) => {
                  const { acc, share, allocatedTotal, unallocatedAmt } = rowData;
                  const isExpanded = !!expandedAccountSliceCards[acc.id];
                  const safeAccColor = sanitizeHexColor(acc.color, '#10b981');
                  return (
                    <div key={acc.id}>
                      <button
                        type="button"
                        onClick={() => toggleAccountRow(acc.id)}
                        aria-expanded={isExpanded}
                        className="w-full text-left p-3.5 flex items-start justify-between gap-3 cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="text-slate-400 mt-0.5 shrink-0">
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </span>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: safeAccColor }}
                              />
                              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {acc.name}
                              </span>
                              {acc.apy !== undefined && acc.apy > 0 && (
                                <span className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                                  {acc.apy}%
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono tabular-nums">
                              Earmarked {currencySymbol}{formatNumber(allocatedTotal)}
                              <span aria-hidden="true"> &middot; </span>
                              Free {currencySymbol}{formatNumber(unallocatedAmt)}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono tabular-nums">
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {currencySymbol}{formatNumber(acc.balance)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {share.toFixed(1)}%
                          </div>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-3.5 pb-3.5 pt-2 bg-slate-50/70 dark:bg-slate-800/25 border-t border-slate-100 dark:border-slate-800">
                          {renderAccountExpandedDetails(rowData, true)}
                        </div>
                      )}
                    </div>
                  );
                })}
                <div className="p-3.5 bg-slate-50/80 dark:bg-slate-800/40 flex items-center justify-between text-xs font-bold text-slate-900 dark:text-white">
                  <span>Total ({sortedAccountRows.length})</span>
                  <span className="font-mono tabular-nums">
                    {currencySymbol}{formatNumber(totalFilteredBalance)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
        );
      })()}

      {/* TAB 3: SAVINGS LEDGER TRANSACTIONS */}
      {activeTab === 'transactions' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
          {/* Compact Search & Filter Bar */}
          <div className="p-3.5 sm:p-4 bg-slate-50/60 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              {/* Quick Type Filter Segment */}
              <div className="flex items-center gap-1 overflow-x-auto scrollbar-none">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'inflow', label: 'Inflows' },
                  { id: 'withdrawal', label: 'Withdrawals' },
                  { id: 'transfer', label: 'Transfers & Realloc' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSelectedSourceFilter(tab.id)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      selectedSourceFilter === tab.id
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                Showing {filteredTransactions.length} of {transactions.length} entries
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={txSearchQuery}
                  onChange={(e) => setTxSearchQuery(e.target.value)}
                  placeholder="Search note, account, fund..."
                  className="w-full min-h-[38px] pl-8 pr-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-200 text-xs outline-none"
                />
              </div>

              <AccountSelectDropdown
                value={selectedAccountFilter}
                onChange={setSelectedAccountFilter}
                accounts={ledger.accounts}
                currencySymbol={currencySymbol}
                showBalance={false}
                variant="white"
                emptyOption={{
                  value: 'all',
                  label: 'All Bank Accounts',
                }}
              />

              <div className="flex items-center gap-2">
                <CustomSelect
                  value={selectedFundFilter}
                  onChange={(e) => setSelectedFundFilter(e.target.value)}
                  className="flex-1 min-w-0 h-8 sm:h-9 px-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white text-[11px] sm:text-xs font-medium outline-none"
                >
                  <option value="all">All Goal Funds</option>
                  {categoryFunds.map((f) => (
                    <option key={f.id} value={f.name}>
                      {f.name}
                    </option>
                  ))}
                </CustomSelect>

                {(selectedFundFilter !== 'all' ||
                  selectedAccountFilter !== 'all' ||
                  selectedSourceFilter !== 'all' ||
                  txSearchQuery.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFundFilter('all');
                      setSelectedAccountFilter('all');
                      setSelectedSourceFilter('all');
                      setTxSearchQuery('');
                    }}
                    className="min-h-[38px] px-2.5 py-1.5 bg-rose-50 text-rose-600 dark:bg-rose-950/80 dark:text-rose-300 rounded-xl text-xs font-semibold hover:bg-rose-100 whitespace-nowrap cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
          </div>

          {filteredTransactions.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                No matching ledger transactions
              </p>
              <p className="text-xs text-slate-400">
                Try clearing your filters or record a new deposit, transfer, or reallocation.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile List Rows (Clean Zero-Pill Typography & 36px+ Touch Targets) */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTransactions.map((tx) => {
                  const sourceLabel =
                    tx.source === 'budget_sync'
                      ? 'Budget Sync'
                      : tx.source === 'interest_yield'
                      ? 'Yield'
                      : tx.source === 'manual_deposit'
                      ? 'Deposit'
                      : tx.source === 'withdrawal'
                      ? 'Withdraw'
                      : tx.source === 'transfer'
                      ? 'Transfer'
                      : 'Reallocate';

                  const dotColor =
                    tx.source === 'withdrawal'
                      ? 'bg-rose-500'
                      : tx.source === 'transfer' || tx.source === 'reallocation'
                      ? 'bg-indigo-500'
                      : tx.source === 'interest_yield'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';

                  return (
                    <div
                      key={tx.id}
                      className="p-3.5 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {tx.note}
                        </div>

                        <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 truncate">
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                          <span className="font-semibold">{sourceLabel}</span>
                          <span>&middot;</span>
                          <span className="truncate">
                            {tx.source === 'transfer' && tx.toAccountName
                              ? `${tx.accountName} → ${tx.toAccountName}`
                              : tx.source === 'reallocation' && tx.toCategory
                              ? `${tx.category || 'Reserves'} → ${tx.toCategory}`
                              : tx.accountName}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-mono tabular-nums flex-wrap">
                          <span>{tx.date} ({tx.period})</span>
                          {tx.category && tx.source !== 'reallocation' && (
                            <>
                              <span>&middot;</span>
                              <span className="font-sans font-medium text-emerald-600 dark:text-emerald-400">
                                {tx.category}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <div className="font-mono tabular-nums font-bold text-xs">
                          {tx.source === 'withdrawal' ? (
                            <span className="text-rose-600 dark:text-rose-400">
                              -{currencySymbol}{formatNumber(tx.amount)}
                            </span>
                          ) : tx.source === 'transfer' || tx.source === 'reallocation' ? (
                            <span className="text-indigo-600 dark:text-indigo-400">
                              ⇄ {currencySymbol}{formatNumber(tx.amount)}
                            </span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              +{currencySymbol}{formatNumber(tx.amount)}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-slate-400">
                          Bal: {currencySymbol}{formatNumber(tx.runningTotalCapital || 0)}
                        </div>
                        {(onUpdateTransaction || onDeleteTransaction) && (
                          <div className="flex items-center gap-1 mt-0.5 -mr-1">
                            {onUpdateTransaction && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditTx(tx)}
                                className="min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-400 hover:text-indigo-600 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Edit"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {onDeleteTransaction && (
                              <button
                                type="button"
                                onClick={() => onDeleteTransaction(tx.id)}
                                className="min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4">Bank Account / Goal Fund</th>
                      <th className="py-3 px-4">Note &amp; Goal Fund</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4 text-right">Running Capital</th>
                      <th className="py-3 px-4 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredTransactions.map((tx) => {
                      const typeLabel =
                        tx.source === 'budget_sync'
                          ? 'Budget Sync'
                          : tx.source === 'interest_yield'
                          ? 'Yield'
                          : tx.source === 'manual_deposit'
                          ? 'Deposit'
                          : tx.source === 'withdrawal'
                          ? 'Withdrawal'
                          : tx.source === 'transfer'
                          ? 'Transfer'
                          : 'Reallocation';

                      const dotColor =
                        tx.source === 'withdrawal'
                          ? 'bg-rose-500'
                          : tx.source === 'transfer' || tx.source === 'reallocation'
                          ? 'bg-indigo-500'
                          : tx.source === 'interest_yield'
                          ? 'bg-amber-500'
                          : 'bg-emerald-500';

                      return (
                        <tr key={tx.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {tx.date} <span className="text-[10px] text-slate-400">({tx.period})</span>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                              <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                              <span>{typeLabel}</span>
                            </span>
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {tx.source === 'transfer' && tx.toAccountName ? (
                              <span className="inline-flex items-center gap-1.5 text-xs">
                                <span>{tx.accountName}</span>
                                <ArrowRight className="w-3 h-3 text-indigo-500" />
                                <span className="text-indigo-600 dark:text-indigo-400 font-semibold">{tx.toAccountName}</span>
                              </span>
                            ) : tx.source === 'reallocation' && tx.toCategory ? (
                              <span className="inline-flex items-center gap-1.5 text-xs">
                                <span>{tx.category || 'Reserves'}</span>
                                <ArrowRight className="w-3 h-3 text-indigo-500" />
                                <span className="text-indigo-600 dark:text-indigo-400 font-semibold">{tx.toCategory}</span>
                              </span>
                            ) : (
                              tx.accountName
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span>{tx.note}</span>
                              {tx.category && tx.source !== 'reallocation' && (
                                <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                                  &middot; {tx.category}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-bold whitespace-nowrap">
                            {tx.source === 'withdrawal' ? (
                              <span className="text-rose-600 dark:text-rose-400">
                                -{currencySymbol}{formatNumber(tx.amount)}
                              </span>
                            ) : tx.source === 'transfer' || tx.source === 'reallocation' ? (
                              <span className="text-indigo-600 dark:text-indigo-400">
                                ⇄ {currencySymbol}{formatNumber(tx.amount)}
                              </span>
                            ) : (
                              <span className="text-emerald-600 dark:text-emerald-400">
                                +{currencySymbol}{formatNumber(tx.amount)}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white whitespace-nowrap">
                            {currencySymbol}{formatNumber(tx.runningTotalCapital || 0)}
                          </td>
                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1">
                              {onUpdateTransaction && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditTx(tx)}
                                  className="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg transition-colors cursor-pointer"
                                  title="Edit transaction"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {onDeleteTransaction && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteTransaction(tx.id)}
                                  className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg transition-colors cursor-pointer"
                                  title="Delete transaction"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 4: COMPOUND PROJECTOR */}
      {activeTab === 'calculator' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center gap-2 mb-1">
            <Calculator className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              Compound Growth Projector
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-5">
            Project long-term growth starting from your current capital of {currencySymbol}{formatNumber(totalCapital)}.
          </p>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-4 text-xs">
              <div>
                <div className="flex justify-between font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <span>Monthly Contribution</span>
                  <span className="font-mono tabular-nums text-emerald-600">
                    {currencySymbol}{formatNumber(simMonthly)}/mo
                  </span>
                </div>
                <input
                  type="range"
                  min="100"
                  max="50000"
                  step="100"
                  value={simMonthly}
                  onChange={(e) => setSimMonthly(parseFloat(e.target.value))}
                  className="w-full accent-emerald-600"
                />
              </div>

              <div>
                <div className="flex justify-between font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <span>Expected Annual Return (APY)</span>
                  <span className="font-mono tabular-nums text-indigo-600">{simRate}%</span>
                </div>
                <input
                  type="range"
                  min="1"
                  max="15"
                  step="0.5"
                  value={simRate}
                  onChange={(e) => setSimRate(parseFloat(e.target.value))}
                  className="w-full accent-indigo-600"
                />
              </div>

              <div>
                <div className="flex justify-between font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  <span>Time Horizon</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white">{simYears} Years</span>
                </div>
                <input
                  type="range"
                  min="1"
                  max="35"
                  step="1"
                  value={simYears}
                  onChange={(e) => setSimYears(parseInt(e.target.value, 10))}
                  className="w-full accent-slate-700"
                />
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 rounded-2xl p-5 border border-slate-200 dark:border-slate-700 flex flex-col justify-between gap-4">
              <div>
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Projected Value in {simYears} Years
                </span>
                <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
                  {currencySymbol}{formatNumber(compoundResult.futureVal)}
                </div>
              </div>

              <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-slate-700 text-xs">
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Starting Capital</span>
                  <span className="font-mono tabular-nums font-medium">{currencySymbol}{formatNumber(totalCapital)}</span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Total Principal Contributed</span>
                  <span className="font-mono tabular-nums font-medium">{currencySymbol}{formatNumber(compoundResult.contributed)}</span>
                </div>
                <div className="flex justify-between text-indigo-600 dark:text-indigo-400 font-bold">
                  <span>Compound Yield Earned</span>
                  <span className="font-mono tabular-nums">+{currencySymbol}{formatNumber(compoundResult.interestEarned)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Unified Transaction Modal (Deposit, Withdraw, Transfer) */}
      {isTransactionModalOpen && (
        <div className="fixed inset-0 m-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md sm:max-w-lg bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800 gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  {transactionMode === 'deposit' && 'Record Deposit or Yield'}
                  {transactionMode === 'withdraw' && 'Withdraw from Funds'}
                  {transactionMode === 'transfer' && 'Transfer Between Bank Accounts'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {transactionMode === 'deposit' && 'Add funds or interest yield to a Bank Account & Goal Fund'}
                  {transactionMode === 'withdraw' && 'Record an outflow from your Bank Account & Goal Fund'}
                  {transactionMode === 'transfer' && 'Move balance between Bank Accounts'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsTransactionModalOpen(false)}
                className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            {/* Mode Switcher Tabs */}
            <div className="grid grid-cols-3 gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl mt-2.5 sm:mt-3 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setTransactionMode('deposit')}
                className={`h-8 sm:h-9 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  transactionMode === 'deposit'
                    ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Coins className="w-3.5 h-3.5" />
                <span>Deposit</span>
              </button>
              <button
                type="button"
                onClick={() => setTransactionMode('withdraw')}
                className={`h-8 sm:h-9 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  transactionMode === 'withdraw'
                    ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <ArrowDownRight className="w-3.5 h-3.5" />
                <span>Withdraw</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTransactionMode('transfer');
                  if (transferFromAccountId === transferToAccountId) {
                    const other = ledger.accounts.find((a) => a.id !== transferFromAccountId);
                    if (other) setTransferToAccountId(other.id);
                  }
                  setTransferCategory(
                    resolveDefaultTransferFundForAccount(
                      transferFromAccountId,
                      categoryFunds,
                      unallocatedFund,
                      'General Reserves / Starting Capital'
                    )
                  );
                }}
                className={`h-8 sm:h-9 rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  transactionMode === 'transfer'
                    ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>Transfer</span>
              </button>
            </div>

            {/* DEPOSIT / YIELD FORM */}
            {transactionMode === 'deposit' && (
              <form onSubmit={handleRecordDeposit} className="mt-3 space-y-2.5 sm:space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDepositType('manual_deposit')}
                    className={`h-8 sm:h-9 px-3 rounded-xl font-semibold border transition-all cursor-pointer ${
                      depositType === 'manual_deposit'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-400 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Direct Deposit
                  </button>
                  <button
                    type="button"
                    onClick={() => setDepositType('interest_yield')}
                    className={`h-8 sm:h-9 px-3 rounded-xl font-semibold border transition-all cursor-pointer ${
                      depositType === 'interest_yield'
                        ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-400 text-amber-700 dark:text-amber-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Interest / Yield
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                        <span className="sm:hidden">Bank Account</span>
                        <span className="hidden sm:inline">Destination Bank Account</span>
                      </label>
                    </div>
                    <AccountSelectDropdown
                      value={depositAccountId}
                      onChange={setDepositAccountId}
                      accounts={ledger.accounts}
                      currencySymbol={currencySymbol}
                      showBalance={true}
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">Amount ({currencySymbol})</label>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      placeholder="0.00"
                      value={depositAmount}
                      onChange={(e) => setDepositAmount(e.target.value)}
                      className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-xs sm:text-sm text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                      Goal Fund
                    </label>
                  </div>
                  <CustomSelect
                    value={depositCategory}
                    onChange={(e) => setDepositCategory(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                  >
                    {depositType === 'interest_yield' ? (
                      <option value="">Compounding Yields &amp; Dividend (Default)</option>
                    ) : (
                      <option value="">General Reserves / Starting Capital (Unallocated)</option>
                    )}
                    {(() => {
                      const grouped = new Map<string, string[]>();
                      allKnownGoalFundNames.forEach((cat) => {
                        const grp = resolveFundCategoryWithTemplates(
                          cat,
                          budget?.itemTemplates,
                          budget?.entries,
                          budget?.customCategories?.saving
                        );
                        if (!grouped.has(grp)) grouped.set(grp, []);
                        grouped.get(grp)!.push(cat);
                      });
                      return Array.from(grouped.entries()).map(([grpName, funds]) => (
                        <optgroup key={grpName} label={grpName}>
                          {funds.map((cat) => {
                            const matchingFund = categoryFunds.find(
                              (f) => f.name.toLowerCase() === cat.toLowerCase()
                            );
                            return (
                              <option key={cat} value={cat}>
                                {cat}
                                {matchingFund
                                  ? ` (${currencySymbol}${formatNumber(matchingFund.currentBalance)})`
                                  : ''}
                              </option>
                            );
                          })}
                        </optgroup>
                      ));
                    })()}
                    <option value="__custom__">+ New Goal Fund...</option>
                  </CustomSelect>
                  {depositCategory === '__custom__' && (
                    <input
                      type="text"
                      required
                      placeholder="Enter new fund name (e.g. Emergency Fund, MP2)"
                      value={depositCustomCategory}
                      onChange={(e) => setDepositCustomCategory(e.target.value)}
                      className="mt-2 w-full min-w-0 h-8 sm:h-9 px-2.5 bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-700 rounded-xl text-slate-900 dark:text-white font-medium outline-none"
                    />
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">Date</label>
                    </div>
                    <div className="flex items-center w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                      <input
                        type="date"
                        required
                        value={depositDate}
                        onChange={(e) => setDepositDate(e.target.value)}
                        className="w-full max-w-full min-w-0 h-full bg-transparent border-0 p-0 m-0 text-[11px] sm:text-xs font-mono text-slate-900 dark:text-white outline-none appearance-none"
                      />
                    </div>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">Memo (Optional)</label>
                    </div>
                    <input
                      type="text"
                      placeholder="Interest, bonus..."
                      value={depositNote}
                      onChange={(e) => setDepositNote(e.target.value)}
                      className="block w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                </div>

                <div className="pt-2 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setIsTransactionModalOpen(false)}
                    className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="h-8 sm:h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Coins className="w-3.5 h-3.5" />
                    <span>Save Deposit</span>
                  </button>
                </div>
              </form>
            )}

            {/* WITHDRAWAL FORM */}
            {transactionMode === 'withdraw' && (
              <form onSubmit={handleRecordWithdrawal} className="mt-3 space-y-2.5 sm:space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">From Bank Account</label>
                    </div>
                    <AccountSelectDropdown
                      value={withdrawAccountId}
                      onChange={(nextAccId) => {
                        setWithdrawAccountId(nextAccId);
                        setWithdrawCategory(getDefaultFundForAccount(nextAccId));
                      }}
                      accounts={ledger.accounts}
                      currencySymbol={currencySymbol}
                      showBalance={true}
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-1 h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">Amount ({currencySymbol})</label>
                      {(() => {
                        const selAcc = ledger.accounts.find((a) => a.id === withdrawAccountId) || ledger.accounts[0];
                        if (!selAcc) return null;
                        const effectiveWithdrawCategory = resolveDefaultWithdrawFundForAccount(
                          selAcc.id,
                          categoryFunds,
                          unallocatedFund,
                          withdrawCategory
                        );
                        const { maxAvailable } = validateSourceFromBalance(
                          0,
                          selAcc,
                          effectiveWithdrawCategory,
                          categoryFunds,
                          unallocatedFund
                        );
                        if (maxAvailable <= 0) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => setWithdrawAmount(String(maxAvailable))}
                            className="text-[10px] text-rose-600 dark:text-rose-400 hover:underline font-semibold cursor-pointer shrink-0 leading-none"
                          >
                            Max ({currencySymbol}{formatNumber(maxAvailable)})
                          </button>
                        );
                      })()}
                    </div>
                    {(() => {
                      const selAcc = ledger.accounts.find((a) => a.id === withdrawAccountId) || ledger.accounts[0];
                      const effectiveWithdrawCategory = resolveDefaultWithdrawFundForAccount(
                        selAcc?.id,
                        categoryFunds,
                        unallocatedFund,
                        withdrawCategory
                      );
                      const { maxAvailable } = validateSourceFromBalance(
                        0,
                        selAcc,
                        effectiveWithdrawCategory,
                        categoryFunds,
                        unallocatedFund
                      );
                      return (
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max={maxAvailable > 0 ? maxAvailable : undefined}
                          required
                          placeholder="0.00"
                          value={withdrawAmount}
                          onChange={(e) => setWithdrawAmount(e.target.value)}
                          className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-xs sm:text-sm text-slate-900 dark:text-white outline-none"
                        />
                      );
                    })()}
                  </div>
                </div>

                {(() => {
                  const selAcc = ledger.accounts.find((a) => a.id === withdrawAccountId) || ledger.accounts[0];
                  const wAmt = parseFloat(withdrawAmount) || 0;
                  if (!selAcc || wAmt <= 0) return null;
                  const effectiveWithdrawCategory = resolveDefaultWithdrawFundForAccount(
                    selAcc.id,
                    categoryFunds,
                    unallocatedFund,
                    withdrawCategory
                  );
                  const isGeneral =
                    effectiveWithdrawCategory.trim().toLowerCase() === 'general reserves / starting capital';
                  const displayFundName = isGeneral
                    ? 'General Reserves (Unallocated)'
                    : effectiveWithdrawCategory;
                  const fromValidation = validateSourceFromBalance(
                    wAmt,
                    selAcc,
                    effectiveWithdrawCategory,
                    categoryFunds,
                    unallocatedFund
                  );
                  if (!fromValidation.exceedsFundInAccount && !fromValidation.exceedsAccountBalance) {
                    return null;
                  }
                  return (
                    <div className="p-2 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                      <span>
                        {fromValidation.exceedsFundInAccount
                          ? `Exceeds ${displayFundName} balance in ${selAcc.name} (${currencySymbol}${formatNumber(fromValidation.fundInAccountBalance)} available).`
                          : `Exceeds ${selAcc.name} account balance (${currencySymbol}${formatNumber(fromValidation.accountBalance)} available).`}
                      </span>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-1 h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                        Deduct From Goal Fund
                      </label>
                      {(() => {
                        const selAcc = ledger.accounts.find((a) => a.id === withdrawAccountId) || ledger.accounts[0];
                        const effectiveWithdrawCategory = resolveDefaultWithdrawFundForAccount(
                          selAcc?.id,
                          categoryFunds,
                          unallocatedFund,
                          withdrawCategory
                        );
                        const isGeneral =
                          effectiveWithdrawCategory.trim().toLowerCase() === 'general reserves / starting capital';
                        const selectedFundObj = isGeneral
                          ? unallocatedFund
                          : categoryFunds.find((f) => f.name === effectiveWithdrawCategory);
                        const inSelectedAcc =
                          selectedFundObj?.accounts.find((a) => a.accountId === selAcc?.id)?.amount ?? 0;
                        const maxFundAmt = inSelectedAcc > 0 ? inSelectedAcc : selectedFundObj?.currentBalance ?? 0;
                        if (maxFundAmt <= 0) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => setWithdrawAmount(String(maxFundAmt))}
                            className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline font-semibold cursor-pointer shrink-0 leading-none"
                          >
                            Max Fund ({currencySymbol}{formatNumber(maxFundAmt)})
                          </button>
                        );
                      })()}
                    </div>
                    {(() => {
                      const selAcc = ledger.accounts.find((a) => a.id === withdrawAccountId) || ledger.accounts[0];
                      const accLabel = selAcc ? selAcc.name : 'Selected Account';
                      const {
                        namedFundsInAccount: fundsInSelectedBank,
                        unallocatedInAccount: unallocInSelectedBank,
                        hasFundsInSelectedBank,
                      } = getWithdrawFundsForSelectedAccount(
                        selAcc?.id,
                        categoryFunds,
                        unallocatedFund
                      );
                      const effectiveWithdrawCategory = resolveDefaultWithdrawFundForAccount(
                        selAcc?.id,
                        categoryFunds,
                        unallocatedFund,
                        withdrawCategory
                      );

                      return (
                        <CustomSelect
                          value={effectiveWithdrawCategory}
                          onChange={(e) => setWithdrawCategory(e.target.value)}
                          className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                        >
                          {hasFundsInSelectedBank ? (
                            <>
                              {fundsInSelectedBank.map(({ fund, inBankAmount }) => (
                                <option key={fund.id} value={fund.name}>
                                  {fund.name} ({currencySymbol}{formatNumber(inBankAmount)} in {accLabel})
                                </option>
                              ))}
                              {unallocInSelectedBank > 0 && (
                                <option value="General Reserves / Starting Capital">
                                  General Reserves / Unallocated ({currencySymbol}{formatNumber(unallocInSelectedBank)} in {accLabel})
                                </option>
                              )}
                            </>
                          ) : (
                            <option value="General Reserves / Starting Capital">
                              No available funds in {accLabel} ({currencySymbol}0)
                            </option>
                          )}
                        </CustomSelect>
                      );
                    })()}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">Date</label>
                    </div>
                    <div className="flex items-center w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                      <input
                        type="date"
                        required
                        value={withdrawDate}
                        onChange={(e) => setWithdrawDate(e.target.value)}
                        className="w-full max-w-full min-w-0 h-full bg-transparent border-0 p-0 m-0 text-[11px] sm:text-xs font-mono text-slate-900 dark:text-white outline-none appearance-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Live Before -> After Reconciliation Preview */}
                {(() => {
                  const selAcc = ledger.accounts.find((a) => a.id === withdrawAccountId) || ledger.accounts[0];
                  const wAmt = parseFloat(withdrawAmount) || 0;
                  const effectiveWithdrawCategory = resolveDefaultWithdrawFundForAccount(
                    selAcc?.id,
                    categoryFunds,
                    unallocatedFund,
                    withdrawCategory
                  );
                  const isGeneral =
                    effectiveWithdrawCategory.trim().toLowerCase() === 'general reserves / starting capital';
                  const selectedFundObj = isGeneral
                    ? unallocatedFund
                    : categoryFunds.find((f) => f.name === effectiveWithdrawCategory);
                  const fundBalanceBefore = selectedFundObj?.currentBalance || 0;
                  const fundInBankBefore =
                    selectedFundObj?.accounts.find((a) => a.accountId === selAcc?.id)?.amount || 0;
                  const accBalanceBefore = selAcc?.balance || 0;
                  const accBalanceAfter = Math.max(0, accBalanceBefore - wAmt);
                  const fundBalanceAfter = Math.max(0, fundBalanceBefore - wAmt);
                  const displayFundName = isGeneral
                    ? 'General Reserves (Unallocated)'
                    : effectiveWithdrawCategory;

                  return (
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400 truncate">
                          Bank: <strong className="text-slate-800 dark:text-slate-200">{selAcc?.name}</strong>
                        </span>
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                          {currencySymbol}{formatNumber(accBalanceBefore)} &rarr;{' '}
                          <strong className="text-rose-600 dark:text-rose-400">
                            {currencySymbol}{formatNumber(accBalanceAfter)}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400 truncate">
                          Fund: <strong className="text-slate-800 dark:text-slate-200">{displayFundName}</strong>
                        </span>
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                          {currencySymbol}{formatNumber(fundBalanceBefore)} &rarr;{' '}
                          <strong className="text-rose-600 dark:text-rose-400">
                            {currencySymbol}{formatNumber(fundBalanceAfter)}
                          </strong>
                        </span>
                      </div>
                      {wAmt > 0 && wAmt > fundInBankBefore && fundInBankBefore > 0 && (
                        <div className="pt-1 border-t border-slate-200/60 dark:border-slate-700/60 text-[10px] text-amber-700 dark:text-amber-300">
                          Note: {displayFundName} currently holds {currencySymbol}{formatNumber(fundInBankBefore)} inside {selAcc?.name}.
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center justify-between h-4">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                      Purpose / Memo (Optional)
                    </label>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. Hospital ER bill, car tire replacement, tuition..."
                    value={withdrawNote}
                    onChange={(e) => setWithdrawNote(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                  />
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="text-[10px] text-slate-400 mr-0.5">Quick reason:</span>
                    {[
                      'Emergency / Medical',
                      'Home / Car Repair',
                      'Bills & Living',
                      'Family Support',
                      'Major Purchase',
                    ].map((reasonTag) => (
                      <button
                        key={reasonTag}
                        type="button"
                        onClick={() => setWithdrawNote(reasonTag)}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors cursor-pointer ${
                          withdrawNote === reasonTag
                            ? 'bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-700'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {reasonTag}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-2 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setIsTransactionModalOpen(false)}
                    className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={(() => {
                      const selAcc = ledger.accounts.find((a) => a.id === withdrawAccountId) || ledger.accounts[0];
                      const wAmt = parseFloat(withdrawAmount) || 0;
                      const effectiveWithdrawCategory = resolveDefaultWithdrawFundForAccount(
                        selAcc?.id,
                        categoryFunds,
                        unallocatedFund,
                        withdrawCategory
                      );
                      const fromValidation = validateSourceFromBalance(
                        wAmt,
                        selAcc,
                        effectiveWithdrawCategory,
                        categoryFunds,
                        unallocatedFund
                      );
                      return !selAcc || !fromValidation.isValidAmount;
                    })()}
                    className="h-8 sm:h-9 px-4 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <ArrowDownRight className="w-3.5 h-3.5" />
                    <span>Confirm Withdrawal</span>
                  </button>
                </div>
              </form>
            )}

            {/* TRANSFER BETWEEN ACCOUNTS FORM */}
            {transactionMode === 'transfer' && (
              <form onSubmit={handleRecordTransfer} className="mt-3 space-y-2.5 sm:space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">From Bank Account</label>
                    </div>
                    <AccountSelectDropdown
                      value={transferFromAccountId}
                      onChange={(newFrom) => {
                        const currentDisplayedCategory = resolveDefaultTransferFundForAccount(
                          transferFromAccountId,
                          categoryFunds,
                          unallocatedFund,
                          transferCategory
                        );
                        setTransferFromAccountId(newFrom);
                        if (newFrom === transferToAccountId) {
                          const other = ledger.accounts.find((a) => a.id !== newFrom);
                          if (other) setTransferToAccountId(other.id);
                        }
                        setTransferCategory(
                          resolveDefaultTransferFundForAccount(
                            newFrom,
                            categoryFunds,
                            unallocatedFund,
                            currentDisplayedCategory
                          )
                        );
                      }}
                      accounts={ledger.accounts}
                      currencySymbol={currencySymbol}
                      showBalance={true}
                    />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">To Bank Account</label>
                    </div>
                    <AccountSelectDropdown
                      value={transferToAccountId}
                      onChange={setTransferToAccountId}
                      accounts={ledger.accounts.filter((acc) => acc.id !== transferFromAccountId)}
                      currencySymbol={currencySymbol}
                      showBalance={true}
                    />
                  </div>
                </div>

                {/* Goal Fund to Move (Physical Location Only) */}
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-1 h-4 mb-1">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                      Goal Fund to Move (Same Fund, New Bank)
                    </label>
                    {(() => {
                      const fromAcc = ledger.accounts.find((a) => a.id === transferFromAccountId) || ledger.accounts[0];
                      const effectiveTransferCategory = resolveDefaultTransferFundForAccount(
                        fromAcc?.id,
                        categoryFunds,
                        unallocatedFund,
                        transferCategory
                      );
                      const isGeneral =
                        effectiveTransferCategory.trim().toLowerCase() === 'general reserves / starting capital';
                      const selectedFundObj = isGeneral
                        ? unallocatedFund
                        : categoryFunds.find((f) => f.name === effectiveTransferCategory);
                      const inFromAcc =
                        selectedFundObj?.accounts.find((a) => a.accountId === fromAcc?.id)?.amount ?? 0;
                      if (inFromAcc <= 0) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => setTransferAmount(String(roundCurrency(inFromAcc)))}
                          className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline font-semibold cursor-pointer shrink-0 leading-none"
                        >
                          Use Fund Slice ({currencySymbol}{formatNumber(inFromAcc)})
                        </button>
                      );
                    })()}
                  </div>
                  {(() => {
                    const fromAcc = ledger.accounts.find((a) => a.id === transferFromAccountId) || ledger.accounts[0];
                    const accLabel = fromAcc ? fromAcc.name : 'Source Account';
                    const {
                      namedFundsInAccount: fundsInFromBank,
                      unallocatedInAccount: unallocInFromBank,
                      hasFundsInSelectedBank,
                    } = getWithdrawFundsForSelectedAccount(
                      fromAcc?.id,
                      categoryFunds,
                      unallocatedFund
                    );
                    const effectiveTransferCategory = resolveDefaultTransferFundForAccount(
                      fromAcc?.id,
                      categoryFunds,
                      unallocatedFund,
                      transferCategory
                    );

                    return (
                      <CustomSelect
                        value={effectiveTransferCategory}
                        onChange={(e) => {
                          setTransferCategory(e.target.value);
                          if (e.target.value.trim().toLowerCase() === 'general reserves / starting capital') {
                            setSwapWithTargetUnallocated(false);
                          }
                        }}
                        className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                      >
                        {hasFundsInSelectedBank ? (
                          <>
                            {unallocInFromBank > 0 && (
                              <option value="General Reserves / Starting Capital">
                                General Reserves / Unallocated ({currencySymbol}{formatNumber(unallocInFromBank)} in {accLabel})
                              </option>
                            )}
                            {fundsInFromBank.map(({ fund, inBankAmount }) => (
                              <option key={fund.id} value={fund.name}>
                                {fund.name} ({currencySymbol}{formatNumber(inBankAmount)} in {accLabel})
                              </option>
                            ))}
                          </>
                        ) : (
                          <option value="General Reserves / Starting Capital">
                            General Reserves / Unallocated ({currencySymbol}0 in {accLabel})
                          </option>
                        )}
                      </CustomSelect>
                    );
                  })()}
                </div>

                {/* Optional 1-Click Exchange with Unallocated in Target Bank */}
                {(() => {
                  const fromAcc = ledger.accounts.find((a) => a.id === transferFromAccountId) || ledger.accounts[0];
                  const toAcc =
                    ledger.accounts.find((a) => a.id === transferToAccountId) ||
                    ledger.accounts.find((a) => a.id !== fromAcc?.id) ||
                    ledger.accounts[0];
                  const effectiveTransferCategory = resolveDefaultTransferFundForAccount(
                    fromAcc?.id,
                    categoryFunds,
                    unallocatedFund,
                    transferCategory
                  );
                  const isGeneral =
                    effectiveTransferCategory.trim().toLowerCase() === 'general reserves / starting capital';
                  const unallocInToBank =
                    unallocatedFund?.accounts.find((a) => a.accountId === toAcc?.id)?.amount || 0;
                  if (isGeneral || !toAcc || unallocInToBank <= 0.005) return null;

                  return (
                    <label className="flex items-start gap-2 p-2 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-800/70 cursor-pointer text-[11px]">
                      <input
                        type="checkbox"
                        checked={swapWithTargetUnallocated}
                        onChange={(e) => setSwapWithTargetUnallocated(e.target.checked)}
                        className="mt-0.5 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                      <span className="text-slate-700 dark:text-slate-200 leading-snug">
                        <strong>Exchange with Unallocated in {toAcc.name}</strong> ({currencySymbol}
                        {formatNumber(unallocInToBank)} available) &mdash; swaps{' '}
                        <strong>{effectiveTransferCategory}</strong> into {toAcc.name} and moves the same
                        Unallocated amount to {fromAcc?.name} so both Bank Account totals stay unchanged.
                      </span>
                    </label>
                  );
                })()}

                <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-1 h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">Amount ({currencySymbol})</label>
                      {(() => {
                        const fromAcc = ledger.accounts.find((a) => a.id === transferFromAccountId) || ledger.accounts[0];
                        if (!fromAcc) return null;
                        const effectiveTransferCategory = resolveDefaultTransferFundForAccount(
                          fromAcc.id,
                          categoryFunds,
                          unallocatedFund,
                          transferCategory
                        );
                        const { maxAvailable } = validateSourceFromBalance(
                          0,
                          fromAcc,
                          effectiveTransferCategory,
                          categoryFunds,
                          unallocatedFund
                        );
                        if (maxAvailable <= 0) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => setTransferAmount(String(maxAvailable))}
                            className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline font-semibold cursor-pointer shrink-0 leading-none"
                          >
                            Max ({currencySymbol}{formatNumber(maxAvailable)})
                          </button>
                        );
                      })()}
                    </div>
                    {(() => {
                      const fromAcc = ledger.accounts.find((a) => a.id === transferFromAccountId) || ledger.accounts[0];
                      const effectiveTransferCategory = resolveDefaultTransferFundForAccount(
                        fromAcc?.id,
                        categoryFunds,
                        unallocatedFund,
                        transferCategory
                      );
                      const { maxAvailable } = validateSourceFromBalance(
                        0,
                        fromAcc,
                        effectiveTransferCategory,
                        categoryFunds,
                        unallocatedFund
                      );
                      return (
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max={maxAvailable > 0 ? maxAvailable : undefined}
                          required
                          placeholder="0.00"
                          value={transferAmount}
                          onChange={(e) => setTransferAmount(e.target.value)}
                          className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-xs sm:text-sm text-slate-900 dark:text-white outline-none"
                        />
                      );
                    })()}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">Date</label>
                    </div>
                    <div className="flex items-center w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                      <input
                        type="date"
                        required
                        value={transferDate}
                        onChange={(e) => setTransferDate(e.target.value)}
                        className="w-full max-w-full min-w-0 h-full bg-transparent border-0 p-0 m-0 text-[11px] sm:text-xs font-mono text-slate-900 dark:text-white outline-none appearance-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Live Physical Location Transfer Preview */}
                {(() => {
                  const fromAcc = ledger.accounts.find((a) => a.id === transferFromAccountId) || ledger.accounts[0];
                  const toAcc =
                    ledger.accounts.find((a) => a.id === transferToAccountId) ||
                    ledger.accounts.find((a) => a.id !== fromAcc?.id) ||
                    ledger.accounts[0];
                  const tAmt = parseFloat(transferAmount) || 0;
                  const effectiveTransferCategory = resolveDefaultTransferFundForAccount(
                    fromAcc?.id,
                    categoryFunds,
                    unallocatedFund,
                    transferCategory
                  );
                  const isGeneral =
                    effectiveTransferCategory.trim().toLowerCase() === 'general reserves / starting capital';
                  const selectedFundObj = isGeneral
                    ? unallocatedFund
                    : categoryFunds.find((f) => f.name === effectiveTransferCategory);
                  const fundInFromBefore =
                    selectedFundObj?.accounts.find((a) => a.accountId === fromAcc?.id)?.amount || 0;
                  const fundInToBefore =
                    selectedFundObj?.accounts.find((a) => a.accountId === toAcc?.id)?.amount || 0;
                  const displayFundName = isGeneral
                    ? 'General Reserves (Unallocated)'
                    : effectiveTransferCategory;

                  return (
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400 truncate">
                          Goal Fund: <strong className="text-slate-800 dark:text-slate-200">{displayFundName}</strong>
                        </span>
                        <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                          Total Fund Unchanged ({currencySymbol}{formatNumber(selectedFundObj?.currentBalance || 0)})
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400 truncate">
                          In <strong className="text-slate-800 dark:text-slate-200">{fromAcc?.name}</strong>
                        </span>
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                          {currencySymbol}{formatNumber(fundInFromBefore)} &rarr;{' '}
                          <strong className="text-rose-600 dark:text-rose-400">
                            {currencySymbol}{formatNumber(Math.max(0, fundInFromBefore - tAmt))}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400 truncate">
                          In <strong className="text-slate-800 dark:text-slate-200">{toAcc?.name}</strong>
                        </span>
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                          {currencySymbol}{formatNumber(fundInToBefore)} &rarr;{' '}
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            {currencySymbol}{formatNumber(fundInToBefore + tAmt)}
                          </strong>
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {(() => {
                  const fromAcc = ledger.accounts.find((a) => a.id === transferFromAccountId) || ledger.accounts[0];
                  const toAcc =
                    ledger.accounts.find((a) => a.id === transferToAccountId) ||
                    ledger.accounts.find((a) => a.id !== fromAcc?.id) ||
                    ledger.accounts[0];
                  const tAmt = parseFloat(transferAmount) || 0;
                  if (!fromAcc || tAmt <= 0) return null;
                  const effectiveTransferCategory = resolveDefaultTransferFundForAccount(
                    fromAcc.id,
                    categoryFunds,
                    unallocatedFund,
                    transferCategory
                  );
                  const isGeneral =
                    effectiveTransferCategory.trim().toLowerCase() === 'general reserves / starting capital';
                  const displayFundName = isGeneral
                    ? 'General Reserves (Unallocated)'
                    : effectiveTransferCategory;
                  const fromValidation = validateSourceFromBalance(
                    tAmt,
                    fromAcc,
                    effectiveTransferCategory,
                    categoryFunds,
                    unallocatedFund
                  );
                  const unallocInToBank =
                    unallocatedFund?.accounts.find((a) => a.accountId === toAcc?.id)?.amount || 0;
                  const exceedsTargetSwapUnalloc =
                    !isGeneral && swapWithTargetUnallocated && tAmt > unallocInToBank + 0.005;

                  if (
                    !fromValidation.exceedsFundInAccount &&
                    !fromValidation.exceedsAccountBalance &&
                    !exceedsTargetSwapUnalloc
                  ) {
                    return null;
                  }
                  return (
                    <div className="p-2 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                      <span>
                        {fromValidation.exceedsFundInAccount
                          ? `Exceeds ${displayFundName} balance in ${fromAcc.name} (${currencySymbol}${formatNumber(fromValidation.fundInAccountBalance)} available).`
                          : fromValidation.exceedsAccountBalance
                            ? `Exceeds ${fromAcc.name} account balance (${currencySymbol}${formatNumber(fromValidation.accountBalance)} available).`
                            : `Exceeds Unallocated balance in ${toAcc?.name} for exchange (${currencySymbol}${formatNumber(unallocInToBank)} available).`}
                      </span>
                    </div>
                  );
                })()}

                <div>
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">Memo (Optional)</label>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. Move to higher APY digital bank"
                    value={transferNote}
                    onChange={(e) => setTransferNote(e.target.value)}
                    className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                  />
                </div>

                <div className="pt-2 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setIsTransactionModalOpen(false)}
                    className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={(() => {
                      const fromAcc = ledger.accounts.find((a) => a.id === transferFromAccountId) || ledger.accounts[0];
                      const toAcc =
                        ledger.accounts.find((a) => a.id === transferToAccountId) ||
                        ledger.accounts.find((a) => a.id !== fromAcc?.id) ||
                        ledger.accounts[0];
                      const tAmt = parseFloat(transferAmount) || 0;
                      const effectiveTransferCategory = resolveDefaultTransferFundForAccount(
                        fromAcc?.id,
                        categoryFunds,
                        unallocatedFund,
                        transferCategory
                      );
                      const isGeneral =
                        effectiveTransferCategory.trim().toLowerCase() === 'general reserves / starting capital';
                      const fromValidation = validateSourceFromBalance(
                        tAmt,
                        fromAcc,
                        effectiveTransferCategory,
                        categoryFunds,
                        unallocatedFund
                      );
                      const unallocInToBank =
                        unallocatedFund?.accounts.find((a) => a.accountId === toAcc?.id)?.amount || 0;
                      const exceedsTargetSwapUnalloc =
                        !isGeneral && swapWithTargetUnallocated && tAmt > unallocInToBank + 0.005;
                      return (
                        !fromAcc ||
                        !fromValidation.isValidAmount ||
                        exceedsTargetSwapUnalloc ||
                        transferFromAccountId === transferToAccountId
                      );
                    })()}
                    className="h-8 sm:h-9 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>Complete Transfer</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal: Full Manage Savings Accounts Overview */}
      {isManageAccountsModalOpen && (
        <div className="fixed inset-0 m-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800 gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  Manage Bank Accounts
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Rename, configure APY, or remove Bank Accounts
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenAddAccount}
                  className="h-8 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsManageAccountsModalOpen(false)}
                  className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto my-2.5 divide-y divide-slate-100 dark:divide-slate-800">
              {ledger.accounts.map((acc) => {
                const txCount = getAccountTransactionCount(acc.id);
                return (
                  <div
                    key={acc.id}
                    className="py-2.5 flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: acc.color }}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-slate-900 dark:text-white text-xs sm:text-sm truncate">
                            {acc.name}
                          </span>
                          {acc.apy !== undefined && acc.apy > 0 && (
                            <span className="text-[10px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
                              {acc.apy}% APY
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] sm:text-[11px] text-slate-400 truncate">
                          {acc.type}
                          {acc.institution ? ` · ${acc.institution}` : ''} &middot; {txCount} entries
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white text-xs sm:text-sm">
                        {currencySymbol}{formatNumber(acc.balance)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleOpenEditAccount(acc)}
                        className="p-1.5 flex items-center justify-center text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
                        title="Edit"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenDeleteAccount(acc)}
                        disabled={ledger.accounts.length <= 1}
                        className="p-1.5 flex items-center justify-center text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <span className="text-slate-400 text-xs">
                {ledger.accounts.length} active accounts
              </span>
              <button
                type="button"
                onClick={() => setIsManageAccountsModalOpen(false)}
                className="h-8 sm:h-9 px-4 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-semibold rounded-xl cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add Account */}
      {isAccountModalOpen && (
        <div className="fixed inset-0 m-0 z-[70] flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Add Bank Account
              </h3>
              <button
                type="button"
                onClick={() => setIsAccountModalOpen(false)}
                className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateAccount} className="mt-3 space-y-2.5 sm:space-y-3">
              <div>
                <div className="flex items-center justify-between h-4 mb-1">
                  <label className="text-slate-700 dark:text-slate-300 font-semibold">
                    Account Name <span className="text-rose-500">*</span>
                  </label>
                </div>
                <input
                  type="text"
                  required
                  placeholder="e.g. Maya Savings, Pag-IBIG MP2, SeaBank"
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Category
                    </label>
                  </div>
                  <CustomSelect
                    value={accType}
                    onChange={(e) => setAccType(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                  >
                    {ACCOUNT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </CustomSelect>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Institution (Optional)
                    </label>
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. Maya Bank, BPI"
                    value={accInstitution}
                    onChange={(e) => setAccInstitution(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Opening Balance ({currencySymbol})
                    </label>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={accBalance}
                    onChange={(e) => setAccBalance(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-slate-900 dark:text-white outline-none"
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Est. APY %
                    </label>
                  </div>
                  <input
                    type="number"
                    step="0.1"
                    placeholder="4.5"
                    value={accApy}
                    onChange={(e) => setAccApy(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-slate-900 dark:text-white outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">
                  Color Tag
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {ACCOUNT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setAccColor(c)}
                      className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full transition-transform cursor-pointer flex items-center justify-center ${
                        accColor === c ? 'scale-110 ring-2 ring-emerald-500 ring-offset-2 dark:ring-offset-slate-900' : ''
                      }`}
                      style={{ backgroundColor: c }}
                    >
                      {accColor === c && <Check className="w-3.5 h-3.5 text-white" />}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2.5 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsAccountModalOpen(false)}
                  className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-8 sm:h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl cursor-pointer shadow-xs"
                >
                  Save Account
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Rename & Edit Account */}
      {isEditAccountModalOpen && editingAccount && (
        <div className="fixed inset-0 m-0 z-[70] flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Edit Bank Account
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsEditAccountModalOpen(false);
                  setEditingAccount(null);
                }}
                className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditAccount} className="mt-3 space-y-2.5 sm:space-y-3">
              <div>
                <div className="flex items-center justify-between h-4 mb-1">
                  <label className="text-slate-700 dark:text-slate-300 font-semibold">
                    Account Name <span className="text-rose-500">*</span>
                  </label>
                </div>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-medium outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Category
                    </label>
                  </div>
                  <CustomSelect
                    value={editType}
                    onChange={(e) => setEditType(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                  >
                    {Array.from(new Set([...ACCOUNT_CATEGORIES, ...(editType ? [editType] : [])])).map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </CustomSelect>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Institution
                    </label>
                  </div>
                  <input
                    type="text"
                    value={editInstitution}
                    onChange={(e) => setEditInstitution(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Current Balance ({currencySymbol})
                    </label>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    value={editBalance}
                    onChange={(e) => setEditBalance(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-slate-900 dark:text-white outline-none"
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Est. APY %
                    </label>
                  </div>
                  <input
                    type="number"
                    step="0.1"
                    value={editApy}
                    onChange={(e) => setEditApy(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-slate-900 dark:text-white outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1.5">
                  Color Tag
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {ACCOUNT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setEditColor(c)}
                      className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full transition-transform cursor-pointer flex items-center justify-center ${
                        editColor === c ? 'scale-110 ring-2 ring-emerald-500 ring-offset-2 dark:ring-offset-slate-900' : ''
                      }`}
                      style={{ backgroundColor: c }}
                    >
                      {editColor === c && <Check className="w-3.5 h-3.5 text-white" />}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2.5 flex justify-between items-center border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditAccountModalOpen(false);
                    handleOpenDeleteAccount(editingAccount);
                  }}
                  disabled={ledger.accounts.length <= 1}
                  className="h-8 sm:h-9 px-2 text-rose-600 hover:text-rose-700 dark:text-rose-400 font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditAccountModalOpen(false);
                      setEditingAccount(null);
                    }}
                    className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="h-8 sm:h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl cursor-pointer shadow-xs"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Delete Account Confirmation & Reassignment */}
      {isDeleteAccountModalOpen && deletingAccount && (
        <div className="fixed inset-0 m-0 z-[80] flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-bold text-sm sm:text-base">
                <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                <h3>Delete Bank Account</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsDeleteAccountModalOpen(false);
                  setDeletingAccount(null);
                }}
                className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            <div className="mt-3 space-y-3">
              <p className="text-slate-700 dark:text-slate-300">
                Delete <strong>&quot;{deletingAccount.name}&quot;</strong> ({currencySymbol}{formatNumber(deletingAccount.balance)})?
              </p>

              <div>
                <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                  Transfer Balance &amp; History To:
                </label>
                <AccountSelectDropdown
                  value={reassignAccountId}
                  onChange={setReassignAccountId}
                  accounts={ledger.accounts.filter((a) => a.id !== deletingAccount.id)}
                  currencySymbol={currencySymbol}
                  showBalance={true}
                />
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setIsDeleteAccountModalOpen(false);
                    setDeletingAccount(null);
                  }}
                  className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteAccount}
                  className="h-8 sm:h-9 px-4 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl cursor-pointer shadow-xs flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Account</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Reallocate Category Funds */}
      {isReallocateModalOpen && (
        <div className="fixed inset-0 m-0 z-[80] flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800 gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  Reallocate Goal Funds
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Move balances between Goal Funds without changing Bank Account totals
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsReallocateModalOpen(false)}
                className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            {/* Quick Mode Switcher: Change Goal Fund vs Move Physical Bank Account */}
            {ledger.accounts.length > 1 && (
              <div className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl mt-2.5 text-[11px] font-semibold">
                <button
                  type="button"
                  className="h-8 rounded-lg bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>Change Goal Fund</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const parsedAmt = parseFloat(reallocateAmount);
                    setIsReallocateModalOpen(false);
                    handleOpenTransactionModal(
                      'transfer',
                      reallocateAccountId || ledger.accounts[0]?.id,
                      reallocateFromCategory,
                      !isNaN(parsedAmt) && parsedAmt > 0 ? parsedAmt : undefined
                    );
                  }}
                  className="h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-white/60 dark:hover:bg-slate-900/60 flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>Move Bank Account</span>
                </button>
              </div>
            )}

            <form onSubmit={handleRecordReallocation} className="mt-3 space-y-2.5 sm:space-y-3">
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] items-end gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                        From Goal Fund (Source)
                      </label>
                    </div>
                    <CustomSelect
                      value={reallocateFromCategory}
                      onChange={(e) => {
                        const nextFrom = e.target.value;
                        setReallocateFromCategory(nextFrom);
                        if (reallocateToCategory === nextFrom) {
                          const fallbackTarget = categoryFunds.find((f) => f.name !== nextFrom);
                          setReallocateToCategory(
                            fallbackTarget
                              ? fallbackTarget.name
                              : nextFrom !== 'General Reserves / Starting Capital'
                                ? 'General Reserves / Starting Capital'
                                : '__custom__'
                          );
                        }
                        const { accountId: nextAccId, amountStr: nextAmtStr } =
                          resolveSourceFundAccountAndAmount(nextFrom);
                        setReallocateAccountId(nextAccId);
                        setReallocateAmount(nextAmtStr);
                      }}
                      className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                    >
                      {!categoryFunds.some((f) => f.id === 'fund-general-unallocated') && (
                        <option value="General Reserves / Starting Capital">
                          General Reserves / Starting Capital ({currencySymbol}0)
                        </option>
                      )}
                      {categoryFunds.map((f) => (
                        <option key={f.id} value={f.name}>
                          {f.name} ({currencySymbol}{formatNumber(f.currentBalance)})
                        </option>
                      ))}
                      {allKnownGoalFundNames
                        .filter(
                          (cat) =>
                            !categoryFunds.some((f) => f.name.toLowerCase() === cat.toLowerCase())
                        )
                        .map((cat) => (
                          <option key={`from-extra-${cat}`} value={cat}>
                            {cat} ({currencySymbol}0)
                          </option>
                        ))}
                      {reallocateFromCategory &&
                        reallocateFromCategory !== 'General Reserves / Starting Capital' &&
                        !categoryFunds.some((f) => f.name === reallocateFromCategory) &&
                        !allKnownGoalFundNames.some(
                          (cat) => cat.toLowerCase() === reallocateFromCategory.toLowerCase()
                        ) && (
                          <option value={reallocateFromCategory}>
                            {reallocateFromCategory} ({currencySymbol}0)
                          </option>
                        )}
                    </CustomSelect>
                  </div>

                  <div className="flex justify-center sm:pb-0.5">
                    <button
                      type="button"
                      onClick={handleSwapReallocateFunds}
                      disabled={!reallocateToCategory || reallocateToCategory === '__custom__'}
                      title="Switch From Fund and To Fund"
                      className="h-8 px-2.5 sm:px-2 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/70 text-indigo-600 dark:text-indigo-400 border border-indigo-200/80 dark:border-indigo-800/80 rounded-xl flex items-center justify-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span className="sm:hidden">Switch Direction</span>
                    </button>
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                        To Goal Fund (Target)
                      </label>
                    </div>
                    <CustomSelect
                      value={reallocateToCategory}
                      onChange={(e) => setReallocateToCategory(e.target.value)}
                      className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                    >
                      <option value="">-- Select Target --</option>
                      {reallocateFromCategory !== 'General Reserves / Starting Capital' &&
                        !categoryFunds.some((f) => f.id === 'fund-general-unallocated') && (
                          <option value="General Reserves / Starting Capital">
                            General Reserves / Starting Capital ({currencySymbol}0)
                          </option>
                        )}
                      {categoryFunds
                        .filter((f) => f.name !== reallocateFromCategory)
                        .map((f) => (
                          <option key={f.id} value={f.name}>
                            {f.name} ({currencySymbol}{formatNumber(f.currentBalance)})
                          </option>
                        ))}
                      {allKnownGoalFundNames
                        .filter(
                          (cat) =>
                            cat !== reallocateFromCategory &&
                            !categoryFunds.some((f) => f.name.toLowerCase() === cat.toLowerCase())
                        )
                        .map((cat) => (
                          <option key={`custom-${cat}`} value={cat}>
                            {cat} ({currencySymbol}0)
                          </option>
                        ))}
                      <option value="__custom__">+ New Goal Fund...</option>
                    </CustomSelect>
                  </div>
                </div>
              </div>

              {reallocateToCategory === '__custom__' && (
                <input
                  type="text"
                  required
                  placeholder="Enter new fund name (e.g. House Downpayment)"
                  value={reallocateCustomCategory}
                  onChange={(e) => setReallocateCustomCategory(e.target.value)}
                  className="w-full h-8 sm:h-9 px-2.5 bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-300 dark:border-indigo-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                />
              )}

              {(() => {
                const isFromUnallocated =
                  reallocateFromCategory.trim().toLowerCase() === 'general reserves / starting capital';
                const sourceFundObj = isFromUnallocated
                  ? unallocatedFund
                  : categoryFunds.find((f) => f.name === reallocateFromCategory);
                const holdingAccounts = getHoldingAccountsForReallocateFund(
                  reallocateFromCategory,
                  ledger.accounts,
                  categoryFunds,
                  unallocatedFund
                );
                const singleHoldingAcc =
                  holdingAccounts.length === 1
                    ? holdingAccounts[0]
                    : reallocateAccountId
                    ? ledger.accounts.find((a) => a.id === reallocateAccountId)
                    : undefined;
                const singleHeldAmount = singleHoldingAcc
                  ? sourceFundObj?.accounts.find((a) => a.accountId === singleHoldingAcc.id)?.amount || 0
                  : sourceFundObj?.currentBalance || 0;

                return (
                  <div>
                    <div className="flex items-center justify-between gap-2 h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                        Bank Account Holding This Fund
                      </label>
                      {ledger.accounts.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => {
                            const parsedAmt = parseFloat(reallocateAmount);
                            setIsReallocateModalOpen(false);
                            handleOpenTransactionModal(
                              'transfer',
                              singleHoldingAcc?.id || reallocateAccountId || ledger.accounts[0]?.id,
                              reallocateFromCategory,
                              !isNaN(parsedAmt) && parsedAmt > 0 ? parsedAmt : singleHeldAmount
                            );
                          }}
                          className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 cursor-pointer"
                        >
                          Move to another Bank Account &rarr;
                        </button>
                      ) : holdingAccounts.length === 1 ? (
                        <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 shrink-0">
                          Locked to holding account
                        </span>
                      ) : null}
                    </div>
                    {holdingAccounts.length <= 1 ? (
                      <div
                        className="w-full h-8 sm:h-9 px-2.5 bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-xl flex items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-not-allowed select-none"
                        title="Reallocation moves funds between Goal Funds inside the same Bank Account. Use Transfer to move money between different Bank Accounts."
                      >
                        {singleHoldingAcc ? (
                          <span className="flex items-center gap-1.5 min-w-0 truncate">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: singleHoldingAcc.color || '#10b981' }}
                            />
                            <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {singleHoldingAcc.name}
                            </span>
                            <span className="text-[9px] sm:text-[10px] font-normal text-slate-400 dark:text-slate-500 shrink-0">
                              · {singleHoldingAcc.type}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400 truncate">
                              ({currencySymbol}{formatNumber(singleHoldingAcc.balance)} · In{' '}
                              {isFromUnallocated ? 'Unallocated' : reallocateFromCategory}:{' '}
                              {currencySymbol}{formatNumber(singleHeldAmount)})
                            </span>
                          </span>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400 truncate">
                            All / Unspecified Account (In{' '}
                            {isFromUnallocated ? 'Unallocated' : reallocateFromCategory}:{' '}
                            {currencySymbol}{formatNumber(singleHeldAmount)})
                          </span>
                        )}
                      </div>
                    ) : (
                      <AccountSelectDropdown
                        value={reallocateAccountId}
                        onChange={(nextAccId) => {
                          const { accountId: resolvedId, amountStr: nextAmtStr } =
                            resolveSourceFundAccountAndAmount(reallocateFromCategory, nextAccId);
                          setReallocateAccountId(resolvedId);
                          setReallocateAmount(nextAmtStr);
                        }}
                        accounts={holdingAccounts}
                        currencySymbol={currencySymbol}
                        getAccountLabelSuffix={(acc) => {
                          const heldInAcc =
                            sourceFundObj?.accounts.find((a) => a.accountId === acc.id)?.amount || 0;
                          return ` (${currencySymbol}${formatNumber(acc.balance)} · In ${
                            isFromUnallocated ? 'Unallocated' : reallocateFromCategory
                          }: ${currencySymbol}${formatNumber(heldInAcc)})`;
                        }}
                      />
                    )}
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-1 h-4 mb-1">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                      Amount ({currencySymbol})
                    </label>
                    {(() => {
                      const sourceFund =
                        reallocateFromCategory.trim().toLowerCase() === 'general reserves / starting capital'
                          ? unallocatedFund
                          : categoryFunds.find((f) => f.name === reallocateFromCategory);
                      const accSlice = reallocateAccountId
                        ? sourceFund?.accounts.find((a) => a.accountId === reallocateAccountId)
                        : undefined;
                      const maxAvail = accSlice && accSlice.amount > 0 ? accSlice.amount : sourceFund?.currentBalance || 0;
                      if (maxAvail <= 0) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => setReallocateAmount(String(maxAvail))}
                          className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer shrink-0 leading-none"
                        >
                          Max ({currencySymbol}{formatNumber(maxAvail)})
                        </button>
                      );
                    })()}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    placeholder="0.00"
                    value={reallocateAmount}
                    onChange={(e) => setReallocateAmount(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-xs sm:text-sm text-slate-900 dark:text-white outline-none"
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                      Date
                    </label>
                  </div>
                  <div className="flex items-center w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                    <input
                      type="date"
                      required
                      value={reallocateDate}
                      onChange={(e) => setReallocateDate(e.target.value)}
                      className="w-full max-w-full min-w-0 h-full bg-transparent border-0 p-0 m-0 text-[11px] sm:text-xs font-mono text-slate-900 dark:text-white outline-none appearance-none"
                    />
                  </div>
                </div>
              </div>

              {(() => {
                const rAmt = parseFloat(reallocateAmount) || 0;
                const sourceFund =
                  reallocateFromCategory.trim().toLowerCase() === 'general reserves / starting capital'
                    ? unallocatedFund
                    : categoryFunds.find((f) => f.name === reallocateFromCategory);
                const accSlice = reallocateAccountId
                  ? sourceFund?.accounts.find((a) => a.accountId === reallocateAccountId)
                  : undefined;
                const maxAvail =
                  accSlice && accSlice.amount > 0 ? accSlice.amount : sourceFund?.currentBalance || 0;
                if (rAmt <= 0 || rAmt <= roundCurrency(maxAvail) + 0.005) return null;
                return (
                  <div className="p-2 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>
                      Exceeds available balance ({currencySymbol}{formatNumber(maxAvail)}).
                    </span>
                  </div>
                );
              })()}

              {/* Live Before -> After Reallocation Preview */}
              {(() => {
                const rAmt = parseFloat(reallocateAmount) || 0;
                const isFromGeneral =
                  reallocateFromCategory.trim().toLowerCase() === 'general reserves / starting capital';
                const fromObj = isFromGeneral
                  ? unallocatedFund
                  : categoryFunds.find((f) => f.name === reallocateFromCategory);
                const fromBefore = fromObj?.currentBalance || 0;
                const fromAfter = Math.max(0, fromBefore - rAmt);

                const resolvedToName =
                  reallocateToCategory === '__custom__'
                    ? reallocateCustomCategory.trim() || 'New Fund'
                    : reallocateToCategory || 'Select Target';
                const isToGeneral =
                  resolvedToName.trim().toLowerCase() === 'general reserves / starting capital';
                const toObj = isToGeneral
                  ? unallocatedFund
                  : categoryFunds.find((f) => f.name === resolvedToName);
                const toBefore = toObj?.currentBalance || 0;
                const toAfter = toBefore + rAmt;

                return (
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400 truncate">
                        From: <strong className="text-slate-800 dark:text-slate-200">{reallocateFromCategory}</strong>
                      </span>
                      <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                        {currencySymbol}{formatNumber(fromBefore)} &rarr;{' '}
                        <strong className="text-rose-600 dark:text-rose-400">
                          {currencySymbol}{formatNumber(fromAfter)}
                        </strong>
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400 truncate">
                        To: <strong className="text-slate-800 dark:text-slate-200">{resolvedToName}</strong>
                      </span>
                      <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                        {currencySymbol}{formatNumber(toBefore)} &rarr;{' '}
                        <strong className="text-emerald-600 dark:text-emerald-400">
                          {currencySymbol}{formatNumber(toAfter)}
                        </strong>
                      </span>
                    </div>
                  </div>
                );
              })()}

              <div>
                <div className="flex items-center justify-between h-4 mb-1">
                  <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                    Note (Optional)
                  </label>
                </div>
                <input
                  type="text"
                  placeholder="e.g. Earmark opening balance for Emergency Fund"
                  value={reallocateNote}
                  onChange={(e) => setReallocateNote(e.target.value)}
                  className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsReallocateModalOpen(false)}
                  className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={(() => {
                    const rAmt = parseFloat(reallocateAmount) || 0;
                    const sourceFund =
                      reallocateFromCategory.trim().toLowerCase() === 'general reserves / starting capital'
                        ? unallocatedFund
                        : categoryFunds.find((f) => f.name === reallocateFromCategory);
                    const accSlice = reallocateAccountId
                      ? sourceFund?.accounts.find((a) => a.accountId === reallocateAccountId)
                      : undefined;
                    const maxAvail =
                      accSlice && accSlice.amount > 0 ? accSlice.amount : sourceFund?.currentBalance || 0;
                    return (
                      !reallocateToCategory ||
                      reallocateToCategory === reallocateFromCategory ||
                      (reallocateToCategory === '__custom__' && !reallocateCustomCategory.trim()) ||
                      rAmt <= 0 ||
                      rAmt > roundCurrency(maxAvail) + 0.005
                    );
                  })()}
                  className="h-8 sm:h-9 px-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold rounded-xl cursor-pointer shadow-xs"
                >
                  Confirm Reallocation
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Ledger Transaction */}
      {editingTx && (
        <div className="fixed inset-0 m-0 z-[80] flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Edit Ledger Entry
              </h3>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEditTx} className="mt-3 space-y-2.5 sm:space-y-3">
              {editingTx.source === 'transfer' ? (
                <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                        From Bank Account
                      </label>
                    </div>
                    <AccountSelectDropdown
                      value={editTxAccountId}
                      onChange={(newFrom) => {
                        setEditTxAccountId(newFrom);
                        if (newFrom === editTxToAccountId) {
                          const other = ledger.accounts.find((a) => a.id !== newFrom);
                          if (other) setEditTxToAccountId(other.id);
                        }
                      }}
                      accounts={ledger.accounts}
                      currencySymbol={currencySymbol}
                      showBalance={true}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                        To Bank Account
                      </label>
                    </div>
                    <AccountSelectDropdown
                      value={editTxToAccountId}
                      onChange={setEditTxToAccountId}
                      accounts={ledger.accounts.filter((a) => a.id !== editTxAccountId)}
                      currencySymbol={currencySymbol}
                      showBalance={true}
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold">
                      Bank Account
                    </label>
                  </div>
                  <AccountSelectDropdown
                    value={editTxAccountId}
                    onChange={setEditTxAccountId}
                    accounts={ledger.accounts}
                    currencySymbol={currencySymbol}
                    showBalance={true}
                  />
                </div>
              )}
              {editingTx.source === 'reallocation' && (
                <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                        From Goal Fund
                      </label>
                    </div>
                    <CustomSelect
                      value={editTxCategory}
                      onChange={(e) => setEditTxCategory(e.target.value)}
                      className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                    >
                      <option value="">General Reserves / Starting Capital</option>
                      {Array.from(
                        new Set([
                          ...allKnownGoalFundNames,
                          ...(editingTx.category &&
                          editingTx.category.trim().toLowerCase() !== 'general reserves / starting capital'
                            ? [editingTx.category]
                            : []),
                        ])
                      ).map((cat) => (
                        <option key={`edit-from-${cat}`} value={cat}>
                          {cat}
                        </option>
                      ))}
                      <option value="__custom__">+ New Goal Fund...</option>
                    </CustomSelect>
                    {editTxCategory === '__custom__' && (
                      <input
                        type="text"
                        required
                        placeholder="Enter source fund name..."
                        value={editTxCustomCategory}
                        onChange={(e) => setEditTxCustomCategory(e.target.value)}
                        className="mt-2 w-full h-8 sm:h-9 px-2.5 bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-700 rounded-xl text-slate-900 dark:text-white font-medium outline-none"
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center justify-between h-4 mb-1">
                      <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                        To Goal Fund
                      </label>
                    </div>
                    <CustomSelect
                      value={editTxToCategory}
                      onChange={(e) => setEditTxToCategory(e.target.value)}
                      className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                    >
                      <option value="">General Reserves / Starting Capital</option>
                      {Array.from(
                        new Set([
                          ...allKnownGoalFundNames,
                          ...(editingTx.toCategory &&
                          editingTx.toCategory.trim().toLowerCase() !== 'general reserves / starting capital'
                            ? [editingTx.toCategory]
                            : []),
                        ])
                      ).map((cat) => (
                        <option key={`edit-to-${cat}`} value={cat}>
                          {cat}
                        </option>
                      ))}
                      <option value="__custom__">+ New Goal Fund...</option>
                    </CustomSelect>
                    {editTxToCategory === '__custom__' && (
                      <input
                        type="text"
                        required
                        placeholder="Enter target fund name..."
                        value={editTxCustomToCategory}
                        onChange={(e) => setEditTxCustomToCategory(e.target.value)}
                        className="mt-2 w-full h-8 sm:h-9 px-2.5 bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-300 dark:border-indigo-700 rounded-xl text-slate-900 dark:text-white font-medium outline-none"
                      />
                    )}
                  </div>
                </div>
              )}
              {editingTx.source !== 'reallocation' && (
                <div>
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold">
                      {editingTx.source === 'transfer'
                        ? 'Goal Fund Moved (Same Fund, Physical Bank Transfer)'
                        : 'Goal Fund'}
                    </label>
                  </div>
                  <CustomSelect
                    value={editTxCategory}
                    onChange={(e) => setEditTxCategory(e.target.value)}
                    className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                  >
                    <option value="">General Reserves / Starting Capital (Unallocated)</option>
                    {Array.from(
                      new Set([
                        ...allKnownGoalFundNames,
                        ...(editingTx.category &&
                        editingTx.category.trim().toLowerCase() !== 'general reserves / starting capital'
                          ? [editingTx.category]
                          : []),
                      ])
                    ).map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                    <option value="__custom__">+ New Goal Fund...</option>
                  </CustomSelect>
                  {editTxCategory === '__custom__' && (
                    <input
                      type="text"
                      required
                      placeholder="Enter new fund name..."
                      value={editTxCustomCategory}
                      onChange={(e) => setEditTxCustomCategory(e.target.value)}
                      className="mt-2 w-full h-8 sm:h-9 px-2.5 bg-emerald-50/50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-700 rounded-xl text-slate-900 dark:text-white font-medium outline-none"
                    />
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                      Amount ({currencySymbol})
                    </label>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={editTxAmount}
                    onChange={(e) => setEditTxAmount(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-xs sm:text-sm text-slate-900 dark:text-white outline-none"
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-600 dark:text-slate-300 font-semibold truncate">
                      Date
                    </label>
                  </div>
                  <div className="flex items-center w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                    <input
                      type="date"
                      required
                      value={editTxDate}
                      onChange={(e) => setEditTxDate(e.target.value)}
                      className="w-full max-w-full min-w-0 h-full bg-transparent border-0 p-0 m-0 text-[11px] sm:text-xs font-mono text-slate-900 dark:text-white outline-none appearance-none"
                    />
                  </div>
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between h-4 mb-1">
                  <label className="text-slate-600 dark:text-slate-300 font-semibold">
                    Note
                  </label>
                </div>
                <input
                  type="text"
                  value={editTxNote}
                  onChange={(e) => setEditTxNote(e.target.value)}
                  className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                />
              </div>
              {(() => {
                const amt = parseFloat(editTxAmount) || 0;
                const targetAcc =
                  ledger.accounts.find((a) => a.id === editTxAccountId) || ledger.accounts[0];
                const resolvedFrom =
                  (editTxCategory === '__custom__' ? editTxCustomCategory.trim() : editTxCategory.trim()) ||
                  'General Reserves / Starting Capital';
                if (editingTx.source === 'reallocation') {
                  const resolvedTo =
                    (editTxToCategory === '__custom__' ? editTxCustomToCategory.trim() : editTxToCategory.trim()) ||
                    'General Reserves / Starting Capital';
                  if (resolvedFrom.toLowerCase() === resolvedTo.toLowerCase()) {
                    return (
                      <div className="p-2 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                        <span>Source and destination Goal Funds must be different.</span>
                      </div>
                    );
                  }
                }
                if (
                  amt > 0 &&
                  (editingTx.source === 'transfer' ||
                    editingTx.source === 'withdrawal' ||
                    editingTx.source === 'reallocation')
                ) {
                  const oldCat = (editingTx.category || 'General Reserves / Starting Capital').trim();
                  const sameAcc = Boolean(targetAcc && targetAcc.id === editingTx.accountId);
                  const sameFundInAcc =
                    sameAcc && resolvedFrom.toLowerCase() === oldCat.toLowerCase();
                  const priorAccRefund =
                    editingTx.source !== 'reallocation' && sameAcc ? editingTx.amount : 0;
                  const priorFundRefund = sameFundInAcc ? editingTx.amount : 0;
                  const fromCheck = validateSourceFromBalance(
                    amt,
                    targetAcc,
                    resolvedFrom,
                    categoryFunds,
                    unallocatedFund,
                    editingTx.source === 'reallocation' ? priorFundRefund : priorAccRefund,
                    priorFundRefund
                  );
                  if (fromCheck.exceedsFundInAccount || (editingTx.source !== 'reallocation' && fromCheck.exceedsAccountBalance)) {
                    const displayFund =
                      resolvedFrom.toLowerCase() === 'general reserves / starting capital'
                        ? 'General Reserves (Unallocated)'
                        : resolvedFrom;
                    return (
                      <div className="p-2 bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                        <span>
                          {fromCheck.exceedsFundInAccount
                            ? `Exceeds ${displayFund} balance in ${targetAcc?.name || 'source account'} (${currencySymbol}${formatNumber(fromCheck.fundInAccountBalance)} available).`
                            : `Exceeds ${targetAcc?.name || 'source'} account balance (${currencySymbol}${formatNumber(fromCheck.accountBalance)} available).`}
                        </span>
                      </div>
                    );
                  }
                }
                return null;
              })()}
              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingTx(null)}
                  className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={(() => {
                    const amt = parseFloat(editTxAmount);
                    if (isNaN(amt) || amt <= 0) return true;
                    if (editingTx.source === 'transfer' && editTxAccountId === editTxToAccountId) {
                      return true;
                    }
                    const targetAcc =
                      ledger.accounts.find((a) => a.id === editTxAccountId) || ledger.accounts[0];
                    const resolvedFrom =
                      (editTxCategory === '__custom__' ? editTxCustomCategory.trim() : editTxCategory.trim()) ||
                      'General Reserves / Starting Capital';
                    if (editingTx.source === 'reallocation') {
                      const resolvedTo =
                        (editTxToCategory === '__custom__' ? editTxCustomToCategory.trim() : editTxToCategory.trim()) ||
                        'General Reserves / Starting Capital';
                      if (resolvedFrom.toLowerCase() === resolvedTo.toLowerCase()) return true;
                    }
                    if (
                      editingTx.source === 'transfer' ||
                      editingTx.source === 'withdrawal' ||
                      editingTx.source === 'reallocation'
                    ) {
                      const oldCat = (editingTx.category || 'General Reserves / Starting Capital').trim();
                      const sameAcc = Boolean(targetAcc && targetAcc.id === editingTx.accountId);
                      const sameFundInAcc =
                        sameAcc && resolvedFrom.toLowerCase() === oldCat.toLowerCase();
                      const priorAccRefund =
                        editingTx.source !== 'reallocation' && sameAcc ? editingTx.amount : 0;
                      const priorFundRefund = sameFundInAcc ? editingTx.amount : 0;
                      const fromCheck = validateSourceFromBalance(
                        amt,
                        targetAcc,
                        resolvedFrom,
                        categoryFunds,
                        unallocatedFund,
                        editingTx.source === 'reallocation' ? priorFundRefund : priorAccRefund,
                        priorFundRefund
                      );
                      if (editingTx.source === 'reallocation') {
                        if (fromCheck.exceedsFundInAccount) return true;
                      } else if (!fromCheck.isValidAmount) {
                        return true;
                      }
                    }
                    return false;
                  })()}
                  className="h-8 sm:h-9 px-4 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold rounded-xl cursor-pointer shadow-xs"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Manage All Sinking Funds Overview */}
      {isManageFundsModalOpen && (
        <div className="fixed inset-0 m-0 z-[75] flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800 gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  Manage Goal Funds
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Rename, merge redundant Goal Funds, or adjust monthly targets
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsManageFundsModalOpen(false)}
                className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto my-2.5 divide-y divide-slate-100 dark:divide-slate-800">
              {unallocatedFund && (
                <div className="py-2.5 flex items-center justify-between gap-2.5 bg-slate-50/70 dark:bg-slate-800/40 px-2 rounded-xl mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: unallocatedFund.color }}
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                        General Reserves / Starting Capital (Unallocated)
                      </div>
                      <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono tabular-nums">
                        {currencySymbol}{formatNumber(unallocatedFund.currentBalance)} · System Unallocated Cash Pool
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setIsManageFundsModalOpen(false);
                        setDepositType('manual_deposit');
                        setDepositCategory('');
                        setDepositNote('');
                        const firstAcc = unallocatedFund.accounts[0];
                        handleOpenTransactionModal('deposit', firstAcc ? firstAcc.accountId : undefined);
                      }}
                      className="h-8 px-2.5 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 rounded-lg font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <span>+ Deposit</span>
                    </button>
                  </div>
                </div>
              )}
              {categoryFunds.filter((f) => f.id !== 'fund-general-unallocated').length === 0 ? (
                <div className="p-6 text-center text-slate-400">
                  No named Goal Funds yet. Allocate or deposit into a Goal Fund to create one.
                </div>
              ) : (
                categoryFunds
                  .filter((f) => f.id !== 'fund-general-unallocated')
                  .map((fund) => (
                    <div
                      key={fund.id}
                      className="py-2.5 flex items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: fund.color }}
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                            {fund.name}
                          </div>
                          <div className="text-[10px] sm:text-[11px] text-slate-400 truncate font-mono tabular-nums">
                            {currencySymbol}{formatNumber(fund.currentBalance)}
                            {fund.plannedAnnualTarget && fund.plannedAnnualTarget > 0
                              ? ` · Target: ${currencySymbol}${formatNumber(fund.plannedAnnualTarget)}/yr`
                              : ' · Open Reserve'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFund(fund);
                            setEditFundName(fund.name);
                            setEditFundCategory(normalizeSavingCategoryGroup(fund.name, fund.category));
                            setEditFundMergeTarget('');
                            setEditFundMonthlyTarget(
                              fund.plannedAnnualTarget ? String(Math.round(fund.plannedAnnualTarget / 12)) : '0'
                            );
                          }}
                          className="h-8 px-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-lg font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeletingFund(fund);
                            setDeleteFundReassignTo('General Reserves / Starting Capital');
                          }}
                          className="p-1.5 flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg cursor-pointer transition-colors"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>

            <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setIsManageFundsModalOpen(false)}
                className="h-8 sm:h-9 px-4 bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-semibold rounded-xl cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Edit / Rename / Merge Sinking Fund */}
      {editingFund && (
        <div className="fixed inset-0 m-0 z-[85] flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800 gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  Edit or Merge Goal Fund
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Configure &quot;{editingFund.name}&quot;
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingFund(null)}
                className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const finalName = editFundMergeTarget ? editFundMergeTarget.trim() : editFundName.trim();
                if (!finalName || !onRenameOrMergeFund) return;
                const monthlyNum = parseFloat(editFundMonthlyTarget);
                onRenameOrMergeFund(
                  editingFund.name,
                  finalName,
                  !isNaN(monthlyNum) && monthlyNum >= 0 ? monthlyNum : undefined,
                  editFundCategory
                );
                setEditingFund(null);
              }}
              className="mt-3 space-y-2.5 sm:space-y-3"
            >
              <div>
                <div className="flex items-center justify-between h-4 mb-1">
                  <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                    Merge Into Existing Fund (Optional)
                  </label>
                </div>
                <CustomSelect
                  value={editFundMergeTarget}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditFundMergeTarget(val);
                    if (val) {
                      setEditFundName(val);
                      const targetFundObj = categoryFunds.find((f) => f.name === val);
                      if (targetFundObj?.category) {
                        setEditFundCategory(targetFundObj.category);
                      }
                      if (targetFundObj?.plannedAnnualTarget && (!editFundMonthlyTarget || editFundMonthlyTarget === '0')) {
                        setEditFundMonthlyTarget(String(Math.round(targetFundObj.plannedAnnualTarget / 12)));
                      }
                    } else {
                      setEditFundName(editingFund.name);
                      setEditFundCategory(normalizeSavingCategoryGroup(editingFund.name, editingFund.category));
                    }
                  }}
                  className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                >
                  <option value="">-- Keep Separate (Rename Only) --</option>
                  {categoryFunds
                    .filter((f) => f.id !== 'fund-general-unallocated' && f.id !== editingFund.id)
                    .map((f) => (
                      <option key={f.id} value={f.name}>
                        Merge into &quot;{f.name}&quot; ({currencySymbol}{formatNumber(f.currentBalance)})
                      </option>
                    ))}
                  {allKnownGoalFundNames
                    .filter(
                      (cat) =>
                        cat.toLowerCase() !== editingFund.name.toLowerCase() &&
                        !categoryFunds.some((f) => f.name.toLowerCase() === cat.toLowerCase())
                    )
                    .map((cat) => (
                      <option key={`merge-extra-${cat}`} value={cat}>
                        Merge into &quot;{cat}&quot; ({currencySymbol}0)
                      </option>
                    ))}
                </CustomSelect>
              </div>

              {!editFundMergeTarget && (
                <div>
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold">
                      Fund Name <span className="text-rose-500">*</span>
                    </label>
                  </div>
                  <input
                    type="text"
                    required
                    value={editFundName}
                    onChange={(e) => setEditFundName(e.target.value)}
                    className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Category Group
                    </label>
                  </div>
                  <CustomSelect
                    value={editFundCategory}
                    onChange={(e) => setEditFundCategory(e.target.value)}
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                  >
                    {Array.from(
                      new Set([
                        ...SAVING_CATEGORIES,
                        ...(budget?.customCategories?.saving || []),
                        editFundCategory || 'Short-Term & General Savings',
                      ])
                    )
                      .filter((cat) => cat && cat !== 'Savings / Envelope')
                      .map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                  </CustomSelect>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center justify-between h-4 mb-1">
                    <label className="text-slate-700 dark:text-slate-300 font-semibold truncate">
                      Target ({currencySymbol}/mo)
                    </label>
                  </div>
                  <input
                    type="number"
                    step="100"
                    min="0"
                    value={editFundMonthlyTarget}
                    onChange={(e) => setEditFundMonthlyTarget(e.target.value)}
                    placeholder="0"
                    className="w-full min-w-0 h-8 sm:h-9 px-2 sm:px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono tabular-nums text-[11px] sm:text-xs text-slate-900 dark:text-white outline-none"
                  />
                </div>
              </div>
              <p className="text-[10px] text-slate-400">
                Annual Target: <strong>{currencySymbol}{formatNumber((parseFloat(editFundMonthlyTarget) || 0) * 12)}/yr</strong>
              </p>

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingFund(null)}
                  className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-8 sm:h-9 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-xl cursor-pointer shadow-xs"
                >
                  {editFundMergeTarget ? 'Merge Fund' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Delete / Remove Sinking Fund */}
      {deletingFund && (
        <div className="fixed inset-0 m-0 z-[85] flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl p-3.5 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs">
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-bold text-sm sm:text-base">
                <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                <h3>Remove Goal Fund</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeletingFund(null)}
                className="p-1.5 flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            <div className="mt-3 space-y-3">
              <p className="text-slate-700 dark:text-slate-300">
                Remove <strong>&quot;{deletingFund.name}&quot;</strong> ({currencySymbol}{formatNumber(deletingFund.currentBalance)})?
              </p>

              {(deletingFund.currentBalance > 0 || deletingFund.transactionCount > 0) && (
                <div>
                  <label className="block text-slate-700 dark:text-slate-300 font-semibold mb-1">
                    Reassign Balance &amp; Entries To:
                  </label>
                  <CustomSelect
                    value={deleteFundReassignTo}
                    onChange={(e) => setDeleteFundReassignTo(e.target.value)}
                    className="w-full h-8 sm:h-9 px-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] sm:text-xs font-medium text-slate-900 dark:text-white outline-none"
                  >
                    <option value="General Reserves / Starting Capital">
                      General Reserves / Starting Capital (Unallocated)
                    </option>
                    {categoryFunds
                      .filter((f) => f.id !== 'fund-general-unallocated' && f.id !== deletingFund.id)
                      .map((f) => (
                        <option key={f.id} value={f.name}>
                          {f.name} ({currencySymbol}{formatNumber(f.currentBalance)})
                        </option>
                      ))}
                  </CustomSelect>
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDeletingFund(null)}
                  className="h-8 sm:h-9 px-3.5 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onDeleteFund) {
                      onDeleteFund(deletingFund.name, deleteFundReassignTo);
                    }
                    setDeletingFund(null);
                  }}
                  className="h-8 sm:h-9 px-4 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl cursor-pointer shadow-xs flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove Fund</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
