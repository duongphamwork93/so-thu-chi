// Cố vấn AI: số liệu gửi AI phải khớp bộ hàm tính chung, trần thẻ so đúng số "đã quẹt kỳ này",
// nhóm "Be" không lẫn đồ cho bé, điểm sức khoẻ do app tự chấm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAuditSnapshot, leakPlatformOf } from '../src/utils/financialAudit';
import { setOpeningRegistry } from '../src/utils/openings';
import { DEFAULT_CATEGORY_CAPS } from '../src/utils/categoryCaps';
import { ALL_CATEGORIES } from '../src/constants/categories';
import type { Transaction } from '../src/types/finance';

const M = 1_000_000;
const K = 1_000;
const catMap = Object.fromEntries(ALL_CATEGORIES.map(c => [c.key, c]));

test('Nhận diện ứng dụng: "bé" không phải ứng dụng Be', () => {
  assert.equal(leakPlatformOf('Sữa cho bé'), null);
  assert.equal(leakPlatformOf('Bỉm cho bé Bun'), null);
  assert.equal(leakPlatformOf('Be bike đi làm'), 'Be');
  assert.equal(leakPlatformOf('Đặt xe BE'), 'Be');
  assert.equal(leakPlatformOf('GrabFood trưa'), 'Grab');
  assert.equal(leakPlatformOf('Shopee - ốp lưng'), 'Shopee');
  assert.equal(leakPlatformOf('Phúc Long trà'), 'Phúc Long');
  assert.equal(leakPlatformOf('Bánh tube'), null);
});

function build() {
  let n = 0;
  const T = (type: Transaction['type'], cat: string, amt: number, acc: string, date: string, extra: Partial<Transaction> = {}): Transaction => {
    n += 1;
    return { id: 't' + n, type, cat, amount: amt, date, note: cat, accountId: acc, createdAt: 10 + n, ...extra } as Transaction;
  };
  const records: Transaction[] = [
    // Kỳ trước (tháng 11): chi 2tr trong 10 ngày đầu, quẹt thẻ 8tr chưa trả (sao kê 25/11)
    T('out', 'an_uong', 2 * M, 'cash', '2026-11-05'),
    T('out', 'mua_sam', 8 * M, 'card', '2026-11-20'),
    // Kỳ này
    T('in', 'luong', 40 * M, 'bank', '2026-12-01'),
    T('out', 'an_uong', 3 * M, 'cash', '2026-12-02'),
    T('out', 'mua_sam', 4 * M, 'card', '2026-12-03', { id: 'buy4' }),
    T('refund', 'mua_sam', 1 * M, 'card', '2026-12-04', { id: 'ref1' }),
    T('out', 'con_sua_bim', 200 * K, 'cash', '2026-12-05', { note: 'Sữa cho bé' }),
    T('out', 'con_sua_bim', 200 * K, 'cash', '2026-12-06', { note: 'Sữa cho bé' }),
    T('out', 'con_sua_bim', 200 * K, 'cash', '2026-12-07', { note: 'Sữa cho bé' }),
    T('out', 'tiet_kiem', 5 * M, 'bank', '2026-12-08'),
  ];
  const openings = {
    cash: { balance: 10 * M, date: '2026-10-31', setAt: 0 },
    bank: { balance: 20 * M, date: '2026-10-31', setAt: 0 },
    card: { balance: 0, date: '2026-10-31', setAt: 0 },
  };
  setOpeningRegistry(openings);
  const plus: any = {
    txSplits: {},
    refundLinks: {}, // hoàn tiền chưa nối đơn gốc → trừ ở tháng hoàn
    loanSettled: {},
    openings,
    categoryCaps: DEFAULT_CATEGORY_CAPS,
    stmtOverrides: {},
    deletedTxIds: {},
    monthlyIncome: 40 * M,
    cardSelfLimits: { card: 5 * M },
    goalDepositLinks: {},
    buffer: { midIncomeFromDay: 10, midIncomeToDay: 12, startDay: 25, dailyEssential: 100_000, fixedItems: [] },
  };
  const data: any = {
    records,
    settings: { budget: 26 * M },
    accts: [{ id: 'cash', name: 'Tiền mặt', type: 'cash', balance: 4.4 * M }, { id: 'bank', name: 'Ngân hàng', type: 'bank', balance: 55 * M }],
    cards: [{ id: 'card', name: 'Thẻ', limit: 50 * M, currentBalance: 11 * M, statementDay: 25, dueDay: 10 }],
    xfers: [],
    deps: [],
    holds: [],
    assets: [],
    debts: [],
    goals: [],
    recs: [],
  };
  return { data, plus };
}

const snapOf = () => {
  const { data, plus } = build();
  return buildAuditSnapshot({
    data,
    plus,
    categoryMap: catMap,
    range: { start: '2026-12-01', end: '2026-12-31', totalDays: 31, label: 'Tháng 12/2026', rangeLabel: '' },
    prevRange: { start: '2026-11-01', end: '2026-11-30', totalDays: 30, label: 'Tháng 11/2026', rangeLabel: '' },
    todayStr: '2026-12-10',
  });
};

test('Giao dịch gửi AI cộng lại đúng bằng tổng thu / tổng chi của app (hoàn tiền là số âm)', () => {
  const snap = snapOf();
  const sum = (type: string) => snap.transactions.filter(t => t.type === type).reduce((s, t) => s + t.amount, 0);
  assert.equal(sum('Thu'), snap.totals.income);
  assert.equal(sum('Chi') + sum('Hoàn tiền'), snap.totals.expense);
  assert.ok(snap.transactions.some(t => t.type === 'Hoàn tiền' && t.amount === -1 * M));
  // Gửi tiết kiệm không phải chi: amount 0, giữ số gốc
  const dep = snap.transactions.find(t => t.rawAmount === 5 * M);
  assert.ok(dep && dep.amount === 0);
  assert.equal(snap.budget.spent, snap.totals.expense);
});

