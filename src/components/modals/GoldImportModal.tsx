import React, { useRef, useState } from 'react';
import { FileUp, Upload } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { removeVietnameseAccents } from '../../constants/categories';
import { InvestmentType } from '../../types/finance';
import { formatVND } from '../../utils/formatters';
import { showToast } from '../../utils/toast';
import { excelDateToIso, readXlsx, XlsxValue } from '../../utils/xlsxRead';
import { BottomSheet } from '../ui/BottomSheet';

interface GoldImportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface Lot {
  date: string;
  qty: number;
  price: number;
  note: string;
}
interface Group {
  key: string;
  name: string;
  code: string;
  type: InvestmentType;
  unit: string;
  qty: number;
  avgCost: number;
  lastPrice: number;
  lots: Lot[];
  exists: boolean;
}

const norm = (v: XlsxValue) => removeVietnameseAccents(String(v ?? '')).toLowerCase().replace(/\s+/g, ' ').trim();
const num = (v: XlsxValue) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0);
const dmy = (s: string) => s.split('-').reverse().join('/');

function codeFor(brand: string): string {
  const n = norm(brand);
  const tag = n.includes('sjc') ? 'SJC' : n.includes('doji') ? 'DOJI' : n.includes('bao tin') ? 'BTMH' : n.includes('phu quy') ? 'PQ' : n.includes('pnj') ? 'PNJ' : '';
  const kind = n.includes('nhan') ? 'NHAN' : n.includes('mieng') ? 'MIENG' : '';
  const metal = n.includes('bac') ? 'BAC' : 'VANG';
  return [metal, kind, tag].filter(Boolean).join('_') || brand.toUpperCase().slice(0, 20);
}

