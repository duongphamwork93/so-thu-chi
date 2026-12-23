import React from 'react';
import { AlertTriangle, CalendarCheck, HandCoins, HeartPulse, Layers, PiggyBank, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { AuditSnapshot } from '../../utils/financialAudit';
import { formatVND, formatVNDShort } from '../../utils/formatters';

export interface AuditAIResult {
  headline?: string;
  liquidity?: { verdict?: string };
  jars?: { verdict?: string; items?: Array<{ code: string; comment: string }> };
  issues?: { loansComment?: string; leaksComment?: string; otherFindings?: string[] };
  savingsGate?: { progress?: string; causes?: string[]; freeze?: string[] };
  actionPlan?: Array<{ title: string; detail: string; amount?: number; deadline?: string }>;
}

const LEVEL_STYLE = {
  safe: { box: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800', text: 'text-emerald-700 dark:text-emerald-300', label: 'An toàn', Icon: ShieldCheck },
  warning: { box: 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800', text: 'text-amber-700 dark:text-amber-300', label: 'Sát ngưỡng', Icon: AlertTriangle },
  danger: { box: 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800', text: 'text-rose-700 dark:text-rose-300', label: 'Nguy hiểm', Icon: ShieldAlert },
} as const;

const Card: React.FC<{ step: number; title: string; icon: React.ReactNode; children: React.ReactNode }> = ({ step, title, icon, children }) => (
  <section className="bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-3">
    <h4 className="flex items-center gap-2 text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
      <span className="w-7 h-7 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-xs font-black shrink-0">
        {step}
      </span>
      <span className="flex items-center gap-1.5 min-w-0">
        {icon}
        <span className="leading-snug">{title}</span>
      </span>
    </h4>
    {children}
  </section>
);

const AiNote: React.FC<{ text?: string; pending: boolean }> = ({ text, pending }) =>
  text ? (
    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed p-3 rounded-2xl bg-violet-50/70 dark:bg-violet-950/30 border border-violet-100 dark:border-violet-900/60">
      <strong className="text-violet-700 dark:text-violet-300">Cố vấn AI: </strong>
      {text}
    </p>
  ) : pending ? null : (
    <p className="text-[11px] text-slate-400 italic">Bấm "Bắt đầu kiểm toán" để AI nhận xét phần này.</p>
  );

export const AuditReport: React.FC<{ snap: AuditSnapshot; ai: AuditAIResult | null; isLoading: boolean }> = ({ snap, ai, isLoading }) => {
  // Mức thanh khoản, điểm, số hụt, hạn mức/ngày: LUÔN lấy số app tự tính — AI chỉ nhận xét bằng lời
  const lv = LEVEL_STYLE[snap.liquidity.level];
  const src = snap.liquidity.sources;
  const jarComment = (code: string) => ai?.jars?.items?.find(i => i.code?.toUpperCase() === code)?.comment;
  const score = snap.health?.score ?? null;
  const scoreColor = score === null ? '#94A3B8' : score >= 75 ? '#059669' : score >= 50 ? '#F59E0B' : '#E11D48';
  const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const pctChange = (now: number, prev: number) => (prev > 0 ? Math.round(((now - prev) / prev) * 100) : null);
  const hotCaps = (snap.capGroups || []).filter(c => c.pct >= 80 && c.cap > 0);

  return (
    <div className="space-y-3">
      {/* 1. Điểm sức khoẻ & Chỉ số sống còn */}
      <Card step={1} title="Điểm Sức Khỏe & Chỉ Số Sống Còn" icon={<HeartPulse size={16} className="text-rose-500 shrink-0" />}>
        <div className="flex items-center gap-4">
          <div
            className="w-16 h-16 rounded-full border-4 flex items-center justify-center font-black text-xl shrink-0"
            style={{ borderColor: scoreColor, color: scoreColor }}
          >
            {score ?? '–'}
          </div>
          <div className="min-w-0">
            <p className="text-base font-black text-slate-900 dark:text-white">{snap.health?.status || 'Chưa chấm điểm'}</p>
            {ai?.headline ? (
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-snug">{ai.headline}</p>
            ) : (
              <p className="text-[11px] text-slate-500">App tự chấm theo các tiêu chí bên dưới.</p>
            )}
          </div>
        </div>
        {snap.health?.criteria?.length > 0 && (
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
            {snap.health.criteria.map(c => (
              <li key={c.label} className="flex items-start justify-between gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                <span className="min-w-0">
                  <span className="block font-semibold text-slate-800 dark:text-slate-100">{c.label}</span>
                  <span className="text-slate-500">{c.note}</span>
                </span>
                <strong
                  className={`tabular-nums shrink-0 ${c.points >= c.max ? 'text-emerald-600' : c.points > 0 ? 'text-amber-600' : 'text-rose-600'}`}
                >
                  {c.points}/{c.max}
                </strong>
              </li>
            ))}
          </ul>
        )}

        <div className={`p-3 rounded-2xl border ${lv.box} space-y-2`}>
          <p className={`text-xs font-bold flex items-center gap-1.5 ${lv.text}`}>
            <lv.Icon size={15} /> Thanh khoản: {lv.label}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="flex sm:flex-col justify-between gap-1">
              <span className="text-slate-500">Tiền trong các ví</span>
              <strong className="money-mask tabular-nums text-slate-900 dark:text-white">{formatVND(snap.liquidity.cashTotal)}</strong>
            </div>
            <div className="flex sm:flex-col justify-between gap-1">
              <span className="text-slate-500">Sao kê thẻ phải trả (35 ngày)</span>
              <strong className="money-mask tabular-nums text-rose-600 dark:text-rose-400">{formatVND(snap.liquidity.dueSoonTotal)}</strong>
            </div>
            <div className="flex sm:flex-col justify-between gap-1">
              <span className="text-slate-500">Lương & sổ về trước hạn thẻ</span>
              <strong className="money-mask tabular-nums text-emerald-700 dark:text-emerald-300">
                {formatVND(
                  [...(src?.incomeOnTime || []), ...(src?.depositsMaturing || [])].reduce((s, x) => s + x.amount, 0)
                )}
              </strong>
            </div>
          </div>
          {src && (
            <ul className="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
              {src.incomeOnTime.map(x => (
                <li key={'i' + x.name + x.date} className="flex justify-between gap-2">
                  <span className="truncate">💰 {x.name} · dự kiến {dm(x.date)}</span>
                  <span className="money-mask tabular-nums shrink-0">{formatVND(x.amount)}</span>
                </li>
              ))}
              {src.depositsMaturing.map(x => (
                <li key={'d' + x.name + x.date} className="flex justify-between gap-2">
                  <span className="truncate">🏦 Sổ {x.name} · đáo hạn {dm(x.date)}</span>
                  <span className="money-mask tabular-nums shrink-0">{formatVND(x.amount)}</span>
                </li>
              ))}
              {src.incomeLate.map(x => (
                <li key={'l' + x.name + x.date} className="flex justify-between gap-2 text-amber-700 dark:text-amber-300">
                  <span className="truncate">⏳ {x.name} · lẽ ra về {dm(x.date)}, chưa thấy ghi</span>
                  <span className="money-mask tabular-nums shrink-0">{formatVND(x.amount)}</span>
                </li>
              ))}
              {src.depositsLocked.length > 0 && (
                <li className="flex justify-between gap-2 text-slate-500">
                  <span className="truncate">🔒 Sổ chưa đáo hạn (rút sớm mất lãi, chỉ dùng khi cần)</span>
                  <span className="money-mask tabular-nums shrink-0">
                    {formatVND(src.depositsLocked.reduce((s, x) => s + x.amount, 0))}
                  </span>
                </li>
              )}
              {!src.hasIncomeSchedule && (
                <li className="text-slate-500 italic">
                  Chưa khai báo lương trong Khoản định kỳ nên app chưa tính được lương sắp về.
                </li>
              )}
            </ul>
          )}
          {snap.liquidity.shortDate && (
            <p className={`text-[11px] font-semibold ${lv.text}`}>
              Đến hạn thẻ {dm(snap.liquidity.shortDate)} còn thiếu{' '}
              <span className="money-mask">{formatVND(snap.liquidity.shortAmount)}</span>
              {snap.liquidity.level === 'warning' ? ' nếu lương chậm chưa về hoặc chưa rút sổ.' : ', kể cả khi rút hết tiết kiệm.'}
            </p>
          )}
          {snap.cards.length > 0 && (
            <ul className="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
              {snap.cards.map(c => (
                <li key={c.name} className="space-y-0.5">
                  <div className="flex justify-between gap-2">
                    <span className="truncate">
                      💳 {c.name}
                      {c.statementDue > 0 && ` · hạn ${dm(c.dueDate)}`}
                    </span>
                    <span className="money-mask tabular-nums shrink-0">
                      {c.statementDue > 0 ? `phải trả ${formatVND(c.statementDue)}` : `dư nợ ${formatVND(c.currentBalance)}`}
                    </span>
                  </div>
                  {c.selfLimit > 0 && (
                    <div
                      className={`flex justify-between gap-2 pl-5 text-[10px] ${
                        c.selfLimitStatus === 'over' ? 'text-rose-600' : c.selfLimitStatus === 'near' ? 'text-amber-600' : 'text-slate-500'
                      }`}
                    >
                      <span>
                        Đã quẹt kỳ {dm(c.cycleFrom)}–{dm(c.cycleTo)}
                      </span>
                      <span className="money-mask tabular-nums shrink-0">
                        {formatVND(c.cycleSpent)} / trần {formatVND(c.selfLimit)}
                        {c.selfLimitStatus === 'over' ? ' · vượt' : ''}
                      </span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        {snap.buffer?.active && (
          <div
            className={`p-3 rounded-2xl border text-xs ${
              snap.buffer.shortfall > 0
                ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            <p className="font-bold">
              {snap.buffer.late && snap.buffer.expectedBy
                ? snap.buffer.missing
                  ? `Lương mới về một phần, còn thiếu ${formatVND(snap.buffer.missing)} · vùng đệm 7 ngày tới: `
                  : `Lương lẽ ra về trước ${dm(snap.buffer.expectedBy)}, chưa thấy ghi · vùng đệm 7 ngày tới: `
                : `Vùng đệm chờ lương giữa tháng (đến ${dm(snap.buffer.bufferEnd)}): `}
              {snap.buffer.shortfall > 0 ? (
                <span className="money-mask">thiếu {formatVND(snap.buffer.shortfall)}</span>
              ) : (
                <span className="money-mask">đủ, dư {formatVND(snap.buffer.surplus)}</span>
              )}
            </p>
            <p className="text-[11px] opacity-90 money-mask">
              {snap.buffer.accountName} có {formatVND(snap.buffer.accountBalance)} / cần {formatVND(snap.buffer.required)}
            </p>
          </div>
        )}
        <AiNote text={ai?.liquidity?.verdict} pending={isLoading} />
      </Card>

      {/* 2. Soi chi tiêu 6 hũ */}
      <Card step={2} title="Soi Chi Tiêu 6 Hũ (Theo Lương Định Mức)" icon={<Layers size={16} className="text-emerald-600 shrink-0" />}>
        <p className="text-[11px] text-slate-500">
          Trần theo <span className="money-mask font-semibold">{formatVNDShort(snap.monthlyIncome)}</span>/tháng · đã qua{' '}
          {snap.period.elapsedPct}% thời gian kỳ ({snap.period.label})
        </p>
        {(snap.budget?.limit > 0 || snap.compare) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            {snap.budget?.limit > 0 && (
              <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50">
                <span className="text-slate-500 block">Ngân sách chi tháng</span>
                <strong className="money-mask tabular-nums text-slate-900 dark:text-white">
                  {formatVND(snap.budget.spent)} / {formatVND(snap.budget.limit)}
                </strong>
                <span className={`block text-[11px] money-mask ${snap.budget.projected > snap.budget.limit ? 'text-rose-600' : 'text-slate-500'}`}>
                  Giữ tốc độ này, cả kỳ ≈ {formatVND(snap.budget.projected)}
                </span>
              </div>
            )}
            {snap.compare && snap.compare.prevExpense > 0 && (
              <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50">
                <span className="text-slate-500 block">
                  So với {snap.compare.days} ngày đầu {snap.compare.label.toLowerCase()}
                </span>
                <strong className="money-mask tabular-nums text-slate-900 dark:text-white">
                  {formatVND(snap.compare.expense)} so với {formatVND(snap.compare.prevExpense)}
                </strong>
                {(() => {
                  const p = pctChange(snap.compare.expense, snap.compare.prevExpense);
                  return p === null ? null : (
                    <span className={`block text-[11px] ${p > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                      {p > 0 ? `Chi nhiều hơn ${p}%` : p < 0 ? `Chi ít hơn ${-p}%` : 'Ngang nhau'}
                    </span>
                  );
                })()}
              </div>
            )}
          </div>
        )}
        <div className="space-y-2">
          {snap.jars.map(j => {
            const over = j.remaining < 0;
            const near = !over && j.usedPct >= 80;
            const isWorst = snap.worstJar?.key === j.key && j.spent > 0;
            return (
              <div
                key={j.key}
                className={`p-2.5 rounded-2xl border ${isWorst ? 'border-rose-300 dark:border-rose-800 bg-rose-50/50 dark:bg-rose-950/20' : 'border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="px-1.5 py-0.5 rounded-md text-[10px] font-black text-white shrink-0" style={{ backgroundColor: j.color }}>
                      {j.code}
                    </span>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100 leading-snug">{j.label}</span>
                    {isWorst && <span className="text-[10px] font-bold text-rose-600">· lẹm nhiều nhất</span>}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                      over
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                        : near
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    }`}
                  >
                    {over ? 'Vượt trần' : near ? 'Sắp chạm trần' : 'An toàn'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 mt-1 text-[11px] tabular-nums">
                  <span className="text-slate-500">
                    Đã chi <span className="money-mask font-semibold text-slate-700 dark:text-slate-200">{formatVND(j.spent)}</span> /{' '}
                    <span className="money-mask">{formatVND(j.budget)}</span>
                  </span>
                  <strong className={`money-mask ${over ? 'text-rose-600' : 'text-green-600 dark:text-green-400'}`}>
                    {over ? `Vượt ${formatVND(-j.remaining)}` : `Còn ${formatVND(j.remaining)}`}
                  </strong>
                </div>
                {jarComment(j.code) && <p className="text-[11px] text-violet-700 dark:text-violet-300 mt-1">{jarComment(j.code)}</p>}
              </div>
            );
          })}
        </div>
        {hotCaps.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">Nhóm chi vượt / sắp chạm trần</p>
            <ul className="space-y-1">
              {hotCaps.slice(0, 5).map(c => (
                <li key={c.name} className="flex justify-between gap-2 text-xs p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                  <span className="min-w-0 font-semibold text-slate-800 dark:text-slate-100 leading-snug">{c.name}</span>
                  <span className={`money-mask tabular-nums shrink-0 ${c.left < 0 ? 'text-rose-600' : 'text-amber-600'}`}>
                    {formatVND(c.spent)} / {formatVND(c.cap)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {snap.totals.neutral > 0 && (
          <p className="text-[11px] text-slate-500">
            Đã tách riêng <strong className="money-mask">{formatVND(snap.totals.neutral)}</strong> giao dịch Trung tính (Cho vay / Mua hộ) — không tính vào 6 hũ.
          </p>
        )}
        <AiNote text={ai?.jars?.verdict} pending={isLoading} />
      </Card>

      {/* 3. Bắt bệnh giao dịch & khoản treo */}
      <Card step={3} title="Bắt Bệnh Giao Dịch & Khoản Treo" icon={<Search size={16} className="text-amber-500 shrink-0" />}>
        <div className="space-y-1.5">
          <p className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
            <HandCoins size={14} className="text-amber-500" /> Khoản cho vay / mua hộ chưa thu ({snap.pendingLoans.length})
          </p>
          {snap.pendingLoans.length === 0 ? (
            <p className="text-[11px] text-slate-400">Không có khoản treo nào.</p>
          ) : (
            <ul className="space-y-1">
              {snap.pendingLoans.map((l, i) => (
                <li key={i} className="flex justify-between gap-2 text-xs p-2 rounded-xl bg-amber-50/70 dark:bg-amber-950/30">
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-800 dark:text-slate-100 leading-snug">{l.title}</span>
                    {l.source === 'tx' && <span className="text-[10px] text-slate-500">{l.daysAgo} ngày trước</span>}
                  </span>
                  <strong className="money-mask tabular-nums shrink-0 text-amber-700 dark:text-amber-300">{formatVND(l.amount)}</strong>
                </li>
              ))}
            </ul>
          )}
          {/* Sổ không còn khoản treo → không hiện lời AI nhắc đòi (tránh mâu thuẫn với số liệu của app) */}
          {snap.pendingLoans.length > 0 && <AiNote text={ai?.issues?.loansComment} pending={isLoading} />}
        </div>

        <div className="space-y-1.5 pt-1">
          <p className="text-xs font-bold text-slate-700 dark:text-slate-200">💧 Rò rỉ từ giao dịch lắt nhắt (≤ 500k)</p>
          {snap.leaks.length === 0 ? (
            <p className="text-[11px] text-slate-400">Chưa thấy nhóm chi nhỏ nào lặp lại ≥ 3 lần trong kỳ.</p>
          ) : (
            <ul className="space-y-1">
              {snap.leaks.map(l => (
                <li key={l.label} className="flex justify-between gap-2 text-xs p-2 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-800 dark:text-slate-100">{l.label}</span>
                    <span className="text-[10px] text-slate-500">
                      {l.count} lần · TB <span className="money-mask">{formatVND(l.avg)}</span>/lần
                    </span>
                  </span>
                  <strong className="money-mask tabular-nums shrink-0 text-rose-600 dark:text-rose-400">{formatVND(l.total)}</strong>
                </li>
              ))}
            </ul>
          )}
          <AiNote text={ai?.issues?.leaksComment} pending={isLoading} />
        </div>

        {ai?.issues?.otherFindings && ai.issues.otherFindings.length > 0 && (
          <ul className="list-disc pl-5 text-xs text-slate-700 dark:text-slate-300 space-y-1">
            {ai.issues.otherFindings.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        )}
      </Card>

      {/* 4. Gác cổng mục tiêu tiết kiệm */}
      {snap.savingsGoal && (
        <Card step={4} title="Gác Cổng Mục Tiêu Tiết Kiệm" icon={<PiggyBank size={16} className="text-indigo-600 shrink-0" />}>
          {(() => {
            const g = snap.savingsGoal;
            const gap = g.projectedGap;
            const okGoal = gap <= 0;
            return (
              <>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50">
                    <span className="text-slate-500 block">Mục tiêu LTS ({g.targetPct}%)</span>
                    <strong className="money-mask tabular-nums text-slate-900 dark:text-white">{formatVND(g.targetAmount)}</strong>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50">
                    <span className="text-slate-500 block">Đã trích vào LTS</span>
                    <strong className="money-mask tabular-nums text-slate-900 dark:text-white">{formatVND(g.alreadySaved)}</strong>
                  </div>
                  <div className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50">
                    <span className="text-slate-500 block">Dự kiến trích được</span>
                    <strong className="money-mask tabular-nums text-slate-900 dark:text-white">{formatVND(Math.max(0, g.projectedSavable))}</strong>
                  </div>
                  <div className={`p-2.5 rounded-2xl ${okGoal ? 'bg-emerald-50 dark:bg-emerald-950/40' : 'bg-rose-50 dark:bg-rose-950/40'}`}>
                    <span className="text-slate-500 block">{okGoal ? 'Kết luận' : 'Dự kiến hụt'}</span>
                    <strong className={`money-mask tabular-nums ${okGoal ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600 dark:text-rose-400'}`}>
                      {okGoal ? 'Đủ mục tiêu' : formatVND(gap)}
                    </strong>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Dự kiến theo tốc độ chi hiện tại: tiêu dùng cả kỳ ≈{' '}
                  <span className="money-mask">{formatVND(g.projectedConsumption)}</span>. Muốn vẫn đủ mục tiêu: chi tối đa{' '}
                  <strong className="money-mask text-slate-700 dark:text-slate-200">{formatVND(g.dailyCapToHitTarget)}/ngày</strong> trong{' '}
                  {g.daysLeft} ngày còn lại.
                </p>
                {ai?.savingsGate ? (
                  <div className="space-y-2 text-xs sm:text-sm">
                    <p className="p-3 rounded-2xl bg-violet-50/70 dark:bg-violet-950/30 border border-violet-100 dark:border-violet-900/60 text-slate-700 dark:text-slate-200">
                      <strong className="text-violet-700 dark:text-violet-300">1. Tiến độ: </strong>
                      {ai.savingsGate.progress}
                    </p>
                    {ai.savingsGate.causes && ai.savingsGate.causes.length > 0 && (
                      <div className="p-3 rounded-2xl bg-violet-50/70 dark:bg-violet-950/30 border border-violet-100 dark:border-violet-900/60">
                        <strong className="text-violet-700 dark:text-violet-300">2. Nguyên nhân kéo lùi tiết kiệm:</strong>
                        <ul className="list-disc pl-5 mt-1 space-y-0.5 text-slate-700 dark:text-slate-200">
                          {ai.savingsGate.causes.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60">
                      <strong className="text-rose-700 dark:text-rose-300">3. Mệnh lệnh cắt giảm đến cuối kỳ:</strong>
                      {g.dailyCapToHitTarget > 0 && (
                        <p className="mt-1 text-slate-700 dark:text-slate-200">
                          Chi tối đa <strong className="money-mask">{formatVND(g.dailyCapToHitTarget)}/ngày</strong>
                        </p>
                      )}
                      {ai.savingsGate.freeze && ai.savingsGate.freeze.length > 0 && (
                        <p className="mt-1 text-slate-700 dark:text-slate-200">
                          Đóng băng ngay: <strong>{ai.savingsGate.freeze.join(' · ')}</strong>
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <AiNote text={undefined} pending={isLoading} />
                )}
              </>
            );
          })()}
        </Card>
      )}

      {/* 5. Kế hoạch 7 ngày */}
      <Card step={5} title="Kế Hoạch Hành Động 7 Ngày Tới" icon={<CalendarCheck size={16} className="text-violet-600 shrink-0" />}>
        {ai?.actionPlan && ai.actionPlan.length > 0 ? (
          <ol className="space-y-2">
            {ai.actionPlan.slice(0, 3).map((a, i) => (
              <li key={i} className="p-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 flex items-start gap-3">
                <span className="w-7 h-7 rounded-full bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 font-bold flex items-center justify-center text-xs shrink-0">
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug">{a.title}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">{a.detail}</p>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {a.amount ? (
                      <span className="money-mask px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                        {formatVND(a.amount)}
                      </span>
                    ) : null}
                    {a.deadline && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-bold">
                        Hạn {a.deadline}
                      </span>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-[11px] text-slate-400 italic">
            {isLoading ? 'AI đang lập kế hoạch…' : 'Bấm "Bắt đầu kiểm toán" để AI lập 3 việc cần làm trong 7 ngày tới.'}
          </p>
        )}
      </Card>
    </div>
  );
};
