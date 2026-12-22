// Bộ số mẫu mục D (BAO_CAO_RA_SOAT.md) — sai lệch cho phép 0 đồng.
// Chạy: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportLines, periodTotals, todayVN, daysUntil } from '../src/utils/ledgerMath';
import { spendingByCap, DEFAULT_CATEGORY_CAPS } from '../src/utils/categoryCaps';
import { computeJarStatuses, DEFAULT_JARS } from '../src/utils/jars';
import { calculateNetWorthBreakdown } from '../src/utils/formatters';
import { getPendingLoans } from '../src/utils/loans';
import { ALL_CATEGORIES } from '../src/constants/categories';
import type { Transaction } from '../src/types/finance';

const M = 1_000_000;
const catMap = Object.fromEntries(ALL_CATEGORIES.map(c => [c.key, c]));
const START = '2026-12-01';
const END = '2026-12-31';

function sample(linkRefund: boolean) {
  let n = 0;
  const T = (type: Transaction['type'], cat: string, amt: number, acc: string, extra: Partial<Transaction> = {}): Transaction => {
    n += 1;
    return { id: 't' + n, type, cat, amount: amt * M, date: `2026-12-${String(n * 2).padStart(2, '0')}`, note: cat, accountId: acc, createdAt: n, ...extra } as Transaction;
  };
  const records: Transaction[] = [
    T('in', 'luong', 25, 'bank'), // 1
    T('in', 'luong', 15, 'bank'),
    T('out', 'an_uong', 3, 'cash'), // 2
    T('out', 'mua_sam', 6, 'card', { id: 'buy6' }), // 4
    T('out', 'tra_no', 4, 'bank', { id: 'tx_pay_card', excludeFromReport: true }), // 5
    T('out', 'tiet_kiem', 10, 'bank'), // 6
    T('out', 'cho_vay', 2, 'cash', { counterparty: 'A', note: 'Cho A vay' }), // 7
    T('in', 'thu_no', 1, 'cash', { counterparty: 'A', note: 'A trả' }),
    T('out', 'giao_duc', 5, 'bank'), // 8
    T('refund', 'mua_sam', 1, 'card', { id: 'ref1' }), // 9 (trước đơn gộp 2 ngày)
    T('out', 'mua_sam', 3, 'card', { id: 'bundle' }), // 10
    T('in', 'thu_no', 1, 'bank', { note: 'B trả tiền mua hộ' }), // 11
    T('out', 'dau_tu', 2, 'bank'), // 12
    // 13: khoản chi 1tr đã xoá → không còn trong sổ
  ];
  const plus = {
    txSplits: {
      bundle: [
        { id: 'mine', name: 'Mua sắm của mình', amount: 2 * M, cat: 'mua_sam' },
        { id: 'forB', name: 'Mua hộ B', amount: 1 * M, cat: 'cho_vay', beneficiary: 'B' },
      ],
    },
    refundLinks: linkRefund ? { ref1: { txId: 'buy6' } } : {},
    loanSettled: {},
  };
  return { records, plus };
}

for (const linked of [true, false]) {
  test(`Mẫu D — hoàn tiền ${linked ? 'nối tay' : 'để app tự nối'}: mọi nơi ra thu 40, chi 15`, () => {
    const { records, plus } = sample(linked);
    const lines = reportLines(records, plus as any);
    const t = periodTotals(lines, START, END, catMap);
    assert.equal(t.income, 40 * M, 'Tổng thu');
    assert.equal(t.spend, 15 * M, 'Tổng chi');
    assert.deepEqual(t.byCat, { an_uong: 3 * M, mua_sam: 7 * M, giao_duc: 5 * M }, 'Theo danh mục');
    // Lịch = cộng từng ngày
    assert.equal(Object.values(t.byDay).reduce((s, d) => s + d.spend, 0), 15 * M, 'Tổng các ngày trên lịch');
    // Theo người
    assert.equal(Object.values(t.byPerson).reduce((s, v) => s + v, 0), 15 * M, 'Theo người');
    // Theo nhóm trần
    const caps = spendingByCap(DEFAULT_CATEGORY_CAPS, lines, catMap, START, END);
    assert.equal(Object.values(caps).reduce((s, v) => s + v, 0), 15 * M, 'Theo nhóm trần');
    // Theo hũ (không gồm tiền đưa vào tiết kiệm / đầu tư: LTS, FFA)
    const jars = computeJarStatuses({ records: lines, range: { start: START, end: END, totalDays: 31 } as any, todayStr: END, jarTargets: DEFAULT_JARS, monthlyIncome: 40 * M, categoryMap: catMap });
    assert.equal(jars.filter(j => j.key !== 'lts' && j.key !== 'ffa').reduce((s, j) => s + j.spent, 0), 15 * M, 'Theo hũ');
    // Mua sắm vượt ngân sách 4tr đúng 3tr
    assert.equal(t.byCat.mua_sam - 4 * M, 3 * M);
  });
}

