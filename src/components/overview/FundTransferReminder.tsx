import React, { useMemo } from 'react';
import { Target } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { computeFundStatuses } from '../../utils/funds';
import { defaultBufferAccountId } from '../../utils/incomeBuffer';
import { addDays, diffDays, latestPaydayDate } from '../../utils/period';
import { formatVND, formatVNDShort, getTodayDateString } from '../../utils/formatters';

/** Số dư tối thiểu trong ví để coi như khoản thu giữa tháng đã về */
const MID_INCOME_ARRIVED_BALANCE = 22_000_000;

interface FundTransferReminderProps {
  onOpenGoals?: () => void;
  /** true = hiển thị thành thẻ riêng (khi thẻ Vùng đệm không hiện) */
  standalone?: boolean;
}

/**
 * Nhắc trích Quỹ mục tiêu kỳ lương giữa tháng.
 * Hiện khi tổng cần nạp/kỳ của các quỹ > 0 VÀ (ngày 10–15, HOẶC đã qua ngày 10 và ví vùng đệm ≥ 22 triệu).
 */
export const FundTransferReminder: React.FC<FundTransferReminderProps> = ({ onOpenGoals, standalone }) => {
  const { data } = useFinance();
  const { plus, paydayPlans } = usePlus();
  const todayStr = getTodayDateString();
  const day = Number(todayStr.slice(8, 10));

  const accountId = plus.buffer.accountId || defaultBufferAccountId(data);
  const acct = data.accts.find(a => a.id === accountId);
  const balance = acct?.balance || 0;

  const funds = useMemo(() => {
    const paydayDays = Array.from(new Set(paydayPlans.map(p => p.day)));
    // Tính cả kỳ lương giữa tháng vừa về (đếm từ hôm trước ngày lương gần nhất)
    const fromDate = addDays(latestPaydayDate(plus.buffer.midIncomeFromDay, todayStr), -1);
    return computeFundStatuses(data, plus, paydayDays, todayStr, fromDate, true).filter(f => f.perPayday > 0);
  }, [data, plus, paydayPlans, todayStr]);

  const total = funds.reduce((s, f) => s + f.perPayday, 0);
  const inMidWindow = day >= 10 && day <= 15;
  const incomeArrived = day > 10 && balance >= MID_INCOME_ARRIVED_BALANCE;
  if (total <= 0 || !(inMidWindow || incomeArrived)) return null;

  // Đủ chi tiêu đến hết tháng sau khi trích?
  const [y, m] = todayStr.split('-').map(Number);
  const monthEnd = `${todayStr.slice(0, 7)}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  const daysToEnd = Math.max(1, diffDays(todayStr, monthEnd) + 1);
  const daily = plus.buffer.dailyEssential || 100_000;
  const livingNeed = daysToEnd * daily;
  const afterTransfer = balance - total;
  const enough = afterTransfer >= livingNeed;

  return (
    <div
      className={`p-3.5 rounded-2xl border space-y-2 ${
        standalone ? 'shadow-sm ' : ''
      }bg-indigo-50/80 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5 min-w-0">
          <Target size={15} className="text-indigo-600 dark:text-indigo-300 shrink-0" />
          <span className="truncate">🎯 Nhắc trích Quỹ Mục Tiêu (Kỳ giữa tháng)</span>
        </p>
      </div>

      <ul className="rounded-xl bg-white/80 dark:bg-slate-900/60 divide-y divide-indigo-100 dark:divide-indigo-900/50 text-xs">
        {funds.map(f => (
          <li key={f.goal.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
            <span className="text-slate-700 dark:text-slate-200 truncate">{f.goal.title}</span>
            <span className="money-mask font-bold tabular-nums shrink-0">{formatVND(f.perPayday)}</span>
          </li>
        ))}
        <li className="flex items-center justify-between gap-2 px-3 py-1.5 font-extrabold text-slate-900 dark:text-white">
          <span>Cần trích tổng</span>
          <span className="money-mask tabular-nums">{formatVND(total)}</span>
        </li>
      </ul>

      <div
        className={`px-3 py-2 rounded-xl text-[11px] sm:text-xs leading-snug ${
          enough
            ? 'bg-emerald-100/70 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200'
            : 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200'
        }`}
      >
        <p className="font-bold">
          {enough ? '✓ Trích được' : '✗ Chưa nên trích hết'} — {acct?.name || 'Ví'} còn{' '}
          <span className="money-mask">{formatVND(afterTransfer)}</span>
        </p>
        <p className="opacity-80">
          Cần giữ <span className="money-mask">{formatVNDShort(livingNeed)}</span> cho {daysToEnd} ngày ×{' '}
          <span className="money-mask">{formatVNDShort(daily)}</span>
          {!enough && ' · chỉ nạp phần dư hoặc đợi lương giữa tháng'}
        </p>
      </div>

      {onOpenGoals && (
        <button
          type="button"
          onClick={onOpenGoals}
          className="w-full min-h-[42px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold active:scale-95 transition-all cursor-pointer"
        >
          Nạp quỹ ngay
        </button>
      )}
    </div>
  );
};
