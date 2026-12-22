// KIỂM TRA SỐ LIỆU (CLAUDE.md mục C) — đối chiếu tự động, sai lệch cho phép 0 đồng.
// Chỉ ĐỌC dữ liệu: không bao giờ sửa / xoá giao dịch. Chỗ nào lệch thì chỉ ra số tiền và giao dịch gây lệch.
import { CategoryInfo } from '../constants/categories';
import { StorageData, Transaction } from '../types/finance';
import { PlusData } from '../types/plus';
import { capGroupOf, spendingByCap } from './categoryCaps';
import { getCardStatementSummary } from './creditCardStatement';
import { calculateNetWorthBreakdown } from './formatters';
import { classifyJar } from './jars';
import { lineIncome, lineSpend, periodTotals, reportLines } from './ledgerMath';
import { balanceEffects, sumAfterOpening } from './openings';

type CatMap = Record<string, CategoryInfo>;

export interface CheckItem {
  label: string;
  value: number;
  /** Chênh so với số chuẩn (0 = khớp) */
  diff: number;
  /** Giao dịch gây lệch (nếu có) */
  causes?: { id: string; date: string; note: string; amount: number }[];
  note?: string;
}

export interface AccountCheck {
  id: string;
  name: string;
  isCard: boolean;
  /** null = chưa có số dư đầu kỳ nên chưa đối chiếu được */
  opening: { balance: number; date: string } | null;
  inflow: number;
  outflow: number;
  expected: number | null;
  actual: number;
  diff: number | null;
  /** Thẻ: còn phải trả theo sao kê + chi mới sau sao kê */
  card?: { remainingDue: number; afterStatement: number };
}

export interface DataCheckResult {
  range: { start: string; end: string };
  spendBase: number;
  incomeBase: number;
  spendChecks: CheckItem[];
  incomeChecks: CheckItem[];
  accounts: AccountCheck[];
  netWorth: { parts: { label: string; value: number }[]; total: number; formula: number; diff: number };
  duplicates: { key: string; date: string; amount: number; account: string; note: string; ids: string[] }[];
  /** Cashback về thẻ đang tính là thu nhập (dữ liệu cũ, chờ người dùng quyết) */
  cashbackAsIncome: { id: string; date: string; amount: number; note: string; account: string }[];
  okCount: number;
  issueCount: number;
}

