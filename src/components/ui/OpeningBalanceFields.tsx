import React from 'react';
import { formatVND } from '../../utils/formatters';
import { formatCurrencyInput, parseCurrencyInput } from '../../utils/numberFormatters';

/** Cho phép số âm (VD tài khoản thấu chi) — giữ dấu "-" ở đầu. */
export const formatSignedInput = (v: string | number) => {
  const str = String(v);
  const neg = str.trim().startsWith('-');
  const body = formatCurrencyInput(str.replace(/-/g, ''));
  return neg ? '-' + body : body;
};
export const parseSignedInput = (v: string) => (v.trim().startsWith('-') ? -1 : 1) * parseCurrencyInput(v.replace(/-/g, ''));

interface Props {
  isCard: boolean;
  openingStr: string;
  onOpeningChange: (v: string) => void;
  date: string;
  onDateChange: (v: string) => void;
  /** Số dư / dư nợ hiện tại tự tính */
  current: number;
  /** Phần điều chỉnh không có dòng giao dịch (gửi tiết kiệm, đầu tư…) — chỉ hiện khi khác 0 */
  other?: number;
  inputClassName: string;
}

const dmy = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');

/** Nhóm "Số dư đầu kỳ + Tính đến hết ngày" và dòng số dư hiện tại tự tính (chỉ đọc). */
export const OpeningBalanceFields: React.FC<Props> = ({
  isCard,
  openingStr,
  onOpeningChange,
  date,
  onDateChange,
  current,
  other = 0,
  inputClassName,
}) => (
  <div className="p-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 space-y-2">
    <div className="grid grid-cols-2 gap-2">
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
          {isCard ? 'Dư nợ đầu kỳ (đ)' : 'Số dư đầu kỳ (đ)'}
        </label>
        <input
          type="text"
          inputMode="numeric"
          value={openingStr}
          onChange={e => onOpeningChange(formatSignedInput(e.target.value))}
          placeholder="VD: 15.000.000"
          className={inputClassName}
          aria-label={isCard ? 'Dư nợ đầu kỳ' : 'Số dư đầu kỳ'}
        />
      </div>
      <div>
        <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">Tính đến hết ngày</label>
        <input
          type="date"
          lang="vi"
          value={date}
          onChange={e => onDateChange(e.target.value)}
          className={inputClassName}
          aria-label="Tính đến hết ngày"
          required
        />
      </div>
    </div>
    <div className="px-3 py-2 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900">
      <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
        {isCard ? 'Dư nợ hiện tại (tự tính)' : 'Số dư hiện tại (tự tính)'}:{' '}
        <span className="money-mask tabular-nums text-sky-700 dark:text-sky-300">{formatVND(current)}</span>
      </p>
      <p className="text-[11px] text-slate-500 mt-0.5">
        Tự động lấy {isCard ? 'Dư nợ' : 'Số dư'} đầu kỳ cộng/trừ các giao dịch phát sinh sau ngày chốt đầu kỳ
        {date ? ` (${dmy(date)})` : ''}.
      </p>
      {other !== 0 && (
        <p className="text-[11px] text-slate-500 mt-0.5">
          Đã gồm <span className="money-mask font-semibold">{formatVND(other)}</span> điều chỉnh khác không có dòng giao dịch (gửi tiết
          kiệm, mua đầu tư, trả nợ…).
        </p>
      )}
    </div>
  </div>
);
