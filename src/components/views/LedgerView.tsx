import { spendAmount } from '../../utils/txKind';
import { BundleDetails, buildBundleIndex } from '../BundleDetails';
import { baseTxId, expandReportRecords, refundTargetLabel, resolveRefundTargets } from '../../utils/txSplits';
import { countsAsIncome, reportSpend } from '../../utils/reportScope';
import React, { useMemo, useState } from 'react';
import {
  Search,
  Calendar,
  CreditCard,
  Plus,
  ArrowDownLeft,
  ArrowUpRight,
  Trash2,
  ArrowRightLeft,
  Eraser,
  Wallet,
  ChevronDown,
  Edit3,
  CheckCircle2,
  CalendarClock,
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { canonicalCategoryKey } from '../../constants/categories';
import { CategoryIcon } from '../CategoryIcon';
import { formatDateVietnamese, formatVND, getTodayDateString } from '../../utils/formatters';
import { Transaction, TransactionType } from '../../types/finance';
import { getBeneficiaries } from '../../constants/beneficiaries';
import { EditTransactionModal } from '../modals/EditTransactionModal';
import { CleanupDraftModal } from '../modals/CleanupDraftModal';
import { isDebtRepayment } from '../../context/FinanceContext';
import { snapshotAt } from '../../utils/openings';

interface LedgerViewProps {
  onOpenAddModal: (type?: TransactionType) => void;
  onOpenRecurring?: () => void;
}

export const LedgerView: React.FC<LedgerViewProps> = ({ onOpenAddModal, onOpenRecurring }) => {
  const {
    data,
    currentMonth,
    deleteTransaction,
    deleteTransfer,
    categoryMap,
    allExpenseCategories,
    allIncomeCategories,
  } = useFinance();
  const { isInPeriod, plus, periodRange } = usePlus();
  // Hoàn tiền ↔ khoản chi / món được hoàn: gộp vào dòng gốc, không hiện dòng hoàn riêng
  const refundTargets = useMemo(() => resolveRefundTargets(data.records, plus), [data.records, plus.txSplits, plus.refundLinks]);
  const bundleIndex = useMemo(() => buildBundleIndex(data.records, refundTargets), [data.records, refundTargets]);
  // Chi tiêu / thu nhập theo từng dòng gốc sau khi tách món & trừ hoàn tiền (món mua hộ, món huỷ không tính)
  const reportByBase = useMemo(() => {
    const m = new Map<string, { spend: number; income: number }>();
    expandReportRecords(data.records, plus).forEach(r => {
      const k = baseTxId(r.id);
      const e = m.get(k) || { spend: 0, income: 0 };
      e.spend += reportSpend(r, categoryMap);
      if (countsAsIncome(r)) e.income += r.amount;
      m.set(k, e);
    });
    return m;
  }, [data.records, plus.txSplits, plus.refundLinks, categoryMap]);

  const [typeFilter, setTypeFilter] = useState<'all' | 'out' | 'in'>('all');
  const [selectedCat, setSelectedCat] = useState<string>('all');
  const [selectedAccount, setSelectedAccount] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [isCleanupOpen, setIsCleanupOpen] = useState<boolean>(false);
  const [clearNotice, setClearNotice] = useState<string | null>(null);

  const allAvailableCategories = useMemo(
    () => [...allExpenseCategories, ...allIncomeCategories],
    [allExpenseCategories, allIncomeCategories]
  );

  // Filter records for current month + filters
  const filteredRecords = useMemo(() => {
    return data.records.filter(r => {
      // Must match current month
      if (!isInPeriod(r.date)) return false;

      // Filter by type
      if (typeFilter !== 'all' && r.type !== typeFilter && !(typeFilter === 'out' && r.type === 'refund')) return false;

      // Filter by category
      if (selectedCat !== 'all' && canonicalCategoryKey(r.cat) !== selectedCat) return false;

      // Filter by account
      if (selectedAccount !== 'all' && r.accountId !== selectedAccount) return false;

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const noteMatch = (r.note || '').toLowerCase().includes(q);
        const catName = (categoryMap[r.cat]?.name || '').toLowerCase();
        const catMatch = catName.includes(q);
        const amountMatch = String(r.amount).includes(q);
        const tripMatch = (r.tripName || '').toLowerCase().includes(q);
        const contactMatch = (r.counterparty || '').toLowerCase().includes(q);
        const locMatch = (r.location || '').toLowerCase().includes(q);
        if (!noteMatch && !catMatch && !amountMatch && !tripMatch && !contactMatch && !locMatch) return false;
      }

      return true;
    });
  }, [data.records, isInPeriod, typeFilter, selectedCat, selectedAccount, searchQuery, categoryMap]);

  // Aggregate totals for the filtered results
  // Tổng chi/thu không tính khoản "Không tính báo cáo" (trả nợ thẻ, chi từ quỹ…) để không tính trùng
  // Gửi tiết kiệm / đầu tư / cho vay không phải chi tiêu; thu hồi mua hộ / đi vay không phải thu nhập
  const totalFilteredOut = filteredRecords.reduce((sum, r) => sum + (reportByBase.get(r.id)?.spend || 0), 0); // hoàn tiền trừ ngược

  const totalFilteredIn = filteredRecords.reduce((sum, r) => sum + (reportByBase.get(r.id)?.income || 0), 0);

  const beneficiariesMap = useMemo(() => {
    return Object.fromEntries(
      getBeneficiaries(data.settings.memberNames, data.settings.customMembers).map(b => [b.key, b])
    );
  }, [data.settings.memberNames, data.settings.customMembers]);

  // Số dư: xem kỳ đã qua → số dư CUỐI KỲ đang xem; kỳ hiện tại → số dư hiện tại.
  // "Tất cả" = các ví thanh toán (không gồm tài khoản đầu tư — giống "Tiền mặt khả dụng" ở Tổng quan).
  const todayStr = getTodayDateString();
  const isPastPeriod = periodRange.end < todayStr;
  const balanceData = useMemo(
    () => (isPastPeriod ? snapshotAt(data, periodRange.end, plus.deletedTxIds) : data),
    [isPastPeriod, data, periodRange.end, plus.deletedTxIds]
  );
  const activeAccountBalance = useMemo(() => {
    if (selectedAccount === 'all') {
      return balanceData.accts.filter(a => a.type !== 'invest').reduce((sum, a) => sum + a.balance, 0);
    }
    const target = balanceData.accts.find(a => a.id === selectedAccount);
    if (target) return target.balance;
    const targetCard = balanceData.cards.find(c => c.id === selectedAccount);
    if (targetCard) return targetCard.limit - targetCard.currentBalance;
    return 0;
  }, [balanceData, selectedAccount]);
  const isCardSelected = data.cards.some(c => c.id === selectedAccount);
  const balanceLabel = `${isCardSelected ? 'Hạn mức còn lại' : 'Số dư'} ${
    isPastPeriod ? `cuối ${periodRange.end.slice(8)}/${periodRange.end.slice(5, 7)}` : 'hiện tại'
  }:`;

  // Group records by Date descending
  const groupedByDate = useMemo(() => {
    const groups: Record<string, typeof filteredRecords> = {};
    filteredRecords.forEach(r => {
      if (!groups[r.date]) groups[r.date] = [];
      groups[r.date].push(r);
    });

    return Object.entries(groups).sort(([dateA], [dateB]) => dateB.localeCompare(dateA));
  }, [filteredRecords]);

  // Chuyển tiền giữa các ví: hiện trong sổ để đối chiếu, KHÔNG cộng vào tổng thu/chi
  const filteredXfers = useMemo(() => {
    if (typeFilter !== 'all' || selectedCat !== 'all') return [];
    const q = searchQuery.trim().toLowerCase();
    return (data.xfers || []).filter((x: any) => {
      if (!x || !isInPeriod(x.date)) return false;
      if (selectedAccount !== 'all' && x.fromId !== selectedAccount && x.toId !== selectedAccount) return false;
      if (q) {
        const names = [x.fromId, x.toId].map(id => data.accts.find(a => a.id === id)?.name || '').join(' ').toLowerCase();
        if (!(x.note || '').toLowerCase().includes(q) && !String(x.amount).includes(q) && !names.includes(q) && !'chuyển tiền'.includes(q)) return false;
      }
      return true;
    });
  }, [data.xfers, data.accts, isInPeriod, typeFilter, selectedCat, selectedAccount, searchQuery]);

  const dayGroups = useMemo(() => {
    const recMap = new Map(groupedByDate);
    const xferMap = new Map<string, any[]>();
    filteredXfers.forEach((x: any) => {
      if (!xferMap.has(x.date)) xferMap.set(x.date, []);
      xferMap.get(x.date)!.push(x);
    });
    const dates = Array.from(new Set([...recMap.keys(), ...xferMap.keys()])).sort((a, b) => b.localeCompare(a));
    return dates.map(d => [d, recMap.get(d) || [], xferMap.get(d) || []] as const);
  }, [groupedByDate, filteredXfers]);

  // Helper for MISA day presentation
  const getDayDetails = (dateStr: string) => {
    const parts = (dateStr || '').split('-');
    const dayNum = parts[2] || '01';
    const monthYear = `${parts[1]}/${parts[0]}`;

    const today = getTodayDateString();
    let dayLabel = '';
    if (dateStr === today) {
      dayLabel = 'Hôm nay';
    } else {
      const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      const days = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
      dayLabel = days[d.getDay()] || '';
    }

    return { dayNum, dayLabel, monthYear };
  };

  return (
    <div className="space-y-4 pb-6">
      {/* 1. MISA TOP SUMMARY CARD (TỔNG THU / TỔNG CHI / SỐ DƯ) */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
        {/* Top Wallet Selector */}
        <div className="p-4 bg-gradient-to-r from-emerald-50 via-teal-50 to-cyan-50 dark:from-slate-800/80 dark:to-slate-800/40 border-b border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <select
              value={selectedAccount}
              onChange={e => setSelectedAccount(e.target.value)}
              className="bg-transparent font-bold text-sm text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer"
            >
              <option value="all" className="dark:bg-slate-900">
                Tất cả ví, tài khoản & thẻ ({data.accts.length + data.cards.length})
              </option>
              <optgroup label="Tài khoản / Ví ngân hàng" className="dark:bg-slate-900">
                {data.accts.map(a => (
                  <option key={a.id} value={a.id} className="dark:bg-slate-900">
                    🏦 {a.name} ({formatVND(a.balance)})
                  </option>
                ))}
              </optgroup>
              {data.cards.length > 0 && (
                <optgroup label="Thẻ tín dụng" className="dark:bg-slate-900">
                  {data.cards.map(c => (
                    <option key={c.id} value={c.id} className="dark:bg-slate-900">
                      💳 {c.name} (Dư nợ: {formatVND(c.currentBalance)})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {filteredRecords.length} giao dịch
            </div>
            {onOpenRecurring && (
              <button
                type="button"
                onClick={onOpenRecurring}
                className="w-10 h-10 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                title="Khoản chi định kỳ"
                aria-label="Khoản chi định kỳ"
              >
                <CalendarClock size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Dual columns: Tổng thu & Tổng chi */}
        <div className="grid grid-cols-2 divide-x divide-slate-100 dark:divide-slate-800 p-4">
          <div className="text-center space-y-0.5 pr-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Tổng thu</span>
            <div className="money-mask text-base sm:text-lg font-black text-green-600 dark:text-green-400">
              {formatVND(totalFilteredIn)}
            </div>
          </div>
          <div className="text-center space-y-0.5 pl-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Tổng chi</span>
            <div className="money-mask text-base sm:text-lg font-black text-rose-500">
              {formatVND(totalFilteredOut)}
            </div>
          </div>
        </div>

        {/* Bottom strip: Số dư hiện tại */}
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs sm:text-sm">
          <span className="text-slate-600 dark:text-slate-400 font-medium">{balanceLabel}</span>
          <span className="money-mask font-black text-slate-900 dark:text-white">
            {formatVND(activeAccountBalance)}
          </span>
        </div>
      </div>

      {/* 2. SEARCH & FILTER CHIPS */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-3 sm:p-4 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-2.5">
        {/* Search */}
        <div className="relative">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Tìm theo ghi chú, danh mục, số tiền..."
            className="w-full min-h-[42px] pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>

        {/* Segmented Filter */}
        <div className="grid grid-cols-3 p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl gap-1">
          <button
            onClick={() => setTypeFilter('all')}
            className={`min-h-[40px] py-2 text-xs sm:text-sm font-bold rounded-xl transition-all cursor-pointer ${
              typeFilter === 'all'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-800'
            }`}
          >
            Tất Cả
          </button>
          <button
            onClick={() => setTypeFilter('out')}
            className={`min-h-[40px] py-2 text-xs sm:text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-1 cursor-pointer ${
              typeFilter === 'out'
                ? 'bg-rose-500 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-800'
            }`}
          >
            <ArrowDownLeft size={14} />
            <span>Khoản Chi</span>
          </button>
          <button
            onClick={() => setTypeFilter('in')}
            className={`min-h-[40px] py-2 text-xs sm:text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-1 cursor-pointer ${
              typeFilter === 'in'
                ? 'bg-green-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-800'
            }`}
          >
            <ArrowUpRight size={14} />
            <span>Khoản Thu</span>
          </button>
        </div>

        {/* Category Filter */}
        <select
          value={selectedCat}
          onChange={e => setSelectedCat(e.target.value)}
          className="w-full min-h-[42px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-slate-800 dark:text-slate-200 focus:outline-none truncate cursor-pointer"
        >
          <option value="all">Tất cả danh mục ({allAvailableCategories.length})</option>
          {allAvailableCategories.map(c => (
            <option key={c.key} value={c.key}>
              {c.name}
            </option>
          ))}
        </select>

        {/* Clear All Transactions Action Bar */}
        {data.records.length > 0 && (
          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              Toàn bộ ứng dụng:{' '}
              <strong className="text-slate-700 dark:text-slate-200">
                {data.records.length.toLocaleString('vi-VN')} giao dịch
              </strong>
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsCleanupOpen(true)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-900/60 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <Eraser size={14} />
              <span>Dọn nháp</span>
            </button>
            </div>
          </div>
        )}

        {clearNotice && (
          <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
            <CheckCircle2 size={15} className="shrink-0" />
            <span>{clearNotice}</span>
          </div>
        )}
      </div>

      {/* 3. MISA GROUPED TRANSACTIONS LIST WITH BOLD DAY NUMBER */}
      {dayGroups.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-10 border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-3">
          <p className="text-slate-500 dark:text-slate-400 text-sm font-medium">
            Không tìm thấy giao dịch nào phù hợp
          </p>
          <button
            onClick={() => onOpenAddModal()}
            className="min-h-[44px] px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold rounded-2xl shadow-sm active:scale-95 transition-all inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={16} />
            <span>Thêm giao dịch ngay</span>
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {dayGroups.map(([dateStr, items, dayXfers]) => {
            const { dayNum, dayLabel, monthYear } = getDayDetails(dateStr);
            const dayExpense = items.reduce((sum, i) => sum + (reportByBase.get(i.id)?.spend || 0), 0);
            const dayIncome = items.reduce((sum, i) => sum + (reportByBase.get(i.id)?.income || 0), 0);

            return (
              <div
                key={dateStr}
                className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden"
              >
                {/* MISA Day Header Bar */}
                <div className="px-4 py-3 bg-slate-50/90 dark:bg-slate-800/60 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  {/* Left: Big Bold Day Number + Weekday + Month */}
                  <div className="flex items-center gap-3">
                    <div className="w-1.5 h-8 bg-cyan-500 dark:bg-cyan-400 rounded-full" />
                    <span className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 tracking-tight leading-none">
                      {dayNum}
                    </span>
                    <div className="flex flex-col leading-tight">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        {dayLabel}
                      </span>
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">
                        {monthYear}
                      </span>
                    </div>
                  </div>

                  {/* Right: Day Totals */}
                  <div className="text-right">
                    {dayExpense > 0 && (
                      <div className="money-mask text-xs sm:text-sm font-black text-rose-500">
                        -{formatVND(dayExpense)}
                      </div>
                    )}
                    {dayIncome > 0 && (
                      <div className="money-mask text-xs font-bold text-green-600 dark:text-green-400">
                        +{formatVND(dayIncome)}
                      </div>
                    )}
                  </div>
                </div>

                {/* Sub-transactions for this day */}
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {items
                    // Hoàn tiền đã gộp vào dòng mua gốc (đang hiển thị) → không hiện dòng riêng
                    .filter(tx => !(tx.type === 'refund' && refundTargets.has(tx.id) && filteredRecords.some(o => o.id === refundTargets.get(tx.id)!.txId)))
                    .map(tx => {
                    const cat = categoryMap[tx.cat] || { name: 'Khác' };
                    const isExpense = tx.type === 'out';
                    const linkedAccount = data.accts.find(a => a.id === tx.accountId);
                    const linkedCard = data.cards.find(c => c.id === tx.accountId);
                    const paymentLabel = linkedAccount ? linkedAccount.name : linkedCard ? `💳 ${linkedCard.name}` : null;
                    const beneficiaryItem = tx.beneficiary ? beneficiariesMap[tx.beneficiary] : null;

                    return (
                      <div key={tx.id}>
                      <div
                        className="p-3.5 sm:p-4 flex items-center justify-between gap-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors group"
                      >
                        {/* Icon & Details */}
                        <div className="flex items-center gap-3 min-w-0">
                          <CategoryIcon catKey={tx.cat} size="md" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words">
                                {cat.name}
                              </p>
                              {beneficiaryItem && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                                  {beneficiaryItem.avatar} {beneficiaryItem.name}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {tx.note || cat.name}
                              {tx.counterparty ? ` · Với ${tx.counterparty}` : ''}
                              {tx.location ? ` · ${tx.location}` : ''}
                              {tx.tripName ? ` · ${tx.tripName}` : ''}
                              {tx.type === 'refund'
                                ? refundTargets.has(tx.id)
                                  ? ` · ↩ Hoàn cho: ${refundTargetLabel(refundTargets.get(tx.id), data.records, plus, formatDateVietnamese) || ''}`
                                  : ' · ↩ Hoàn tiền (trừ vào chi tiêu)'
                                : ''}
                              {tx.excludeFromReport ? (isDebtRepayment(tx) ? ' · Chuyển khoản trả thẻ' : ' · Không tính báo cáo') : ''}
                            </p>
                          </div>
                        </div>

                        {/* Amount & Account */}
                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="text-right">
                            <p
                              className={`money-mask font-black text-sm sm:text-base ${
                                isExpense ? 'text-rose-500' : tx.type === 'refund' ? 'text-sky-600 dark:text-sky-400' : 'text-green-600 dark:text-green-400'
                              }`}
                            >
                              {tx.type === 'refund' ? '↩ +' : isExpense ? '-' : '+'}
                              {formatVND(tx.amount)}
                            </p>
                            {paymentLabel && (
                              <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate max-w-[130px]">
                                ({paymentLabel})
                              </p>
                            )}
                          </div>

                          {/* Edit transaction button */}
                          <button
                            type="button"
                            onClick={() => setEditingTx(tx)}
                            className="w-9 h-9 rounded-xl flex items-center justify-center bg-slate-50 dark:bg-slate-800/80 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 active:scale-95 transition-all cursor-pointer"
                            title="Sửa giao dịch này"
                          >
                            <Edit3 size={16} />
                          </button>

                          {/* Delete transaction button */}
                          <button
                            type="button"
                            onClick={() => {
                              if (confirm('Bạn có chắc muốn xóa giao dịch này?')) {
                                deleteTransaction(tx.id);
                              }
                            }}
                            className="w-9 h-9 rounded-xl flex items-center justify-center bg-rose-50/70 dark:bg-rose-950/30 text-rose-500 hover:text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950/50 active:scale-95 transition-all cursor-pointer"
                            title="Xóa giao dịch này"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                      <BundleDetails tx={tx} items={plus.txSplits?.[tx.id]} index={bundleIndex} catName={k => categoryMap[k]?.name || 'Khác'} className="px-3.5 sm:px-4 pb-3.5 -mt-2 sm:pl-[4.5rem]" />
                      </div>
                    );
                  })}
                  {dayXfers.map((x: any) => {
                    const fromName = data.accts.find(a => a.id === x.fromId)?.name || 'Ví đã xoá';
                    const toName = data.accts.find(a => a.id === x.toId)?.name || 'Ví đã xoá';
                    const viewingTo = selectedAccount !== 'all' && x.toId === selectedAccount;
                    const viewingFrom = selectedAccount !== 'all' && x.fromId === selectedAccount;
                    return (
                      <div key={x.id} className="p-3.5 sm:p-4 flex items-center justify-between gap-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center bg-blue-100 dark:bg-blue-950 text-blue-600 dark:text-blue-400">
                            <ArrowRightLeft size={18} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug">Chuyển tiền</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {fromName} → {toName}
                              {x.note && !/^Chuyển từ .+ sang .+$/.test(x.note) ? ` · ${x.note}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <p
                            className={`money-mask font-black text-sm sm:text-base ${
                              viewingTo ? 'text-green-600 dark:text-green-400' : viewingFrom ? 'text-rose-500' : 'text-blue-600 dark:text-blue-400'
                            }`}
                          >
                            {viewingTo ? '+' : viewingFrom ? '-' : ''}
                            {formatVND(Number(x.amount) || 0)}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              if (confirm(`Xoá lần chuyển ${formatVND(Number(x.amount) || 0)} từ ${fromName} sang ${toName}? Số dư hai ví sẽ được trả lại như trước khi chuyển.`)) {
                                deleteTransfer(x.id);
                              }
                            }}
                            className="w-9 h-9 rounded-xl flex items-center justify-center bg-rose-50/70 dark:bg-rose-950/30 text-rose-500 hover:text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950/50 active:scale-95 transition-all cursor-pointer"
                            title="Xoá lần chuyển tiền này"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Transaction Modal */}
      <EditTransactionModal
        isOpen={editingTx !== null}
        onClose={() => setEditingTx(null)}
        transaction={editingTx}
      />

      {/* Clear All Transactions Confirmation Modal */}
      <CleanupDraftModal isOpen={isCleanupOpen} onClose={() => setIsCleanupOpen(false)} />

    </div>
  );
};
