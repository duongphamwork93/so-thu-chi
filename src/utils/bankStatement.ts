// Đọc & phân tích sao kê ngân hàng (ưu tiên Techcombank), gợi ý loại/danh mục, phát hiện trùng.

import { StorageData, Transaction } from '../types/finance';
import { countsAfterOpening, notesCardName, OpeningBalance } from './openings';

export const norm = (s: string) =>
  (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Mã tham chiếu ngân hàng → dạng an toàn để ghép vào mã giao dịch (A-Z 0-9 _ -). */
export const sanitizeRef = (ref: string) => (ref || '').trim().replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);

/** Mã tham chiếu đã lưu trên giao dịch / chuyển khoản (trường bankRef hoặc mã …bk_<ref>__xxxx). */
export function bankRefOf(x: { id?: string; bankRef?: string }): string | undefined {
  if (x.bankRef) return sanitizeRef(x.bankRef);
  const m = /_bk_(.+)__[a-z0-9]+$/.exec(x.id || '');
  return m ? m[1] : undefined;
}

export interface StatementLine {
  idx: number;
  date: string; // YYYY-MM-DD
  desc: string;
  ref: string;
  debit: number; // Nợ (tiền ra)
  credit: number; // Có (tiền vào)
  balance?: number;
}

export interface StatementInfo {
  from?: string;
  to?: string;
  accountNo?: string;
  accountName?: string;
  openingBalance?: number;
  closingBalance?: number;
  lines: StatementLine[];
}

export function parseAmount(s: string): number {
  const t = String(s || '').replace(/\s|VND|đ/gi, '');
  if (!t || t === '-') return 0;
  let v: number;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) v = parseFloat(t.replace(/\./g, '').replace(',', '.'));
  else v = parseFloat(t.replace(/,/g, ''));
  return Number.isFinite(v) ? Math.round(v) : 0;
}

