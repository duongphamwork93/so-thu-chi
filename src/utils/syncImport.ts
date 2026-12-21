// File đồng bộ Sổ Thu Chi (VD "DongBo_VIBMax_….xlsx"): bảng hành động SỬA / XÓA / THÊM MỚI + cấu hình đầu kỳ.
// Hàm thuần (không phụ thuộc React) để dùng cho màn xem trước và kiểm tra thử (dry-run).

import type { CategoryInfo } from '../constants/categories';
import { StorageData, Transaction, TxType } from '../types/finance';
import { bankRefOf, norm, parseAmount, parseDate, sanitizeRef } from './bankStatement';
import { balanceEffects, countsAfterOpening, OpeningBalance } from './openings';

/** Chuẩn hoá chữ: NFC, bỏ xuống dòng, gộp khoảng trắng, cắt hai đầu. */
export const nfc = (s: unknown) =>
  String(s ?? '')
    .normalize('NFC')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const nameKey = (s: unknown) => nfc(s).toLowerCase();

export type SyncAction = 'edit' | 'delete' | 'add';

export interface SyncRow {
  idx: number;
  /** Số dòng trong Excel (1-based) */
  excelRow: number;
  action: SyncAction;
  code: string;
  /** Khoá chống trùng lưu vào bankRef (VD VIBMAX_T11D_01) */
  ref: string;
  date: string;
  type: TxType;
  typeLabel: string;
  catName: string;
  note: string;
  credit: number;
  debit: number;
  /** Số tiền giao dịch (dương) */
  amount: number;
  exclude: boolean;
  period: string;
  /** Nhóm chưa lên sao kê (VD "Chưa lên SK (sau 12/12)") */
  pending: boolean;
  old?: { date: string; credit: number; debit: number; note: string };
  notice: string;
}

export interface SyncOpening {
  oldBalance: number;
  newBalance: number;
  /** Ngày bắt đầu kỳ cũ / mới theo file (ngày đầu tiên của kỳ) */
  oldStart?: string;
  newStart?: string;
  /** Ngày chốt đầu kỳ mới (= ngày trước ngày bắt đầu kỳ, vì app tính giao dịch có ngày > ngày chốt) */
  newDate: string;
  notice: string;
  detailNotice?: string;
}

export interface SyncFile {
  sheetName: string;
  target: string;
  refPrefix: string;
  opening?: SyncOpening;
  rows: SyncRow[];
}

const REQUIRED = ['hanh dong', 'ma doi chieu', 'ngay gd', 'phat sinh co', 'phat sinh no', 'thong bao thay doi / ghi chu'];
const hnorm = (s: unknown) => norm(nfc(s)).replace(/:$/, '').trim();

function findHeader(rows: string[][], required: string[]): { row: number; col: Record<string, number> } | null {
  for (let r = 0; r < Math.min(rows.length, 60); r++) {
    const cells = (rows[r] || []).map(hnorm);
    if (required.every(k => cells.includes(k))) {
      const col: Record<string, number> = {};
      cells.forEach((c, i) => {
        if (c && col[c] === undefined) col[c] = i;
      });
      return { row: r, col };
    }
  }
  return null;
}

/** Workbook có phải file đồng bộ Sổ Thu Chi không. */
export function isSyncWorkbook(sheets: { name: string; rows: string[][] }[]): boolean {
  return sheets.some(s => hnorm(s.name).startsWith('dong bo') || findHeader(s.rows, REQUIRED) !== null);
}

const dayBefore = (iso: string) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

const actionOf = (s: string): SyncAction | null => {
  const n = hnorm(s);
  if (n === 'sua') return 'edit';
  if (n === 'xoa') return 'delete';
  if (n === 'them moi' || n === 'them') return 'add';
  return null;
};

const typeOf = (label: string, credit: number, debit: number): TxType => {
  const n = hnorm(label);
  if (n.startsWith('chi tieu')) return 'out';
  if (n.startsWith('hoan tien')) return 'refund';
  if (n.startsWith('thu nhap')) return 'in';
  return debit > 0 ? 'out' : 'in';
};

