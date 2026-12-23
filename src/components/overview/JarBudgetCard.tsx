import React, { useMemo, useState } from 'react';
import { useReportRecords } from '../../hooks/useReportRecords';
import { Gauge, HandCoins, Layers, PiggyBank, SlidersHorizontal } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { computeJarStatuses, DEFAULT_JARS, JAR_META, JAR_ORDER, suggestJarRebalance } from '../../utils/jars';
import { showToast } from '../../utils/toast';
import { formatVND, formatVNDShort, getTodayDateString } from '../../utils/formatters';
import { diffDays, latestPaydayDate } from '../../utils/period';
import { periodTotals } from '../../utils/ledgerMath';
import { CloseoutModal } from '../modals/CloseoutModal';
import { JarSettingsModal } from '../modals/JarSettingsModal';
import { PaydayChecklistModal, paydayDoneKey } from '../modals/PaydayChecklistModal';

interface JarBudgetCardProps {
  onOpenJarReport?: () => void;
}

export const JarBudgetCard: React.FC<JarBudgetCardProps> = ({ onOpenJarReport }) => {
  const { data, categoryMap, updateSettings } = useFinance();
  const { plus, periodRange, paydayPlans } = usePlus();
  const reportRecords = useReportRecords();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPaydayOpen, setIsPaydayOpen] = useState(false);

  const todayStr = getTodayDateString();
  const jars = useMemo(
    () =>
      computeJarStatuses({
        records: reportRecords,
        range: periodRange,
        todayStr,
        jarTargets: data.settings.jarTargets || DEFAULT_JARS,
        monthlyIncome: plus.monthlyIncome,
        categoryMap,
        cashbackToNec: plus.cashbackToNec,
      }),
    [reportRecords, periodRange, todayStr, data.settings.jarTargets, plus.monthlyIncome, categoryMap, plus.cashbackToNec]
  );

  // Kỳ lương vừa diễn ra trong 5 ngày gần đây mà còn khoản chưa tick → nhắc nhở
  const pendingPayday = useMemo(() => {
    for (const plan of paydayPlans) {
      const pd = latestPaydayDate(plan.day, todayStr);
      const daysSince = Math.round((Date.parse(todayStr) - Date.parse(pd)) / 86_400_000);
      if (daysSince > 5) continue;
      const left = plan.items.filter(it => !plus.paydayDone[paydayDoneKey(plan.id, it.id, pd)]);
      if (left.length > 0) {
        return { plan, left: left.length, amount: left.reduce((s, it) => s + it.amount, 0) };
      }
    }
    return null;
  }, [paydayPlans, plus.paydayDone, todayStr]);

  const [isCloseoutOpen, setIsCloseoutOpen] = useState(false);

  // Burn-rate: (ngân sách NEC+PLAY+EDUC − đã chi) / số ngày còn lại của kỳ (tính cả hôm nay)
  const burn = useMemo(() => {
    if (todayStr < periodRange.start || todayStr > periodRange.end) return null;
    const consumption = jars.filter(j => j.key === 'nec' || j.key === 'play' || j.key === 'educ');
    const budget = consumption.reduce((s, j) => s + j.budget, 0);
    const spent = consumption.reduce((s, j) => s + j.spent, 0);
    const daysLeft = Math.max(1, diffDays(todayStr, periodRange.end) + 1);
    const usedPct = budget > 0 ? (spent / budget) * 100 : 0;
    return {
      perDay: Math.floor((budget - spent) / daysLeft / 1000) * 1000,
      daysLeft,
      fast: usedPct > (jars[0]?.elapsedPct ?? 0),
    };
  }, [jars, todayStr, periodRange]);

  // Mức gốc = "Ngân sách chi" (Cài đặt). Hũ chỉ là cách chia; khi ngân sách tổng đã vượt thì KHÔNG gợi ý tiêu thêm.
  const budgetBase = data.settings.budget || 0;
  const periodSpend = useMemo(
    () => periodTotals(reportRecords, periodRange.start, periodRange.end, categoryMap).spend,
    [reportRecords, periodRange.start, periodRange.end, categoryMap]
  );
  const overallLeft = budgetBase - periodSpend;
  const overBudget = budgetBase > 0 && overallLeft < 0;
  const safePerDay = burn
    ? budgetBase > 0
      ? Math.min(burn.perDay, Math.floor(overallLeft / burn.daysLeft / 1000) * 1000)
      : burn.perDay
    : 0;
  // Tổng hũ CHI TIÊU (không gồm hũ tiết kiệm LTS / tự do tài chính FFA) so với mức gốc
  const spendJarBudget = jars.filter(j => j.key !== 'lts' && j.key !== 'ffa').reduce((s, j) => s + j.budget, 0);
  const jarGap = budgetBase > 0 ? spendJarBudget - budgetBase : 0;

  const variable = jars.filter(j => j.isVariable);
  const variableRemaining = variable.reduce((s, j) => s + j.remaining, 0);
  // Số "còn được tiêu" phải khớp Ngân sách chi tổng: hũ còn tiền nhưng ngân sách chi đã hết thì cũng không tiêu thêm được
  const spendableLeft = budgetBase > 0 ? Math.min(variableRemaining, overallLeft) : variableRemaining;
  const rebalance = useMemo(
    () => (jarGap !== 0 ? suggestJarRebalance(data.settings.jarTargets || DEFAULT_JARS, plus.monthlyIncome, budgetBase) : null),
    [jarGap, data.settings.jarTargets, plus.monthlyIncome, budgetBase]
  );
  const rebalanceChanged =
    rebalance && JAR_ORDER.some(k => rebalance.targets[k] !== (data.settings.jarTargets || DEFAULT_JARS)[k]);

  return (
    <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Layers size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Ngân Sách 6 Hũ
            </h3>
            <p className="text-[11px] text-slate-400 truncate">
              {periodRange.label} ({periodRange.rangeLabel}) · Trần theo{' '}
              <span className="money-mask">{formatVNDShort(plus.monthlyIncome)}</span>/tháng
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setIsCloseoutOpen(true)}
          className="min-h-[36px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex items-center gap-1 shrink-0 active:scale-95 transition-all cursor-pointer"
          title="Gom tiền dư cuối kỳ vào Quỹ mục tiêu"
        >
          <PiggyBank size={14} />
          Chốt sổ cuối kỳ
        </button>
      </div>

      {/* Tốc độ tiêu tiền: hạn mức an toàn mỗi ngày — không vượt phần còn lại của Ngân sách chi tổng */}
      {burn && overBudget && (
        <div className="p-3 rounded-2xl border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          🚨 Ngân sách chi tổng đã vượt <strong className="money-mask">{formatVND(-overallLeft)}</strong> — không còn hạn mức tiêu thêm mỗi ngày.
          Chỉ chi khoản thật sự thiết yếu.
        </div>
      )}
      {burn && !overBudget && (
        <div
          className={`p-3 rounded-2xl border flex flex-wrap items-center justify-between gap-x-3 gap-y-1 ${
            safePerDay <= 0
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
              : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200/80 dark:border-emerald-900/60'
          }`}
        >
          <span className="text-xs text-slate-600 dark:text-slate-300">
            Hạn mức an toàn mỗi ngày (hũ NEC + PLAY + EDUC, không quá ngân sách chi còn lại · {burn.daysLeft} ngày):
          </span>
          <span className="flex items-center gap-1.5">
            <strong
              className={`money-mask text-sm font-black tabular-nums ${
                safePerDay <= 0 ? 'text-rose-600 dark:text-rose-400' : 'text-green-700 dark:text-green-300'
              }`}
            >
              {formatVND(Math.max(0, safePerDay))}/ngày
            </strong>
            {burn.fast && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[10px] font-bold whitespace-nowrap">
                Đang tiêu nhanh hơn kế hoạch
              </span>
            )}
          </span>
        </div>
      )}
      {jarGap !== 0 && (
        <div className="p-3 rounded-2xl border bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 space-y-2">
          <p className="text-[11px] text-amber-800 dark:text-amber-200 leading-snug">
            ⚠️ Tổng hũ chi tiêu <span className="money-mask font-bold">{formatVND(spendJarBudget)}</span>{' '}
            {jarGap > 0 ? 'lớn hơn' : 'nhỏ hơn'} Ngân sách chi <span className="money-mask font-bold">{formatVND(budgetBase)}</span> (lệch{' '}
            <span className="money-mask">{formatVND(Math.abs(jarGap))}</span>), vì % hũ tính trên thu nhập định mức{' '}
            <span className="money-mask">{formatVNDShort(plus.monthlyIncome)}</span>. Mức gốc là Ngân sách chi.
          </p>
          {rebalance && rebalanceChanged && (
            <>
              <p className="text-[11px] text-slate-700 dark:text-slate-200 leading-snug">
                Gợi ý cân lại %:{' '}
                {JAR_ORDER.filter(k => rebalance.targets[k] !== (data.settings.jarTargets || DEFAULT_JARS)[k])
                  .map(k => `${JAR_META[k].code} ${(data.settings.jarTargets || DEFAULT_JARS)[k]}→${rebalance.targets[k]}%`)
                  .join(' · ')}{' '}
                → tổng hũ chi <span className="money-mask font-bold">{formatVNDShort(rebalance.spendTotal)}</span>
                {rebalance.gap !== 0 && (
                  <>
                    {' '}(còn lệch <span className="money-mask">{formatVNDShort(Math.abs(rebalance.gap))}</span> vì % là số nguyên)
                  </>
                )}
                . Hũ Tiết kiệm dài hạn (LTS) nhận phần chênh để tổng vẫn 100%.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    updateSettings({ jarTargets: rebalance.targets });
                    showToast('success', 'Đã cân lại % 6 hũ', `Tổng hũ chi ${formatVND(rebalance.spendTotal)}`);
                  }}
                  className="min-h-[34px] px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer"
                >
                  Áp dụng % gợi ý
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateSettings({ budget: spendJarBudget });
                    showToast('success', 'Đã đổi Ngân sách chi', formatVND(spendJarBudget));
                  }}
                  className="min-h-[34px] px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer"
                >
                  Hoặc đặt ngân sách chi = <span className="money-mask">{formatVNDShort(spendJarBudget)}</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setIsSettingsOpen(true)}
          className="min-h-[44px] px-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
        >
          <SlidersHorizontal size={15} />
          <span>Thiết lập %</span>
        </button>
        <button
          type="button"
          onClick={() => setIsPaydayOpen(true)}
          className="relative min-h-[44px] px-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
        >
          <HandCoins size={15} />
          <span>Chia tiền lương</span>
          {pendingPayday && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center ring-2 ring-white dark:ring-slate-900">
              {pendingPayday.left}
            </span>
          )}
        </button>
      </div>

      {pendingPayday && (
        <button
          type="button"
          onClick={() => setIsPaydayOpen(true)}
          className="w-full text-left p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 cursor-pointer"
        >
          💰 Lương <strong>{pendingPayday.plan.name}</strong> đã về — còn {pendingPayday.left} khoản cần trích (
          <span className="money-mask font-bold">{formatVNDShort(pendingPayday.amount)}</span>). Chạm để làm ngay.
        </button>
      )}

      <div className="px-0.5 text-xs space-y-0.5">
        <div className="flex items-center justify-between">
          <span className="text-slate-500 dark:text-slate-400">Còn được tiêu (hũ NEC + PLAY):</span>
          <span
            className={`money-mask font-extrabold tabular-nums ${
              spendableLeft > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
            }`}
          >
            {formatVND(Math.max(0, spendableLeft))}
          </span>
        </div>
        {budgetBase > 0 && variableRemaining > 0 && overallLeft < variableRemaining && (
          <p className="text-[10.5px] text-slate-400 leading-snug">
            Hũ NEC + PLAY còn <span className="money-mask">{formatVNDShort(variableRemaining)}</span> nhưng Ngân sách chi tổng{' '}
            {overallLeft < 0 ? (
              <>
                đã vượt <span className="money-mask">{formatVNDShort(-overallLeft)}</span>
              </>
            ) : (
              <>
                chỉ còn <span className="money-mask">{formatVNDShort(overallLeft)}</span>
              </>
            )}{' '}
            nên lấy số nhỏ hơn.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {jars.map(j => {
          const over = j.remaining < 0;
          const barColor = over ? '#F43F5E' : j.usedPct >= 80 ? '#F59E0B' : j.color;
          return (
            <div key={j.key} className="p-2.5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="px-1.5 py-0.5 rounded-md text-[10px] font-black text-white shrink-0"
                    style={{ backgroundColor: j.color }}
                  >
                    {j.code}
                  </span>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{j.label}</span>
                  <span className="text-[10px] text-slate-400 shrink-0">{j.targetPct}%</span>
                  {j.isFast && (
                    <span title="Đang tiêu hơi nhanh" className="text-orange-600 shrink-0">
                      <Gauge size={12} />
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-bold text-slate-500 tabular-nums shrink-0">{j.usedPct}%</span>
              </div>

              <div className="relative h-2.5 mt-2 w-full bg-slate-200/80 dark:bg-slate-700/60 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${Math.max(0, Math.min(100, j.usedPct))}%`, backgroundColor: barColor }}
                />
                {j.isVariable && j.elapsedPct > 0 && j.elapsedPct < 100 && (
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-slate-900/50 dark:bg-white/70"
                    style={{ left: `${j.elapsedPct}%` }}
                    title={`Đã qua ${j.elapsedPct}% thời gian của kỳ`}
                  />
                )}
              </div>

              <div className="mt-1.5 text-[10.5px] tabular-nums leading-snug">
                <p className="text-slate-500 dark:text-slate-400 truncate">
                  Đã chi <span className="money-mask font-semibold text-slate-700 dark:text-slate-200">{formatVNDShort(j.spent)}</span>
                </p>
                <p className={`truncate ${over ? 'text-rose-500 font-bold' : 'text-green-700 dark:text-green-300'}`}>
                  {over ? (j.isVariable ? 'Vượt trần ' : 'Vượt ') : 'Còn '}
                  <strong className="money-mask">{formatVNDShort(Math.abs(j.remaining))}</strong>
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {onOpenJarReport && (
        <button
          type="button"
          onClick={onOpenJarReport}
          className="w-full text-center text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
        >
          Xem chi tiết từng khoản trong hũ ›
        </button>
      )}

      <JarSettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
      <PaydayChecklistModal isOpen={isPaydayOpen} onClose={() => setIsPaydayOpen(false)} />
      <CloseoutModal isOpen={isCloseoutOpen} onClose={() => setIsCloseoutOpen(false)} />
    </div>
  );
};
