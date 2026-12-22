import React from 'react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { cycleLabel, getCardCycleLimitSpending, cardLimitInputs, selfLimitLevel } from '../../utils/cardSelfLimit';
import { getCardStatementSummary } from '../../utils/creditCardStatement';
import { formatVNDShort, getTodayDateString } from '../../utils/formatters';

/** Thẻ tín dụng gọn: trần quẹt kỳ sao kê so với cardSelfLimits + dư nợ sao kê & hạn trả. */
export const CardsMiniRow: React.FC<{ onPayCard?: (cardId: string) => void; onOpenCards?: () => void }> = ({ onPayCard, onOpenCards }) => {
  const { data } = useFinance();
  const { plus } = usePlus();
  const todayStr = getTodayDateString();
  if (data.cards.length === 0) return null;
  const lim = cardLimitInputs(data.records, plus);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
      {data.cards.map(card => {
        const limit = plus.cardSelfLimits?.[card.id] || 0;
        const cyc = getCardCycleLimitSpending(card, lim.records, lim.overrides, todayStr);
        const pct = limit > 0 ? Math.round((cyc.spent / limit) * 100) : 0;
        const lv = selfLimitLevel(cyc.spent, limit);
        const stmt = getCardStatementSummary(card, data.records, todayStr, plus.stmtOverrides);
        const due = stmt.remainingDue > 0;
        return (
          <div key={card.id} className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-1.5 min-w-0">
            <button type="button" onClick={onOpenCards} className="w-full flex items-center justify-between gap-2 text-left cursor-pointer">
              <span className="text-[13px] font-extrabold text-slate-900 dark:text-white truncate">💳 {card.name}</span>
              <span className="money-mask text-[11px] text-slate-500 tabular-nums shrink-0">Nợ {formatVNDShort(card.currentBalance)}</span>
            </button>
            {limit > 0 ? (
              <>
                <div className="flex justify-between text-[10.5px] tabular-nums text-slate-500">
                  <span className="truncate">Trần {cycleLabel(cyc)}</span>
                  <span className={`font-bold ${lv === 'over' ? 'text-rose-600' : lv === 'near' ? 'text-amber-600' : 'text-green-600'}`}>{pct}%</span>
                </div>
                <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full ${lv === 'over' ? 'bg-rose-500' : lv === 'near' ? 'bg-amber-500' : 'bg-green-500'}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
                </div>
                <p className="money-mask text-[10.5px] text-slate-500 tabular-nums">
                  Đã quẹt {formatVNDShort(cyc.spent)} / {formatVNDShort(limit)}
                </p>
              </>
            ) : (
              <p className="text-[10.5px] text-slate-400">Chưa đặt trần quẹt</p>
            )}
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
              <span className={`text-[10.5px] tabular-nums ${due && stmt.daysUntilDue <= 3 ? 'text-rose-600 font-bold' : 'text-slate-500'}`}>
                {due ? (
                  <>
                    Sao kê <span className="money-mask font-bold">{formatVNDShort(stmt.remainingDue)}</span> · hạn {stmt.dueDateShort}
                  </>
                ) : (
                  'Không có sao kê cần trả'
                )}
              </span>
              {due && onPayCard && (
                <button type="button" onClick={() => onPayCard(card.id)} className="min-h-[28px] px-2.5 rounded-lg bg-emerald-600 text-white text-[10.5px] font-bold shrink-0 cursor-pointer">
                  Trả
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
