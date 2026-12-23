import { CategoryInfo, removeVietnameseAccents } from '../constants/categories';
import { StorageData } from '../types/finance';
import { PlusData } from '../types/plus';
import { classifyJar, DEFAULT_JARS } from './jars';
import { addDays, clampedDate, diffDays } from './period';
import { getCardStatementSummary } from './creditCardStatement';
import { findManualPayment } from './recurringMatch';

/** Mã giao dịch tự ghi của khoản định kỳ (trùng quy ước trong FinanceContext). */
const recTxId = (recId: string, monthKey: string) =>
  `tx_rec_${recId}_${monthKey.replace('-', '')}`.replace(/[^a-zA-Z0-9_-]/g, '_');

// Danh mục chi cố định / lớn — không dùng để ước tính chi sinh hoạt hằng ngày
const NON_DAILY_CATS = new Set([
  'nha_o', 'dien', 'nuoc', 'internet', 'truyen_hinh', 'thue_bao', 'giao_duc', 'con_hoc_can_thiep', 'tra_no',
  'suc_khoe', 'bao_hiem_xe', 'thue_giup_viec', 'dien_thoai_dd',
]);

export interface BufferItem {
  label: string;
  amount: number;
  date: string; // YYYY-MM-DD
  kind: 'fixed' | 'card';
  cardId?: string;
}

/** Một bước trong Kế hoạch Thanh toán Ưu tiên (waterfall). */
export interface WaterfallStep extends BufferItem {
  step: 1 | 2 | 3;
  tag: string;
  tone: 'urgent' | 'soon' | 'locked';
  balanceAfter: number; // số dư ví sau khi trả khoản này
}

export interface IncomeBufferStatus {
  active: boolean;
  /**
   * Đã qua ngày muộn nhất khoản thu giữa tháng lẽ ra về (midIncomeToDay) mà chưa thấy ghi sổ:
   * vẫn nhắc tiếp (vùng đệm tính thêm 7 ngày tới) cho đến khi bạn ghi khoản thu đó.
   */
  late: boolean;
  /** Ngày muộn nhất khoản thu giữa tháng lẽ ra đã về (chỉ có khi late) */
  expectedBy?: string;
  /** Lương trả nhiều đợt: đã về bao nhiêu / còn thiếu bao nhiêu so với khoản thu định kỳ đã khai (chỉ khi biết số tiền) */
  receivedSoFar?: number;
  missing?: number;
  accountId?: string;
  accountName: string;
  accountBalance: number;
  /** Ngày cuối cùng cần đủ tiền (ngày muộn nhất khoản thu giữa tháng về) */
  bufferEnd: string;
  midIncomeFrom: string;
  days: number;
  fixedItems: BufferItem[];
  cardItems: BufferItem[];
  dailyEssential: number;
  dailyEssentialIsAuto: boolean;
  essentialTotal: number;
  required: number;
  shortfall: number; // > 0 = thiếu
  surplus: number; // > 0 = dư
  /** Kế hoạch thanh toán ưu tiên: B1 thẻ khẩn → B2 thẻ còn lại → B3 khoản cố định khoá cứng */
  waterfall: WaterfallStep[];
  /** B4: tiền còn lại cho sinh hoạt đến bufferEnd = số dư − (B1+B2+B3) */
  livingLeft: number;
  livingPerDay: number;
  /** Khoản cố định đã trả xong trong giai đoạn này (tự ghi hoặc bạn tự chuyển khoản) */
  paidItems: { label: string; amount: number; paidDate: string }[];
}

/** Ước tính chi sinh hoạt thiết yếu mỗi ngày từ 60 ngày gần nhất (hũ NEC, bỏ khoản cố định/lớn). */
export function estimateDailyEssential(
  data: StorageData,
  categoryMap: Record<string, CategoryInfo>,
  todayStr: string,
  monthlyIncome: number
): number {
  const from = addDays(todayStr, -60);
  let sum = 0;
  data.records.forEach(t => {
    if (t.type !== 'out' || t.excludeFromReport || t.date < from || t.date > todayStr) return;
    if (t.id.startsWith('tx_rec_') || NON_DAILY_CATS.has(t.cat) || t.amount > 3_000_000) return;
    if (classifyJar(t, categoryMap) !== 'nec') return;
    sum += t.amount;
  });
  const est = sum / 60;
  const fallback = ((monthlyIncome * ((data.settings.jarTargets || DEFAULT_JARS).nec || 55)) / 100) * 0.35 / 30;
  const value = est > 0 ? est : fallback;
  return Math.max(10_000, Math.round(value / 10_000) * 10_000);
}

