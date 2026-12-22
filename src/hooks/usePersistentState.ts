import { useEffect, useState } from 'react';

/** Đọc / ghi an toàn (trình duyệt riêng tư có thể chặn bộ nhớ) */
export function readStored<T>(key: string, fallback: T, session = false): T {
  try {
    const raw = (session ? sessionStorage : localStorage).getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
export function writeStored(key: string, value: unknown, session = false) {
  try {
    (session ? sessionStorage : localStorage).setItem(key, JSON.stringify(value));
  } catch {
    /* bỏ qua */
  }
}

/**
 * useState có nhớ: tải lại trang vẫn giữ giá trị cuối cùng (vd. tab đang mở).
 * `allowed` (tuỳ chọn) để bỏ qua giá trị cũ không còn hợp lệ.
 */
export function usePersistentState<T>(key: string, initial: T, allowed?: readonly T[], session = false) {
  const [value, setValue] = useState<T>(() => {
    const v = readStored<T>(key, initial, session);
    return allowed && !allowed.includes(v) ? initial : v;
  });
  useEffect(() => writeStored(key, value, session), [key, value, session]);
  return [value, setValue] as const;
}
