import { lineIncome, lineSpend, periodTotals, reportLines } from './ledgerMath';
import { CategoryInfo, removeVietnameseAccents } from '../constants/categories';
import { JarTargets, StorageData, Transaction } from '../types/finance';
import { PlusData } from '../types/plus';
import { classifyJar, computeJarStatuses, DEFAULT_JARS, JAR_META, JarStatus } from './jars';
import { PeriodRange, addDays, clampedDate, diffDays } from './period';
import { getCardStatementSummary } from './creditCardStatement';
import { calculateDepositAccrued } from './formatters';
import { computeIncomeBuffer, IncomeBufferStatus } from './incomeBuffer';
import { getPendingLoans } from './loans';
import { cardCycleSpentLikeBank, selfLimitLevel, SelfLimitLevel } from './cardSelfLimit';
import { capGroupOf, spendingByCap } from './categoryCaps';

/** Chi +, hoàn tiền − (trừ ngược) */
const spendAmountSigned = (t: { type: string; amount: number }) => (t.type === 'refund' ? -t.amount : t.amount);

/** Một tiêu chí của điểm sức khoẻ (app tự chấm, cố định, không để AI đoán). */
export interface HealthCriterion {
  label: string;
  points: number;
  max: number;
  note: string;
}

/**
 * Ảnh chụp số liệu cứng cho "Kiểm toán Tài chính Cá nhân".
 * Tính hoàn toàn trên máy → hiển thị được ngay cả khi AI lỗi, và làm payload gửi AI.
 */
