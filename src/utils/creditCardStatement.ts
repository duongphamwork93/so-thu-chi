import { CreditCard, Transaction } from '../types/finance';
import { getTodayDateString } from './formatters';
import { addDays } from './period';
import { countsAfterOpening, getOpening, notesCardName } from './openings';

export type StatementOverrides = Record<string, 'current' | 'next'>;

/** Số ngày quanh ngày chốt sao kê cho phép chuyển kỳ thủ công (ngân hàng hạch toán trễ 1–3 ngày). */
export const STATEMENT_SHIFT_WINDOW_DAYS = 5;

/** Giao dịch chi bằng thẻ có nằm sát ngày chốt (được phép chuyển kỳ) hay không. */
export function isNearStatementDate(txDate: string, latestStatementDate: string): boolean {
  if (!txDate) return false;
  return (
    txDate >= addDays(latestStatementDate, -STATEMENT_SHIFT_WINDOW_DAYS) &&
    txDate <= addDays(latestStatementDate, STATEMENT_SHIFT_WINDOW_DAYS)
  );
}

/** Kỳ sao kê thực tế của một giao dịch thẻ sau khi áp dụng chuyển kỳ thủ công. */
export function getTxStatementCycle(
  tx: Pick<Transaction, 'id' | 'date'>,
  latestStatementDate: string,
  overrides?: StatementOverrides
): 'current' | 'next' {
  const natural = tx.date <= latestStatementDate ? 'current' : 'next';
  const ov = overrides?.[tx.id];
  if (ov && isNearStatementDate(tx.date, latestStatementDate)) return ov;
  return natural;
}

/**
 * Tổng tiền dịch chuyển giữa kỳ này và kỳ sau do người dùng chuyển kỳ thủ công.
 * Trả về số tiền cần CỘNG vào số chốt sao kê (âm nếu chuyển bớt sang kỳ sau).
 */
export function computeOverrideShift(
  card: CreditCard,
  records: Transaction[],
  latestStatementDate: string,
  overrides?: StatementOverrides
): number {
  if (!overrides) return 0;
  let shift = 0;
  for (const r of records) {
    if (r.accountId !== card.id || (r.type !== 'out' && r.type !== 'refund') || !overrides[r.id]) continue;
    if (!isNearStatementDate(r.date, latestStatementDate)) continue;
    const natural = r.date <= latestStatementDate ? 'current' : 'next';
    const ov = overrides[r.id];
    if (ov === natural) continue;
    const amt = r.type === 'refund' ? -r.amount : r.amount;
    shift += ov === 'current' ? amt : -amt;
  }
  return shift;
}

/** Tổng chi tiêu bằng thẻ trong kỳ sao kê đang chạy (sau ngày chốt gần nhất). */
export function getCardCycleSpending(
  card: CreditCard,
  records: Transaction[],
  overrides?: StatementOverrides,
  todayStr?: string
): number {
  const today = todayStr || getTodayDateString();
  const latest = getLatestStatementDate(card.statementDay, today);
  let sum = 0;
  for (const r of records) {
    if (r.accountId !== card.id || r.type !== 'out' || !r.date || r.date > today) continue;
    if (r.date < addDays(latest, -STATEMENT_SHIFT_WINDOW_DAYS) && r.date <= latest) continue;
    if (getTxStatementCycle(r, latest, overrides) === 'next') sum += r.amount;
  }
  return sum;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

function clampDay(year: number, month1Based: number, day: number): number {
  const safeDay = Math.max(1, Math.min(31, Math.round(day || 1)));
  return Math.min(safeDay, daysInMonth(year, month1Based));
}

function parseYMD(dateStr: string): [number, number, number] {
  const parts = dateStr.split('-').map(Number);
  if (parts.length === 3 && !parts.some(Number.isNaN)) {
    return [parts[0], parts[1], parts[2]];
  }
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()];
}

function formatYMD(year: number, month1Based: number, day: number): string {
  return `${year}-${pad2(month1Based)}-${pad2(day)}`;
}