export function parseDate(s: string): string {
  const t = String(s || '').trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(t);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  if (/^\d{5}(\.\d+)?$/.test(t)) {
    // Số ngày kiểu Excel
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  return '';
}

const HEADER_KEYS: Record<string, string[]> = {
  date: ['ngay', 'ngay giao dich', 'ngay gd', 'transaction date', 'date'],
  desc: ['dien giai', 'noi dung', 'mo ta', 'description'],
  ref: ['chi tiet', 'so tham chieu', 'ma giao dich', 'so but toan', 'reference'],
  debit: ['no', 'ghi no', 'phat sinh no', 'so tien ghi no', 'debit'],
  credit: ['co', 'ghi co', 'phat sinh co', 'so tien ghi co', 'credit'],
  balance: ['so du', 'balance'],
};

/** Phân tích bảng sao kê: phần thông tin đầu file + bảng giao dịch (tìm theo nhãn, không cố định số dòng). */
export function parseStatement(rows: string[][]): StatementInfo {
  const info: StatementInfo = { lines: [] };
  // Tìm dòng tiêu đề bảng giao dịch
  let headerRow = -1;
  const col: Record<string, number> = {};
  for (let r = 0; r < rows.length && headerRow < 0; r++) {
    const cells = (rows[r] || []).map(norm);
    const found: Record<string, number> = {};
    Object.entries(HEADER_KEYS).forEach(([k, keys]) => {
      const i = cells.findIndex(c => keys.includes(c));
      if (i >= 0) found[k] = i;
    });
    if (found.date !== undefined && found.desc !== undefined && (found.debit !== undefined || found.credit !== undefined)) {
      headerRow = r;
      Object.assign(col, found);
    }
  }
  if (headerRow < 0) throw new Error('Không tìm thấy bảng giao dịch (cần các cột NGAY, DIEN GIAI, NO, CO…)');

  // Thông tin đầu file: nhãn → ô có giá trị kế bên phải
  const valueRight = (label: (s: string) => boolean) => {
    for (let r = 0; r < headerRow; r++) {
      const row = rows[r] || [];
      for (let c = 0; c < row.length; c++) {
        if (row[c] && label(norm(row[c]).replace(/:$/, ''))) {
          for (let k = c + 1; k < row.length; k++) if (row[k]) return row[k];
        }
      }
    }
    return undefined;
  };
  const from = valueRight(s => s === 'tu ngay');
  const to = valueRight(s => s === 'toi ngay' || s === 'den ngay');
  info.from = from ? parseDate(from) || undefined : undefined;
  info.to = to ? parseDate(to) || undefined : undefined;
  info.accountNo = valueRight(s => s === 'so tai khoan' || s === 'tai khoan')?.replace(/\s/g, '');
  info.accountName = valueRight(s => s === 'ten tai khoan' || s === 'chu tai khoan');
  const ob = valueRight(s => s === 'so du dau ky' || s === 'du no dau ky');
  const cb = valueRight(s => s === 'so du cuoi ky' || s === 'du no cuoi ky');
  info.openingBalance = ob !== undefined ? parseAmount(ob) : undefined;
  info.closingBalance = cb !== undefined ? parseAmount(cb) : undefined;

  let ended = false;
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    // Sao kê thẻ (VIB Max Card…): dừng nhận giao dịch ở khối tổng kết cuối kỳ (vẫn đọc "Dư nợ cuối kỳ")
    const label = row.map(norm).find(c => /^(phat sinh (no|co) trong ky|du no cuoi ky|tong du no|tong phat sinh)/.test(c));
    if (label && !parseDate(row[col.date] || '')) {
      if (label.startsWith('du no cuoi ky')) {
        const v = row.slice(row.findIndex(c => norm(c) === label) + 1).find(c => parseAmount(c) !== 0);
        if (v) info.closingBalance = Math.abs(parseAmount(v));
      }
      if (info.lines.length > 0) ended = true;
      continue;
    }
    if (ended) continue;
    const date = parseDate(row[col.date] || '');
    const debit = col.debit !== undefined ? Math.abs(parseAmount(row[col.debit] || '')) : 0;
    const credit = col.credit !== undefined ? Math.abs(parseAmount(row[col.credit] || '')) : 0;
    if (!date || (!debit && !credit)) continue;
    info.lines.push({
      idx: info.lines.length,
      date,
      desc: (row[col.desc] || '').trim(),
      ref: col.ref !== undefined ? (row[col.ref] || '').trim() : '',
      debit,
      credit,
      balance: col.balance !== undefined && row[col.balance] ? parseAmount(row[col.balance]) : undefined,
    });
  }
  return info;
}

// ---------- Gợi ý loại giao dịch & danh mục ----------
export type ImportKind = 'out' | 'in' | 'refund' | 'xfer';

export interface Suggestion {
  kind: ImportKind;
  cat: string;
  /** Tài khoản đích (khi Chuyển khoản) */
  targetId?: string;
  /** Dòng CCTG Bảo Lộc (Sinh lời tự động) — tự bỏ qua */
  autoSkip?: boolean;
}

const CAT_RULES: { re: RegExp; cat: string }[] = [
  { re: /an trua|an hang ngay|an sang|an toi|com trua/, cat: 'an_uong' },
  { re: /an tiem|nha hang|quan an/, cat: 'an_tiem' },
  { re: /xang/, cat: 'di_lai' },
  { re: /quan ao.*be|do (cho )?be|cho 2 be|cho be/, cat: 'con_quan_ao' },
  { re: /giay|quan ao/, cat: 'quan_ao' },
  { re: /youtube|netflix|spotify|icloud|google one|chatgpt|claude/, cat: 'thue_bao' },
  { re: /kham|benh vien|nha khoa|phong kham/, cat: 'kham_chua_benh' },
  { re: /thuoc/, cat: 'thuoc_men' },
  { re: /sieu thi|di cho|winmart|bach hoa/, cat: 'cho_sieu_thi' },
  { re: /cafe|ca phe|tra sua/, cat: 'cafe' },
  { re: /grab|taxi|be car|xanh sm/, cat: 'di_lai' },
  { re: /dien\b|evn/, cat: 'dien' },
  { re: /internet|fpt|viettel/, cat: 'internet' },
  { re: /luong|salary/, cat: 'luong' },
];

