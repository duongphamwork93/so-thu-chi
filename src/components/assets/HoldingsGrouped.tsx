import React, { useMemo, useState } from 'react';
import { Check, Edit3, Pencil, Trash2, X } from 'lucide-react';
import { formatDecimalVi, parseDecimalInput } from '../../utils/numberFormatters';
import { holdingUnit } from '../../utils/metalUnits';
import { InvestmentHolding } from '../../types/finance';
import { calculateHoldingValue, formatVND } from '../../utils/formatters';

const TYPE_META: Record<string, { label: string; icon: string; tone: string }> = {
  stock: { label: 'Cổ phiếu', icon: '📈', tone: 'from-blue-50 dark:from-blue-950/40' },
  fund: { label: 'Chứng chỉ quỹ', icon: '🏦', tone: 'from-emerald-50 dark:from-emerald-950/40' },
  gold: { label: 'Vàng', icon: '🥇', tone: 'from-amber-50 dark:from-amber-950/40' },
  silver: { label: 'Bạc', icon: '🥈', tone: 'from-slate-100 dark:from-slate-800/60' },
  crypto: { label: 'Tiền số', icon: '🪙', tone: 'from-purple-50 dark:from-purple-950/40' },
  real_estate: { label: 'Bất động sản', icon: '🏠', tone: 'from-rose-50 dark:from-rose-950/40' },
};
const ORDER = ['stock', 'fund', 'gold', 'silver', 'crypto', 'real_estate'];

const BUY_DATE_RE = /\s*·\s*mua\s+(\d{1,2}\/\d{1,2}\/\d{4})\s*$/i;
export const holdingGroupKey = (h: { code?: string; name: string }) => (h.code || baseName(h.name)).toUpperCase();
/** Số MÃ đầu tư (gộp nhiều lần mua cùng mã) — khớp với danh sách hiển thị. */
export const countHoldingCodes = (holds: { code?: string; name: string }[]) => new Set(holds.map(holdingGroupKey)).size;

const baseName = (n: string) => n.replace(BUY_DATE_RE, '').replace(/\s*\((chỉ|lượng)\)$/i, '').trim();
const buyDate = (h: InvestmentHolding) => h.name.match(BUY_DATE_RE)?.[1] || '';

interface Totals {
  value: number;
  cost: number;
  pnl: number;
  pct: number;
}
const sum = (list: InvestmentHolding[]): Totals => {
  let value = 0;
  let cost = 0;
  list.forEach(h => {
    const v = calculateHoldingValue(h);
    value += v.value;
    cost += v.cost;
  });
  return { value, cost, pnl: value - cost, pct: cost > 0 ? ((value - cost) / cost) * 100 : 0 };
};

const Pnl: React.FC<{ t: Totals; className?: string }> = ({ t, className = '' }) => (
  <span className={`money-mask tabular-nums font-bold ${t.pnl >= 0 ? 'text-green-600 dark:text-green-400' : 'text-rose-500'} ${className}`}>
    {t.pnl >= 0 ? '+' : ''}
    {formatVND(t.pnl)}
    {t.cost > 0 && ` (${t.pct >= 0 ? '+' : ''}${t.pct.toFixed(1)}%)`}
  </span>
);

