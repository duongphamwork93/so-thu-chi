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
