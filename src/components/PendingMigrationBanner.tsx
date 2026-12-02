import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, CloudUpload } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { usePlus } from '../context/PlusContext';
import { formatVND } from '../utils/formatters';
import { showToast } from '../utils/toast';

const ICON: Record<string, string> = { tx: '🧾', card: '💳', dep: '🐷', hold: '📈' };

/** Thông báo "mục cũ trên máy chưa có trên Đám mây" — xem từng mục, chọn mục nào muốn gộp. */
export const PendingMigrationBanner: React.FC = () => {
  const { pendingLocalMigrationCount, pendingLocalItems, mergeLocalToCloud, dismissLocalMigration } = useFinance();
  const { plus } = usePlus();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const wasDeleted = (key: string) => key.startsWith('tx:') && plus.deletedTxIds?.[key.slice(3)] !== undefined;

  // Mặc định chọn hết, trừ các giao dịch bạn đã xoá trước đây
  useEffect(() => {
    setPicked(new Set(pendingLocalItems.filter(i => !wasDeleted(i.key)).map(i => i.key)));
  }, [pendingLocalItems]);

  if (pendingLocalMigrationCount <= 0) return null;
  const items = pendingLocalItems;
  const deletedCount = items.filter(i => wasDeleted(i.key)).length;

  const merge = async () => {
    if (picked.size === 0) return;
    setBusy(true);
    const ok = await mergeLocalToCloud(Array.from(picked));
    setBusy(false);
    if (ok) showToast('success', `Đã đưa ${picked.size} mục lên Đám mây`);
    else showToast('danger', 'Chưa gộp được, thử lại sau');
  };

  const toggle = (k: string) =>
    setPicked(prev => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <div className="mb-4 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 space-y-2.5">
      <div className="flex items-start gap-2.5">
        <CloudUpload size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="text-xs min-w-0">
          <p className="font-bold text-amber-900 dark:text-amber-200">
            Có {items.length || pendingLocalMigrationCount} mục cũ trên máy này chưa có trên Đám mây
          </p>
          <p className="text-[11px] text-amber-700 dark:text-amber-300">
            Xem từng mục rồi chọn mục nào muốn đưa lên tài khoản Google của bạn.
            {deletedCount > 0 && ` ${deletedCount} mục bạn đã xoá trước đây được bỏ chọn sẵn.`}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full min-h-[36px] px-3 rounded-xl bg-white/70 dark:bg-slate-900/50 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center justify-between cursor-pointer"
      >
        <span>{open ? 'Ẩn danh sách' : `Xem ${items.length} mục`}</span>
        {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
      </button>

      {open && (
        <ul className="rounded-xl bg-white dark:bg-slate-900 border border-amber-100 dark:border-amber-900/50 divide-y divide-amber-50 dark:divide-slate-800 max-h-[45vh] overflow-y-auto">
          {items.map(i => {
            const del = wasDeleted(i.key);
            return (
              <li key={i.key}>
                <label className="flex items-center gap-2.5 px-3 py-2 cursor-pointer">
                  <input type="checkbox" className="w-4 h-4 accent-amber-600 shrink-0" checked={picked.has(i.key)} onChange={() => toggle(i.key)} />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {ICON[i.kind]} {i.title}
                      {del && <span className="ml-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-rose-100 text-rose-700">đã xoá trước đây</span>}
                    </p>
                    <p className="text-[10.5px] text-slate-400 truncate">{i.sub}</p>
                  </div>
                  <span
                    className={`money-mask text-xs font-bold tabular-nums shrink-0 ${i.amount < 0 ? 'text-slate-800 dark:text-slate-100' : 'text-emerald-600'}`}
                  >
                    {i.amount > 0 ? '+' : i.amount < 0 ? '−' : ''}
                    {formatVND(Math.abs(i.amount))}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={merge}
          disabled={busy || picked.size === 0}
          className="flex-1 min-h-[38px] px-3 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
        >
          {busy ? 'Đang gộp…' : `Gộp ${picked.size} mục đã chọn`}
        </button>
        <button
          type="button"
          onClick={dismissLocalMigration}
          className="min-h-[38px] px-3.5 rounded-xl bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-xs font-semibold cursor-pointer"
        >
          Bỏ qua tất cả
        </button>
      </div>
    </div>
  );
};
