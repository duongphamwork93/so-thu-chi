import React, { useMemo, useState } from 'react';
import { CalendarClock, ChevronRight } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { computeFundStatuses } from '../../utils/funds';
import { formatVNDShort, getTodayDateString } from '../../utils/formatters';
import { GoalFundModal } from '../modals/GoalFundModal';

/** Danh sách Quỹ mục tiêu gọn cho trang Tổng quan: tiến độ, hạn chốt, nạp / chi nhanh. */
export const GoalsMiniList: React.FC<{ onOpenGoals?: () => void }> = ({ onOpenGoals }) => {
  const { data } = useFinance();
  const { plus, paydayPlans } = usePlus();
  const [modal, setModal] = useState<{ goalId: string; mode: 'contribute' | 'spend' } | null>(null);
  const todayStr = getTodayDateString();
  const paydayDays = useMemo(() => Array.from(new Set(paydayPlans.map(p => p.day))), [paydayPlans]);
  const funds = useMemo(() => computeFundStatuses(data, plus, paydayDays, todayStr), [data, plus, paydayDays, todayStr]);

  return (
    <section className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">🎯 Quỹ mục tiêu ({funds.length})</h3>
        {onOpenGoals && (
          <button type="button" onClick={onOpenGoals} className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-0.5 cursor-pointer">
            Quản lý <ChevronRight size={14} />
          </button>
        )}
      </div>
      {funds.length === 0 ? (
        <p className="text-xs text-slate-400 py-3 text-center">Chưa có quỹ mục tiêu nào.</p>
      ) : (
        <ul className="space-y-2">
          {funds.map(f => (
            <li key={f.goal.id} className="p-2.5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12.5px] font-bold text-slate-800 dark:text-slate-100 truncate">{f.goal.title}</p>
                <span className="text-[11px] font-black tabular-nums text-slate-600 dark:text-slate-300 shrink-0">{f.pct}%</span>
              </div>
              <div className="h-1.5 w-full bg-slate-200/80 dark:bg-slate-700 rounded-full overflow-hidden">
                <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500" style={{ width: `${Math.max(0, Math.min(100, f.pct))}%` }} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10.5px] text-slate-500 tabular-nums min-w-0 truncate">
                  <span className="money-mask">{formatVNDShort(f.total)}</span> / <span className="money-mask">{formatVNDShort(f.goal.targetAmount)}</span>
                  {f.hasDate && (
                    <span className={f.daysLeft! < 0 && f.pct < 100 ? 'text-rose-500' : ''}>
                      {' '}
                      · <CalendarClock size={10} className="inline -mt-0.5" /> {f.goal.targetDate!.split('-').reverse().join('/')}
                    </span>
                  )}
                  {f.perPayday > 0 && <span className="money-mask"> · {formatVNDShort(f.perPayday)}/kỳ</span>}
                </p>
                <div className="flex gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={f.total <= 0}
                    onClick={() => setModal({ goalId: f.goal.id, mode: 'spend' })}
                    className="min-h-[30px] px-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-300 text-[10.5px] font-bold disabled:opacity-40 cursor-pointer"
                  >
                    − Chi
                  </button>
                  <button
                    type="button"
                    onClick={() => setModal({ goalId: f.goal.id, mode: 'contribute' })}
                    className="min-h-[30px] px-2 rounded-lg bg-emerald-600 text-white text-[10.5px] font-bold cursor-pointer"
                  >
                    + Nạp
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <GoalFundModal goalId={modal?.goalId || null} mode={modal?.mode || 'contribute'} onClose={() => setModal(null)} />
    </section>
  );
};
