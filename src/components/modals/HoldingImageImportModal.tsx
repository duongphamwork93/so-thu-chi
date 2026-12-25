import React, { useRef, useState } from 'react';
import { Camera, Loader2, Upload } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { InvestmentType } from '../../types/finance';
import { formatVND } from '../../utils/formatters';
import { compressImage } from '../../utils/imageCompressor';
import { metalUnit } from '../../utils/metalUnits';
import { showToast } from '../../utils/toast';
import { BottomSheet } from '../ui/BottomSheet';
import { parseDecimalInput } from '../../utils/numberFormatters';
import { aiFetch } from '../../utils/aiFetch';

interface Row {
  key: string;
  on: boolean;
  code: string;
  name: string;
  type: InvestmentType;
  quantity: string;
  buyPrice: string;
  currentPrice: string;
  dup: boolean;
}

const TYPE_LABEL: Record<string, string> = {
  stock: 'Cổ phiếu',
  fund: 'Chứng chỉ quỹ',
  gold: 'Vàng',
  silver: 'Bạc',
  crypto: 'Tiền số',
};

const num = (s: string) => parseDecimalInput(s);

/** Thêm nhanh danh mục đầu tư từ ảnh chụp màn hình app chứng khoán / quỹ / vàng bạc. */
export const HoldingImageImportModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const { data, addHolding } = useFinance();
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);

  const close = () => {
    setRows(null);
    setCount(0);
    onClose();
  };

  const handleFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    setCount(files.length);
    try {
      const images = await Promise.all(files.slice(0, 6).map(f => compressImage(f, 1600, 0.85)));
      const res = await aiFetch('/api/gemini/parse-holdings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || 'AI chưa đọc được ảnh');
      const list: any[] = json.holdings || [];
      if (list.length === 0) {
        showToast('warning', 'Không thấy mã đầu tư nào trong ảnh', 'Hãy chụp màn hình danh mục có Mã, Số lượng, Giá vốn.');
        return;
      }
      setRows(
        list.map((h, i) => {
          const dup = data.holds.some(
            x => x.code.toUpperCase() === h.code && Math.abs(x.quantity - h.quantity) < 1e-6 && Math.abs(x.buyPrice - h.buyPrice) <= 1
          );
          return {
            key: `${i}_${h.code}`,
            on: !dup,
            code: h.code,
            name: h.name || '',
            type: h.type,
            quantity: String(h.quantity),
            buyPrice: String(h.buyPrice),
            currentPrice: String(h.currentPrice),
            dup,
          };
        })
      );
    } catch (e: any) {
      showToast('danger', 'Không đọc được ảnh', e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const update = (key: string, patch: Partial<Row>) => setRows(prev => (prev || []).map(r => (r.key === key ? { ...r, ...patch } : r)));
  const chosen = (rows || []).filter(r => r.on && r.code && num(r.quantity) > 0);
  const total = chosen.reduce((s, r) => s + num(r.quantity) * num(r.currentPrice), 0);

  const handleAdd = () => {
    chosen.forEach(r => {
      addHolding({
        code: r.code.toUpperCase().slice(0, 40),
        name: (r.name || r.code).slice(0, 120),
        type: r.type,
        quantity: num(r.quantity),
        buyPrice: Math.round(num(r.buyPrice)),
        currentPrice: Math.round(num(r.currentPrice) || num(r.buyPrice)),
        note: 'Thêm từ ảnh chụp màn hình',
      });
    });
    showToast('success', `Đã thêm ${chosen.length} mục đầu tư`);
    close();
  };

  const input =
    'w-full min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold tabular-nums';

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={close}
      title="Thêm đầu tư từ ảnh"
      subtitle="Chụp màn hình app chứng khoán, chứng chỉ quỹ hoặc vàng bạc"
      footer={
        rows ? (
          <button
            type="button"
            onClick={handleAdd}
            disabled={chosen.length === 0}
            className="w-full min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Upload size={16} /> Thêm {chosen.length} mục · <span className="money-mask">{formatVND(total)}</span>
          </button>
        ) : undefined
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={e => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          handleFiles(files);
        }}
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        disabled={busy}
        className="w-full min-h-[64px] rounded-2xl border-2 border-dashed border-violet-300 dark:border-violet-700 bg-violet-50/60 dark:bg-violet-950/30 text-violet-800 dark:text-violet-200 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
      >
        {busy ? <Loader2 size={18} className="animate-spin" /> : <Camera size={18} />}
        {busy ? `AI đang đọc ${count} ảnh…` : rows ? 'Chọn ảnh khác' : 'Chọn ảnh chụp màn hình (được chọn nhiều ảnh)'}
      </button>

      {!rows && !busy && (
        <p className="text-[11px] text-slate-500 leading-snug">
          VD: màn hình <strong>Tài sản → Cổ phiếu</strong> của TCBS/SSI, màn hình <strong>Chi tiết tài sản</strong> của chứng chỉ quỹ
          (có từng lô Số lượng – Giá vốn). AI tự đổi giá cổ phiếu từ đơn vị nghìn đồng sang đồng.
        </p>
      )}

      {rows && (
        <>
          <p className="text-[11px] text-slate-500">Kiểm tra lại — sửa trực tiếp mã, loại, tên, số lượng, giá nếu AI đọc sai, rồi bấm Thêm.</p>
          <ul className="space-y-2">
            {rows.map(r => {
              const unit = metalUnit(r.type);
              return (
                <li
                  key={r.key}
                  className={`p-2.5 rounded-2xl border ${
                    r.on ? 'border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900' : 'border-slate-200 dark:border-slate-800 opacity-60'
                  } space-y-1.5`}
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="w-4 h-4 accent-emerald-600 shrink-0"
                      checked={r.on}
                      onChange={e => update(r.key, { on: e.target.checked })}
                      aria-label={`Chọn ${r.code}`}
                    />
                    <input
                      className="w-24 min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-extrabold uppercase"
                      value={r.code}
                      onChange={e => update(r.key, { code: e.target.value.toUpperCase().replace(/\s+/g, '') })}
                      aria-label="Mã"
                    />
                    <select
                      className="min-h-[34px] px-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold"
                      value={r.type}
                      onChange={e => update(r.key, { type: e.target.value as InvestmentType })}
                      aria-label="Loại"
                    >
                      {Object.entries(TYPE_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <span className="ml-auto money-mask text-xs font-bold tabular-nums shrink-0">
                      {formatVND(num(r.quantity) * num(r.currentPrice))}
                    </span>
                  </div>
                  <input
                    className="w-full min-h-[32px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    value={r.name}
                    placeholder="Tên đầy đủ (VD: Quỹ trái phiếu Techcom)"
                    onChange={e => update(r.key, { name: e.target.value })}
                    aria-label="Tên đầy đủ"
                  />
                  {r.dup && <p className="text-[10px] font-bold text-amber-600">Đã có trong danh mục — bỏ chọn sẵn</p>}
                  <div className="grid grid-cols-3 gap-1.5">
                    <label className="text-[10px] text-slate-500">
                      Số lượng{unit ? ` (${unit})` : ''}
                      <input className={input} inputMode="decimal" value={r.quantity} onChange={e => update(r.key, { quantity: e.target.value })} />
                    </label>
                    <label className="text-[10px] text-slate-500">
                      Giá vốn (₫)
                      <input className={input} inputMode="decimal" value={r.buyPrice} onChange={e => update(r.key, { buyPrice: e.target.value })} />
                    </label>
                    <label className="text-[10px] text-slate-500">
                      Giá hiện tại (₫)
                      <input
                        className={input}
                        inputMode="decimal"
                        value={r.currentPrice}
                        onChange={e => update(r.key, { currentPrice: e.target.value })}
                      />
                    </label>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </BottomSheet>
  );
};
