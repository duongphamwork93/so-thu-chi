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
export function countsAsSpending(tx: Tx, categoryMap?: CatMap): boolean {
  if (tx.type !== 'out' && tx.type !== 'refund') return false;
  if (tx.excludeFromReport) return false;
  if (DEBT_PRINCIPAL_CATS.has(tx.cat)) return false;
  return !isCapitalOutflow(tx, categoryMap);
}

/** Có tính vào THU NHẬP không. */
export function countsAsIncome(tx: Tx): boolean {
  return tx.type === 'in' && !tx.excludeFromReport && !NON_INCOME_IN_CATS.has(tx.cat);
}

/** Số tiền góp vào chi tiêu: chi +, hoàn tiền −, còn lại 0. */
export function reportSpend(tx: Tx & Pick<Transaction, 'amount'>, categoryMap?: CatMap): number {
  if (!countsAsSpending(tx, categoryMap)) return 0;
  return tx.type === 'out' ? tx.amount : -tx.amount;
}

/** Tiền để dành trong kỳ (gửi tiết kiệm, mua vàng, đầu tư) — hiển thị riêng, không trộn vào chi tiêu. */
export function savingsAmount(tx: Tx & Pick<Transaction, 'amount'>, categoryMap?: CatMap): number {
  if (tx.excludeFromReport || tx.cat === 'cho_vay' || !isCapitalOutflow(tx, categoryMap)) return 0;
  return tx.type === 'out' ? tx.amount : tx.type === 'refund' ? -tx.amount : 0;
}