test('Mẫu D — tài sản ròng cuối 50,5 = 25 + 40 − 15 + 0,5', () => {
  const data: any = {
    accts: [{ id: 'cash', balance: 5 * M }, { id: 'bank', balance: 36 * M }],
    cards: [{ id: 'card', currentBalance: 4 * M }],
    deps: [{ amount: 10 * M, startDate: '2026-12-12', maturityDate: '2027-06-12', rate: 0, closed: false }],
    holds: [{ quantity: 1, buyPrice: 2 * M, currentPrice: 2.5 * M, type: 'fund' }],
    assets: [],
    debts: [{ dir: 'lend', amount: 2 * M, paidAmount: 1 * M, closed: false }],
  };
  const nw = calculateNetWorthBreakdown(data);
  assert.equal(nw.netWorth, 50.5 * M);
  assert.equal(nw.netWorth, 25 * M + 40 * M - 15 * M + 0.5 * M);
});

test('Ngày theo giờ Việt Nam', () => {
  // 23:30 ngày 21/12 giờ UTC = 06:30 sáng 22/12 giờ VN
  assert.equal(todayVN(new Date('2026-12-21T23:30:00Z')), '2026-12-22');
  assert.equal(todayVN(new Date('2026-12-22T16:59:00Z')), '2026-12-22');
  assert.equal(todayVN(new Date('2026-12-22T17:00:00Z')), '2026-12-23');
  // Sổ đáo hạn 17/12, hôm nay 22/12 → đã quá 5 ngày
  assert.equal(daysUntil('2026-12-17', '2026-12-22'), -5);
  assert.equal(daysUntil('2026-12-22', '2026-12-22'), 0);
});

test('Mẫu D — mua hộ / cho vay ghi bằng giao dịch: A còn nợ 1, B còn nợ 0; tài sản ròng 50,5', () => {
  const { records, plus } = sample(true);
  const data: any = {
    records,
    accts: [{ id: 'cash', name: 'Tiền mặt', balance: 5 * M }, { id: 'bank', name: 'Ngân hàng', balance: 36 * M }],
    cards: [{ id: 'card', name: 'Thẻ', currentBalance: 4 * M }],
    deps: [{ amount: 10 * M, startDate: '2026-12-12', maturityDate: '2027-06-12', rate: 0, closed: false }],
    holds: [{ quantity: 1, buyPrice: 2 * M, currentPrice: 2.5 * M, type: 'fund' }],
    assets: [],
    debts: [],
  };
  const loans = getPendingLoans(data, plus as any, END);
  assert.deepEqual(loans.map(l => [l.person, l.amount]), [['A', 1 * M]]);
  const nw = calculateNetWorthBreakdown(data, plus as any, END);
  assert.equal(nw.pendingLoans, 1 * M);
  assert.equal(nw.netWorth, 50.5 * M);
});

test('Mua hộ trong đơn gộp, chưa ghi tên người: khoản thu ghi rõ tên món → gạch đúng món (dữ liệu thật 21/12)', async () => {
  const { getPendingLoans } = await import('../src/utils/loans');
  const records: any[] = [
    { id: 'bun', type: 'out', cat: 'mua_sam', amount: 600000, date: '2026-12-12', note: 'Shopee – đơn gộp 2 món', accountId: 'card', createdAt: 1 },
    { id: 'cv', type: 'out', cat: 'cho_vay', amount: 830835, date: '2026-12-07', note: 'Shopee - Viên canh ăn liền C vân', counterparty: 'C vân', accountId: 'card', createdAt: 2 },
    { id: 'rep', type: 'in', cat: 'thu_no', amount: 830835 + 251599, date: '2026-12-21', counterparty: 'C vân', excludeFromReport: true, accountId: 'bank', createdAt: 3,
      note: 'Thu tiền mua hộ gộp 2 khoản: C vân – Shopee - Viên canh ăn liền; Shopee - VoiSportSaiGon - Bình nước mềm Sherpa Flask T8 (x2)' },
  ];
  const plus: any = {
    txSplits: { bun: [{ id: 'm', name: 'Đồ của mình', amount: 348401, cat: 'mua_sam' }, { id: 'v', name: 'VoiSportSaiGon - Bình nước mềm Sherpa Flask T8 (x2)', amount: 251599, cat: 'cho_vay' }] },
    refundLinks: {}, loanSettled: {}, deletedTxIds: {},
  };
  const data: any = { records, accts: [], cards: [], debts: [] };
  assert.deepEqual(getPendingLoans(data, plus, '2026-12-22'), []);
  // Chưa có khoản thu → món VoiSport vẫn là phải thu
  const before = getPendingLoans({ ...data, records: records.slice(0, 2) }, plus, '2026-12-20');
  assert.deepEqual(before.map(l => l.amount).sort(), [251599, 830835]);
});

