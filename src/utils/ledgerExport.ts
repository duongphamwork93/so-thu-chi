import { CategoryInfo, removeVietnameseAccents } from '../constants/categories';
import { isDebtRepayment } from '../context/FinanceContext';
import { StorageData, Transaction } from '../types/finance';
import { buildXlsx, StyleKey, XCell } from './xlsx';
import { countsAfterOpening, OpeningBalance, xferCreatedAt } from './openings';
import { lineIncome, lineSpend } from './ledgerMath';

export interface LedgerFilter {
  /** 'all' hoặc id tài khoản / thẻ */
  accountId: string;
  /** YYYY-MM-DD; để trống = từ đầu lịch sử */
  from?: string;
  /** YYYY-MM-DD; để trống = đến hiện tại */
  to?: string;
  /** Giao dịch đã xoá (không xuất) */
  deletedTxIds?: Record<string, number>;
}

export interface LedgerRow {
  date: string;
  order: number;
  account: string;
  kind: 'Chi tiêu' | 'Thu nhập' | 'Hoàn tiền' | 'Thanh toán thẻ' | 'Chuyển khoản';
  category: string;
  note: string;
  minus: number; // chi / ghi nợ
  plus: number; // thu / hoàn / trả thẻ
  status: 'Tính vào ngân sách' | 'Loại trừ';
}