export function isCctg(desc: string): boolean {
  const n = norm(desc);
  if (n.includes('thanh toan loi nhuan')) return false;
  return n.includes('cctg bao loc') || n.includes('phat loc co ltd');
}

export function suggest(
  line: StatementLine,
  ctx: { accts: { id: string; name: string }[]; accountId: string; guess?: (t: string) => string }
): Suggestion {
  const n = norm(line.desc);
  const isIn = line.credit > 0;
  if (isCctg(line.desc)) return { kind: isIn ? 'in' : 'out', cat: isIn ? 'thu_khac' : 'tiet_kiem', autoSkip: true };
  if (n.includes('thanh toan loi nhuan')) return { kind: 'in', cat: 'loi_dau_tu' };
  if (!isIn && (n.includes('mo moi tien gui') || n.includes('tien gui'))) return { kind: 'out', cat: 'tiet_kiem' };
  if (n.includes('nap vi momo') || n.includes('nap tien momo')) {
    const momo = ctx.accts.find(a => a.id !== ctx.accountId && norm(a.name).includes('momo'));
    return momo ? { kind: 'xfer', cat: 'khac', targetId: momo.id } : { kind: 'out', cat: 'khac' };
  }
  if (isIn) {
    if (/hoan tien|refund|cashback/.test(n)) return { kind: 'refund', cat: 'hoan_tien' };
    if (/luong|salary/.test(n)) return { kind: 'in', cat: 'luong' };
    if (/lai tien gui|tra lai/.test(n)) return { kind: 'in', cat: 'lai_tiet_kiem' };
    if (/chuyen tang|tang qua|mung|li xi|lixi/.test(n)) return { kind: 'in', cat: 'duoc_tang' };
    return { kind: 'in', cat: 'thu_khac' };
  }
  const rule = CAT_RULES.find(r => r.re.test(n));
  if (rule) return { kind: 'out', cat: rule.cat };
  const g = ctx.guess?.(line.desc);
  return { kind: 'out', cat: g && g !== 'khac' ? g : 'khac' };
}

/** Gợi ý cho sao kê thẻ tín dụng (VIB Max Card…): Ghi nợ → Chi tiêu; Ghi có → thanh toán thẻ / cashback / hoàn trả. */
export function suggestCard(line: StatementLine, guess?: (t: string) => string): Suggestion & { payment?: boolean } {
  const n = norm(line.desc);
  if (line.credit > 0) {
    if (/tt du no|thanh toan (du no|the|sao ke|no the)|thanh toan$|^thanh toan/.test(n)) return { kind: 'in', cat: 'tra_no', payment: true };
    if (/cashback|hoan tien tich luy|tich luy hoan tien/.test(n)) return { kind: 'in', cat: 'hoan_tien' };
    const g = guess?.(line.desc.replace(/hoan tra( mua hang)?|hoan phi/gi, ''));
    return { kind: 'refund', cat: /hoan phi|phi/.test(n) ? 'phi_chuyen_khoan' : g && g !== 'khac' ? g : 'khac' };
  }
  const rule = CAT_RULES.find(r => r.re.test(n));
  if (rule) return { kind: 'out', cat: rule.cat };
  const g = guess?.(line.desc);
  return { kind: 'out', cat: g && g !== 'khac' ? g : /phi/.test(n) ? 'phi_chuyen_khoan' : 'khac' };
}

/** File sao kê thẻ (bảng có cột Ghi nợ / Ghi có, hoặc nhắc tới VIB / thẻ tín dụng ở phần đầu). */
export function looksLikeCardStatement(rows: string[][]): boolean {
  const top = rows.slice(0, 40).map(r => (r || []).map(norm));
  const hasCols = top.some(r => r.includes('ghi no') && r.includes('ghi co'));
  const text = top.map(r => r.join(' ')).join(' ');
  return hasCols || /\bvib\b|max card|the tin dung|so the/.test(text);
}

