import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Check, Settings2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { computeIncomeBuffer, defaultBufferAccountId, estimateDailyEssential, WaterfallStep } from '../../utils/incomeBuffer';
import { formatVND, getTodayDateString } from '../../utils/formatters';
import { formatCurrencyInput, parseCurrencyInput } from '../../utils/numberFormatters';
import { BottomSheet, inputClass, labelClass } from '../ui/BottomSheet';
import { IncomeBufferSettings } from '../../types/plus';

const dm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

const TAG_STYLE: Record<WaterfallStep['tone'], string> = {
  urgent: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  soon: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  locked: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
};

interface IncomeBufferCardProps {
  onOpenRecurring?: () => void;
  /** Mở form thanh toán thẻ: từ ví vùng đệm → thẻ */
  onPayCard?: (cardId: string, fromAccountId?: string) => void;
}

/** Thẻ "Vùng đệm chờ lương giữa tháng" dạng Kế hoạch Thanh toán Ưu tiên (waterfall). */
export const IncomeBufferCard: React.FC<IncomeBufferCardProps> = ({ onOpenRecurring, onPayCard }) => {
  const { data, categoryMap } = useFinance();
  const { plus, updatePlus } = usePlus();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const todayStr = getTodayDateString();

  const st = useMemo(() => computeIncomeBuffer({ data, plus, categoryMap, todayStr }), [data, plus, categoryMap, todayStr]);

  if (!st.active) return null;
  const livingShort = st.livingLeft < 0;
  const belowNorm = !livingShort && st.livingPerDay < st.dailyEssential;
  const stepTitles: Record<number, string> = {
    1: 'Bước 1 · Thẻ đến hạn sớm nhất',
    2: 'Bước 2 · Thẻ tiếp theo (trả sớm, tránh dồn ngày học phí)',
    3: `Bước 3 · Khoản cố định trước ngày ${plus.buffer.midIncomeToDay}`,
  };

  return (
    <div
      className={`rounded-3xl p-4 sm:p-5 border shadow-sm space-y-3 ${
        st.shortfall === 0
          ? 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800'
          : 'bg-rose-50/60 dark:bg-rose-950/20 border-rose-300 dark:border-rose-800'
      }`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          {st.shortfall === 0 ? (
            <ShieldCheck size={18} className="text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <ShieldAlert size={18} className="text-rose-600 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Vùng Đệm Chờ Lương Giữa Tháng
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Kế hoạch thanh toán ưu tiên đến hết <strong>{dm(st.bufferEnd)}</strong> ({st.days} ngày) · lương giữa tháng về{' '}
              {dm(st.midIncomeFrom)}–{dm(st.bufferEnd)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setIsSettingsOpen(true)}
          className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
          aria-label="Thiết lập vùng đệm"
        >
          <Settings2 size={17} />
        </button>
      </div>

      {/* Số dư khởi điểm */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 min-w-0 truncate">
          Đang có trong {st.accountName}
        </span>
        <strong className="money-mask text-sm font-black text-slate-900 dark:text-white tabular-nums shrink-0">
          {formatVND(st.accountBalance)}
        </strong>
      </div>

      {/* Bước 1–3 */}
      {st.waterfall.length > 0 && (
        <ol className="space-y-2">
          {st.waterfall.map((w, i) => {
            const showTitle = i === 0 || st.waterfall[i - 1].step !== w.step;
            return (
              <li key={`${w.kind}_${w.label}_${w.date}`} className="space-y-1">
                {showTitle && (
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-0.5 pt-0.5">{stepTitles[w.step]}</p>
                )}
                <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug break-words">
                        {w.kind === 'card' ? '💳' : '📌'} {w.label}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${TAG_STYLE[w.tone]}`}>{w.tag}</span>
                        <span className="text-[11px] text-slate-500">Hạn {dm(w.date)}</span>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span className="money-mask text-sm font-extrabold text-slate-900 dark:text-white tabular-nums">
                        {formatVND(w.amount)}
                      </span>
                      {w.kind === 'card' && w.cardId && onPayCard && (
                        <button
                          type="button"
                          onClick={() => onPayCard(w.cardId!, st.accountId)}
                          className="min-h-[32px] px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold active:scale-95 transition-all cursor-pointer"
                        >
                          Thanh toán
                        </button>
                      )}
                    </div>
                  </div>
                  <p className={`text-[11px] mt-1.5 tabular-nums ${w.balanceAfter < 0 ? 'text-rose-600 font-semibold' : 'text-slate-400'}`}>
                    Còn lại trong ví sau khoản này: <span className="money-mask">{formatVND(w.balanceAfter)}</span>
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {st.fixedItems.length === 0 && onOpenRecurring && (
        <button
          type="button"
          onClick={onOpenRecurring}
          className="w-full min-h-[40px] rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <CalendarClock size={14} /> Thêm khoản cố định trước ngày {plus.buffer.midIncomeToDay} (VD: Học phí ngày 10)
        </button>
      )}

      {/* Bước 4 */}
      <div className="space-y-1">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-0.5">
          Bước 4 · Sinh hoạt đến hết {dm(st.bufferEnd)}
        </p>
        {livingShort ? (
          <div role="alert" className="p-3 rounded-2xl bg-rose-100 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-bold leading-snug">
            Thiếu <span className="money-mask">{formatVND(-st.livingLeft)}</span> — Cần thu hồi ngay khoản mua hộ Shopee hoặc chuyển thêm
            tiền vào {st.accountName}, tuyệt đối không rút tiết kiệm.
          </div>
        ) : (
          <div
            className={`p-3 rounded-2xl border ${
              belowNorm
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800'
            }`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="text-xs text-slate-600 dark:text-slate-300">Ngân sách sinh hoạt thực tế còn lại</span>
              <strong className="money-mask text-sm font-black tabular-nums text-slate-900 dark:text-white">
                {formatVND(st.livingLeft)}
              </strong>
            </div>
            <p className={`text-xs font-bold mt-0.5 ${belowNorm ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-300'}`}>
              = <span className="money-mask">{formatVND(st.livingPerDay)}</span>/ngày trong {st.days} ngày
              {belowNorm ? (
                <> · thấp hơn định mức <span className="money-mask">{formatVND(st.dailyEssential)}</span>/ngày</>
              ) : (
                <> · đủ định mức <span className="money-mask">{formatVND(st.dailyEssential)}</span>/ngày</>
              )}
            </p>
          </div>
        )}
      </div>

      <BufferSettingsSheet
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onSave={patch => updatePlus({ buffer: { ...plus.buffer, ...patch } })}
      />
    </div>
  );
};

const BufferSettingsSheet: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onSave: (patch: Partial<IncomeBufferSettings>) => void;
}> = ({ isOpen, onClose, onSave }) => {
  const { data, categoryMap } = useFinance();
  const { plus } = usePlus();
  const [accountId, setAccountId] = useState('');
  const [cardIds, setCardIds] = useState<string[]>([]);
  const [fromDay, setFromDay] = useState('10');
  const [toDay, setToDay] = useState('12');
  const [startDay, setStartDay] = useState('25');
  const [dailyStr, setDailyStr] = useState('');
  const estimate = estimateDailyEssential(data, categoryMap, getTodayDateString(), plus.monthlyIncome);

  useEffect(() => {
    if (!isOpen) return;
    setAccountId(plus.buffer.accountId || defaultBufferAccountId(data) || '');
    setCardIds(plus.buffer.cardIds ?? data.cards.map(c => c.id));
    setFromDay(String(plus.buffer.midIncomeFromDay));
    setToDay(String(plus.buffer.midIncomeToDay));
    setStartDay(String(plus.buffer.startDay));
    setDailyStr(formatCurrencyInput(plus.buffer.dailyEssential || 300_000));
  }, [isOpen]);

  const save = () => {
    const f = Math.min(28, Math.max(1, Number(fromDay) || 10));
    const t = Math.min(28, Math.max(f, Number(toDay) || 12));
    onSave({
      accountId: accountId || undefined,
      cardIds,
      midIncomeFromDay: f,
      midIncomeToDay: t,
      startDay: Math.min(31, Math.max(t + 1, Number(startDay) || 25)),
      dailyEssential: parseCurrencyInput(dailyStr) || 300_000,
    });
    onClose();
  };

  const accName = data.accts.find(a => a.id === accountId)?.name || 'ví này';

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Thiết lập vùng đệm"
      subtitle="Kế hoạch thanh toán ưu tiên đến ngày lương giữa tháng về"
      footer={
        <button
          type="button"
          onClick={save}
          className="w-full min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Check size={16} /> Lưu thiết lập
        </button>
      }
    >
      <div>
        <label className={labelClass}>Ví / tài khoản giữ vùng đệm</label>
        <select className={inputClass} value={accountId} onChange={e => setAccountId(e.target.value)}>
          {data.accts.map(a => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>

      {data.cards.length > 0 && (
        <div>
          <label className={labelClass}>Thẻ tín dụng thanh toán bằng {accName}</label>
          <div className="space-y-1.5">
            {data.cards.map(c => {
              const on = cardIds.includes(c.id);
              return (
                <label
                  key={c.id}
                  className={`min-h-[48px] px-3 rounded-2xl border flex items-center justify-between gap-2 cursor-pointer ${
                    on ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40' : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">💳 {c.name}</span>
                  <input
                    type="checkbox"
                    className="w-5 h-5 accent-emerald-600"
                    checked={on}
                    onChange={e => setCardIds(prev => (e.target.checked ? [...prev, c.id] : prev.filter(x => x !== c.id)))}
                  />
                </label>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-400 mt-1">Bỏ chọn thẻ không trả bằng ví này (VD: thẻ trả bằng tài khoản khác).</p>
        </div>
      )}

      <div>
        <label className={labelClass}>Định mức sinh hoạt thực tế mỗi ngày (₫)</label>
        <input
          className={inputClass}
          inputMode="numeric"
          value={dailyStr}
          onChange={e => setDailyStr(formatCurrencyInput(e.target.value))}
          placeholder="300.000"
        />
        <p className="text-[11px] text-slate-400 mt-1">
          Tham khảo: chi NEC lắt nhắt 60 ngày qua ≈ {formatVND(estimate)}/ngày (đã bỏ khoản cố định & trên 3 triệu).
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={labelClass}>Lương giữa tháng về sớm nhất</label>
          <input className={inputClass} inputMode="numeric" value={fromDay} onChange={e => setFromDay(e.target.value)} />
        </div>
        <div>
          <label className={labelClass}>…muộn nhất (ngày)</label>
          <input className={inputClass} inputMode="numeric" value={toDay} onChange={e => setToDay(e.target.value)} />
        </div>
      </div>
      <div>
        <label className={labelClass}>Bắt đầu theo dõi từ ngày (quanh kỳ lương cuối tháng)</label>
        <input className={inputClass} inputMode="numeric" value={startDay} onChange={e => setStartDay(e.target.value)} />
      </div>
      <p className="text-[11px] text-slate-500">
        Khoản cố định (học phí, can thiệp…) lấy từ <strong>Khoản chi định kỳ</strong> đang bật, có ngày trừ trước ngày muộn nhất.
      </p>
    </BottomSheet>
  );
};
