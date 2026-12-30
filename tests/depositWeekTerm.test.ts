// Sổ tiết kiệm kỳ hạn tuần/ngày (ghi từ ảnh chụp, termMonths = 0): hiển thị kỳ hạn, lãi cuối kỳ, tái tục.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDepositTerm, calculateDepositAccrued } from '../src/utils/formatters';
import { computeRollover } from '../src/utils/depositRollover';
import { SavingsDeposit } from '../src/types/finance';

const dep: SavingsDeposit = {
  id: 'd1',
  bank: 'Sổ thử',
  amount: 20_000_000,
  termMonths: 0,
  interestRate: 0.5,
  startDate: '2026-12-30',
  maturityDate: '2027-01-06',
  rollover: 'all',
};

test('kỳ hạn 7 ngày hiện "1 tuần", 14 ngày "2 tuần", 10 ngày "10 ngày", 6 tháng giữ nguyên', () => {
  assert.equal(formatDepositTerm(dep), '1 tuần');
  assert.equal(formatDepositTerm({ ...dep, maturityDate: '2027-01-13' }), '2 tuần');
  assert.equal(formatDepositTerm({ ...dep, maturityDate: '2027-01-09' }), '10 ngày');
  assert.equal(formatDepositTerm({ ...dep, termMonths: 6 }), '6 tháng');
});

test('lãi cuối kỳ 20tr × 0,5%/năm × 7 ngày = 1.918đ (khớp ảnh ngân hàng)', () => {
  assert.equal(calculateDepositAccrued(dep).maturityInterest, 1_918);
});

test('tái tục sổ 1 tuần: kỳ mới cũng 7 ngày, không nhảy 1 tháng', () => {
  const r = computeRollover(dep, '2027-01-07')!;
  assert.equal(r.cycles, 1);
  assert.equal(r.startDate, '2027-01-06');
  assert.equal(r.maturityDate, '2027-01-13');
  assert.equal(r.amount, 20_001_918);
});