/** Đọc file đồng bộ. Ném lỗi tiếng Việt nếu thiếu bảng hành động. */
export function parseSyncWorkbook(sheets: { name: string; rows: string[][] }[]): SyncFile {
  const main =
    sheets.find(s => findHeader(s.rows, REQUIRED) !== null && hnorm(s.name).startsWith('dong bo')) ||
    sheets.find(s => findHeader(s.rows, REQUIRED) !== null);
  if (!main) throw new Error('Không tìm thấy bảng hành động (cần các cột Hành động, Mã đối chiếu, Ngày GD, Phát sinh có/nợ…)');
  const h = findHeader(main.rows, REQUIRED)!;
  const c = (row: string[], name: string) => (h.col[name] !== undefined ? nfc(row[h.col[name]]) : '');

  // Khối cấu hình (tìm theo nhãn, giá trị nằm ô kế bên phải)
  const valueRight = (label: string): string | undefined => {
    for (let r = 0; r < h.row; r++) {
      const row = main.rows[r] || [];
      for (let k = 0; k < row.length; k++) {
        if (hnorm(row[k]) === label) {
          for (let j = k + 1; j < row.length; j++) if (nfc(row[j])) return nfc(row[j]);
        }
      }
    }
    return undefined;
  };
  let notice = '';
  for (let r = 0; r < h.row && !notice; r++) {
    const cell = (main.rows[r] || []).find(v => hnorm(v).startsWith('thong bao dau ky'));
    if (cell) notice = nfc(cell);
  }
  const target = valueRight('tai khoan dich') || '';
  const oldOpen = valueRight('so du dau ky cu');
  const newOpen = valueRight('dau ky moi');
  const refPrefix = (target.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'SYNC').slice(0, 16);

  const rows: SyncRow[] = [];
  for (let r = h.row + 1; r < main.rows.length; r++) {
    const row = main.rows[r] || [];
    const first = nfc(row.find(v => nfc(v)) || '');
    if (hnorm(first).startsWith('tong cong')) break;
    const action = actionOf(c(row, 'hanh dong'));
    if (!action) continue;
    const code = c(row, 'ma doi chieu');
    const credit = Math.abs(parseAmount(c(row, 'phat sinh co')));
    const debit = Math.abs(parseAmount(c(row, 'phat sinh no')));
    const typeLabel = c(row, 'loai giao dich');
    const type = typeOf(typeLabel, credit, debit);
    const amount = type === 'out' ? debit || credit : credit || debit;
    const period = c(row, 'ky sao ke');
    const oldDate = parseDate(c(row, 'ngay cu'));
    rows.push({
      idx: rows.length,
      excelRow: r + 1,
      action,
      code,
      ref: sanitizeRef(`${refPrefix}:${code}`),
      date: parseDate(c(row, 'ngay gd')),
      type,
      typeLabel,
      catName: c(row, 'danh muc'),
      note: c(row, 'dien giai / ghi chu'),
      credit,
      debit,
      amount,
      exclude: hnorm(c(row, 'trang thai bao cao')).includes('loai tru'),
      period,
      pending: /chua len/.test(hnorm(period)),
      old:
        action !== 'add'
          ? {
              date: oldDate,
              credit: Math.abs(parseAmount(c(row, 'phat sinh co cu'))),
              debit: Math.abs(parseAmount(c(row, 'phat sinh no cu'))),
              note: c(row, 'dien giai cu'),
            }
          : undefined,
      notice: c(row, 'thong bao thay doi / ghi chu'),
    });
  }
  if (rows.length === 0) throw new Error('File đồng bộ không có dòng SỬA / XÓA / THÊM MỚI nào');

  // Trang chi tiết: dòng SỬA ĐẦU KỲ / OPEN#… (Ngày cũ → Ngày mới)
  let oldStart: string | undefined;
  let newStart: string | undefined;
  let detailNotice: string | undefined;
  for (const s of sheets) {
    if (s === main) continue;
    const dh = findHeader(s.rows, ['hanh dong', 'ma doi chieu', 'ngay cu', 'ngay moi']);
    if (!dh) continue;
    for (let r = dh.row + 1; r < s.rows.length; r++) {
      const row = s.rows[r] || [];
      const act = hnorm(row[dh.col['hanh dong']]);
      const code = nfc(row[dh.col['ma doi chieu']]);
      if (act === 'sua dau ky' || /^OPEN#/i.test(code)) {
        oldStart = parseDate(nfc(row[dh.col['ngay cu']])) || undefined;
        newStart = parseDate(nfc(row[dh.col['ngay moi']])) || undefined;
        const nk = Object.keys(dh.col).find(k => k.startsWith('thong bao'));
        detailNotice = nk ? nfc(row[dh.col[nk]]) || undefined : undefined;
        break;
      }
    }
    if (newStart) break;
  }
  const addDates = rows.filter(x => x.action === 'add' && x.date).map(x => x.date).sort();
  const start = newStart || addDates[0];
  const opening: SyncOpening | undefined =
    oldOpen !== undefined && newOpen !== undefined && start
      ? {
          oldBalance: parseAmount(oldOpen),
          newBalance: parseAmount(newOpen),
          oldStart,
          newStart: start,
          newDate: dayBefore(start),
          notice,
          detailNotice,
        }
      : undefined;

  return { sheetName: main.name, target, refPrefix, opening, rows };
}