/** Ngày giao dịch trước / bằng ngày chốt đầu kỳ (đã gói trong Số dư đầu kỳ). */
export const isInsideOpening = (op: OpeningBalance, date: string) =>
  !countsAfterOpening(op, date, op.setAt ? op.setAt - 1 : 1);

// ---------- Phát hiện trùng ----------
export type DupStatus =
  | { level: 'ref'; match: string }
  | { level: 'maybe'; tx: Transaction | null; note: string; cat?: string }
  | { level: 'opening' }
  | null;

/**
 * Mức 1: trùng mã tham chiếu (bankRef) với giao dịch / chuyển khoản đã có.
 * Mức 2: cùng tài khoản, cùng ngày (±tolerance), cùng chiều, đúng số tiền, chưa có mã — mỗi giao dịch cũ chỉ khớp 1 dòng,
 *        nên 2 dòng thật giống nhau trong cùng file (khác mã CHI TIẾT) không bị gạch cả hai.
 */
export function detectDuplicates(
  lines: StatementLine[],
  data: StorageData,
  accountId: string,
  opts: { toleranceDays: number; deleted?: Record<string, number>; opening?: OpeningBalance }
): DupStatus[] {
  const del = opts.deleted || {};
  const alive = data.records.filter(r => !(del[r.id] !== undefined && (r.createdAt || 0) <= del[r.id]));
  const refSet = new Set<string>();
  alive.forEach(r => {
    const k = bankRefOf(r);
    if (k) refSet.add(k);
  });
  (data.xfers || []).forEach((x: any) => {
    const k = bankRefOf(x);
    if (k) refSet.add(k);
  });

  type Cand = { tx: Transaction | null; date: string; amount: number; dir: 'in' | 'out'; note: string; cat?: string; used: boolean };
  const cands: Cand[] = [];
  alive.forEach(r => {
    if (r.accountId !== accountId || bankRefOf(r)) return;
    cands.push({ tx: r, date: r.date, amount: r.amount, dir: r.type === 'out' ? 'out' : 'in', note: r.note || '', cat: r.cat, used: false });
  });
  // Thẻ tín dụng: khoản "Thanh toán thẻ" ghi từ ví nguồn cũng là tiền vào thẻ
  const card = data.cards.find(c => c.id === accountId);
  if (card) {
    alive.forEach(r => {
      if (r.accountId !== accountId && r.type === 'out' && r.id.startsWith('tx_pay_') && notesCardName(r.note, card.name))
        cands.push({ tx: r, date: r.date, amount: r.amount, dir: 'in', note: r.note || 'Thanh toán thẻ', cat: r.cat, used: false });
    });
  }
  (data.xfers || []).forEach((x: any) => {
    if (bankRefOf(x)) return;
    if (x.fromId === accountId) cands.push({ tx: null, date: x.date, amount: Number(x.amount), dir: 'out', note: x.note || 'Chuyển khoản', used: false });
    else if (x.toId === accountId) cands.push({ tx: null, date: x.date, amount: Number(x.amount), dir: 'in', note: x.note || 'Chuyển khoản', used: false });
  });
  const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

  return lines.map(l => {
    const ref = sanitizeRef(l.ref);
    if (ref && refSet.has(ref)) return { level: 'ref', match: l.ref };
    const dir = l.credit > 0 ? 'in' : 'out';
    const amount = l.credit || l.debit;
    const hit = cands
      .filter(c => !c.used && c.dir === dir && Math.round(c.amount) === amount && dayDiff(c.date, l.date) <= opts.toleranceDays)
      .sort((a, b) => dayDiff(a.date, l.date) - dayDiff(b.date, l.date))[0];
    if (hit) {
      hit.used = true;
      return { level: 'maybe', tx: hit.tx, note: hit.note, cat: hit.cat };
    }
    if (opts.opening && isInsideOpening(opts.opening, l.date)) return { level: 'opening' };
    return null;
  });
}
