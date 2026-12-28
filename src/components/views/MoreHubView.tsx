import React from 'react';
import { Bot, Settings as SettingsIcon, Tag, ChevronRight, CalendarClock } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { BackupRestoreCard } from '../BackupRestoreCard';

interface MoreHubViewProps {
  onNavigateSub: (sub: 'assets' | 'ai' | 'settings' | 'categories') => void;
  onOpenRecurring?: () => void;
}

/**
 * Trang "Khác": danh sách gọn các mục không có sẵn ở thanh dưới.
 * Tài sản, tài khoản đăng nhập, ẩn số tiền và tổng tiền đã có ở thanh trên / thanh dưới
 * nên không lặp lại ở đây.
 */
export const MoreHubView: React.FC<MoreHubViewProps> = ({ onNavigateSub, onOpenRecurring }) => {
  const { data } = useFinance();

  const recurringHint =
    data.recs.length > 0
      ? `${data.recs.filter(r => r.autoRecord !== false).length} khoản tự ghi sổ hằng tháng`
      : 'Điện, nước, học phí… tự ghi sổ mỗi tháng';

  const rows: {
    key: string;
    label: string;
    hint: string;
    Icon: React.ComponentType<{ size?: number }>;
    tone: string;
    onClick: () => void;
  }[] = [
    ...(onOpenRecurring
      ? [
          {
            key: 'recurring',
            label: 'Khoản chi định kỳ',
            hint: recurringHint,
            Icon: CalendarClock,
            tone: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400',
            onClick: onOpenRecurring,
          },
        ]
      : []),
    {
      key: 'categories',
      label: 'Danh mục thu chi',
      hint: 'Sửa tên, đổi hũ, thêm / ẩn danh mục',
      Icon: Tag,
      tone: 'bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400',
      onClick: () => onNavigateSub('categories'),
    },
    {
      key: 'ai',
      label: 'Trợ lý AI',
      hint: 'Nhận xét chi tiêu, quét hóa đơn',
      Icon: Bot,
      tone: 'bg-violet-100 dark:bg-violet-950/60 text-violet-600 dark:text-violet-400',
      onClick: () => onNavigateSub('ai'),
    },
    {
      key: 'settings',
      label: 'Cài đặt',
      hint: 'Tên sổ, thành viên, ngân sách, giao diện',
      Icon: SettingsIcon,
      tone: 'bg-cyan-100 dark:bg-cyan-950/60 text-cyan-600 dark:text-cyan-400',
      onClick: () => onNavigateSub('settings'),
    },
  ];

  return (
    <div className="space-y-4 pb-36">
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
        {rows.map(({ key, label, hint, Icon, tone, onClick }) => (
          <button
            key={key}
            type="button"
            onClick={onClick}
            className="w-full min-h-[64px] px-4 py-3 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 active:bg-slate-100 dark:active:bg-slate-800 transition-colors cursor-pointer"
          >
            <span className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${tone}`}>
              <Icon size={20} />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-bold text-slate-900 dark:text-white">{label}</span>
              <span className="block text-[11px] text-slate-500 truncate">{hint}</span>
            </span>
            <ChevronRight size={18} className="text-slate-400 shrink-0" />
          </button>
        ))}
      </div>

      {/* Sao lưu & Khôi phục (JSON / Excel) */}
      <BackupRestoreCard />
    </div>
  );
};
