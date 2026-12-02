import { RecurringItem, Transaction } from '../types/finance';

/**
 * Tìm giao dịch bạn TỰ GHI để trả cho một khoản định kỳ trong tháng `monthKey` (YYYY-MM):
 * cùng loại thu/chi, cùng danh mục, số tiền lệch không quá 20%, ghi từ ngày 20 tháng trước đến hết tháng.
 * (Cho phép trả sớm cuối tháng trước, VD học phí tháng 12 nộp ngày 28/11.)
 */
export function findManualPayment(
  rec: Pick<RecurringItem, 'id' | 'type' | 'cat' | 'amount'>,
  monthKey: string,
  records: Transaction[]
): Transaction | undefined {
  const [y, m] = monthKey.split('-').map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const from = `${prev}-20`;
  const to = `${monthKey}-31`;
  return records.find(
    r =>
      !r.id.startsWith('tx_rec_') &&
      r.type === rec.type &&
      r.cat === rec.cat &&
      (r.date || '') >= from &&
      (r.date || '') <= to &&
      Math.abs(r.amount - rec.amount) <= rec.amount * 0.2
  );
}
