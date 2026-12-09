import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Trash2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { Transaction } from '../../types/finance';
import { formatVND } from '../../utils/formatters';
import { showToast } from '../../utils/toast';
import { BottomSheet, inputClass, labelClass } from '../ui/BottomSheet';

interface CleanupDraftModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const dupKey = (r: Transaction) => `${r.date}|${r.type}|${r.amount}|${r.accountId || ''}|${(r.note || '').trim().toLowerCase()}`;
const dmy = (s: string) => s.split('-').reverse().join('/');

/** Dọn giao dịch nháp / test / trùng lặp theo năm & ví/thẻ — hoàn lại số dư chính xác. */
export const CleanupDraftModal: React.FC<CleanupDraftModalProps> = ({ isOpen, onClose }) => {
  const { data, categoryMap, deleteTransactions } = useFinance();
  const years = useMemo(
    () => Array.from(new Set(data.records.map(r => (r.date || '').slice(0, 4)).filter(Boolean))).sort(),
    [data.records]
  );
  const [year, setYear] = useState('');
  const [source, setSource] = useState('all');
  const [onlyDup, setOnlyDup] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!isOpen) return;
    setYear(years[0] || '');
    setSource('all');
    setOnlyDup(false);
  }, [isOpen]);

  const sourceName = (id?: string) =>
    !id ? 'Không gắn ví' : data.accts.find(a => a.id === id)?.name || data.cards.find(c => c.id === id)?.name || 'Ví đã xoá';

  // Nhóm trùng lặp: các bản ghi giống hệt nhau (ngày, loại, số tiền, ví/thẻ, ghi chú) → giữ bản đầu, đánh dấu phần còn lại
  const extraDupIds = useMemo(() => {
    const seen = new Map<string, number>();
    const extra = new Set<string>();
    [...data.records]
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      .forEach(r => {
        const k = dupKey(r);
        const n = seen.get(k) || 0;
        if (n > 0) extra.add(r.id);
        seen.set(k, n + 1);
      });
    return extra;
  }, [data.records]);

  const list = useMemo(
    () =>
      data.records
        .filter(r => (year === 'all' || (r.date || '').startsWith(year)) && (source === 'all' || (r.accountId || '') === source))
        .filter(r => !onlyDup || extraDupIds.has(r.id))
        .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || 0) - (b.createdAt || 0)),
    [data.records, year, source, onlyDup, extraDupIds]
  );

  // Mỗi lần đổi bộ lọc: chọn sẵn toàn bộ danh sách
  useEffect(() => {
    setChecked(new Set(list.map(r => r.id)));
  }, [list]);

  const selected = list.filter(r => checked.has(r.id));
  const total = selected.reduce((s, r) => s + (r.type !== 'out' ? r.amount : -r.amount), 0);

  // Xem trước số dư sau khi xoá
  const impact = useMemo(() => {
    const m = new Map<string, number>();
    selected.forEach(r => {
      if (!r.accountId) return;
      const isCard = data.cards.some(c => c.id === r.accountId);
      const d = isCard ? (r.type === 'out' ? -r.amount : r.amount) : r.type !== 'out' ? -r.amount : r.amount;
      m.set(r.accountId, (m.get(r.accountId) || 0) + d);
    });
    return Array.from(m.entries()).map(([id, d]) => {
      const card = data.cards.find(c => c.id === id);
      const acc = data.accts.find(a => a.id === id);
      const before = card ? card.currentBalance : acc?.balance || 0;
      const after = card ? Math.max(0, before + d) : before + d;
      return { id, name: sourceName(id), isCard: Boolean(card), before, after };
    });
  }, [selected, data.cards, data.accts]);

  const sources = useMemo(() => {
    const ids = new Set(data.records.filter(r => year === 'all' || (r.date || '').startsWith(year)).map(r => r.accountId || ''));
    return Array.from(ids);
  }, [data.records, year]);

  const handleDelete = () => {
    if (selected.length === 0) return;
    if (!confirm(`Xoá ${selected.length} giao dịch đã chọn?\nSố dư ví / dư nợ thẻ sẽ được tính lại tương ứng.`)) return;
    const res = deleteTransactions(selected.map(r => r.id));
    showToast('success', `Đã xoá ${res.deleted} giao dịch`, impact.map(i => `${i.name}: ${formatVND(i.after)}`).join(' · ') || undefined);
    onClose();
  };

  const toggle = (id: string) =>
    setChecked(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Dọn giao dịch nháp"
      subtitle="Xoá nhanh giao dịch test / trùng lặp, tự tính lại số dư"
      footer={
        <button
          type="button"
          onClick={handleDelete}
          disabled={selected.length === 0}
          className="w-full min-h-[46px] rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Trash2 size={16} /> Xoá {selected.length} giao dịch đã chọn
        </button>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={labelClass}>Năm</label>
          <select className={inputClass} value={year} onChange={e => setYear(e.target.value)}>
            {years.map(y => (
              <option key={y} value={y}>
                Năm {y} ({data.records.filter(r => r.date?.startsWith(y)).length})
              </option>
            ))}
            <option value="all">Tất cả các năm</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>Ví / Thẻ</label>
          <select className={inputClass} value={source} onChange={e => setSource(e.target.value)}>
            <option value="all">Tất cả</option>
            {sources.map(id => (
              <option key={id || 'none'} value={id}>
                {sourceName(id || undefined)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <label className="min-h-[44px] px-3 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 cursor-pointer">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
          <Copy size={14} /> Chỉ hiện bản trùng lặp ({extraDupIds.size} bản thừa trong cả sổ)
        </span>
        <input type="checkbox" className="w-5 h-5 accent-emerald-600" checked={onlyDup} onChange={e => setOnlyDup(e.target.checked)} />
      </label>

      <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5">
        <span>
          {list.length} giao dịch · đã chọn <strong>{selected.length}</strong>
        </span>
        <button
          type="button"
          className="font-bold text-emerald-700 dark:text-emerald-300 cursor-pointer"
          onClick={() => setChecked(selected.length === list.length ? new Set() : new Set(list.map(r => r.id)))}
        >
          {selected.length === list.length ? 'Bỏ chọn hết' : 'Chọn hết'}
        </button>
      </div>

      <ul className="rounded-2xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 max-h-[40vh] overflow-y-auto">
        {list.length === 0 && <li className="p-4 text-center text-xs text-slate-400">Không có giao dịch phù hợp.</li>}
        {list.map(r => (
          <li key={r.id}>
            <label className="flex items-center gap-2.5 px-3 py-2 cursor-pointer">
              <input type="checkbox" className="w-4 h-4 accent-rose-600 shrink-0" checked={checked.has(r.id)} onChange={() => toggle(r.id)} />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {r.note || categoryMap[r.cat]?.name || r.cat}
                  {extraDupIds.has(r.id) && (
                    <span className="ml-1.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 text-amber-700">Trùng</span>
                  )}
                </p>
                <p className="text-[10.5px] text-slate-400 truncate">
                  {dmy(r.date)} · {sourceName(r.accountId)}
                </p>
              </div>
              <span className={`money-mask text-xs font-bold tabular-nums shrink-0 ${r.type !== 'out' ? 'text-emerald-600' : 'text-slate-800 dark:text-slate-100'}`}>
                {r.type !== 'out' ? '+' : '−'}
                {formatVND(r.amount)}
              </span>
            </label>
          </li>
        ))}
      </ul>

      {impact.length > 0 && (
        <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Số dư sau khi xoá</p>
          {impact.map(i => (
            <div key={i.id} className="flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-300 truncate">
                {i.isCard ? '💳' : '🏦'} {i.name}
                {i.isCard ? ' (dư nợ)' : ''}
              </span>
              <span className="money-mask tabular-nums shrink-0">
                <span className="text-slate-400">{formatVND(i.before)}</span> →{' '}
                <strong className="text-slate-900 dark:text-white">{formatVND(i.after)}</strong>
              </span>
            </div>
          ))}
          <p className="text-[10.5px] text-slate-400">
            Tổng giá trị các giao dịch chọn: <span className="money-mask">{formatVND(total)}</span>
          </p>
        </div>
      )}
    </BottomSheet>
  );
};
