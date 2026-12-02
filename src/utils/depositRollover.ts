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

/**
 * Sổ quay vòng gốc & lãi đã qua ngày đáo hạn: cộng lãi từng kỳ vào gốc (lãi đơn theo ngày như ngân hàng)
 * và dời ngày đáo hạn sang kỳ kế tiếp cho tới khi ngày đáo hạn mới nằm sau hôm nay.
 */
export function computeRollover(dep: SavingsDeposit, todayStr: string): RolloverResult | null {
  if (dep.closed || dep.rollover !== 'all' || !dep.maturityDate || dep.maturityDate > todayStr) return null;
  const term = Math.max(1, Math.round(dep.termMonths || 1));
  const anchorDay = Number(dep.maturityDate.slice(8, 10)) || 1;
  let amount = dep.amount;
  let start = dep.startDate || dep.maturityDate;
  let maturity = dep.maturityDate;
  let cycles = 0;
  while (maturity <= todayStr && cycles < 240) {
    const days = Math.max(1, diffDays(start, maturity));
    amount += Math.round((amount * (dep.interestRate || 0)) / 100 * (days / 365));
    start = maturity;
    maturity = addMonthsIso(maturity, term, anchorDay);
    cycles++;
  }
  return { cycles, interestAdded: amount - dep.amount, amount, startDate: start, maturityDate: maturity };
}