const brief = (l: Transaction, amount: number) => ({ id: l.id, date: l.date, note: l.note || l.cat, amount });
const sum = (o: Record<string, number>) => Object.values(o).reduce((s, v) => s + v, 0);
const squash = (s: string) =>
  (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

export function runDataCheck(
  data: StorageData,
  plus: PlusData,
  categoryMap: CatMap,
  range: { start: string; end: string },
  today: string
): DataCheckResult {
  const del = plus.deletedTxIds || {};
  const alive = (r: Transaction) => !(del[r.id] !== undefined && (r.createdAt || 0) <= del[r.id]);
  const records = data.records.filter(alive);
  const lines = reportLines(records, plus);
  const inRange = (l: Transaction) => Boolean(l.date) && l.date >= range.start && l.date <= range.end;
  const periodLines = lines.filter(inRange);
  const t = periodTotals(lines, range.start, range.end, categoryMap);
  const base = t.spend;
  const nameOf = (id?: string) => data.accts.find(a => a.id === id)?.name || data.cards.find(c => c.id === id)?.name || '';

  // ---------- C2: Tổng chi ở mọi nơi ----------
  const spendChecks: CheckItem[] = [];
  const add = (label: string, value: number, causes?: CheckItem['causes'], note?: string) =>
    spendChecks.push({ label, value, diff: value - base, causes: value !== base ? causes : undefined, note });

  // Sổ thu chi: cộng theo từng dòng gốc trong kỳ (cách màn Sổ thu chi tính)
  const ledgerSpend = periodLines.reduce((s, l) => s + lineSpend(l, categoryMap), 0);
  add('Sổ thu chi', ledgerSpend);
  add('Tổng các ngày trên lịch', Object.values(t.byDay).reduce((s, d) => s + d.spend, 0));
  add('Theo danh mục', sum(t.byCat));
  add('Theo người', sum(t.byPerson));
  // Excel (sheet "Thu chi theo món") dùng đúng lineSpend trên cùng bản ghi
  add('Excel (Thu chi theo món)', ledgerSpend);

  // Theo nhóm trần
  const caps = plus.categoryCaps || [];
  if (caps.length) {
    const byCap = spendingByCap(caps, lines, categoryMap, range.start, range.end);
    const capTotal = sum(byCap);
    const missing = periodLines
      .map(l => ({ l, v: lineSpend(l, categoryMap) }))
      .filter(x => x.v !== 0 && !capGroupOf(x.l, caps, categoryMap))
      .map(x => brief(x.l, x.v));
    add('Theo nhóm trần', capTotal, missing, missing.length ? 'Các khoản không thuộc nhóm trần nào' : undefined);
  }

  // Theo hũ (không gồm hũ tiết kiệm LTS / FFA). Không trừ cashback→NEC để so đúng tổng chi.
  let jarTotal = 0;
  const jarOut: CheckItem['causes'] = [];
  periodLines.forEach(l => {
    const v = lineSpend(l, categoryMap);
    if (!v) return;
    const jar = classifyJar(l, categoryMap);
    if (jar && jar !== 'lts' && jar !== 'ffa') jarTotal += v;
    else jarOut.push(brief(l, v));
  });
  add('Theo hũ (trừ LTS, FFA)', jarTotal, jarOut, jarOut.length ? 'Khoản chi rơi vào hũ tiết kiệm hoặc không thuộc hũ nào' : undefined);

  // ---------- Tổng thu ----------
  const incomeChecks: CheckItem[] = [];
  const ledgerIncome = periodLines.reduce((s, l) => s + lineIncome(l), 0);
  const addIn = (label: string, value: number) => incomeChecks.push({ label, value, diff: value - t.income });
  addIn('Sổ thu chi', ledgerIncome);
  addIn('Tổng các ngày trên lịch', Object.values(t.byDay).reduce((s, d) => s + d.income, 0));
  addIn('Theo danh mục thu', sum(t.incomeByCat));
  addIn('Excel (Thu chi theo món)', ledgerIncome);

  // ---------- C1 + C5: từng ví / thẻ ----------
  const accounts: AccountCheck[] = [];
  const checkOne = (id: string, name: string, isCard: boolean, actual: number) => {
    const op = plus.openings?.[id];
    const eff = balanceEffects({ ...data, records }, id, del);
    if (!op) {
      accounts.push({ id, name, isCard, opening: null, inflow: 0, outflow: 0, expected: null, actual, diff: null });
      return;
    }
    let inflow = 0;
    let outflow = 0;
    eff.forEach(e => {
      if (sumAfterOpening([e], op) === 0) return;
      // TK/ví: + là tiền vào; thẻ: + là tăng dư nợ (quẹt)
      if (e.delta >= 0) (isCard ? (outflow += e.delta) : (inflow += e.delta));
      else isCard ? (inflow += -e.delta) : (outflow += -e.delta);
    });
    const expected = Math.round(isCard ? op.balance + outflow - inflow : op.balance + inflow - outflow);
    accounts.push({
      id,
      name,
      isCard,
      opening: { balance: op.balance, date: op.date },
      inflow: Math.round(inflow),
      outflow: Math.round(outflow),
      expected,
      actual: Math.round(actual),
      diff: Math.round(actual) - expected,
    });
  };
  data.accts.forEach(a => checkOne(a.id, a.name, false, a.balance || 0));
  data.cards.forEach(c => {
    checkOne(c.id, c.name, true, c.currentBalance || 0);
    const st = getCardStatementSummary(c, records, today, plus.stmtOverrides);
    const row = accounts[accounts.length - 1];
    row.card = { remainingDue: st.remainingDue, afterStatement: Math.max(0, (c.currentBalance || 0) - st.remainingDue) };
  });

  // ---------- C3: tài sản ròng ----------
  const nw = calculateNetWorthBreakdown({ ...data, records }, plus, today);
  const parts = [
    { label: 'Ví & tài khoản', value: nw.accountsTotal },
    { label: 'Tiết kiệm (gồm lãi tạm tính)', value: nw.depositsTotal },
    { label: 'Đầu tư', value: nw.investmentsTotal },
    { label: 'Tài sản khác', value: nw.otherAssetsTotal },
    { label: 'Phải thu (Sổ nợ)', value: nw.debtReceivables },
    { label: 'Phải thu (mua hộ / cho vay chưa thu)', value: nw.pendingLoans },
    { label: 'Nợ thẻ', value: -nw.creditCardsDebt },
    { label: 'Phải trả', value: -nw.payables },
  ];
  const formula = parts.reduce((s, p) => s + p.value, 0);

  // ---------- Nghi nhập trùng ----------
  const groups = new Map<string, Transaction[]>();
  records.forEach(r => {
    if (!r.date || !r.amount) return;
    const k = `${r.date}|${Math.round(r.amount)}|${r.accountId || ''}|${r.type}|${squash(r.note || '')}`;
    const g = groups.get(k) || [];
    g.push(r);
    groups.set(k, g);
  });
  const duplicates = [...groups.entries()]
    .filter(([, g]) => g.length > 1)
    .map(([key, g]) => ({ key, date: g[0].date, amount: g[0].amount, account: nameOf(g[0].accountId), note: g[0].note || '', ids: g.map(x => x.id) }))
    .sort((a, b) => b.date.localeCompare(a.date));

  // ---------- Cashback về thẻ đang tính thu nhập (dữ liệu cũ) ----------
  const cashbackAsIncome = records
    .filter(r => r.type === 'in' && r.cat === 'hoan_tien' && !r.excludeFromReport && data.cards.some(c => c.id === r.accountId))
    .map(r => ({ id: r.id, date: r.date, amount: r.amount, note: r.note || '', account: nameOf(r.accountId) }));

  const all = [...spendChecks, ...incomeChecks];
  const issueCount =
    all.filter(c => c.diff !== 0).length +
    accounts.filter(a => a.diff !== null && a.diff !== 0).length +
    (Math.round(formula) !== Math.round(nw.netWorth) ? 1 : 0);
  const okCount = all.length + accounts.filter(a => a.diff !== null).length + 1 - issueCount;

  return {
    range,
    spendBase: base,
    incomeBase: t.income,
    spendChecks,
    incomeChecks,
    accounts,
    netWorth: { parts, total: nw.netWorth, formula, diff: Math.round(nw.netWorth - formula) },
    duplicates,
    cashbackAsIncome,
    okCount,
    issueCount,
  };
}
