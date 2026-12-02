import { Transaction } from '../types/finance';

/**
 * Tổng đã quẹt thẻ trong THÁNG của `todayStr` (YYYY-MM-DD):
 * chỉ giao dịch chi, bỏ khoản "Không tính báo cáo" và giao dịch trả nợ thẻ.
 */
export function getCardMonthSpending(cardId: string, records: Transaction[], todayStr: string, excludeTxId?: string): number {
  const month = todayStr.slice(0, 7);
  let sum = 0;
  for (const r of records) {
    if (r.accountId !== cardId || r.type !== 'out' || r.excludeFromReport) continue;
    if (r.id === excludeTxId || r.id.startsWith('tx_pay_') || r.cat === 'tra_no') continue;
    if ((r.date || '').slice(0, 7) !== month) continue;
    sum += r.amount;
  }
  return sum;
}

export type SelfLimitLevel = 'ok' | 'near' | 'over';
export const selfLimitLevel = (spent: number, limit: number): SelfLimitLevel =>
  limit <= 0 ? 'ok' : spent >= limit ? 'over' : spent >= limit * 0.8 ? 'near' : 'ok';
