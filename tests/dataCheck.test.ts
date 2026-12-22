// Kiểm tra số liệu (mục C) trên bộ số mẫu D: mọi mục khớp 0 đồng; nghi nhập trùng được phát hiện.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDataCheck } from '../src/utils/dataCheck';
import { setOpeningRegistry } from '../src/utils/openings';
import { DEFAULT_CATEGORY_CAPS } from '../src/utils/categoryCaps';
import { ALL_CATEGORIES } from '../src/constants/categories';
import type { Transaction } from '../src/types/finance';

const M = 1_000_000;
const catMap = Object.fromEntries(ALL_CATEGORIES.map(c => [c.key, c]));

function build() {
  let n = 0;
  const T = (type: Transaction['type'], cat: string, amt: number, acc: string, extra: Partial<Transaction> = {}): Transaction => {
    n += 1;
    return { id: 't' + n, type, cat, amount: amt * M, date: `2026-12-${String(n * 2).padStart(2, '0')}`, note: cat, accountId: acc, createdAt: 10 + n, ...extra } as Transaction;
  };
  const records: Transaction[] = [
    T('in', 'luong', 25, 'bank'),
    T('in', 'luong', 15, 'bank'),
    T('out', 'an_uong', 3, 'cash'),
    T('out', 'mua_sam', 6, 'card', { id: 'buy6' }),
    T('out', 'tra_no', 4, 'bank', { id: 'tx_pay_card', excludeFromReport: true, note: 'Thanh toán sao kê thẻ Thẻ' }),
    T('out', 'tiet_kiem', 10, 'bank'),
    T('out', 'cho_vay', 2, 'cash', { counterparty: 'A', note: 'Cho A vay' }),
    T('in', 'thu_no', 1, 'cash', { counterparty: 'A', note: 'A trả' }),
    T('out', 'giao_duc', 5, 'bank'),
    T('refund', 'mua_sam', 1, 'card', { id: 'ref1' }),
    T('out', 'mua_sam', 3, 'card', { id: 'bundle' }),
    T('in', 'thu_no', 1, 'bank', { note: 'B trả tiền mua hộ' }),
    T('out', 'dau_tu', 2, 'bank'),
  ];
  const openings = {
    cash: { balance: 5 * M, date: '2026-11-30', setAt: 0 },
    bank: { balance: 20 * M, date: '2026-11-30', setAt: 0 },
    card: { balance: 0, date: '2026-11-30', setAt: 0 },
  };
  setOpeningRegistry(openings);
  const plus: any = {
    txSplits: { bundle: [{ id: 'mine', name: 'Của mình', amount: 2 * M, cat: 'mua_sam' }, { id: 'forB', name: 'Mua hộ B', amount: 1 * M, cat: 'cho_vay', beneficiary: 'B' }] },
    refundLinks: { ref1: { txId: 'buy6' } },
    loanSettled: {},
    openings,
    categoryCaps: DEFAULT_CATEGORY_CAPS,
    stmtOverrides: {},
    deletedTxIds: {},
  };
  const data: any = {
    records,
    accts: [{ id: 'cash', name: 'Tiền mặt', type: 'cash', balance: 5 * M }, { id: 'bank', name: 'Ngân hàng', type: 'bank', balance: 36 * M }],
    cards: [{ id: 'card', name: 'Thẻ', limit: 50 * M, currentBalance: 4 * M, statementDay: 25, dueDay: 10 }],
    // Rút ngân hàng về tiền mặt 4tr (chuyển ví)
    xfers: [{ id: 'xfer_1', fromId: 'bank', toId: 'cash', amount: 4 * M, date: '2026-12-05', createdAt: 100 }],
    deps: [{ amount: 10 * M, startDate: '2026-12-12', maturityDate: '2027-06-12', interestRate: 0, closed: false }],
    holds: [{ quantity: 1, buyPrice: 2 * M, currentPrice: 2.5 * M, type: 'fund', name: 'Quỹ' }],
    assets: [],
    debts: [],
  };
  return { data, plus };
}

test('Kiểm tra số liệu — mẫu D: mọi mục khớp 0 đồng', () => {
  const { data, plus } = build();
  const r = runDataCheck(data, plus, catMap, { start: '2026-12-01', end: '2026-12-31' }, '2026-12-31');
  assert.equal(r.spendBase, 15 * M);
  assert.equal(r.incomeBase, 40 * M);
  for (const c of [...r.spendChecks, ...r.incomeChecks]) assert.equal(c.diff, 0, c.label);
  const byId = Object.fromEntries(r.accounts.map(a => [a.id, a]));
  assert.equal(byId.cash.diff, 0, 'Tiền mặt');
  assert.equal(byId.bank.diff, 0, 'Ngân hàng');
  assert.equal(byId.card.diff, 0, 'Thẻ');
  assert.equal(byId.card.expected, 4 * M);
  assert.equal(r.netWorth.total, 50.5 * M);
  assert.equal(r.netWorth.diff, 0);
  assert.equal(r.issueCount, 0);
  assert.equal(r.duplicates.length, 0);
});

test('Kiểm tra số liệu — phát hiện nghi nhập trùng và chỉ ra số lệch', () => {
  const { data, plus } = build();
  const dup = { ...data.records[2], id: 'dup1', createdAt: 999 };
  data.records.push(dup); // nhập trùng khoản đi chợ 3tr, số dư ví không đổi
  const r = runDataCheck(data, plus, catMap, { start: '2026-12-01', end: '2026-12-31' }, '2026-12-31');
  assert.equal(r.duplicates.length, 1);
  assert.deepEqual(r.duplicates[0].ids.sort(), ['dup1', 't3']);
  const cash = r.accounts.find(a => a.id === 'cash')!;
  assert.equal(cash.diff, 3 * M, 'Số dư ví lệch đúng bằng khoản nhập trùng');
});
