import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Search,
  X,
  ArrowUpDown,
  RotateCcw,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  YearBudgetData,
  SavingsLedgerData,
  EntryFrequency,
} from '../types/finance';
import { FinanceStorageService } from '../services/storageService';
import { MONTH_NAMES, BIWEEKLY_PERIODS } from '../services/sampleData';
import {
  buildOverallExpenseReport,
  buildExpenseReportCsv,
  formatCurrency,
  roundCurrency,
  ExpenseReportTimeframe,
  ExpenseReportSourceFilter,
  UnifiedExpenseSourceType,
} from '../utils/budgetCalculations';

interface ReportsViewProps {
  budget: YearBudgetData;
  ledger: SavingsLedgerData;
  availableYears: number[];
  frequency: EntryFrequency;
  currencySymbol?: string;
  onNavigateToBudget?: () => void;
  onNavigateToSavings?: () => void;
}

type RankingMode = 'items' | 'categories' | 'single';
type SortKey = 'amount_desc' | 'amount_asc' | 'date_desc' | 'date_asc' | 'category' | 'account';

const SOURCE_LABELS: Record<UnifiedExpenseSourceType, string> = {
  budget_expense: 'Budget Sheet',
  budget_loan: 'Budget Loan',
  bank_withdrawal: 'Bank Withdrawal',
  bank_loan: 'Bank Loan',
};

