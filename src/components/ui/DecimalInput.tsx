import React, { useEffect, useState } from 'react';
import { formatDecimalVi, parseDecimalInput } from '../../utils/numberFormatters';

/**
 * Ô nhập số có phần lẻ (số lượng, giá NAV…): chấp nhận "9,98", "9.98", "21.722,19", "21,220.49".
 * Khi rời ô sẽ tự định dạng kiểu Việt Nam; dưới ô luôn hiện "= số app hiểu" để kiểm tra.
 */
export const DecimalInput: React.FC<{
  value: number;
  onChange: (n: number) => void;
  className?: string;
  suffix?: string;
  required?: boolean;
  ariaLabel?: string;
  warn?: string | null;
}> = ({ value, onChange, className, suffix, required, ariaLabel, warn }) => {
  const [text, setText] = useState(value ? formatDecimalVi(value) : '');
  useEffect(() => {
    // đồng bộ khi giá trị đổi từ bên ngoài (VD mở form sửa)
    if (parseDecimalInput(text) !== value) setText(value ? formatDecimalVi(value) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const parsed = parseDecimalInput(text);
  return (
    <div>
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={ariaLabel}
        required={required}
        onChange={e => {
          const t = e.target.value.replace(/[^\d.,\s]/g, '');
          setText(t);
          onChange(parseDecimalInput(t));
        }}
        onBlur={() => setText(parsed ? formatDecimalVi(parsed) : '')}
        className={className}
      />
      {text && (
        <p className={`text-[10.5px] mt-0.5 tabular-nums ${warn ? 'text-rose-600 font-semibold' : 'text-slate-400'}`}>
          = {formatDecimalVi(parsed)}
          {suffix ? ` ${suffix}` : ''}
          {warn ? ` · ${warn}` : ''}
        </p>
      )}
    </div>
  );
};
