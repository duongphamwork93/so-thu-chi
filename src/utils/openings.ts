// Số dư đầu kỳ (Opening Balance) gắn với ngày chốt đầu kỳ cho từng tài khoản / ví / thẻ.
// Lưu trong Sổ Plus (plus.openings) vì Firestore chỉ cho phép một số trường cố định trên tài khoản/thẻ.
//
// Quy tắc: một giao dịch chỉ cộng/trừ vào số dư hiện tại khi
//   - ngày giao dịch > ngày chốt đầu kỳ, hoặc
//   - cùng ngày chốt nhưng được nhập SAU thời điểm chốt (setAt).
// Giao dịch cũ hơn vẫn nằm trong lịch sử & báo cáo, nhưng đã gói trong con số đầu kỳ.

import { StorageData } from '../types/finance';

export interface OpeningBalance {
  /** Số dư đầu kỳ (thẻ tín dụng: dư nợ đầu kỳ) */
  balance: number;
  /** Tính đến hết ngày (YYYY-MM-DD) */
  date: string;
  /** Thời điểm chốt (ms) — giao dịch cùng ngày nhập sau mốc này vẫn được tính */
  setAt: number;
}

export type OpeningMap = Record<string, OpeningBalance>;

let registry: OpeningMap = {};

/** PlusContext gọi mỗi khi plus.openings đổi, để FinanceContext biết giao dịch nào được tính vào số dư. */
export function setOpeningRegistry(map: OpeningMap | undefined) {
  registry = map || {};
}

export function getOpening(id?: string): OpeningBalance | undefined {
  return id ? registry[id] : undefined;
}

/** Giao dịch có được cộng/trừ vào số dư hiện tại hay không (theo mốc đầu kỳ). */
export function countsAfterOpening(op: OpeningBalance | undefined, date?: string, createdAt?: number): boolean {
  if (!op) return true;
  const d = date || '';
  if (d > op.date) return true;
  if (d < op.date) return false;
  return (createdAt || 0) > (op.setAt || 0);
}

export function countsForBalance(accountId: string | undefined, date?: string, createdAt?: number): boolean {
  return countsAfterOpening(getOpening(accountId), date, createdAt);
}

/** Thời điểm tạo của chuyển khoản (mã xfer_<base36 thời gian>…). */
export function xferCreatedAt(x: { id?: string; createdAt?: number }): number {
  if (x.createdAt) return x.createdAt;
  const m = /^xfer_([0-9a-z]{8})/.exec(x.id || '');
  return m ? parseInt(m[1], 36) : 0;
}

export function normalizeOpenings(raw: unknown): OpeningMap {
  const out: OpeningMap = {};
  if (!raw || typeof raw !== 'object') return out;
  Object.entries(raw as Record<string, any>).forEach(([id, v]) => {
    if (!v || typeof v !== 'object') return;
    const balance = Number(v.balance);
    const date = typeof v.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : '';
    if (!Number.isFinite(balance) || !date) return;
    out[id] = { balance, date, setAt: Number(v.setAt) || 0 };
  });
  return out;
}

interface Effect {
  date: string;
  createdAt: number;
  /** Ảnh hưởng lên số dư (TK/ví: + tiền vào; thẻ: + tăng dư nợ) */
  delta: number;
}

