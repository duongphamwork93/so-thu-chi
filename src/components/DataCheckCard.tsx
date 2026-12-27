import React, { useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ClipboardCheck, TriangleAlert } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { usePlus } from '../context/PlusContext';
import { runDataCheck, CheckItem } from '../utils/dataCheck';
import { formatVND, getTodayDateString } from '../utils/formatters';

const dm = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');

const Row: React.FC<{ c: CheckItem }> = ({ c }) => {
  const [open, setOpen] = useState(false);
  const ok = c.diff === 0;
  return (
    <li className="py-1.5">
      <button
        type="button"
        onClick={() => c.causes?.length && setOpen(v => !v)}
        className="w-full flex items-center justify-between gap-2 text-left text-xs cursor-pointer"
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {ok ? <CheckCircle2 size={14} className="text-green-600 shrink-0" /> : <TriangleAlert size={14} className="text-rose-500 shrink-0" />}
          <span className="truncate text-slate-700 dark:text-slate-200">{c.label}</span>
        </span>
        <span className={`money-mask tabular-nums font-bold shrink-0 ${ok ? 'text-slate-700 dark:text-slate-200' : 'text-rose-600'}`}>
          {formatVND(c.value)}
          {!ok && ` (lệch ${c.diff > 0 ? '+' : ''}${formatVND(c.diff)})`}
          {c.causes?.length ? <ChevronDown size={12} className={`inline ml-0.5 ${open ? 'rotate-180' : ''}`} /> : null}
        </span>
      </button>
      {open && c.causes?.length ? (
        <div className="mt-1 ml-5 p-2 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 text-[11px] space-y-0.5">
          {c.note && <p className="font-semibold text-rose-700 dark:text-rose-300">{c.note}:</p>}
          {c.causes.slice(0, 30).map(x => (
            <p key={x.id} className="flex justify-between gap-2 text-slate-600 dark:text-slate-300">
              <span className="truncate">
                {dm(x.date)} · {x.note}
              </span>
              <span className="money-mask tabular-nums shrink-0">{formatVND(x.amount)}</span>
            </p>
          ))}
        </div>
      ) : null}
    </li>
  );
};

/**
 * Cài đặt → "Kiểm tra số liệu": đối chiếu tự động mục C (CLAUDE.md). Chỉ đọc, trừ các nút bạn tự bấm
 * ("Không tính là thu", "Tính lại số dư theo giao dịch").
 */
