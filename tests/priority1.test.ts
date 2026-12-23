// Ưu tiên 1 (rà soát 23/12): khoản định kỳ không ghi trùng, hoàn tiền thẻ, đếm kỳ lương của Quỹ mục tiêu,
// ô trả thẻ ở Tổng quan tách chi mới kỳ sau khỏi số phải trả đợt này.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findManualPayment, recurringMatchState, recurringLinkKey } from '../src/utils/recurringMatch';
import { listPaydaysBefore } from '../src/utils/funds';
import { isCardCashback } from '../src/utils/txKind';
import { getCardStatementSummary } from '../src/utils/creditCardStatement';
import type { CreditCard, RecurringItem, Transaction } from '../src/types/finance';

const yt: RecurringItem = {
  id: 'rec_yt', type: 'out', name: 'YouTube Premium', amount: 65_000, cat: 'giai_tri',
  cycle: 'monthly', dayOfMonth: 18, accountId: 'tech_stk', autoRecord: true,
} as RecurringItem;
const tx = (id: string, p: Partial<Transaction>): Transaction =>
  ({ id, type: 'out', cat: 'khac', amount: 0, date: '2026-12-01', accountId: 'x', createdAt: 1, ...p }) as Transaction;

test('YouTube: giao dịch ghi tay cùng số tiền, cùng tài khoản, KHÁC danh mục vẫn được nhận ra (không tự ghi trùng)', () => {
  const recs = [tx('m1', { note: 'Gói youtube thanh toán bằng momo', amount: 65_000, date: '2026-12-18', accountId: 'tech_stk', cat: 'hoa_don' })];
  const st = recurringMatchState(yt, '2026-12', recs);
  assert.equal(st.kind, 'candidate');
  assert.ok(findManualPayment(yt, '2026-12', recs));
});

test('Đã liên kết thì là "linked"; giao dịch tháng trước không bị ghép cho tháng này', () => {
  const recs = [
    tx('nov', { amount: 65_000, date: '2026-11-18', accountId: 'tech_stk', cat: 'giai_tri' }),
    tx('dec', { amount: 65_000, date: '2026-12-18', accountId: 'tech_stk', cat: 'giai_tri' }),
  ];
  assert.equal(recurringMatchState(yt, '2026-12', recs, { [recurringLinkKey('rec_yt', '2026-12')]: 'dec' }).kind, 'linked');
  // Chỉ có giao dịch tháng 11 → tháng 12 chưa có gì giống
  assert.equal(recurringMatchState(yt, '2026-12', [recs[0]]).kind, 'none');
});

test('Khác tài khoản VÀ khác danh mục, hoặc số tiền lệch xa → không coi là giống', () => {
  const recs = [
    tx('a', { amount: 65_000, date: '2026-12-18', accountId: 'vib', cat: 'an_uong' }),
    tx('b', { amount: 150_000, date: '2026-12-18', accountId: 'tech_stk', cat: 'giai_tri' }),
  ];
  assert.equal(recurringMatchState(yt, '2026-12', recs).kind, 'none');
});

test('Quỹ mục tiêu: từ 23/12/2026 đến 30/01/2027, ngày lương 30 và 10 → 2 kỳ (30/12, 10/01), không tính 30/01', () => {
  assert.deepEqual(listPaydaysBefore([30, 10], '2026-12-23', '2027-01-30'), ['2026-12-30', '2027-01-10']);
  assert.deepEqual(listPaydaysBefore([30, 10], '2026-12-23', '2027-01-31'), ['2026-12-30', '2027-01-10', '2027-01-30']);
  assert.deepEqual(listPaydaysBefore([10], '2026-12-23', '2026-12-30'), []);
});

test('Hoàn tiền về thẻ (khoản thu, danh mục Hoàn tiền) được nhận ra; về tài khoản thường thì không', () => {
  const cards = [{ id: 'hsbc' }];
  assert.equal(isCardCashback({ type: 'in', cat: 'hoan_tien', accountId: 'hsbc' }, cards), true);
  assert.equal(isCardCashback({ type: 'in', cat: 'hoan_tien', accountId: 'tech_stk' }, cards), false);
  assert.equal(isCardCashback({ type: 'refund', cat: 'mua_sam', accountId: 'hsbc' }, cards), false);
});

test('Thẻ: chi mới sau ngày sao kê thuộc kỳ sau, không cộng vào số phải trả đợt này', () => {
  const card = { id: 'vib', name: 'VIB', statementDay: 15, dueDay: 5, currentBalance: 7_000_000 + 1_815_600, limit: 50_000_000, bank: 'VIB' } as CreditCard;
  const records = [
    tx('s1', { accountId: 'vib', amount: 7_000_000, date: '2026-12-10', cat: 'mua_sam' }),
    tx('n1', { accountId: 'vib', amount: 1_815_600, date: '2026-12-20', cat: 'mua_sam' }),
  ];
  const st = getCardStatementSummary(card, records, '2026-12-23');
  assert.equal(st.remainingDue, 7_000_000);
  assert.equal(st.postStatementSpending, 1_815_600);
});