/** Nhập "Sổ Vàng" xuất từ app khác (cột: Lưu trữ, Thương hiệu, Ngày, Đơn vị, Số lượng, Giá, Ghi chú). */
export const GoldImportModal: React.FC<GoldImportModalProps> = ({ isOpen, onClose }) => {
  const { data, addHolding } = useFinance();
  const fileRef = useRef<HTMLInputElement>(null);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setGroups(null);
    setFileName('');
  };

  const handleFile = async (file: File) => {
    setBusy(true);
    try {
      const sheets = await readXlsx(file);
      const findCols = (rows: XlsxValue[][]) => {
        for (let r = 0; r < Math.min(rows.length, 10); r++) {
          const h = rows[r].map(norm);
          const brand = h.findIndex(x => x.startsWith('thuong hieu') || x === 'ten' || x.startsWith('san pham'));
          const qty = h.findIndex(x => x.startsWith('so luong'));
          if (brand >= 0 && qty >= 0) {
            return {
              header: r,
              store: h.findIndex(x => x.startsWith('luu tru') || x.startsWith('loai')),
              brand,
              date: h.findIndex(x => x === 'ngay' || x.startsWith('ngay mua')),
              unit: h.findIndex(x => x.startsWith('don vi')),
              qty,
              price: h.findIndex(x => x === 'gia' || x.startsWith('gia mua') || x.startsWith('don gia')),
              sell: h.findIndex(x => x.startsWith('gia ban')),
              note: h.findIndex(x => x.startsWith('ghi chu')),
            };
          }
        }
        return null;
      };

      const map = new Map<string, Group>();
      const existingNames = new Set(data.holds.map(h => norm(h.name)));
      let sold: { key: string; qty: number }[] = [];
      sheets.forEach(sh => {
        const c = findCols(sh.rows);
        if (!c) return;
        const isSale = c.sell >= 0;
        sh.rows.slice(c.header + 1).forEach(row => {
          const brand = String(row[c.brand] ?? '').trim();
          const qty = num(row[c.qty]);
          if (!brand || qty <= 0) return;
          const unit = c.unit >= 0 ? String(row[c.unit] ?? '').trim() || 'Chỉ' : 'Chỉ';
          const key = `${norm(brand)}|${norm(unit)}`;
          if (isSale) {
            sold.push({ key, qty });
            return;
          }
          const store = c.store >= 0 ? norm(row[c.store]) : '';
          const type: InvestmentType = store.includes('bac') || norm(brand).startsWith('bac') ? 'silver' : 'gold';
          const name = norm(brand).includes(norm(unit)) ? brand : `${brand} (${unit.toLowerCase()})`;
          const g =
            map.get(key) ||
            ({ key, name, code: codeFor(brand), type, unit, qty: 0, avgCost: 0, lastPrice: 0, lots: [], exists: existingNames.has(norm(name)) } as Group);
          g.lots.push({
            date: c.date >= 0 ? excelDateToIso(row[c.date]) : '',
            qty,
            price: c.price >= 0 ? num(row[c.price]) : 0,
            note: c.note >= 0 ? String(row[c.note] ?? '').trim() : '',
          });
          map.set(key, g);
        });
      });

      const list = Array.from(map.values()).map(g => {
        g.lots.sort((a, b) => a.date.localeCompare(b.date));
        const q = g.lots.reduce((s, l) => s + l.qty, 0);
        const cost = g.lots.reduce((s, l) => s + l.qty * l.price, 0);
        const soldQty = sold.filter(s => s.key === g.key).reduce((s, x) => s + x.qty, 0);
        g.qty = Math.max(0, q - soldQty);
        g.avgCost = q > 0 ? Math.round(cost / q) : 0;
        // Giá hiện tại tạm lấy giá lần mua gần nhất (bỏ qua hàng được tặng giá tượng trưng)
        const paid = g.lots.filter(l => l.price > 10_000);
        g.lastPrice = paid.length ? paid[paid.length - 1].price : g.avgCost;
        return g;
      }).filter(g => g.qty > 0);

      if (list.length === 0) {
        showToast('warning', 'Không tìm thấy dòng vàng / bạc nào trong file', 'Cần có cột "Thương hiệu" và "Số lượng".');
        return;
      }
      setFileName(file.name);
      setGroups(list);
    } catch (e: any) {
      showToast('danger', 'Không đọc được file', e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const toAdd = (groups || []).filter(g => !g.exists);
  const totalCost = toAdd.reduce((s, g) => s + g.qty * g.avgCost, 0);

  const handleImport = () => {
    toAdd.forEach(g => {
      const lotsNote = g.lots
        .map(l => `${dmy(l.date)} ×${l.qty}${l.price > 10_000 ? ` @${formatVND(l.price)}` : ' (được tặng)'}`)
        .join('; ');
      addHolding({
        code: g.code.slice(0, 40),
        name: g.name.slice(0, 120),
        type: g.type,
        quantity: g.qty,
        buyPrice: g.avgCost,
        currentPrice: g.lastPrice,
        note: `Nhập từ Sổ Vàng: ${lotsNote}`.slice(0, 300),
      });
    });
    showToast('success', `Đã thêm ${toAdd.length} loại vàng / bạc`, 'Bấm "Cập Nhật Giá Thị Trường" để lấy giá mới nhất.');
    reset();
    onClose();
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={() => {
        reset();
        onClose();
      }}
      title="Nhập Sổ Vàng từ Excel"
      subtitle="Tự gộp theo loại, tính giá vốn trung bình"
      footer={
        groups ? (
          <button
            type="button"
            onClick={handleImport}
            disabled={toAdd.length === 0}
            className="w-full min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Upload size={16} /> Thêm {toAdd.length} loại vào Đầu tư & Vàng
          </button>
        ) : undefined
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleFile(f);
        }}
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        disabled={busy}
        className="w-full min-h-[64px] rounded-2xl border-2 border-dashed border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
      >
        <FileUp size={18} />
        {busy ? 'Đang đọc file…' : fileName ? `Đã chọn: ${fileName} (chọn file khác)` : 'Chọn file Sổ Vàng (.xlsx)'}
      </button>

      {groups && (
        <>
          <ul className="rounded-2xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
            {groups.map(g => (
              <li key={g.key} className={`px-3 py-2.5 ${g.exists ? 'opacity-50' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-slate-900 dark:text-white min-w-0 truncate">
                    {g.type === 'silver' ? '🥈' : '🥇'} {g.name}
                  </p>
                  <span className="money-mask text-sm font-extrabold tabular-nums shrink-0">{formatVND(g.qty * g.avgCost)}</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  {g.qty} {g.unit.toLowerCase()} · giá vốn TB <span className="money-mask">{formatVND(g.avgCost)}</span> · {g.lots.length} lần mua
                  {g.exists && ' · đã có trong danh mục, bỏ qua'}
                </p>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-600 dark:text-slate-300 px-0.5">
            Tổng giá vốn: <strong className="money-mask">{formatVND(totalCost)}</strong>. Không trừ tiền ví nào (chỉ ghi nhận tài sản đang có).
          </p>
        </>
      )}
    </BottomSheet>
  );
};
