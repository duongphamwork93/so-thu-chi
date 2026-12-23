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

export interface FundFeasibilityRow {
  fund: FundStatus;
  /** Số được dành cho quỹ này mỗi kỳ khi xếp theo hạn gần trước */
  alloc: number;
  ok: boolean;
  /** Nếu giữ ngày đích: đích tối đa đạt được với phần được dành (làm tròn xuống 100k) */
  reducedTarget?: number;
  /** Nếu giữ đích: ngày đích cần giãn tới (ước tính theo số kỳ lương mỗi tháng) */
  extendTo?: string;
}

export interface FundFeasibility {
  totalPerPayday: number;
  capacityPerPayday: number;
  feasible: boolean;
  rows: FundFeasibilityRow[];
}

/**
 * Tổng các quỹ có khả thi không: so tổng cần trích mỗi kỳ với khả năng tiết kiệm mỗi kỳ.
 * Không khả thi → xếp quỹ theo hạn gần trước, quỹ nào không đủ thì gợi ý giảm đích hoặc giãn hạn.
 */
export function planFundFeasibility(
  funds: FundStatus[],
  capacityPerPayday: number,
  paydaysPerMonth: number,
  todayStr: string
): FundFeasibility {
  const active = funds.filter(f => f.perPayday > 0);
  const totalPerPayday = active.reduce((s, f) => s + f.perPayday, 0);
  const cap = Math.max(0, Math.round(capacityPerPayday));
  const ordered = [...active].sort((a, b) => (a.goal.targetDate || '9').localeCompare(b.goal.targetDate || '9'));
  let left = cap;
  let freeFrom = todayStr; // từ ngày này toàn bộ khả năng dành cho quỹ kế tiếp (các quỹ trước đã xong)
  const perMonth = Math.max(1, paydaysPerMonth);
  const addMonths = (d: string, months: number) => {
    const [y, m] = d.split('-').map(Number);
    const idx = y * 12 + (m - 1) + Math.ceil(months);
    return clampedDate(Math.floor(idx / 12), (idx % 12) + 1, Number(d.slice(8, 10)));
  };
  const rows: FundFeasibilityRow[] = ordered.map(f => {
    const alloc = Math.min(f.perPayday, left);
    left -= alloc;
    if (alloc >= f.perPayday) {
      if (f.goal.targetDate && f.goal.targetDate > freeFrom) freeFrom = f.goal.targetDate;
      return { fund: f, alloc, ok: true };
    }
    const reducedTarget = Math.floor((f.total + alloc * f.paydaysLeft) / 100_000) * 100_000;
    // Giữ đích: phần đã dành trong các kỳ còn lại, phần thiếu góp bằng toàn bộ khả năng sau khi các quỹ trước xong
    const short = f.missing - alloc * f.paydaysLeft;
    const base = f.goal.targetDate && f.goal.targetDate > freeFrom ? f.goal.targetDate : freeFrom;
    const extendTo = cap > 0 ? addMonths(base, Math.ceil(short / cap) / perMonth) : undefined;
    if (extendTo && extendTo > freeFrom) freeFrom = extendTo;
    return { fund: f, alloc, ok: false, reducedTarget, extendTo };
  });
  return { totalPerPayday, capacityPerPayday: cap, feasible: totalPerPayday <= cap, rows };
}