export interface AuditSnapshot {
  period: { label: string; start: string; end: string; today: string; elapsedPct: number; daysLeft: number; isPast: boolean };
  monthlyIncome: number;
  jarTargets: JarTargets;
  liquidity: {
    cashAccounts: Array<{ name: string; type: string; balance: number }>;
    cashTotal: number;
    cardDebtTotal: number;
    realSpendable: number;
    dueSoonTotal: number; // sao kê thẻ phải trả trong 35 ngày tới
    /**
     * Nguồn trả thẻ theo thói quen "ví ít tiền, dư thì gửi tiết kiệm, lương về mới trả thẻ":
     * - incomeOnTime: khoản thu định kỳ (lương) sẽ về trước hạn thẻ, chưa ghi sổ
     * - incomeLate: khoản thu định kỳ đã quá ngày mà chưa thấy ghi (lương chậm) — chưa chắc, không tính là an toàn
     * - depositsMaturing: sổ tiết kiệm đáo hạn trước hạn thẻ (rút không mất lãi)
     * - depositsLocked: sổ chưa đáo hạn (rút sớm mất lãi) — chỉ là phương án cuối
     */
    sources: {
      incomeOnTime: Array<{ name: string; amount: number; date: string }>;
      incomeLate: Array<{ name: string; amount: number; date: string }>;
      depositsMaturing: Array<{ name: string; amount: number; date: string }>;
      depositsLocked: Array<{ name: string; amount: number; date: string }>;
      /** Có khai báo khoản thu định kỳ (lương) chưa — chưa có thì app không biết lương sắp về */
      hasIncomeSchedule: boolean;
    };
    /** Hạn thẻ đầu tiên mà các nguồn "an toàn" không đủ trả (nếu có) */
    shortDate?: string;
    shortAmount: number;
    level: 'safe' | 'warning' | 'danger';
  };
  cards: Array<{
    id: string;
    name: string;
    /** Tổng dư nợ (gồm cả sao kê kỳ trước chưa trả) — KHÔNG dùng để so với trần tự đặt */
    currentBalance: number;
    statementDue: number;
    /** Chi mới sau ngày sao kê (kỳ sau) */
    newCharges: number;
    dueDate: string;
    daysUntilDue: number;
    /** Trần quẹt tự đặt cho MỖI KỲ SAO KÊ (0 = chưa đặt) */
    selfLimit: number;
    /** Đã quẹt trong kỳ sao kê đang chạy — cùng số với Tổng quan / Tài sản; đây mới là số so với selfLimit */
    cycleSpent: number;
    cycleFrom: string;
    cycleTo: string;
    selfLimitStatus: SelfLimitLevel;
  }>;
  jars: JarStatus[];
  worstJar?: JarStatus;
  savings: {
    deposits: Array<{ bank: string; amount: number; maturityDate: string }>;
    goals: Array<{ title: string; current: number; target: number; targetDate?: string }>;
  };
  pendingLoans: Array<{ title: string; amount: number; date: string; daysAgo: number; source: 'tx' | 'debt' }>;
  leaks: Array<{ label: string; count: number; total: number; avg: number; pctOfIncome: number }>;
  /** Ngân sách chi tháng (Cài đặt) — cùng số "Còn được tiêu" ở Tổng quan */
  budget: { limit: number; spent: number; left: number; projected: number };
  /** Nhóm trần chi tiêu (giống thẻ "Trần chi tiêu theo nhóm" ở Tổng quan) */
  capGroups: Array<{ name: string; cap: number; spent: number; left: number; pct: number; cuttable: boolean; fixed: boolean }>;
  /** Danh mục chi lớn nhất kỳ này, so với CÙNG SỐ NGÀY đầu kỳ trước */
  topCategories: Array<{ name: string; amount: number; prevSameDays: number }>;
  compare?: { label: string; days: number; expense: number; prevExpense: number; income: number; prevIncome: number };
  health: { score: number; status: string; criteria: HealthCriterion[] };
  buffer: IncomeBufferStatus;
  savingsGoal: {
    targetPct: number;
    targetAmount: number; // tiết kiệm mục tiêu tháng = thu nhập định mức × %
    consumptionSpent: number; // NEC + PLAY + EDUC + GIVE đã chi
    projectedConsumption: number; // nếu giữ tốc độ chi hiện tại đến hết kỳ
    projectedSavable: number; // thu nhập định mức − chi tiêu dự kiến
    projectedGap: number; // > 0 = dự kiến hụt mục tiêu
    alreadySaved: number; // LTS + FFA đã trích trong kỳ
    pendingLoansTotal: number;
    dailyCapToHitTarget: number; // chi tối đa mỗi ngày đến hết kỳ để vẫn đủ mục tiêu
    daysLeft: number;
  };
  totals: { income: number; expense: number; neutral: number };
  transactions: Array<{
    date: string;
    name: string;
    category: string;
    jar: string;
    type: 'Thu' | 'Chi' | 'Hoàn tiền';
    /** Số góp vào báo cáo: thu +, chi +, hoàn tiền − ; 0 nếu không phải thu/chi (chuyển ví, tiết kiệm, mua hộ…) */
    amount: number;
    source: string;
    /** Số tiền gốc của khoản không phải thu/chi (amount = 0) */
    rawAmount?: number;
    /** Chỉ có ở món Cho vay / Mua hộ: "Đã thu lại" hoặc "Chưa thu lại …đ" */
    loanStatus?: string;
  }>;
}

// Tên ứng dụng / chuỗi cửa hàng hay chi lắt nhắt. So khớp NGUYÊN TỪ trên chữ không dấu,
// riêng "Be" so trên chữ CÓ dấu để "sữa cho bé" không bị tính là ứng dụng Be.
const LEAK_PLATFORMS: Array<{ label: string; re: RegExp; accented?: boolean }> = [
  ['ShopeeFood', 'shopeefood|shopee food'], ['Shopee', 'shopee'], ['Lazada', 'lazada'], ['TikTok Shop', 'tiktok'], ['Tiki', 'tiki'],
  ['Grab', 'grab\\w*'], ['Xanh SM', 'xanh sm|xanhsm'], ['Highlands', 'highlands?'], ['Phúc Long', 'phuc long'],
  ['Starbucks', 'starbucks'], ['Katinat', 'katinat'], ['Circle K', 'circle ?k'], ['GS25', 'gs25'], ['7-Eleven', '7-?eleven'],
  ['WinMart', 'winmart\\+?'], ['Bách Hóa Xanh', 'bach hoa xanh|bhx'], ['Long Châu', 'long chau'], ['Pharmacity', 'pharmacity'],
  ['Baemin', 'baemin'],
].map(([label, pat]) => ({ label, re: new RegExp(`(^|[^\\p{L}\\p{N}])(${pat})(?=$|[^\\p{L}\\p{N}])`, 'iu') }));
LEAK_PLATFORMS.push({ label: 'Be', re: /(^|[^\p{L}\p{N}])be(?=$|[^\p{L}\p{N}])/u, accented: true });

