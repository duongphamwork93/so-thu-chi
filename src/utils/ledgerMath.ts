// BỘ HÀM TÍNH DÙNG CHUNG (xem CLAUDE.md — mục B & C).
// Mọi màn hình / báo cáo / Excel lấy tổng thu, tổng chi, chi theo ngày / danh mục / người từ đây,
// để các con số luôn khớp nhau tới từng đồng.
//
// Quy tắc:
// - Đơn nhiều món tính theo TỪNG MÓN (món mua hộ không phải chi; món huỷ đã hoàn thì biến mất).
// - Khoản hoàn đã nối vào đơn gốc → trừ vào đơn gốc (tháng MUA). Chưa nối được → trừ ở tháng HOÀN.
// - "Không tính báo cáo", trả nợ gốc, gửi tiết kiệm / đầu tư / cho vay không phải thu chi.
import { Transaction } from '../types/finance';
import { CategoryInfo } from '../constants/categories';
import { countsAsIncome, reportSpend } from './reportScope';
import { expandReportRecords } from './txSplits';
import { addDays, diffDays } from './period';

type CatMap = Record<string, CategoryInfo> | undefined;
type SplitPlus = Parameters<typeof expandReportRecords>[1];

export const VN_TZ = 'Asia/Ho_Chi_Minh';

/** Ngày hôm nay (YYYY-MM-DD) theo GIỜ VIỆT NAM, không phụ thuộc múi giờ máy. */
export function todayVN(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: VN_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    const d = new Date(now.getTime() + 7 * 3_600_000);
    return d.toISOString().slice(0, 10);
  }
}

/** Số ngày từ `from` tới `to` (cả hai dạng YYYY-MM-DD, âm nếu `to` trước `from`). */
export const daysBetween = (from: string, to: string) => diffDays(from, to);

/** Bản ghi dùng để tính thu chi (đã tách món, đã trừ hoàn tiền). */
export const reportLines = (records: Transaction[], plus: SplitPlus) => expandReportRecords(records, plus);

/** Góp vào CHI TIÊU (chi +, hoàn −, khác 0). Luôn là số nguyên đồng. */
export const lineSpend = (l: Transaction, categoryMap?: CatMap) => Math.round(reportSpend(l, categoryMap));
/** Góp vào THU NHẬP. */
export const lineIncome = (l: Transaction) => (countsAsIncome(l) ? Math.round(l.amount) : 0);

export interface PeriodTotals {
  income: number;
  spend: number;
  byDay: Record<string, { income: number; spend: number }>;
  byCat: Record<string, number>;
  byPerson: Record<string, number>;
  incomeByCat: Record<string, number>;
}

/** Tổng thu / chi trong [start, end] (cả hai đầu), kèm chi tiết theo ngày, danh mục, người hưởng. */
export function periodTotals(lines: Transaction[], start: string, end: string, categoryMap?: CatMap): PeriodTotals {
  const t: PeriodTotals = { income: 0, spend: 0, byDay: {}, byCat: {}, byPerson: {}, incomeByCat: {} };
  for (const l of lines) {
    if (!l.date || l.date < start || l.date > end) continue;
    const s = lineSpend(l, categoryMap);
    const i = lineIncome(l);
    if (!s && !i) continue;
    const d = (t.byDay[l.date] ||= { income: 0, spend: 0 });
    if (s) {
      t.spend += s;
      d.spend += s;
      t.byCat[l.cat] = (t.byCat[l.cat] || 0) + s;
      const who = l.beneficiary || 'chung';
      t.byPerson[who] = (t.byPerson[who] || 0) + s;
    }
    if (i) {
      t.income += i;
      d.income += i;
      t.incomeByCat[l.cat] = (t.incomeByCat[l.cat] || 0) + i;
    }
  }
  return t;
}

/** Số ngày còn lại tới ngày đáo hạn / hạn trả (âm = đã quá hạn), theo giờ Việt Nam. */
export function daysUntil(dateStr: string, today: string = todayVN()): number {
  return daysBetween(today, dateStr);
}

/**
 * Kỳ [start, end] có thiếu dữ liệu không: một ví / thẻ được chốt số dư đầu kỳ (plus.openings) vào ngày
 * nằm trong hoặc sau kỳ → giao dịch trước ngày chốt có thể chưa được ghi.
 * Trả về ngày bắt đầu có đủ dữ liệu (ngày sau ngày chốt muộn nhất), hoặc null nếu kỳ đã đủ.
 */
export function incompleteDataFrom(
  openings: Record<string, { date: string }> | undefined,
  start: string,
  end: string
): string | null {
  let latest = '';
  Object.values(openings || {}).forEach(o => {
    if (o?.date && o.date >= start && o.date > latest) latest = o.date;
  });
  if (!latest) return null;
  return latest >= end ? end : addDays(latest, 1);
}
