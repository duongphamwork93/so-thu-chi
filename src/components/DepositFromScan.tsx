import React, { useMemo, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { calculateDepositAccrued, formatDepositTerm, formatVND, shiftMonthString } from '../utils/formatters';
import { showToast } from '../utils/toast';

/** Dữ liệu AI đọc được từ ảnh chi tiết sổ tiết kiệm (api/gemini/parse-receipt → data.deposit). */
export interface ScannedDeposit {
  bankName: string;
  productName: string;
  accountNumber: string;
  payoutAccountNumber: string;
  amount: number;
  interestRate: number;
  termText: string;
  termMonths: number;
  startDate: string;
  maturityDate: string;
  maturityInterest: number;
  rollover: '' | 'all' | 'principal' | 'none';
}

const digits = (s?: string) => (s || '').replace(/\D/g, '');
const fmtDate = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');
const fmtMoneyInput = (n: number) => (n > 0 ? n.toLocaleString('vi-VN') : '');

/**
 * Thẻ xem lại sổ tiết kiệm đọc từ ảnh: người dùng kiểm tra/sửa rồi bấm "Lưu sổ".
 * Gửi tiết kiệm là chuyển tiền sang sổ (không phải khoản chi): dùng addDeposit có sẵn,
 * tuỳ chọn trừ tiền từ tài khoản nguồn. Chặn tạo trùng: sổ đã có (cùng số sổ, hoặc cùng ngày gửi + số tiền)
 * và khoản "Tiết kiệm" đã ghi từ sao kê (khi đó không trừ tiền lần nữa).
 */
export const DepositFromScan: React.FC<{ scanned: ScannedDeposit; fallbackDate: string; sourceLabel?: string }> = ({
  scanned,
  fallbackDate,
  sourceLabel,
}) => {
  const { data, addDeposit } = useFinance();

  // Tài khoản nhận gốc & lãi trên ảnh (thường cũng là tài khoản trích tiền gửi) → khớp theo số tài khoản đã lưu
  const payoutAcc = useMemo(() => {
    const p = digits(scanned.payoutAccountNumber);
    if (p.length < 6) return undefined;
    return data.accts.find(a => {
      const n = digits(a.accountNumber);
      return n.length >= 6 && (n === p || n.endsWith(p) || p.endsWith(n));
    });
  }, [data.accts, scanned.payoutAccountNumber]);

  const bankGuess = scanned.bankName || payoutAcc?.bankName || '';
  const defaultName = [bankGuess, scanned.productName].filter(Boolean).join(' – ') || 'Sổ tiết kiệm';
  const startDefault = scanned.startDate || fallbackDate;
  const maturityDefault =
    scanned.maturityDate ||
    (scanned.termMonths > 0 ? shiftMonthString(startDefault.slice(0, 7), scanned.termMonths) + startDefault.slice(7) : '');

  const [name, setName] = useState(defaultName);
  const [accNo, setAccNo] = useState(digits(scanned.accountNumber));
  const [amountStr, setAmountStr] = useState(fmtMoneyInput(scanned.amount));
  const [rate, setRate] = useState(scanned.interestRate ? String(scanned.interestRate).replace('.', ',') : '');
  const [startDate, setStartDate] = useState(startDefault);
  const [maturityDate, setMaturityDate] = useState(maturityDefault);
  const [rollover, setRollover] = useState<'all' | 'principal' | 'none'>(scanned.rollover || 'none');
  const [sourceId, setSourceId] = useState<string>(payoutAcc?.id || '');
  const [saved, setSaved] = useState(false);

  const amount = Math.round(Number(amountStr.replace(/\D/g, '')) || 0);
  const interestRate = Math.max(0, Number(rate.replace(',', '.')) || 0);

  // Sổ đã có trong Tài sản → không cho tạo lại
  const existing = data.deps.find(d => {
    const n = digits(d.accountNumber);
    if (accNo.length >= 6 && n.length >= 6) return n === accNo;
    return d.startDate === startDate && Math.round(d.amount) === amount;
  });

  // Chưa chọn nguồn tiền thì chưa cho lưu: lưu nhầm "không trừ" sẽ làm tài sản bị cộng 2 lần (ví + sổ)
  const NONE = '__none';
  const realSourceId = sourceId && sourceId !== NONE ? sourceId : '';

  // Khoản "Tiết kiệm" đã ghi (VD nhập sao kê) cùng ngày, cùng số tiền → tiền đã trừ rồi, không trừ lần nữa
  const recordedTx = data.records.find(
    r =>
      r.type === 'out' &&
      r.cat === 'tiet_kiem' &&
      r.date === startDate &&
      Math.round(r.amount) === amount &&
      (!realSourceId || !r.accountId || r.accountId === realSourceId)
  );

  const termMonths = Math.max(0, Math.round(scanned.termMonths || 0));
  const preview = {
    termMonths,
    startDate,
    maturityDate,
    amount,
    interestRate,
  };
  const termLabel = formatDepositTerm(preview);
  const maturityInterest = calculateDepositAccrued({ ...preview, id: 'preview', bank: name }).maturityInterest;
  const valid = amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(startDate) && /^\d{4}-\d{2}-\d{2}$/.test(maturityDate) && maturityDate > startDate;
  const sourceChosen = Boolean(sourceId) || Boolean(recordedTx);
  const bankAccounts = data.accts.filter(a => a.type !== 'invest');

  const save = () => {
    if (!valid || !sourceChosen || saved || existing) return;
    const deduct = realSourceId && !recordedTx ? realSourceId : undefined;
    addDeposit(
      {
        bank: (name.trim() || defaultName).slice(0, 100),
        ...(accNo ? { accountNumber: accNo.slice(0, 50) } : {}),
        amount,
        termMonths,
        interestRate,
        startDate,
        maturityDate,
        rollover,
        note: `Ghi từ ảnh chụp${scanned.termText ? ` · kỳ hạn ${scanned.termText}` : ''}${
          recordedTx ? ` (tiền đã trừ qua gd ${recordedTx.id})` : ''
        }`.slice(0, 300),
      },
      deduct
    );
    setSaved(true);
    showToast(
      'success',
      'Đã lưu sổ tiết kiệm',
      `${name} · ${formatVND(amount)}${deduct ? ` · đã chuyển từ ${data.accts.find(a => a.id === deduct)?.name || 'tài khoản'}` : ''}`
    );
  };

  const cls =
    'w-full min-h-[38px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-400';
  const lbl = 'text-[10px] font-semibold text-slate-500 dark:text-slate-400 space-y-0.5';

  if (saved) {
    return (
      <div className="p-3 rounded-2xl bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 text-[12px] font-semibold text-green-800 dark:text-green-300">
        ✅ Đã lưu sổ tiết kiệm {name} · {formatVND(amount)} · đáo hạn {fmtDate(maturityDate)}. Xem ở tab Tài sản.
      </div>
    );
  }

  if (existing) {
    return (
      <div className="p-3 rounded-2xl bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 text-[12px] font-semibold text-green-800 dark:text-green-300">
        🏦 Sổ này đã có trong Tài sản: {existing.bank}
        {existing.accountNumber ? ` · số ${existing.accountNumber}` : ''} · {formatVND(existing.amount)}. Không tạo thêm để tránh trùng.
      </div>
    );
  }

  return (
    <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-2">
      <p className="text-xs font-bold text-emerald-800 dark:text-emerald-200">
        🏦 Ảnh sổ tiết kiệm{sourceLabel ? ` (${sourceLabel})` : ''}: kiểm tra rồi bấm Lưu sổ
      </p>
      <label className={lbl}>
        <span>Tên sổ / ngân hàng</span>
        <input className={cls} value={name} onChange={e => setName(e.target.value)} placeholder="VD: Techcombank – Phát Lộc" />
      </label>
      {!bankGuess && name === defaultName && <p className="text-[11px] text-amber-700 dark:text-amber-300">Ảnh không ghi tên ngân hàng, bạn thêm vào tên sổ cho dễ nhận.</p>}
      <div className="grid grid-cols-2 gap-2">
        <label className={lbl}>
          <span>Số tiền gốc</span>
          <input
            className={cls}
            inputMode="numeric"
            value={amountStr}
            onChange={e => setAmountStr(fmtMoneyInput(Number(e.target.value.replace(/\D/g, '')) || 0))}
          />
        </label>
        <label className={lbl}>
          <span>Lãi suất (%/năm)</span>
          <input className={cls} inputMode="decimal" value={rate} onChange={e => setRate(e.target.value.replace(/[^\d.,]/g, ''))} />
        </label>
        <label className={lbl}>
          <span>Ngày gửi</span>
          <input type="date" className={cls} value={startDate} onChange={e => setStartDate(e.target.value)} />
        </label>
        <label className={lbl}>
          <span>Ngày đáo hạn</span>
          <input type="date" className={cls} value={maturityDate} onChange={e => setMaturityDate(e.target.value)} />
        </label>
        <label className={lbl}>
          <span>Số sổ</span>
          <input className={cls} inputMode="numeric" value={accNo} onChange={e => setAccNo(digits(e.target.value))} />
        </label>
        <label className={lbl}>
          <span>Khi đáo hạn</span>
          <select className={cls} value={rollover} onChange={e => setRollover(e.target.value as 'all' | 'principal' | 'none')}>
            <option value="none">Rút cả gốc và lãi</option>
            <option value="principal">Tái tục gốc, rút lãi</option>
            <option value="all">Tái tục cả gốc và lãi</option>
          </select>
        </label>
      </div>
      <label className={lbl}>
        <span>Tiền gửi lấy từ</span>
        <select className={cls} value={sourceId} onChange={e => setSourceId(e.target.value)} disabled={Boolean(recordedTx)}>
          {!recordedTx && <option value="">— Chọn tài khoản —</option>}
          <option value={NONE}>Không trừ tài khoản nào (đã trừ ở chỗ khác)</option>
          {bankAccounts.map(a => (
            <option key={a.id} value={a.id}>
              {a.name} · {formatVND(a.balance)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
        Kỳ hạn {termLabel}
        {scanned.termText && scanned.termText !== termLabel ? ` (ảnh ghi "${scanned.termText}")` : ''} · lãi cuối kỳ khoảng{' '}
        {formatVND(maturityInterest)}
        {scanned.maturityInterest > 0 && scanned.maturityInterest !== maturityInterest ? ` (ảnh ghi ${formatVND(scanned.maturityInterest)})` : ''}.{' '}
        {recordedTx
          ? 'Đã có khoản "Tiết kiệm" cùng ngày, cùng số tiền trong sổ thu chi, nên chỉ tạo sổ, không trừ tiền lần nữa.'
          : realSourceId
          ? 'Tiền chuyển từ tài khoản sang sổ, không tính là khoản chi.'
          : sourceId
          ? 'App chỉ tạo sổ, không trừ tiền ở tài khoản nào.'
          : 'Chọn tài khoản đã trích tiền gửi để app chuyển tiền sang sổ.'}
      </p>
      {valid && !sourceChosen && <p className="text-[11px] text-amber-700 dark:text-amber-300">Chọn "Tiền gửi lấy từ" trước khi lưu.</p>}
      {!valid && <p className="text-[11px] text-rose-600">Cần số tiền gốc, ngày gửi và ngày đáo hạn (sau ngày gửi).</p>}
      <button
        type="button"
        onClick={save}
        disabled={!valid || !sourceChosen}
        className="w-full min-h-[40px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
      >
        Lưu sổ tiết kiệm
      </button>
    </div>
  );
};