const IconBtn: React.FC<{ onClick: () => void; label: string; danger?: boolean; children: React.ReactNode }> = ({
  onClick,
  label,
  danger,
  children,
}) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={label}
    title={label}
    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-all ${
      danger
        ? 'bg-rose-50/80 dark:bg-rose-950/30 text-rose-500 hover:bg-rose-100'
        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
    }`}
  >
    {children}
  </button>
);

/** Danh mục đầu tư chia theo loại (Cổ phiếu / Vàng / Bạc…) → theo mã, có tổng tiền & lãi/lỗ từng cấp. */
export const HoldingsGrouped: React.FC<{
  holds: InvestmentHolding[];
  onEdit: (h: InvestmentHolding) => void;
  onDelete: (h: InvestmentHolding) => void;
  /** Đặt giá thị trường hôm nay cho mọi lần mua của 1 mã */
  onSetPrice: (ids: string[], price: number) => void;
  /** Thời điểm cập nhật giá gần nhất theo mã */
  priceTimes?: Record<string, { at: number; source: 'market' | 'manual' }>;
}> = ({ holds, onEdit, onDelete, onSetPrice, priceTimes }) => {
  const [priceEdit, setPriceEdit] = useState<{ code: string; value: string } | null>(null);
  const sections = useMemo(() => {
    const byType = new Map<string, InvestmentHolding[]>();
    holds.forEach(h => byType.set(h.type, [...(byType.get(h.type) || []), h]));
    return Array.from(byType.entries())
      .sort((a, b) => (ORDER.indexOf(a[0]) + 99) % 99 - (ORDER.indexOf(b[0]) + 99) % 99)
      .map(([type, list]) => {
        const byCode = new Map<string, InvestmentHolding[]>();
        list.forEach(h => {
          const k = (h.code || baseName(h.name)).toUpperCase();
          byCode.set(k, [...(byCode.get(k) || []), h]);
        });
        const groups = Array.from(byCode.entries())
          .map(([code, lots]) => ({ code, lots, t: sum(lots), qty: lots.reduce((s, h) => s + h.quantity, 0) }))
          .sort((a, b) => b.t.value - a.t.value);
        return { type, groups, t: sum(list) };
      });
  }, [holds]);

  return (
    <div className="space-y-3">
      {sections.map(sec => {
        const meta = TYPE_META[sec.type] || { label: 'Tài sản khác', icon: '📦', tone: 'from-slate-50 dark:from-slate-800/60' };
        return (
          <section
            key={sec.type}
            className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden"
          >
            {/* Tổng theo loại */}
            <header className={`px-4 py-3 bg-gradient-to-r ${meta.tone} to-transparent flex items-center justify-between gap-2`}>
              <div className="min-w-0">
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {meta.icon} {meta.label}{' '}
                  <span className="text-[11px] font-semibold text-slate-400">· {sec.groups.length} mã</span>
                </h4>
                <p className="text-[11px] text-slate-500">
                  Vốn <span className="money-mask">{formatVND(sec.t.cost)}</span>
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="money-mask text-base font-black tabular-nums text-slate-900 dark:text-white">{formatVND(sec.t.value)}</p>
                <Pnl t={sec.t} className="text-[11px]" />
              </div>
            </header>

            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {sec.groups.map(g => {
                const first = g.lots[0];
                const single = g.lots.length === 1;
                const avgCost = g.qty > 0 ? Math.round(g.t.cost / g.qty) : 0;
                return (
                  <li key={g.code} className="px-4 py-2.5 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-extrabold text-slate-900 dark:text-white truncate">
                          {g.code} <span className="font-medium text-slate-400">· {baseName(first.name)}</span>
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums">
                          SL {g.qty.toLocaleString('vi-VN')}{holdingUnit(first) ? ` ${holdingUnit(first)}` : ''} · vốn TB <span className="money-mask">{formatVND(avgCost)}</span> · giá TT{' '}
                          <button
                            type="button"
                            onClick={() => setPriceEdit({ code: g.code, value: formatDecimalVi(first.currentPrice) })}
                            className="inline-flex items-center gap-0.5 font-bold text-slate-800 dark:text-slate-100 underline decoration-dotted underline-offset-2 cursor-pointer"
                            title="Sửa giá hôm nay"
                          >
                            <span className="money-mask">{formatVND(first.currentPrice)}</span>
                            <Pencil size={11} className="text-emerald-600" />
                          </button>
                        </p>
                        {(() => {
                          const pt = priceTimes?.[g.code];
                          if (!pt)
                            return <p className="text-[10.5px] text-slate-400">Chưa rõ giá cập nhật lúc nào — bấm Cập nhật giá hoặc sửa giá</p>;
                          const d = new Date(pt.at);
                          const ageH = (Date.now() - pt.at) / 3_600_000;
                          return (
                            <p className={`text-[10.5px] ${ageH > 48 ? 'text-amber-600 dark:text-amber-400 font-semibold' : 'text-slate-400'}`}>
                              Giá cập nhật {d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}{' '}
                              {d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })} ·{' '}
                              {pt.source === 'market' ? 'tự động' : 'bạn nhập tay'}
                              {ageH > 48 ? ' · đã cũ' : ''}
                            </p>
                          );
                        })()}
                      </div>
                      <div className="text-right shrink-0">
                        <p className="money-mask text-[13px] font-extrabold tabular-nums text-slate-900 dark:text-white">{formatVND(g.t.value)}</p>
                        <Pnl t={g.t} className="text-[10.5px]" />
                      </div>
                      {single && (
                        <div className="flex gap-1 shrink-0">
                          <IconBtn onClick={() => onEdit(first)} label={`Sửa ${g.code}`}>
                            <Edit3 size={14} />
                          </IconBtn>
                          <IconBtn onClick={() => onDelete(first)} label={`Xoá ${g.code}`} danger>
                            <Trash2 size={14} />
                          </IconBtn>
                        </div>
                      )}
                    </div>

                    {priceEdit?.code === g.code && (
                      <div className="flex items-center gap-1.5 p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
                        <span className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 shrink-0">
                          Giá hôm nay{holdingUnit(first) ? ` /${holdingUnit(first)}` : ''}
                        </span>
                        <input
                          autoFocus
                          inputMode="decimal"
                          value={priceEdit.value}
                          onChange={e => setPriceEdit({ code: g.code, value: e.target.value.replace(/[^\d.,]/g, '') })}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              const v = parseDecimalInput(priceEdit.value);
                              if (v > 0) onSetPrice(g.lots.map(h => h.id), v);
                              setPriceEdit(null);
                            }
                          }}
                          className="min-w-0 flex-1 min-h-[36px] px-2.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 text-sm font-bold tabular-nums"
                          aria-label={`Giá hôm nay của ${g.code}`}
                        />
                        <IconBtn onClick={() => setPriceEdit(null)} label="Huỷ">
                          <X size={14} />
                        </IconBtn>
                        <button
                          type="button"
                          onClick={() => {
                            const v = parseDecimalInput(priceEdit.value);
                            if (v > 0) onSetPrice(g.lots.map(h => h.id), v);
                            setPriceEdit(null);
                          }}
                          className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 cursor-pointer"
                          aria-label="Lưu giá"
                        >
                          <Check size={15} />
                        </button>
                      </div>
                    )}

                    {!single && (
                      <ul className="ml-2 pl-2.5 border-l-2 border-slate-100 dark:border-slate-800 space-y-1">
                        {g.lots.map(h => {
                          const t = sum([h]);
                          const d = buyDate(h);
                          return (
                            <li key={h.id} className="flex items-center gap-2 text-[11px]">
                              <div className="min-w-0 flex-1">
                                <p className="text-slate-600 dark:text-slate-300 tabular-nums truncate">
                                  {d ? `${d} · ` : ''}
                                  {h.quantity.toLocaleString('vi-VN')}
                                {holdingUnit(h) ? ` ${holdingUnit(h)}` : ''} ×{' '}
                                  {h.buyPrice > 0 ? <span className="money-mask">{formatVND(h.buyPrice)}</span> : 'được tặng'}
                                </p>
                                <p className="tabular-nums truncate">
                                  <span className="money-mask font-bold text-slate-800 dark:text-slate-100">{formatVND(t.value)}</span>{' '}
                                  <Pnl t={t} className="text-[10.5px]" />
                                </p>
                              </div>
                              <IconBtn onClick={() => onEdit(h)} label="Sửa lần mua này">
                                <Edit3 size={13} />
                              </IconBtn>
                              <IconBtn onClick={() => onDelete(h)} label="Xoá lần mua này" danger>
                                <Trash2 size={13} />
                              </IconBtn>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
};
