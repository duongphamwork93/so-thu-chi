import { CategoryInfo, removeVietnameseAccents } from '../constants/categories';
import { isDebtRepayment } from '../context/FinanceContext';
import { StorageData, Transaction } from '../types/finance';
import { buildXlsx, XCell } from './xlsx';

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
    const base = { date: x.date, order: 0, kind: 'Chuyển khoản' as const, category: 'Chuyển khoản nội bộ', status: 'Loại trừ' as const };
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

/** File Excel đối soát: cột Chi(−)/Thu(+)/Ròng, dòng tổng bằng công thức SUM. */
export function exportLedgerXLSX(rows: LedgerRow[], meta: { accountLabel: string; from?: string; to?: string; fileName: string }) {
  const HEADER = 3; // hàng tiêu đề bảng (0-based)
  const first = HEADER + 2; // hàng Excel (1-based) của dòng dữ liệu đầu
  const last = first + rows.length - 1;
  const cols = [
    { title: 'Ngày', width: 12 },
    { title: 'Tài khoản / Thẻ', width: 20 },
    { title: 'Loại giao dịch', width: 15 },
    { title: 'Danh mục', width: 22 },
    { title: 'Ghi chú', width: 50 },
    { title: 'Số tiền chi / Ghi nợ (-)', width: 18 },
    { title: 'Số tiền thu / Hoàn / Trả thẻ (+)', width: 20 },
    { title: 'Số tiền ròng (+/-)', width: 17 },
    { title: 'Trạng thái báo cáo', width: 19 },
  ];
  const sumMinus = rows.reduce((s, r) => s + r.minus, 0);
  const sumPlus = rows.reduce((s, r) => s + r.plus, 0);
  const period = `${meta.from ? dmy(meta.from) : 'Đầu lịch sử'} – ${meta.to ? dmy(meta.to) : 'nay'}`;
  const today = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');

  const dataRows: XCell[][] = rows.map((r, i) => {
    const rowNo = first + i;
    return [
      { t: 'date', v: r.date, s: 'date' },
      { t: 'text', v: r.account, s: 'text' },
      { t: 'text', v: r.kind, s: 'center' },
      { t: 'text', v: r.category, s: 'text' },
      { t: 'text', v: r.note, s: 'text' },
      r.minus ? { t: 'num', v: r.minus, s: 'money' } : { t: 'text', v: '', s: 'text' },
      r.plus ? { t: 'num', v: r.plus, s: 'money' } : { t: 'text', v: '', s: 'text' },
      { t: 'formula', f: `N(G${rowNo})-N(F${rowNo})`, v: r.plus - r.minus, s: 'money' },
      { t: 'text', v: r.status, s: 'center' },
    ];
  });
  const range = (col: string) => (rows.length ? `${col}${first}:${col}${last}` : `${col}${first}:${col}${first}`);
  const total = (label: string, col: number, f: string, v: number): XCell[] => {
    const row: XCell[] = cols.map(() => null);
    row[3] = { t: 'text', v: label, s: 'totalLabel' };
    row[4] = { t: 'text', v: '', s: 'totalLabel' };
    row[col] = { t: 'formula', f, v, s: 'totalMoney' };
    return row;
  };

  const sheetRows: XCell[][] = [
    [{ t: 'text', v: `SỔ THU CHI — Đối soát ${meta.accountLabel === 'all' ? 'tất cả tài khoản / thẻ' : meta.accountLabel}`, s: 'title' }],
    [{ t: 'text', v: `Kỳ: ${period} · ${rows.length} giao dịch · Xuất ngày ${pad(today.getDate())}/${pad(today.getMonth() + 1)}/${today.getFullYear()}`, s: 'sub' }],
    [],
    cols.map(c => ({ t: 'text', v: c.title, s: 'header' }) as XCell),
    ...dataRows,
    [],
    total('Tổng chi / ghi nợ (-)', 5, `SUM(${range('F')})`, sumMinus),
    total('Tổng thu / hoàn / trả thẻ (+)', 6, `SUM(${range('G')})`, sumPlus),
    total('Tổng phát sinh ròng trong kỳ', 7, `SUM(${range('H')})`, sumPlus - sumMinus),
  ];

  const bytes = buildXlsx([
    { name: 'Đối soát', columns: cols.map(c => ({ width: c.width })), rows: sheetRows, headerRow: HEADER, dataRows: rows.length },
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
