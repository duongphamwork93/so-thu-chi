// Ưu tiên 2 (rà soát 23/12): gợi ý cân lại % 6 hũ theo Ngân sách chi, cảnh báo quỹ mục tiêu không khả thi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestJarRebalance, SPEND_JARS } from '../src/utils/jars';
import { planFundFeasibility, FundStatus } from '../src/utils/funds';

const M = 1_000_000;

test('6 hũ: thu định mức 48tr, ngân sách chi 23tr → tổng hũ chi 22,56tr (47%), tổng % vẫn 100', () => {
  const r = suggestJarRebalance({ nec: 26, play: 3, educ: 18, give: 3, ffa: 0, lts: 50 }, 48 * M, 23 * M)!;
  const spendPct = SPEND_JARS.reduce((s, k) => s + r.targets[k], 0);
  assert.equal(spendPct, 47);
  assert.equal(Object.values(r.targets).reduce((s, v) => s + v, 0), 100);
  assert.equal(r.spendTotal, 22_560_000);
  assert.ok(Math.abs(r.gap) < 480_000); // lệch nhỏ hơn 1% thu nhập
});

const fund = (id: string, date: string, perPayday: number, missing: number, paydaysLeft: number): FundStatus =>
  ({ goal: { id, title: id, targetAmount: missing, currentAmount: 0, targetDate: date }, linkedDeps: [], linkedSum: 0, total: 0,
     missing, pct: 0, hasDate: true, daysLeft: 0, paydaysLeft, paydayDates: [], perPayday }) as FundStatus;

test('Quỹ: tổng 26,7tr/kỳ vượt khả năng 12,5tr/kỳ → không khả thi, quỹ hạn gần được ưu tiên', () => {
  const f = planFundFeasibility(
    [fund('xe', '2027-06-30', 12 * M, 144 * M, 12), fund('tet', '2027-01-30', 10.5 * M, 21 * M, 2), fund('dl', '2027-03-30', 4.2 * M, 25.2 * M, 6)],
    12.5 * M, 2, '2026-12-23'
  );
  assert.equal(f.feasible, false);
  assert.equal(f.totalPerPayday, 26.7 * M);
  assert.deepEqual(f.rows.map(r => r.fund.goal.id), ['tet', 'dl', 'xe']);
  assert.equal(f.rows[0].ok, true);
  assert.equal(f.rows[1].ok, false);
  assert.equal(f.rows[1].alloc, 2 * M);
  assert.ok(f.rows[1].extendTo && f.rows[1].extendTo > '2027-03-30');
});
