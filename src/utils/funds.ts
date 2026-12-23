import { SavingsDeposit, SavingsGoal, StorageData } from '../types/finance';
import { PlusData } from '../types/plus';
import { calculateDepositAccrued } from './formatters';
import { addDays, clampedDate, diffDays } from './period';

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
  /** Các ngày lương còn lại TRƯỚC ngày đích (đã tính vào paydaysLeft) — để bạn tự kiểm */
  paydayDates: string[];
  /** Số cần trích mỗi kỳ lương để kịp mục tiêu */
  perPayday: number;
}

/**
 * Các ngày lương (theo ngày trong tháng ở "Chia lương") nằm sau `fromStr` và TRƯỚC ngày đích `targetStr`.
 * Ngày lương trùng ngày đích KHÔNG tính: tiền về đúng hôm đó thì không kịp trích vào quỹ trước hạn.
 */
export function listPaydaysBefore(days: number[], fromStr: string, targetStr: string): string[] {
  const last = addDays(targetStr, -1);
  if (last <= fromStr || days.length === 0) return [];
  const out: string[] = [];
  let [y, m] = fromStr.split('-').map(Number);
  for (let guard = 0; guard < 600; guard++) {
    for (const d of days) {
      const ds = clampedDate(y, m, d);
      if (ds > fromStr && ds <= last && !out.includes(ds)) out.push(ds);
    }
    if (`${y}-${String(m).padStart(2, '0')}-01` > last) break;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out.sort();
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
    const paydayDates = hasDate ? listPaydaysBefore(paydayDays, countPaydaysFrom || todayStr, goal.targetDate!) : [];
    const paydaysLeft = paydayDates.length;
    let perPayday = missing > 0 && paydaysLeft > 0 ? Math.ceil(missing / paydaysLeft / 1000) * 1000 : 0;
    if (lumpSumWhenNoPayday && missing > 0 && paydaysLeft === 0 && hasDate && goal.targetDate! >= todayStr) perPayday = missing;
    return { goal, linkedDeps, linkedSum, total, missing, pct, hasDate, daysLeft, paydaysLeft, paydayDates, perPayday };
  });
}
