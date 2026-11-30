import { SavingsDeposit, SavingsGoal, StorageData } from '../types/finance';
import { PlusData } from '../types/plus';
import { calculateDepositAccrued } from './formatters';
import { countPaydaysBetween, diffDays } from './period';

export interface FundStatus {
  goal: SavingsGoal;
  linkedDeps: SavingsDeposit[];
  linkedSum: number;
  total: number; // đã có = nạp tay + sổ liên kết
  missing: number;
  pct: number;
  hasDate: boolean;
  daysLeft: number | null;
  paydaysLeft: number;
  /** Số cần trích mỗi kỳ lương để kịp mục tiêu */
  perPayday: number;
}

/** Tình trạng các Quỹ mục tiêu — dùng chung cho thẻ quỹ và lời nhắc trích quỹ. */
export function computeFundStatuses(
  data: StorageData,
  plus: PlusData,
  paydayDays: number[],
  todayStr: string,
  /** Đếm kỳ lương kể từ sau ngày này (VD: hôm trước kỳ lương vừa về) — mặc định hôm nay */
  countPaydaysFrom?: string,
  /** Không còn kỳ lương nào trước ngày đích → cần trích đủ phần thiếu ngay */
  lumpSumWhenNoPayday = false
): FundStatus[] {
  return data.goals.map(goal => {
    const linkedDeps = (plus.goalDepositLinks[goal.id] || [])
      .map(id => data.deps.find(d => d.id === id && !d.closed))
      .filter((d): d is SavingsDeposit => Boolean(d));
    const linkedSum = linkedDeps.reduce((s, d) => s + d.amount + calculateDepositAccrued(d).accrued, 0);
    const total = goal.currentAmount + linkedSum;
    const missing = Math.max(0, goal.targetAmount - total);
    const pct = goal.targetAmount > 0 ? Math.round((total / goal.targetAmount) * 100) : 0;
    const hasDate = Boolean(goal.targetDate && /^\d{4}-\d{2}-\d{2}$/.test(goal.targetDate));
    const daysLeft = hasDate ? diffDays(todayStr, goal.targetDate!) : null;
    const paydaysLeft = hasDate ? countPaydaysBetween(paydayDays, countPaydaysFrom || todayStr, goal.targetDate!) : 0;
    let perPayday = missing > 0 && paydaysLeft > 0 ? Math.ceil(missing / paydaysLeft / 1000) * 1000 : 0;
    if (lumpSumWhenNoPayday && missing > 0 && paydaysLeft === 0 && hasDate && goal.targetDate! >= todayStr) perPayday = missing;
    return { goal, linkedDeps, linkedSum, total, missing, pct, hasDate, daysLeft, paydaysLeft, perPayday };
  });
}
