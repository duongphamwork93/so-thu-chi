import React from 'react';
import { Transaction } from '../types/finance';
import { TxSplitItem } from '../types/plus';
import { formatVND } from '../utils/formatters';
import { RefundTarget } from '../utils/txSplits';

const dm = (d: string) => d.split('-').slice(1).reverse().join('/');

export interface BundleIndex {
  targets: Map<string, RefundTarget>;
  /** txId → các khoản hoàn đã nối vào khoản chi đó */
  refundsByTx: Map<string, { refund: Transaction; itemId?: string }[]>;
}

export function buildBundleIndex(records: Transaction[], targets: Map<string, RefundTarget>): BundleIndex {
  const byId = new Map(records.map(r => [r.id, r]));
  const refundsByTx = new Map<string, { refund: Transaction; itemId?: string }[]>();
  targets.forEach((t, rid) => {
    const rf = byId.get(rid);
    if (!rf) return;
    const arr = refundsByTx.get(t.txId) || [];
    arr.push({ refund: rf, itemId: t.itemId });
    refundsByTx.set(t.txId, arr);
  });
  return { targets, refundsByTx };
}

/**
 * Hiển thị bên dưới dòng thanh toán: danh sách từng món của đơn; món đã huỷ ghi chú "Đã huỷ · đã hoàn tiền".
 * Khoản chi 1 món bị hoàn → ghi chú ngay dưới dòng đó (không cần dòng hoàn riêng).
 */
export const BundleDetails: React.FC<{
  tx: Transaction;
  items?: TxSplitItem[];
  index: BundleIndex;
  catName: (key: string) => string;
}> = ({ tx, items, index, catName }) => {
  const refunds = index.refundsByTx.get(tx.id) || [];
  if (!items?.length && refunds.length === 0) return null;
  const wholeRefunds = refunds.filter(r => !r.itemId);

  if (!items?.length) {
    const total = wholeRefunds.reduce((s, r) => s + r.refund.amount, 0);
    const full = total >= tx.amount;
    return (
      <p className="mt-0.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400">
        ↩ {full ? 'Đã huỷ · đã hoàn tiền' : `Đã hoàn ${formatVND(total)}`}{' '}
        {wholeRefunds.map(r => dm(r.refund.date)).join(', ')}
        {!full && <span className="text-slate-500 dark:text-slate-400"> · thực trả {formatVND(tx.amount - total)}</span>}
      </p>
    );
  }

  const cancelled = new Map(refunds.filter(r => r.itemId).map(r => [r.itemId!, r.refund]));
  const kept = items.filter(i => !cancelled.has(i.id)).reduce((s, i) => s + i.amount, 0);
  return (
    <div className="mt-1 space-y-0.5">
      {items.map(it => {
        const rf = cancelled.get(it.id);
        return (
          <div key={it.id} className="flex items-start justify-between gap-2 text-[11px] leading-snug">
            <span className={`min-w-0 ${rf ? 'text-slate-400 line-through' : 'text-slate-600 dark:text-slate-300'}`}>
              • {it.name || catName(it.cat)} <span className="text-slate-400 no-underline">· {catName(it.cat)}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className={`money-mask tabular-nums ${rf ? 'text-slate-400 line-through' : 'text-slate-700 dark:text-slate-200'}`}>
                {formatVND(it.amount)}
              </span>
              {rf && (
                <span className="block text-[10px] font-bold text-sky-600 dark:text-sky-400 no-underline">
                  Đã huỷ · đã hoàn {dm(rf.date)}
                </span>
              )}
            </span>
          </div>
        );
      })}
      {cancelled.size > 0 && (
        <p className="text-[10px] text-slate-500 dark:text-slate-400">
          Thực trả <b className="money-mask">{formatVND(kept)}</b> ({items.length - cancelled.size} món nhận · {cancelled.size} món huỷ)
        </p>
      )}
    </div>
  );
};
