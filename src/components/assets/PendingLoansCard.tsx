import React, { useMemo, useState } from 'react';
import { Check, HandCoins, PencilLine, Tags, Users } from 'lucide-react';
import { PersonReceivePanel } from './PersonReceivePanel';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { getPendingLoans, markLoanReceivedNote, PendingLoan } from '../../utils/loans';
import { SPLIT_SEP } from '../../utils/txSplits';
import { defaultBufferAccountId } from '../../utils/incomeBuffer';
import { formatVND, getTodayDateString } from '../../utils/formatters';
import { showToast } from '../../utils/toast';

const dm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

/** Thẻ "Khoản Mua Hộ Chờ Thu Hồi" — 1 chạm "Đã nhận tiền" để ghi Thu nợ (trung tính) và gạch khoản. */
export const PendingLoansCard: React.FC<{ pastNote?: string }> = ({ pastNote }) => {
  const { data, addTransaction, updateTransaction, setTransactionsCategory, allExpenseCategories } = useFinance();
  // Chế độ "Không phải mua hộ": chọn nhiều khoản → đổi sang danh mục chi tiêu khác
  const [fixMode, setFixMode] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [newCat, setNewCat] = useState('mua_sam');
  const [withRefunds, setWithRefunds] = useState(true);
  const [groupPerson, setGroupPerson] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ txId: string; person: string; note: string } | null>(null);
  const { plus, updatePlus } = usePlus();
  const todayStr = getTodayDateString();
  const loans = useMemo(() => getPendingLoans(data, plus, todayStr), [data, plus, todayStr]);

  // Khoản Hoàn tiền đi kèm (cũng ghi "Cho vay / Mua hộ") trên cùng thẻ/ví với các khoản đã chọn
  const pickedIds = loans.filter(l => picked[l.txId]).map(l => l.txId);
  const pickedAccts = new Set(data.records.filter(r => picked[r.id]).map(r => r.accountId));
  const refundIds = data.records.filter(r => r.type === 'refund' && r.cat === 'cho_vay' && pickedAccts.has(r.accountId)).map(r => r.id);

  if (loans.length === 0) return null;

  const applyFix = () => {
    if (pickedIds.length === 0) return;
    const ids = withRefunds ? [...pickedIds, ...refundIds] : pickedIds;
    const n = setTransactionsCategory(ids, newCat);
    const name = allExpenseCategories.find(c => c.key === newCat)?.name || newCat;
    showToast('success', `Đã chuyển ${n} giao dịch sang “${name}”`, 'Số tiền & số dư thẻ giữ nguyên.');
    setPicked({});
    setFixMode(false);
  };
  const receiveAccountId = plus.buffer.accountId || defaultBufferAccountId(data);
  const receiveName = data.accts.find(a => a.id === receiveAccountId)?.name || 'ví';
  const total = loans.reduce((s, l) => s + l.amount, 0);

  const GENERIC = /^(chưa ghi tên|người thân|nguoi than|gia đình|khác)$/i;
  // Gộp theo người (cùng tên, không phân biệt hoa/thường) — để nhận 1 lần chuyển khoản cho nhiều khoản
  const keyOf = (p: string) => p.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
  const people: { key: string; name: string; loans: PendingLoan[]; sum: number }[] = [];
  loans.forEach(l => {
    if (GENERIC.test(l.person)) return;
    const k = keyOf(l.person);
    let g = people.find(x => x.key === k);
    if (!g) people.push((g = { key: k, name: l.person, loans: [], sum: 0 }));
    g.loans.push(l);
    g.sum += l.amount;
  });
  const activeGroup = groupPerson ? people.find(g => g.key === groupPerson) : undefined;
  const startEdit = (l: PendingLoan) => {
    const [base, itemId] = l.txId.split(SPLIT_SEP);
    // Món trong đơn gộp: tên món nằm trong danh sách tách món, không phải ghi chú của giao dịch gốc
    const itemName = itemId ? plus.txSplits?.[base]?.find(it => it.id === itemId)?.name : undefined;
    const tx = data.records.find(r => r.id === l.txId);
    setEditing({ txId: l.txId, person: GENERIC.test(l.person) ? '' : l.person, note: itemName ?? tx?.note ?? l.item ?? '' });
  };
  const saveEdit = () => {
    if (!editing) return;
    const person = editing.person.trim();
    const [base, itemId] = editing.txId.split(SPLIT_SEP);
    if (itemId) {
      // Món trong đơn gộp → đổi tên món & người nhờ ngay trong danh sách tách món
      updatePlus(prev => ({
        txSplits: {
          ...prev.txSplits,
          [base]: (prev.txSplits?.[base] || []).map(it => {
            if (it.id !== itemId) return it;
            const { counterparty: _old, ...rest } = it;
            return { ...rest, name: editing.note.trim() || it.name, ...(person ? { counterparty: person } : {}) };
          }),
        },
      }));
    } else updateTransaction(editing.txId, { counterparty: person || undefined, note: editing.note.trim() || undefined });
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
    // Ghi luôn vào khoản mua hộ: "✓ Đã nhận tiền hoàn dd/mm" → nhìn là biết, tránh ghi thu lặp
    markLoanReceivedNote(l.txId, todayStr, data.records, updateTransaction, updatePlus);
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
          {pastNote && <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{pastNote}</p>}
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Bấm "Đã nhận tiền" để ghi khoản thu vào {receiveName} (trung tính, không tính vào thu nhập).
          </p>
        </div>
      </div>

      {!fixMode && people.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
            <Users size={13} /> Người đó chuyển gộp 1 lần? Bấm tên để nhận tiền gộp:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {people.map(g => (
              <button
                key={g.key}
                type="button"
                onClick={() => setGroupPerson(v => (v === g.key ? null : g.key))}
                aria-pressed={groupPerson === g.key}
                className={`px-3 py-1.5 rounded-full text-xs font-bold border cursor-pointer active:scale-95 transition-all ${
                  groupPerson === g.key
                    ? 'bg-green-600 text-white border-green-600'
                    : 'bg-white dark:bg-slate-900 text-green-700 dark:text-green-300 border-green-300 dark:border-green-800'
                }`}
              >
                {g.name} · {g.loans.length} khoản · <span className="money-mask">{formatVND(g.sum)}</span>
              </button>
            ))}
          </div>
          {activeGroup && (
            <PersonReceivePanel
              key={activeGroup.key + activeGroup.loans.length}
              person={activeGroup.name}
              loans={activeGroup.loans}
              defaultAccountId={receiveAccountId || ''}
              onClose={() => setGroupPerson(null)}
            />
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          setFixMode(v => !v);
          setPicked({});
        }}
        className="w-full min-h-[38px] rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-xs font-bold text-amber-800 dark:text-amber-200 flex items-center justify-center gap-1.5 cursor-pointer"
      >
        <Tags size={14} /> {fixMode ? 'Thôi, không đổi' : 'Không phải mua hộ? Đổi danh mục nhiều khoản'}
      </button>

      {fixMode && (
        <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 space-y-2 text-xs" aria-label="Đổi danh mục khoản mua hộ">
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setPicked(Object.fromEntries(loans.map(l => [l.txId, true])))} className="px-2.5 py-1.5 rounded-full bg-amber-100 dark:bg-amber-950/60 font-bold cursor-pointer">
              Chọn tất cả ({loans.length})
            </button>
            <button
              type="button"
              onClick={() => setPicked(Object.fromEntries(loans.filter(l => GENERIC.test(l.person)).map(l => [l.txId, true])))}
              className="px-2.5 py-1.5 rounded-full bg-amber-100 dark:bg-amber-950/60 font-bold cursor-pointer"
            >
              Chọn các khoản “Chưa ghi tên”
            </button>
            <button type="button" onClick={() => setPicked({})} className="px-2.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 font-bold cursor-pointer">
              Bỏ chọn
            </button>
          </div>
          <label className="block font-semibold text-slate-600 dark:text-slate-300">
            Chuyển sang danh mục
            <select
              value={newCat}
              onChange={e => setNewCat(e.target.value)}
              className="mt-1 w-full min-h-[38px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-semibold"
              aria-label="Danh mục mới"
            >
              {allExpenseCategories
                .filter(c => c.key !== 'cho_vay')
                .map(c => (
                  <option key={c.key} value={c.key}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          {refundIds.length > 0 && (
            <label className="flex items-start gap-1.5 cursor-pointer">
              <input type="checkbox" className="mt-0.5" checked={withRefunds} onChange={e => setWithRefunds(e.target.checked)} aria-label="Đổi luôn khoản hoàn tiền" />
              <span>Đổi luôn {refundIds.length} khoản “Hoàn trả” (đang ghi Cho vay / Mua hộ) trên cùng thẻ — để tiền hoàn trừ đúng vào danh mục mới</span>
            </label>
          )}
          <button
            type="button"
            onClick={applyFix}
            disabled={pickedIds.length === 0}
            className="w-full min-h-[40px] rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white text-sm font-bold cursor-pointer"
          >
            Đổi {pickedIds.length} khoản{withRefunds && refundIds.length && pickedIds.length ? ` + ${refundIds.length} khoản hoàn` : ''}
          </button>
          <p className="text-[10px] text-slate-500">Chỉ đổi danh mục — số tiền, ngày, trạng thái báo cáo và dư nợ thẻ giữ nguyên.</p>
        </div>
      )}

      <ul className="space-y-2">
        {loans.map(l => {
          const generic = GENERIC.test(l.person);
          const isEditing = editing?.txId === l.txId;
          return (
            <li key={l.txId} className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-amber-100 dark:border-amber-900/50 space-y-2">
              <div className="flex items-start gap-3">
                {fixMode && (
                  <input
                    type="checkbox"
                    className="mt-1 w-4 h-4 shrink-0"
                    checked={Boolean(picked[l.txId])}
                    onChange={e => setPicked(p => ({ ...p, [l.txId]: e.target.checked }))}
                    aria-label={`Chọn khoản ${l.item} ${l.amount}`}
                  />
                )}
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

              {fixMode ? null : isEditing ? (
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
