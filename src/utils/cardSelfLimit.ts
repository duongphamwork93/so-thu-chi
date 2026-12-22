import { spendAmount } from './txKind';
import { baseTxId, expandReportRecords } from './txSplits';
import { CreditCard, StorageData, Transaction } from '../types/finance';
import { snapshotAt } from './openings';
import {
  STATEMENT_SHIFT_WINDOW_DAYS,
  StatementOverrides,
  getLatestStatementDate,
  getNextStatementDate,
  getTxStatementCycle,
  getCardStatementSummary,
} from './creditCardStatement';
import { addDays } from './period';

export interface CycleSpend {
  spent: number;
  /** Ngày bắt đầu kỳ sao kê đang chạy (sau ngày chốt gần nhất) */
  from: string;
  /** Ngày chốt sao kê kế tiếp */
  to: string;
}

/**
 * Tổng đã quẹt thẻ trong KỲ SAO KÊ đang chạy (tính tại ngày `refDate`):
 * chỉ giao dịch chi, bỏ khoản "Không tính báo cáo" và giao dịch trả nợ thẻ.
 * Tôn trọng việc chuyển kỳ thủ công (stmtOverrides) cho giao dịch sát ngày chốt.
 */
export function getCardCycleLimitSpending(
  card: CreditCard,
  records: Transaction[],
  overrides: StatementOverrides | undefined,
  refDate: string,
  excludeTxId?: string
): CycleSpend {
  const latest = getLatestStatementDate(card.statementDay, refDate);
  const next = getNextStatementDate(card.statementDay, latest);
  let spent = 0;
  for (const r of records) {
    if (r.accountId !== card.id || (r.type !== 'out' && r.type !== 'refund') || r.excludeFromReport || !r.date) continue;
    if (r.id === excludeTxId || r.id.startsWith('tx_pay_') || r.cat === 'tra_no') continue;
    if (r.date > next) continue;
    if (r.date < addDays(latest, -STATEMENT_SHIFT_WINDOW_DAYS) && r.date <= latest) continue;
    if (getTxStatementCycle(r, latest, overrides) === 'next') spent += spendAmount(r); // hoàn tiền trừ ngược
  }
  return { spent, from: addDays(latest, 1), to: next };
}

export type SelfLimitLevel = 'ok' | 'near' | 'over';
export const selfLimitLevel = (spent: number, limit: number): SelfLimitLevel =>
  limit <= 0 ? 'ok' : spent >= limit ? 'over' : spent >= limit * 0.8 ? 'near' : 'ok';

const dm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
export const cycleLabel = (c: CycleSpend) => `kỳ ${dm(c.from)}–${dm(c.to)}`;

/**
 * Dữ liệu dùng tính trần quẹt: tách đơn nhiều món (món mua hộ / món đã huỷ không tính),
 * hoàn tiền đã trừ vào đúng món; giữ việc chuyển kỳ thủ công cho từng món của đơn.
 */
export function cardLimitInputs(
  records: Transaction[],
  plus: Parameters<typeof expandReportRecords>[1] & { stmtOverrides?: StatementOverrides }
): { records: Transaction[]; overrides: StatementOverrides } {
  const out = expandReportRecords(records, plus);
  const overrides = { ...(plus.stmtOverrides || {}) } as Record<string, any>;
  out.forEach(r => {
    const b = baseTxId(r.id);
    if (b !== r.id && overrides[b] !== undefined) overrides[r.id] = overrides[b];
  });
  return { records: out, overrides: overrides as StatementOverrides };
}

/**
 * "Đã quẹt" của kỳ sao kê chứa `refDate`, KHỚP SỐ NGÂN HÀNG:
 * = dư nợ thẻ tại cuối kỳ (hoặc hôm nay nếu kỳ chưa chốt) − phần sao kê kỳ trước còn chưa trả.
 * Gồm mọi khoản quẹt (cả đồ mua hộ), đã trừ hoàn tiền / cashback về thẻ đúng như ngân hàng ghi.
 * Kỳ đã chốt & đã trả đủ kỳ trước → bằng đúng số "Toàn bộ sao kê".
 */
export function cardCycleSpentLikeBank(
  card: CreditCard,
  data: StorageData,
  overrides: StatementOverrides | undefined,
  refDate: string,
  today: string,
  deleted?: Record<string, number>
): CycleSpend {
  const latest = getLatestStatementDate(card.statementDay, refDate);
  const next = getNextStatementDate(card.statementDay, latest);
  const from = addDays(latest, 1);
  const end = next < today ? next : today;
  const at = (d: string) => (d >= today ? data : snapshotAt(data, d, deleted));
  const bal = at(end).cards.find(c => c.id === card.id)?.currentBalance || 0;
  // Phần sao kê kỳ trước còn nợ (tính ngay trước ngày chốt kỳ này nếu kỳ đã chốt)
  const before = end === next ? addDays(next, -1) : end;
  const snapB = at(before);
  const cardB = snapB.cards.find(c => c.id === card.id) || card;
  const prevDue = getCardStatementSummary(cardB, snapB.records, before, overrides).remainingDue;
  return { spent: Math.max(0, Math.round(bal - prevDue)), from, to: next };
}
