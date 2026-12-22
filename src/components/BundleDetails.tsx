import React, { useState } from 'react';
import { ChevronDown, ShoppingBag } from 'lucide-react';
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

/** "Shop – Tên sản phẩm (x1)" → { shop, product } gọn gàng */
function splitName(raw: string): { shop?: string; product: string } {
  const clean = (x: string) => x.replace(/\s*\(x\d+\)\s*$/i, '').replace(/^\[[^\]]*\]\s*/, '').trim();
  const m = raw.match(/^(.{2,40}?)\s+[-–]\s+(.+)$/);
  if (!m) return { product: clean(raw) };
  return { shop: m[1].trim(), product: clean(m[2].split(/;\s/)[0]) };
}

/**
 * Hiển thị bên dưới dòng thanh toán: danh sách từng món của đơn (thu gọn, bấm để mở);
 * món đã huỷ có nhãn "Đã huỷ · đã hoàn". Khoản chi 1 món bị hoàn → nhãn ngay dưới dòng đó.
 */
export const BundleDetails: React.FC<{
  tx: Transaction;
  items?: TxSplitItem[];
  index: BundleIndex;
  catName: (key: string) => string;
  className?: string;
}> = ({ tx, items, index, catName, className = '' }) => {
  const [open, setOpen] = useState(false);
  const refunds = index.refundsByTx.get(tx.id) || [];
  if (!items?.length && refunds.length === 0) return null;
  const wholeRefunds = refunds.filter(r => !r.itemId);

  if (!items?.length) {
    const total = wholeRefunds.reduce((s, r) => s + r.refund.amount, 0);
    const full = total >= tx.amount;
    return (
      <div className={`mt-1.5 flex flex-wrap items-center gap-1.5 ${className}`}>
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[10.5px] font-bold text-sky-700 ring-1 ring-sky-100 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-900/60">
          ↩ {full ? 'Đã huỷ · đã hoàn tiền' : `Đã hoàn ${formatVND(total)}`} {wholeRefunds.map(r => dm(r.refund.date)).join(', ')}
        </span>
        {!full && (
          <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
            Thực trả <b className="money-mask text-slate-700 dark:text-slate-200">{formatVND(tx.amount - total)}</b>
          </span>
        )}
      </div>
    );
  }

  const cancelled = new Map(refunds.filter(r => r.itemId).map(r => [r.itemId!, r.refund]));
  const kept = items.filter(i => !cancelled.has(i.id)).reduce((s, i) => s + i.amount, 0);
  const nCancel = items.filter(i => cancelled.has(i.id)).length;
  const sorted = [...items.filter(i => !cancelled.has(i.id)), ...items.filter(i => cancelled.has(i.id))];

  return (
    <div className={`mt-1.5 ${className}`} onClick={e => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600 transition hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 cursor-pointer"
      >
        <ShoppingBag size={12} className="shrink-0" />
        <span className="truncate">
          {items.length} món
          {nCancel > 0 && <span className="text-sky-600 dark:text-sky-400"> · {nCancel} huỷ</span>}
          {nCancel > 0 && <> · thực trả <span className="money-mask">{formatVND(kept)}</span></>}
        </span>
        <ChevronDown size={13} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="mt-2 overflow-hidden rounded-xl border border-slate-100 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/50">
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {sorted.map(it => {
              const rf = cancelled.get(it.id);
              const { shop, product } = splitName(it.name || catName(it.cat));
              return (
                <li key={it.id} className="flex items-start gap-2 px-3 py-2">
                  <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${rf ? 'bg-slate-300 dark:bg-slate-600' : 'bg-emerald-400'}`} />
                  <div className="min-w-0 flex-1">
                    <p className={`truncate text-[12px] font-semibold leading-snug ${rf ? 'text-slate-400 dark:text-slate-500' : 'text-slate-800 dark:text-slate-100'}`} title={it.name}>
                      {product}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] text-slate-400 dark:text-slate-500">
                      {shop && <span className="truncate max-w-[45%]">{shop}</span>}
                      {shop && !rf && <span>·</span>}
                      {!rf && <span>{catName(it.cat)}</span>}
                      {rf && (
                        <span className="rounded-full bg-sky-50 px-1.5 py-px font-bold text-sky-700 ring-1 ring-sky-100 dark:bg-sky-950/40 dark:text-sky-300 dark:ring-sky-900/60">
                          Đã huỷ · đã hoàn {dm(rf.date)}
                        </span>
                      )}
                    </div>
                  </div>
                  <span className={`money-mask shrink-0 text-[12px] font-bold tabular-nums ${rf ? 'text-slate-400 line-through dark:text-slate-500' : 'text-slate-700 dark:text-slate-200'}`}>
                    {formatVND(it.amount)}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between border-t border-slate-200 bg-white/70 px-3 py-2 text-[11px] dark:border-slate-700 dark:bg-slate-900/70">
            <span className="text-slate-500 dark:text-slate-400">
              {items.length - nCancel} món nhận{nCancel > 0 ? ` · ${nCancel} món huỷ` : ''}
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              Thực trả <b className="money-mask text-[12.5px] text-slate-900 dark:text-white">{formatVND(kept)}</b>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