test('Khoản thu gộp 4 món, 1 món ghi tên khác trong sổ (AONIJIE 21/12): phần dư đúng bằng món đó → gạch', async () => {
  const { getPendingLoans } = await import('../src/utils/loans');
  // Món AONIJIE (12/12) đứng TRƯỚC 2 món của C vân (15–17/12): lúc xét nó, khoản thu chưa trừ các món kia
  const records: any[] = [
    { id: 'cv1', type: 'out', cat: 'cho_vay', amount: 830835, date: '2026-12-15', note: 'Shopee - Viên canh ăn liền C vân', counterparty: 'C vân', accountId: 'card', createdAt: 1 },
    { id: 'cv2', type: 'out', cat: 'cho_vay', amount: 99300, date: '2026-12-17', note: 'Shopee - Bánh C vân', counterparty: 'C vân', accountId: 'card', createdAt: 2 },
    { id: 'b1', type: 'out', cat: 'mua_sam', amount: 600000, date: '2026-12-12', note: 'Shopee – đơn gộp', accountId: 'card', createdAt: 3 },
    { id: 'b2', type: 'out', cat: 'mua_sam', amount: 530236, date: '2026-12-12', note: 'Mua Hàng / Shopee – đơn 3 món', accountId: 'card', createdAt: 4 },
    { id: 'rep', type: 'in', cat: 'thu_no', amount: 1435438, date: '2026-12-21', counterparty: 'C vân', excludeFromReport: true, accountId: 'bank', createdAt: 5,
      note: 'Thu tiền mua hộ gộp 4 khoản: C vân – Shopee - AONIJIE Running Store - AONIJIE E4432 Nâng cấp Trekking Ba Lan; Shopee - VoiSportSaiGon - Bình nước mềm Sherpa Flask T8 (x2)' },
  ];
  const plus: any = {
    txSplits: {
      b1: [{ id: 'm', name: 'Đồ của mình', amount: 348401, cat: 'mua_sam' }, { id: 'v', name: 'VoiSportSaiGon - Bình nước mềm Sherpa Flask T8 (x2)', amount: 251599, cat: 'cho_vay' }],
      b2: [{ id: 'h', name: 'HIOHYU', amount: 276532, cat: 'con_do_dung' }, { id: 'a', name: 'AONIJIE Running Store - Túi Trekking E4432 chống nước', amount: 253704, cat: 'cho_vay' }],
    },
    refundLinks: {}, loanSettled: {}, deletedTxIds: {},
  };
  const data: any = { records, accts: [], cards: [], debts: [] };
  assert.deepEqual(getPendingLoans(data, plus, '2026-12-22'), []);
  // Xem chi tiết khoản thu: thấy đủ 4 món, tổng đúng bằng khoản thu
  const { getLoanLinks, withReceivedMark } = await import('../src/utils/loans');
  const links = getLoanLinks(data, plus).filter(l => l.repId === 'rep');
  assert.equal(links.length, 4);
  assert.equal(links.reduce((s, l) => s + l.amount, 0), 1435438);
  assert.ok(links.some(l => l.loanId === 'b2#a' && l.loan?.note?.startsWith('AONIJIE')));
  // Ghi chú "đã nhận tiền hoàn" không bị ghi lặp
  const once = withReceivedMark('Túi', '2026-12-22');
  assert.equal(once, 'Túi · ✓ Đã nhận tiền hoàn 22/12');
  assert.equal(withReceivedMark(once, '2026-12-23'), once);
  // Khoản thu thiếu 1 món → món không ghép được tên vẫn còn chờ thu (không ép khớp)
  const short = records.map(r => (r.id === 'rep' ? { ...r, amount: 1435438 - 253704 } : r));
  assert.deepEqual(getPendingLoans({ ...data, records: short }, plus, '2026-12-22').map(l => l.amount), [253704]);
});

test('Món mua hộ trong đơn gộp có ghi người nhờ → hiện đúng tên người', async () => {
  const { getPendingLoans } = await import('../src/utils/loans');
  const records: any[] = [{ id: 'b', type: 'out', cat: 'mua_sam', amount: 500000, date: '2026-12-12', note: 'Shopee – đơn gộp', accountId: 'card', createdAt: 1 }];
  const plus: any = {
    txSplits: { b: [{ id: 'm', name: 'Đồ của mình', amount: 246296, cat: 'mua_sam' }, { id: 'a', name: 'Túi Trekking', amount: 253704, cat: 'cho_vay', counterparty: 'C vân' }] },
    refundLinks: {}, loanSettled: {}, deletedTxIds: {},
  };
  const loans = getPendingLoans({ records, accts: [], cards: [], debts: [] } as any, plus, '2026-12-22');
  assert.deepEqual(loans.map(l => [l.person, l.item, l.amount]), [['C vân', 'Túi Trekking', 253704]]);
});
