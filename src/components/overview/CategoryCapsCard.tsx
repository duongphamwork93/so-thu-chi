import React, { useMemo, useState } from 'react';
import { useReportRecords } from '../../hooks/useReportRecords';
import { Check, ChevronDown, Gauge, Pencil, Sparkles, X } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { CategoryCap } from '../../types/plus';
import { spendingByCap, suggestCaps } from '../../utils/categoryCaps';
import { incompleteDataFrom } from '../../utils/ledgerMath';
import { formatVND, formatVNDShort, getTodayDateString } from '../../utils/formatters';
import { formatCurrencyInput, parseCurrencyInput } from '../../utils/numberFormatters';
import { showToast } from '../../utils/toast';
import { CapTransactionsSheet } from './CapTransactionsSheet';

const prevMonthKey = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

const tone = (pct: number) => (pct >= 100 ? 'over' : pct >= 80 ? 'near' : 'ok');
const BAR: Record<string, string> = { ok: 'bg-green-500', near: 'bg-amber-500', over: 'bg-rose-500' };
const TXT: Record<string, string> = { ok: 'text-green-600 dark:text-green-400', near: 'text-amber-600', over: 'text-rose-600' };

/** "TRẦN CHI TIÊU THEO NHÓM": đã chi / còn được tiêu từng nhóm + gợi ý tối ưu từ tháng trước. */
export const CategoryCapsCard: React.FC = () => {
  const { data, categoryMap } = useFinance();
  const { plus, updatePlus, periodRange, getRangeForMonth } = usePlus();
  const reportRecords = useReportRecords();
  const caps = plus.categoryCaps;
  const [editId, setEditId] = useState<string | null>(null);
  const [editVal, setEditVal] = useState('');
  const [showSuggest, setShowSuggest] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  // Cả hai nhóm mặc định thu gọn cho trang Tổng quan ngắn; bấm để mở
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({ flex: false, ess: false });

  const spent = useMemo(
    () => spendingByCap(caps, reportRecords, categoryMap, periodRange.start, periodRange.end),
    [caps, reportRecords, categoryMap, periodRange.start, periodRange.end]
  );

  // Gợi ý tối ưu dựa trên tháng liền trước (theo ngày hôm nay)
  const thisMonth = getTodayDateString().slice(0, 7);
  const prevKey = prevMonthKey(thisMonth);
  const prevRange = getRangeForMonth(prevKey);
  const prevSpent = useMemo(
    () => spendingByCap(caps, reportRecords, categoryMap, prevRange.start, prevRange.end),
    [caps, reportRecords, categoryMap, prevRange.start, prevRange.end]
  );
  const prevHasData = Object.values(prevSpent).some(v => v > 0);
  // Tháng trước có tài khoản/thẻ mới bắt đầu ghi giữa tháng → số liệu thiếu, không dùng làm chuẩn để đặt trần
  const prevIncompleteFrom = incompleteDataFrom(plus.openings, prevRange.start, prevRange.end);
  const income = plus.monthlyIncome || 48_000_000;
  const spendLimit = data.settings.budget > 0 ? data.settings.budget : Math.round(income * 0.65);
  const savePct = Math.max(0, Math.round((1 - spendLimit / income) * 100));
  const suggestion = useMemo(() => suggestCaps(caps, prevSpent, spendLimit), [caps, prevSpent, spendLimit]);
  const changed = suggestion.rows.some(r => r.amount !== r.old);
  // Chỉ hiện gợi ý khi bạn bấm nút — không bao giờ tự mở hay tự ghi đè trần
  const suggestOpen = showSuggest;

  const totalCap = caps.reduce((s, c) => s + c.amount, 0);
  const totalSpent = caps.reduce((s, c) => s + (spent[c.id] || 0), 0);
  const totalPct = totalCap > 0 ? Math.round((totalSpent / totalCap) * 100) : 0;

  const saveCap = (id: string) => {
    const v = parseCurrencyInput(editVal);
    updatePlus(prev => ({ categoryCaps: prev.categoryCaps.map(c => (c.id === id ? { ...c, amount: Math.max(0, v) } : c)) }));
    setEditId(null);
  };

  const applySuggestion = () => {
    const map = new Map(suggestion.rows.map(r => [r.id, r.amount]));
    updatePlus(prev => ({
      categoryCaps: prev.categoryCaps.map(c => ({ ...c, amount: map.get(c.id) ?? c.amount })),
      categoryCapsReviewedMonth: thisMonth,
    }));
    setShowSuggest(false);
    showToast('success', 'Đã áp dụng trần mới cho tháng này', `Tổng trần ${formatVND(suggestion.total)}`);
  };
  const keep = () => {
    updatePlus({ categoryCapsReviewedMonth: thisMonth });
    setShowSuggest(false);
  };

  const row = (c: CategoryCap) => {
    const s = spent[c.id] || 0;
    const pct = c.amount > 0 ? Math.round((s / c.amount) * 100) : s > 0 ? 100 : 0;
    const t = tone(pct);
    const left = c.amount - s;
    return (
      <li
        key={c.id}
        onClick={() => editId !== c.id && setDetailId(c.id)}
        role="button"
        tabIndex={0}
        onKeyDown={e => e.key === 'Enter' && e.target === e.currentTarget && setDetailId(c.id)}
        title="Bấm để xem các giao dịch thực tế"
        aria-label={`Xem giao dịch nhóm ${c.name}`}
        className="px-3 py-2 space-y-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer hover:border-emerald-300 dark:hover:border-emerald-800 transition-colors"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[12.5px] font-bold text-slate-800 dark:text-slate-100 leading-snug">
              {c.name}
              {c.fixed && <span className="ml-1 text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">cố định</span>}
            </p>
            {editId === c.id ? (
              <div className="flex items-center gap-1 mt-1" onClick={e => e.stopPropagation()}>
                <input
                  autoFocus
                  inputMode="numeric"
                  value={editVal}
                  onChange={e => setEditVal(formatCurrencyInput(e.target.value))}
                  onKeyDown={e => e.key === 'Enter' && saveCap(c.id)}
                  className="w-32 min-h-[32px] px-2 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-xs font-bold tabular-nums"
                  aria-label={`Trần ${c.name}`}
                />
                <button type="button" onClick={() => setEditId(null)} className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center cursor-pointer" aria-label="Huỷ">
                  <X size={14} />
                </button>
                <button type="button" onClick={() => saveCap(c.id)} className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center cursor-pointer" aria-label="Lưu">
                  <Check size={14} />
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 tabular-nums">
                Đã chi <span className="money-mask font-semibold text-slate-700 dark:text-slate-200">{formatVND(s)}</span> /{' '}
                <button
                  type="button"
                  onClick={e => {
                    e.stopPropagation();
                    setEditId(c.id);
                    setEditVal(formatCurrencyInput(c.amount));
                  }}
                  className="inline-flex items-center gap-0.5 font-bold text-slate-700 dark:text-slate-200 underline decoration-dotted underline-offset-2 cursor-pointer"
                  title="Sửa trần nhóm"
                >
                  <span className="money-mask">{formatVND(c.amount)}</span>
                  <Pencil size={10} className="text-emerald-600" />
                </button>
              </p>
            )}
          </div>
          <div className="text-right shrink-0">
            <p className={`money-mask text-[13px] font-black tabular-nums ${TXT[t]}`}>
              {left >= 0 ? formatVND(left) : `−${formatVND(-left)}`}
            </p>
            <p className={`text-[10px] font-semibold ${TXT[t]}`}>{left >= 0 ? 'còn được tiêu' : 'vượt trần'}</p>
          </div>
        </div>
        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
          <div className={`h-full rounded-full ${BAR[t]}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
        </div>
      </li>
    );
  };

  return (
    <section className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <Gauge size={18} className="text-emerald-600 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">Trần chi tiêu theo nhóm</h3>
            <p className="text-[11px] text-slate-500">
              {periodRange.label} ({periodRange.rangeLabel}) · bấm số trần để sửa
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowSuggest(v => !v)}
          className="min-h-[36px] px-2.5 rounded-xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
        >
          <Sparkles size={13} /> Tối ưu theo tháng trước
        </button>
      </div>

      {/* Tổng */}
      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs text-slate-600 dark:text-slate-300">
            Đã chi <strong className="money-mask">{formatVND(totalSpent)}</strong> / <span className="money-mask">{formatVND(totalCap)}</span>
          </span>
          <span className={`money-mask text-sm font-black tabular-nums ${TXT[tone(totalPct)]}`}>
            {totalCap - totalSpent >= 0 ? `Còn ${formatVNDShort(totalCap - totalSpent)}` : `Vượt ${formatVNDShort(totalSpent - totalCap)}`}
          </span>
        </div>
        <div className="h-2 mt-1.5 w-full bg-slate-200/70 dark:bg-slate-700 rounded-full overflow-hidden">
          <div className={`h-full rounded-full ${BAR[tone(totalPct)]}`} style={{ width: `${Math.max(0, Math.min(100, totalPct))}%` }} />
        </div>
        <p className="text-[10.5px] text-slate-400 mt-1">
          Tổng trần ≤ ngân sách chi <span className="money-mask">{formatVND(spendLimit)}</span> để giữ {savePct}% tiết kiệm. Không tính trả nợ thẻ, mua hộ, khoản "không tính báo cáo".
        </p>
        {data.settings.budget > 0 && totalCap !== spendLimit && (
          <p className={`text-[11px] mt-1 font-semibold ${totalCap > spendLimit ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-300'}`}>
            {totalCap > spendLimit ? (
              <>
                ⚠️ Tổng trần nhóm vượt ngân sách chi{' '}
                <span className="money-mask">{formatVNDShort(totalCap - spendLimit)}</span> — hạ trần vài nhóm cho khớp.
              </>
            ) : (
              <>
                Chưa phân bổ vào nhóm nào: <span className="money-mask">{formatVND(spendLimit - totalCap)}</span> (ngân sách chi{' '}
                <span className="money-mask">{formatVNDShort(spendLimit)}</span> − tổng trần <span className="money-mask">{formatVNDShort(totalCap)}</span>)
              </>
            )}
          </p>
        )}
      </div>

      {/* Gợi ý tối ưu */}
      {suggestOpen && (
        <div className="rounded-2xl border border-violet-200 dark:border-violet-800 bg-violet-50/60 dark:bg-violet-950/30 p-3 space-y-2">
          <p className="text-xs font-bold text-violet-900 dark:text-violet-200">
            ✨ Đề xuất trần tháng {thisMonth.slice(5)}/{thisMonth.slice(0, 4)} từ thực chi {prevRange.label}
          </p>
          {!prevHasData ? (
            <p className="text-[11px] text-slate-500">Tháng trước chưa có khoản chi nào để phân tích.</p>
          ) : (
            <>
              {prevIncompleteFrom && (
                <p className="px-2.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-200 leading-snug">
                  ⚠️ {prevRange.label} dữ liệu chưa đủ: có tài khoản/thẻ chỉ ghi sổ từ {prevIncompleteFrom.slice(8, 10)}/{prevIncompleteFrom.slice(5, 7)}, nên thực chi
                  tháng đó thấp hơn thật. Không dùng làm chuẩn: bảng dưới chỉ để tham khảo, nút Áp dụng bị khoá. Đặt trần bằng tay, hoặc chờ hết
                  tháng này để có một tháng đủ dữ liệu.
                </p>
              )}
              <ul className="rounded-xl bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
                {suggestion.rows.map(r => (
                  <li key={r.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                    <span className="min-w-0 truncate text-slate-700 dark:text-slate-200">
                      {r.name}
                      <span className="text-slate-400">
                        {r.skipped ? ' · chưa có dữ liệu, giữ nguyên' : ` · thực chi ${formatVNDShort(r.actual)}`}
                      </span>
                    </span>
                    <span className="money-mask tabular-nums shrink-0">
                      <span className="text-slate-400">{formatVNDShort(r.old)}</span> →{' '}
                      <strong className={r.amount > r.old ? 'text-rose-600' : r.amount < r.old ? 'text-green-600' : 'text-slate-700 dark:text-slate-200'}>
                        {formatVNDShort(r.amount)}
                      </strong>
                    </span>
                  </li>
                ))}
                <li className="flex items-center justify-between gap-2 px-2.5 py-1.5 font-extrabold">
                  <span>Tổng trần</span>
                  <span className="money-mask tabular-nums">
                    {formatVNDShort(totalCap)} → {formatVNDShort(suggestion.total)}
                  </span>
                </li>
              </ul>
              <p className="text-[10.5px] text-slate-500 leading-snug">
                Nhóm linh hoạt = 70% trần cũ + 30% thực chi (làm tròn 100k). Khoản cố định và nhóm tháng trước chưa ghi chi tiêu giữ nguyên.
                Trần chỉ đổi khi bạn bấm "Áp dụng".
                {suggestion.trimmed && ' Tổng vượt ngân sách chi nên đã cắt bớt tỷ lệ thuận ở các nhóm Linh hoạt.'}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={keep} className="min-h-[38px] rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer">
                  Giữ nguyên
                </button>
                <button
                  type="button"
                  onClick={applySuggestion}
                  disabled={!changed || Boolean(prevIncompleteFrom)}
                  className="min-h-[38px] rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                >
                  Áp dụng cho tháng này
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {[
        { key: 'flex', title: 'Linh hoạt', list: caps.filter(c => c.cuttable), badge: 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300' },
        { key: 'ess', title: 'Thiết yếu', list: caps.filter(c => !c.cuttable), badge: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300' },
      ]
        .filter(g => g.list.length > 0)
        .map(g => {
          const cap = g.list.reduce((s2, c) => s2 + c.amount, 0);
          const used = g.list.reduce((s2, c) => s2 + (spent[c.id] || 0), 0);
          const pct = cap > 0 ? Math.round((used / cap) * 100) : 0;
          const open = Boolean(openGroups[g.key]);
          return (
            <div key={g.key} className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30">
              <button
                type="button"
                onClick={() => setOpenGroups(o => ({ ...o, [g.key]: !o[g.key] }))}
                className="w-full px-3 py-2.5 flex items-center gap-2 text-left cursor-pointer"
                aria-expanded={open}
              >
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full shrink-0 ${g.badge}`}>
                  {g.title} · {g.list.length}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="h-1.5 w-full bg-slate-200/80 dark:bg-slate-700 rounded-full overflow-hidden">
                    <div className={`h-full rounded-full ${BAR[tone(pct)]}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
                  </div>
                </div>
                <span className="money-mask text-[11px] text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                  {formatVNDShort(used)} / {formatVNDShort(cap)}
                </span>
                <ChevronDown size={16} className={`text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
              </button>
              {open && <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 px-2 pb-2">{g.list.map(row)}</ul>}
            </div>
          );
        })}
      <CapTransactionsSheet
        cap={caps.find(c => c.id === detailId) || null}
        caps={caps}
        start={periodRange.start}
        end={periodRange.end}
        periodLabel={`${periodRange.label} (${periodRange.rangeLabel})`}
        onClose={() => setDetailId(null)}
      />
    </section>
  );
};
