import type { ReactNode } from 'react';
import type { BankBrand } from '../../utils/bankBrand';

/**
 * Huy hiệu ngân hàng theo màu thương hiệu. Không nhận ra ngân hàng thì hiện `fallback` (biểu tượng cũ).
 */
export default function BankBadge({
  brand,
  size = 40,
  className = '',
  fallback,
}: {
  brand: BankBrand | null;
  size?: number;
  className?: string;
  fallback: ReactNode;
}) {
  if (!brand) return <>{fallback}</>;
  const len = brand.label.length;
  const fontSize = Math.round(size * (len <= 2 ? 0.38 : len === 3 ? 0.32 : 0.26));
  return (
    <div
      className={`relative rounded-2xl flex items-center justify-center shrink-0 shadow-sm overflow-hidden select-none ${className}`}
      style={{ width: size, height: size, backgroundColor: brand.bg, color: brand.fg || '#FFFFFF' }}
      title={brand.name}
      aria-label={brand.name}
    >
      <span className="font-black tracking-tight leading-none" style={{ fontSize }}>
        {brand.label}
      </span>
      <span
        className="absolute left-0 right-0 bottom-0"
        style={{ height: Math.max(3, Math.round(size * 0.1)), backgroundColor: brand.accent, opacity: 0.9 }}
      />
    </div>
  );
}