export const ReportsView: React.FC<ReportsViewProps> = ({
  budget,
  ledger,
  availableYears,
  frequency,
  currencySymbol = '₱',
  onNavigateToBudget,
  onNavigateToSavings,
}) => {
  const defaultPeriod = useMemo(() => {
    try {
      const saved = localStorage.getItem(`capitalflow_active_period_${budget.year}`);
      if (saved) {
        if (frequency === 'monthly' && MONTH_NAMES.includes(saved)) return saved;
        if (frequency === 'bi-weekly' && BIWEEKLY_PERIODS.some((p) => p.id === saved)) return saved;
      }
    } catch {
      // Ignore storage read errors
    }
    const now = new Date();
    const m = MONTH_NAMES[now.getMonth()] || 'Jan';
    return frequency === 'bi-weekly' ? `${m}-${now.getDate() <= 15 ? 'P1' : 'P2'}` : m;
  }, [budget.year, frequency]);

  const [timeframe, setTimeframe] = useState<ExpenseReportTimeframe>('year');
  const [selectedPeriod, setSelectedPeriod] = useState<string>(defaultPeriod);
  const [startDate, setStartDate] = useState<string>(`${budget.year}-01-01`);
  const [endDate, setEndDate] = useState<string>(`${budget.year}-12-31`);
  const [sourceFilter, setSourceFilter] = useState<ExpenseReportSourceFilter>('all');
  const [accountKeyFilter, setAccountKeyFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [itemKeyFilter, setItemKeyFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [includePendingBudget, setIncludePendingBudget] = useState<boolean>(false);

  const [rankingMode, setRankingMode] = useState<RankingMode>('items');
  const [showAllRanked, setShowAllRanked] = useState<boolean>(false);
  const [showAllAccounts, setShowAllAccounts] = useState<boolean>(false);
  const [sortKey, setSortKey] = useState<SortKey>('amount_desc');
  const [hoveredMonthKey, setHoveredMonthKey] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState<boolean>(false);

  // Load budgets across all known years when All Time or Custom range is active
  const budgetsForReport = useMemo(() => {
    if (timeframe === 'year' || timeframe === 'period') {
      return [budget];
    }
    const years = Array.from(new Set([...availableYears, budget.year])).sort((a, b) => a - b);
    return years.map((yr) =>
      yr === budget.year ? budget : FinanceStorageService.loadLocalBudget(yr)
    );
  }, [timeframe, budget, availableYears]);

  const periodOptions = useMemo(() => {
    if (frequency === 'bi-weekly') {
      return BIWEEKLY_PERIODS.map((p) => ({ value: p.id, label: p.label }));
    }
    return MONTH_NAMES.map((m) => ({ value: m, label: m }));
  }, [frequency]);

  const effectiveSelectedPeriod = useMemo(() => {
    const valid = periodOptions.some((o) => o.value === selectedPeriod);
    return valid ? selectedPeriod : periodOptions[0]?.value || 'Jan';
  }, [periodOptions, selectedPeriod]);

  // Base report (without itemKeyFilter) so the ranking leaderboard stays visible when inspecting one item
  const rankingReport = useMemo(
    () =>
      buildOverallExpenseReport(budgetsForReport, ledger, {
        selectedYear: budget.year,
        frequency,
        timeframe,
        selectedPeriod: effectiveSelectedPeriod,
        startDate,
        endDate,
        sourceFilter,
        accountKeyFilter,
        categoryFilter,
        searchQuery,
        includePendingBudget,
      }),
    [
      budgetsForReport,
      ledger,
      budget.year,
      frequency,
      timeframe,
      effectiveSelectedPeriod,
      startDate,
      endDate,
      sourceFilter,
      accountKeyFilter,
      categoryFilter,
      searchQuery,
      includePendingBudget,
    ]
  );

  // Keep year-scoped defaults and transient selections synchronized when active year changes
  useEffect(() => {
    setStartDate(`${budget.year}-01-01`);
    setEndDate(`${budget.year}-12-31`);
    setSelectedPeriod(defaultPeriod);
    setItemKeyFilter('all');
    setHoveredMonthKey(null);
    setShowAllRanked(false);
    setShowAllRows(false);
  }, [budget.year, defaultPeriod]);

  // Clear stale item/category/account selections if they no longer exist after timeframe or year changes
  useEffect(() => {
    if (itemKeyFilter !== 'all' && !rankingReport.byItem.some((i) => i.key === itemKeyFilter)) {
      setItemKeyFilter('all');
    }
  }, [itemKeyFilter, rankingReport.byItem]);

  useEffect(() => {
    if (
      categoryFilter !== 'all' &&
      !rankingReport.availableCategories.includes(categoryFilter)
    ) {
      setCategoryFilter('all');
    }
  }, [categoryFilter, rankingReport.availableCategories]);

  useEffect(() => {
    if (
      accountKeyFilter !== 'all' &&
      !rankingReport.availableAccounts.some((a) => a.key === accountKeyFilter)
    ) {
      setAccountKeyFilter('all');
    }
  }, [accountKeyFilter, rankingReport.availableAccounts]);

  // Derive ledger slice directly from rankingReport.items (avoids redundant full report recomputation)
  const ledgerSlice = useMemo(() => {
    const items =
      itemKeyFilter === 'all'
        ? rankingReport.items
        : rankingReport.items.filter(
            (it) => it.title.trim().toLowerCase() === itemKeyFilter
          );
    let total = 0;
    let loanTotal = 0;
    for (const it of items) {
      total = roundCurrency(total + it.amount);
      if (it.sourceType === 'budget_loan' || it.sourceType === 'bank_loan') {
        loanTotal = roundCurrency(loanTotal + it.amount);
      }
    }
    return { items, total, loanTotal };
  }, [itemKeyFilter, rankingReport.items]);

  const sortedItems = useMemo(() => {
    const copy = [...ledgerSlice.items];
    switch (sortKey) {
      case 'date_desc':
        return copy.sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);
      case 'date_asc':
        return copy.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
      case 'amount_asc':
        return copy.sort((a, b) => a.amount - b.amount || b.date.localeCompare(a.date));
      case 'account':
        return copy.sort(
          (a, b) => a.accountLabel.localeCompare(b.accountLabel) || b.amount - a.amount
        );
      case 'category':
        return copy.sort(
          (a, b) => a.category.localeCompare(b.category) || b.amount - a.amount
        );
      case 'amount_desc':
      default:
        return copy.sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date));
    }
  }, [ledgerSlice.items, sortKey]);

  const normalizedCustomRange = useMemo(() => {
    if (startDate && endDate && startDate > endDate) {
      return { start: endDate, end: startDate, wasReversed: true };
    }
    return { start: startDate, end: endDate, wasReversed: false };
  }, [startDate, endDate]);

  const hasActiveFilters =
    sourceFilter !== 'all' ||
    accountKeyFilter !== 'all' ||
    categoryFilter !== 'all' ||
    itemKeyFilter !== 'all' ||
    searchQuery.trim().length > 0 ||
    includePendingBudget;

  const handleResetFilters = () => {
    setSourceFilter('all');
    setAccountKeyFilter('all');
    setCategoryFilter('all');
    setItemKeyFilter('all');
    setSearchQuery('');
    setIncludePendingBudget(false);
  };

  const handleExportCsv = () => {
    const csv = buildExpenseReportCsv(sortedItems);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const rawSlug =
      timeframe === 'year'
        ? `${budget.year}`
        : timeframe === 'period'
        ? `${budget.year}_${effectiveSelectedPeriod}`
        : timeframe === 'custom'
        ? `${normalizedCustomRange.start || 'start'}_to_${normalizedCustomRange.end || 'end'}`
        : 'all_time';
    const safeSlug = rawSlug.replace(/[^a-zA-Z0-9_-]/g, '_');
    link.href = url;
    link.download = `CapitalFlow_Expense_Ranking_${safeSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleClickTrendMonth = (monthKey: string) => {
    const [yrStr, moStr] = monthKey.split('-');
    const yr = parseInt(yrStr, 10);
    const moIdx = parseInt(moStr, 10) - 1;
    const monthName = MONTH_NAMES[moIdx];
    if (!monthName || isNaN(yr)) return;

    if (yr === budget.year && frequency === 'monthly') {
      if (timeframe === 'period' && effectiveSelectedPeriod === monthName) {
        setTimeframe('year');
      } else {
        setSelectedPeriod(monthName);
        setTimeframe('period');
      }
      return;
    }

    // In bi-weekly mode (or other years), scope to the full calendar month so P1 + P2 both match the clicked bar
    const lastDay = new Date(yr, moIdx + 1, 0).getDate();
    const monthStart = `${yrStr}-${moStr}-01`;
    const monthEnd = `${yrStr}-${moStr}-${String(lastDay).padStart(2, '0')}`;
    if (
      timeframe === 'custom' &&
      normalizedCustomRange.start === monthStart &&
      normalizedCustomRange.end === monthEnd
    ) {
      setTimeframe(yr === budget.year ? 'year' : 'all_time');
    } else {
      setStartDate(monthStart);
      setEndDate(monthEnd);
      setTimeframe('custom');
    }
  };

  const hoveredTrendPoint = useMemo(() => {
    if (!hoveredMonthKey) return null;
    return rankingReport.monthlyTrend.find((pt) => pt.key === hoveredMonthKey) || null;
  }, [hoveredMonthKey, rankingReport.monthlyTrend]);

  const maxTrendTotal = useMemo(() => {
    const peak = Math.max(...rankingReport.monthlyTrend.map((p) => p.total), 0);
    return peak > 0 ? peak * 1.15 : 1000;
  }, [rankingReport.monthlyTrend]);

  const bankAccountOptions = rankingReport.availableAccounts.filter((a) => a.type === 'bank_account');
  const channelAccountOptions = rankingReport.availableAccounts.filter((a) => a.type === 'budget_channel');

  const visibleRankedItems = showAllRanked ? rankingReport.byItem : rankingReport.byItem.slice(0, 10);
  const visibleRankedCategories = showAllRanked
    ? rankingReport.byCategory
    : rankingReport.byCategory.slice(0, 10);
  const visibleRankedSingles = showAllRanked
    ? rankingReport.singleExpensesRanked
    : rankingReport.singleExpensesRanked.slice(0, 10);
  const totalRankedCount =
    rankingMode === 'items'
      ? rankingReport.byItem.length
      : rankingMode === 'categories'
      ? rankingReport.byCategory.length
      : rankingReport.singleExpensesRanked.length;

  const visibleAccounts = showAllAccounts
    ? rankingReport.byAccount
    : rankingReport.byAccount.slice(0, 6);
  const visibleRows = showAllRows ? sortedItems : sortedItems.slice(0, 25);

  const timeframeSummaryLabel =
    timeframe === 'year'
      ? `Full Year ${budget.year}`
      : timeframe === 'period'
      ? `${effectiveSelectedPeriod} ${budget.year}`
      : timeframe === 'custom'
      ? `${normalizedCustomRange.start || 'Start'} to ${normalizedCustomRange.end || 'End'}`
      : 'All Recorded Years';

  const selectedItemDisplayName =
    itemKeyFilter !== 'all'
      ? rankingReport.byItem.find((i) => i.key === itemKeyFilter)?.name || itemKeyFilter
      : null;

  return (
    <div className="space-y-5 pb-8">
      {/* Page Header & Single Primary Action */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Expense Ranking &amp; Report
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            All expenses ranked highest to lowest regardless of Bank Account or Budget Sheet. Transfers, reallocations, and savings deposits are excluded.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={sortedItems.length === 0}
          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed self-start sm:self-auto"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Export CSV</span>
        </button>
      </div>

      {/* Unified Filter Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          {/* Timeframe Segmented Control */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs">
              {(
                [
                  { id: 'year', label: `${budget.year} Year` },
                  { id: 'period', label: 'Period' },
                  { id: 'all_time', label: 'All Time' },
                  { id: 'custom', label: 'Custom' },
                ] as { id: ExpenseReportTimeframe; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTimeframe(tab.id)}
                  className={`min-h-[32px] px-3 py-1 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    timeframe === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-semibold shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {timeframe === 'period' && (
              <select
                aria-label="Select period"
                value={effectiveSelectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-indigo-500/40"
              >
                {periodOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}

            {timeframe === 'custom' && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <input
                  type="date"
                  aria-label="Start date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="min-h-[38px] px-2.5 py-1 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-200 outline-none"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  aria-label="End date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="min-h-[38px] px-2.5 py-1 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-800 dark:text-slate-200 outline-none"
                />
              </div>
            )}
          </div>

          {/* Search Input */}
          <div className="relative w-full lg:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search any expense, category, note..."
              className="w-full min-h-[36px] pl-8 pr-7 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-indigo-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Optional Narrowing Row */}
        <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
          <select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as ExpenseReportSourceFilter)}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 outline-none"
          >
            <option value="all">All Sources (Combined)</option>
            <option value="budget">Budget Sheet Only</option>
            <option value="withdrawal">Bank Withdrawals Only</option>
          </select>

          <select
            aria-label="Filter by category or goal fund"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 outline-none max-w-[220px]"
          >
            <option value="all">All Categories &amp; Funds</option>
            {rankingReport.availableCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by account or payment channel"
            value={accountKeyFilter}
            onChange={(e) => setAccountKeyFilter(e.target.value)}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 outline-none max-w-[220px]"
          >
            <option value="all">All Accounts &amp; Channels</option>
            {bankAccountOptions.length > 0 && (
              <optgroup label="Bank Accounts (Withdrawals)">
                {bankAccountOptions.map((acc) => (
                  <option key={acc.key} value={acc.key}>
                    {acc.label}
                  </option>
                ))}
              </optgroup>
            )}
            {channelAccountOptions.length > 0 && (
              <optgroup label="Budget Payment Channels">
                {channelAccountOptions.map((ch) => (
                  <option key={ch.key} value={ch.key}>
                    {ch.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <label className="inline-flex items-center gap-2 min-h-[36px] px-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includePendingBudget}
              onChange={(e) => setIncludePendingBudget(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="whitespace-nowrap">Include pending</span>
          </label>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer ml-auto"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset filters</span>
            </button>
          )}
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-slate-100 dark:divide-slate-800">
          <div className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Expenses
            </div>
            <div className="mt-1 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
              {currencySymbol}
              {formatCurrency(rankingReport.totalExpenses)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {rankingReport.transactionCount}{' '}
              {rankingReport.transactionCount === 1 ? 'expense' : 'expenses'}
              <span aria-hidden="true"> · </span>
              {timeframeSummaryLabel}
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              #1 Top Expense
            </div>
            <div className="mt-1 text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
              {rankingReport.topExpenseItem ? rankingReport.topExpenseItem.name : 'No expenses'}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
              {rankingReport.topExpenseItem
                ? `${currencySymbol}${formatCurrency(rankingReport.topExpenseItem.amount)} · ${rankingReport.topExpenseItem.sharePct.toFixed(1)}% of total`
                : 'Log expenses to rank'}
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              #1 Top Category
            </div>
            <div className="mt-1 text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
              {rankingReport.topCategory ? rankingReport.topCategory.name : 'No categories'}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
              {rankingReport.topCategory
                ? `${currencySymbol}${formatCurrency(rankingReport.topCategory.amount)} · ${rankingReport.topCategory.sharePct.toFixed(1)}% of total`
                : '—'}
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Monthly Average
            </div>
            <div className="mt-1 text-lg sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white truncate">
              {currencySymbol}
              {formatCurrency(rankingReport.monthlyAverage)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Across {rankingReport.activeMonthCount} active{' '}
              {rankingReport.activeMonthCount === 1 ? 'month' : 'months'}
            </div>
          </div>
        </div>
      </div>

      {/* PRIMARY FOCAL ANCHOR: Overall Expense Ranking (Account-Agnostic) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Overall Expense Ranking
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {rankingMode === 'items'
                ? 'Every expense combined and ranked highest to lowest across all accounts & budget sheets'
                : rankingMode === 'categories'
                ? 'All categories & goal funds ranked highest to lowest across all sources'
                : 'Every individual expense ranked largest to smallest (split payments merged)'}
            </p>
          </div>

          <div className="inline-flex items-center gap-0.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs self-start sm:self-auto">
            {(
              [
                { id: 'items', label: 'By Expense' },
                { id: 'categories', label: 'By Category' },
                { id: 'single', label: 'Largest Single' },
              ] as { id: RankingMode; label: string }[]
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => {
                  setRankingMode(mode.id);
                  setShowAllRanked(false);
                }}
                className={`min-h-[32px] px-3 py-1 rounded-lg font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  rankingMode === mode.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-semibold shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>
        </div>

        {totalRankedCount === 0 ? (
          <div className="p-8 text-center space-y-2.5">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No expenses to rank for {timeframeSummaryLabel}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Paid expenses from your Budget Sheet and withdrawals from your Bank Accounts are combined here automatically.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="min-h-[38px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                >
                  Reset Filters
                </button>
              ) : (
                <>
                  {onNavigateToBudget && (
                    <button
                      type="button"
                      onClick={onNavigateToBudget}
                      className="min-h-[38px] px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                    >
                      Go to Budget Sheet
                    </button>
                  )}
                  {onNavigateToSavings && (
                    <button
                      type="button"
                      onClick={onNavigateToSavings}
                      className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                    >
                      Go to Funds &amp; Accounts
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {rankingMode === 'items' &&
              visibleRankedItems.map((item) => {
                const isSelected = itemKeyFilter === item.key;
                const barPct = Math.max(2, Math.min(100, item.sharePct));
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setItemKeyFilter(isSelected ? 'all' : item.key)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/40'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className="w-7 text-xs font-mono tabular-nums font-bold text-slate-400 dark:text-slate-500 pt-0.5 shrink-0">
                        #{item.rank}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {item.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {item.categories.join(', ')}
                              <span aria-hidden="true"> · </span>
                              <span className="font-mono tabular-nums">
                                {item.count} {item.count === 1 ? 'payment' : 'payments'}
                              </span>
                              {item.count > 1 && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span className="font-mono tabular-nums">
                                    avg {currencySymbol}
                                    {formatCurrency(item.averageAmount)}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0 font-mono tabular-nums">
                            <div className="text-sm font-bold text-slate-900 dark:text-white">
                              {currencySymbol}
                              {formatCurrency(item.amount)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.sharePct.toFixed(1)}%
                            </div>
                          </div>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-indigo-500 dark:bg-indigo-400"
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}

            {rankingMode === 'categories' &&
              visibleRankedCategories.map((cat, idx) => {
                const isSelected = categoryFilter === cat.name;
                const barPct = Math.max(2, Math.min(100, cat.sharePct));
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => setCategoryFilter(isSelected ? 'all' : cat.name)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/40'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className="w-7 text-xs font-mono tabular-nums font-bold text-slate-400 dark:text-slate-500 pt-0.5 shrink-0">
                        #{idx + 1}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {cat.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {cat.count} {cat.count === 1 ? 'entry' : 'entries'}
                            </div>
                          </div>
                          <div className="text-right shrink-0 font-mono tabular-nums">
                            <div className="text-sm font-bold text-slate-900 dark:text-white">
                              {currencySymbol}
                              {formatCurrency(cat.amount)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {cat.sharePct.toFixed(1)}%
                            </div>
                          </div>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-indigo-500 dark:bg-indigo-400"
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}

            {rankingMode === 'single' &&
              visibleRankedSingles.map((tx) => {
                const barPct = Math.max(2, Math.min(100, tx.sharePct));
                return (
                  <div
                    key={tx.id}
                    className="px-4 py-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <div className="flex items-start gap-3">
                      <span className="w-7 text-xs font-mono tabular-nums font-bold text-slate-400 dark:text-slate-500 pt-0.5 shrink-0">
                        #{tx.rank}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {tx.title}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              <span className="font-mono tabular-nums">{tx.date}</span>
                              <span aria-hidden="true"> · </span>
                              {tx.category}
                              {tx.accounts.length > 0 && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  {tx.accounts.join(' + ')}
                                </>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0 font-mono tabular-nums">
                            <div className="text-sm font-bold text-slate-900 dark:text-white">
                              {currencySymbol}
                              {formatCurrency(tx.amount)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {tx.sharePct.toFixed(1)}%
                            </div>
                          </div>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-rose-500 dark:bg-rose-400"
                            style={{ width: `${barPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        {totalRankedCount > 10 && (
          <div className="p-3 border-t border-slate-100 dark:border-slate-800 text-center">
            <button
              type="button"
              onClick={() => setShowAllRanked((v) => !v)}
              className="inline-flex items-center gap-1 min-h-[36px] px-4 py-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              {showAllRanked ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Show top 10</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>Show all {totalRankedCount} ranked</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Supporting Analytics: Monthly Trend & Source Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-stretch">
        {/* Left (2 cols): Monthly Spending Trend */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Monthly Expense Trend
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {hoveredTrendPoint ? (
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {hoveredTrendPoint.label}: Total {currencySymbol}
                    {formatCurrency(hoveredTrendPoint.total)}
                    <span aria-hidden="true"> · </span>
                    Budget {currencySymbol}
                    {formatCurrency(hoveredTrendPoint.budgetAmount)}
                    <span aria-hidden="true"> · </span>
                    Bank {currencySymbol}
                    {formatCurrency(hoveredTrendPoint.withdrawalAmount)}
                  </span>
                ) : (
                  'Click any month bar to focus that period'
                )}
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400 shrink-0">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-xs bg-indigo-500" />
                Budget Sheet
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
                Bank Withdrawals
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            {(() => {
              const points = rankingReport.monthlyTrend;
              if (points.length === 0) {
                return (
                  <div className="py-12 text-center text-xs text-slate-400">
                    No monthly spending data in this timeframe.
                  </div>
                );
              }
              const chartHeight = 190;
              const padTop = 14;
              const padBottom = 26;
              const padLeft = 50;
              const padRight = 14;
              const usableHeight = chartHeight - padTop - padBottom;
              const minSlotWidth = 42;
              const svgWidth = Math.max(520, padLeft + padRight + points.length * minSlotWidth);
              const plotWidth = svgWidth - padLeft - padRight;
              const slotWidth = plotWidth / Math.max(1, points.length);
              const barWidth = Math.min(28, Math.max(14, slotWidth * 0.52));
              const yTicks = [0, 0.25, 0.5, 0.75, 1];
              const formatAxisVal = (v: number) => {
                if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
                if (v >= 1_000) return `${(v / 1_000).toFixed(v >= 10_000 ? 0 : 1)}k`;
                return `${Math.round(v)}`;
              };

              return (
                <svg
                  viewBox={`0 0 ${svgWidth} ${chartHeight}`}
                  className="w-full min-w-[460px] h-[190px] select-none"
                  role="img"
                  aria-label="Monthly stacked expense trend chart"
                >
                  {yTicks.map((ratio) => {
                    const val = maxTrendTotal * ratio;
                    const y = chartHeight - padBottom - ratio * usableHeight;
                    return (
                      <g key={ratio}>
                        <line
                          x1={padLeft}
                          y1={y}
                          x2={svgWidth - padRight}
                          y2={y}
                          className="stroke-slate-100 dark:stroke-slate-800"
                          strokeWidth="1"
                        />
                        <text
                          x={padLeft - 8}
                          y={y + 3}
                          textAnchor="end"
                          className="fill-slate-400 text-[10px] font-mono"
                        >
                          {formatAxisVal(val)}
                        </text>
                      </g>
                    );
                  })}

                  {points.map((pt, idx) => {
                    const cx = padLeft + idx * slotWidth + slotWidth / 2;
                    const x = cx - barWidth / 2;
                    const rawBudgetH = (pt.budgetAmount / maxTrendTotal) * usableHeight;
                    const rawWithdrawalH = (pt.withdrawalAmount / maxTrendTotal) * usableHeight;
                    const renderedBudgetH = pt.budgetAmount > 0 ? Math.max(2, rawBudgetH) : 0;
                    const renderedWithdrawalH =
                      pt.withdrawalAmount > 0 ? Math.max(2, rawWithdrawalH) : 0;
                    const baseY = chartHeight - padBottom;
                    const budgetY = Math.max(padTop, baseY - renderedBudgetH);
                    const withdrawalY = Math.max(padTop, budgetY - renderedWithdrawalH);
                    const clampedWithdrawalH = Math.max(0, budgetY - withdrawalY);
                    const isHovered = hoveredMonthKey === pt.key;

                    return (
                      <g
                        key={pt.key}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredMonthKey(pt.key)}
                        onMouseLeave={() => setHoveredMonthKey(null)}
                        onClick={() => handleClickTrendMonth(pt.key)}
                      >
                        <rect
                          x={padLeft + idx * slotWidth}
                          y={padTop}
                          width={slotWidth}
                          height={usableHeight}
                          fill="transparent"
                        />
                        {isHovered && (
                          <rect
                            x={x - 4}
                            y={padTop}
                            width={barWidth + 8}
                            height={usableHeight}
                            rx={6}
                            className="fill-slate-100/80 dark:fill-slate-800/70"
                          />
                        )}
                        {renderedBudgetH > 0 && (
                          <rect
                            x={x}
                            y={budgetY}
                            width={barWidth}
                            height={baseY - budgetY}
                            rx={clampedWithdrawalH > 0 ? 0 : 4}
                            className="fill-indigo-500 transition-opacity"
                            opacity={hoveredMonthKey && !isHovered ? 0.45 : 1}
                          />
                        )}
                        {clampedWithdrawalH > 0 && (
                          <rect
                            x={x}
                            y={withdrawalY}
                            width={barWidth}
                            height={clampedWithdrawalH}
                            rx={4}
                            className="fill-rose-500 transition-opacity"
                            opacity={hoveredMonthKey && !isHovered ? 0.45 : 1}
                          />
                        )}
                        <text
                          x={cx}
                          y={chartHeight - 8}
                          textAnchor="middle"
                          className={`text-[10px] font-medium ${
                            isHovered
                              ? 'fill-slate-900 dark:fill-white font-semibold'
                              : 'fill-slate-500 dark:fill-slate-400'
                          }`}
                        >
                          {pt.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              );
            })()}
          </div>
        </div>

        {/* Right (1 col): Paid From (Account / Channel Reference) */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Where It Was Paid From
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Optional filter by bank or channel
                </p>
              </div>
              {accountKeyFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setAccountKeyFilter('all')}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {visibleAccounts.length > 0 ? (
              <div className="space-y-2">
                {visibleAccounts.map((acc) => {
                  const isSelected = accountKeyFilter === acc.key;
                  const barPct = Math.max(2, Math.min(100, acc.sharePct));
                  return (
                    <button
                      key={acc.key}
                      type="button"
                      onClick={() => setAccountKeyFilter(isSelected ? 'all' : acc.key)}
                      className={`w-full text-left p-2 -mx-2 rounded-xl transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-indigo-50/70 dark:bg-indigo-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {acc.label}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {acc.type === 'bank_account' ? 'Bank' : 'Budget'}
                            <span aria-hidden="true"> · </span>
                            {acc.sharePct.toFixed(1)}%
                          </div>
                        </div>
                        <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white shrink-0">
                          {currencySymbol}
                          {formatCurrency(acc.amount)}
                        </div>
                      </div>
                      <div className="mt-1 h-1 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${barPct}%`, backgroundColor: acc.color }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="py-8 text-center text-xs text-slate-400">
                No account activity in this range.
              </div>
            )}
          </div>

          {rankingReport.byAccount.length > 6 && (
            <button
              type="button"
              onClick={() => setShowAllAccounts((v) => !v)}
              className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 inline-flex items-center justify-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              {showAllAccounts ? 'Show top 6' : `Show all ${rankingReport.byAccount.length}`}
            </button>
          )}
        </div>
      </div>

      {/* Unified Expense Ledger Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {selectedItemDisplayName
                  ? `Payments for "${selectedItemDisplayName}" (${sortedItems.length})`
                  : `All Expense Entries (${sortedItems.length})`}
              </h2>
              {selectedItemDisplayName && (
                <button
                  type="button"
                  onClick={() => setItemKeyFilter('all')}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Show all items
                </button>
              )}
            </div>
            <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Showing {currencySymbol}
              {formatCurrency(ledgerSlice.total)}
              {ledgerSlice.loanTotal > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  Includes {currencySymbol}
                  {formatCurrency(ledgerSlice.loanTotal)} in loan payments
                </>
              )}
            </p>
          </div>

          <div className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs self-start sm:self-auto">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              aria-label="Sort expenses"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as SortKey)}
              className="bg-transparent text-xs font-medium text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
            >
              <option value="amount_desc">Highest amount first</option>
              <option value="amount_asc">Lowest amount first</option>
              <option value="date_desc">Newest first</option>
              <option value="date_asc">Oldest first</option>
              <option value="category">Category A–Z</option>
              <option value="account">Account A–Z</option>
            </select>
          </div>
        </div>

        {sortedItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No matching expense entries found.
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-800/30">
                    <th className="py-2.5 px-4 whitespace-nowrap">Date</th>
                    <th className="py-2.5 px-4">Expense</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Category / Fund</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Paid From</th>
                    <th className="py-2.5 px-4 whitespace-nowrap">Source</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {visibleRows.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {item.date}
                      </td>
                      <td className="py-2.5 px-4 max-w-[260px]">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {item.title}
                        </div>
                        {item.note && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.note}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {item.category}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {item.accountLabel}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            item.sourceGroup === 'withdrawal'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          {SOURCE_LABELS[item.sourceType]}
                        </span>
                        {item.status !== 'Paid' && (
                          <span className="text-amber-600 dark:text-amber-400">
                            <span aria-hidden="true"> · </span>
                            {item.status}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        {currencySymbol}
                        {formatCurrency(item.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile List */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800/80">
              {visibleRows.map((item) => (
                <div key={item.id} className="p-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {item.category}
                      <span aria-hidden="true"> · </span>
                      {item.accountLabel}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                      {item.date}
                      <span aria-hidden="true"> · </span>
                      <span
                        className={`font-sans font-medium ${
                          item.sourceGroup === 'withdrawal'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-indigo-600 dark:text-indigo-400'
                        }`}
                      >
                        {SOURCE_LABELS[item.sourceType]}
                      </span>
                      {item.status !== 'Paid' && (
                        <span className="font-sans text-amber-600 dark:text-amber-400">
                          <span aria-hidden="true"> · </span>
                          {item.status}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white shrink-0">
                    {currencySymbol}
                    {formatCurrency(item.amount)}
                  </div>
                </div>
              ))}
            </div>

            {sortedItems.length > 25 && (
              <div className="p-3 border-t border-slate-100 dark:border-slate-800 text-center">
                <button
                  type="button"
                  onClick={() => setShowAllRows((v) => !v)}
                  className="min-h-[36px] px-4 py-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  {showAllRows
                    ? 'Show first 25 entries'
                    : `Show all ${sortedItems.length} entries`}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