const squash = (s: string) =>
  (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

/**
 * Các phát sinh ảnh hưởng tới số dư/dư nợ của một tài khoản hoặc thẻ — đúng như app đang cộng/trừ
 * (giao dịch gắn ví + chuyển khoản nội bộ). Bỏ các giao dịch đã xoá.
 */
export function balanceEffects(data: StorageData, id: string, deleted?: Record<string, number>): Effect[] {
  const card = data.cards.find(c => c.id === id);
  const isCard = Boolean(card);
  const out: Effect[] = [];
  const del = deleted || {};
  data.records.forEach(r => {
    if (del[r.id] !== undefined && (r.createdAt || 0) <= del[r.id]) return;
    if (r.accountId !== id) {
      // Thanh toán thẻ từ ví khác (nút "Thanh toán thẻ") làm giảm dư nợ thẻ
      if (card && r.type === 'out' && r.id.startsWith('tx_pay_') && notesCardName(r.note, card.name)) {
        out.push({ date: r.date || '', createdAt: r.createdAt || 0, delta: -(Number(r.amount) || 0) });
      }
      return;
    }
    const amt = Number(r.amount) || 0;
    const delta = isCard ? (r.type === 'out' ? amt : -amt) : r.type !== 'out' ? amt : -amt;
    out.push({ date: r.date || '', createdAt: r.createdAt || 0, delta });
  });
  if (!isCard) {
    (data.xfers || []).forEach((x: any) => {
      const amt = Number(x?.amount) || 0;
      if (!amt) return;
      if (x.fromId === id) out.push({ date: x.date || '', createdAt: xferCreatedAt(x), delta: -amt });
      else if (x.toId === id) out.push({ date: x.date || '', createdAt: xferCreatedAt(x), delta: amt });
    });
  }
  return out;
}

/** Tổng phát sinh được tính sau mốc đầu kỳ. */
export function sumAfterOpening(effects: Effect[], op: OpeningBalance | undefined): number {
  return effects.reduce((s, e) => (countsAfterOpening(op, e.date, e.createdAt) ? s + e.delta : s), 0);
}

/** Số dư hiện tại theo công thức chuẩn: đầu kỳ + phát sinh sau mốc. */
export function derivedBalance(data: StorageData, id: string, op: OpeningBalance, deleted?: Record<string, number>): number {
  return op.balance + sumAfterOpening(balanceEffects(data, id, deleted), op);
}

/** Mốc mặc định cho tài khoản cũ: giữ nguyên số dư hiện tại, ngày chốt = trước giao dịch đầu tiên. */
export function migrateOpening(
  data: StorageData,
  id: string,
  current: number,
  today: string,
  deleted?: Record<string, number>
): OpeningBalance {
  const eff = balanceEffects(data, id, deleted);
  if (eff.length === 0) return { balance: current, date: today, setAt: Date.now() };
  const firstDate = eff.reduce((m, e) => (e.date && e.date < m ? e.date : m), today);
  const d = new Date(firstDate + 'T00:00:00');
  d.setDate(d.getDate() - 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  // Mọi giao dịch đều sau mốc → đầu kỳ = số dư hiện tại − tổng phát sinh (số dư không đổi)
  const sum = eff.reduce((s, e) => s + e.delta, 0);
  return { balance: current - sum, date, setAt: 0 };
}

/** Khoản trả nợ thẻ ghi ở ví nguồn có thuộc thẻ này không (theo tên thẻ trong ghi chú). */
export function notesCardName(note: string | undefined, cardName: string): boolean {
  const c = squash(cardName);
  return Boolean(c) && squash(note || '').includes(c);
}

/**
 * Số dư hiện tại khi đổi mốc đầu kỳ của tài khoản đã có.
 * Giữ lại phần "điều chỉnh khác" (gửi tiết kiệm, mua đầu tư… không có dòng giao dịch) = số dư đang lưu − công thức theo mốc cũ.
 */
export function currentFromOpening(
  data: StorageData,
  id: string,
  stored: number,
  oldOp: OpeningBalance | undefined,
  newOp: OpeningBalance,
  deleted?: Record<string, number>
): { current: number; other: number } {
  const eff = balanceEffects(data, id, deleted);
  const other = oldOp ? stored - (oldOp.balance + sumAfterOpening(eff, oldOp)) : 0;
  return { current: newOp.balance + sumAfterOpening(eff, newOp) + other, other };
}

/**
 * Ảnh chụp dữ liệu tại cuối ngày `refDate` (để xem lại tháng trước ở trang Tài sản):
 * số dư tài khoản & dư nợ thẻ = hiện tại − các phát sinh sau ngày đó; giao dịch/chuyển khoản/sổ tiết kiệm mở sau ngày đó bị ẩn.
 */
export function snapshotAt(data: StorageData, refDate: string, deleted?: Record<string, number>): StorageData {
  const after = (id: string) =>
    balanceEffects(data, id, deleted)
      .filter(e => e.date && e.date > refDate && countsAfterOpening(getOpening(id), e.date, e.createdAt))
      .reduce((s, e) => s + e.delta, 0);
  return {
    ...data,
    accts: data.accts.map(a => ({ ...a, balance: Math.round((a.balance || 0) - after(a.id)) })),
    cards: data.cards.map(c => ({ ...c, currentBalance: Math.max(0, Math.round((c.currentBalance || 0) - after(c.id))) })),
    records: data.records.filter(r => !r.date || r.date <= refDate),
    xfers: (data.xfers || []).filter((x: any) => !x?.date || x.date <= refDate),
    deps: (data.deps || []).filter(d => !d.startDate || d.startDate <= refDate),
  };
}
