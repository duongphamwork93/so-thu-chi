import { countsAfterOpening, xferCreatedAt } from '../../utils/openings';
import { formatDateVietnamese } from '../../utils/formatters';
import { BundleDetails, buildBundleIndex } from '../BundleDetails';
import { refundTargetLabel, resolveRefundTargets } from '../../utils/txSplits';
import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  Search,
  X,
  Plus,
  ChevronDown,
  Wallet,
  CreditCard as CardIcon,
  ArrowRightLeft,
  Trash2,
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { CategoryIcon } from '../CategoryIcon';
import { formatVND, getTodayDateString } from '../../utils/formatters';
import { getBeneficiaries } from '../../constants/beneficiaries';
import { Transaction } from '../../types/finance';
import { EditTransactionModal } from './EditTransactionModal';
import { ReconcileModal } from './ReconcileModal';
import { BankImportModal } from './BankImportModal';
import { AddTransactionModal } from './AddTransactionModal';
import { usePlus } from '../../context/PlusContext';
import {
  getCardStatementSummary,
  getTxStatementCycle,
  isNearStatementDate,
} from '../../utils/creditCardStatement';
import { showToast } from '../../utils/toast';

export interface AccountDetailTarget {
  kind: 'account' | 'card';
  id: string;
}

interface AccountDetailViewProps {
  target: AccountDetailTarget | null;
  onClose: () => void;
}

type DateRangeKey = '30days' | 'thisMonth' | 'lastMonth' | 'all';

const DATE_RANGE_LABELS: Record<DateRangeKey, string> = {
  '30days': '30 ngày gần nhất',
  thisMonth: 'Tháng này',
  lastMonth: 'Tháng trước',
  all: 'Tất cả thời gian',
};

