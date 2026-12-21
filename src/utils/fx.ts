// Khoản chi bằng ngoại tệ (VD Claude Pro 22,22 USD trên thẻ VIB Max):
//   Gốc VND = USD × tỷ giá · Phí giao dịch ngoại tệ = Gốc × % phí · Tổng thực trả = Gốc + Phí
// Cấu hình theo từng khoản định kỳ lưu trong Sổ Plus (đám mây chỉ nhận các trường cố định của khoản định kỳ).

export interface FxConfig {
  /** Số tiền gốc ngoại tệ (USD) */
  amountUsd: number;
  /** Tỷ giá VND/USD dùng để tạm tính */
  exchangeRate: number;
  /** Tỷ lệ phí giao dịch ngoại tệ (0.044 = 4,4%) */
  fxFeeRate: number;
}

export const DEFAULT_FX_FEE_RATE = 0.044;
export const DEFAULT_USD_RATE = 25_919;

export function computeFx(amountUsd: number, exchangeRate: number, fxFeeRate: number) {
  const baseVnd = Math.round((Number(amountUsd) || 0) * (Number(exchangeRate) || 0));
  const fxFeeVnd = Math.round(baseVnd * (Number(fxFeeRate) || 0));
  return { baseVnd, fxFeeVnd, totalVnd: baseVnd + fxFeeVnd };
}

/** "22.22" / "22,22" → 22.22 */
export function parseUsd(s: string): number {
  const t = (s || '').trim().replace(/\s/g, '');
  if (!t) return 0;
  const n = /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Tỷ giá kiểu Việt Nam: "25.918,64" / "25919" / "25918.64" → số */
export function parseRate(s: string): number {
  const t = (s || '').trim().replace(/\s/g, '');
  if (!t) return 0;
  const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t;
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v : 0;
}
export const fmtRate = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });

export const fmtUsd = (n: number) => n.toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtPct = (r: number) => `${(r * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`;

export function normalizeFxMap(raw: unknown): Record<string, FxConfig> {
  const out: Record<string, FxConfig> = {};
  if (!raw || typeof raw !== 'object') return out;
  Object.entries(raw as Record<string, any>).forEach(([id, v]) => {
    const amountUsd = Number(v?.amountUsd);
    const exchangeRate = Number(v?.exchangeRate);
    const fxFeeRate = Number(v?.fxFeeRate);
    if (!(amountUsd > 0) || !(exchangeRate > 0) || !(fxFeeRate >= 0)) return;
    out[id] = { amountUsd, exchangeRate, fxFeeRate };
  });
  return out;
}

let registry: Record<string, FxConfig> = {};
/** PlusContext gọi mỗi lần đổi → FinanceContext.postRecurring tách dòng gốc + phí ngoại tệ khi tự ghi sổ. */
export function setRecurringFxRegistry(map: Record<string, FxConfig> | undefined) {
  registry = map || {};
}
export function getRecurringFx(recId: string): FxConfig | undefined {
  return registry[recId];
}