const squash = (s: string) => removeVietnameseAccents(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Khoản trả nợ thẻ (ghi ở ví nguồn) có thuộc thẻ này không — nhận theo tên thẻ trong ghi chú. */
function isPaymentForCard(tx: Transaction, cardName: string): boolean {
  if (!isDebtRepayment(tx) || tx.type !== 'out') return false;
  const n = squash(tx.note || '');
  const c = squash(cardName);
  return Boolean(c) && n.includes(c);
}

/** Gom dòng đối soát theo bộ lọc tài khoản/thẻ & khoảng ngày (cũ → mới). */
export function buildLedgerRows(data: StorageData, categoryMap: Record<string, CategoryInfo>, f: LedgerFilter): LedgerRow[] {
  const nameOf = (id?: string) =>
    (id && (data.accts.find(a => a.id === id)?.name || data.cards.find(c => c.id === id)?.name)) || 'Không gắn ví';
  const card = data.cards.find(c => c.id === f.accountId);
  const inRange = (d?: string) => Boolean(d) && (!f.from || d! >= f.from) && (!f.to || d! <= f.to);
  const deleted = f.deletedTxIds || {};
  const rows: LedgerRow[] = [];

  data.records.forEach(r => {
    if (!inRange(r.date)) return;
    if (deleted[r.id] !== undefined && (r.createdAt || 0) <= deleted[r.id]) return;
    const own = f.accountId === 'all' || r.accountId === f.accountId;
    const payToCard = !own && card ? isPaymentForCard(r, card.name) : false;
    if (!own && !payToCard) return;

    const cat = categoryMap[r.cat]?.name || r.cat;
    const status = r.excludeFromReport || isDebtRepayment(r) ? 'Loại trừ' : 'Tính vào ngân sách';
    if (payToCard) {
      // Từ góc nhìn thẻ: khoản trả nợ làm GIẢM dư nợ → cột (+)
      rows.push({
        date: r.date,
        order: r.createdAt || 0,
        account: card!.name,
        kind: 'Thanh toán thẻ',
        category: cat,
        note: `${r.note || ''} (từ ${nameOf(r.accountId)})`.trim(),
        minus: 0,
        plus: r.amount,
        status,
      });
      return;
    }
    const kind: LedgerRow['kind'] =
      r.type === 'refund' ? 'Hoàn tiền' : r.type === 'in' ? 'Thu nhập' : isDebtRepayment(r) ? 'Thanh toán thẻ' : 'Chi tiêu';
    rows.push({
      date: r.date,
      order: r.createdAt || 0,
      account: nameOf(r.accountId),
      kind,
      category: cat,
      note: r.note || '',
      minus: r.type === 'out' ? r.amount : 0,
      plus: r.type === 'out' ? 0 : r.amount,
      status,
    });
  });

  // Chuyển khoản nội bộ giữa ví/tài khoản
  (data.xfers || []).forEach((x: any) => {
    if (!inRange(x?.date) || !(Number(x?.amount) > 0)) return;
    const amt = Number(x.amount);
    const base = { date: x.date, order: xferCreatedAt(x), kind: 'Chuyển khoản' as const, category: 'Chuyển khoản nội bộ', status: 'Loại trừ' as const };
    if (f.accountId === 'all') {
      rows.push({ ...base, account: `${nameOf(x.fromId)} → ${nameOf(x.toId)}`, note: x.note || '', minus: amt, plus: amt });
    } else if (x.fromId === f.accountId) {
      rows.push({ ...base, account: nameOf(x.fromId), note: `${x.note || ''} (sang ${nameOf(x.toId)})`.trim(), minus: amt, plus: 0 });
    } else if (x.toId === f.accountId) {
      rows.push({ ...base, account: nameOf(x.toId), note: `${x.note || ''} (từ ${nameOf(x.fromId)})`.trim(), minus: 0, plus: amt });
    }
  });

  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
}

const slug = (s: string) =>
  (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'TaiKhoan';
const dmy = (iso: string) => iso.split('-').reverse().join('/');

export function ledgerFileName(accountLabel: string, from?: string, to?: string, todayIso?: string): string {
  const who = accountLabel === 'all' ? 'TatCa' : slug(accountLabel);
  const end = to || todayIso || new Date().toISOString().slice(0, 10);
  return from ? `SoThuChi_${who}_${from}_den_${end}.xlsx` : `SoThuChi_${who}_den_${end}.xlsx`;
}

/** Ảnh hưởng của 1 dòng lên số dư (TK/ví: có − nợ) hoặc dư nợ thẻ (nợ − có). */
const effectOf = (r: LedgerRow, isCard: boolean) => (isCard ? r.minus - r.plus : r.plus - r.minus);

/**
 * Số dư (hoặc dư nợ thẻ) ngay TRƯỚC ngày `from`: lấy số dư hiện tại trong app rồi trừ ngược mọi phát sinh
 * từ `from` đến nay (cùng cách tính số dư lũy kế trong màn chi tiết tài khoản). Trả về null khi xuất "Tất cả".
 */
export function ledgerOpeningBalance(
  data: StorageData,
  categoryMap: Record<string, CategoryInfo>,
  f: LedgerFilter,
  opening?: OpeningBalance
): number | null {
  if (f.accountId === 'all') return null;
  const card = data.cards.find(c => c.id === f.accountId);
  const acc = data.accts.find(a => a.id === f.accountId);
  if (!card && !acc) return null;
  if (opening) {
    // Chuẩn theo Số dư đầu kỳ: + phát sinh sau mốc nhưng trước "Từ ngày"; − phát sinh đã gói trong mốc nhưng từ "Từ ngày" trở đi
    const all = buildLedgerRows(data, categoryMap, { ...f, from: undefined, to: undefined });
    const from = f.from || '';
    return all.reduce((s, r) => {
      const counted = countsAfterOpening(opening, r.date, r.order);
      if (counted && r.date < from) return s + effectOf(r, Boolean(card));
      if (!counted && r.date >= from) return s - effectOf(r, Boolean(card));
      return s;
    }, opening.balance);
  }
  const current = card ? Number(card.currentBalance) || 0 : Number(acc!.balance) || 0;
  const after = buildLedgerRows(data, categoryMap, { ...f, to: undefined });
  return current - after.reduce((s, r) => s + effectOf(r, Boolean(card)), 0);
}

/** File Excel dạng sao kê ngân hàng: Phát sinh có – Phát sinh nợ – Số dư cuối lũy kế bằng công thức. */
export interface ReportSheetInput {
  /** Bản ghi báo cáo đã tách món (reportLines) trong kỳ & ví/thẻ đang xuất */
  lines: Transaction[];
  categoryMap: Record<string, CategoryInfo>;
  nameOf: (id?: string) => string;
  personOf: (key?: string) => string;
}

/**
 * Sheet "Thu chi theo món": cùng bộ hàm tính với app (utils/ledgerMath) — tổng thu / tổng chi trong file
 * Excel khớp đúng từng đồng với Tổng quan, Sổ thu chi, Báo cáo (mục C2).
 */
function buildReportSheet(input: ReportSheetInput, period: string) {
  const { lines, categoryMap, nameOf, personOf } = input;
  const rows = lines
    .map(l => ({ l, spend: lineSpend(l, categoryMap), income: lineIncome(l) }))
    .filter(x => x.spend !== 0 || x.income !== 0)
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || (a.l.createdAt || 0) - (b.l.createdAt || 0));
  const totalSpend = rows.reduce((s, x) => s + x.spend, 0);
  const totalIncome = rows.reduce((s, x) => s + x.income, 0);
  const byCat = new Map<string, number>();
  rows.forEach(x => x.spend && byCat.set(x.l.cat, (byCat.get(x.l.cat) || 0) + x.spend));

  const cols = [
    { title: 'Ngày', width: 12 },
    { title: 'Ví / Thẻ', width: 18 },
    { title: 'Danh mục', width: 24 },
    { title: 'Món / Ghi chú', width: 48 },
    { title: 'Cho ai', width: 14 },
    { title: 'Tính vào chi', width: 16 },
    { title: 'Tính vào thu', width: 16 },
  ];
  const head: XCell[][] = [
    [{ t: 'text', v: 'SỔ THU CHI — THU CHI THEO MÓN (khớp số trên app)', s: 'title' }],
    [{ t: 'text', v: `Kỳ: ${period} · Đơn nhiều món tách từng món; món mua hộ, chuyển tiền, gửi tiết kiệm, đầu tư, trả nợ gốc không tính.`, s: 'sub' }],
    [],
  ];
  const HEADER = head.length;
  const first = HEADER + 2;
  const last = first + rows.length - 1;
  const rng = (c: string) => (rows.length ? `${c}${first}:${c}${last}` : `${c}${first}:${c}${first}`);
  const dataRows: XCell[][] = rows.map(({ l, spend, income }) => [
    { t: 'date', v: l.date, s: 'date' },
    { t: 'text', v: nameOf(l.accountId), s: 'text' },
    { t: 'text', v: categoryMap[l.cat]?.name || l.cat, s: 'text' },
    { t: 'text', v: l.note || '', s: 'text' },
    { t: 'text', v: spend ? personOf(l.beneficiary) : '', s: 'text' },
    spend ? { t: 'num', v: spend, s: 'debit' } : { t: 'text', v: '', s: 'text' },
    income ? { t: 'num', v: income, s: 'credit' } : { t: 'text', v: '', s: 'text' },
  ]);
  const total: XCell[] = [null, null, null, { t: 'text', v: 'Tổng cộng', s: 'totalLabel' }, null,
    { t: 'formula', f: `SUM(${rng('F')})`, v: totalSpend, s: 'totalMoney' },
    { t: 'formula', f: `SUM(${rng('G')})`, v: totalIncome, s: 'totalMoney' }];
  const catRows: XCell[][] = [...byCat.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([cat, v]) => [null, null, { t: 'text', v: categoryMap[cat]?.name || cat, s: 'text' }, null, null, { t: 'num', v, s: 'debit' }, null]);
  const sheetRows: XCell[][] = [
    ...head,
    cols.map(c => ({ t: 'text', v: c.title, s: 'header' }) as XCell),
    ...dataRows,
    total,
    [],
    [{ t: 'text', v: 'Chi theo danh mục', s: 'sumLabel' }],
    ...catRows,
  ];
  return { name: 'Thu chi theo món', columns: cols.map(c => ({ width: c.width })), rows: sheetRows, headerRow: HEADER, dataRows: rows.length };
}

export function exportLedgerXLSX(
  rows: LedgerRow[],
  meta: { accountLabel: string; from?: string; to?: string; fileName: string; opening: number | null; isCard: boolean },
  report?: ReportSheetInput
) {
  const single = meta.accountLabel !== 'all' && meta.opening !== null;
  const opening = meta.opening ?? 0;
  const isCard = meta.isCard;
  const today = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayDmy = `${pad(today.getDate())}/${pad(today.getMonth() + 1)}/${today.getFullYear()}`;
  const period = `${meta.from ? dmy(meta.from) : 'Đầu lịch sử'} – ${meta.to ? dmy(meta.to) : todayDmy}`;
  const sumCredit = rows.reduce((s, r) => s + r.plus, 0);
  const sumDebit = rows.reduce((s, r) => s + r.minus, 0);
  const blank = (s: StyleKey = 'text'): XCell => ({ t: 'text', v: '', s });
  const money = (v: number, s: 'credit' | 'debit'): XCell => (v ? { t: 'num', v, s } : blank());

  const cols = single
    ? [
        { title: 'Ngày', width: 12 },
        { title: 'Loại giao dịch', width: 16 },
        { title: 'Danh mục', width: 22 },
        { title: 'Diễn giải / Ghi chú', width: 50 },
        { title: 'Phát sinh có', width: 17 },
        { title: 'Phát sinh nợ', width: 17 },
        { title: isCard ? 'Số dư cuối (Dư nợ thẻ)' : 'Số dư cuối', width: 20 },
        { title: 'Trạng thái báo cáo', width: 19 },
      ]
    : [
        { title: 'Ngày', width: 12 },
        { title: 'Tài khoản / Thẻ', width: 22 },
        { title: 'Loại giao dịch', width: 16 },
        { title: 'Danh mục', width: 22 },
        { title: 'Diễn giải / Ghi chú', width: 50 },
        { title: 'Phát sinh có', width: 17 },
        { title: 'Phát sinh nợ', width: 17 },
        { title: 'Trạng thái báo cáo', width: 19 },
      ];
  const C = single ? 'E' : 'F'; // cột Phát sinh có
  const D = single ? 'F' : 'G'; // cột Phát sinh nợ
  const emptyRow = (): XCell[] => cols.map(() => null);

  // ----- Phần đầu sheet -----
  const head: XCell[][] = [
    [
      {
        t: 'text',
        v: single ? `SỔ THU CHI — SAO KÊ ĐỐI SOÁT: ${meta.accountLabel}` : 'SỔ THU CHI — SAO KÊ ĐỐI SOÁT: Tất cả tài khoản / thẻ',
        s: 'title',
      },
    ],
    [{ t: 'text', v: `Kỳ sao kê: ${period} · ${rows.length} giao dịch · Xuất ngày ${todayDmy}`, s: 'sub' }],
    [
      {
        t: 'text',
        v: !single
          ? 'Gộp nhiều tài khoản / thẻ nên không tính cột Số dư cuối (tránh cộng dồn sai giữa các ví). Hãy xuất riêng từng tài khoản để đối soát số dư.'
          : isCard
          ? 'Thẻ tín dụng: cột Số dư cuối tính theo DƯ NỢ THẺ = Dư nợ dòng trên + Phát sinh nợ (quẹt thẻ) − Phát sinh có (hoàn tiền / thanh toán thẻ).'
          : 'Số dư cuối = Số dư dòng trên + Phát sinh có − Phát sinh nợ (tự tính lại bằng công thức khi sửa số).',
        s: 'sub',
      },
    ],
    [],
  ];
  // Block tóm tắt: hàng 5..8 (1-based)
  const SUM_START = head.length + 1;
  const summaryRows = single ? 4 : 3;
  const HEADER = head.length + summaryRows + 1; // 0-based index hàng tiêu đề bảng
  const openRowNo = HEADER + 2; // dòng "Số dư đầu kỳ" (1-based)
  const first = single ? openRowNo + 1 : HEADER + 2; // hàng Excel (1-based) của giao dịch đầu
  const last = first + rows.length - 1;
  const rng = (col: string) => (rows.length ? `${col}${first}:${col}${last}` : `${col}${openRowNo}:${col}${openRowNo}`);
  const sumRow = (label: string, cell: XCell): XCell[] => {
    const r = emptyRow();
    r[0] = { t: 'text', v: label, s: 'sumLabel' };
    r[single ? 4 : 5] = cell;
    return r;
  };
  const closing = isCard ? opening + sumDebit - sumCredit : opening + sumCredit - sumDebit;
  const summary: XCell[][] = single
    ? [
        sumRow(isCard ? 'Số dư đầu kỳ (Dư nợ thẻ):' : 'Số dư đầu kỳ:', { t: 'num', v: opening, s: 'sumMoney' }),
        sumRow('Tổng phát sinh có (+):', { t: 'formula', f: `SUM(${rng(C)})`, v: sumCredit, s: 'sumMoney' }),
        sumRow('Tổng phát sinh nợ (−):', { t: 'formula', f: `SUM(${rng(D)})`, v: sumDebit, s: 'sumMoney' }),
        sumRow(isCard ? 'Số dư cuối kỳ (Dư nợ thẻ):' : 'Số dư cuối kỳ:', {
          t: 'formula',
          f: isCard ? `E${SUM_START}+E${SUM_START + 2}-E${SUM_START + 1}` : `E${SUM_START}+E${SUM_START + 1}-E${SUM_START + 2}`,
          v: closing,
          s: 'sumMoney',
        }),
      ]
    : [
        sumRow('Tổng phát sinh có (+):', { t: 'formula', f: `SUM(${rng(C)})`, v: sumCredit, s: 'sumMoney' }),
        sumRow('Tổng phát sinh nợ (−):', { t: 'formula', f: `SUM(${rng(D)})`, v: sumDebit, s: 'sumMoney' }),
        sumRow('Chênh lệch (có − nợ):', { t: 'formula', f: `F${SUM_START}-F${SUM_START + 1}`, v: sumCredit - sumDebit, s: 'sumMoney' }),
      ];

  // ----- Bảng giao dịch -----
  const header: XCell[] = cols.map(c => ({ t: 'text', v: c.title, s: 'header' }) as XCell);
  const openRow: XCell[] | null = single
    ? [
        blank('openBlank'),
        blank('openBlank'),
        blank('openBlank'),
        { t: 'text', v: isCard ? 'Số dư đầu kỳ (Dư nợ thẻ)' : 'Số dư đầu kỳ', s: 'openLabel' },
        blank('openBlank'),
        blank('openBlank'),
        { t: 'num', v: opening, s: 'openMoney' },
        blank('openBlank'),
      ]
    : null;

  let run = opening;
  const dataRows: XCell[][] = rows.map((r, i) => {
    const rowNo = first + i;
    if (single) {
      run += effectOf(r, isCard);
      return [
        { t: 'date', v: r.date, s: 'date' },
        { t: 'text', v: r.kind, s: 'center' },
        { t: 'text', v: r.category, s: 'text' },
        { t: 'text', v: r.note, s: 'text' },
        money(r.plus, 'credit'),
        money(r.minus, 'debit'),
        {
          t: 'formula',
          f: isCard ? `G${rowNo - 1}+N(F${rowNo})-N(E${rowNo})` : `G${rowNo - 1}+N(E${rowNo})-N(F${rowNo})`,
          v: run,
          s: 'balance',
        },
        { t: 'text', v: r.status, s: 'center' },
      ];
    }
    return [
      { t: 'date', v: r.date, s: 'date' },
      { t: 'text', v: r.account, s: 'text' },
      { t: 'text', v: r.kind, s: 'center' },
      { t: 'text', v: r.category, s: 'text' },
      { t: 'text', v: r.note, s: 'text' },
      money(r.plus, 'credit'),
      money(r.minus, 'debit'),
      { t: 'text', v: r.status, s: 'center' },
    ];
  });

  const total = emptyRow();
  total[single ? 3 : 4] = { t: 'text', v: 'Tổng cộng', s: 'totalLabel' };
  total[single ? 4 : 5] = { t: 'formula', f: `SUM(${rng(C)})`, v: sumCredit, s: 'totalMoney' };
  total[single ? 5 : 6] = { t: 'formula', f: `SUM(${rng(D)})`, v: sumDebit, s: 'totalMoney' };
  if (single) total[6] = { t: 'formula', f: `G${rows.length ? last : openRowNo}`, v: run, s: 'totalMoney' };

  const sheetRows: XCell[][] = [...head, ...summary, [], header, ...(openRow ? [openRow] : []), ...dataRows, total];

  const bytes = buildXlsx([
    {
      name: 'Sao kê đối soát',
      columns: cols.map(c => ({ width: c.width })),
      rows: sheetRows,
      headerRow: HEADER,
      dataRows: rows.length + (openRow ? 1 : 0),
    },
    ...(report ? [buildReportSheet(report, period)] : []),
  ]);
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = meta.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