/**
 * Returns the most recent statement closing date (YYYY-MM-DD) that is <= todayStr.
 */
export function getLatestStatementDate(statementDay: number, todayStr?: string): string {
  const today = todayStr || getTodayDateString();
  const [y, m, d] = parseYMD(today);
  const thisMonthCloseDay = clampDay(y, m, statementDay);

  if (d >= thisMonthCloseDay) {
    return formatYMD(y, m, thisMonthCloseDay);
  }

  // Previous month
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const prevCloseDay = clampDay(prevY, prevM, statementDay);
  return formatYMD(prevY, prevM, prevCloseDay);
}

/**
 * Returns the next upcoming statement closing date (YYYY-MM-DD) strictly after latestStatementDate.
 */
export function getNextStatementDate(statementDay: number, latestStatementDate: string): string {
  const [y, m] = parseYMD(latestStatementDate);
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  return formatYMD(nextY, nextM, clampDay(nextY, nextM, statementDay));
}

/**
 * Computes the payment due date (YYYY-MM-DD) corresponding to a given statement closing date.
 * If dueDay > statementDay, payment is due in the same calendar month; otherwise in the next month.
 */
export function getStatementDueDate(statementDateStr: string, dueDay: number): string {
  const [y, m, stmtD] = parseYMD(statementDateStr);
  const safeDue = Math.max(1, Math.min(31, Math.round(dueDay || 5)));

  if (safeDue > stmtD) {
    return formatYMD(y, m, clampDay(y, m, safeDue));
  }
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  return formatYMD(nextY, nextM, clampDay(nextY, nextM, safeDue));
}

/**
 * Phát sinh của thẻ SAU ngày chốt (kể cả giao dịch ghi trước cho ngày tương lai) — tính thẳng từ sổ giao dịch:
 * - net: thay đổi dư nợ (chi +, hoàn/thu/trả thẻ −)
 * - paid: tiền đã trả thẻ (nút "Thanh toán thẻ" ghi ở ví nguồn, hoặc khoản "Trả nợ" ghi thẳng vào thẻ)
 * Giao dịch nằm trong Số dư đầu kỳ (trước/bằng ngày chốt đầu kỳ) không tính.
 */
export function cardActivityAfter(
  card: Pick<CreditCard, 'id' | 'name'>,
  records: Transaction[],
  afterDate: string
): { net: number; paid: number } {
  const op = getOpening(card.id);
  let net = 0;
  let paid = 0;
  for (const r of records) {
    if (!r.date || r.date <= afterDate) continue;
    const own = r.accountId === card.id;
    const payFromWallet = !own && r.type === 'out' && r.id.startsWith('tx_pay_') && notesCardName(r.note, card.name);
    if (!own && !payFromWallet) continue;
    if (!countsAfterOpening(op, r.date, r.createdAt)) continue;
    const amt = Number(r.amount) || 0;
    if (payFromWallet) {
      net -= amt;
      paid += amt;
      continue;
    }
    net += r.type === 'out' ? amt : -amt;
    // Ngân hàng trừ mọi khoản ghi có (trả thẻ, hoàn tiền, cashback) vào số phải trả của sao kê đã chốt
    if (r.type !== 'out') paid += amt;
  }
  return { net, paid };
}

/**
 * Dư nợ thẻ tại hết ngày chốt sao kê = dư nợ hiện tại − mọi phát sinh sau ngày chốt.
 * Luôn tính lại từ sổ giao dịch nên tự khớp sau khi thêm / sửa / xoá / đồng bộ file.
 */
export function computeStatementSnapshot(
  card: CreditCard,
  records: Transaction[],
  latestStatementDate: string,
  _todayStr?: string
): number {
  const { net } = cardActivityAfter(card, records, latestStatementDate);
  return Math.max(0, Math.round((card.currentBalance || 0) - net));
}

export function formatShortDayMonth(dateStr: string): string {
  const [, m, d] = parseYMD(dateStr);
  return `${pad2(d)}/${pad2(m)}`;
}

