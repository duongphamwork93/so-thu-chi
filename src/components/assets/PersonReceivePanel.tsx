import React, { useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import { Transaction } from '../../types/finance';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { markLoanReceivedNote, PendingLoan } from '../../utils/loans';
import { formatVND, getTodayDateString } from '../../utils/formatters';
import { showToast } from '../../utils/toast';

const dm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const fmt = (n: number) => (n ? n.toLocaleString('vi-VN') : '');

type ExtraMode = 'gift' | 'neutral';

/**
 * Nhận tiền GỘP của một người cho nhiều khoản mua hộ:
 * - 1 dòng "Thu nợ" (trung tính) = tổng các khoản đã chọn → gạch hết các khoản đó
 * - Nếu chuyển THỪA: thêm 1 dòng riêng cho phần thừa (được cho/tặng – tính thu nhập, hoặc tiền vào khác – không tính)
 * - Nếu chuyển THIẾU: bỏ tích bớt khoản, hoặc chọn "coi như xong" (ghi đúng số thực nhận)
 */
export const PersonReceivePanel: React.FC<{
  person: string;
  loans: PendingLoan[];
  defaultAccountId: string;
  onClose: () => void;
}> = ({ person, loans, defaultAccountId, onClose }) => {
  const { data, importBankItems, updateTransaction } = useFinance();
  const { updatePlus } = usePlus();
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries(loans.map(l => [l.txId, true])));
  const chosen = loans.filter(l => picked[l.txId]);
  const due = chosen.reduce((s, l) => s + l.amount, 0);
  const [received, setReceived] = useState<number>(due);
  const [touched, setTouched] = useState(false);
  const amount = touched ? received : due;
  const [accountId, setAccountId] = useState(defaultAccountId || data.accts.find(a => a.type !== 'invest')?.id || '');
  const [date, setDate] = useState(getTodayDateString());
  const [extraMode, setExtraMode] = useState<ExtraMode>('gift');
  const [acceptShort, setAcceptShort] = useState(false);

  const accounts = useMemo(() => data.accts.filter(a => a.type !== 'invest'), [data.accts]);
  const extra = Math.max(0, amount - due);
  const short = Math.max(0, due - amount);
  const canSave = chosen.length > 0 && amount > 0 && Boolean(accountId) && (short === 0 || acceptShort);

  const save = () => {
    if (!canSave) return;
    const items = chosen.map(l => (l.item || '').trim()).filter(Boolean);
    const list = items.slice(0, 4).join('; ') + (items.length > 4 ? `; +${items.length - 4} khoản` : '');
    const repay = Math.min(amount, due);
    const base = {
      date,
      accountId,
      counterparty: person,
    };
    const out: Transaction[] = [];
    importBankItems(
      [
        {
          kind: 'tx',
          tx: {
            ...base,
            type: 'in',
            cat: 'thu_no',
            amount: repay,
            note:
              `Thu tiền mua hộ gộp ${chosen.length} khoản: ${person}` +
              (list ? ` – ${list}` : '') +
              (short ? ` (thiếu ${formatVND(short)}, coi như xong)` : ''),
            // Trung tính: hoàn lại tiền đã ứng, không phải thu nhập mới
            excludeFromReport: true,
          },
        },
        ...(extra > 0
          ? [
              {
                kind: 'tx' as const,
                tx: {
                  ...base,
                  type: 'in' as const,
                  cat: extraMode === 'gift' ? 'duoc_tang' : 'thu_khac',
                  amount: extra,
                  note: `${person} chuyển dư khi trả tiền mua hộ${extraMode === 'gift' ? ' – coi như cho' : ''}`,
                  ...(extraMode === 'neutral' ? { excludeFromReport: true } : {}),
                },
              },
            ]
          : []),
      ],
      out
    );
    const repayTx = out[0];
    if (!repayTx) {
      showToast('warning', 'Chưa ghi được khoản nhận', 'Thử lại sau vài giây.');
      return;
    }
    const extraTx = out[1];
    updatePlus(prev => ({
      loanSettled: {
        ...prev.loanSettled,
        ...Object.fromEntries(chosen.map(l => [l.txId, repayTx.id])),
        // Đánh dấu dòng tiền thừa là "đã dùng" để không bị nhận nhầm là tiền trả cho khoản mua hộ sau này
        ...(extraTx ? { [`extra_${extraTx.id}`]: extraTx.id } : {}),
      },
    }));
    chosen.forEach(l => markLoanReceivedNote(l.txId, date, data.records, updateTransaction, updatePlus));
    const accName = data.accts.find(a => a.id === accountId)?.name || 'ví';
    showToast(
      'success',
      `Đã nhận ${formatVND(amount)} từ ${person} · gạch ${chosen.length} khoản`,
      extra > 0
        ? `${formatVND(repay)} thu nợ (không tính thu nhập) + ${formatVND(extra)} ${extraMode === 'gift' ? 'được cho (tính thu nhập)' : 'tiền vào khác (không tính thu nhập)'} → ${accName}`
        : `Cộng vào ${accName} · không tính là thu nhập.`
    );
    onClose();
  };

  return (
    <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border-2 border-green-500/60 space-y-2.5 text-xs" aria-label={`Nhận tiền gộp từ ${person}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-extrabold text-slate-900 dark:text-white">Nhận tiền gộp · {person}</p>
        <button type="button" onClick={onClose} aria-label="Đóng" className="p-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
          <X size={16} />
        </button>
      </div>

      <ul className="space-y-1">
        {loans.map(l => (
          <li key={l.txId}>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5 w-4 h-4 shrink-0"
                checked={Boolean(picked[l.txId])}
                onChange={e => setPicked(p => ({ ...p, [l.txId]: e.target.checked }))}
                aria-label={`Chọn khoản ${l.item} ${l.amount}`}
              />
              <span className="flex-1 min-w-0 text-slate-600 dark:text-slate-300 leading-snug">
                <span className="text-slate-400">{dm(l.date)}</span> · {l.item || 'Mua hộ'}
              </span>
              <span className="money-mask font-bold tabular-nums text-amber-700 dark:text-amber-300 shrink-0">{formatVND(l.amount)}</span>
            </label>
          </li>
        ))}
      </ul>

      <div className="flex justify-between items-center px-2.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 font-bold">
        <span>Tổng {chosen.length} khoản cần thu</span>
        <span className="money-mask tabular-nums text-amber-700 dark:text-amber-300">{formatVND(due)}</span>
      </div>

      <label className="block font-semibold text-slate-600 dark:text-slate-300">
        Số tiền {person} thực chuyển
        <div className="mt-1 relative">
          <input
            type="text"
            inputMode="numeric"
            value={fmt(amount)}
            onChange={e => {
              setTouched(true);
              setReceived(Number(e.target.value.replace(/\D/g, '')) || 0);
            }}
            aria-label="Số tiền thực nhận"
            className="w-full min-h-[42px] pl-3 pr-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-base font-extrabold tabular-nums"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">đ</span>
        </div>
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="block font-semibold text-slate-600 dark:text-slate-300">
          Nhận vào
          <select
            value={accountId}
            onChange={e => setAccountId(e.target.value)}
            aria-label="Tài khoản nhận"
            className="mt-1 w-full min-h-[38px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
          >
            {accounts.map(a => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block font-semibold text-slate-600 dark:text-slate-300">
          Ngày nhận
          <input
            type="date"
            value={date}
            max={getTodayDateString()}
            onChange={e => e.target.value && setDate(e.target.value)}
            aria-label="Ngày nhận"
            className="mt-1 w-full min-h-[38px] px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
          />
        </label>
      </div>

      {extra > 0 && (
        <div className="p-2.5 rounded-xl bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 space-y-1.5">
          <p className="font-bold text-green-700 dark:text-green-300">
            Chuyển thừa <span className="money-mask">{formatVND(extra)}</span> — ghi phần thừa là:
          </p>
          <label className="flex items-start gap-1.5 cursor-pointer">
            <input type="radio" name="extra" className="mt-0.5" checked={extraMode === 'gift'} onChange={() => setExtraMode('gift')} />
            <span>
              <b>Được cho / tặng</b> — coi như {person} cho mình, <b>tính vào thu nhập</b>
            </span>
          </label>
          <label className="flex items-start gap-1.5 cursor-pointer">
            <input type="radio" name="extra" className="mt-0.5" checked={extraMode === 'neutral'} onChange={() => setExtraMode('neutral')} />
            <span>
              <b>Tiền vào khác</b> — chỉ cộng vào tài khoản, <b>không tính thu nhập</b>
            </span>
          </label>
        </div>
      )}

      {short > 0 && chosen.length > 0 && amount > 0 && (
        <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 space-y-1.5">
          <p className="font-bold text-red-600 dark:text-red-300">
            Còn thiếu <span className="money-mask">{formatVND(short)}</span>
          </p>
          <p className="text-slate-600 dark:text-slate-300">Nếu {person} mới trả một phần, hãy bỏ tích các khoản chưa trả để chúng tiếp tục chờ thu.</p>
          <label className="flex items-start gap-1.5 cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={acceptShort} onChange={e => setAcceptShort(e.target.checked)} />
            <span>Coi như xong hết (bỏ qua phần thiếu) — chỉ ghi đúng số tiền thực nhận</span>
          </label>
        </div>
      )}

      <button
        type="button"
        onClick={save}
        disabled={!canSave}
        className="w-full min-h-[42px] rounded-xl bg-green-600 hover:bg-green-700 disabled:opacity-40 text-white text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer"
      >
        <Check size={16} /> Xác nhận đã nhận {formatVND(amount)}
      </button>
      <p className="text-[10px] text-slate-500">
        Phần trả tiền mua hộ ghi là “Thu nợ” (không tính thu nhập) và gạch các khoản đã tích.
        {extra > 0 ? ' Phần thừa ghi thành một dòng riêng.' : ''}
      </p>
    </div>
  );
};
