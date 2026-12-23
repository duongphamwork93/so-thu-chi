/**
 * Nhắc sao lưu JSON định kỳ. Thời điểm sao lưu lưu RIÊNG trên từng máy (localStorage), vì file tải về nằm trên máy đó
 * và không nằm trong dữ liệu đồng bộ (tránh máy này "tưởng" đã sao lưu nhờ máy khác).
 */
export const BACKUP_REMIND_DAYS = 14;
const KEY = 'stc.lastBackupAt';

export function getLastBackupAt(): number | null {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function markBackupDone(at = Date.now()): void {
  try {
    localStorage.setItem(KEY, String(at));
  } catch {
    /* bỏ qua */
  }
}

/** Số ngày kể từ lần sao lưu gần nhất (null = chưa từng sao lưu trên máy này) */
export function daysSinceBackup(now = Date.now()): number | null {
  const at = getLastBackupAt();
  return at ? Math.floor((now - at) / 86_400_000) : null;
}
