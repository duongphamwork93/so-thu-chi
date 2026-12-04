/**
 * Utilities for formatting money inputs with Vietnamese thousand separator dots (.)
 * Example: '50000000' -> '50.000.000'
 */

// Formats a raw digit string or number to thousand-separated dots (e.g. '50000000' -> '50.000.000')
export function formatCurrencyInput(val: string | number): string {
  if (val === undefined || val === null) return '';
  const str = String(val).trim();
  if (!str) return '';
  // Strip everything except digits
  const digits = str.replace(/\D/g, '');
  if (!digits) return '';
  // Remove leading zeros unless it's just '0'
  const cleanDigits = digits.replace(/^0+(?=\d)/, '');
  // Insert dots as thousand separators
  return cleanDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// Parses a dot-formatted string back to a pure numeric value (e.g. '50.000.000' -> 50000000)
export function parseCurrencyInput(val: string | number): number {
  if (val === undefined || val === null) return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const digits = String(val).replace(/\D/g, '');
  return digits ? parseInt(digits, 10) : 0;
}

/**
 * Đọc số có phần lẻ theo mọi kiểu gõ phổ biến:
 * - Kiểu Việt Nam: '.' ngăn nghìn, ',' phần lẻ → "21.722,19" = 21722.19
 * - Kiểu app chứng khoán (Anh): ',' ngăn nghìn, '.' phần lẻ → "21,220.49" = 21220.49
 * - Có cả hai dấu: dấu xuất hiện SAU CÙNG là phần lẻ.
 * - Chỉ một loại dấu: đúng nhóm 3 chữ số (21.722 / 21,722) → ngăn nghìn; còn lại → phần lẻ (9.98, 9,98, 21722.192).
 */
export function parseDecimalInput(val: string | number): number {
  if (val === undefined || val === null) return 0;
  if (typeof val === 'number') return isFinite(val) ? val : 0;
  let s = String(val).replace(/[\s₫đ]/gi, '');
  if (!s) return 0;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? '.' : ',';
    const thou = dec === '.' ? ',' : '.';
    s = s.split(thou).join('').replace(dec, '.');
  } else if (lastComma >= 0) {
    s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(/,/g, (m, i) => (i === lastComma ? '.' : ''));
  } else if (lastDot >= 0) {
    s = /^-?\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s.replace(/\./g, (m, i) => (i === lastDot ? '.' : ''));
  }
  const n = parseFloat(s.replace(/[^\d.-]/g, ''));
  return isFinite(n) ? n : 0;
}

/** Hiển thị số kiểu Việt Nam: 21722.19 → "21.722,19" (tối đa `maxDecimals` chữ số lẻ). */
export function formatDecimalVi(n: number, maxDecimals = 4): string {
  if (!isFinite(n)) return '';
  return n.toLocaleString('vi-VN', { maximumFractionDigits: maxDecimals });
}
