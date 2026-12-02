// Quy ước của sổ: VÀNG tính theo CHỈ, BẠC tính theo LƯỢNG (1 lượng = 10 chỉ = 37,5g).

export const metalUnit = (type?: string): string | null =>
  type === 'gold' ? 'chỉ' : type === 'silver' ? 'lượng' : null;

/** Giá vàng 1 chỉ không thể ≥ 40 triệu → đó là giá 1 lượng bị ghi nhầm, chia 10. */
export function normalizeMetalPrice(type: string | undefined, price: number): number {
  if (type === 'gold' && price >= 40_000_000) return Math.round(price / 10);
  return price;
}
