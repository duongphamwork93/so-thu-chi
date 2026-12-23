import { BACKUP_REMIND_DAYS, daysSinceBackup, getLastBackupAt } from '../utils/backupReminder';
import React, { useMemo, useRef, useState } from 'react';
import { Download, FileInput, FileSpreadsheet, Upload } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { usePlus } from '../context/PlusContext';
import { ExcelExportModal } from './modals/ExcelExportModal';
import { BankImportModal } from './modals/BankImportModal';
import { showToast } from '../utils/toast';
import { getTodayDateString } from '../utils/formatters';

/** Khu "Sao lưu & Khôi phục": JSON đầy đủ (sổ chính + Sổ Plus), Excel giao dịch, khôi phục JSON. */
export const BackupRestoreCard: React.FC = () => {
  const { data } = useFinance();
  const { exportFullBackup, importFullBackup, getRangeForMonth } = usePlus();
  const fileRef = useRef<HTMLInputElement>(null);
  const [excelOpen, setExcelOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  // Danh sách kỳ/tháng: từ tháng hiện tại lùi về tháng có giao dịch cũ nhất
  const monthOptions = useMemo(() => {
    const now = getTodayDateString().slice(0, 7);
    const oldest = data.records.reduce((m, r) => (r.date && r.date.slice(0, 7) < m ? r.date.slice(0, 7) : m), now);
    const out: string[] = [];
    let [y, m] = now.split('-').map(Number);
    // thêm 1 tháng tới để có kỳ lương đang chạy (nếu tính theo kỳ lương)
    let [ny, nm] = m === 12 ? [y + 1, 1] : [y, m + 1];
    const next = `${ny}-${String(nm).padStart(2, '0')}`;
    if (data.records.some(r => r.date && r.date >= getRangeForMonth(next).start)) out.push(next);
    for (let i = 0; i < 120; i++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      out.push(key);
      if (key <= oldest) break;
      [y, m] = m === 1 ? [y - 1, 12] : [y, m - 1];
    }
    return out.map(k => ({ key: k, range: getRangeForMonth(k) }));
  }, [data.records, getRangeForMonth]);
  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (
      !confirm(
        'Khôi phục sẽ THAY THẾ toàn bộ dữ liệu hiện tại bằng dữ liệu trong file.\nNên "Xuất JSON" bản hiện tại trước khi khôi phục. Tiếp tục?'
      )
    ) {
      return;
    }
    const reader = new FileReader();
    reader.onload = ev => {
      const ok = importFullBackup(String(ev.target?.result || ''));
      if (ok) showToast('success', 'Đã khôi phục dữ liệu từ file sao lưu');
      else showToast('danger', 'File sao lưu không hợp lệ', 'Vui lòng chọn đúng file .json đã xuất từ Sổ Thu Chi.');
    };
    reader.readAsText(file);
  };

  const btn =
    'min-h-[56px] p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 text-left transition-colors active:scale-[0.98] cursor-pointer';

  return (
    <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-3">
      <div>
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">Sao Lưu & Khôi Phục Dữ Liệu</h4>
        <p className="text-[11px] text-slate-400 mt-0.5">
          File JSON chứa toàn bộ sổ (kể cả kịch bản chia lương, hạn mức thẻ, quỹ mục tiêu). File Excel mở được bằng Excel / Google Sheets / Numbers.
        </p>
        {(() => {
          const at = getLastBackupAt();
          const days = daysSinceBackup();
          return (
            <p className={`text-[11px] mt-1 font-semibold ${days === null || days >= BACKUP_REMIND_DAYS ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
              {at
                ? `Sao lưu JSON gần nhất trên máy này: ${new Date(at).toLocaleDateString('vi-VN')} (${days} ngày trước). App nhắc lại sau ${BACKUP_REMIND_DAYS} ngày.`
                : `Máy này chưa sao lưu JSON lần nào. Nên sao lưu ít nhất ${BACKUP_REMIND_DAYS} ngày một lần.`}
            </p>
          );
        })()}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button type="button" onClick={exportFullBackup} className={btn}>
          <span className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-950 text-emerald-600 flex items-center justify-center shrink-0">
            <Download size={18} />
          </span>
          <span>
            <span className="block text-xs sm:text-sm font-bold text-slate-900 dark:text-white">Xuất dữ liệu (JSON)</span>
            <span className="block text-[11px] text-slate-400">Bản sao lưu đầy đủ</span>
          </span>
        </button>

        <button type="button" onClick={() => setExcelOpen(true)} className={btn}>
          <span className="w-9 h-9 rounded-xl bg-sky-100 dark:bg-sky-950 text-sky-600 flex items-center justify-center shrink-0">
            <FileSpreadsheet size={18} />
          </span>
          <span>
            <span className="block text-xs sm:text-sm font-bold text-slate-900 dark:text-white">Xuất giao dịch (Excel)</span>
            <span className="block text-[11px] text-slate-400">Theo tài khoản / thẻ & kỳ sao kê</span>
          </span>
        </button>

        <button type="button" onClick={() => setImportOpen(true)} className={btn}>
          <span className="w-9 h-9 rounded-xl bg-violet-100 dark:bg-violet-950 text-violet-600 flex items-center justify-center shrink-0">
            <FileInput size={18} />
          </span>
          <span>
            <span className="block text-xs sm:text-sm font-bold text-slate-900 dark:text-white">Nhập dữ liệu / sao kê (Excel)</span>
            <span className="block text-[11px] text-slate-400">Techcombank, VIB Max &amp; file đồng bộ · tự nhận diện</span>
          </span>
        </button>

        <button type="button" onClick={() => fileRef.current?.click()} className={btn}>
          <span className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-600 flex items-center justify-center shrink-0">
            <Upload size={18} />
          </span>
          <span>
            <span className="block text-xs sm:text-sm font-bold text-slate-900 dark:text-white">Khôi phục dữ liệu</span>
            <span className="block text-[11px] text-slate-400">Chọn file .json đã xuất</span>
          </span>
        </button>
        <input ref={fileRef} type="file" accept=".json,application/json" onChange={handleFile} className="hidden" />
      </div>
      <ExcelExportModal isOpen={excelOpen} onClose={() => setExcelOpen(false)} monthOptions={monthOptions} />
      <BankImportModal isOpen={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
};
