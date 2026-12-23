// Vùng đệm chờ lương: qua ngày 12 mà lương giữa tháng chưa ghi sổ thì vẫn nhắc, không tự tắt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeIncomeBuffer } from '../src/utils/incomeBuffer';
import { ALL_CATEGORIES } from '../src/constants/categories';

const M = 1_000_000;
const catMap = Object.fromEntries(ALL_CATEGORIES.map(c => [c.key, c]));
const plus: any = {
  monthlyIncome: 48 * M,
  stmtOverrides: {},
  buffer: { midIncomeFromDay: 10, midIncomeToDay: 12, startDay: 25, dailyEssential: 100_000 },
};
const dataWith = (records: any[]): any => ({
  records,
  recs: [],
  settings: {},
  cards: [],
  accts: [{ id: 'tech', name: 'Techcombank', type: 'bank', balance: 1 * M }],
});

test('Ngày 14 chưa thấy lương → vẫn nhắc, tính thêm 7 ngày', () => {
  const st = computeIncomeBuffer({ data: dataWith([]), plus, categoryMap: catMap, todayStr: '2026-12-14' });
  assert.equal(st.active, true);
  assert.equal(st.late, true);
  assert.equal(st.expectedBy, '2026-12-12');
  assert.equal(st.bufferEnd, '2026-12-21');
  assert.equal(st.days, 7);
});

test('Lương đã ghi ngày 11 → ngày 14 không nhắc nữa', () => {
  const rec = { id: 'l1', type: 'in', cat: 'luong', amount: 26 * M, date: '2026-12-11', accountId: 'tech' };
  const st = computeIncomeBuffer({ data: dataWith([rec]), plus, categoryMap: catMap, todayStr: '2026-12-14' });
  assert.equal(st.active, false);
  assert.equal(st.late, false);
});

test('Lương về chậm ngày 16 → từ lúc ghi sổ thì hết nhắc', () => {
  const rec = { id: 'l1', type: 'in', cat: 'luong', amount: 26 * M, date: '2026-12-16', accountId: 'tech' };
  assert.equal(computeIncomeBuffer({ data: dataWith([rec]), plus, categoryMap: catMap, todayStr: '2026-12-16' }).active, false);
});

test('Lương trả 2 đợt (đã khai 26tr): mới về đợt 1 thì vẫn nhắc và ghi số còn thiếu; về đủ thì tắt', () => {
  const rec = { id: 'r', type: 'in', name: 'Lương chồng', amount: 26 * M, cat: 'luong', cycle: 'monthly', dayOfMonth: 10 };
  const part1 = { id: 'p1', type: 'in', cat: 'luong', amount: 13 * M, date: '2026-12-10', accountId: 'tech' };
  const part2 = { id: 'p2', type: 'in', cat: 'luong', amount: 13 * M, date: '2026-12-15', accountId: 'tech' };
  const withRec = (records: any[]) => ({ ...dataWith(records), recs: [rec] });
  const st1 = computeIncomeBuffer({ data: withRec([part1]), plus, categoryMap: catMap, todayStr: '2026-12-14' });
  assert.equal(st1.active, true);
  assert.equal(st1.receivedSoFar, 13 * M);
  assert.equal(st1.missing, 13 * M);
  const st2 = computeIncomeBuffer({ data: withRec([part1, part2]), plus, categoryMap: catMap, todayStr: '2026-12-15' });
  assert.equal(st2.active, false);
});
