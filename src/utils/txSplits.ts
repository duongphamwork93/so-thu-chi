// Đơn nhiều món & hoàn tiền theo món.
// - Một lần thanh toán (VD "Mua Hàng / Shopee 1.109.400đ") có thể gồm nhiều món, mỗi món một danh mục / người dùng.
// - Mỗi khoản hoàn tiền nối với đúng khoản chi (hoặc đúng món) được hoàn → báo cáo trừ đúng chỗ, hiển thị "Hoàn cho …".
// Số dư ví / thẻ KHÔNG đổi: vẫn dựa trên dòng thanh toán gốc như sao kê ngân hàng.
import { Transaction } from '../types/finance';
import { PlusData, RefundLink, TxSplitItem } from '../types/plus';

export const SPLIT_SEP = '#';
export const baseTxId = (id: string) => id.split(SPLIT_SEP)[0];

const dayNum = (d: string) => Math.floor(Date.parse(d + 'T00:00:00Z') / 86_400_000);

export interface RefundTarget extends RefundLink {
  auto: boolean;
}

type SplitPlus = Pick<PlusData, 'txSplits' | 'refundLinks'>;

/**
 * Khoản hoàn → khoản chi / món được hoàn. Ưu tiên nối tay; còn lại tự khớp:
 * cùng ví/thẻ, cùng số tiền, hoàn trong vòng 60 ngày sau khi mua (chọn khoản gần ngày nhất).
 */
export function resolveRefundTargets(records: Transaction[], plus: SplitPlus): Map<string, RefundTarget> {
  const out = new Map<string, RefundTarget>();
  const byId = new Map(records.map(r => [r.id, r]));
  const taken = new Set<string>(); // "txId" hoặc "txId#itemId"
  const splits = plus.txSplits || {};
  const links = plus.refundLinks || {};

  Object.entries(links).forEach(([rid, l]) => {
    const rf = byId.get(rid);
    const tx = byId.get(l.txId);
    if (!rf || rf.type !== 'refund' || !tx) return;
    if (l.itemId && !(splits[l.txId] || []).some(i => i.id === l.itemId)) return;
    out.set(rid, { ...l, auto: false });
    taken.add(l.itemId ? l.txId + SPLIT_SEP + l.itemId : l.txId);
  });

  // Chỉ khớp khoản cùng trạng thái "Không tính báo cáo" (mua & hoàn đều tính, hoặc đều không tính)
  const sameScope = (a: Transaction, b: Transaction) => Boolean(a.excludeFromReport) === Boolean(b.excludeFromReport);
  const outs = records.filter(r => r.type === 'out' && r.amount > 0 && r.date);
  const refunds = records
    .filter(r => r.type === 'refund' && r.amount > 0 && r.date && !out.has(r.id))
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const rf of refunds) {
    const rd = dayNum(rf.date);
    let best: { key: string; txId: string; itemId?: string; gap: number } | null = null;
    for (const o of outs) {
      if (o.accountId !== rf.accountId || !sameScope(o, rf)) continue;
      const gap = rd - dayNum(o.date);
      if (gap < -3 || gap > 60) continue;
      const items = splits[o.id];
      const units: { key: string; itemId?: string; amount: number; loan?: boolean }[] = items?.length
        ? items.map(i => ({ key: o.id + SPLIT_SEP + i.id, itemId: i.id, amount: i.amount, loan: i.cat === 'cho_vay' }))
        : [{ key: o.id, amount: o.amount, loan: o.cat === 'cho_vay' }];
      // Khoản hoàn ghi TRƯỚC ngày mua (tối đa 3 ngày, do ngân hàng ghi sổ lệch ngày) chỉ được tự nối
      // vào món của mình — KHÔNG tự nối vào món mua hộ chỉ vì trùng số tiền (dễ nối nhầm).
      // Ưu tiên khoản mua trước / cùng ngày hoàn; trong đó gần ngày nhất.
      const score = gap < 0 ? 1000 - gap : gap;
      for (const u of units) {
        if (taken.has(u.key) || u.amount !== rf.amount) continue;
        if (gap < 0 && u.loan) continue;
        if (!best || score < best.gap) best = { key: u.key, txId: o.id, itemId: u.itemId, gap: score };
      }
    }
    if (best) {
      taken.add(best.key);
      out.set(rf.id, { txId: best.txId, itemId: best.itemId, auto: true });
    }
  }

  // Một đơn bị hoàn bằng 2–3 khoản (huỷ từng món) cộng lại ĐÚNG bằng số tiền đơn → nối cả vào đơn đó
  const left = refunds.filter(r => !out.has(r.id));
  for (const o of outs) {
    if (taken.has(o.id) || splits[o.id]?.length || [...out.values()].some(t => t.txId === o.id)) continue;
    const od = dayNum(o.date);
    const cands = left.filter(r => {
      if (out.has(r.id) || r.accountId !== o.accountId || !sameScope(o, r) || r.amount >= o.amount) return false;
      const g = dayNum(r.date) - od;
      return g >= -3 && g <= 60;
    });
    if (cands.length < 2) continue;
    let hit: Transaction[] | null = null;
    for (let i = 0; i < cands.length && !hit; i++)
      for (let j = i + 1; j < cands.length && !hit; j++) {
        if (cands[i].amount + cands[j].amount === o.amount) hit = [cands[i], cands[j]];
        else
          for (let k = j + 1; k < cands.length && !hit; k++)
            if (cands[i].amount + cands[j].amount + cands[k].amount === o.amount) hit = [cands[i], cands[j], cands[k]];
      }
    if (hit) {
      taken.add(o.id);
      hit.forEach(r => out.set(r.id, { txId: o.id, auto: true }));
    }
  }
  return out;
}