test('Trần thẻ so với "đã quẹt kỳ này", không so với tổng dư nợ gồm kỳ trước', () => {
  const snap = snapOf();
  const card = snap.cards[0];
  assert.equal(card.currentBalance, 11 * M);
  // Kỳ 26/11–25/12 (giống ngân hàng: khoản hoàn sau ngày chốt trừ vào sao kê cũ) = 4tr,
  // dưới trần 5tr dù tổng dư nợ 11tr
  assert.equal(card.cycleSpent, 4 * M);
  assert.equal(card.cycleFrom, '2026-11-26');
  assert.equal(card.selfLimitStatus, 'near'); // 4tr/5tr = 80%: sắp chạm, chưa vượt
});

test('Sữa cho bé không bị gom vào nhóm "Be"; so cùng số ngày kỳ trước; điểm do app chấm', () => {
  const snap = snapOf();
  assert.ok(!snap.leaks.some(l => l.label === 'Be'));
  assert.equal(snap.compare?.days, 10);
  assert.equal(snap.compare?.prevExpense, 2 * M);
  const h = snap.health;
  assert.ok(h.score >= 0 && h.score <= 100);
  assert.equal(h.score, Math.round((h.criteria.reduce((s, c) => s + c.points, 0) / h.criteria.reduce((s, c) => s + c.max, 0)) * 100));
});

// Thói quen: ví ít tiền, dư thì gửi tiết kiệm, lương về gần hạn thẻ mới trả thẻ.
function liquidityOf(opts: { recs?: any[]; deps?: any[]; extra?: any[] }) {
  const records: Transaction[] = [
    { id: 'c1', type: 'out', cat: 'mua_sam', amount: 10 * M, date: '2026-12-05', note: 'x', accountId: 'card', createdAt: 1 } as Transaction,
    ...(opts.extra || []),
  ];
  const openings = { cash: { balance: 2 * M, date: '2026-11-30', setAt: 0 }, card: { balance: 0, date: '2026-11-30', setAt: 0 } };
  setOpeningRegistry(openings);
  const plus: any = {
    txSplits: {}, refundLinks: {}, loanSettled: {}, openings, categoryCaps: DEFAULT_CATEGORY_CAPS, stmtOverrides: {}, deletedTxIds: {},
    monthlyIncome: 40 * M, cardSelfLimits: {}, goalDepositLinks: {},
    buffer: { midIncomeFromDay: 10, midIncomeToDay: 12, startDay: 25, dailyEssential: 100_000, fixedItems: [] },
  };
  const data: any = {
    records, settings: {}, xfers: [], holds: [], assets: [], debts: [], goals: [],
    accts: [{ id: 'cash', name: 'Tiền mặt', type: 'cash', balance: 2 * M }],
    cards: [{ id: 'card', name: 'VIB', limit: 50 * M, currentBalance: 10 * M, statementDay: 15, dueDay: 10 }],
    recs: opts.recs || [],
    deps: opts.deps || [],
  };
  return buildAuditSnapshot({
    data, plus, categoryMap: catMap,
    range: { start: '2026-12-01', end: '2026-12-31', totalDays: 31, label: 'Tháng 12/2026', rangeLabel: '' },
    todayStr: '2026-12-23',
  }).liquidity;
}
const salary = (day: number) => ({ id: 'luong', type: 'in', name: 'Lương chồng', amount: 25 * M, cat: 'luong', cycle: 'monthly', dayOfMonth: day });

test('Thanh khoản: ví ít tiền nhưng lương về trước hạn thẻ → An toàn', () => {
  const l = liquidityOf({ recs: [salary(30)] });
  assert.equal(l.dueSoonTotal, 10 * M);
  assert.equal(l.level, 'safe');
  assert.equal(l.sources.incomeOnTime[0].date, '2026-12-30');
});

test('Thanh khoản: lương quá ngày chưa về → Sát ngưỡng, chỉ ra hạn thẻ và số thiếu', () => {
  const l = liquidityOf({ recs: [salary(20)] });
  assert.equal(l.level, 'warning');
  assert.equal(l.sources.incomeLate.length, 1);
  assert.equal(l.shortAmount, 8 * M);
});

test('Thanh khoản: sổ đáo hạn trước hạn thẻ tính như tiền về; sổ chưa đáo hạn chỉ là dự phòng', () => {
  const dep = (maturityDate: string) => ({ id: 'd', bank: 'TCB', amount: 20 * M, termMonths: 6, interestRate: 5, startDate: '2026-07-01', maturityDate });
  assert.equal(liquidityOf({ deps: [dep('2027-01-05')] }).level, 'safe');
  assert.equal(liquidityOf({ deps: [dep('2027-06-01')] }).level, 'warning');
  assert.equal(liquidityOf({}).level, 'danger');
});

test('Thanh khoản: lương trả 2 đợt, mới về đợt 1 → phần còn thiếu tính là lương chậm', () => {
  const l = liquidityOf({
    recs: [salary(20)],
    extra: [{ id: 'p1', type: 'in', cat: 'luong', amount: 12 * M, date: '2026-12-20', accountId: 'cash', createdAt: 2 }],
  });
  assert.equal(l.sources.incomeLate.length, 1);
  assert.equal(l.sources.incomeLate[0].amount, 13 * M);
  assert.match(l.sources.incomeLate[0].name, /còn thiếu đợt sau/);
});
