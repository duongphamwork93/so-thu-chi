// Kho sao lưu cục bộ trên máy (IndexedDB) — giữ bản sao lưu tự động ngay TRƯỚC khi "Xóa hết giao dịch",
// để có thể khôi phục lại trong app. Lỗi (trình duyệt chặn bộ nhớ, chế độ riêng tư…) không làm hỏng thao tác chính.
const DB = 'sothuchi-vault';
const STORE = 'backups';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export interface VaultEntry {
  json: string;
  savedAt: number;
  txCount: number;
}

export async function vaultPut(key: string, entry: VaultEntry): Promise<boolean> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(entry, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function vaultGet(key: string): Promise<VaultEntry | null> {
  try {
    const db = await open();
    return await new Promise<VaultEntry | null>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as VaultEntry) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export const PRE_CLEAR_KEY = 'before-clear-all';
