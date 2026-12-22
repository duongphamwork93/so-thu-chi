import React, { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { getLatestStatementDate } from '../../utils/creditCardStatement';
import { formatVND, getTodayDateString } from '../../utils/formatters';
import { buildLedgerRows, exportLedgerXLSX, ledgerFileName, ledgerOpeningBalance } from '../../utils/ledgerExport';
import { addDays } from '../../utils/period';
import { reportLines } from '../../utils/ledgerMath';
import { getBeneficiaries } from '../../constants/beneficiaries';
import { showToast } from '../../utils/toast';
import { BottomSheet, inputClass, labelClass } from '../ui/BottomSheet';

interface MonthOption {
  key: string;
  range: { start: string; end: string; label: string; rangeLabel: string };
}

const pad = (n: number) => String(n).padStart(2, '0');
const monthBounds = (offset: number) => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const ym = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  return { from: `${ym}-01`, to: `${ym}-${pad(last)}` };
};

/** Xuất giao dịch ra Excel theo Tài khoản/Thẻ và khoảng thời gian (kể cả kỳ sao kê Từ ngày – Đến ngày). */
export const ExcelExportModal: React.FC<{ isOpen: boolean; onClose: () => void; monthOptions: MonthOption[] }> = ({
  isOpen,
  onClose,
  monthOptions,
}) => {
  const { data, categoryMap } = useFinance();
  const { plus } = usePlus();
  const [accountId, setAccountId] = useState('all');
  const [period, setPeriod] = useState('all'); // all | thisMonth | lastMonth | m:YYYY-MM | custom
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setAccountId('all');
    setPeriod('all');
    setFrom('');
    setTo('');
  }, [isOpen]);

  const card = data.cards.find(c => c.id === accountId);

  const range = useMemo<{ from?: string; to?: string }>(() => {
    if (period === 'thisMonth') return monthBounds(0);
    if (period === 'lastMonth') return monthBounds(-1);
    if (period.startsWith('m:')) {
      const o = monthOptions.find(x => x.key === period.slice(2));
      return o ? { from: o.range.start, to: o.range.end } : {};
    }
    if (period === 'custom') return { from: from || undefined, to: to || undefined };
    return {};
  }, [period, from, to, monthOptions]);

  const rows = useMemo(
    () => buildLedgerRows(data, categoryMap, { accountId, from: range.from, to: range.to, deletedTxIds: plus.deletedTxIds }),
    [data, categoryMap, accountId, range.from, range.to, plus.deletedTxIds]
  );
  const opening = useMemo(
    () => ledgerOpeningBalance(
        data,
        categoryMap,
        { accountId, from: range.from, to: range.to, deletedTxIds: plus.deletedTxIds },
        plus.openings?.[accountId]
      ),
    [data, categoryMap, accountId, range.from, range.to, plus.deletedTxIds, plus.openings]
  );
  const sumMinus = rows.reduce((s, r) => s + r.minus, 0);
  const sumPlus = rows.reduce((s, r) => s + r.plus, 0);
  const badRange = Boolean(range.from && range.to && range.from > range.to);

  const fillStatement = () => {
    if (!card) return;
    const today = getTodayDateString();
    const latest = getLatestStatementDate(card.statementDay, today);
    const prev = getLatestStatementDate(card.statementDay, addDays(latest, -1));
    setPeriod('custom');
    setFrom(addDays(prev, 1));
    setTo(latest);
  };

  const accountLabel = accountId === 'all' ? 'all' : card?.name || data.accts.find(a => a.id === accountId)?.name || 'TaiKhoan';

  const download = () => {
    if (rows.length === 0 || badRange) return;
    const fileName = ledgerFileName(accountLabel, range.from, range.to, getTodayDateString());
    // Sheet 2 "Thu chi theo món": cùng bộ hàm tính với app → tổng thu / chi khớp màn hình
    const deleted = plus.deletedTxIds || {};
    const lines = reportLines(data.records, plus).filter(l => {
      if (!l.date || (range.from && l.date < range.from) || (range.to && l.date > range.to)) return false;
      if (accountId !== 'all' && l.accountId !== accountId) return false;
      const del = deleted[l.id.split('#')[0]];
      return !(del !== undefined && (l.createdAt || 0) <= del);
    });
    const people = Object.fromEntries(
      getBeneficiaries(data.settings.memberNames, data.settings.customMembers).map(b => [b.key, b.label || b.key])
    );
    const nameOf = (id?: string) =>
      (id && (data.accts.find(a => a.id === id)?.name || data.cards.find(c => c.id === id)?.name)) || '';
    exportLedgerXLSX(
      rows,
      { accountLabel, from: range.from, to: range.to, fileName, opening, isCard: Boolean(card) },
      { lines, categoryMap, nameOf, personOf: k => people[k || 'family'] || 'Gia đình' }
    );
    showToast('success', `Đã xuất ${rows.length} giao dịch`, fileName);
    onClose();
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Xuất giao dịch (Excel)"
      subtitle="Lọc theo tài khoản / thẻ và kỳ sao kê để đối soát"
      footer={
        <button
          type="button"
          onClick={download}
          disabled={rows.length === 0 || badRange}
          className="w-full min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <FileSpreadsheet size={16} /> Tải file Excel (.xlsx)
        </button>
      }
    >
      <div>
        <label className={labelClass}>Tài khoản / Thẻ</label>
        <select className={inputClass} value={accountId} onChange={e => setAccountId(e.target.value)} aria-label="Chọn tài khoản hoặc thẻ">
          <option value="all">Tất cả tài khoản / thẻ</option>
          {data.cards.length > 0 && (
            <optgroup label="Thẻ tín dụng">
              {data.cards.map(c => (
                <option key={c.id} value={c.id}>
                  💳 {c.name}
                </option>
              ))}
            </optgroup>
          )}
          {data.accts.length > 0 && (
            <optgroup label="Tài khoản ngân hàng / Ví">
              {data.accts.map(a => (
                <option key={a.id} value={a.id}>
                  🏦 {a.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        {card && (
          <p className="text-[11px] text-slate-500 mt-1">
            Gồm cả khoản quẹt thẻ, hoàn tiền về thẻ và các lần thanh toán nợ thẻ này (từ ví khác).
          </p>
        )}
      </div>

      <div>
        <label className={labelClass}>Thời gian</label>
        <select className={inputClass} value={period} onChange={e => setPeriod(e.target.value)} aria-label="Chọn thời gian">
          <option value="all">Tất cả lịch sử</option>
          <option value="thisMonth">Tháng này</option>
          <option value="lastMonth">Tháng trước</option>
          <option value="custom">Tùy chọn theo kỳ sao kê (Từ ngày – Đến ngày)</option>
          {monthOptions.length > 0 && (
            <optgroup label="Theo tháng / kỳ lương">
              {monthOptions.map(o => (
                <option key={o.key} value={`m:${o.key}`}>
                  {o.range.label} ({o.range.rangeLabel})
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>

      {period === 'custom' && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={labelClass}>Từ ngày</label>
              <input type="date" className={inputClass} value={from} onChange={e => setFrom(e.target.value)} aria-label="Từ ngày" />
            </div>
            <div>
              <label className={labelClass}>Đến ngày</label>
              <input type="date" className={inputClass} value={to} onChange={e => setTo(e.target.value)} aria-label="Đến ngày" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">Để trống “Từ ngày” = xuất từ đầu lịch sử đến hết “Đến ngày”.</p>
          {card && (
            <button
              type="button"
              onClick={fillStatement}
              className="w-full min-h-[38px] rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-xs font-bold cursor-pointer"
            >
              Điền kỳ sao kê gần nhất của {card.name} (chốt ngày {card.statementDay})
            </button>
          )}
          {badRange && <p className="text-[11px] font-semibold text-rose-600">“Từ ngày” đang sau “Đến ngày”.</p>}
        </div>
      )}

      <div
        className={`p-3 rounded-2xl border text-xs ${
          rows.length ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800' : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700'
        }`}
      >
        <p className="font-bold text-slate-800 dark:text-slate-100">
          {rows.length ? `Tìm thấy ${rows.length} giao dịch phù hợp` : 'Không có giao dịch nào phù hợp'}
        </p>
        {rows.length > 0 && (
          <p className="text-slate-500 mt-0.5 tabular-nums">
            Phát sinh có <span className="money-mask font-semibold text-green-600">+{formatVND(sumPlus)}</span> · Phát sinh nợ{' '}
            <span className="money-mask font-semibold text-rose-600">−{formatVND(sumMinus)}</span>
          </p>
        )}
        {opening !== null && (
          <p className="text-slate-500 mt-0.5 tabular-nums">
            {card ? 'Dư nợ' : 'Số dư'} đầu kỳ <span className="money-mask font-semibold text-slate-800 dark:text-slate-100">{formatVND(opening)}</span>{' '}
            → cuối kỳ{' '}
            <span className="money-mask font-semibold text-slate-800 dark:text-slate-100">
              {formatVND(card ? opening + sumMinus - sumPlus : opening + sumPlus - sumMinus)}
            </span>
          </p>
        )}
      </div>
    </BottomSheet>
  );
};