export function defaultBufferAccountId(data: StorageData): string | undefined {
  return (
    data.accts.find(a => removeVietnameseAccents(a.name).includes('tech') && a.type !== 'invest')?.id ||
    data.accts.find(a => a.type === 'bank')?.id ||
    data.accts[0]?.id
  );
}

/**
 * VÙNG ĐỆM AN TOÀN CHỜ KỲ THU NHẬP GIỮA THÁNG
 * Từ khoảng kỳ lương cuối tháng (startDay) đến ngày muộn nhất khoản thu giữa tháng về (midIncomeToDay),
 * ví giữ vùng đệm phải đủ: khoản cố định đến hạn + sao kê thẻ đến hạn + chi thiết yếu mỗi ngày × số ngày.
 */
export function computeIncomeBuffer(params: {
  data: StorageData;
  plus: PlusData;
  categoryMap: Record<string, CategoryInfo>;
  todayStr: string;
}): IncomeBufferStatus {
  const { data, plus, categoryMap, todayStr } = params;
  const cfg = plus.buffer;
  const [y, m, d] = todayStr.split('-').map(Number);

  // Đang trong giai đoạn chờ thu nhập giữa tháng?
  const inLateMonth = d >= cfg.startDay;
  const inEarlyMonth = d <= cfg.midIncomeToDay;
  let active = inLateMonth || inEarlyMonth;
  const [ey, em] = inLateMonth && !inEarlyMonth ? (m === 12 ? [y + 1, 1] : [y, m + 1]) : [y, m];
  let bufferEnd = clampedDate(ey, em, cfg.midIncomeToDay);
  const midIncomeFrom = clampedDate(ey, em, cfg.midIncomeFromDay);

  // Qua ngày midIncomeToDay mà khoản thu giữa tháng (lương) chưa về → vẫn nhắc, không tự tắt
  let late = false;
  let expectedBy: string | undefined;
  let receivedSoFar: number | undefined;
  let missing: number | undefined;
  if (!active) {
    const midRecs = (data.recs || []).filter(
      r => r.type === 'in' && r.amount > 0 && r.dayOfMonth >= cfg.midIncomeFromDay - 3 && r.dayOfMonth <= cfg.midIncomeToDay + 3
    );
    const from = addDays(midIncomeFrom, -3);
    const incomes = data.records.filter(t => t.type === 'in' && !t.excludeFromReport && t.date >= from && t.date <= todayStr);
    let received: boolean;
    if (midRecs.length > 0) {
      // Biết số lương (đã khai Khoản định kỳ): cộng mọi đợt cùng danh mục từ đầu đợt chờ → trả 2 đợt vẫn nhận ra còn thiếu
      const expected = midRecs.reduce((sum, r) => sum + r.amount, 0);
      const cats = new Set(midRecs.map(r => r.cat));
      const got = incomes.filter(t => cats.has(t.cat)).reduce((sum, t) => sum + t.amount, 0);
      received = got >= expected * 0.9;
      if (!received && got > 0) {
        receivedSoFar = got;
        missing = expected - got;
      }
    } else {
      // Chưa khai số lương: có khoản thu Lương (hoặc ≥ 30% thu nhập định mức) là coi như đã về
      received = incomes.some(t => t.cat === 'luong' || (plus.monthlyIncome > 0 && t.amount >= plus.monthlyIncome * 0.3));
    }
    if (!received) {
      active = true;
      late = true;
      expectedBy = bufferEnd;
      bufferEnd = addDays(todayStr, 7);
    }
  }
  const days = Math.max(0, diffDays(todayStr, bufferEnd));

  const accountId = cfg.accountId && data.accts.some(a => a.id === cfg.accountId) ? cfg.accountId : defaultBufferAccountId(data);
  const acct = data.accts.find(a => a.id === accountId);

  // 1) Khoản cố định (định kỳ đang bật) đến hạn trong (hôm nay, bufferEnd]
  const fixedItems: BufferItem[] = [];
  const paidItems: IncomeBufferStatus['paidItems'] = [];
  const existing = new Set(data.records.map(r => r.id));
  data.recs
    .filter(r => r.type === 'out' && r.autoRecord !== false && r.amount > 0)
    .forEach(r => {
      for (let i = 0; i < 2; i++) {
        const [yy, mm] = m + i > 12 ? [y + 1, m + i - 12] : [y, m + i];
        const monthKey = `${yy}-${String(mm).padStart(2, '0')}`;
        const due = clampedDate(yy, mm, r.dayOfMonth);
        if (due < todayStr || due > bufferEnd) continue;
        const autoTx = data.records.find(t => t.id === recTxId(r.id, monthKey));
        const paid = autoTx || findManualPayment(r, monthKey, data.records); // tự ghi, hoặc bạn đã tự chuyển khoản
        if (paid) {
          const fee = autoTx ? data.records.find(t => t.id === `${autoTx.id}_fx`)?.amount || 0 : 0;
          paidItems.push({ label: r.name, amount: paid.amount + fee, paidDate: paid.date });
          continue;
        }
        if (existing.has(recTxId(r.id, monthKey))) continue;
        fixedItems.push({ label: r.name, amount: r.amount, date: due, kind: 'fixed' });
      }
    });

  // 2) Sao kê thẻ chưa trả, đến hạn trước bufferEnd (chỉ khi trả từ ví thanh toán)
  const cardItems: BufferItem[] = [];
  const allowedCards = cfg.cardIds ? new Set(cfg.cardIds) : null;
  data.cards.filter(c => !allowedCards || allowedCards.has(c.id)).forEach(c => {
    const st = getCardStatementSummary(c, data.records, todayStr, plus.stmtOverrides);
    if (st.remainingDue > 0 && st.dueDate <= bufferEnd) {
      cardItems.push({ label: `Sao kê ${c.name}`, amount: st.remainingDue, date: st.dueDate, kind: 'card', cardId: c.id });
    }
  });

  // 3) Chi sinh hoạt thiết yếu đến hết bufferEnd
  const dailyEssentialIsAuto = false;
  const dailyEssential = cfg.dailyEssential > 0 ? cfg.dailyEssential : 100_000;
  const essentialTotal = dailyEssential * days;

  const required =
    fixedItems.reduce((s, i) => s + i.amount, 0) + cardItems.reduce((s, i) => s + i.amount, 0) + essentialTotal;
  const balance = acct?.balance || 0;

  // ----- Kế hoạch thanh toán ưu tiên (waterfall) -----
  const sortedCards = [...cardItems].sort((a, b) => a.date.localeCompare(b.date));
  const sortedFixed = [...fixedItems].sort((a, b) => a.date.localeCompare(b.date));
  const firstFixedDate = sortedFixed[0]?.date;
  const urgentLimit = addDays(todayStr, 5);
  const [by, bm] = bufferEnd.split('-').map(Number);
  const payEarlyBy = clampedDate(by, bm, 5); // trả sớm trước ngày 05 để không dồn cục ngày đóng học phí
  let running = balance;
  const waterfall: WaterfallStep[] = [];
  sortedCards.forEach((it, idx) => {
    const urgent = it.date <= urgentLimit || idx === 0;
    running -= it.amount;
    const earlyBy = firstFixedDate && payEarlyBy < it.date ? payEarlyBy : addDays(it.date, -1);
    waterfall.push({
      ...it,
      step: urgent ? 1 : 2,
      tone: urgent ? 'urgent' : 'soon',
      tag: urgent
        ? 'Trả ngay hôm nay'
        : `Trả trước ngày ${earlyBy.slice(8, 10)}/${earlyBy.slice(5, 7)}`,
      balanceAfter: running,
    });
  });
  sortedFixed.forEach(it => {
    running -= it.amount;
    waterfall.push({ ...it, step: 3, tone: 'locked', tag: 'Khóa cứng tiền mặt', balanceAfter: running });
  });
  const livingLeft = running;
  const livingPerDay = days > 0 ? Math.floor(livingLeft / days / 1000) * 1000 : livingLeft;

  return {
    active,
    late,
    expectedBy,
    receivedSoFar,
    missing,
    accountId,
    accountName: acct?.name || 'Ví thanh toán',
    accountBalance: balance,
    bufferEnd,
    midIncomeFrom,
    days,
    fixedItems: fixedItems.sort((a, b) => a.date.localeCompare(b.date)),
    cardItems: cardItems.sort((a, b) => a.date.localeCompare(b.date)),
    dailyEssential,
    dailyEssentialIsAuto,
    essentialTotal,
    required,
    shortfall: Math.max(0, required - balance),
    surplus: Math.max(0, balance - required),
    waterfall,
    livingLeft,
    livingPerDay,
    paidItems,
  };
}
