// Quy ước của sổ: mặc định VÀNG tính theo CHỈ, BẠC tính theo LƯỢNG (1 lượng = 10 chỉ = 37,5g; 1kg ≈ 26,667 lượng).
// Có thể chọn đơn vị khác qua mã chuẩn hoá: VANG_NHAN_SJC_LUONG, BAC_MIENG_PQ_KG…

export type MetalUnit = 'chỉ' | 'lượng' | 'kg';
export type MetalKind = 'gold' | 'silver';

export const METAL_BRANDS: Record<MetalKind, { key: string; label: string }[]> = {
  gold: [
    { key: 'SJC', label: 'SJC' },
    { key: 'DOJI', label: 'DOJI' },
    { key: 'PNJ', label: 'PNJ' },
    { key: 'BTMH', label: 'Bảo Tín Mạnh Hải' },
    { key: 'BTMC', label: 'Bảo Tín Minh Châu' },
    { key: 'PQ', label: 'Phú Quý' },
  ],
  silver: [
    { key: 'PQ', label: 'Phú Quý' },
    { key: 'DOJI', label: 'DOJI' },
    { key: 'BTMH', label: 'Bảo Tín Mạnh Hải' },
    { key: 'BTMC', label: 'Bảo Tín Minh Châu' },
    { key: 'ANCARAT', label: 'Ancarat' },
  ],
};
export const METAL_PRODUCTS: Record<MetalKind, { key: string; label: string }[]> = {
  gold: [
    { key: 'NHAN', label: 'Vàng nhẫn tròn 9999' },
    { key: 'MIENG', label: 'Vàng miếng SJC' },
  ],
  silver: [{ key: 'MIENG', label: 'Bạc miếng / thỏi 999' }],
};
export const METAL_UNITS: Record<MetalKind, MetalUnit[]> = { gold: ['chỉ', 'lượng'], silver: ['lượng', 'kg'] };

const UNIT_CODE: Record<MetalUnit, string> = { 'chỉ': 'CHI', 'lượng': 'LUONG', kg: 'KG' };
const CODE_UNIT: Record<string, MetalUnit> = { CHI: 'chỉ', LUONG: 'lượng', KG: 'kg' };

export interface MetalSpec {
  metal: MetalKind;
  product: string;
  brand: string;
  unit: MetalUnit;
}

export function buildMetalCode(s: MetalSpec): string {
  return `${s.metal === 'gold' ? 'VANG' : 'BAC'}_${s.product}_${s.brand}_${UNIT_CODE[s.unit]}`;
}

export function buildMetalName(s: MetalSpec): string {
  const b = METAL_BRANDS[s.metal].find(x => x.key === s.brand)?.label || s.brand;
  if (s.metal === 'silver') return `Bạc miếng ${b} (${s.unit})`;
  if (s.product === 'MIENG') return `${s.brand === 'SJC' ? 'Vàng miếng SJC' : `Vàng miếng SJC tại ${b}`} (${s.unit})`;
  return `Vàng nhẫn 9999 ${b} (${s.unit})`;
}

/** Đọc mã chuẩn hoá (VANG_NHAN_SJC_CHI…). Trả null nếu không đúng dạng. */
export function parseMetalCode(code?: string): MetalSpec | null {
  const m = String(code || '').toUpperCase().match(/^(VANG|BAC)_(NHAN|MIENG)_([A-Z]+)_(CHI|LUONG|KG)$/);
  if (!m) return null;
  return { metal: m[1] === 'VANG' ? 'gold' : 'silver', product: m[2], brand: m[3], unit: CODE_UNIT[m[4]] };
}

/** Đơn vị mặc định theo loại. */
export const metalUnit = (type?: string): MetalUnit | null =>
  type === 'gold' ? 'chỉ' : type === 'silver' ? 'lượng' : null;

/** Đơn vị của một mục: theo mã chuẩn hoá nếu có, không thì mặc định theo loại. */
export const holdingUnit = (h: { type?: string; code?: string }): MetalUnit | null =>
  h.type === 'gold' || h.type === 'silver' ? parseMetalCode(h.code)?.unit || metalUnit(h.type) : null;

/** Giá vàng 1 CHỈ không thể ≥ 40 triệu → đó là giá 1 lượng bị ghi nhầm, chia 10 (bỏ qua mục tính theo lượng). */
export function normalizeMetalPrice(type: string | undefined, price: number, unit?: MetalUnit | null): number {
  if (type === 'gold' && unit !== 'lượng' && price >= 40_000_000) return Math.round(price / 10);
  return price;
}
