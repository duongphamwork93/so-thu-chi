import React, { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { formatVND, getTodayDateString } from '../../utils/formatters';
import { showToast } from '../../utils/toast';
import { CategorySelectDropdown } from '../CategorySelectDropdown';
import { BottomSheet, labelClass } from '../ui/BottomSheet';
import { DecimalInput } from '../ui/DecimalInput';

const dmy = (iso: string) => iso.split('-').reverse().join('/');

/**
 * "Chốt số & Khớp số dư": so số dư thực tế với số dư trên app,
 * tuỳ chọn tạo giao dịch điều chỉnh cho phần chênh lệch, rồi lưu mốc chốt (thời điểm + số dư).
 */
export const ReconcileModal: React.FC<{ isOpen: boolean; onClose: () => void; accountId: string }> = ({ isOpen, onClose, accountId }) => {
  const { data, addTransaction } = useFinance();
  const { updatePlus } = usePlus();
  const account = data.accts.find(a => a.id === accountId);
  const appBalance = account?.balance || 0;

  const [actual, setActual] = useState(appBalance);
  const [autoAdjust, setAutoAdjust] = useState(true);
  const [catIn, setCatIn] = useState('loi_dau_tu');
  const [catOut, setCatOut] = useState('khac');
  const [exclude, setExclude] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setActual(appBalance);
    setAutoAdjust(true);
    setCatIn('loi_dau_tu');
    setCatOut('khac');
    setExclude(false);
    setNote(`Khớp số dư thực tế (${dmy(getTodayDateString())})`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const diff = Math.round(actual) - Math.round(appBalance);
  const positive = diff > 0;

  // Mặc định: lệch dương (VD lãi sinh lời) → tính vào thu nhập; lệch âm (tiền lẻ không nhớ) → loại khỏi báo cáo
  useEffect(() => {
    setExclude(diff < 0);
  }, [diff < 0]);

  const save = () => {
    if (!account) return;
    if (diff !== 0 && autoAdjust) {
      addTransaction({
        type: positive ? 'in' : 'out',
        cat: positive ? catIn : catOut,
        amount: Math.abs(diff),
        date: getTodayDateString(),
        note: note.trim() || `Khớp số dư thực tế (${dmy(getTodayDateString())})`,
        accountId: account.id,
        excludeFromReport: exclude || undefined,
      });
    }
    const ts = Date.now() + 1; // sau giao dịch điều chỉnh → thanh chốt nằm phía trên nó
    updatePlus(prev => ({
      checkpoints: [...(prev.checkpoints || []), { id: `cp_${ts.toString(36)}`, accountId: account.id, timestamp: ts, balance: Math.round(actual) }],
    }));
    showToast(
      'success',
      `Đã chốt số dư ${account.name}: ${formatVND(Math.round(actual))}`,
      diff === 0 ? 'Số dư đã khớp 100%.' : autoAdjust ? `Đã ghi giao dịch điều chỉnh ${positive ? '+' : '−'}${formatVND(Math.abs(diff))}.` : 'Chỉ lưu mốc chốt, không ghi điều chỉnh.'
    );
    onClose();
  };

  if (!account) return null;

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Chốt số & Khớp số dư"
      subtitle={account.name}
      footer={
        <button
          type="button"
          onClick={save}
          className="w-full min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <CheckCircle2 size={16} /> {diff !== 0 && autoAdjust ? 'Điều chỉnh & Lưu mốc chốt' : 'Lưu mốc chốt'}
        </button>
      }
    >
      <div className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
        <span className="text-xs text-slate-500">Số dư trên app hiện tại</span>
        <strong className="money-mask text-sm tabular-nums text-slate-900 dark:text-white">{formatVND(appBalance)}</strong>
      </div>

      <div>
        <label className={labelClass}>Số dư thực tế (xem trên app ngân hàng / đếm tiền mặt)</label>
        <DecimalInput
          value={actual}
          onChange={setActual}
          suffix="₫"
          ariaLabel="Số dư thực tế"
          className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl px-3.5 py-2.5 text-base font-bold tabular-nums text-slate-900 dark:text-white focus:outline-none"
        />
      </div>

      {diff === 0 ? (
        <div className="p-3 rounded-2xl bg-green-50 dark:bg-green-950/40 border border-green-200 dark:border-green-800 text-green-700 dark:text-green-300 text-sm font-bold flex items-center gap-2">
          <CheckCircle2 size={18} /> Số dư đã khớp 100%
        </div>
      ) : (
        <>
          <div
            className={`p-3 rounded-2xl border flex items-center justify-between gap-2 ${
              positive
                ? 'bg-green-50 dark:bg-green-950/40 border-green-200 dark:border-green-800'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
            }`}
          >
            <span className="text-xs text-slate-600 dark:text-slate-300">Chênh lệch = Thực tế − Trên app</span>
            <strong className={`money-mask text-base tabular-nums ${positive ? 'text-green-600 dark:text-green-400' : 'text-rose-600'}`}>
              {positive ? '+' : '−'}
              {formatVND(Math.abs(diff))}
            </strong>
          </div>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input type="checkbox" className="w-5 h-5 mt-0.5 accent-emerald-600" checked={autoAdjust} onChange={e => setAutoAdjust(e.target.checked)} />
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              Tự động tạo giao dịch điều chỉnh cho khoản chênh lệch
              <span className="block text-[11px] font-normal text-slate-500">
                Ghi 1 khoản {positive ? 'THU' : 'CHI'} {formatVND(Math.abs(diff))} vào {account.name} để số dư trên app khớp thực tế.
              </span>
            </span>
          </label>

          {autoAdjust && (
            <div className="space-y-3 pl-1">
              {positive ? (
                <CategorySelectDropdown type="in" label="Danh mục thu" value={catIn} onChange={setCatIn} showFrequent={false} />
              ) : (
                <CategorySelectDropdown type="out" label="Danh mục chi" value={catOut} onChange={setCatOut} showFrequent={false} />
              )}

              <label className="min-h-[48px] px-3 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Loại trừ khỏi báo cáo {positive ? 'thu nhập' : 'chi tiêu'} tháng
                  <span className="block text-[10.5px] font-normal text-slate-400">
                    {positive ? 'Tắt nếu là lãi ngân hàng (tính vào thu nhập).' : 'Bật nếu là tiền lẻ không nhớ rõ (không làm lệch ngân sách).'}
                  </span>
                </span>
                <input type="checkbox" role="switch" className="w-5 h-5 accent-emerald-600 shrink-0" checked={exclude} onChange={e => setExclude(e.target.checked)} />
              </label>

              <div>
                <label className={labelClass}>Ghi chú</label>
                <input
                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none"
                  value={note}
                  onChange={e => setNote(e.target.value)}
                />
              </div>
            </div>
          )}
        </>
      )}
    </BottomSheet>
  );
};
