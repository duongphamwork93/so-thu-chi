import { SavingsDeposit } from '../types/finance';
import { clampedDate, diffDays } from './period';

export interface RolloverResult {
  cycles: number;
  interestAdded: number;
  amount: number;
  startDate: string;
  maturityDate: string;
}

const addMonthsIso = (iso: string, months: number, anchorDay: number) => {
  const [y, m] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  return clampedDate(Math.floor(total / 12), (total % 12) + 1, anchorDay);
};

const addDaysIso = (iso: string, days: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/**
 * Sổ quay vòng gốc & lãi đã qua ngày đáo hạn: cộng lãi từng kỳ vào gốc (lãi đơn theo ngày như ngân hàng)
 * và dời ngày đáo hạn sang kỳ kế tiếp cho tới khi ngày đáo hạn mới nằm sau hôm nay.
 */
export function computeRollover(dep: SavingsDeposit, todayStr: string): RolloverResult | null {
  if (dep.closed || dep.rollover !== 'all' || !dep.maturityDate || dep.maturityDate > todayStr) return null;
  const term = Math.max(1, Math.round(dep.termMonths || 1));
  const anchorDay = Number(dep.maturityDate.slice(8, 10)) || 1;
  // Sổ kỳ hạn tuần/ngày (termMonths = 0): mỗi kỳ mới dài bằng kỳ đầu (VD 7 ngày), không phải 1 tháng
  const termDays =
    Math.round(dep.termMonths || 0) < 1 && dep.startDate && dep.startDate < dep.maturityDate
      ? diffDays(dep.startDate, dep.maturityDate)
      : 0;
  let amount = dep.amount;
  let start = dep.startDate || dep.maturityDate;
  let maturity = dep.maturityDate;
  let cycles = 0;
  while (maturity <= todayStr && cycles < 240) {
    const days = Math.max(1, diffDays(start, maturity));
    amount += Math.round((amount * (dep.interestRate || 0)) / 100 * (days / 365));
    start = maturity;
    maturity = termDays > 0 ? addDaysIso(maturity, termDays) : addMonthsIso(maturity, term, anchorDay);
    cycles++;
  }
  return { cycles, interestAdded: amount - dep.amount, amount, startDate: start, maturityDate: maturity };
}
