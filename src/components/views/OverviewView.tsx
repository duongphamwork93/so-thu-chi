import { spendAmount } from '../../utils/txKind';
import { incompleteDataFrom, lineSpend, periodTotals } from '../../utils/ledgerMath';
import { baseTxId } from '../../utils/txSplits';
import { useReportRecords } from '../../hooks/useReportRecords';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  TrendingUp,
  Clock,
  ChevronRight,
  Target,
  Wallet,
  CheckCircle2,
  Calendar,
  Layers,
  PieChart,
  Edit3,
  Plus,
  Users,
  Compass,
  HandCoins,
  BarChart3,
  AlertTriangle,
  Lock,
  CreditCard,
  PiggyBank,
  Repeat,
  Download,
} from 'lucide-react';
import { usePlus } from '../../context/PlusContext';
import { JarBudgetCard } from '../overview/JarBudgetCard';
import { CategoryCapsCard } from '../overview/CategoryCapsCard';
import { AutoPostedBanner } from '../overview/AutoPostedBanner';
import { IncomeBufferCard } from '../overview/IncomeBufferCard';
import { recurringDueDate, recurringTxId, useFinance } from '../../context/FinanceContext';
import { GoalsMiniList } from '../overview/GoalsMiniList';
import { CardsMiniRow } from '../overview/CardsMiniRow';
import { spendingByCap } from '../../utils/categoryCaps';
import { cardCycleSpentLikeBank } from '../../utils/cardSelfLimit';
import { recurringMatchState } from '../../utils/recurringMatch';
import { addDays, elapsedDaysInPeriod } from '../../utils/period';
import { CATEGORY_MAP } from '../../constants/categories';
import { CategoryIcon } from '../CategoryIcon';
import { ReportMode, ReportsView } from './ReportsView';
import { Transaction } from '../../types/finance';
import { EditTransactionModal } from '../modals/EditTransactionModal';
import {
  calculateDepositAccrued,
  calculateNetWorthBreakdown,
  formatDateVietnamese,
  formatVND,
  formatVNDShort,
  getTodayDateString,
  shiftMonthString,
} from '../../utils/formatters';
import { getCardStatementSummary } from '../../utils/creditCardStatement';
import { buildAuditSnapshot } from '../../utils/financialAudit';
import { BACKUP_REMIND_DAYS, daysSinceBackup } from '../../utils/backupReminder';