export const DataCheckCard: React.FC = () => {
  const { data, categoryMap, markExcludedFromReport, updateAccount } = useFinance();
  // Ví đang chờ xác nhận "Tính lại số dư theo giao dịch"
  const [askFix, setAskFix] = useState<string | null>(null);
  const { plus, periodRange } = usePlus();
  const [run, setRun] = useState(false);
  const res = useMemo(
    () => (run ? runDataCheck(data, plus, categoryMap, periodRange, getTodayDateString()) : null),
    [run, data, plus, categoryMap, periodRange]
  );

  return (
    <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
            <ClipboardCheck size={16} className="text-emerald-600" /> Kiểm tra số liệu
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Đối chiếu tổng thu / chi ở mọi màn hình, số dư từng ví / thẻ, tài sản ròng và giao dịch nghi nhập trùng. Chỉ kiểm tra, không tự sửa dữ liệu.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setRun(true)}
          className="shrink-0 min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
        >
          {run ? 'Đang xem' : 'Kiểm tra'}
        </button>
      </div>

      {res && (
        <div className="space-y-3 text-xs">
          <p
            className={`p-2.5 rounded-xl font-semibold ${
              res.issueCount === 0 ? 'bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
            }`}
          >
            Kỳ {dm(res.range.start)} – {dm(res.range.end)}: {res.okCount} mục khớp · {res.issueCount} mục lệch
            {res.duplicates.length > 0 && ` · ${res.duplicates.length} nhóm nghi nhập trùng`}
          </p>

          <section>
            <p className="font-bold text-slate-700 dark:text-slate-200">
              Tổng chi (chuẩn: <span className="money-mask">{formatVND(res.spendBase)}</span> — Tổng quan)
            </p>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {res.spendChecks.map(c => (
                <Row key={c.label} c={c} />
              ))}
            </ul>
          </section>

          <section>
            <p className="font-bold text-slate-700 dark:text-slate-200">
              Tổng thu (chuẩn: <span className="money-mask">{formatVND(res.incomeBase)}</span> — Tổng quan)
            </p>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {res.incomeChecks.map(c => (
                <Row key={c.label} c={c} />
              ))}
            </ul>
          </section>

          <section className="space-y-1">
            <p className="font-bold text-slate-700 dark:text-slate-200">Số dư từng ví / thẻ: đầu kỳ + vào − ra = hiện tại</p>
            {res.accounts.map(a => (
              <div key={a.id} className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <p className="flex justify-between gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                    {a.diff === 0 ? '✓' : a.diff === null ? '•' : '⚠️'} {a.name}
                  </span>
                  <span className={`money-mask tabular-nums font-bold ${a.diff ? 'text-rose-600' : ''}`}>
                    {formatVND(a.actual)}
                    {a.diff ? ` (lệch ${a.diff > 0 ? '+' : ''}${formatVND(a.diff)})` : ''}
                  </span>
                </p>
                {a.opening ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 money-mask">
                    Đầu kỳ {dm(a.opening.date)} {formatVND(a.opening.balance)} {a.isCard ? '+ quẹt' : '+ vào'} {formatVND(a.isCard ? a.outflow : a.inflow)}{' '}
                    {a.isCard ? '− trả / hoàn' : '− ra'} {formatVND(a.isCard ? a.inflow : a.outflow)} = {formatVND(a.expected || 0)}
                    {a.diff ? ' · phần lệch là điều chỉnh số dư không có giao dịch (gửi tiết kiệm, sửa tay số dư…)' : ''}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-400">Chưa có số dư đầu kỳ nên chưa đối chiếu được.</p>
                )}
                {!a.isCard && a.diff && a.expected !== null ? (
                  askFix === a.id ? (
                    <div className="mt-1.5 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-[11px] text-amber-800 dark:text-amber-200 space-y-1.5">
                      <p className="money-mask">
                        Đặt số dư {a.name} = {formatVND(a.expected)} (đầu kỳ + các giao dịch sau đó)? Không thêm hay xoá giao dịch nào.
                        Chỉ bấm nếu số này khớp số dư thật trên app ngân hàng: nếu phần lệch là sổ tiết kiệm / đầu tư mở từ ví mà không có dòng giao dịch thì đừng bấm.
                      </p>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            updateAccount(a.id, { balance: a.expected as number });
                            setAskFix(null);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                        >
                          Đồng ý
                        </button>
                        <button
                          type="button"
                          onClick={() => setAskFix(null)}
                          className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-200 dark:border-amber-800 font-semibold cursor-pointer"
                        >
                          Huỷ
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAskFix(a.id)}
                      className="mt-1.5 px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-[10.5px] font-bold cursor-pointer"
                    >
                      Tính lại số dư theo giao dịch
                    </button>
                  )
                ) : null}
                {a.card && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 money-mask">
                    Dư nợ = còn phải trả theo sao kê {formatVND(a.card.remainingDue)} + chi mới sau sao kê {formatVND(a.card.afterStatement)}
                  </p>
                )}
              </div>
            ))}
          </section>

          <section>
            <p className="font-bold text-slate-700 dark:text-slate-200">Tài sản ròng</p>
            <ul className="text-[11px] text-slate-600 dark:text-slate-300">
              {res.netWorth.parts.map(p => (
                <li key={p.label} className="flex justify-between">
                  <span>{p.label}</span>
                  <span className="money-mask tabular-nums">{formatVND(p.value)}</span>
                </li>
              ))}
              <li className="flex justify-between font-bold border-t border-slate-200 dark:border-slate-700 mt-1 pt-1">
                <span>{res.netWorth.diff === 0 ? '✓' : '⚠️'} Tài sản ròng</span>
                <span className="money-mask tabular-nums">{formatVND(res.netWorth.total)}</span>
              </li>
            </ul>
          </section>

          {res.duplicates.length > 0 && (
            <section>
              <p className="font-bold text-amber-700 dark:text-amber-300">Nghi nhập trùng (chỉ cảnh báo — bạn tự xem và quyết)</p>
              <ul className="text-[11px] space-y-0.5">
                {res.duplicates.slice(0, 40).map(d => (
                  <li key={d.key} className="flex justify-between gap-2 text-slate-600 dark:text-slate-300">
                    <span className="truncate">
                      {dm(d.date)} · {d.account} · {d.note || '(không ghi chú)'} · ×{d.ids.length}
                    </span>
                    <span className="money-mask tabular-nums shrink-0">{formatVND(d.amount)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {res.cashbackAsIncome.length > 0 && (
            <section>
              <p className="font-bold text-amber-700 dark:text-amber-300">
                Cashback về thẻ đang tính là THU NHẬP (khoản cũ — app không tự đổi)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Từ nay hoàn tiền về thẻ ghi mới mặc định không tính là thu. Khoản cũ dưới đây: bấm “Không tính là thu” nếu
                bạn đồng ý. Dư nợ thẻ và số dư không đổi, chỉ tổng Thu giảm đúng số đó.
              </p>
              <ul className="text-[11px] space-y-0.5">
                {res.cashbackAsIncome.map(c => (
                  <li key={c.id} className="flex justify-between gap-2 text-slate-600 dark:text-slate-300">
                    <span className="truncate">
                      {dm(c.date)} · {c.account} · {c.note}
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span className="money-mask tabular-nums">{formatVND(c.amount)}</span>
                      <button
                        type="button"
                        onClick={() => markExcludedFromReport([c.id])}
                        className="px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-[10.5px] font-bold cursor-pointer"
                      >
                        Không tính là thu
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