export function diffCalendarDays(fromDateStr: string, toDateStr: string): number {
  const [fy, fm, fd] = parseYMD(fromDateStr);
  const [ty, tm, td] = parseYMD(toDateStr);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / (1000 * 60 * 60 * 24));
}

export interface CreditCardStatementSummary {
  latestStatementDate: string;
  nextStatementDate: string;
  statementMonthLabel: string; // e.g., "T11/2026"
  statementDateShort: string; // e.g., "20/11"
  dueDate: string;
  dueDateShort: string; // e.g., "05/12"
  daysUntilDue: number;
  hasRecordedStatement: boolean;
  statementBalance: number;
  paidAmount: number;
  remainingDue: number;
  isPaidInFull: boolean;
  postStatementSpending: number;
  recommendedPaymentAmount: number;
}

export function getCardStatementSummary(
  card: CreditCard,
  records: Transaction[],
  todayStr?: string,
  overrides?: StatementOverrides
): CreditCardStatementSummary {
  const today = todayStr || getTodayDateString();
  const latestStatementDate = getLatestStatementDate(card.statementDay, today);
  const nextStatementDate = getNextStatementDate(card.statementDay, latestStatementDate);
  const dueDate = getStatementDueDate(latestStatementDate, card.dueDay);
  const daysUntilDue = diffCalendarDays(today, dueDate);

  const [stmtY, stmtM] = parseYMD(latestStatementDate);
  const statementMonthLabel = `T${stmtM}/${stmtY}`;

  const isCurrentCycleRecorded =
    card.lastStatementDate === latestStatementDate && card.statementBalance !== undefined;

  // Số chốt & số đã trả luôn tính từ sổ giao dịch (không dùng số lưu sẵn lúc tự chốt — số đó bị "đóng băng"
  // và không theo kịp khi nhập / sửa / xoá / đồng bộ giao dịch sau ngày chốt).
  const activity = cardActivityAfter(card, records, latestStatementDate);
  const baseStatementBalance = Math.max(0, Math.round((card.currentBalance || 0) - activity.net));
  const statementBalance = Math.max(
    0,
    baseStatementBalance + computeOverrideShift(card, records, latestStatementDate, overrides)
  );

  // Hoàn tiền chuyển kỳ thủ công: ghi ngày trước chốt nhưng ngân hàng hạch toán sau chốt → cũng trừ vào số phải trả
  let creditShift = 0;
  if (overrides) {
    for (const r of records) {
      if (r.accountId !== card.id || r.type !== 'refund' || !overrides[r.id] || !isNearStatementDate(r.date, latestStatementDate)) continue;
      const natural = r.date <= latestStatementDate ? 'current' : 'next';
      if (overrides[r.id] === natural) continue;
      creditShift += overrides[r.id] === 'next' ? r.amount : -r.amount;
    }
  }
  const paidAmount = Math.max(0, Math.round(activity.paid + creditShift));

  const unpaidRaw = Math.max(0, statementBalance - paidAmount);
  // Remaining due cannot exceed current total debt on the card
  const remainingDue = Math.min(unpaidRaw, Math.max(0, card.currentBalance || 0));
  const isPaidInFull = statementBalance > 0 && remainingDue === 0;
  // Luôn khớp: Cần thanh toán theo sao kê + Chi mới kỳ sau = Dư nợ hiện tại
  const postStatementSpending = Math.max(0, (card.currentBalance || 0) - remainingDue);
  const recommendedPaymentAmount =
    remainingDue > 0 ? remainingDue : Math.max(0, card.currentBalance || 0);

  return {
    latestStatementDate,
    nextStatementDate,
    statementMonthLabel,
    statementDateShort: formatShortDayMonth(latestStatementDate),
    dueDate,
    dueDateShort: formatShortDayMonth(dueDate),
    daysUntilDue,
    hasRecordedStatement: isCurrentCycleRecorded,
    statementBalance,
    paidAmount,
    remainingDue,
    isPaidInFull,
    postStatementSpending,
    recommendedPaymentAmount,
  };
}
