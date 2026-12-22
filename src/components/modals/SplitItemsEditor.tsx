import React, { useEffect, useMemo, useState } from 'react';
import { ListTree, Plus, Search, Trash2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { Transaction } from '../../types/finance';
import { RefundLink, TxSplitItem } from '../../types/plus';
import { formatVND } from '../../utils/formatters';
import { formatCurrencyInput, parseCurrencyInput } from '../../utils/numberFormatters';
import { findBundleMatch, newSplitId, resolveRefundTargets } from '../../utils/txSplits';
import { showToast } from '../../utils/toast';

const dm = (d: string) => d.split('-').slice(1).reverse().join('/');
const dayNum = (d: string) => Math.floor(Date.parse(d + 'T00:00:00Z') / 86_400_000);

type Draft = TxSplitItem & { amountStr: string; refundId: string };

/**
 * Đơn nhiều món: liệt kê từng món của 1 lần thanh toán (VD đơn Shopee gộp nhiều shop).
 * Món bị huỷ → chọn khoản hoàn tương ứng → hiển thị "Đã huỷ · đã hoàn tiền" ngay cạnh món, không tách 2 dòng.
 */
export const SplitItemsEditor: React.FC<{ tx: Transaction }> = ({ tx }) => {
  const { data, categoryMap, allExpenseCategories, deleteTransactions } = useFinance();
  const { plus, updatePlus } = usePlus();
  const saved = plus.txSplits?.[tx.id] || [];
  const [open, setOpen] = useState(saved.length > 0);
  const [rows, setRows] = useState<Draft[]>([]);
  const [dupIds, setDupIds] = useState<string[]>([]);

  const targets = useMemo(() => resolveRefundTargets(data.records, plus), [data.records, plus.txSplits, plus.refundLinks]);

  useEffect(() => {
    const items = plus.txSplits?.[tx.id] || [];
    setRows(
      items.map(it => {
        const rid = [...targets.entries()].find(([, t]) => t.txId === tx.id && t.itemId === it.id)?.[0] || '';
        return { ...it, amountStr: formatCurrencyInput(it.amount), refundId: rid };
      })
    );
    setDupIds([]);
    setOpen((plus.txSplits?.[tx.id] || []).length > 0);
  }, [tx.id]);

  // Khoản hoàn có thể là của đơn này: cùng thẻ/ví, từ 3 ngày trước đến 60 ngày sau ngày mua
  const refundOptions = useMemo(
    () =>
      data.records
        .filter(r => r.type === 'refund' && r.accountId === tx.accountId)
        .filter(r => {
          const g = dayNum(r.date) - dayNum(tx.date);
          return g >= -3 && g <= 60;
        })
        .filter(r => {
          const t = targets.get(r.id);
          return !t || t.auto || t.txId === tx.id;
        })
        .sort((a, b) => a.date.localeCompare(b.date)),
    [data.records, tx.accountId, tx.date, targets, tx.id]
  );

  const sum = rows.reduce((s, r) => s + (parseCurrencyInput(r.amountStr) || 0), 0);
  const rest = tx.amount - sum;

  const setRow = (id: string, patch: Partial<Draft>) => setRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
  const addRow = () =>
    setRows(prev => [
      ...prev,
      { id: newSplitId(), name: '', amount: 0, amountStr: rest > 0 ? formatCurrencyInput(rest) : '', cat: tx.cat, beneficiary: tx.beneficiary, refundId: '' },
    ]);

  const autoFind = () => {
    const m = findBundleMatch(tx, data.records, plus);
    if (!m) {
      showToast('info', 'Không tìm thấy món khớp', 'Không có nhóm dòng chi + khoản hoàn nào quanh ngày này cộng lại đúng bằng số tiền thanh toán.');
      return;
    }
    setRows([
      ...m.items.map(r => ({
        id: newSplitId(),
        name: r.note || categoryMap[r.cat]?.name || '',
        amount: r.amount,
        amountStr: formatCurrencyInput(r.amount),
        cat: r.cat,
        beneficiary: r.beneficiary,
        refundId: '',
      })),
      ...m.refunds.map(r => ({
        id: newSplitId(),
        name: `Món đã huỷ (${r.note || 'Shopee'})`,
        amount: r.amount,
        amountStr: formatCurrencyInput(r.amount),
        cat: r.cat,
        beneficiary: r.beneficiary,
        refundId: r.id,
      })),
    ]);
    setDupIds(m.items.map(r => r.id));
    setOpen(true);
    showToast(
      'success',
      `Khớp ${m.items.length} món + ${m.refunds.length} món huỷ`,
      `Đúng bằng ${formatVND(tx.amount)}. Bấm "Lưu các món" để gộp (xoá ${m.items.length} dòng ghi riêng bị trùng).`
    );
  };

  const save = () => {
    const items: TxSplitItem[] = rows
      .map(r => ({ id: r.id, name: r.name.trim(), amount: parseCurrencyInput(r.amountStr) || 0, cat: r.cat, beneficiary: r.beneficiary, ...(r.counterparty ? { counterparty: r.counterparty } : {}) }))
      .filter(i => i.amount > 0);
    if (items.reduce((s, i) => s + i.amount, 0) > tx.amount) {
      showToast('warning', 'Tổng các món lớn hơn số tiền thanh toán', 'Kiểm tra lại số tiền từng món.');
      return;
    }
    updatePlus(prev => {
      const links: Record<string, RefundLink> = { ...prev.refundLinks };
      // bỏ liên kết cũ vào đơn này, ghi lại theo lựa chọn mới
      Object.entries(links).forEach(([rid, l]) => {
        if (l.txId === tx.id && l.itemId) delete links[rid];
      });
      rows.forEach(r => {
        if (r.refundId && items.some(i => i.id === r.id)) links[r.refundId] = { txId: tx.id, itemId: r.id };
      });
      const splits = { ...prev.txSplits };
      if (items.length) splits[tx.id] = items;
      else delete splits[tx.id];
      return { txSplits: splits, refundLinks: links };
    });
    if (dupIds.length) deleteTransactions(dupIds);
    setDupIds([]);
    showToast('success', items.length ? `Đã lưu ${items.length} món` : 'Đã bỏ tách món');
  };

  if (tx.type !== 'out') return null;

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-emerald-700 dark:text-emerald-400 cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <ListTree size={14} /> Đơn nhiều món {saved.length ? `(${saved.length} món)` : '— tách theo từng món'}
        </span>
        <span>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-slate-200/60 dark:border-slate-700/60">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Một lần thanh toán gồm nhiều món (VD đơn Shopee nhiều shop). Món nào bị huỷ → chọn khoản hoàn tương ứng, app ghi
            "Đã huỷ · đã hoàn tiền" ngay cạnh món đó.
          </p>
          <button
            type="button"
            onClick={autoFind}
            className="w-full min-h-[40px] rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Search size={14} /> Tự tìm các món khớp số tiền
          </button>

          {rows.map((r, idx) => (
            <div key={r.id} className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-400 w-4">{idx + 1}</span>
                <input
                  value={r.name}
                  onChange={e => setRow(r.id, { name: e.target.value })}
                  placeholder="Tên món"
                  className="flex-1 min-w-0 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-900 dark:text-white"
                />
                <input
                  inputMode="numeric"
                  value={r.amountStr}
                  onChange={e => setRow(r.id, { amountStr: formatCurrencyInput(parseCurrencyInput(e.target.value)) })}
                  placeholder="Số tiền"
                  className="w-28 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs text-right tabular-nums text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setRows(prev => prev.filter(x => x.id !== r.id))}
                  className="w-8 h-8 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center cursor-pointer"
                  aria-label="Xoá món"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 pl-5">
                <select
                  value={r.cat}
                  onChange={e => setRow(r.id, { cat: e.target.value })}
                  className="min-w-0 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-1.5 py-1.5 text-[11px] text-slate-800 dark:text-slate-100"
                >
                  {allExpenseCategories.map(c => (
                    <option key={c.key} value={c.key}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={r.refundId}
                  onChange={e => setRow(r.id, { refundId: e.target.value })}
                  className={`min-w-0 border rounded-lg px-1.5 py-1.5 text-[11px] ${
                    r.refundId
                      ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-300 dark:border-sky-800 text-sky-700 dark:text-sky-300 font-bold'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <option value="">✓ Đã nhận hàng</option>
                  {refundOptions
                    .filter(o => o.id === r.refundId || !rows.some(x => x.id !== r.id && x.refundId === o.id))
                    .map(o => (
                      <option key={o.id} value={o.id}>
                        ↩ Đã huỷ · hoàn {formatVND(o.amount)} ({dm(o.date)})
                      </option>
                    ))}
                </select>
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={addRow}
            className="w-full min-h-[36px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
          >
            <Plus size={14} /> Thêm món
          </button>

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500">
              Tổng các món: <b className="money-mask">{formatVND(sum)}</b> / {formatVND(tx.amount)}
            </span>
            <span className={rest === 0 ? 'text-green-600 font-bold' : rest > 0 ? 'text-amber-600 font-bold' : 'text-rose-600 font-bold'}>
              {rest === 0 ? '✓ Khớp' : rest > 0 ? `Còn ${formatVND(rest)} chưa tách` : `Vượt ${formatVND(-rest)}`}
            </span>
          </div>
          {dupIds.length > 0 && (
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              ⚠ Khi lưu sẽ xoá {dupIds.length} dòng chi ghi riêng của các món này (đang bị tính trùng với lần thanh toán này).
            </p>
          )}
          <button
            type="button"
            onClick={save}
            disabled={rest < 0}
            className="w-full min-h-[42px] rounded-xl bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
          >
            Lưu các món
          </button>
        </div>
      )}
    </div>
  );
};