// ---------------- Lập kế hoạch đồng bộ theo dữ liệu app ----------------

export type SyncStatus =
  | 'new' // THÊM MỚI chưa có
  | 'dupRef' // THÊM MỚI đã có đúng mã đối chiếu → bỏ qua
  | 'refresh' // THÊM MỚI đã có mã nhưng file mới đổi danh mục / trạng thái / số tiền → cập nhật dòng cũ
  | 'maybeDup' // THÊM MỚI trùng ngày + số tiền (vẫn tick)
  | 'match' // SỬA / XÓA tìm được đúng 1 giao dịch
  | 'synced' // SỬA đã đồng bộ (mã đã gắn & giá trị đã đúng)
  | 'noMatch' // SỬA / XÓA không tìm thấy
  | 'multiMatch'; // SỬA / XÓA khớp nhiều giao dịch

export interface PlanRow {
  row: SyncRow;
  status: SyncStatus;
  matchTx?: Transaction;
  /** Ứng viên để chọn tay khi 0 hoặc >1 khớp */
  candidates: Transaction[];
  maybeTx?: Transaction;
  catKey: string;
  catMissing: boolean;
  defaultSel: boolean;
  /** Có dòng THÊM MỚI khác cùng ngày + số tiền + chiều trong file (giao dịch thật lặp lại — vẫn giữ) */
  twin?: boolean;
}

export interface SyncPlan {
  rows: PlanRow[];
  /** Cặp ràng buộc: [chỉ số dòng SỬA/XÓA, chỉ số dòng THÊM MỚI] */
  pairs: [number, number][];
  /** Các dòng THÊM MỚI thuộc kỳ cũ (gắn với việc đổi Số dư đầu kỳ) */
  openingGroup: number[];
}

const aliveRecords = (data: StorageData, deleted?: Record<string, number>) => {
  const del = deleted || {};
  return data.records.filter(r => !(del[r.id] !== undefined && (r.createdAt || 0) <= del[r.id]));
};

export function buildCategoryLookup(cats: { expense: CategoryInfo[]; income: CategoryInfo[] }) {
  const exp = new Map<string, string>();
  const inc = new Map<string, string>();
  cats.expense.forEach(c => exp.has(nameKey(c.name)) || exp.set(nameKey(c.name), c.key));
  cats.income.forEach(c => inc.has(nameKey(c.name)) || inc.set(nameKey(c.name), c.key));
  return (name: string, type: TxType): string | undefined => {
    const k = nameKey(name);
    return type === 'in' ? inc.get(k) ?? exp.get(k) : exp.get(k) ?? inc.get(k);
  };
}

