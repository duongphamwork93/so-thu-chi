import React, { useMemo } from 'react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { Transaction } from '../../types/finance';
import { formatVND } from '../../utils/formatters';
import { resolveRefundTargets } from '../../utils/txSplits';

const dm = (d: string) => d.split('-').slice(1).reverse().join('/');
const dayNum = (d: string) => Math.floor(Date.parse(d + 'T00:00:00Z') / 86_400_000);

/** Khoản hoàn tiền → chọn "Hoàn cho" khoản chi / món nào (lưu ngay). */
export const RefundTargetPicker: React.FC<{ tx: Transaction }> = ({ tx }) => {
  const { data } = useFinance();
  const { plus, updatePlus } = usePlus();
  const targets = useMemo(() => resolveRefundTargets(data.records, plus), [data.records, plus.txSplits, plus.refundLinks]);
  const cur = targets.get(tx.id);

  const options = useMemo(() => {
    const list: { value: string; label: string }[] = [];
    data.records
      .filter(r => r.type === 'out' && r.accountId === tx.accountId)
      .filter(r => {
        const g = dayNum(tx.date) - dayNum(r.date);
        return g >= -3 && g <= 90;
      })
      .sort((a, b) => Math.abs(a.amount - tx.amount) - Math.abs(b.amount - tx.amount) || b.date.localeCompare(a.date))
      .slice(0, 40)
      .forEach(r => {
        const items = plus.txSplits?.[r.id];
        const name = (r.note || '').slice(0, 40);
        if (items?.length) {
          items.forEach(it =>
            list.push({ value: `${r.id}|${it.id}`, label: `${dm(r.date)} · ${it.name.slice(0, 34)} · ${formatVND(it.amount)} (trong đơn ${formatVND(r.amount)})` })
          );
        } else list.push({ value: `${r.id}|`, label: `${dm(r.date)} · ${name} · ${formatVND(r.amount)}` });
      });
    return list;
  }, [data.records, tx, plus.txSplits]);

  if (tx.type !== 'refund') return null;
  const value = cur && !cur.auto ? `${cur.txId}|${cur.itemId || ''}` : '';

  const onChange = (v: string) =>
    updatePlus(prev => {
      const links = { ...prev.refundLinks };
      if (!v) delete links[tx.id];
      else {
        const [txId, itemId] = v.split('|');
        links[tx.id] = { txId, itemId: itemId || undefined };
      }
      return { refundLinks: links };
    });

  const autoLabel = cur?.auto ? options.find(o => o.value === `${cur.txId}|${cur.itemId || ''}`)?.label : undefined;
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">↩ Hoàn cho khoản nào</label>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-3 py-2.5 text-xs text-slate-900 dark:text-white"
      >
        <option value="">{autoLabel ? `Tự khớp: ${autoLabel}` : 'Tự khớp theo số tiền (chưa tìm thấy)'}</option>
        {options.map(o => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <p className="text-[10px] text-slate-400">
        Khoản hoàn sẽ gộp vào dòng mua gốc, món đó ghi "Đã huỷ · đã hoàn tiền" — không hiện thành dòng riêng.
      </p>
    </div>
  );
};