/** Nhãn ứng dụng / chuỗi cửa hàng của một khoản chi (null nếu không nhận ra). */
export function leakPlatformOf(text: string): string | null {
  const raw = (text || '').normalize('NFC').toLowerCase();
  const plain = removeVietnameseAccents(raw);
  const hit = LEAK_PLATFORMS.find(p => p.re.test(p.accented ? raw : plain));
  return hit ? hit.label : null;
}

export function buildAuditSnapshot(params: {
  data: StorageData;
  plus: PlusData;
  categoryMap: Record<string, CategoryInfo>;
  range: PeriodRange;
  /** Kỳ liền trước (để so sánh cùng số ngày) */
  prevRange?: PeriodRange;
  todayStr: string;
}): AuditSnapshot {
  const { data, plus, categoryMap, range, prevRange, todayStr } = params;
  const jarTargets = data.settings.jarTargets || DEFAULT_JARS;
  const inPeriod = (t: Transaction) => t.date >= range.start && t.date <= range.end;
  const sourceName = (id?: string) =>
    data.accts.find(a => a.id === id)?.name || data.cards.find(c => c.id === id)?.name || '';

  // 1) Thanh khoản
  const cashAccounts = data.accts
    .filter(a => a.type !== 'invest')
    .map(a => ({ name: a.name, type: a.type, balance: a.balance }));
  const cashTotal = cashAccounts.reduce((s, a) => s + a.balance, 0);
  const cards = data.cards.map(c => {
    const st = getCardStatementSummary(c, data.records, todayStr, plus.stmtOverrides);
    return {
      id: c.id,
      name: c.name,
      currentBalance: c.currentBalance,
      statementDue: st.remainingDue,
      /** Chi mới sau ngày sao kê: thuộc kỳ sau, KHÔNG phải trả đợt này (statementDue + newCharges = dư nợ) */
      newCharges: st.postStatementSpending,
      dueDate: st.dueDate,
      daysUntilDue: st.daysUntilDue,
      selfLimit: (plus.cardSelfLimits || {})[c.id] || 0,
      ...(() => {
        // Cùng cách tính "Đã quẹt" với Tổng quan / Tài sản (khớp số ngân hàng)
        const cyc = cardCycleSpentLikeBank(c, data, plus.stmtOverrides, todayStr, todayStr, plus.deletedTxIds);
        return {
          cycleSpent: cyc.spent,
          cycleFrom: cyc.from,
          cycleTo: cyc.to,
          selfLimitStatus: selfLimitLevel(cyc.spent, (plus.cardSelfLimits || {})[c.id] || 0),
        };
      })(),
    };
  });
  const cardDebtTotal = cards.reduce((s, c) => s + Math.max(0, c.currentBalance), 0);
  const dueSoonTotal = cards.filter(c => c.daysUntilDue <= 35).reduce((s, c) => s + c.statementDue, 0);
  const realSpendable = cashTotal - cardDebtTotal;

  // Nguồn trả thẻ: ví ít tiền là bình thường nếu lương / sổ tiết kiệm về kịp trước hạn thẻ.
  const horizon = addDays(todayStr, 35);
  const incomeOnTime: AuditSnapshot['liquidity']['sources']['incomeOnTime'] = [];
  const incomeLate: AuditSnapshot['liquidity']['sources']['incomeLate'] = [];
  const incomeRecs = (data.recs || []).filter(r => r.type === 'in' && r.amount > 0 && r.cycle !== 'weekly' && r.cycle !== 'yearly');
  const [ty, tm] = todayStr.split('-').map(Number);
  // Đã về chưa: có khoản thu cùng danh mục, lệch ≤ 20% số tiền, ghi từ 7 ngày trước ngày dự kiến trở đi.
  // Mỗi khoản thu chỉ ghép với một lần lương (lương chậm sang tháng sau không bị ghép nhầm cho cả hai tháng).
  const usedIncome = new Set<string>();
  /** Số lương CÒN THIẾU của lần lương ngày `date` (0 = đã về đủ). Lương trả nhiều đợt: cộng các đợt lại. */
  const remainingOf = (r: (typeof incomeRecs)[number], date: string, autoId: string) => {
    if (data.records.some(t => t.id === autoId)) return 0;
    let got = 0;
    data.records
      .filter(
        t =>
          !usedIncome.has(t.id) &&
          t.type === 'in' &&
          t.cat === r.cat &&
          (t.date || '') >= addDays(date, -7) &&
          (t.date || '') <= todayStr &&
          t.amount <= r.amount * 1.2
      )
      .sort((x, y) => x.date.localeCompare(y.date))
      .forEach(t => {
        if (got >= r.amount * 0.9) return;
        got += t.amount;
        usedIncome.add(t.id);
      });
    return got >= r.amount * 0.9 ? 0 : r.amount - got;
  };
  incomeRecs.forEach(r => {
    for (let i = -1; i <= 2; i++) {
      const mm0 = tm - 1 + i;
      const yy = ty + Math.floor(mm0 / 12);
      const mm = ((mm0 % 12) + 12) % 12 + 1;
      const monthKey = `${yy}-${String(mm).padStart(2, '0')}`;
      const date = clampedDate(yy, mm, r.dayOfMonth);
      if (date > horizon || date < addDays(todayStr, -20)) continue;
      const autoId = `tx_rec_${r.id}_${monthKey.replace('-', '')}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      const left = remainingOf(r, date, autoId);
      if (left <= 0) continue;
      const name = left < r.amount ? `${r.name} (còn thiếu đợt sau)` : r.name;
      (date > todayStr ? incomeOnTime : incomeLate).push({ name, amount: left, date });
    }
  });
  const depositsMaturing: AuditSnapshot['liquidity']['sources']['depositsMaturing'] = [];
  const depositsLocked: AuditSnapshot['liquidity']['sources']['depositsLocked'] = [];
  data.deps
    .filter(d => !d.closed && d.amount > 0)
    .forEach(d => {
      const item = { name: d.bank, amount: d.amount, date: d.maturityDate };
      (d.maturityDate && d.maturityDate <= horizon ? depositsMaturing : depositsLocked).push(item);
    });
  // Kiểm tra từng hạn thẻ theo thứ tự: nguồn về trước hạn đó có đủ trả cộng dồn các sao kê đến hạn đó không
  const dues = cards
    .filter(c => c.daysUntilDue <= 35 && c.statementDue > 0)
    .map(c => ({ date: c.dueDate, amount: c.statementDue }))
    .sort((a, b) => a.date.localeCompare(b.date));
  // Chỉ giữ lương / sổ về TRƯỚC hạn thẻ cuối cùng — về sau hạn thì không giúp trả thẻ kỳ này
  const lastDue = dues.length ? dues[dues.length - 1].date : horizon;
  const keepBefore = <T extends { date: string }>(arr: T[]) => arr.splice(0, arr.length, ...arr.filter(x => x.date <= lastDue));
  keepBefore(incomeOnTime);
  // Sổ đáo hạn sau hạn thẻ cuối: chuyển sang nhóm "rút sớm mất lãi"
  depositsMaturing.filter(x => x.date > lastDue).forEach(x => depositsLocked.push(x));
  keepBefore(depositsMaturing);
  const sumBy = (arr: Array<{ amount: number; date: string }>, d: string) => arr.filter(x => x.date <= d).reduce((s, x) => s + x.amount, 0);
  const sumAll = (arr: Array<{ amount: number }>) => arr.reduce((s, x) => s + x.amount, 0);
  let level: AuditSnapshot['liquidity']['level'] = 'safe';
  let shortDate: string | undefined;
  let shortAmount = 0;
  let needCum = 0;
  for (const due of dues) {
    needCum += due.amount;
    const safeSrc = cashTotal + sumBy(incomeOnTime, due.date) + sumBy(depositsMaturing, due.date);
    if (safeSrc >= needCum) continue;
    // Dự phòng: lương chậm (chưa chắc về), sổ phải rút trước hạn (mất lãi)
    const backup =
      safeSrc + sumAll(incomeLate) + sumAll(depositsLocked) + sumAll(depositsMaturing.filter(x => x.date > due.date));
    const lv = backup >= needCum ? 'warning' : 'danger';
    if (!shortDate) {
      shortDate = due.date;
      shortAmount = needCum - safeSrc;
    }
    if (lv === 'danger') {
      level = 'danger';
      break;
    }
    level = 'warning';
  }

  // 2) 6 hũ theo ngân sách định mức
  // Bản ghi báo cáo chung (tách từng món, trừ hoàn tiền) — cùng nguồn với Tổng quan / Sổ thu chi (utils/ledgerMath)
  const lines = reportLines(data.records, plus);
  const jars = computeJarStatuses({
    records: lines,
    range,
    todayStr,
    jarTargets,
    monthlyIncome: plus.monthlyIncome,
    categoryMap,
    cashbackToNec: plus.cashbackToNec,
  });
  const worstJar = [...jars]
    .filter(j => j.spent > 0)
    .sort((a, b) => a.remaining - b.remaining || b.usedPct - a.usedPct)[0];

  // 3) Tổng thu/chi kỳ (tách Trung tính)
  const periodTx = lines.filter(inPeriod);
  let income = 0;
  let expense = 0;
  let neutral = 0;
  // Cùng bộ hàm tính với app: thu = lineIncome, chi = lineSpend; phần còn lại (chuyển tiền, tiết kiệm, mua hộ…) là Trung tính
  periodTx.forEach(t => {
    if (t.excludeFromReport) return;
    const inc = lineIncome(t);
    const sp = lineSpend(t, categoryMap);
    income += inc;
    expense += sp;
    if (!inc && !sp) neutral += t.type === 'in' ? t.amount : spendAmountSigned(t);
  });

  // 4) Khoản treo: cho vay / mua hộ chưa thấy thu nợ
  const pendingTx = getPendingLoans(data, plus, todayStr);
  const pendingAmountByTx = new Map(pendingTx.map(l => [l.txId, l.amount]));
  const pendingLoans: AuditSnapshot['pendingLoans'] = pendingTx.map(l => ({
    title: [l.person, l.item].filter(Boolean).join(' · '),
    amount: l.amount,
    date: l.date,
    daysAgo: l.daysAgo,
    source: 'tx' as const,
  }));
  data.debts
    .filter(d => d.dir === 'lend' && !d.closed && d.amount - (d.paidAmount || 0) > 0)
    .forEach(d =>
      pendingLoans.push({
        title: `${d.name} · ${d.targetName}`,
        amount: d.amount - (d.paidAmount || 0),
        date: d.dueDate || '',
        daysAgo: 0,
        source: 'debt',
      })
    );

  // 5) Rò rỉ: giao dịch nhỏ tần suất cao (chỉ khoản thật sự là chi — cùng hàm lineSpend với báo cáo).
  // Bỏ nhóm trần CỐ ĐỊNH (sữa bỉm, học phí, điện nước…): mua nhiều lần là bình thường, không phải rò rỉ.
  const fixedCapIds = new Set((plus.categoryCaps || []).filter(c => c.fixed).map(c => c.id));
  const groups = new Map<string, { label: string; count: number; total: number }>();
  periodTx
    .filter(
      t =>
        t.type === 'out' &&
        !t.excludeFromReport &&
        t.amount <= 500_000 &&
        lineSpend(t, categoryMap) > 0 &&
        !fixedCapIds.has(capGroupOf(t, plus.categoryCaps || [], categoryMap) || '')
    )
    .forEach(t => {
      const label = leakPlatformOf(`${t.counterparty || ''} ${t.note || ''}`) || categoryMap[t.cat]?.name || t.cat;
      const g = groups.get(label) || { label, count: 0, total: 0 };
      g.count += 1;
      g.total += lineSpend(t, categoryMap);
      groups.set(label, g);
    });
  const leaks = [...groups.values()]
    .filter(g => g.count >= 3)
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)
    .map(g => ({
      ...g,
      avg: Math.round(g.total / g.count),
      pctOfIncome: plus.monthlyIncome > 0 ? Math.round((g.total / plus.monthlyIncome) * 1000) / 10 : 0,
    }));

  // 6) Tiết kiệm & quỹ
  const deposits = data.deps
    .filter(d => !d.closed)
    .map(d => ({ bank: d.bank, amount: d.amount + calculateDepositAccrued(d).accrued, maturityDate: d.maturityDate }));
  const goals = data.goals.map(g => {
    const linked = (plus.goalDepositLinks[g.id] || []).reduce((s, id) => {
      const d = data.deps.find(x => x.id === id && !x.closed);
      return s + (d ? d.amount + calculateDepositAccrued(d).accrued : 0);
    }, 0);
    return { title: g.title, current: g.currentAmount + linked, target: g.targetAmount, targetDate: g.targetDate };
  });

  // 7) Danh sách giao dịch kỳ (gọn cho AI)
  const transactions = periodTx
    .filter(t => !t.excludeFromReport)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-300)
    .map(t => {
      const jar = t.type === 'in' ? '' : classifyJar(t, categoryMap);
      const inc = lineIncome(t);
      const sp = lineSpend(t, categoryMap);
      // Khoản không phải thu/chi (chuyển ví, gửi tiết kiệm, mua hộ, trả thẻ…) ghi rõ, kèm số gốc
      const counted = inc || sp;
      return {
        date: t.date,
        name: (t.note || categoryMap[t.cat]?.name || '').slice(0, 80),
        category: categoryMap[t.cat]?.name || t.cat,
        jar: t.type === 'in' ? (inc ? 'Thu' : 'Trung tính') : jar ? JAR_META[jar].code : 'Trung tính',
        type: (t.type === 'in' ? 'Thu' : t.type === 'refund' ? 'Hoàn tiền' : 'Chi') as 'Thu' | 'Chi' | 'Hoàn tiền',
        amount: counted ? (t.type === 'in' ? inc : sp) : 0,
        ...(counted ? {} : { rawAmount: t.amount }),
        source: sourceName(t.accountId),
        // Món cho vay / mua hộ: ghi rõ đã thu lại hay chưa (cùng cách ghép với danh sách "chưa thu"),
        // để AI không tự đoán từ giao dịch rồi nhắc đòi khoản đã thu
        ...(t.type === 'out' && t.cat === 'cho_vay'
          ? pendingAmountByTx.has(t.id)
            ? { loanStatus: `Chưa thu lại ${pendingAmountByTx.get(t.id)}đ` }
            : { loanStatus: 'Đã thu lại' }
          : {}),
      };
    });

  const savingsGoal: AuditSnapshot['savingsGoal'] = (() => {
    const consumptionKeys = ['nec', 'play', 'educ', 'give'];
    const consumptionSpent = jars.filter(j => consumptionKeys.includes(j.key)).reduce((s, j) => s + j.spent, 0);
    // Mục tiêu tiết kiệm hằng tháng = ngân sách hũ LTS (Quỹ Tết & tích luỹ)
    const lts = jars.find(j => j.key === 'lts');
    const alreadySaved = lts?.spent || 0;
    const elapsedDays = Math.max(1, Math.min(range.totalDays, diffDays(range.start, todayStr) + 1));
    const daysLeft = Math.max(1, diffDays(todayStr, range.end) + 1);
    const projectedConsumption = Math.round((consumptionSpent / elapsedDays) * range.totalDays);
    const targetPct = lts?.targetPct ?? 0;
    const targetAmount = lts?.budget ?? Math.round((plus.monthlyIncome * targetPct) / 100);
    const projectedSavable = plus.monthlyIncome - projectedConsumption;
    return {
      targetPct,
      targetAmount,
      consumptionSpent,
      projectedConsumption,
      projectedSavable,
      projectedGap: Math.max(0, targetAmount - projectedSavable),
      alreadySaved,
      pendingLoansTotal: pendingLoans.reduce((s, l) => s + l.amount, 0),
      dailyCapToHitTarget: Math.max(
        0,
        Math.floor((plus.monthlyIncome - targetAmount - consumptionSpent) / daysLeft / 1000) * 1000
      ),
      daysLeft,
    };
  })();

  const buffer = computeIncomeBuffer({ data, plus, categoryMap, todayStr });

  // 8) Ngân sách chi tháng — cùng số với Tổng quan (tổng chi kỳ / data.settings.budget)
  const elapsedDays = Math.max(1, Math.min(range.totalDays, diffDays(range.start, todayStr) + 1));
  const projectedExpense = Math.round((expense / elapsedDays) * range.totalDays);
  const budgetLimit = data.settings.budget || 0;
  const budget = { limit: budgetLimit, spent: expense, left: budgetLimit - expense, projected: projectedExpense };

  // 9) Nhóm trần — cùng hàm spendingByCap với thẻ "Trần chi tiêu theo nhóm"
  const caps = plus.categoryCaps || [];
  const capSpent = spendingByCap(caps, lines, categoryMap, range.start, range.end);
  const capGroups = caps
    .map(c => {
      const sp = capSpent[c.id] || 0;
      return {
        name: c.name,
        cap: c.amount,
        spent: sp,
        left: c.amount - sp,
        pct: c.amount > 0 ? Math.round((sp / c.amount) * 100) : sp > 0 ? 100 : 0,
        cuttable: Boolean(c.cuttable),
        fixed: Boolean(c.fixed),
      };
    })
    .sort((a, b) => b.pct - a.pct);

  // 10) So với kỳ trước CÙNG SỐ NGÀY (VD 23 ngày đầu tháng trước) — so sánh công bằng giữa chừng kỳ
  const thisT = periodTotals(lines, range.start, range.end, categoryMap);
  let compare: AuditSnapshot['compare'];
  let prevByCat: Record<string, number> = {};
  if (prevRange) {
    const days = Math.min(elapsedDays, prevRange.totalDays);
    const prevEnd = addDays(prevRange.start, days - 1);
    const prevT = periodTotals(lines, prevRange.start, prevEnd, categoryMap);
    const nowEnd = addDays(range.start, days - 1);
    const nowT = periodTotals(lines, range.start, nowEnd, categoryMap);
    prevByCat = prevT.byCat;
    compare = {
      label: prevRange.label,
      days,
      expense: nowT.spend,
      prevExpense: prevT.spend,
      income: nowT.income,
      prevIncome: prevT.income,
    };
  }
  const topCategories = Object.entries(thisT.byCat)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([cat, amount]) => ({ name: categoryMap[cat]?.name || cat, amount, prevSameDays: prevByCat[cat] || 0 }));

  // 11) Điểm sức khoẻ — app tự chấm theo tiêu chí cố định (AI chỉ giải thích, không tự cho điểm)
  const criteria: HealthCriterion[] = [];
  criteria.push({
    label: 'Thanh khoản',
    max: 30,
    points: level === 'safe' ? 30 : level === 'warning' ? 15 : 0,
    note:
      level === 'safe'
        ? 'Ví + lương sắp về + sổ đáo hạn đủ trả thẻ đúng hạn'
        : level === 'warning'
        ? 'Chỉ đủ trả thẻ nếu lương chậm về kịp hoặc rút sổ trước hạn'
        : 'Kể cả rút hết tiết kiệm vẫn chưa đủ trả sao kê đúng hạn',
  });
  const spendLimit = budgetLimit > 0 ? budgetLimit : Math.max(0, plus.monthlyIncome - savingsGoal.targetAmount);
  if (spendLimit > 0) {
    const r = projectedExpense / spendLimit;
    criteria.push({
      label: 'Chi trong ngân sách',
      max: 25,
      points: r <= 1 ? 25 : r <= 1.1 ? 15 : r <= 1.25 ? 8 : 0,
      note: `Theo tốc độ hiện tại, cả kỳ chi khoảng ${Math.round(r * 100)}% ngân sách`,
    });
  }
  if (savingsGoal.targetAmount > 0) {
    const g = savingsGoal.projectedGap;
    criteria.push({
      label: 'Mục tiêu tiết kiệm',
      max: 20,
      points: g <= 0 ? 20 : g <= savingsGoal.targetAmount / 2 ? 10 : 0,
      note: g <= 0 ? 'Dự kiến đủ mục tiêu tiết kiệm' : 'Dự kiến hụt mục tiêu tiết kiệm',
    });
  }
  const overCaps = capGroups.filter(c => c.cap > 0 && c.left < 0);
  if (capGroups.some(c => c.cap > 0)) {
    criteria.push({
      label: 'Nhóm chi trong trần',
      max: 15,
      points: overCaps.length === 0 ? 15 : overCaps.length <= 2 ? 8 : 0,
      note: overCaps.length === 0 ? 'Chưa nhóm nào vượt trần' : `${overCaps.length} nhóm đã vượt trần`,
    });
  }
  const limited = cards.filter(c => c.selfLimit > 0);
  if (limited.length > 0) {
    const ok = limited.reduce((s, c) => s + (c.selfLimitStatus === 'ok' ? 1 : c.selfLimitStatus === 'near' ? 0.5 : 0), 0);
    const over = limited.filter(c => c.selfLimitStatus === 'over').length;
    criteria.push({
      label: 'Thẻ trong trần tự đặt',
      max: 15,
      points: Math.round((15 * ok) / limited.length),
      note: over > 0 ? `${over}/${limited.length} thẻ đã vượt trần quẹt kỳ này` : 'Các thẻ chưa vượt trần quẹt kỳ này',
    });
  }
  if (buffer?.active) {
    criteria.push({
      label: 'Vùng đệm chờ lương',
      max: 10,
      points: buffer.shortfall > 0 ? 0 : 10,
      note: buffer.shortfall > 0 ? 'Ví vùng đệm đang thiếu tiền' : 'Ví vùng đệm đủ tiền',
    });
  }
  const maxPts = criteria.reduce((s, c) => s + c.max, 0);
  const score = maxPts > 0 ? Math.round((criteria.reduce((s, c) => s + c.points, 0) / maxPts) * 100) : 0;
  const health = {
    score,
    // "Xuất sắc" chỉ khi mọi tiêu chí đều đạt trọn; tiêu chí nào mất trắng thì tối đa "Cần lưu ý"
    status:
      score >= 90 && criteria.every(c => c.points >= c.max)
        ? 'Xuất sắc'
        : score >= 75 && criteria.every(c => c.points > 0)
        ? 'Tốt'
        : score >= 50
        ? 'Cần lưu ý'
        : 'Báo động',
    criteria,
  };

  const elapsed = Math.max(0, Math.min(range.totalDays, diffDays(range.start, todayStr) + 1));
  return {
    period: {
      label: range.label,
      start: range.start,
      end: range.end,
      today: todayStr,
      elapsedPct: Math.round((elapsed / range.totalDays) * 100),
      daysLeft: Math.max(0, diffDays(todayStr, range.end)),
      isPast: todayStr > range.end,
    },
    monthlyIncome: plus.monthlyIncome,
    jarTargets,
    liquidity: {
      cashAccounts,
      cashTotal,
      cardDebtTotal,
      realSpendable,
      dueSoonTotal,
      sources: { incomeOnTime, incomeLate, depositsMaturing, depositsLocked, hasIncomeSchedule: incomeRecs.length > 0 },
      shortDate,
      shortAmount,
      level,
    },
    cards,
    jars,
    worstJar,
    savings: { deposits, goals },
    pendingLoans,
    leaks,
    buffer,
    budget,
    capGroups,
    topCategories,
    compare,
    health,
    savingsGoal,
    totals: { income, expense, neutral },
    transactions,
  };
}