const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

export function planSync(
  file: SyncFile,
  data: StorageData,
  targetId: string,
  opts: { deleted?: Record<string, number>; lookupCat: (name: string, type: TxType) => string | undefined; opening?: OpeningBalance }
): SyncPlan {
  const alive = aliveRecords(data, opts.deleted).filter(r => r.accountId === targetId);
  const allAlive = aliveRecords(data, opts.deleted);
  const byRef = new Map<string, Transaction>();
  allAlive.forEach(r => {
    const k = bankRefOf(r);
    if (k && !byRef.has(k)) byRef.set(k, r);
  });
  const claimed = new Set<string>();
  const sameSide = (r: Transaction, credit: number, debit: number) =>
    debit > 0 ? r.type === 'out' && Math.round(r.amount) === debit : r.type !== 'out' && Math.round(r.amount) === credit;

  const rows: PlanRow[] = file.rows.map(row => {
    const found = opts.lookupCat(row.catName, row.type);
    const fallback = row.type === 'in' ? 'thu_khac' : 'khac';
    const base = { row, candidates: [] as Transaction[], catKey: found || fallback, catMissing: row.action !== 'delete' && !found };
    if (row.action === 'add') {
      const had = byRef.get(row.ref);
      if (had) {
        const differs =
          (found !== undefined && had.cat !== found) ||
          Boolean(had.excludeFromReport) !== row.exclude ||
          Math.round(had.amount) !== row.amount ||
          had.date !== row.date ||
          had.type !== row.type;
        return { ...base, status: differs ? ('refresh' as const) : ('dupRef' as const), matchTx: had, defaultSel: differs };
      }
      const maybe = alive.find(r => r.date === row.date && sameSide(r, row.type === 'out' ? 0 : row.amount, row.type === 'out' ? row.amount : 0));
      return { ...base, status: maybe ? ('maybeDup' as const) : ('new' as const), maybeTx: maybe, defaultSel: true };
    }
    // SỬA / XÓA
    const refHit = byRef.get(row.ref);
    if (refHit) {
      claimed.add(refHit.id);
      if (row.action === 'edit') {
        const same = refHit.date === row.date && refHit.type === row.type && Math.round(refHit.amount) === row.amount;
        return { ...base, status: same ? ('synced' as const) : ('match' as const), matchTx: refHit, defaultSel: !same };
      }
      return { ...base, status: 'match' as const, matchTx: refHit, defaultSel: true };
    }
    const o = row.old!;
    const hits = alive.filter(r => !claimed.has(r.id) && r.date === o.date && sameSide(r, o.credit, o.debit));
    if (hits.length === 1) {
      claimed.add(hits[0].id);
      return { ...base, status: 'match' as const, matchTx: hits[0], defaultSel: true };
    }
    const dir = o.debit > 0 ? 'out' : 'in';
    const candidates =
      hits.length > 1
        ? hits
        : alive
            .filter(r => (r.type === 'out' ? 'out' : 'in') === dir && o.date && dayDiff(r.date, o.date) <= 7)
            .sort((a, b) => dayDiff(a.date, o.date) - dayDiff(b.date, o.date))
            .slice(0, 12);
    return { ...base, status: hits.length > 1 ? ('multiMatch' as const) : ('noMatch' as const), candidates, defaultSel: false };
  });

  const twinKey = (r: SyncRow) => `${r.date}|${r.type === 'out' ? 'o' : 'i'}|${r.amount}`;
  const twinCount = new Map<string, number>();
  file.rows.forEach(r => r.action === 'add' && twinCount.set(twinKey(r), (twinCount.get(twinKey(r)) || 0) + 1));
  rows.forEach(p => {
    if (p.row.action === 'add' && (twinCount.get(twinKey(p.row)) || 0) > 1) p.twin = true;
  });

  // Cặp ràng buộc: dòng SỬA/XÓA nhắc tới mã của một dòng THÊM MỚI trong thông báo
  const addByCode = new Map<string, number>();
  file.rows.forEach(r => r.action === 'add' && r.code && addByCode.set(r.code.toUpperCase(), r.idx));
  const pairs: [number, number][] = [];
  file.rows.forEach(r => {
    if (r.action === 'add') return;
    const codes = new Set((r.notice.toUpperCase().match(/[A-Z0-9]+#[A-Z0-9]+/g) || []).filter(c => addByCode.has(c)));
    codes.forEach(c => pairs.push([r.idx, addByCode.get(c)!]));
  });

  // Nhóm kỳ cũ: THÊM MỚI có ngày trước ngày bắt đầu kỳ cũ (hoặc ≤ ngày chốt hiện tại của app).
  // Có cột "Kỳ sao kê" → lấy trọn các kỳ mà phần lớn (≥ 80%) số dòng nằm trước mốc.
  const op = file.opening;
  const adds = file.rows.filter(r => r.action === 'add');
  const before = (r: SyncRow) => (op?.oldStart ? r.date < op.oldStart : opts.opening ? r.date <= opts.opening.date : false);
  let openingGroup: number[] = [];
  if (op) {
    const periods = new Map<string, { n: number; b: number }>();
    adds.forEach(r => {
      const g = periods.get(r.period) || { n: 0, b: 0 };
      g.n++;
      if (before(r)) g.b++;
      periods.set(r.period, g);
    });
    const usePeriods = adds.every(r => r.period);
    openingGroup = adds
      .filter(r => (usePeriods ? (periods.get(r.period)!.b / periods.get(r.period)!.n >= 0.8) : before(r)))
      .map(r => r.idx);
  }

  return { rows, pairs, openingGroup };
}

// ---------------- Mô phỏng & tạo thay đổi ----------------

export interface SyncSelection {
  opening: boolean;
  rows: boolean[];
  /** Chọn tay giao dịch cho dòng SỬA/XÓA (idx → tx id) */
  manual: Record<number, string>;
  /** Danh mục chọn tay (idx → key) */
  cats: Record<number, string>;
  /** Gắn nhãn chờ sao kê cho nhóm chưa lên SK */
  pendingTag?: string;
}

export interface SyncChanges {
  removeIds: string[];
  txs: Transaction[];
  newOpening: OpeningBalance | undefined;
  /** Số dư / dư nợ cuối cùng của tài khoản đích */
  finalBalance: number;
  edited: string[];
  deleted: string[];
  added: number;
  /** Dòng đã có được cập nhật theo file mới (danh mục / trạng thái…) */
  updated: number;
  skippedDup: number;
  /** Dư nợ (số dư) tính đến hết một ngày + số dòng phát sinh */
  at: (date: string) => { balance: number; count: number };
}

const rand4 = () => Math.random().toString(36).slice(2, 6).padEnd(4, '0');

export function buildSyncChanges(
  file: SyncFile,
  plan: SyncPlan,
  sel: SyncSelection,
  data: StorageData,
  targetId: string,
  ctx: { stored: number; oldOpening: OpeningBalance; deleted?: Record<string, number>; now: number }
): SyncChanges {
  const removeIds: string[] = [];
  const txs: Transaction[] = [];
  const edited: string[] = [];
  const deletedCodes: string[] = [];
  let added = 0;
  let updated = 0;
  let skippedDup = 0;
  const newOpening: OpeningBalance | undefined =
    sel.opening && file.opening
      ? {
          balance: file.opening.newBalance,
          // Chỉ lùi ngày chốt (không đẩy mốc về sau)
          date: ctx.oldOpening.date && ctx.oldOpening.date < file.opening.newDate ? ctx.oldOpening.date : file.opening.newDate,
          setAt: ctx.now,
        }
      : undefined;
  const effOp = newOpening || ctx.oldOpening;
  const byId = new Map(data.records.map(r => [r.id, r]));
  let k = 0;
  const mkId = (type: TxType, ref: string) => (type === 'refund' ? 'tx_rf_' : 'tx_') + `bk_${ref}__${rand4()}`;

  plan.rows.forEach((p, i) => {
    const r = p.row;
    if (r.action === 'add' && p.status === 'dupRef') skippedDup++;
    if (!sel.rows[i]) return;
    const cat = sel.cats[i] || p.catKey;
    if (r.action === 'add') {
      if (p.status === 'dupRef') return;
      if (p.status === 'refresh' && p.matchTx) {
        // Giữ ghi chú hiện có (có thể bạn đã sửa), cập nhật phần còn lại theo file
        const { id: _oid, createdAt: oc, ...keep } = p.matchTx;
        removeIds.push(p.matchTx.id);
        txs.push({
          ...keep,
          id: mkId(r.type, r.ref),
          type: r.type,
          cat,
          amount: r.amount,
          date: r.date,
          accountId: targetId,
          excludeFromReport: r.exclude,
          bankRef: r.ref,
          createdAt: oc ?? ctx.now + k++,
        });
        updated++;
        return;
      }
      const note = sel.pendingTag && r.pending && !r.note.includes(sel.pendingTag) ? `${r.note} ${sel.pendingTag}` : r.note;
      // Dòng đúng ngày chốt: ghi thời điểm trước mốc để luôn "đã gói trong số đầu kỳ"
      const createdAt = effOp.setAt && r.date === effOp.date ? effOp.setAt - 1000 + k : ctx.now + k;
      k++;
      txs.push({
        id: mkId(r.type, r.ref),
        type: r.type,
        cat,
        amount: r.amount,
        date: r.date,
        note: note.slice(0, 500),
        accountId: targetId,
        excludeFromReport: r.exclude,
        bankRef: r.ref,
        createdAt,
      });
      added++;
      return;
    }
    const tx = sel.manual[i] ? byId.get(sel.manual[i]) : p.matchTx;
    if (!tx || (r.action === 'edit' && p.status === 'synced' && !sel.manual[i])) return;
    removeIds.push(tx.id);
    if (r.action === 'delete') {
      deletedCodes.push(r.code);
      return;
    }
    const { id: _id, createdAt: oldCreated, ...rest } = tx;
    txs.push({
      ...rest,
      id: mkId(r.type, r.ref),
      type: r.type,
      cat,
      amount: r.amount,
      date: r.date,
      note: r.note.slice(0, 500) || tx.note,
      accountId: targetId,
      excludeFromReport: r.exclude,
      bankRef: r.ref,
      createdAt: oldCreated ?? ctx.now + k++,
    });
    edited.push(r.code);
  });

  const drop = new Set(removeIds);
  const nextData: StorageData = { ...data, records: [...txs, ...data.records.filter(r => !drop.has(r.id))] };
  const before = balanceEffects(data, targetId, ctx.deleted);
  const sumOf = (eff: ReturnType<typeof balanceEffects>, op: OpeningBalance) =>
    eff.reduce((s, e) => (countsAfterOpening(op, e.date, e.createdAt) ? s + e.delta : s), 0);
  // Phần điều chỉnh khác (không có dòng giao dịch) được giữ nguyên
  const other = ctx.stored - (ctx.oldOpening.balance + sumOf(before, ctx.oldOpening));
  const after = balanceEffects(nextData, targetId, ctx.deleted);
  const finalBalance = effOp.balance + sumOf(after, effOp) + other;
  const at = (date: string) => {
    let balance = effOp.balance + other;
    let count = 0;
    after.forEach(e => {
      if (e.date <= date && countsAfterOpening(effOp, e.date, e.createdAt)) {
        balance += e.delta;
        count++;
      }
    });
    return { balance, count };
  };
  return { removeIds, txs, newOpening, finalBalance, edited, deleted: deletedCodes, added, updated, skippedDup, at };
}
