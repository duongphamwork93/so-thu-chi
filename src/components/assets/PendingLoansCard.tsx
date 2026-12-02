import React, { useMemo, useState } from 'react';
import { Check, HandCoins, PencilLine } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { getPendingLoans, PendingLoan } from '../../utils/loans';
import { defaultBufferAccountId } from '../../utils/incomeBuffer';
import { formatVND, getTodayDateString } from '../../utils/formatters';
import { showToast } from '../../utils/toast';

const dm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

/** Thẻ "Khoản Mua Hộ Chờ Thu Hồi" — 1 chạm "Đã nhận tiền" để ghi Thu nợ (trung tính) và gạch khoản. */
export const PendingLoansCard: React.FC = () => {
  const { data, addTransaction, updateTransaction } = useFinance();
  const [editing, setEditing] = useState<{ txId: string; person: string; note: string } | null>(null);
  const { plus, updatePlus } = usePlus();
  const todayStr = getTodayDateString();
  const loans = useMemo(() => getPendingLoans(data, plus, todayStr), [data, plus, todayStr]);

  if (loans.length === 0) return null;

  const receiveAccountId = plus.buffer.accountId || defaultBufferAccountId(data);
  const receiveName = data.accts.find(a => a.id === receiveAccountId)?.name || 'ví';
  const total = loans.reduce((s, l) => s + l.amount, 0);

  const GENERIC = /^(chưa ghi tên|người thân|nguoi than|gia đình|khác)$/i;
  const startEdit = (l: PendingLoan) => {
    const tx = data.records.find(r => r.id === l.txId);
    setEditing({ txId: l.txId, person: GENERIC.test(l.person) ? '' : l.person, note: tx?.note || l.item || '' });
  };
  const saveEdit = () => {
    if (!editing) return;
    const person = editing.person.trim();
    updateTransaction(editing.txId, { counterparty: person || undefined, note: editing.note.trim() || undefined });
    showToast('success', person ? `Đã gắn tên: ${person}` : 'Đã cập nhật ghi chú');
    setEditing(null);
  };

  const markReceived = (l: PendingLoan) => {
    const tx = addTransaction({
      type: 'in',
      cat: 'thu_no',
      amount: l.amount,
      date: todayStr,
      note: `Thu tiền mua hộ: ${l.person}${l.item ? ` – ${l.item}` : ''}`,
      counterparty: l.person !== 'Chưa ghi tên' ? l.person : undefined,
      accountId: receiveAccountId,
      // Trung tính: hoàn lại tiền đã ứng, không phải thu nhập mới
      excludeFromReport: true,
    });
    updatePlus(prev => ({ loanSettled: { ...prev.loanSettled, [l.txId]: tx.id } }));
    showToast('success', `Đã nhận ${formatVND(l.amount)} từ ${l.person}`, `Cộng vào ${receiveName} · không tính là thu nhập.`);
  };

  return (
    <section className="bg-amber-50/80 dark:bg-amber-950/30 rounded-3xl p-4 sm:p-5 border border-amber-200 dark:border-amber-800 shadow-sm space-y-3">
      <div className="flex items-start gap-2">
        <HandCoins size={18} className="text-amber-600 shrink-0 mt-0.5" />
        <div className="min-w-0">
          <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white leading-snug">
            Khoản Mua Hộ Chờ Thu Hồi{' '}
            <span className="text-amber-700 dark:text-amber-300">
              (Tổng: <span className="money-mask">{formatVND(total)}</span>)
            </span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Bấm "Đã nhận tiền" để ghi khoản thu vào {receiveName} (trung tính, không tính vào thu nhập).
          </p>
        </div>
      </div>

      <ul className="space-y-2">
        {loans.map(l => {
          const generic = GENERIC.test(l.person);
          const isEditing = editing?.txId === l.txId;
          return (
            <li key={l.txId} className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-amber-100 dark:border-amber-900/50 space-y-2">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-bold leading-snug ${generic ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-white'}`}>
                    {l.person}
                    {generic && <span className="ml-1 text-[10px] font-semibold">· chưa rõ ai nhờ</span>}
                  </p>
                  {l.item && <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug break-words">{l.item}</p>}
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {dm(l.date)} · {l.daysAgo} ngày trước{l.sourceName ? ` · ${l.sourceName}` : ''}
                  </p>
                </div>
                <span className="money-mask text-sm font-extrabold text-amber-700 dark:text-amber-300 tabular-nums shrink-0">
                  {formatVND(l.amount)}
                </span>
              </div>

              {isEditing ? (
                <div className="space-y-1.5">
                  <input
                    autoFocus
                    value={editing.person}
                    onChange={e => setEditing({ ...editing, person: e.target.value })}
                    onKeyDown={e => e.key === 'Enter' && saveEdit()}
                    placeholder="Tên người nhờ mua hộ (VD: Chị Hà)"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-800 text-sm"
                  />
                  <input
                    value={editing.note}
                    onChange={e => setEditing({ ...editing, note: e.target.value })}
                    onKeyDown={e => e.key === 'Enter' && saveEdit()}
                    placeholder="Ghi chú (món hàng)"
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <button type="button" onClick={() => setEditing(null)} className="min-h-[36px] rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold cursor-pointer">
                      Huỷ
                    </button>
                    <button type="button" onClick={saveEdit} className="min-h-[36px] rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer">
                      Lưu
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => startEdit(l)}
                    className={`min-h-[36px] px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer ${
                      generic
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <PencilLine size={14} /> Đổi tên / Ghi chú
                  </button>
                  <button
                    type="button"
                    onClick={() => markReceived(l)}
                    className="min-h-[36px] px-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                  >
                    <Check size={14} /> Đã nhận tiền
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
