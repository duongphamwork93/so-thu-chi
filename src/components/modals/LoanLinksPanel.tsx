import React, { useMemo } from 'react';
import { HandCoins } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { getLoanLinks } from '../../utils/loans';
import { baseTxId } from '../../utils/txSplits';
import { formatVND } from '../../utils/formatters';

const dmy = (s?: string) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');

/**
 * Chi tiết liên kết MUA HỘ ↔ THU LẠI TIỀN (chỉ xem, không sửa dữ liệu):
 * - Mở khoản thu nợ → liệt kê các món mua hộ đã được thu lại bằng khoản này.
 * - Mở khoản mua hộ (hoặc đơn gộp có món mua hộ) → hiện đã nhận tiền hoàn ngày nào, bao nhiêu.
 */
export const LoanLinksPanel: React.FC<{ txId: string }> = ({ txId }) => {
  const { data } = useFinance();
  const { plus } = usePlus();
  const links = useMemo(() => getLoanLinks(data, plus), [data, plus]);
  const srcName = (id?: string) => data.cards.find(c => c.id === id)?.name || data.accts.find(a => a.id === id)?.name || '';

  const asRepayment = links.filter(l => l.repId === txId);
  const asLoan = links.filter(l => baseTxId(l.loanId) === txId);
  if (!asRepayment.length && !asLoan.length) return null;

  const box = 'rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2';
  const head = 'flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300';
  const row = 'flex items-start justify-between gap-3 text-xs text-slate-700 dark:text-slate-200';
  const sub = 'text-[11px] text-slate-500 dark:text-slate-400';

  return (
    <div className="space-y-2">
      {asRepayment.length > 0 && (
        <div className={box}>
          <div className={head}>
            <HandCoins size={14} /> Khoản này thu lại tiền mua hộ cho {asRepayment.length} món
          </div>
          {asRepayment.map(l => (
            <div key={l.loanId} className={row}>
              <div className="min-w-0">
                <div className="font-semibold break-words">{l.loan?.note || 'Mua hộ'}</div>
                <div className={sub}>
                  Mua ngày {dmy(l.loan?.date)}
                  {srcName(l.loan?.accountId) ? ` · ${srcName(l.loan?.accountId)}` : ''}
                  {l.loan?.counterparty ? ` · ${l.loan.counterparty}` : ''}
                  {l.auto ? ' · app tự ghép' : ''}
                </div>
              </div>
              <div className="font-bold tabular-nums shrink-0">{formatVND(l.amount)}</div>
            </div>
          ))}
          {(() => {
            const sum = asRepayment.reduce((s, l) => s + l.amount, 0);
            const rep = asRepayment[0].rep;
            const extra = rep ? Math.round(rep.amount) - sum : 0;
            return extra > 1000 ? <div className={sub}>Còn {formatVND(extra)} chưa gắn với món mua hộ nào.</div> : null;
          })()}
        </div>
      )}
      {asLoan.length > 0 && (
        <div className={box}>
          <div className={head}>
            <HandCoins size={14} /> Đã nhận tiền hoàn
          </div>
          {asLoan.map(l => (
            <div key={l.loanId + l.repId} className={row}>
              <div className="min-w-0">
                <div className="font-semibold break-words">{l.loan?.note || 'Mua hộ'}</div>
                <div className={sub}>
                  Nhận ngày {dmy(l.rep?.date)}
                  {srcName(l.rep?.accountId) ? ` vào ${srcName(l.rep?.accountId)}` : ''}
                  {l.rep?.note ? ` · “${l.rep.note}”` : ''}
                </div>
              </div>
              <div className="font-bold tabular-nums shrink-0">{formatVND(l.amount)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