export const AccountDetailView: React.FC<AccountDetailViewProps> = ({ target, onClose }) => {
  const { data, categoryMap, deleteTransfer } = useFinance();
  const { plus, updatePlus } = usePlus();

  const [dateRange, setDateRange] = useState<DateRangeKey>('30days');
  const [showRangeMenu, setShowRangeMenu] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);

  const account = useMemo(
    () => (target?.kind === 'account' ? data.accts.find(a => a.id === target.id) : undefined),
    [target, data.accts]
  );

  const card = useMemo(
    () => (target?.kind === 'card' ? data.cards.find(c => c.id === target.id) : undefined),
    [target, data.cards]
  );

  const isCard = target?.kind === 'card';
  const [isReconcileOpen, setIsReconcileOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const title = isCard ? card?.name || 'Thẻ tín dụng' : account?.name || 'Tài khoản';
  const currentBalance = isCard ? card?.currentBalance || 0 : account?.balance || 0;

  const beneficiariesMap = useMemo(
    () =>
      Object.fromEntries(
        getBeneficiaries(data.settings.memberNames, data.settings.customMembers).map(b => [
          b.key,
          b,
        ])
      ),
    [data.settings.memberNames, data.settings.customMembers]
  );

  // All transactions belonging strictly to this card/account
  const accountTransactions = useMemo(() => {
    if (!target) return [];
    return data.records
      .filter(r => r.accountId === target.id)
      .sort((a, b) => {
        const dCmp = (b.date || '').localeCompare(a.date || '');
        if (dCmp !== 0) return dCmp;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
  }, [data.records, target]);

  // Compute historical running balance/debt immediately AFTER each transaction
  // by walking chronologically backwards from today's live balance/debt.
  const afterBalanceMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!target) return map;

    type TimelineEvent =
      | { kind: 'tx'; id: string; date: string; createdAt: number; deltaEffect: number }
      | { kind: 'xfer'; id: string; date: string; createdAt: number; deltaEffect: number };

    const events: TimelineEvent[] = accountTransactions.map(tx => ({
      kind: 'tx',
      id: tx.id,
      date: tx.date || '',
      createdAt: tx.createdAt || 0,
      // deltaEffect is how this event changed `currentBalance` when moving forward in time
      deltaEffect: isCard
        ? tx.type === 'out'
          ? tx.amount
          : -tx.amount
        : tx.type !== 'out'
        ? tx.amount
        : -tx.amount,
    }));

    if (!isCard) {
      (data.xfers || []).forEach(x => {
        if (x.fromId === target.id) {
          events.push({
            kind: 'xfer',
            id: x.id,
            date: x.date || '',
            createdAt: xferCreatedAt(x),
            deltaEffect: -(Number(x.amount) || 0),
          });
        } else if (x.toId === target.id) {
          events.push({
            kind: 'xfer',
            id: x.id,
            date: x.date || '',
            createdAt: xferCreatedAt(x),
            deltaEffect: Number(x.amount) || 0,
          });
        }
      });
    }

    events.sort((a, b) => {
      const dCmp = b.date.localeCompare(a.date);
      if (dCmp !== 0) return dCmp;
      return b.createdAt - a.createdAt;
    });

    // Đi ngược từ số dư hiện tại; khi qua mốc đầu kỳ thì bắt đầu lại từ Số dư đầu kỳ
    const op = plus.openings?.[target.id];
    let running = currentBalance;
    let crossed = false;
    for (const ev of events) {
      const counted = countsAfterOpening(op, ev.date, ev.createdAt);
      if (!counted && !crossed && op) {
        crossed = true;
        running = op.balance;
      }
      map.set(ev.kind === 'tx' ? ev.id : `xfer:${ev.id}`, running);
      running -= ev.deltaEffect;
    }

    return map;
  }, [accountTransactions, data.xfers, target, isCard, currentBalance, plus.openings]);

  // Apply date range and search filters
  const filteredTransactions = useMemo(() => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const thisMonthPrefix = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;

    const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonthPrefix = `${lastMonthDate.getFullYear()}-${pad(lastMonthDate.getMonth() + 1)}`;

    const thirtyDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
    const thirtyDaysCutoff = `${thirtyDaysAgo.getFullYear()}-${pad(
      thirtyDaysAgo.getMonth() + 1
    )}-${pad(thirtyDaysAgo.getDate())}`;

    return accountTransactions.filter(tx => {
      if (dateRange === '30days') {
        if (!tx.date || tx.date < thirtyDaysCutoff) return false;
      } else if (dateRange === 'thisMonth') {
        if (!tx.date || !tx.date.startsWith(thisMonthPrefix)) return false;
      } else if (dateRange === 'lastMonth') {
        if (!tx.date || !tx.date.startsWith(lastMonthPrefix)) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const catName = (categoryMap[tx.cat]?.name || '').toLowerCase();
        const note = (tx.note || '').toLowerCase();
        const amt = String(tx.amount);
        const ben = tx.beneficiary ? (beneficiariesMap[tx.beneficiary]?.name || '').toLowerCase() : '';
        const trip = (tx.tripName || '').toLowerCase();
        const contact = (tx.counterparty || '').toLowerCase();
        const loc = (tx.location || '').toLowerCase();
        if (!catName.includes(q) && !note.includes(q) && !amt.includes(q) && !ben.includes(q) && !trip.includes(q) && !contact.includes(q) && !loc.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [accountTransactions, dateRange, searchQuery, categoryMap, beneficiariesMap]);

  // Chuyển tiền đi/đến ví này: hiện thành dòng riêng (không tính vào Tổng thu / Tổng chi)
  const filteredXfers = useMemo(() => {
    if (!target || isCard) return [];
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const thisMonthPrefix = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonthPrefix = `${lm.getFullYear()}-${pad(lm.getMonth() + 1)}`;
    const d30 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
    const cut30 = `${d30.getFullYear()}-${pad(d30.getMonth() + 1)}-${pad(d30.getDate())}`;
    const q = searchQuery.trim().toLowerCase();
    return (data.xfers || []).filter((x: any) => {
      if (!x || (x.fromId !== target.id && x.toId !== target.id)) return false;
      const d = x.date || '';
      if (dateRange === '30days' && d < cut30) return false;
      if (dateRange === 'thisMonth' && !d.startsWith(thisMonthPrefix)) return false;
      if (dateRange === 'lastMonth' && !d.startsWith(lastMonthPrefix)) return false;
      if (q) {
        const other = data.accts.find(a => a.id === (x.fromId === target.id ? x.toId : x.fromId))?.name || '';
        if (!(x.note || '').toLowerCase().includes(q) && !String(x.amount).includes(q) && !other.toLowerCase().includes(q) && !'chuyển tiền'.includes(q)) return false;
      }
      return true;
    });
  }, [data.xfers, data.accts, target, isCard, dateRange, searchQuery]);
  const xfersByDate = useMemo(() => {
    const m: Record<string, any[]> = {};
    filteredXfers.forEach((x: any) => {
      const d = x.date || 'Khác';
      (m[d] = m[d] || []).push(x);
    });
    return m;
  }, [filteredXfers]);

  const totalIn = useMemo(
    () => filteredTransactions.filter(t => t.type !== 'out').reduce((s, t) => s + t.amount, 0),
    [filteredTransactions]
  );

  const totalOut = useMemo(
    () => filteredTransactions.filter(t => t.type === 'out').reduce((s, t) => s + t.amount, 0),
    [filteredTransactions]
  );

  // Mốc chốt số dư của tài khoản này, theo ngày (giờ địa phương)
  const cpDate = (ts: number) => {
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const checkpointsByDate = useMemo(() => {
    const map: Record<string, { id: string; timestamp: number; balance: number }[]> = {};
    if (!target || isCard || searchQuery.trim()) return map;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonth = `${lm.getFullYear()}-${pad(lm.getMonth() + 1)}`;
    const d30 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
    const cut30 = `${d30.getFullYear()}-${pad(d30.getMonth() + 1)}-${pad(d30.getDate())}`;
    (plus.checkpoints || [])
      .filter(c => c.accountId === target.id)
      .forEach(c => {
        const d = cpDate(c.timestamp);
        if (dateRange === '30days' && d < cut30) return;
        if (dateRange === 'thisMonth' && !d.startsWith(thisMonth)) return;
        if (dateRange === 'lastMonth' && !d.startsWith(lastMonth)) return;
        (map[d] = map[d] || []).push(c);
      });
    Object.values(map).forEach(l => l.sort((a, b) => b.timestamp - a.timestamp));
    return map;
  }, [plus.checkpoints, target, isCard, searchQuery, dateRange]);

  // Mốc Số dư đầu kỳ (hiện cố định tại ngày chốt đầu kỳ)
  const opening = target ? plus.openings?.[target.id] : undefined;
  const showOpening = useMemo(() => {
    if (!opening || searchQuery.trim()) return false;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonth = `${lm.getFullYear()}-${pad(lm.getMonth() + 1)}`;
    const d30 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
    const cut30 = `${d30.getFullYear()}-${pad(d30.getMonth() + 1)}-${pad(d30.getDate())}`;
    const d = opening.date;
    if (dateRange === '30days' && d < cut30) return false;
    if (dateRange === 'thisMonth' && !d.startsWith(thisMonth)) return false;
    if (dateRange === 'lastMonth' && !d.startsWith(lastMonth)) return false;
    return true;
  }, [opening, searchQuery, dateRange]);

  // Group filtered transactions by day descending (kèm ngày chỉ có mốc chốt)
  const groupedByDate = useMemo(() => {
    const groups: Record<string, Transaction[]> = {};
    filteredTransactions.forEach(tx => {
      const d = tx.date || 'Khác';
      if (!groups[d]) groups[d] = [];
      groups[d].push(tx);
    });
    Object.keys(checkpointsByDate).forEach(d => {
      if (!groups[d]) groups[d] = [];
    });
    Object.keys(xfersByDate).forEach(d => {
      if (!groups[d]) groups[d] = [];
    });
    if (showOpening && opening && !groups[opening.date]) groups[opening.date] = [];
    return Object.entries(groups).sort(([a], [b]) => b.localeCompare(a));
  }, [filteredTransactions, checkpointsByDate, xfersByDate, showOpening, opening]);

  // Xen thanh mốc chốt vào giữa các giao dịch trong ngày theo thời điểm ghi
  type Row =
    | { kind: 'tx'; tx: Transaction }
    | { kind: 'xf'; x: any }
    | { kind: 'cp'; cp: { id: string; timestamp: number; balance: number } }
    | { kind: 'op' };
  const mergeRows = (dateStr: string, items: Transaction[]): Row[] => {
    const cps = [...(checkpointsByDate[dateStr] || [])];
    const rows: Row[] = [];
    let opPending = Boolean(showOpening && opening && opening.date === dateStr);
    const entries: { row: Row; date: string; createdAt: number }[] = [
      ...items.map(tx => ({ row: { kind: 'tx', tx } as Row, date: tx.date, createdAt: tx.createdAt || 0 })),
      ...(xfersByDate[dateStr] || []).map((x: any) => ({ row: { kind: 'xf', x } as Row, date: x.date || '', createdAt: xferCreatedAt(x) })),
    ].sort((a, b) => b.createdAt - a.createdAt);
    entries.forEach(e => {
      while (cps.length && cps[0].timestamp >= e.createdAt) rows.push({ kind: 'cp', cp: cps.shift()! });
      // Giao dịch đã gói trong số đầu kỳ nằm dưới mốc
      if (opPending && !countsAfterOpening(opening, e.date, e.createdAt)) {
        rows.push({ kind: 'op' });
        opPending = false;
      }
      rows.push(e.row);
    });
    cps.forEach(cp => rows.push({ kind: 'cp', cp }));
    if (opPending) rows.push({ kind: 'op' });
    return rows;
  };
  const removeCheckpoint = (id: string) => {
    if (!confirm('Xoá mốc chốt số dư này?')) return;
    updatePlus(prev => ({ checkpoints: (prev.checkpoints || []).filter(c => c.id !== id) }));
  };

  const getDayDetails = (dateStr: string) => {
    const parts = (dateStr || '').split('-');
    if (parts.length !== 3) {
      return { dayNum: '--', dayLabel: 'Khác', monthYear: '' };
    }
    const dayNum = parts[2];
    const monthYear = `${parts[1]}/${parts[0]}`;
    const today = getTodayDateString();
    let dayLabel = '';
    if (dateStr === today) {
      dayLabel = 'Hôm nay';
    } else {
      const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      const days = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
      dayLabel = days[d.getDay()] || '';
    }
    return { dayNum, dayLabel, monthYear };
  };

  const refundTargets = useMemo(() => resolveRefundTargets(data.records, plus), [data.records, plus.txSplits, plus.refundLinks]);
  const bundleIndex = useMemo(() => buildBundleIndex(data.records, refundTargets), [data.records, refundTargets]);

  const cardStmt = card ? getCardStatementSummary(card, data.records, undefined, plus.stmtOverrides) : null;

  const toggleStatementCycle = (tx: Transaction) => {
    if (!cardStmt) return;
    const current = getTxStatementCycle(tx, cardStmt.latestStatementDate, plus.stmtOverrides);
    const nextCycle = current === 'current' ? 'next' : 'current';
    const natural = tx.date <= cardStmt.latestStatementDate ? 'current' : 'next';
    updatePlus(prev => {
      const next = { ...prev.stmtOverrides };
      if (nextCycle === natural) delete next[tx.id];
      else next[tx.id] = nextCycle;
      return { stmtOverrides: next };
    });
    showToast(
      'info',
      nextCycle === 'next' ? 'Đã chuyển sang Kỳ sao kê sau' : 'Đã chuyển vào Kỳ sao kê này',
      `${formatVND(tx.amount)} · Số chốt sao kê và "Chi mới kỳ sau" đã được tính lại.`
    );
  };

  if (!target || typeof document === 'undefined' || !document.body) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9990] bg-slate-50 dark:bg-slate-950 flex flex-col animate-in fade-in duration-150">
      {/* 1. Header Bar aligned with system Emerald-Teal-Cyan theme */}
      <header className="bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 dark:from-emerald-800 dark:via-teal-800 dark:to-cyan-900 text-white shadow-md shrink-0 pt-[env(safe-area-inset-top,0px)]">
        <div className="max-w-3xl mx-auto px-3 sm:px-4 h-14 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/15 active:scale-95 transition-all cursor-pointer"
            title="Quay lại"
          >
            <ChevronLeft size={24} />
          </button>

          <div className="flex items-center gap-2 min-w-0 flex-1 justify-center">
            {isCard ? (
              <CardIcon size={18} className="shrink-0 text-emerald-100" />
            ) : (
              <Wallet size={18} className="shrink-0 text-emerald-100" />
            )}
            <h1 className="font-bold text-base sm:text-lg truncate">{title}</h1>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowSearch(prev => {
                if (prev) setSearchQuery('');
                return !prev;
              });
            }}
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/15 active:scale-95 transition-all cursor-pointer"
            title="Tìm kiếm giao dịch trong ví/thẻ này"
          >
            {showSearch ? <X size={20} /> : <Search size={20} />}
          </button>
        </div>

        {/* Collapsible Search Bar */}
        {showSearch && (
          <div className="max-w-3xl mx-auto px-4 pb-3">
            <div className="relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={`Tìm giao dịch trong ${title}...`}
                className="w-full pl-9 pr-8 py-2 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs sm:text-sm font-medium focus:outline-none shadow-sm"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto pb-28 sm:px-4">
        <div className="max-w-3xl mx-auto sm:pt-3 space-y-3">
          {/* 2. Date Filter Bar & Dual Totals Card */}
          <div className="bg-white dark:bg-slate-900 border-b sm:border border-slate-200/80 dark:border-slate-800 sm:rounded-3xl shadow-sm overflow-hidden">
            {/* Period Picker */}
            <div className="relative flex justify-center py-2.5 bg-gradient-to-r from-emerald-50/80 via-teal-50/50 to-cyan-50/60 dark:from-slate-800/80 dark:to-slate-800/40 border-b border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowRangeMenu(prev => !prev)}
                className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 px-3 py-1 rounded-xl hover:bg-emerald-100/70 dark:hover:bg-emerald-950/50 transition-colors cursor-pointer"
              >
                <span>{DATE_RANGE_LABELS[dateRange]}</span>
                <ChevronDown size={15} />
              </button>

              {showRangeMenu && (
                <div className="absolute top-11 z-20 bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-700 p-1.5 min-w-[200px] space-y-0.5">
                  {(Object.keys(DATE_RANGE_LABELS) as DateRangeKey[]).map(key => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setDateRange(key);
                        setShowRangeMenu(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                        dateRange === key
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {DATE_RANGE_LABELS[key]}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Totals Columns */}
            <div className="grid grid-cols-2 divide-x divide-slate-100 dark:divide-slate-800 py-3.5">
              <div className="text-center px-2 space-y-0.5">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                  {isCard ? 'Đã thanh toán / Hoàn' : 'Tổng thu'}
                </span>
                <span className="money-mask text-base sm:text-lg font-extrabold text-green-600 dark:text-green-400 block">
                  {formatVND(totalIn)}
                </span>
              </div>
              <div className="text-center px-2 space-y-0.5">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                  {isCard ? 'Tổng chi tiêu qua thẻ' : 'Tổng chi'}
                </span>
                <span className="money-mask text-base sm:text-lg font-extrabold text-rose-500 block">
                  {formatVND(totalOut)}
                </span>
              </div>
            </div>

            {/* Balance / Card Debt Bar */}
            <div className="bg-slate-100/90 dark:bg-slate-800/70 px-4 py-2.5 border-t border-slate-200/70 dark:border-slate-800 space-y-1">
              <div className="flex items-center justify-between text-xs sm:text-sm">
                <span className="font-medium text-slate-600 dark:text-slate-300 flex items-center gap-2">
                  {isCard ? 'Dư nợ hiện tại' : 'Số dư hiện tại'}
                  {!isCard && account && (
                    <button
                      type="button"
                      onClick={() => setIsReconcileOpen(true)}
                      className="px-2 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold active:scale-95 transition-all cursor-pointer"
                      title="Chốt số & khớp số dư với thực tế"
                    >
                      ✓ Chốt số
                    </button>
                  )}
                  {(isCard || (account && account.type === 'bank')) && (
                    <button
                      type="button"
                      onClick={() => setIsImportOpen(true)}
                      className="px-2 py-0.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-bold active:scale-95 transition-all cursor-pointer"
                      title="Nhập dữ liệu / sao kê (Excel)"
                    >
                      ⤓ Nhập sao kê
                    </button>
                  )}
                </span>
                <span
                  className={`money-mask font-extrabold text-sm sm:text-base ${
                    isCard ? 'text-rose-500' : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {formatVND(currentBalance)}
                </span>
              </div>
              {isCard && card && (
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Hạn mức: {formatVND(card.limit)}</span>
                  <span>
                    Khả dụng:{' '}
                    <strong className="money-mask text-green-600 dark:text-green-400">
                      {formatVND(Math.max(0, card.limit - card.currentBalance))}
                    </strong>
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* 2b. Đối soát kỳ sao kê của thẻ */}
          {isCard && cardStmt && card && (
            <div className="mx-3 sm:mx-0 mb-3 p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Chốt sao kê {cardStmt.statementMonthLabel} ({cardStmt.statementDateShort}):</span>
                <strong className="money-mask tabular-nums">{formatVND(cardStmt.statementBalance)}</strong>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Chi mới kỳ sau = Dư nợ hiện tại − Số chốt còn nợ:</span>
                <strong className="money-mask tabular-nums">{formatVND(cardStmt.postStatementSpending)}</strong>
              </div>
              <p className="text-[11px] text-slate-400">
                Ngân hàng thường hạch toán trễ 1–3 ngày: chạm nhãn <strong>Kỳ này / Kỳ sau</strong> trên giao dịch sát ngày chốt để
                chuyển kỳ.
              </p>
            </div>
          )}

          {/* 3. Day-Grouped Transactions List */}
          {groupedByDate.length === 0 ? (
            <div className="m-4 p-10 bg-white dark:bg-slate-900 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                {searchQuery
                  ? `Không tìm thấy giao dịch khớp "${searchQuery}"`
                  : `Chưa có giao dịch nào cho ${title} trong ${DATE_RANGE_LABELS[dateRange].toLowerCase()}.`}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {dateRange !== 'all' && accountTransactions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDateRange('all')}
                    className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-200 cursor-pointer"
                  >
                    Xem tất cả thời gian ({accountTransactions.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsAddOpen(true)}
                  className="px-4 py-2 rounded-xl bg-gradient-to-tr from-emerald-600 via-teal-600 to-cyan-500 hover:brightness-105 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm shadow-emerald-600/20 cursor-pointer"
                >
                  <Plus size={15} />
                  <span>Ghi giao dịch vào {isCard ? 'thẻ này' : 'ví này'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 sm:space-y-3">
              {groupedByDate.map(([dateStr, items]) => {
                const { dayNum, dayLabel, monthYear } = getDayDetails(dateStr);
                const dayIn = items.filter(i => i.type !== 'out').reduce((s, i) => s + i.amount, 0);
                const dayOut = items.filter(i => i.type === 'out').reduce((s, i) => s + i.amount, 0);

                return (
                  <div
                    key={dateStr}
                    className="bg-white dark:bg-slate-900 border-y sm:border border-slate-200/80 dark:border-slate-800 sm:rounded-3xl shadow-xs overflow-hidden"
                  >
                    {/* Day Header */}
                    <div className="px-4 py-2.5 flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80">
                      <div className="flex items-center gap-3">
                        <div className="w-1 h-8 bg-gradient-to-b from-emerald-500 to-teal-500 rounded-full" />
                        <span className="text-2xl font-extrabold text-slate-800 dark:text-slate-100 tracking-tight leading-none">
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

                      <div className="text-right space-y-0.5">
                        {dayOut > 0 && (
                          <div className="money-mask text-xs sm:text-sm font-extrabold text-rose-500">
                            {formatVND(dayOut)}
                          </div>
                        )}
                        {dayIn > 0 && (
                          <div className="money-mask text-xs sm:text-sm font-extrabold text-green-600 dark:text-green-400">
                            {formatVND(dayIn)}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Transaction Rows */}
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {mergeRows(
                        dateStr,
                        // Hoàn tiền đã gộp vào dòng mua gốc (đang hiển thị) → không hiện dòng riêng
                        items.filter(tx => !(tx.type === 'refund' && refundTargets.has(tx.id) && filteredTransactions.some(o => o.id === refundTargets.get(tx.id)!.txId)))
                      ).map(row => {
                        if (row.kind === 'op' && opening) {
                          return (
                            <div
                              key="opening-marker"
                              className="px-4 py-2 bg-sky-50 dark:bg-sky-950/30 border-y border-sky-200/80 dark:border-sky-900/60 text-[11px] font-bold text-sky-700 dark:text-sky-300"
                            >
                              ⚑ {isCard ? 'Dư nợ đầu kỳ' : 'Số dư đầu kỳ'} (tính đến hết {opening.date.split('-').reverse().join('/')}):{' '}
                              <span className="money-mask">{formatVND(opening.balance)}</span>
                              <span className="block font-medium text-sky-600/80 dark:text-sky-400/80">
                                Giao dịch bên dưới mốc này đã gói trong số đầu kỳ, không cộng/trừ lại vào số dư.
                              </span>
                            </div>
                          );
                        }
                        if (row.kind === 'cp') {
                          const t = new Date(row.cp.timestamp);
                          const pad = (n: number) => String(n).padStart(2, '0');
                          return (
                            <div
                              key={row.cp.id}
                              className="px-4 py-1.5 bg-green-50 dark:bg-green-950/30 border-y border-green-200/80 dark:border-green-900/60 flex items-center justify-between gap-2 text-[11px] font-semibold text-green-700 dark:text-green-300"
                            >
                              <span className="min-w-0 truncate">
                                ✓ Đã chốt số dư • {pad(t.getDate())}/{pad(t.getMonth() + 1)}/{t.getFullYear()} {pad(t.getHours())}:{pad(t.getMinutes())} —{' '}
                                <span className="money-mask">{formatVND(row.cp.balance)}</span>
                              </span>
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  removeCheckpoint(row.cp.id);
                                }}
                                className="w-6 h-6 rounded-md text-green-700/70 hover:bg-green-100 dark:hover:bg-green-900/50 flex items-center justify-center shrink-0 cursor-pointer"
                                aria-label="Xoá mốc chốt"
                                title="Xoá mốc chốt"
                              >
                                ×
                              </button>
                            </div>
                          );
                        }
                        if (row.kind === 'xf') {
                          const x = row.x;
                          const outgoing = x.fromId === target?.id;
                          const otherName = data.accts.find(a => a.id === (outgoing ? x.toId : x.fromId))?.name || 'Ví đã xoá';
                          const amt = Number(x.amount) || 0;
                          const runningX = afterBalanceMap.get(`xfer:${x.id}`);
                          return (
                            <div key={x.id} className="px-4 py-3 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center bg-blue-100 dark:bg-blue-950 text-blue-600 dark:text-blue-400">
                                  <ArrowRightLeft size={18} />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                    {outgoing ? `Chuyển sang ${otherName}` : `Nhận từ ${otherName}`}
                                  </p>
                                  {x.note && !/^Chuyển từ .+ sang .+$/.test(x.note) && (
                                    <p className="text-xs italic text-slate-500 dark:text-slate-400 truncate mt-0.5">{x.note}</p>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <div className="text-right">
                                  <p className={`money-mask font-extrabold text-sm sm:text-base ${outgoing ? 'text-rose-500' : 'text-green-600 dark:text-green-400'}`}>
                                    {outgoing ? '-' : '+'}
                                    {formatVND(amt)}
                                  </p>
                                  {runningX !== undefined && (
                                    <p className="money-mask text-[11px] text-slate-400 dark:text-slate-500">({formatVND(runningX)})</p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (confirm(`Xoá lần chuyển ${formatVND(amt)} ${outgoing ? 'sang' : 'từ'} ${otherName}? Số dư hai ví sẽ được trả lại như trước khi chuyển.`)) {
                                      deleteTransfer(x.id);
                                    }
                                  }}
                                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                  aria-label="Xoá lần chuyển tiền này"
                                  title="Xoá lần chuyển tiền này"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </div>
                          );
                        }
                        if (row.kind !== 'tx') return null;
                        const tx = row.tx;
                        const cat = categoryMap[tx.cat] || { name: 'Khác' };
                        const isExpense = tx.type === 'out';
                        const runningAfter = afterBalanceMap.get(tx.id);
                        const ben = tx.beneficiary ? beneficiariesMap[tx.beneficiary] : null;

                        const canShift =
                          isCard && cardStmt && tx.type === 'out' && isNearStatementDate(tx.date, cardStmt.latestStatementDate);
                        const cycle = canShift
                          ? getTxStatementCycle(tx, cardStmt!.latestStatementDate, plus.stmtOverrides)
                          : null;

                        return (
                          <div key={tx.id}>
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => setEditingTx(tx)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setEditingTx(tx);
                              }
                            }}
                            className="w-full text-left px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 active:bg-slate-100 dark:active:bg-slate-800 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <CategoryIcon catKey={tx.cat} size="md" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                    {cat.name}
                                  </p>
                                  {ben && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                                      {ben.avatar} {ben.name}
                                    </span>
                                  )}
                                </div>
                                {(tx.note || tx.counterparty || tx.location || tx.tripName || tx.excludeFromReport) && (
                                  <p className="text-xs italic text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                    {tx.note || ''}
                                    {tx.counterparty ? `${tx.note ? ' · ' : ''}Với ${tx.counterparty}` : ''}
                                    {tx.location ? ` · ${tx.location}` : ''}
                                    {tx.tripName ? ` · ${tx.tripName}` : ''}
                                    {tx.excludeFromReport ? ' · Không tính BC' : ''}
                                  </p>
                                )}
                                {tx.type === 'refund' && refundTargets.has(tx.id) && (
                                  <p className="text-[11px] text-sky-600 dark:text-sky-400 truncate mt-0.5">
                                    ↩ Hoàn cho: {refundTargetLabel(refundTargets.get(tx.id), data.records, plus, formatDateVietnamese)}
                                  </p>
                                )}
                                {cycle && (
                                  <button
                                    type="button"
                                    onClick={e => {
                                      e.stopPropagation();
                                      toggleStatementCycle(tx);
                                    }}
                                    className={`mt-1 min-h-[30px] px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 border cursor-pointer ${
                                      cycle === 'current'
                                        ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                        : 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800'
                                    }`}
                                    title="Chạm để chuyển kỳ sao kê"
                                  >
                                    {cycle === 'current' ? 'Kỳ sao kê này' : 'Kỳ sao kê sau'} ⇄
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <p
                                className={`money-mask font-extrabold text-sm sm:text-base ${
                                  isExpense
                                    ? 'text-rose-500'
                                    : tx.type === 'refund'
                                    ? 'text-sky-600 dark:text-sky-400'
                                    : 'text-green-600 dark:text-green-400'
                                }`}
                              >
                                {tx.type === 'refund' ? '↩ +' : ''}
                                {formatVND(tx.amount)}
                              </p>
                              {tx.type === 'refund' && (
                                <p className="text-[10px] font-bold text-sky-600 dark:text-sky-400">Hoàn tiền</p>
                              )}
                              {runningAfter !== undefined && (
                                <p className="money-mask text-[11px] text-slate-400 dark:text-slate-500">
                                  ({formatVND(runningAfter)})
                                </p>
                              )}
                            </div>
                          </div>
                          <BundleDetails tx={tx} items={plus.txSplits?.[tx.id]} index={bundleIndex} catName={k => categoryMap[k]?.name || 'Khác'} className="px-4 pb-3 -mt-1.5 sm:pl-[4.25rem]" />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Floating + Add Transaction Button */}
      <button
        type="button"
        onClick={() => setIsAddOpen(true)}
        className="fixed bottom-6 right-5 sm:right-8 w-14 h-14 rounded-full bg-gradient-to-tr from-emerald-600 via-teal-600 to-cyan-500 text-white shadow-xl shadow-emerald-600/35 hover:scale-105 active:scale-95 transition-all flex items-center justify-center cursor-pointer z-20"
        title={`Ghi giao dịch mới cho ${title}`}
      >
        <Plus size={26} strokeWidth={2.5} />
      </button>

      {/* Sub-modals for editing or adding directly inside detail view */}
      {(account || card) && (
        <BankImportModal isOpen={isImportOpen} onClose={() => setIsImportOpen(false)} defaultAccountId={(account || card)!.id} />
      )}
      {account && <ReconcileModal isOpen={isReconcileOpen} onClose={() => setIsReconcileOpen(false)} accountId={account.id} />}
      <EditTransactionModal
        isOpen={editingTx !== null}
        onClose={() => setEditingTx(null)}
        transaction={editingTx}
      />

      <AddTransactionModal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        initialType="out"
        defaultAccountId={target.id}
      />
    </div>,
    document.body
  );
};
