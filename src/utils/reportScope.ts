// Phạm vi báo cáo chuẩn (chuẩn kế toán gia đình):
// - CHI TIÊU = tiêu dùng thật. Không gồm khoản chuyển thành tài sản (gửi tiết kiệm, mua vàng, đầu tư),
//   khoản phải thu (cho vay / mua hộ) và khoản đánh dấu "Không tính báo cáo" (trả thẻ, chuyển quỹ…).
//   Trả nợ gốc (tra_no) cũng không phải chi tiêu — chỉ lãi vay / phí trả chậm (lai_vay) mới là chi phí.
// - THU NHẬP = tiền kiếm được thật. Không gồm tiền thu hồi nợ / mua hộ, tiền đi vay và khoản "Không tính báo cáo".
// Các khoản bị loại vẫn nằm trong lịch sử, số dư ví và hũ tiết kiệm (LTS / FFA).
import { Transaction } from '../types/finance';
import { CategoryInfo } from '../constants/categories';

/** Tiền ra để TÍCH LŨY TÀI SẢN / phải thu — không phải chi tiêu */
export const CAPITAL_OUT_CATS = new Set(['tiet_kiem', 'mua_vang', 'dau_tu', 'cho_vay']);
/** Trả nợ GỐC (khoản vay, trả góp, trả thẻ): chỉ giảm nợ phải trả — không phải chi tiêu (lãi vay ghi "Lãi vay") */
export const DEBT_PRINCIPAL_CATS = new Set(['tra_no']);
/** Tiền vào KHÔNG phải thu nhập (thu hồi tiền đã ứng, đi vay) */
export const NON_INCOME_IN_CATS = new Set(['thu_no', 'di_vay', 'tra_no']);

type Tx = Pick<Transaction, 'type' | 'cat' | 'excludeFromReport'>;
type CatMap = Record<string, CategoryInfo> | undefined;

export function isCapitalOutflow(tx: Pick<Transaction, 'cat'>, categoryMap?: CatMap): boolean {
  if (CAPITAL_OUT_CATS.has(tx.cat)) return true;
  const c = categoryMap?.[tx.cat];
  return Boolean(c && c.group === 'save');
}

/** Có tính vào CHI TIÊU không (khoản chi hoặc hoàn tiền trừ ngược). */
/** Khoản trả thẻ / trả nợ gốc (kể cả dòng "Thanh toán sao kê" lỡ chọn danh mục khác) — không phải chi tiêu. */
export function isDebtPaymentTx(tx: { cat?: string; note?: string; id?: string }): boolean {
  return (
    DEBT_PRINCIPAL_CATS.has(tx.cat || '') ||
    Boolean(tx.id && tx.id.startsWith('tx_pay_')) ||
    /^\s*thanh toán sao kê/i.test(tx.note || '')
  );
}

export function countsAsSpending(tx: Tx & { id?: string; note?: string }, categoryMap?: CatMap): boolean {
  if (tx.type !== 'out' && tx.type !== 'refund') return false;
  if (tx.excludeFromReport) return false;
  if (isDebtPaymentTx(tx)) return false;
  return !isCapitalOutflow(tx, categoryMap);
}

/** Có tính vào THU NHẬP không. */
export function countsAsIncome(tx: Tx): boolean {
  return tx.type === 'in' && !tx.excludeFromReport && !NON_INCOME_IN_CATS.has(tx.cat);
}

/** Số tiền góp vào chi tiêu: chi +, hoàn tiền −, còn lại 0. */
export function reportSpend(tx: Tx & Pick<Transaction, 'amount'> & { id?: string; note?: string }, categoryMap?: CatMap): number {
  if (!countsAsSpending(tx, categoryMap)) return 0;
  return tx.type === 'out' ? tx.amount : -tx.amount;
}

/** Tiền để dành trong kỳ (gửi tiết kiệm, mua vàng, đầu tư) — hiển thị riêng, không trộn vào chi tiêu. */
export function savingsAmount(tx: Tx & Pick<Transaction, 'amount'>, categoryMap?: CatMap): number {
  if (tx.excludeFromReport || tx.cat === 'cho_vay' || !isCapitalOutflow(tx, categoryMap)) return 0;
  return tx.type === 'out' ? tx.amount : tx.type === 'refund' ? -tx.amount : 0;
}

/**
 * Cặp "mua rồi huỷ / trả hàng": khoản chi + khoản hoàn tiền CÙNG ví/thẻ, CÙNG số tiền, hoàn trong 60 ngày.
 * Hai dòng triệt tiêu nhau (đơn không thành) → ẩn khỏi báo cáo để danh sách chi sạch, đúng thực tế.
 */
export function cancelledOrderIds(records: Transaction[]): Set<string> {
  const ids = new Set<string>();
  const dayNum = (d: string) => Math.floor(Date.parse(d + 'T00:00:00Z') / 86_400_000);
  const outs = records.filter(r => r.type === 'out' && !r.excludeFromReport && r.amount > 0 && r.date);
  const refunds = records
    .filter(r => r.type === 'refund' && !r.excludeFromReport && r.amount > 0 && r.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const rf of refunds) {
    const rd = dayNum(rf.date);
    let best: Transaction | null = null;
    let bestGap = Infinity;
    for (const o of outs) {
      if (ids.has(o.id) || o.accountId !== rf.accountId || o.amount !== rf.amount) continue;
      const gap = rd - dayNum(o.date);
      if (gap < -3 || gap > 60) continue;
      // Hoàn ghi trước ngày mua không ghép với món mua hộ (cùng quy tắc tự nối hoàn tiền ở txSplits)
      if (gap < 0 && o.cat === 'cho_vay') continue;
      if (Math.abs(gap) < bestGap) { best = o; bestGap = Math.abs(gap); }
    }
    if (best) { ids.add(best.id); ids.add(rf.id); }
  }
  return ids;
}

/** Tiền ra được PHÂN BỔ vào hũ / 50-30-20: chi tiêu + tiền để dành (không gồm cho vay, trả nợ gốc). */
export function countsInAllocation(tx: Tx, categoryMap?: CatMap): boolean {
  if (tx.type !== 'out' && tx.type !== 'refund') return false;
  if (tx.excludeFromReport || tx.cat === 'cho_vay' || DEBT_PRINCIPAL_CATS.has(tx.cat)) return false;
  return countsAsSpending(tx, categoryMap) || isCapitalOutflow(tx, categoryMap);
}

/**
 * Giao dịch không tính vào TRẦN chi tiêu. Bản ghi báo cáo (reportLines) đã tách món & trừ khoản hoàn
 * đã nối vào đơn gốc, nên chỉ còn cặp mua–huỷ cùng số tiền (triệt tiêu nhau, bỏ cho danh sách gọn).
 * Khoản hoàn CHƯA nối được vẫn trừ vào nhóm của danh mục nó — để tổng các nhóm trần = tổng chi (mục C2).
 */
export function capNeutralIds(records: Transaction[]): Set<string> {
  return cancelledOrderIds(records);
}
