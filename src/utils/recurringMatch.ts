import { RecurringItem, Transaction } from '../types/finance';
import { addDays, clampedDate } from './period';

/** Khoảng ngày tìm giao dịch giống quanh ngày đến hạn (± số ngày). ±15 ngày → mỗi giao dịch chỉ thuộc về MỘT tháng. */
export const RECURRING_MATCH_WINDOW_DAYS = 15;
/** Số tiền được lệch tối đa so với khoản định kỳ (giá gói có thể đổi nhẹ, phí ví…) */
export const RECURRING_MATCH_AMOUNT_TOLERANCE = 0.2;

/** Khoá liên kết "khoản định kỳ tháng này ↔ giao dịch bạn tự ghi" trong plus.recurringLinks */
export const recurringLinkKey = (recId: string, monthKey: string) => `${recId}:${monthKey}`;

type RecLike = Pick<RecurringItem, 'id' | 'type' | 'cat' | 'amount' | 'dayOfMonth' | 'accountId'>;

function dueDateOf(rec: Pick<RecurringItem, 'dayOfMonth'>, monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  return clampedDate(y, m, Math.max(1, Math.round(rec.dayOfMonth || 1)));
}

/**
 * Các giao dịch BẠN TỰ GHI giống một khoản định kỳ trong tháng `monthKey` (YYYY-MM):
 * cùng loại thu/chi, số tiền lệch ≤ 20%, ngày cách ngày đến hạn ≤ 15 ngày,
 * và cùng tài khoản/thẻ HOẶC cùng danh mục. Giống nhất (cùng tài khoản, đúng số tiền, gần ngày nhất) đứng đầu.
 * App không tự coi là "đã trả": chỉ dùng để hỏi bạn "đã ghi rồi?" và để KHÔNG tự ghi thêm (tránh trùng).
 */
export function findRecurringCandidates(rec: RecLike, monthKey: string, records: Transaction[]): Transaction[] {
  const due = dueDateOf(rec, monthKey);
  const from = addDays(due, -RECURRING_MATCH_WINDOW_DAYS);
  const to = addDays(due, RECURRING_MATCH_WINDOW_DAYS);
  const dist = (d: string) => Math.abs(new Date(d).getTime() - new Date(due).getTime());
  return records
    .filter(
      r =>
        !r.id.startsWith('tx_rec_') &&
        r.type === rec.type &&
        (r.date || '') >= from &&
        (r.date || '') <= to &&
        Math.abs(r.amount - rec.amount) <= rec.amount * RECURRING_MATCH_AMOUNT_TOLERANCE &&
        ((Boolean(rec.accountId) && r.accountId === rec.accountId) || r.cat === rec.cat)
    )
    .map(r => ({
      r,
      score:
        (rec.accountId && r.accountId === rec.accountId ? 0 : 4) +
        (r.cat === rec.cat ? 0 : 2) +
        (Math.round(r.amount) === Math.round(rec.amount) ? 0 : 1),
    }))
    .sort((a, b) => a.score - b.score || dist(a.r.date) - dist(b.r.date))
    .map(x => x.r);
}

export type RecurringMatchState =
  /** Bạn đã xác nhận giao dịch này là khoản định kỳ của tháng */
  | { kind: 'linked'; tx: Transaction }
  /** Có giao dịch giống nhưng chưa xác nhận → hỏi "đã ghi rồi?", không tự ghi */
  | { kind: 'candidate'; tx: Transaction; count: number }
  | { kind: 'none' };

export function recurringMatchState(
  rec: RecLike,
  monthKey: string,
  records: Transaction[],
  links?: Record<string, string>
): RecurringMatchState {
  const linkedId = links?.[recurringLinkKey(rec.id, monthKey)];
  if (linkedId) {
    const tx = records.find(r => r.id === linkedId);
    if (tx) return { kind: 'linked', tx };
  }
  // Giao dịch đã liên kết với khoản định kỳ KHÁC thì không gợi ý lại
  const usedElsewhere = new Set(
    Object.entries(links || {})
      .filter(([k]) => k !== recurringLinkKey(rec.id, monthKey))
      .map(([, v]) => v)
  );
  const list = findRecurringCandidates(rec, monthKey, records).filter(r => !usedElsewhere.has(r.id));
  if (list.length > 0) return { kind: 'candidate', tx: list[0], count: list.length };
  return { kind: 'none' };
}

/**
 * Có giao dịch bạn tự ghi (đã liên kết, hoặc giống) cho khoản định kỳ tháng `monthKey` không.
 * Có → bộ tự ghi sổ KHÔNG ghi thêm (tránh trùng); màn Khoản định kỳ sẽ hỏi bạn xác nhận.
 */
export function findManualPayment(
  rec: RecLike,
  monthKey: string,
  records: Transaction[],
  links?: Record<string, string>
): Transaction | undefined {
  const st = recurringMatchState(rec, monthKey, records, links);
  return st.kind === 'none' ? undefined : st.tx;
}
