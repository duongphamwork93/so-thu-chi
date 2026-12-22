import React, { useMemo, useState } from 'react';
import { useReportRecords } from '../../hooks/useReportRecords';
import { useFinance } from '../../context/FinanceContext';
import { CategoryCap } from '../../types/plus';
import { capGroupOf } from '../../utils/categoryCaps';
import { capNeutralIds } from '../../utils/reportScope';
import { spendAmount } from '../../utils/txKind';
import { formatVND } from '../../utils/formatters';
import { Transaction } from '../../types/finance';
import { BottomSheet } from '../ui/BottomSheet';
import { EditTransactionModal } from '../modals/EditTransactionModal';

const dm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

/** Chi tiết giao dịch thực tế đã tính vào một nhóm trần trong kỳ (bấm dòng để sửa). */
export const CapTransactionsSheet: React.FC<{
  cap: CategoryCap | null;
  caps: CategoryCap[];
  start: string;
  end: string;
  periodLabel: string;
  onClose: () => void;
}> = ({ cap, caps, start, end, periodLabel, onClose }) => {
  const { data, categoryMap } = useFinance();
  const reportRecords = useReportRecords();
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [sort, setSort] = useState<'date' | 'amount'>('date');

  const rows = useMemo(() => {
    if (!cap) return [];
    const neutral = capNeutralIds(reportRecords);
    const list = reportRecords.filter(
      r => r.date && r.date >= start && r.date <= end && !neutral.has(r.id) && capGroupOf(r, caps, categoryMap) === cap.id
    );
    return list.sort((a, b) =>
      sort === 'amount'
        ? spendAmount(b) - spendAmount(a)
        : b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0)
    );
  }, [cap, caps, reportRecords, categoryMap, start, end, sort]);

  const total = rows.reduce((s, r) => s + spendAmount(r), 0);
  const refunds = rows.filter(r => r.type === 'refund');
  const byCat = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach(r => m.set(r.cat, (m.get(r.cat) || 0) + spendAmount(r)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows]);
  const sourceName = (id?: string) =>
    data.cards.find(c => c.id === id)?.name || data.accts.find(a => a.id === id)?.name || 'Không gắn ví';
  const left = cap ? cap.amount - total : 0;

  return (
    <>
      <BottomSheet
        isOpen={Boolean(cap)}
        onClose={onClose}
        maxWidthClass="sm:max-w-2xl"
        title={cap?.name || ''}
        subtitle={`${periodLabel} · ${rows.length} giao dịch thực tế · bấm một dòng để xem / sửa`}
      >
        {cap && (
          <div className="space-y-3" aria-label="Chi tiết nhóm trần">
            <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
              <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <p className="text-slate-500">Đã chi</p>
                <p className="money-mask font-extrabold text-slate-900 dark:text-white tabular-nums">{formatVND(total)}</p>
              </div>
              <div className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <p className="text-slate-500">Trần</p>
                <p className="money-mask font-extrabold text-slate-900 dark:text-white tabular-nums">{formatVND(cap.amount)}</p>
              </div>
              <div className={`p-2 rounded-xl ${left >= 0 ? 'bg-green-50 dark:bg-green-950/30' : 'bg-rose-50 dark:bg-rose-950/30'}`}>
                <p className="text-slate-500">{left >= 0 ? 'Còn được tiêu' : 'Vượt trần'}</p>
                <p className={`money-mask font-extrabold tabular-nums ${left >= 0 ? 'text-green-600' : 'text-rose-600'}`}>{formatVND(Math.abs(left))}</p>
              </div>
            </div>

            {byCat.length > 1 && (
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {byCat.map(([k, v]) => (
                  <span key={k} className="px-2 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                    {categoryMap[k]?.name || k}: <b className="money-mask">{formatVND(v)}</b>
                  </span>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className="text-slate-500">{refunds.length > 0 ? `Gồm ${refunds.length} khoản hoàn tiền (trừ ngược)` : ''}</span>
              <div className="flex gap-1">
                {(['date', 'amount'] as const).map(k => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setSort(k)}
                    className={`px-2.5 py-1 rounded-full cursor-pointer ${sort === k ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}
                  >
                    {k === 'date' ? 'Mới nhất' : 'Nhiều tiền nhất'}
                  </button>
                ))}
              </div>
            </div>

            {rows.length === 0 ? (
              <p className="text-center text-xs text-slate-500 py-6">Chưa có giao dịch nào trong nhóm này ở kỳ đang xem.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                {rows.map(r => {
                  const v = spendAmount(r);
                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => setEditing(r)}
                        className="w-full px-3 py-2.5 flex items-start justify-between gap-3 text-left bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        data-cap-tx={r.id}
                      >
                        <span className="min-w-0">
                          <span className="block text-[12.5px] font-semibold text-slate-800 dark:text-slate-100 break-words leading-snug">
                            {r.note || categoryMap[r.cat]?.name || r.cat}
                          </span>
                          <span className="block text-[11px] text-slate-400">
                            {dm(r.date)} · {categoryMap[r.cat]?.name || r.cat} · {sourceName(r.accountId)}
                            {r.type === 'refund' && ' · Hoàn tiền'}
                          </span>
                        </span>
                        <span className={`money-mask text-sm font-extrabold tabular-nums shrink-0 ${v < 0 ? 'text-green-600' : 'text-rose-600'}`}>
                          {v < 0 ? '+' : '−'}
                          {formatVND(Math.abs(v))}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </BottomSheet>
      <EditTransactionModal isOpen={Boolean(editing)} onClose={() => setEditing(null)} transaction={editing} />
    </>
  );
};
