import React, { useMemo, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { formatVND, shiftMonthString } from '../utils/formatters';
import { showToast } from '../utils/toast';
import { detectBankBrand, detectBankBrands } from '../utils/bankBrand';

const norm = (s: string) =>
  (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();

/**
 * Khoản chi "Tiết kiệm" đã ghi mà chưa có sổ tiết kiệm → tạo sổ tương ứng trong Tài sản.
 * Tiền đã trừ qua giao dịch này rồi nên tạo sổ KHÔNG trừ số dư lần nữa.
 */
export const CreateDepositFromTx: React.FC<{ txId: string; amount: number; date: string; note: string; accountId?: string }> = ({
  txId,
  amount,
  date,
  note,
  accountId,
}) => {
  const { data, addDeposit, updateDeposit } = useFinance();
  const acc = data.accts.find(a => a.id === accountId);
  const accNoGuess = /:\s*(\d{8,})/.exec(note)?.[1] || /(\d{10,})/.exec(note)?.[1] || '';
  const last = useMemo(
    () => [...data.deps].filter(d => !d.closed).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''))[0],
    [data.deps]
  );
  // Đã có sổ: trùng số sổ, hoặc cùng ngày gửi & số tiền, hoặc ghi chú sổ nhắc tới giao dịch này
  const existing = data.deps.find(
    d =>
      !d.closed &&
      ((accNoGuess && (d.accountNumber || '').replace(/\D/g, '') === accNoGuess) ||
        (d.startDate === date && Math.round(d.amount) === Math.round(amount)) ||
        (d.note || '').includes(txId))
  );
  const sourceBank = acc?.bankName || (acc && /tech/i.test(acc.name) ? 'Techcombank' : acc?.name) || 'Ngân hàng';
  // Ngân hàng của SỔ lấy từ ghi chú giao dịch (VD "Gửi sổ Vietcombank"), bỏ qua ngân hàng của tài khoản nguồn.
  // Trước đây luôn lấy ngân hàng của tài khoản nguồn (Tech STK → "Techcombank") nên sổ VCB bị đặt tên Techcombank.
  const sourceKey = detectBankBrand(acc?.bankName, acc?.name)?.key;
  const noteBanks = detectBankBrands(note).filter(b => b.key !== sourceKey);
  const noteBank = noteBanks.length === 1 ? noteBanks[0] : null;
  const bankName = noteBank?.name || sourceBank;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(`${bankName}${/linh hoat/.test(norm(note)) ? ' – Rút gốc linh hoạt' : ''}`);
  const [accNo, setAccNo] = useState(accNoGuess);
  const [term, setTerm] = useState(String(last?.termMonths ?? 6));
  const [rate, setRate] = useState(last ? String(last.interestRate).replace('.', ',') : '');

  if (!(amount > 0) || !date) return null;

  if (existing) {
    const depKey = detectBankBrand(existing.bank)?.key;
    if (noteBank && depKey && depKey !== noteBank.key) {
      return (
        <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[12px] text-amber-900 dark:text-amber-200 space-y-2">
          <p className="leading-snug">
            ⚠️ Giao dịch ghi <strong>{noteBank.name}</strong> nhưng sổ tương ứng đang tên <strong>{existing.bank}</strong>
            {existing.accountNumber ? ` (số ${existing.accountNumber})` : ''} · {formatVND(existing.amount)}. Thường do sổ được tạo với tên mặc
            định theo tài khoản nguồn. Hãy xem giấy tờ/app ngân hàng: nếu sổ thật ở {noteBank.name} thì bấm đổi tên.
          </p>
          <button
            type="button"
            onClick={() => {
              updateDeposit(existing.id, { bank: noteBank.name });
              showToast('success', `Đã đổi tên sổ thành ${noteBank.name}`, 'Số tiền, kỳ hạn, lãi suất giữ nguyên.');
            }}
            className="min-h-[36px] px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[12px] font-bold cursor-pointer"
          >
            Đổi tên sổ thành {noteBank.name}
          </button>
        </div>
      );
    }
    return (
      <div className="p-3 rounded-2xl bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 text-[12px] font-semibold text-green-800 dark:text-green-300">
        🏦 Đã có sổ tiết kiệm tương ứng: {existing.bank}
        {existing.accountNumber ? ` · số ${existing.accountNumber}` : ''} · {formatVND(existing.amount)}
      </div>
    );
  }

  const cls =
    'w-full min-h-[38px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none';

  const create = () => {
    const t = Math.max(0, Math.round(Number(term) || 0));
    addDeposit({
      bank: (name.trim() || bankName).slice(0, 100),
      ...(accNo.trim() ? { accountNumber: accNo.trim().slice(0, 50) } : {}),
      amount,
      termMonths: t,
      interestRate: Math.max(0, Number(rate.replace(',', '.')) || 0),
      startDate: date,
      maturityDate: shiftMonthString(date.slice(0, 7), t || 1) + date.slice(7),
      rollover: 'all',
      note: `${note.slice(0, 200)} (gd ${txId})`.slice(0, 300),
    });
    showToast('success', 'Đã tạo sổ tiết kiệm', `${name} · ${formatVND(amount)}`);
    setOpen(false);
  };

  return (
    <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-2">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer"
        >
          🏦 Tạo sổ tiết kiệm tương ứng
        </button>
      ) : (
        <>
          <p className="text-xs font-bold text-emerald-800 dark:text-emerald-200">🏦 Tạo sổ tiết kiệm tương ứng</p>
          <input className={cls} value={name} onChange={e => setName(e.target.value)} placeholder="Tên sổ / ngân hàng" aria-label="Tên sổ tiết kiệm" />
          <div className="grid grid-cols-3 gap-2">
            <label className="text-[10px] text-slate-500">
              Số sổ
              <input className={cls} inputMode="numeric" value={accNo} onChange={e => setAccNo(e.target.value)} aria-label="Số sổ" />
            </label>
            <label className="text-[10px] text-slate-500">
              Kỳ hạn (tháng)
              <input className={cls} inputMode="numeric" value={term} onChange={e => setTerm(e.target.value.replace(/\D/g, ''))} aria-label="Kỳ hạn sổ" />
            </label>
            <label className="text-[10px] text-slate-500">
              Lãi suất (%/năm)
              <input
                className={cls}
                inputMode="decimal"
                value={rate}
                onChange={e => setRate(e.target.value.replace(/[^\d.,]/g, ''))}
                placeholder="VD: 4,5"
                aria-label="Lãi suất sổ"
              />
            </label>
          </div>
          <p className="text-[11px] text-slate-500">
            Gửi ngày {date.split('-').reverse().join('/')} · {formatVND(amount)}. Tiền đã trừ qua khoản chi này nên tạo sổ không trừ số dư lần nữa.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="min-h-[40px] rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              Để sau
            </button>
            <button type="button" onClick={create} className="min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer">
              Tạo sổ
            </button>
          </div>
        </>
      )}
    </div>
  );
};
