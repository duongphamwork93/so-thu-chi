import React from 'react';
import { buildMetalCode, buildMetalName, METAL_BRANDS, METAL_PRODUCTS, METAL_UNITS, MetalKind, MetalUnit, parseMetalCode } from '../../utils/metalUnits';

/** Chọn chuẩn cho vàng/bạc: Hãng → Sản phẩm → Đơn vị ⇒ tự đặt Mã & Tên thống nhất (để app tìm giá đúng hãng). */
export const MetalPicker: React.FC<{
  metal: MetalKind;
  code: string;
  onChange: (code: string, name: string) => void;
}> = ({ metal, code, onChange }) => {
  const cur = parseMetalCode(code);
  const spec = cur && cur.metal === metal ? cur : { metal, product: METAL_PRODUCTS[metal][0].key, brand: METAL_BRANDS[metal][0].key, unit: METAL_UNITS[metal][0] };
  const set = (patch: Partial<typeof spec>) => {
    const next = { ...spec, ...patch };
    onChange(buildMetalCode(next), buildMetalName(next));
  };
  const sel =
    'w-full bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 rounded-xl px-2 py-2 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white focus:outline-none';
  return (
    <div className="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2">
      <p className="text-[11px] font-bold text-amber-800 dark:text-amber-200">
        Chọn chuẩn {metal === 'gold' ? 'vàng' : 'bạc'} — app tự đặt mã/tên và tự lấy giá đúng hãng
      </p>
      <div className="grid grid-cols-3 gap-1.5">
        <label className="text-[10px] font-semibold text-slate-500">
          Hãng
          <select className={sel} value={spec.brand} onChange={e => set({ brand: e.target.value })}>
            {METAL_BRANDS[metal].map(b => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[10px] font-semibold text-slate-500">
          Sản phẩm
          <select className={sel} value={spec.product} onChange={e => set({ product: e.target.value })}>
            {METAL_PRODUCTS[metal].map(p => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[10px] font-semibold text-slate-500">
          Đơn vị
          <select className={sel} value={spec.unit} onChange={e => set({ unit: e.target.value as MetalUnit })}>
            {METAL_UNITS[metal].map(u => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!cur && code && (
        <p className="text-[10.5px] text-amber-700 dark:text-amber-300">
          Mã hiện tại "{code}" chưa theo chuẩn — chọn Hãng/Sản phẩm/Đơn vị để chuẩn hoá.
        </p>
      )}
    </div>
  );
};
