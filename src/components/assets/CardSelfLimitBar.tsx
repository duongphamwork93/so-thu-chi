import React, { useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { formatVND } from '../../utils/formatters';
import { formatCurrencyInput, parseCurrencyInput } from '../../utils/numberFormatters';
import { selfLimitLevel } from '../../utils/cardSelfLimit';

/** Trần quẹt thẻ tự giới hạn theo KỲ SAO KÊ: thanh tiến độ 3 mức + sửa nhanh số trần. */
export const CardSelfLimitBar: React.FC<{
  cardName: string;
  spent: number;
  limit: number;
  monthLabel: string;
  onSave: (limit: number) => void; // 0 = tắt giới hạn
}> = ({ cardName, spent, limit, monthLabel, onSave }) => {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState('');
  const lv = selfLimitLevel(spent, limit);
  const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;

  const start = (e: React.MouseEvent) => {
    e.stopPropagation();
    setVal(limit > 0 ? formatCurrencyInput(limit) : '');
    setEditing(true);
  };
  const save = () => {
    onSave(parseCurrencyInput(val) || 0);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-1.5" onClick={e => e.stopPropagation()}>
        <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-200">Trần quẹt mỗi kỳ sao kê cho {cardName} (để trống = tắt)</p>
        <div className="flex items-center gap-1.5">
          <input
            autoFocus
            inputMode="numeric"
            value={val}
            onChange={e => setVal(formatCurrencyInput(e.target.value))}
            onKeyDown={e => e.key === 'Enter' && save()}
            placeholder="VD: 5.000.000"
            className="min-w-0 flex-1 min-h-[36px] px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-sm font-bold tabular-nums"
            aria-label={`Trần quẹt kỳ ${cardName}`}
          />
          <button type="button" onClick={() => setEditing(false)} className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center cursor-pointer" aria-label="Huỷ">
            <X size={15} />
          </button>
          <button type="button" onClick={save} className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center cursor-pointer" aria-label="Lưu trần">
            <Check size={15} />
          </button>
        </div>
      </div>
    );
  }

  if (limit <= 0) {
    return (
      <button type="button" onClick={start} className="w-full text-left text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold hover:underline cursor-pointer">
        + Đặt trần quẹt mỗi kỳ sao kê cho thẻ này
      </button>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-xs mb-1">
        <span className="text-slate-500 min-w-0">
          Trần quẹt {monthLabel}: Đã quẹt{' '}
          <strong className="money-mask text-slate-800 dark:text-slate-100">{formatVND(spent)}</strong> /{' '}
          <button
            type="button"
            onClick={start}
            className="inline-flex items-center gap-0.5 font-bold text-slate-700 dark:text-slate-200 underline decoration-dotted underline-offset-2 cursor-pointer"
            title="Sửa trần quẹt kỳ sao kê"
          >
            <span className="money-mask">{formatVND(limit)}</span>
            <Pencil size={11} className="text-emerald-600" />
          </button>
        </span>
        <span className={`font-bold shrink-0 ${lv === 'over' ? 'text-rose-600' : lv === 'near' ? 'text-amber-600' : 'text-green-600'}`}>{pct}%</span>
      </div>
      <div className="h-2.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${lv === 'over' ? 'bg-rose-500' : lv === 'near' ? 'bg-amber-500' : 'bg-green-500'}`}
          style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
        />
      </div>
      <p className="text-[11px] mt-1 font-semibold">
        {lv === 'over' ? (
          <span className="money-mask text-rose-600">🚨 Vượt trần tự giới hạn (+{formatVND(spent - limit)})</span>
        ) : lv === 'near' ? (
          <span className="money-mask text-amber-600">⚠️ Sắp chạm trần kỳ sao kê · còn {formatVND(limit - spent)}</span>
        ) : (
          <span className="money-mask text-green-600 dark:text-green-400">Còn được quẹt {formatVND(limit - spent)}</span>
        )}
      </p>
      <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">
        Tính giống ngân hàng: mọi khoản quẹt trong kỳ (cả đồ mua hộ), đã trừ hoàn tiền & cashback về thẻ — kỳ đã chốt bằng đúng số sao kê.
      </p>
    </div>
  );
};
