import { Transaction } from '../types/finance';

/** Giao dịch hoàn tiền (huỷ đơn / trả hàng): trừ ngược vào chi tiêu, KHÔNG phải thu nhập. */
export const isRefund = (t: Pick<Transaction, 'type'>) => t.type === 'refund';

/** Đóng góp vào chi tiêu: khoản chi +số tiền, hoàn tiền −số tiền, khoản thu 0. */
export const spendAmount = (t: Pick<Transaction, 'type' | 'amount'>) =>
  t.type === 'out' ? t.amount : t.type === 'refund' ? -t.amount : 0;

/** Tiền vào ví (thu hoặc hoàn tiền) → cộng số dư; với thẻ tín dụng → giảm dư nợ. */
export const isInflow = (t: Pick<Transaction, 'type'>) => t.type !== 'out';