interface OverviewViewProps {
  onNavigateTab: (tab: any) => void;
  onOpenAddModal: () => void;
  onOpenAddForDate?: (dateStr: string) => void;
  onOpenVoice?: () => void;
  onOpenTripsContacts?: (tab: 'trips' | 'contacts') => void;
  onOpenDebts?: () => void;
  onOpenRecurring?: () => void;
  /** Lối tắt: ảnh hoá đơn vừa chọn → mở Ghi sổ ở chế độ Quét và quét ngay */
  onScanFiles?: (files: File[]) => void;
  /** Mở form thanh toán thẻ (từ ví → thẻ) */
  onPayCard?: (cardId: string, fromAccountId?: string) => void;
  onOpenGoals?: () => void;
  initialSection?: 'overview' | 'report';
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  onNavigateTab,
  onOpenAddModal,
  onOpenAddForDate,
  onOpenTripsContacts,
  onOpenDebts,
  onOpenRecurring,
  onPayCard,
  onOpenGoals,
  initialSection = 'overview',
}) => {
  const { data, currentMonth, recordRecurringNow, categoryMap } = useFinance();
  const { isInPeriod, getRangeForMonth, periodRange, plus, exportFullBackup } = usePlus();
  const reportRecords = useReportRecords();
  const [viewSection, setViewSection] = useState<'overview' | 'report'>(initialSection);
  const [reportModeIntent, setReportModeIntent] = useState<ReportMode>('member');
  const [reportTypeIntent, setReportTypeIntent] = useState<'out' | 'in'>('out');
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'caps' | 'jars' | 'cards'>('caps');
  // Khung "Cần chú ý ngay" mặc định thu gọn cho trang Tổng quan ngắn
  const [alertOpen, setAlertOpen] = useState(false);
  const [showFinDetail, setShowFinDetail] = useState(false);
  const [, setBackupTick] = useState(0); // vẽ lại sau khi sao lưu để ẩn lời nhắc
  // Lịch mặc định chỉ hiện tuần có hôm nay; bấm để mở cả tháng
  const [calExpanded, setCalExpanded] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);
  const goDetail = (t: 'caps' | 'jars' | 'cards') => {
    setDetailTab(t);
    setTimeout(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };

  useEffect(() => {
    setViewSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    setSelectedCalendarDate(null);
  }, [currentMonth]);

  // All transactions in the selected period (calendar month or payroll cycle)
  const monthTransactions = useMemo(
    () => reportRecords.filter(r => isInPeriod(r.date)),
    [reportRecords, isInPeriod]
  );

  // Calendar heatmap always follows calendar days of the selected month
  const calendarMonthTransactions = useMemo(
    () => data.records.filter(r => r.date && r.date.startsWith(currentMonth)),
    [data.records, currentMonth]
  );
  // Thu / chi từng ngày trên lịch: CÙNG hàm tính với Sổ thu chi (tách từng món: món mua hộ, món huỷ không tính)
  // Chi tiêu tính vào ngân sách của từng dòng gốc (sau tách món) — để chi tiết ngày giải thích đơn gộp
  const spendByBase = useMemo(() => {
    const m = new Map<string, number>();
    reportRecords.forEach(l => {
      if (!l.date || !l.date.startsWith(currentMonth)) return;
      const k = baseTxId(l.id);
      m.set(k, (m.get(k) || 0) + lineSpend(l, categoryMap));
    });
    return m;
  }, [reportRecords, currentMonth, categoryMap]);
  const calendarTotals = useMemo(
    () => periodTotals(reportRecords, `${currentMonth}-01`, `${currentMonth}-31`, categoryMap),
    [reportRecords, currentMonth, categoryMap]
  );

  // Tổng thu / chi kỳ đang xem — CÙNG bộ hàm tính với Sổ thu chi, Lịch, Báo cáo (utils/ledgerMath)
  const periodSum = useMemo(
    () => periodTotals(reportRecords, periodRange.start, periodRange.end, categoryMap),
    [reportRecords, periodRange.start, periodRange.end, categoryMap]
  );
  const totalIncome = periodSum.income;
  const totalExpense = periodSum.spend;
  const netSavings = totalIncome - totalExpense;

  // 5-Month Flow Comparison
  const fiveMonthStats = useMemo(() => {
    const months = [-4, -3, -2, -1, 0].map(offset => shiftMonthString(currentMonth, offset));
    const items = months.map(m => {
      const range = getRangeForMonth(m);
      const tot = periodTotals(reportRecords, range.start, range.end, categoryMap);
      const inc = tot.income;
      const exp = tot.spend;
      const parts = m.split('-');
      return {
        monthKey: m,
        label: `T${parseInt(parts[1], 10)}`,
        inc,
        exp,
        partialFrom: incompleteDataFrom(plus.openings, range.start, range.end),
      };
    });
    const maxVal = Math.max(1, ...items.map(i => Math.max(i.inc, i.exp)));
    const prevExp = items[3]?.exp || 0;
    const curExp = items[4]?.exp || 0;
    // Tháng trước thiếu dữ liệu (VD ngân hàng chỉ có từ 22/11) → không so % để tránh hiểu sai
    const prevPartial = items[3]?.partialFrom || null;
    const expChangePct =
      prevExp > 0 && !prevPartial ? Math.round(((curExp - prevExp) / prevExp) * 100) : null;
    return { items, maxVal, expChangePct, prevPartial, prevLabel: items[3]?.label || '' };
  }, [reportRecords, currentMonth, getRangeForMonth, categoryMap, plus.openings]);

  // Monthly Calendar Matrix (Monday - Sunday)
  const calendarGrid = useMemo(() => {
    const [y, m] = currentMonth.split('-').map(Number);
    const totalDays = new Date(y, m, 0).getDate();
    const firstWeekday = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 0 = T2, 6 = CN

    const byDate: Record<string, { inSum: number; outSum: number; txs: Transaction[] }> = {};
    calendarMonthTransactions.forEach(tx => {
      if (!byDate[tx.date]) {
        byDate[tx.date] = { inSum: 0, outSum: 0, txs: [] };
      }
      byDate[tx.date].txs.push(tx);
    });
    Object.entries(calendarTotals.byDay).forEach(([d, v]) => {
      if (!byDate[d]) byDate[d] = { inSum: 0, outSum: 0, txs: [] };
      byDate[d].inSum = v.income;
      byDate[d].outSum = v.spend;
    });

    const cells: Array<{
      dateStr?: string;
      day?: number;
      inSum: number;
      outSum: number;
      txCount: number;
    }> = [];

    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ inSum: 0, outSum: 0, txCount: 0 });
    }
    const pad = (n: number) => String(n).padStart(2, '0');
    for (let d = 1; d <= totalDays; d++) {
      const dateStr = `${currentMonth}-${pad(d)}`;
      const entry = byDate[dateStr];
      cells.push({
        dateStr,
        day: d,
        inSum: entry?.inSum || 0,
        outSum: entry?.outSum || 0,
        txCount: entry?.txs.length || 0,
      });
    }

    return { cells, byDate };
  }, [currentMonth, calendarMonthTransactions, calendarTotals]);

  // Total balance & net worth breakdown
  const paymentAccounts = data.accts.filter(a => a.type !== 'invest');
  const totalLiquidCash = paymentAccounts.reduce((sum, a) => sum + a.balance, 0);
  // Khả năng trả thẻ: DÙNG CHUNG cách tính An toàn / Sát ngưỡng / Nguy hiểm với Cố vấn AI (buildAuditSnapshot).
  // Chia theo hạn từng thẻ; chi mới sau ngày sao kê thuộc kỳ sau, không tính vào số phải trả đợt này.
  const liqSnap = useMemo(
    () => buildAuditSnapshot({ data, plus, categoryMap, range: periodRange, todayStr: getTodayDateString() }),
    [data, plus, categoryMap, periodRange]
  );
  const liq = liqSnap.liquidity;
  const liqCards = liqSnap.cards
    .filter(c => c.statementDue > 0 || c.newCharges > 0)
    .sort((a, b) => (a.statementDue > 0 ? a.dueDate : '9') .localeCompare(b.statementDue > 0 ? b.dueDate : '9'));
  const sumAmt = (arr: Array<{ amount: number }>) => arr.reduce((t, x) => t + x.amount, 0);
  const incomeSoon = sumAmt(liq.sources.incomeOnTime);
  const depsSoon = sumAmt(liq.sources.depositsMaturing);
  const nextCycleTotal = liqSnap.cards.reduce((t, c) => t + c.newCharges, 0);
  const LIQ_LABEL = { safe: 'An toàn', warning: 'Sát ngưỡng', danger: 'Nguy hiểm' } as const;
  const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const netWorthData = calculateNetWorthBreakdown(data, plus);
  const totalAssetsPlus = netWorthData.totalGrossAssets + netWorthData.receivables;
  const totalDebtMinus = netWorthData.totalLiabilities;

  // Budget calculations
  const monthlyBudget = data.settings.budget || 0;
  const budgetPct = monthlyBudget > 0 ? Math.round((totalExpense / monthlyBudget) * 100) : 0;
  const budgetRemaining = monthlyBudget - totalExpense;

  const now = new Date();
  const [currentY, currentM] = currentMonth.split('-').map(Number);
  const todayStr = getTodayDateString();
  const daysRemainingInMonth =
    todayStr > periodRange.end
      ? 0
      : todayStr < periodRange.start
      ? periodRange.totalDays
      : Math.max(0, Math.round((Date.parse(periodRange.end) - Date.parse(todayStr)) / 86_400_000));

  // Smart due reminders
  const dueItems: Array<{
    id: string;
    type: 'card' | 'dep' | 'debt' | 'rec';
    title: string;
    subtitle: string;
    amount?: number;
    badge: string;
    isUrgent?: boolean;
    action?: () => void;
  }> = [];

  const todayDay = now.getDate();
  data.cards.forEach(card => {
    const stmt = getCardStatementSummary(card, data.records, todayStr, plus.stmtOverrides);
    if (stmt.remainingDue > 0 && stmt.daysUntilDue <= 7) {
      dueItems.push({
        id: card.id,
        type: 'card',
        title: `Sao kê thẻ ${card.name} (${stmt.statementMonthLabel})`,
        subtitle: `Chốt ${stmt.statementDateShort} • Hạn thanh toán ${stmt.dueDateShort}`,
        amount: stmt.remainingDue,
        badge:
          stmt.daysUntilDue < 0
            ? `Quá hạn ${Math.abs(stmt.daysUntilDue)} ngày`
            : stmt.daysUntilDue === 0
            ? 'Hạn hôm nay'
            : `Còn ${stmt.daysUntilDue} ngày`,
        isUrgent: stmt.daysUntilDue <= 3,
      });
    }
  });

  data.deps
    .filter(d => !d.closed)
    .forEach(dep => {
      const { daysToMaturity, accrued } = calculateDepositAccrued(dep);
      if (daysToMaturity <= 14) {
        const overdue = daysToMaturity < 0;
        dueItems.push({
          id: dep.id,
          type: 'dep',
          title: overdue
            ? `Sổ tiết kiệm ${dep.bank} đã đáo hạn ${-daysToMaturity} ngày — cần cập nhật tái tục / tất toán`
            : daysToMaturity === 0
            ? `Sổ tiết kiệm ${dep.bank} đáo hạn hôm nay`
            : `Sổ tiết kiệm ${dep.bank} sắp đáo hạn`,
          subtitle: `Gốc ${formatVNDShort(dep.amount)} + Lãi ${overdue ? 'tới ngày đáo hạn' : 'dự tính'} ${formatVNDShort(accrued)}`,
          amount: dep.amount,
          badge: overdue ? `Đã đáo hạn ${-daysToMaturity} ngày` : daysToMaturity === 0 ? 'Đáo hạn hôm nay' : `Còn ${daysToMaturity} ngày`,
          isUrgent: overdue || daysToMaturity === 0,
        });
      }
    });

  data.debts
    .filter(d => !d.closed && d.dueDate)
    .forEach(debt => {
      const remaining = debt.amount - (debt.paidAmount || 0);
      dueItems.push({
        id: debt.id,
        type: 'debt',
        title: debt.dir === 'lend' ? `Thu nợ: ${debt.targetName}` : `Trả nợ: ${debt.targetName}`,
        subtitle: debt.name,
        amount: remaining,
        badge: `Hạn: ${debt.dueDate?.slice(8)}/${debt.dueDate?.slice(5, 7)}`,
        isUrgent: false,
      });
    });

  // ----- TẦNG 1: KPI (chi tiêu thực: bỏ "không tính báo cáo", trả nợ thẻ, mua hộ) -----
  const kpiSpent = totalExpense;
  const kpiBudget = data.settings.budget || 0;
  const kpiLeft = kpiBudget - kpiSpent;
  const kpiPct = kpiBudget > 0 ? Math.round((kpiSpent / kpiBudget) * 100) : 0;
  const kpiSaveTarget = Math.max(0, (plus.monthlyIncome || 0) - kpiBudget);
  // Dự báo tiết kiệm cuối kỳ theo LƯƠNG ĐÃ VỀ (không dùng thu nhập định mức): thu đã ghi − chi dự kiến cả kỳ,
  // chi dự kiến = chi đã ghi + nhịp chi trung bình mỗi ngày đến nay × số ngày còn lại.
  const kpiElapsed = elapsedDaysInPeriod(periodRange, todayStr);
  const kpiPace = kpiElapsed > 0 ? totalExpense / kpiElapsed : 0;
  const kpiForecastSpend = totalExpense + Math.round(kpiPace * daysRemainingInMonth);
  const kpiForecastSave = totalIncome - kpiForecastSpend;

  // ----- TẦNG 2: cảnh báo -----
  const capSpent = useMemo(
    () => spendingByCap(plus.categoryCaps, reportRecords, categoryMap, periodRange.start, periodRange.end),
    [plus.categoryCaps, reportRecords, categoryMap, periodRange.start, periodRange.end]
  );
  // Việc cần làm (đáo hạn, sao kê, nợ, khoản định kỳ) hiện thành dòng có biểu tượng;
  // nhóm chi / thẻ gần hoặc vượt trần gom thành danh sách thanh tiến độ cho gọn.
  type AlertTask = {
    key: string;
    tone: 'red' | 'amber';
    kind: 'card' | 'dep' | 'debt' | 'rec' | 'backup';
    title: string;
    meta: string;
    onClick: () => void;
  };
  type AlertCap = { key: string; name: string; pct: number; onClick: () => void };
  const alertTasks: AlertTask[] = [];
  const alertCaps: AlertCap[] = [];
  dueItems.forEach(item => {
    const amountStr = item.amount !== undefined ? formatVNDShort(item.amount) : '';
    let title = item.title;
    let meta = [amountStr, item.badge].filter(Boolean).join(' · ');
    if (item.type === 'card') {
      title = item.title.replace(/^Sao kê thẻ /, '').replace(/\s*\(.*\)$/, '');
      meta = [`Sao kê ${item.title.match(/\(([^)]*)\)$/)?.[1] || ''}`.trim(), amountStr, item.badge]
        .filter(Boolean)
        .join(' · ');
    } else if (item.type === 'dep') {
      title = item.title.replace(/\s+(đã đáo hạn|đáo hạn hôm nay|sắp đáo hạn).*$/, '');
      meta = [item.badge, amountStr].filter(Boolean).join(' · ') + (item.isUrgent ? ' · cần tái tục / tất toán' : '');
    }
    alertTasks.push({
      key: `due_${item.id}`,
      tone: item.isUrgent ? 'red' : 'amber',
      kind: item.type,
      title,
      meta,
      onClick: () => (item.type === 'card' ? goDetail('cards') : onNavigateTab('assets')),
    });
  });
  {
    const monthKey = todayStr.slice(0, 7);
    const limitDate = addDays(todayStr, 7);
    const existing = new Set(data.records.map(r => r.id));
    data.recs
      .filter(r => r.type === 'out' && r.autoRecord !== false && r.amount > 0)
      .forEach(r => {
        const due = recurringDueDate(r.dayOfMonth, monthKey);
        if (existing.has(recurringTxId(r.id, monthKey))) return;
        const match = recurringMatchState(r, monthKey, data.records, plus.recurringLinks);
        if (match.kind === 'linked') return;
        if (match.kind === 'candidate') {
          // Có giao dịch giống (bạn tự ghi?) → app không tự ghi; nhắc bạn xác nhận, kể cả khi đã quá hạn
          if (due > limitDate || (r.lastRecorded || '').slice(0, 7) >= monthKey) return;
          alertTasks.push({
            key: `rec_${r.id}`,
            tone: 'amber',
            kind: 'rec',
            title: `${r.name}: đã ghi rồi?`,
            meta: `${formatVNDShort(r.amount)} · Giống giao dịch ${match.tx.date.slice(8, 10)}/${match.tx.date.slice(5, 7)} · bấm để xác nhận`,
            onClick: () => onOpenRecurring?.(),
          });
          return;
        }
        if (due < todayStr || due > limitDate) return;
        alertTasks.push({
          key: `rec_${r.id}`,
          tone: due <= addDays(todayStr, 2) ? 'red' : 'amber',
          kind: 'rec',
          title: r.name,
          meta: `${formatVNDShort(r.amount)} · Định kỳ ngày ${due.slice(8, 10)}/${due.slice(5, 7)}`,
          onClick: () => onOpenRecurring?.(),
        });
      });
  }
  {
    // Nhắc sao lưu JSON định kỳ (mỗi 14 ngày, tính riêng trên máy này). Bấm = tải file sao lưu ngay.
    const since = daysSinceBackup();
    if (since === null || since >= BACKUP_REMIND_DAYS) {
      alertTasks.push({
        key: 'backup',
        tone: 'amber',
        kind: 'backup',
        title: 'Sao lưu dữ liệu (JSON)',
        meta: since === null ? 'Máy này · chưa sao lưu lần nào · bấm để tải file' : `Máy này · ${since} ngày chưa sao lưu · bấm để tải file`,
        onClick: () => {
          exportFullBackup();
          setBackupTick(t => t + 1);
        },
      });
    }
  }
  plus.categoryCaps.forEach(c => {
    const used = capSpent[c.id] || 0;
    if (c.amount <= 0 || used < c.amount * 0.8) return;
    alertCaps.push({
      key: `cap_${c.id}`,
      name: c.name.replace(/\s*\(.*\)$/, ''),
      pct: Math.round((used / c.amount) * 100),
      onClick: () => goDetail('caps'),
    });
  });
  data.cards.forEach(card => {
    const limit = plus.cardSelfLimits?.[card.id] || 0;
    if (!limit) return;
    const spentCard = cardCycleSpentLikeBank(card, data, plus.stmtOverrides, todayStr, todayStr, plus.deletedTxIds).spent;
    if (spentCard < limit * 0.8) return;
    alertCaps.push({
      key: `lim_${card.id}`,
      name: `Trần thẻ ${card.name}`,
      pct: Math.round((spentCard / limit) * 100),
      onClick: () => goDetail('cards'),
    });
  });
  alertTasks.sort((x, y) => (x.tone === y.tone ? 0 : x.tone === 'red' ? -1 : 1));
  alertCaps.sort((x, y) => y.pct - x.pct);
  const alertCount = alertTasks.length + alertCaps.length;
  const alertCapsOver = alertCaps.filter(c => c.pct >= 100).length;
  const ALERT_CAPS_SHOWN = 4;
  const ALERT_TASKS_COLLAPSED = 2;

  const openSpecificReport = (mode: ReportMode, type: 'out' | 'in' = 'out') => {
    setReportModeIntent(mode);
    setReportTypeIntent(type);
    setViewSection('report');
  };

  const selectedDayData = selectedCalendarDate ? calendarGrid.byDate[selectedCalendarDate] : null;

  // Lịch thu gọn: chỉ hàng tuần chứa ngày đang chọn / hôm nay (không có thì tuần đầu)
  const calendarVisibleCells = (() => {
    const all = calendarGrid.cells.map((cell, idx) => ({ cell, idx }));
    if (calExpanded) return all;
    const focus = selectedCalendarDate || todayStr;
    const at = calendarGrid.cells.findIndex(c => c.dateStr === focus);
    const row = at >= 0 ? Math.floor(at / 7) : 0;
    return all.slice(row * 7, row * 7 + 7);
  })();

  return (
    <div className="space-y-4 pb-6">
      {/* 0. Top Section Segmented Bar */}
      <div className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl gap-1">
        <button
          type="button"
          onClick={() => setViewSection('overview')}
          className={`min-h-[42px] py-2.5 px-2 text-xs sm:text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            viewSection === 'overview'
              ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Layers size={16} className={viewSection === 'overview' ? 'text-emerald-600 dark:text-emerald-400' : ''} />
          <span>Tổng Quan Tài Chính</span>
        </button>

        <button
          type="button"
          onClick={() => setViewSection('report')}
          className={`min-h-[42px] py-2.5 px-2 text-xs sm:text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            viewSection === 'report'
              ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <PieChart size={16} className={viewSection === 'report' ? 'text-emerald-600 dark:text-emerald-400' : ''} />
          <span>Báo Cáo Chi Tiêu & Con</span>
        </button>
      </div>

      {viewSection === 'report' ? (
        <ReportsView
          onOpenAddModal={onOpenAddModal}
          initialMode={reportModeIntent}
          initialType={reportTypeIntent}
        />
      ) : (
        <>
          {/* 0b. Thông báo khoản định kỳ vừa tự ghi sổ */}
          <AutoPostedBanner onOpenManager={() => onOpenRecurring?.()} />

          {/* ========== TẦNG 1 — KPI THÁNG ========== */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {/* 1. Đã chi */}
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm min-w-0">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Đã chi {plus.periodMode === 'payroll' ? 'kỳ này' : 'tháng này'}</p>
              <p className="money-mask text-base sm:text-lg font-black tabular-nums text-slate-900 dark:text-white truncate">{formatVND(kpiSpent)}</p>
              {kpiBudget > 0 ? (
                <>
                  <div className="h-1.5 mt-1 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${kpiPct >= 100 ? 'bg-rose-500' : kpiPct >= 85 ? 'bg-amber-500' : 'bg-green-500'}`}
                      style={{ width: `${Math.max(0, Math.min(100, kpiPct))}%` }}
                    />
                  </div>
                  <p className="text-[10.5px] text-slate-400 mt-0.5 tabular-nums">
                    / <span className="money-mask">{formatVNDShort(kpiBudget)}</span> ({kpiPct}%)
                  </p>
                </>
              ) : (
                <button type="button" onClick={() => onNavigateTab('settings')} className="text-[10.5px] font-semibold text-emerald-600 hover:underline cursor-pointer">
                  Đặt ngân sách tháng ›
                </button>
              )}
            </div>
            {/* 2. Còn được tiêu */}
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm min-w-0">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                Còn được tiêu <span className="font-normal text-slate-400">· ngân sách</span>
              </p>
              <p
                className={`money-mask text-base sm:text-lg font-black tabular-nums truncate ${
                  kpiLeft < 0 ? 'text-rose-600' : kpiBudget > 0 && kpiLeft < kpiBudget * 0.15 ? 'text-amber-600' : 'text-green-600 dark:text-green-400'
                }`}
              >
                {kpiLeft < 0 ? '−' : ''}
                {formatVND(Math.abs(kpiLeft))}
              </p>
              <p className="text-[10.5px] text-slate-400 mt-0.5">
                {kpiLeft < 0 ? 'Đã vượt ngân sách' : `Còn ${daysRemainingInMonth} ngày`}
                {kpiLeft >= 0 && daysRemainingInMonth > 0 && (
                  <span className="money-mask"> · ~{formatVNDShort(Math.floor(kpiLeft / daysRemainingInMonth / 1000) * 1000)}/ngày</span>
                )}
              </p>
            </div>
            {/* 3. Tiết kiệm: tách rõ THỰC TẾ (thu đã về − chi), KẾ HOẠCH (thu định mức − ngân sách) và DỰ BÁO cuối kỳ */}
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm min-w-0">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Tiết kiệm thực tế đến hôm nay</p>
              <p
                className={`money-mask text-base sm:text-lg font-black tabular-nums truncate ${
                  netSavings >= 0 ? 'text-violet-700 dark:text-violet-300' : 'text-rose-600'
                }`}
              >
                {netSavings < 0 ? '−' : ''}
                {formatVND(Math.abs(netSavings))}
              </p>
              <p className="text-[10.5px] text-slate-400 mt-0.5 leading-snug">
                Thu đã về <span className="money-mask">{formatVNDShort(totalIncome)}</span> − chi{' '}
                <span className="money-mask">{formatVNDShort(totalExpense)}</span>
              </p>
              {daysRemainingInMonth > 0 && kpiElapsed > 0 && (
                <p className={`text-[10.5px] font-semibold mt-0.5 leading-snug ${kpiForecastSave < 0 ? 'text-rose-600' : 'text-slate-600 dark:text-slate-300'}`}>
                  Dự báo cuối kỳ{' '}
                  <span className="money-mask">
                    {kpiForecastSave < 0 ? '−' : ''}
                    {formatVNDShort(Math.abs(kpiForecastSave))}
                  </span>
                  <span className="font-normal text-slate-400">
                    {' '}(theo thu đã về, chi ~<span className="money-mask">{formatVNDShort(Math.round(kpiPace / 1000) * 1000)}</span>/ngày)
                  </span>
                </p>
              )}
              {kpiSaveTarget > 0 && (
                <p className="text-[10.5px] text-slate-400 mt-0.5 leading-snug">
                  Kế hoạch <span className="money-mask">{formatVNDShort(kpiSaveTarget)}</span> (thu định mức{' '}
                  <span className="money-mask">{formatVNDShort(plus.monthlyIncome || 0)}</span> − ngân sách)
                </p>
              )}
            </div>
            {/* 4. Trả thẻ đợt này (thay ô "Tiền thực được tiêu" = tiền mặt − toàn bộ dư nợ): cùng cách tính An toàn / Sát ngưỡng / Nguy hiểm với Cố vấn AI; bấm để xem từng thẻ */}
            <button
              type="button"
              onClick={() => setShowFinDetail(v => !v)}
              aria-expanded={showFinDetail}
              className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm min-w-0 text-left cursor-pointer"
            >
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
                <span className="truncate">Trả thẻ đợt này</span>
                <ChevronRight size={13} className={`shrink-0 transition-transform ${showFinDetail ? '-rotate-90' : 'rotate-90'}`} />
              </p>
              <p className="money-mask text-base sm:text-lg font-black tabular-nums truncate text-slate-900 dark:text-white">
                {formatVND(liq.dueSoonTotal)}
              </p>
              <p className="text-[10.5px] mt-0.5 truncate">
                <span
                  className={`font-bold ${
                    liq.level === 'safe' ? 'text-emerald-600 dark:text-emerald-400' : liq.level === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-rose-600'
                  }`}
                >
                  {LIQ_LABEL[liq.level]}
                </span>
                {nextCycleTotal > 0 && (
                  <span className="text-slate-400">
                    {' '}· kỳ sau <span className="money-mask">{formatVNDShort(nextCycleTotal)}</span>
                  </span>
                )}
              </p>
            </button>
          </div>

          {/* Chi tiết trả thẻ theo từng hạn: chỉ hiện khi bấm ô trên, hoặc khi Sát ngưỡng / Nguy hiểm. */}
          {(showFinDetail || liq.level !== 'safe') && (
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-3 sm:p-4 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-2.5">
            {liq.level !== 'safe' && (
              <div
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-start gap-1.5 ${
                  liq.level === 'danger'
                    ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                    : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                }`}
              >
                <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                <span>
                  {liq.level === 'danger'
                    ? `Nguy hiểm: hạn ${liq.shortDate ? dmy(liq.shortDate) : ''} thiếu `
                    : `Sát ngưỡng: hạn ${liq.shortDate ? dmy(liq.shortDate) : ''} chỉ đủ nếu lương chậm về kịp hoặc rút sổ trước hạn (thiếu `}
                  <span className="money-mask">{formatVND(liq.shortAmount)}</span>
                  {liq.level === 'danger' ? ' kể cả khi rút hết sổ tiết kiệm — hạn chế quẹt thêm thẻ.' : ' nếu chỉ tính ví + lương đúng hẹn).'}
                </span>
              </div>
            )}
            <div className={showFinDetail || liq.level !== 'safe' ? 'space-y-1.5' : 'hidden'}>
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Phải trả đợt này, theo hạn từng thẻ</p>
              {liqCards.length === 0 && <p className="text-[11px] text-slate-400">Không có sao kê nào cần trả.</p>}
              {liqCards.map(c => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => goDetail('cards')}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-left cursor-pointer"
                >
                  <span className="min-w-0">
                    <span className="block text-[12px] font-bold text-slate-800 dark:text-slate-100 truncate">{c.name}</span>
                    <span className="block text-[10.5px] text-slate-400 truncate">
                      {c.statementDue > 0 ? `Hạn ${dmy(c.dueDate)}${c.daysUntilDue < 0 ? ' (quá hạn)' : ''}` : 'Sao kê đã trả'}
                      {c.newCharges > 0 && (
                        <>
                          {' '}· chi mới kỳ sau <span className="money-mask">{formatVND(c.newCharges)}</span>
                        </>
                      )}
                    </span>
                  </span>
                  <span className="money-mask text-[12.5px] font-extrabold tabular-nums text-amber-700 dark:text-amber-400 shrink-0">
                    {formatVND(c.statementDue)}
                  </span>
                </button>
              ))}
              <div className="grid grid-cols-3 gap-1.5 text-[10.5px] pt-1">
                <button
                  type="button"
                  onClick={() => onNavigateTab('assets')}
                  className="p-2 rounded-xl bg-cyan-50/70 dark:bg-cyan-950/30 text-left cursor-pointer min-w-0"
                >
                  <p className="font-semibold text-cyan-700 dark:text-cyan-300 truncate">Ví hiện có</p>
                  <p className="money-mask text-[12px] font-extrabold tabular-nums text-cyan-700 dark:text-cyan-300">{formatVND(liq.cashTotal)}</p>
                </button>
                <div className="p-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 min-w-0">
                  <p className="font-semibold text-emerald-700 dark:text-emerald-300 truncate">Lương, sổ về kịp</p>
                  <p className="money-mask text-[12px] font-extrabold tabular-nums text-emerald-700 dark:text-emerald-300">{formatVND(incomeSoon + depsSoon)}</p>
                </div>
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 min-w-0">
                  <p className="font-semibold text-slate-500 dark:text-slate-400 truncate">Chi mới kỳ sau</p>
                  <p className="money-mask text-[12px] font-extrabold tabular-nums text-slate-700 dark:text-slate-200">{formatVND(nextCycleTotal)}</p>
                </div>
              </div>
              {[...liq.sources.incomeOnTime, ...liq.sources.depositsMaturing].length > 0 && (
                <p className="text-[10.5px] text-slate-400 leading-snug">
                  Tính vào:{' '}
                  {[...liq.sources.incomeOnTime, ...liq.sources.depositsMaturing]
                    .map(x => `${x.name} ${dmy(x.date)}`)
                    .join(' · ')}
                  {liq.sources.incomeLate.length > 0 && ` · Chưa tính (quá ngày chưa về): ${liq.sources.incomeLate.map(x => x.name).join(', ')}`}
                </p>
              )}
              {!liq.sources.hasIncomeSchedule && (
                <p className="text-[10.5px] text-amber-700 dark:text-amber-300 leading-snug">
                  Chưa khai lương ở Khoản định kỳ (tắt tự ghi) nên app chưa biết lương sắp về.
                </p>
              )}
              <p className="text-[10.5px] text-slate-400">
                Tài sản ròng <span className="money-mask font-semibold">{formatVND(netWorthData.netWorth)}</span> · Tổng có{' '}
                <span className="money-mask">{formatVNDShort(totalAssetsPlus)}</span> · Tổng nợ{' '}
                <span className="money-mask">{formatVNDShort(totalDebtMinus)}</span>
              </p>
            </div>
          </div>
          )}

          {/* ========== TẦNG 2 — CẦN CHÚ Ý NGAY (tự ẩn khi không có) ========== */}
          {alertCount > 0 && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-amber-900/60 overflow-hidden">
              <button
                type="button"
                onClick={() => setAlertOpen(o => !o)}
                className="w-full px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5 cursor-pointer"
                aria-expanded={alertOpen}
              >
                <AlertTriangle size={13} /> Cần chú ý ngay
                <span className="normal-case tracking-normal font-bold text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                  {alertCount}
                </span>
                <span className="ml-auto flex items-center gap-0.5 normal-case tracking-normal text-[12px] font-bold text-slate-500 dark:text-slate-400">
                  {alertOpen ? 'Thu gọn' : 'Xem hết'}
                  <ChevronRight size={14} className={`transition-transform ${alertOpen ? '-rotate-90' : 'rotate-90'}`} />
                </span>
              </button>

              {alertTasks.length > 0 && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                  {(alertOpen ? alertTasks : alertTasks.slice(0, ALERT_TASKS_COLLAPSED)).map(t => {
                    const Icon = t.kind === 'card' ? CreditCard : t.kind === 'dep' ? PiggyBank : t.kind === 'debt' ? HandCoins : t.kind === 'backup' ? Download : Repeat;
                    const toneText = t.tone === 'red' ? 'text-rose-600 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300';
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={t.onClick}
                        className={`w-full flex items-center gap-2.5 px-3 text-left cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 active:bg-slate-100 transition-colors ${
                          alertOpen ? 'py-2.5' : 'py-2'
                        }`}
                      >
                        <span
                          className={`shrink-0 rounded-lg flex items-center justify-center ${alertOpen ? 'w-8 h-8' : 'w-6 h-6'} ${
                            t.tone === 'red'
                              ? 'bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300'
                              : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          <Icon size={alertOpen ? 16 : 13} />
                        </span>
                        {alertOpen ? (
                          <span className="min-w-0 flex-1">
                            <span className="block text-[13px] font-bold text-slate-800 dark:text-slate-100 truncate">{t.title}</span>
                            <span className={`block text-[11.5px] font-semibold leading-snug money-mask ${toneText}`}>{t.meta}</span>
                          </span>
                        ) : (
                          <span className="min-w-0 flex-1 flex items-baseline gap-2">
                            <span className="text-[12.5px] font-bold text-slate-800 dark:text-slate-100 truncate">{t.title}</span>
                            <span className={`ml-auto shrink-0 text-[11.5px] font-semibold money-mask ${toneText}`}>
                              {t.meta.split(' · ')[t.kind === 'card' ? 2 : t.kind === 'dep' ? 0 : 1] || t.meta.split(' · ')[0]}
                            </span>
                          </span>
                        )}
                        <ChevronRight size={15} className="shrink-0 text-slate-300 dark:text-slate-600" />
                      </button>
                    );
                  })}
                </div>
              )}

              {alertCaps.length > 0 && !alertOpen && (
                <button
                  type="button"
                  onClick={() => goDetail('caps')}
                  className="w-full flex items-center gap-2.5 px-3 py-2 border-t border-slate-100 dark:border-slate-800 text-left cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60"
                >
                  <span
                    className={`shrink-0 w-6 h-6 rounded-lg flex items-center justify-center ${
                      alertCapsOver > 0
                        ? 'bg-rose-100 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                    }`}
                  >
                    <PieChart size={13} />
                  </span>
                  <span className="min-w-0 flex-1 flex items-baseline gap-2">
                    <span className="text-[12.5px] font-bold text-slate-800 dark:text-slate-100 truncate">
                      {alertCapsOver > 0 ? `${alertCapsOver} nhóm vượt trần` : `${alertCaps.length} nhóm sắp chạm trần`}
                    </span>
                    <span
                      className={`ml-auto shrink-0 text-[11.5px] font-semibold ${
                        alertCaps[0].pct >= 100 ? 'text-rose-600 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      cao nhất {alertCaps[0].pct}%
                    </span>
                  </span>
                  <ChevronRight size={15} className="shrink-0 text-slate-300 dark:text-slate-600" />
                </button>
              )}

              {!alertOpen && alertTasks.length > ALERT_TASKS_COLLAPSED && (
                <button
                  type="button"
                  onClick={() => setAlertOpen(true)}
                  className="w-full py-1.5 border-t border-slate-100 dark:border-slate-800 text-[12px] font-bold text-slate-500 dark:text-slate-400 cursor-pointer"
                >
                  + {alertTasks.length - ALERT_TASKS_COLLAPSED} việc khác
                </button>
              )}

              {alertCaps.length > 0 && alertOpen && (
                <div className="border-t border-slate-100 dark:border-slate-800 px-3 pt-2.5 pb-2">
                  <p className="text-[11.5px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                    {alertCapsOver > 0
                      ? `${alertCapsOver} nhóm vượt trần${alertCaps.length > alertCapsOver ? `, ${alertCaps.length - alertCapsOver} nhóm sắp chạm trần` : ''}`
                      : `${alertCaps.length} nhóm sắp chạm trần`}
                  </p>
                  <div className="space-y-1">
                    {alertCaps.slice(0, ALERT_CAPS_SHOWN).map(c => {
                      const over = c.pct >= 100;
                      return (
                        <button
                          key={c.key}
                          type="button"
                          onClick={c.onClick}
                          className="w-full grid grid-cols-[minmax(0,1fr)_4.5rem_3rem] items-center gap-2.5 py-1 text-left cursor-pointer active:opacity-70"
                        >
                          <span className="text-[12.5px] font-semibold text-slate-700 dark:text-slate-200 truncate">{c.name}</span>
                          <span className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <span
                              className={`block h-full rounded-full ${over ? 'bg-rose-500' : 'bg-amber-400'}`}
                              style={{ width: `${Math.min(100, c.pct)}%` }}
                            />
                          </span>
                          <span
                            className={`text-right text-[12.5px] font-bold tabular-nums ${
                              over ? 'text-rose-600 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {c.pct}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => goDetail('caps')}
                    className="mt-1.5 w-full flex items-center justify-center gap-1 py-1.5 rounded-xl text-[12px] font-bold text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                  >
                    {alertCaps.length > ALERT_CAPS_SHOWN ? `Xem cả ${alertCaps.length} nhóm` : 'Xem trần chi tiêu'}
                    <ChevronRight size={14} />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ========== TẦNG 3 — CHI TIẾT DẠNG TAB ========== */}
          <div ref={detailRef} className="space-y-3 scroll-mt-24">
            <div className="grid grid-cols-3 p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl gap-1">
              {(
                [
                  { k: 'caps', label: 'Trần chi tiêu' },
                  { k: 'jars', label: '6 Hũ & Quỹ' },
                  { k: 'cards', label: 'Thẻ & Giao dịch' },
                ] as const
              ).map(t => (
                <button
                  key={t.k}
                  type="button"
                  onClick={() => setDetailTab(t.k)}
                  className={`min-h-[38px] px-1.5 rounded-xl text-[11.5px] sm:text-sm font-bold transition-all cursor-pointer ${
                    detailTab === t.k
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {detailTab === 'caps' && <CategoryCapsCard />}

            {detailTab === 'jars' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-start">
                <JarBudgetCard onOpenJarReport={() => openSpecificReport('sixjars', 'out')} />
                <GoalsMiniList onOpenGoals={onOpenGoals} />
              </div>
            )}

            {detailTab === 'cards' && (
              <div className="space-y-3">
                <CardsMiniRow onPayCard={id => onPayCard?.(id)} onOpenCards={() => onNavigateTab('assets')} />
              {/* Giao dịch gần đây */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                Giao dịch gần đây
              </span>
              <button
                type="button"
                onClick={() => onNavigateTab('ledger')}
                className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                <span>Xem tất cả ({data.records.length})</span>
                <ChevronRight size={14} />
              </button>
            </div>

            {monthTransactions.length === 0 ? (
              <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 border border-dashed border-slate-300 dark:border-slate-800 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCircle2 size={24} />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                    Chưa có ghi chép nào trong {plus.periodMode === 'payroll' ? 'kỳ lương này' : 'tháng này'}
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Chạm nút (+) hoặc nút Ghi bằng giọng nói để thêm giao dịch ngay
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenAddModal}
                  className="min-h-[44px] px-5 py-2.5 bg-emerald-600 text-white rounded-2xl text-xs sm:text-sm font-bold shadow-sm shadow-emerald-500/20 hover:bg-emerald-700 active:scale-95 transition-all cursor-pointer"
                >
                  + Ghi giao dịch ngay
                </button>
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 rounded-3xl divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
                {monthTransactions.slice(0, 10).map(tx => {
                  const cat = categoryMap[tx.cat] || CATEGORY_MAP[tx.cat] || { name: 'Khác' };
                  const isExpense = tx.type === 'out';
                  const account = data.accts.find(a => a.id === tx.accountId);
                  const card = !account ? data.cards.find(c => c.id === tx.accountId) : undefined;
                  const payLabel = account ? account.name : card ? card.name : '';

                  return (
                    <div
                      key={tx.id}
                      onClick={() => setEditingTx(tx)}
                      className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors cursor-pointer group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CategoryIcon catKey={tx.cat} size="md" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {tx.note || cat.name}
                          </p>
                          <div className="flex items-center gap-1.5 text-xs text-slate-400 flex-wrap">
                            <span>{formatDateVietnamese(tx.date)}</span>
                            {payLabel && (
                              <>
                                <span>·</span>
                                <span className="truncate max-w-[120px] font-medium text-slate-500 dark:text-slate-400">
                                  {payLabel}
                                </span>
                              </>
                            )}
                            {tx.tripName && (
                              <>
                                <span>·</span>
                                <span className="truncate max-w-[100px] text-emerald-600 dark:text-emerald-400 font-medium">
                                  {tx.tripName}
                                </span>
                              </>
                            )}
                            {tx.excludeFromReport && (
                              <>
                                <span>·</span>
                                <span className="text-[11px] italic text-slate-400">Không tính BC</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <span
                            className={`money-mask font-bold text-sm sm:text-base tabular-nums ${
                              isExpense ? 'text-rose-500' : tx.type === 'refund' ? 'text-sky-600 dark:text-sky-400' : 'text-green-600 dark:text-green-400'
                            }`}
                          >
                            {tx.type === 'refund' ? '↩ +' : isExpense ? '-' : '+'}
                            {formatVND(tx.amount)}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setEditingTx(tx);
                          }}
                          className="w-9 h-9 rounded-xl flex items-center justify-center bg-slate-50 dark:bg-slate-800/80 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer"
                          title="Sửa giao dịch"
                        >
                          <Edit3 size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
              </div>
            )}
          </div>

          {/* VÙNG ĐỆM CHỜ THU NHẬP GIỮA THÁNG */}
          <IncomeBufferCard onOpenRecurring={onOpenRecurring} onPayCard={onPayCard} onOpenGoals={onOpenGoals} />

          {/* 2. CARD 2: TÌNH HÌNH THU CHI THÁNG NÀY + SO SÁNH 5 THÁNG */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 size={16} className="text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Thu Chi {plus.periodMode === 'payroll' ? 'Kỳ Lương Này' : 'Tháng Này'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => openSpecificReport('category', 'out')}
                className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                <span>Báo cáo</span>
                <ChevronRight size={14} />
              </button>
            </div>

            {/* 5-Month Comparison + This Month Totals */}
            <div className="grid grid-cols-12 gap-3 items-center">
              {/* Compact 5-month grouped vertical bars */}
              <div className="col-span-12 sm:col-span-6 bg-slate-50 dark:bg-slate-800/60 rounded-2xl p-3.5 border border-slate-100 dark:border-slate-700/60 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-slate-600 dark:text-slate-300">
                    Xu hướng 5 tháng gần nhất
                  </span>
                  {fiveMonthStats.expChangePct !== null && (
                    <span
                      className={`font-bold ${
                        fiveMonthStats.expChangePct > 0 ? 'text-rose-500' : 'text-green-600 dark:text-green-400'
                      }`}
                    >
                      Chi {fiveMonthStats.expChangePct > 0 ? `+${fiveMonthStats.expChangePct}%` : `${fiveMonthStats.expChangePct}%`} vs T.trước
                    </span>
                  )}
                  {fiveMonthStats.prevPartial && (
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      {fiveMonthStats.prevLabel} dữ liệu chưa đủ (từ {fiveMonthStats.prevPartial.slice(8)}/{fiveMonthStats.prevPartial.slice(5, 7)}) — chưa so sánh
                    </span>
                  )}
                </div>

                <div className="h-28 flex items-end justify-between gap-2 pt-2">
                  {fiveMonthStats.items.map((item, idx) => {
                    const incH = item.inc > 0 ? Math.max(8, Math.round((item.inc / fiveMonthStats.maxVal) * 100)) : 4;
                    const expH = item.exp > 0 ? Math.max(8, Math.round((item.exp / fiveMonthStats.maxVal) * 100)) : 4;
                    const isCurrent = idx === 4;
                    return (
                      <div key={item.monthKey} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                        <div className="w-full flex items-end justify-center gap-1 h-full">
                          <div
                            className={`w-2.5 sm:w-3 rounded-t-md transition-all ${
                              isCurrent ? 'bg-green-500' : 'bg-green-400/70'
                            }`}
                            style={{ height: `${incH}%` }}
                            title={`${item.label} Thu: ${formatVND(item.inc)}`}
                          />
                          <div
                            className={`w-2.5 sm:w-3 rounded-t-md transition-all ${
                              isCurrent ? 'bg-rose-500' : 'bg-rose-400/70'
                            }`}
                            style={{ height: `${expH}%` }}
                            title={`${item.label} Chi: ${formatVND(item.exp)}`}
                          />
                        </div>
                        <span
                          className={`text-[10px] font-bold ${
                            isCurrent ? 'text-slate-900 dark:text-white' : 'text-slate-400'
                          }`}
                        >
                          {item.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Tổng thu · Tổng chi · Chênh lệch — gộp thành một hàng nhỏ */}
              <div className="col-span-12 sm:col-span-6 grid grid-cols-3 gap-1.5 text-center">
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40">
                  <p className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-green-500" /> Thu
                  </p>
                  <p className="money-mask text-[12.5px] font-black text-green-600 dark:text-green-400 tabular-nums truncate">
                    +{formatVNDShort(totalIncome)}
                  </p>
                </div>
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40">
                  <p className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-rose-500" /> Chi
                  </p>
                  <p className="money-mask text-[12.5px] font-black text-rose-500 tabular-nums truncate">
                    -{formatVNDShort(totalExpense)}
                  </p>
                </div>
                <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/40">
                  <p className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1">
                    <span className={`w-2 h-2 rounded-full ${netSavings >= 0 ? 'bg-cyan-500' : 'bg-amber-500'}`} /> Chênh lệch
                  </p>
                  <p className={`money-mask text-[12.5px] font-black tabular-nums truncate ${netSavings >= 0 ? 'text-cyan-600 dark:text-cyan-400' : 'text-amber-500'}`}>
                    {netSavings < 0 ? '-' : ''}{formatVNDShort(Math.abs(netSavings))}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 3. LỊCH THU CHI THEO THÁNG (MISA MONTHLY CALENDAR HEATMAP) */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calendar size={16} className="text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  Lịch Thu Chi Tháng {currentM}/{currentY}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('ledger')}
                className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                <span>Lịch sử ghi chép</span>
                <ChevronRight size={14} />
              </button>
            </div>

            {/* Weekday Header */}
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-slate-400">
              {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(d => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>

            {/* Days Matrix */}
            <div className="grid grid-cols-7 gap-1">
              {calendarVisibleCells.map(({ cell, idx }) => {
                if (!cell.dateStr || !cell.day) {
                  return <div key={`empty_${idx}`} className="h-14 sm:h-16 rounded-xl bg-slate-50/40 dark:bg-slate-800/20" />;
                }

                const isToday = cell.dateStr === todayStr;
                const isSelected = cell.dateStr === selectedCalendarDate;

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() =>
                      setSelectedCalendarDate(prev => (prev === cell.dateStr ? null : cell.dateStr!))
                    }
                    className={`h-14 sm:h-16 p-1 rounded-xl border flex flex-col items-center justify-between transition-all cursor-pointer overflow-hidden ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-50/90 dark:bg-emerald-950/50 ring-1 ring-emerald-500/40'
                        : isToday
                        ? 'border-cyan-400 bg-cyan-50/50 dark:bg-cyan-950/30'
                        : 'border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 hover:bg-slate-100/80 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span
                      className={`text-[11px] font-bold leading-none ${
                        isSelected
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : isToday
                          ? 'text-cyan-700 dark:text-cyan-300'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {cell.day}
                    </span>

                    <div className="w-full text-center space-y-0.5 leading-none">
                      {cell.inSum > 0 && (
                        <div className="money-mask text-[9px] sm:text-[10px] font-bold text-green-600 dark:text-green-400 truncate tabular-nums">
                          +{formatVNDShort(cell.inSum)}
                        </div>
                      )}
                      {cell.outSum > 0 && (
                        <div className="money-mask text-[9px] sm:text-[10px] font-bold text-rose-500 truncate tabular-nums">
                          -{formatVNDShort(cell.outSum)}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setCalExpanded(v => !v)}
              className="w-full py-1 text-[12px] font-bold text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1 cursor-pointer"
              aria-expanded={calExpanded}
            >
              {calExpanded ? 'Chỉ xem tuần này' : 'Xem cả tháng'}
              <ChevronRight size={14} className={calExpanded ? '-rotate-90' : 'rotate-90'} />
            </button>

            {/* Selected Day Inspector Drawer */}
            {selectedCalendarDate && (
              <div className="mt-2 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-emerald-200/70 dark:border-emerald-800/50 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-slate-900 dark:text-white">
                      Chi tiết ngày {formatDateVietnamese(selectedCalendarDate)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {selectedDayData?.txs.length || 0} giao dịch
                      {selectedDayData && selectedDayData.outSum !== 0 && (
                        <>
                          {' '}· tính chi <span className="money-mask font-bold text-rose-500">{formatVND(selectedDayData.outSum)}</span>
                        </>
                      )}
                      {selectedDayData && selectedDayData.inSum > 0 && (
                        <>
                          {' '}· thu <span className="money-mask font-bold text-green-600">{formatVND(selectedDayData.inSum)}</span>
                        </>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenAddForDate ? onOpenAddForDate(selectedCalendarDate) : onOpenAddModal()
                    }
                    className="min-h-[38px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                  >
                    <Plus size={14} />
                    <span>Ghi ngày này</span>
                  </button>
                </div>

                {!selectedDayData || selectedDayData.txs.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">
                    Chưa có giao dịch nào trong ngày này.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200/60 dark:divide-slate-700/60">
                    {selectedDayData.txs.map(tx => {
                      const cat = categoryMap[tx.cat] || CATEGORY_MAP[tx.cat];
                      return (
                        <button
                          key={tx.id}
                          type="button"
                          onClick={() => setEditingTx(tx)}
                          className="w-full text-left py-2 flex items-center justify-between gap-2 hover:bg-white/60 dark:hover:bg-slate-800 rounded-lg px-1 cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <CategoryIcon catKey={tx.cat} size="sm" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                                {tx.note || cat?.name || 'Giao dịch'}
                              </p>
                              <p className="text-[10px] text-slate-400 truncate">
                                {cat?.name || 'Khác'}
                                {tx.counterparty ? ` · ${tx.counterparty}` : ''}
                                {tx.tripName ? ` · ${tx.tripName}` : ''}
                              </p>
                              {tx.type === 'out' && spendByBase.has(tx.id) && spendByBase.get(tx.id) !== tx.amount && ((spendByBase.get(tx.id) || 0) > 0 || Boolean(plus.txSplits?.[tx.id]?.length)) && (
                                <p className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 truncate">
                                  Tính vào chi: <span className="money-mask">{formatVND(spendByBase.get(tx.id) || 0)}</span> (món mua hộ / huỷ / hoàn không tính)
                                </p>
                              )}
                            </div>
                          </div>
                          <span
                            className={`money-mask text-xs font-extrabold tabular-nums shrink-0 ${
                              tx.type === 'refund'
                                ? 'text-sky-600 dark:text-sky-400'
                                : tx.type === 'in'
                                ? 'text-green-600 dark:text-green-400'
                                : 'text-rose-500'
                            }`}
                          >
                            {tx.type !== 'out' ? '+' : '-'}
                            {formatVND(tx.amount)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 4. 6-TILE ANALYTICS & UTILITIES HUB (MISA REPORT SHORTCUTS IN SYSTEM THEME) */}
          <div className="space-y-2">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider px-1 block">
              Phân Tích & Tiện Ích
            </span>
            <div className="grid grid-cols-3 gap-2">
              {[
                {
                  title: 'Phân tích chi tiêu',
                  sub: 'Tỷ trọng danh mục chi',
                  icon: PieChart,
                  color: 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50',
                  onClick: () => openSpecificReport('category', 'out'),
                },
                {
                  title: 'Phân tích thu',
                  sub: 'Nguồn thu theo tháng',
                  icon: TrendingUp,
                  color: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50',
                  onClick: () => openSpecificReport('category', 'in'),
                },
                {
                  title: 'Theo dõi vay nợ',
                  sub: 'Cho vay & Cần trả',
                  icon: HandCoins,
                  color: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50',
                  onClick: () => (onOpenDebts ? onOpenDebts() : onNavigateTab('assets')),
                },
                {
                  title: 'Đối tượng thu/chi',
                  sub: 'Thống kê với ai',
                  icon: Users,
                  color: 'text-teal-600 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/50',
                  onClick: () => onOpenTripsContacts && onOpenTripsContacts('contacts'),
                },
                {
                  title: 'Chuyến đi / Sự kiện',
                  sub: 'Đang theo dõi & kết thúc',
                  icon: Compass,
                  color: 'text-cyan-600 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-950/50',
                  onClick: () => onOpenTripsContacts && onOpenTripsContacts('trips'),
                },
                {
                  title: 'Phân tích 6 Hũ',
                  sub: 'NEC · FFA · EDUC · PLAY...',
                  icon: Layers,
                  color: 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/50',
                  onClick: () => openSpecificReport('sixjars', 'out'),
                },
              ].map(tile => {
                const Icon = tile.icon;
                return (
                  <button
                    key={tile.title}
                    type="button"
                    onClick={tile.onClick}
                    title={tile.sub}
                    className="bg-white dark:bg-slate-900 px-1.5 py-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs hover:border-emerald-400/70 hover:shadow-sm transition-all flex flex-col items-center gap-1.5 text-center active:scale-[0.98] cursor-pointer"
                  >
                    <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${tile.color}`}>
                      <Icon size={16} />
                    </div>
                    <p className="text-[11px] font-bold text-slate-900 dark:text-white leading-tight">{tile.title}</p>
                  </button>
                );
              })}
            </div>
          </div>

        </>
      )}

      <EditTransactionModal
        isOpen={editingTx !== null}
        onClose={() => setEditingTx(null)}
        transaction={editingTx}
      />
    </div>
  );
};
