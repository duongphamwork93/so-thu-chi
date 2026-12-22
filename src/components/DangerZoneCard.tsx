import React, { useEffect, useState } from 'react';
import { History, Trash2 } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { usePlus } from '../context/PlusContext';
import { ClearTransactionsModal } from './modals/ClearTransactionsModal';
import { PRE_CLEAR_KEY, VaultEntry, vaultGet } from '../utils/localVault';
import { showToast } from '../utils/toast';

/** Cài đặt → "Vùng nguy hiểm": Xoá hết giao dịch (gõ xác nhận + tự sao lưu) và khôi phục bản trước khi xoá. */
export const DangerZoneCard: React.FC = () => {
  const { data } = useFinance();
  const { importFullBackup } = usePlus();
  const [open, setOpen] = useState(false);
  const [backup, setBackup] = useState<VaultEntry | null>(null);

  const reload = () => vaultGet(PRE_CLEAR_KEY).then(setBackup);
  useEffect(() => {
    reload();
  }, []);

  const restore = () => {
    if (!backup) return;
    const when = new Date(backup.savedAt).toLocaleString('vi-VN');
    if (
      !window.confirm(
        `Khôi phục toàn bộ dữ liệu về lúc ${when} (${backup.txCount} giao dịch)?\nDữ liệu hiện tại sẽ được THAY THẾ bằng bản này.`
      )
    )
      return;
    const ok = importFullBackup(backup.json);
    if (ok) showToast('success', 'Đã khôi phục dữ liệu về trước khi xoá');
    else showToast('danger', 'Không khôi phục được', 'Bản sao lưu bị hỏng — hãy dùng file .json đã tải về.');
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-rose-200/80 dark:border-rose-900/60 shadow-sm space-y-3">
      <div>
        <h3 className="font-bold text-sm text-rose-700 dark:text-rose-300">Vùng nguy hiểm</h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Thao tác xoá toàn bộ — phải gõ xác nhận, app tự sao lưu trước khi xoá.
        </p>
      </div>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={data.records.length === 0}
        className="w-full min-h-[46px] px-4 rounded-2xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
      >
        <Trash2 size={16} /> Xóa hết giao dịch ({data.records.length.toLocaleString('vi-VN')})
      </button>
      {backup && (
        <button
          type="button"
          onClick={restore}
          className="w-full min-h-[46px] px-4 rounded-2xl bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <History size={16} /> Khôi phục bản trước khi xoá ({new Date(backup.savedAt).toLocaleDateString('vi-VN')} · {backup.txCount} giao dịch)
        </button>
      )}
      <ClearTransactionsModal
        isOpen={open}
        onClose={() => {
          setOpen(false);
          reload();
        }}
      />
    </div>
  );
};