/**
 * Bản ghi dùng cho BÁO CÁO: đơn nhiều món được tách thành từng món (id "txId#itemId"),
 * khoản hoàn đã nối được trừ thẳng vào món / khoản chi gốc (món huỷ hết thì biến mất).
 */
export function expandReportRecords(records: Transaction[], plus: SplitPlus): Transaction[] {
  const targets = resolveRefundTargets(records, plus);
  const splits = plus.txSplits || {};
  const byId = new Map(records.map(r => [r.id, r]));
  const cut: Record<string, number> = {};
  targets.forEach((t, rid) => {
    const rf = byId.get(rid);
    if (!rf) return;
    const key = t.itemId ? t.txId + SPLIT_SEP + t.itemId : t.txId;
    cut[key] = (cut[key] || 0) + rf.amount;
  });

  const res: Transaction[] = [];
  for (const r of records) {
    if (r.type === 'refund' && targets.has(r.id)) {
      // Hoàn nhiều hơn món đã mua (hiếm): phần dư vẫn là hoàn tiền
      continue;
    }
    const items = r.type === 'out' ? splits[r.id] : undefined;
    if (!items?.length) {
      const left = r.amount - (cut[r.id] || 0);
      if (left > 0) res.push(left === r.amount ? r : { ...r, amount: left });
      continue;
    }
    let used = 0;
    items.forEach(it => {
      used += it.amount;
      const left = it.amount - (cut[r.id + SPLIT_SEP + it.id] || 0);
      if (left <= 0) return;
      res.push({
        ...r,
        id: r.id + SPLIT_SEP + it.id,
        amount: left,
        cat: it.cat,
        beneficiary: (it.beneficiary as Transaction['beneficiary']) || r.beneficiary,
        note: it.name,
        ...(it.counterparty ? { counterparty: it.counterparty } : {}),
      });
    });
    const rest = r.amount - used - (cut[r.id] || 0);
    if (rest > 0) res.push({ ...r, id: r.id + SPLIT_SEP + 'rest', amount: rest, note: `${r.note || ''} (phần chưa tách)`.trim() });
  }
  return res;
}

/** Nhãn "Hoàn cho …" của một khoản hoàn (null nếu chưa khớp được). */
export function refundTargetLabel(
  target: RefundTarget | undefined,
  records: Transaction[],
  plus: SplitPlus,
  fmtDate: (d: string) => string
): string | null {
  if (!target) return null;
  const tx = records.find(r => r.id === target.txId);
  if (!tx) return null;
  const item = target.itemId ? (plus.txSplits?.[target.txId] || []).find(i => i.id === target.itemId) : undefined;
  const name = item ? item.name : tx.note || 'khoản chi';
  return `${name} · ${fmtDate(tx.date)}${target.auto ? ' (tự khớp)' : ''}`;
}

export const newSplitId = () => 'it_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

/**
 * Tìm các dòng chi riêng + khoản hoàn (cùng thẻ, quanh ngày thanh toán) cộng lại ĐÚNG bằng số tiền thanh toán
 * → gợi ý: dòng thanh toán gộp này chính là các món đó (đang bị ghi trùng) + các món đã huỷ.
 */
export function findBundleMatch(
  tx: Transaction,
  records: Transaction[],
  plus: SplitPlus
): { items: Transaction[]; refunds: Transaction[] } | null {
  if (tx.type !== 'out' || !tx.accountId || plus.txSplits?.[tx.id]?.length) return null;
  const d = dayNum(tx.date);
  const linked = new Set(Object.keys(plus.refundLinks || {}));
  const cands = records
    .filter(
      r =>
        r.id !== tx.id &&
        r.type === 'out' &&
        r.accountId === tx.accountId &&
        r.amount > 0 &&
        r.amount < tx.amount &&
        !plus.txSplits?.[r.id]?.length &&
        dayNum(r.date) - d >= -1 &&
        dayNum(r.date) - d <= 10
    )
    .slice(0, 18);
  const rfs = records
    .filter(
      r =>
        r.type === 'refund' &&
        r.accountId === tx.accountId &&
        !linked.has(r.id) &&
        r.amount < tx.amount &&
        Math.abs(dayNum(r.date) - d) <= 5
    )
    .slice(0, 8);
  const pool = [...cands.map(r => ({ r, kind: 'item' as const })), ...rfs.map(r => ({ r, kind: 'refund' as const }))].sort(
    (a, b) => b.r.amount - a.r.amount
  );
  const target = tx.amount;
  let found: typeof pool | null = null;
  let steps = 0;
  const pick: typeof pool = [];
  const dfs = (i: number, sum: number) => {
    if (found || steps++ > 200_000) return;
    if (sum === target) {
      if (pick.some(p => p.kind === 'item') && pick.length >= 2) found = [...pick];
      return;
    }
    if (i >= pool.length || sum > target) return;
    pick.push(pool[i]);
    dfs(i + 1, sum + pool[i].r.amount);
    pick.pop();
    dfs(i + 1, sum);
  };
  dfs(0, 0);
  if (!found) return null;
  const f = found as typeof pool;
  return { items: f.filter(p => p.kind === 'item').map(p => p.r), refunds: f.filter(p => p.kind === 'refund').map(p => p.r) };
}

export type { TxSplitItem };
