import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { BankImportItem, useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { guessCategoryByText } from '../../constants/categories';
import { formatVND, shiftMonthString } from '../../utils/formatters';
import { readSpreadsheetSheets, SheetRows } from '../../utils/spreadsheetRead';
import { isSyncWorkbook, parseSyncWorkbook, SyncFile } from '../../utils/syncImport';
import { SyncImportPanel } from './SyncImportPanel';
import {
  detectDuplicates,
  DupStatus,
  ImportKind,
  isInsideOpening,
  looksLikeCardStatement,
  norm,
  parseStatement,
  StatementInfo,
  suggest,
  suggestCard,
} from '../../utils/bankStatement';
import { showToast } from '../../utils/toast';
import { BottomSheet } from '../ui/BottomSheet';

interface RowState {
  sel: boolean;
  kind: ImportKind;
  cat: string;
  targetId?: string;
  note: string;
  autoSkip: boolean;
  /** Khoản "mở mới tiền gửi" → tạo sổ tiết kiệm tương ứng */
  dep?: { on: boolean; name: string; accNo: string; term: string; rate: string; exists: boolean };
}

const isDepositOpen = (desc: string) => {
  const n = norm(desc);
  return /mo moi tien gui|gui tiet kiem|mo so tiet kiem|tien gui/.test(n) && !/cctg|phat loc/.test(n);
};
const depAccNo = (desc: string, ref: string) =>
  /:\s*(\d{8,})/.exec(desc)?.[1] || /(\d{10,})/.exec(desc)?.[1] || /(\d{10,})/.exec(ref)?.[1] || '';

const stmtBankName = (a?: { bankName?: string; name: string }) => a?.bankName || (a && /tech/i.test(a.name) ? 'Techcombank' : a?.name) || 'Ngân hàng';
const dmy = (iso?: string) => (iso ? iso.split('-').reverse().join('/') : '—');
const KIND_LABEL: Record<ImportKind, string> = { out: 'Chi tiêu', in: 'Thu nhập', refund: 'Hoàn tiền', xfer: 'Chuyển khoản' };
const selCls =
  'w-full min-h-[34px] px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[12px] font-semibold text-slate-800 dark:text-slate-100';

/** Nhập sao kê ngân hàng (.xlsx/.xls/.csv): xem trước, tự bỏ CCTG Bảo Lộc, chống trùng, duyệt danh mục rồi lưu một lần. */
export const BankImportModal: React.FC<{ isOpen: boolean; onClose: () => void; defaultAccountId?: string }> = ({
  isOpen,
  onClose,
  defaultAccountId,
}) => {
  const { data, importBankItems, allExpenseCategories, allIncomeCategories, categoryMap } = useFinance();
  const { plus } = usePlus();
  const fileRef = useRef<HTMLInputElement>(null);
  const [stmt, setStmt] = useState<StatementInfo | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [accountId, setAccountId] = useState('');
  const [tolerance, setTolerance] = useState(0);
  const [showSkipped, setShowSkipped] = useState(false);
  const [rows, setRows] = useState<RowState[]>([]);
  const [sheets, setSheets] = useState<{ name: string; info: StatementInfo; card: boolean }[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [sync, setSync] = useState<SyncFile | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStmt(null);
    setFileName('');
    setError('');
    setRows([]);
    setTolerance(0);
    setShowSkipped(false);
    setSheets([]);
    setSheetIdx(0);
    setSync(null);
    setAccountId(defaultAccountId || '');
  }, [isOpen, defaultAccountId]);

  const accts = data.accts;
  const cards = data.cards;
  const isCardTarget = cards.some(c => c.id === accountId);
  const opening = accountId ? plus.openings?.[accountId] : undefined;

  const dups = useMemo<DupStatus[]>(
    () =>
      stmt && accountId
        ? detectDuplicates(stmt.lines, data, accountId, { toleranceDays: tolerance, deleted: plus.deletedTxIds, opening })
        : [],
    [stmt, data, accountId, tolerance, plus.deletedTxIds, opening]
  );

  // Gợi ý & tick mặc định — tính lại khi đổi file / tài khoản / dung sai ngày
  useEffect(() => {
    if (!stmt || !accountId) return;
    setRows(
      stmt.lines.map((l, i) => {
        const sg = isCardTarget ? suggestCard(l, guessCategoryByText) : suggest(l, { accts, accountId, guess: guessCategoryByText });
        const cat = categoryMap[sg.cat] ? sg.cat : sg.kind === 'in' ? 'thu_khac' : sg.kind === 'refund' && !isCardTarget ? 'thu_khac' : 'khac';
        let dep: RowState['dep'];
        if (!isCardTarget && l.debit > 0 && isDepositOpen(l.desc)) {
          const accNo = depAccNo(l.desc, l.ref);
          const exists = Boolean(accNo) && data.deps.some(d => !d.closed && (d.accountNumber || '').replace(/\D/g, '') === accNo);
          // Mặc định kỳ hạn / lãi suất theo sổ gần nhất đang có (sửa lại được)
          const last = [...data.deps].filter(d => !d.closed).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''))[0];
          const flexible = /linh hoat/.test(norm(l.desc));
          dep = {
            on: !exists,
            exists,
            accNo,
            name: `${stmtBankName(accts.find(a => a.id === accountId))}${flexible ? ' – Rút gốc linh hoạt' : ''}`,
            term: String(last?.termMonths ?? 6),
            rate: last ? String(last.interestRate) : '',
          };
        }
        return {
          dep,
          sel: !sg.autoSkip && !dups[i],
          kind: sg.kind,
          cat,
          targetId: sg.targetId,
          note: l.desc.slice(0, 300),
          autoSkip: Boolean(sg.autoSkip),
        };
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stmt, accountId, tolerance]);

  const chooseTarget = (info: StatementInfo, card: boolean) => {
    // Tự chọn tài khoản khớp số TK; sao kê thẻ → ưu tiên thẻ VIB Max; còn lại ưu tiên tài khoản tên Tech
    const digits = (info.accountNo || '').replace(/\D/g, '');
    const byNo = digits ? accts.find(a => (a.accountNumber || '').replace(/\D/g, '') === digits) : undefined;
    if (card) {
      const vib =
        cards.find(c => /vib/.test(norm(c.name)) && /max/.test(norm(c.name))) || cards.find(c => /vib/.test(norm(c.name))) || cards[0];
      const def = cards.find(c => c.id === defaultAccountId);
      setAccountId(byNo?.id || def?.id || vib?.id || defaultAccountId || accts[0]?.id || '');
      return;
    }
    const tech = accts.find(a => a.type === 'bank' && /tech/.test(norm(a.name + ' ' + (a.bankName || ''))));
    const defAcc = accts.find(a => a.id === defaultAccountId)?.id;
    setAccountId(prev => byNo?.id || (prev && accts.some(a => a.id === prev) ? prev : '') || defAcc || tech?.id || accts.find(a => a.type === 'bank')?.id || accts[0]?.id || '');
  };

  const pickFile = async (file?: File) => {
    if (!file) return;
    setError('');
    setFileName(file.name);
    setSync(null);
    setStmt(null);
    setSheets([]);
    try {
      const raw: SheetRows[] = await readSpreadsheetSheets(file);
      // Định dạng C: file đồng bộ Sổ Thu Chi
      if (isSyncWorkbook(raw)) {
        setSync(parseSyncWorkbook(await readSpreadsheetSheets(file, { skipFormulas: true })));
        return;
      }
      // Định dạng A / B: sao kê ngân hàng (Techcombank) hoặc sao kê thẻ (VIB Max Card, có thể nhiều trang theo kỳ)
      const parsed: { name: string; info: StatementInfo; card: boolean }[] = [];
      let firstErr: any = null;
      raw.forEach(sh => {
        try {
          const info = parseStatement(sh.rows);
          if (info.lines.length > 0) parsed.push({ name: sh.name, info, card: looksLikeCardStatement(sh.rows) });
        } catch (e) {
          firstErr = firstErr || e;
        }
      });
      if (parsed.length === 0) throw firstErr || new Error('Không có dòng giao dịch nào trong file');
      setSheets(parsed);
      setSheetIdx(0);
      setStmt(parsed[0].info);
      chooseTarget(parsed[0].info, parsed[0].card);
    } catch (e: any) {
      setStmt(null);
      setError(e?.message || 'Không đọc được file');
    }
  };

  const pickSheet = (i: number) => {
    const sh = sheets[i];
    if (!sh) return;
    setSheetIdx(i);
    setStmt(sh.info);
  };

  const catOptions = (kind: ImportKind) =>
    kind === 'in' || (kind === 'refund' && !isCardTarget) ? allIncomeCategories : allExpenseCategories;
  const update = (i: number, patch: Partial<RowState>) => setRows(rs => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const changeKind = (i: number, kind: ImportKind) => {
    const r = rows[i];
    const catOk = catOptions(kind).some(c => c.key === r.cat);
    update(i, {
      kind,
      cat: catOk ? r.cat : kind === 'refund' ? (isCardTarget ? 'khac' : 'hoan_tien') : kind === 'in' ? 'thu_khac' : 'khac',
      targetId: kind === 'xfer' ? r.targetId || accts.find(a => a.id !== accountId)?.id : r.targetId,
    });
  };

  const lines = stmt?.lines || [];
  const account = accts.find(a => a.id === accountId) || cards.find(c => c.id === accountId);
  const currentBal = isCardTarget ? cards.find(c => c.id === accountId)?.currentBalance || 0 : accts.find(a => a.id === accountId)?.balance || 0;
  const selected = rows.map((r, i) => ({ r, l: lines[i], i })).filter(x => x.r && x.l && x.r.sel);
  const cntSkip = rows.filter(r => r.autoSkip).length;
  const cntDup = dups.filter(d => d && d.level !== 'opening').length;
  // Số dư dự kiến: hiện tại + các dòng tick (dòng trước/bằng ngày chốt đầu kỳ không đổi số dư)
  const delta = selected.reduce((s, { r, l }) => {
    if (opening && isInsideOpening(opening, l.date)) return s;
    if (r.kind === 'xfer' && !r.targetId) return s;
    const v = l.credit > 0 ? l.credit : -l.debit;
    return s + (isCardTarget ? -v : v);
  }, 0);
  const expected = currentBal + delta;
  const invalidXfer = selected.some(({ r }) => r.kind === 'xfer' && (!r.targetId || r.targetId === accountId));

  const doImport = () => {
    if (!account || selected.length === 0 || invalidXfer) return;
    const now = Date.now();
    const items: BankImportItem[] = selected.map(({ r, l }, k) => {
      const amount = l.credit || l.debit;
      // Dòng đúng ngày chốt đầu kỳ: ghi thời điểm trước mốc để luôn "đã gói trong số đầu kỳ"
      const createdAt = opening && opening.setAt && l.date === opening.date ? opening.setAt - (selected.length - k) : now + k;
      if (r.kind === 'xfer') {
        const out = l.debit > 0;
        return {
          kind: 'xfer',
          fromId: out ? accountId : r.targetId!,
          toId: out ? r.targetId! : accountId,
          amount,
          note: r.note.trim() || l.desc.slice(0, 300),
          date: l.date,
          bankRef: l.ref || undefined,
          createdAt,
        };
      }
      // Chiều tiền theo sao kê: tiền ra → Chi tiêu; tiền vào → Thu nhập / Hoàn tiền
      const type = l.debit > 0 ? 'out' : r.kind === 'refund' ? 'refund' : 'in';
      const term = Math.max(0, Math.round(Number(r.dep?.term) || 0));
      const deposit =
        r.dep?.on && type === 'out'
          ? {
              bank: (r.dep.name || 'Ngân hàng').slice(0, 100),
              ...(r.dep.accNo ? { accountNumber: r.dep.accNo } : {}),
              amount,
              termMonths: term,
              interestRate: Math.max(0, Number(String(r.dep.rate).replace(',', '.')) || 0),
              startDate: l.date,
              maturityDate: shiftMonthString(l.date.slice(0, 7), term || 1) + l.date.slice(7),
              rollover: 'all' as const,
              note: l.desc.slice(0, 300),
            }
          : undefined;
      return {
        kind: 'tx',
        deposit,
        tx: {
          type,
          cat: r.cat,
          amount,
          date: l.date,
          note: r.note.trim() || l.desc.slice(0, 300),
          accountId,
          bankRef: l.ref || undefined,
          // Cashback / hoàn tiền tích luỹ về THẺ: giảm nợ thẻ, hiện ở mục "Hoàn tiền", KHÔNG tính thu nhập
          // (cùng quy tắc với nút "Hoàn tiền" — CashbackModal). Chỉ áp cho giao dịch nhập mới.
          ...(isCardTarget && type === 'in' && r.cat === 'hoan_tien' ? { excludeFromReport: true } : {}),
        },
        createdAt,
      };
    });
    const n = importBankItems(items);
    showToast('success', `Đã nhập ${n} giao dịch từ sao kê`, account.name);
    onClose();
  };


  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="sm:max-w-3xl"
      title="Nhập dữ liệu / sao kê (Excel)"
      subtitle="Techcombank, VIB Max & file đồng bộ · tự nhận diện — bạn duyệt trước khi lưu"
      footer={
        stmt && !sync ? (
          <div className="space-y-2">
            {stmt.closingBalance !== undefined && account && (
              <div
                className={`px-3 py-2 rounded-xl text-[11px] tabular-nums leading-snug ${
                  expected === stmt.closingBalance ? 'bg-green-50 dark:bg-green-950/30' : 'bg-amber-50 dark:bg-amber-950/30'
                }`}
                aria-label="Đối soát số dư"
              >
                <span className="text-slate-500">{isCardTarget ? 'Dư nợ cuối kỳ trên sao kê' : 'Số dư cuối kỳ trên sao kê'}</span>{' '}
                <b className="money-mask text-slate-900 dark:text-white">{formatVND(stmt.closingBalance)}</b>
                <span className="text-slate-400"> · </span>
                <span className="text-slate-500">Dự kiến trên app sau khi nhập</span>{' '}
                <b className="money-mask text-slate-900 dark:text-white">{formatVND(expected)}</b>
                <span className="text-slate-400"> · </span>
                {expected === stmt.closingBalance ? (
                  <b className="text-green-700 dark:text-green-300">✓ Khớp</b>
                ) : (
                  <>
                    <span className="text-slate-500">Chênh lệch</span>{' '}
                    <b className="money-mask text-amber-700 dark:text-amber-300">{formatVND(expected - stmt.closingBalance)}</b>
                  </>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={doImport}
              disabled={!account || selected.length === 0 || invalidXfer}
              className="w-full min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-bold cursor-pointer"
            >
              Nhập {selected.length} giao dịch đã chọn
            </button>
            {invalidXfer && <p className="text-[11px] text-rose-600 font-semibold text-center">Dòng “Chuyển khoản” cần chọn tài khoản đích khác.</p>}
          </div>
        ) : undefined
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          e.target.value = '';
          pickFile(f);
        }}
        aria-label="Chọn file sao kê"
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        className="w-full min-h-[52px] rounded-2xl border-2 border-dashed border-sky-300 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/20 text-sky-700 dark:text-sky-300 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
      >
        <FileUp size={18} /> {fileName ? `Đổi file (${fileName})` : 'Chọn file sao kê (.xlsx / .xls / .csv)'}
      </button>
      {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

      {sync && <SyncImportPanel file={sync} fileName={fileName} onDone={onClose} />}

      {stmt && !sync && sheets.length > 1 && (
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">Trang tính (kỳ sao kê)</label>
          <select className={selCls + ' !min-h-[40px] !text-sm'} value={sheetIdx} onChange={e => pickSheet(Number(e.target.value))} aria-label="Chọn trang tính">
            {sheets.map((sh, i) => (
              <option key={i} value={i}>
                {sh.name} · {sh.info.lines.length} dòng
              </option>
            ))}
          </select>
        </div>
      )}

      {stmt && !sync && (
        <>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
              <p className="text-slate-500">Kỳ sao kê</p>
              <p className="font-bold text-slate-800 dark:text-slate-100">
                {dmy(stmt.from)} – {dmy(stmt.to)}
              </p>
              {stmt.accountNo && <p className="text-slate-500 mt-0.5">Số TK: {stmt.accountNo}</p>}
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 tabular-nums">
              <p className="text-slate-500">
                Số dư đầu kỳ <span className="money-mask font-bold text-slate-800 dark:text-slate-100">{formatVND(stmt.openingBalance ?? 0)}</span>
              </p>
              <p className="text-slate-500 mt-0.5">
                Số dư cuối kỳ <span className="money-mask font-bold text-slate-800 dark:text-slate-100">{formatVND(stmt.closingBalance ?? 0)}</span>
              </p>
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">Nhập vào tài khoản / thẻ</label>
            <select className={selCls + ' !min-h-[40px] !text-sm'} value={accountId} onChange={e => setAccountId(e.target.value)} aria-label="Tài khoản nhận sao kê">
              <optgroup label="Tài khoản / ví">
                {accts.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.accountNumber ? ` · ${a.accountNumber}` : ''}
                  </option>
                ))}
              </optgroup>
              {cards.length > 0 && (
                <optgroup label="Thẻ tín dụng">
                  {cards.map(c => (
                    <option key={c.id} value={c.id}>
                      💳 {c.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {opening && (
              <p className="text-[11px] text-slate-500 mt-1">
                Ngày chốt đầu kỳ của tài khoản: {dmy(opening.date)} — dòng trước/bằng ngày này vẫn lưu lịch sử báo cáo nhưng không đổi số dư hiện tại.
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
            <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 cursor-pointer">
              <input type="checkbox" checked={tolerance === 1} onChange={e => setTolerance(e.target.checked ? 1 : 0)} aria-label="Dò trùng lệch 1 ngày" />
              Dò trùng lệch ±1 ngày
            </label>
            <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 cursor-pointer">
              <input type="checkbox" checked={showSkipped} onChange={e => setShowSkipped(e.target.checked)} aria-label="Hiện dòng CCTG" />
              Hiện/ẩn các dòng CCTG Bảo Lộc đã bỏ qua
            </label>
          </div>

          <p className="text-xs font-bold text-slate-700 dark:text-slate-200 px-1" aria-label="Tóm tắt">
            Tổng: {lines.length} dòng · Sẽ nhập: {selected.length} · CCTG bỏ qua: {cntSkip} · Đã có/Nghi trùng: {cntDup}
          </p>

          <div className="space-y-2">
            {lines.map((l, i) => {
              const r = rows[i];
              if (!r) return null;
              if (r.autoSkip && !showSkipped) return null;
              const d = dups[i];
              const isIn = l.credit > 0;
              return (
                <div
                  key={i}
                  data-row={i}
                  className={`p-2.5 rounded-2xl border ${
                    r.sel ? 'border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900' : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 opacity-80'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1 w-4 h-4 shrink-0"
                      checked={r.sel}
                      onChange={e => update(i, { sel: e.target.checked })}
                      aria-label={`Chọn dòng ${i + 1}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-slate-500">{dmy(l.date)}</p>
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 break-words">{l.desc}</p>
                          {l.ref && <p className="text-[10px] text-slate-400 font-mono break-all">{l.ref}</p>}
                        </div>
                        <p className={`money-mask text-sm font-extrabold tabular-nums shrink-0 ${isIn ? 'text-green-600' : 'text-rose-600'}`}>
                          {isIn ? '+' : '−'}
                          {formatVND(l.credit || l.debit)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {r.autoSkip && (
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                            Tự bỏ qua (Sinh lời tự động)
                          </span>
                        )}
                        {d?.level === 'ref' && (
                          <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/50 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                            Đã nhập (Trùng mã GD)
                          </span>
                        )}
                        {d?.level === 'maybe' && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/50 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                            Có thể đã có sẵn: “{d.note || '—'}”{d.cat ? ` · ${categoryMap[d.cat]?.name || d.cat}` : ''}
                          </span>
                        )}
                        {d?.level === 'opening' && (
                          <span className="px-1.5 py-0.5 rounded-md bg-slate-200 dark:bg-slate-700 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                            Trước/bằng ngày chốt đầu kỳ
                          </span>
                        )}
                      </div>
                      {r.sel && (
                        <div className="grid grid-cols-2 gap-1.5 mt-2">
                          <select
                            className={selCls}
                            value={r.kind}
                            onChange={e => changeKind(i, e.target.value as ImportKind)}
                            aria-label={`Loại giao dịch dòng ${i + 1}`}
                          >
                            {(isCardTarget
                              ? isIn
                                ? (['in', 'refund'] as ImportKind[])
                                : (['out'] as ImportKind[])
                              : isIn
                                ? (['in', 'refund', 'xfer'] as ImportKind[])
                                : (['out', 'xfer'] as ImportKind[])
                            ).map(k => (
                              <option key={k} value={k}>
                                {isCardTarget && k === 'in' ? 'Tiền vào thẻ (thanh toán / cashback)' : KIND_LABEL[k]}
                              </option>
                            ))}
                          </select>
                          {r.kind === 'xfer' ? (
                            <select
                              className={selCls}
                              value={r.targetId || ''}
                              onChange={e => update(i, { targetId: e.target.value })}
                              aria-label={`Tài khoản đích dòng ${i + 1}`}
                            >
                              <option value="">{isIn ? '— Từ tài khoản —' : '— Sang tài khoản —'}</option>
                              {accts
                                .filter(a => a.id !== accountId)
                                .map(a => (
                                  <option key={a.id} value={a.id}>
                                    {isIn ? 'Từ ' : 'Sang '}
                                    {a.name}
                                  </option>
                                ))}
                            </select>
                          ) : (
                            <select className={selCls} value={r.cat} onChange={e => update(i, { cat: e.target.value })} aria-label={`Danh mục dòng ${i + 1}`}>
                              {!catOptions(r.kind).some(c => c.key === r.cat) && <option value={r.cat}>{categoryMap[r.cat]?.name || r.cat}</option>}
                              {catOptions(r.kind).map(c => (
                                <option key={c.key} value={c.key}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          )}
                          <input
                            className={selCls + ' col-span-2 font-normal'}
                            value={r.note}
                            onChange={e => update(i, { note: e.target.value })}
                            placeholder="Ghi chú"
                            aria-label={`Ghi chú dòng ${i + 1}`}
                          />
                          {r.dep && r.kind === 'out' && (
                            <div className="col-span-2 p-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-1.5">
                              {r.dep.exists && (
                                <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                  Sổ tiết kiệm số {r.dep.accNo} đã có trong Tài sản — không cần tạo thêm.
                                </p>
                              )}
                              <label className="flex items-center gap-1.5 text-[12px] font-bold text-emerald-800 dark:text-emerald-200 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={r.dep.on}
                                  onChange={e => update(i, { dep: { ...r.dep!, on: e.target.checked } })}
                                  aria-label={`Tạo sổ tiết kiệm dòng ${i + 1}`}
                                />
                                🏦 Tạo sổ tiết kiệm tương ứng trong Tài sản
                              </label>
                              {r.dep.on && (
                                <div className="grid grid-cols-6 gap-1.5">
                                  <input
                                    className={selCls + ' col-span-6 font-normal'}
                                    value={r.dep.name}
                                    onChange={e => update(i, { dep: { ...r.dep!, name: e.target.value } })}
                                    placeholder="Tên sổ / ngân hàng"
                                    aria-label={`Tên sổ dòng ${i + 1}`}
                                  />
                                  <label className="col-span-3 text-[10px] text-slate-500">
                                    Kỳ hạn (tháng)
                                    <input
                                      className={selCls}
                                      inputMode="numeric"
                                      value={r.dep.term}
                                      onChange={e => update(i, { dep: { ...r.dep!, term: e.target.value.replace(/\D/g, '') } })}
                                      aria-label={`Kỳ hạn dòng ${i + 1}`}
                                    />
                                  </label>
                                  <label className="col-span-3 text-[10px] text-slate-500">
                                    Lãi suất (%/năm)
                                    <input
                                      className={selCls}
                                      inputMode="decimal"
                                      value={r.dep.rate}
                                      onChange={e => update(i, { dep: { ...r.dep!, rate: e.target.value.replace(/[^\d.,]/g, '') } })}
                                      placeholder="VD: 4,5"
                                      aria-label={`Lãi suất dòng ${i + 1}`}
                                    />
                                  </label>
                                  <p className="col-span-6 text-[10px] text-slate-500">
                                    Số sổ {r.dep.accNo || '—'} · gửi ngày {dmy(l.date)} · {formatVND(l.debit)}. Kiểm tra lại kỳ hạn & lãi suất trên app ngân hàng.
                                  </p>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </BottomSheet>
  );
};
