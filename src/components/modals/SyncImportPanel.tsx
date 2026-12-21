import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { formatVND, getTodayDateString } from '../../utils/formatters';
import { norm } from '../../utils/bankStatement';
import { migrateOpening, OpeningBalance } from '../../utils/openings';
import { buildCategoryLookup, buildSyncChanges, planSync, SyncFile, SyncSelection } from '../../utils/syncImport';
import { showToast } from '../../utils/toast';

const dmy = (iso?: string) => (iso ? iso.split('-').reverse().join('/') : '—');
const selCls =
  'w-full min-h-[32px] px-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[12px] font-semibold text-slate-800 dark:text-slate-100';
const badge = 'px-1.5 py-0.5 rounded-md text-[10px] font-bold';
const TYPE_LABEL = { out: 'Chi tiêu', in: 'Thu nhập', refund: 'Hoàn tiền' } as const;

interface Summary {
  opening?: { from: number; to: number; date: string };
  edited: string[];
  deleted: string[];
  added: number;
  updated: number;
  skippedDup: number;
  balance: number;
  isCard: boolean;
  target: string;
}

/** Xem trước & đồng bộ file "Đồng bộ …" (SỬA / XÓA / THÊM MỚI + đổi Số dư đầu kỳ). */
export const SyncImportPanel: React.FC<{ file: SyncFile; fileName: string; onDone: () => void }> = ({ file, fileName, onDone }) => {
  const { data, applySyncChanges, allExpenseCategories, allIncomeCategories, categoryMap } = useFinance();
  const { plus, updatePlus, exportFullBackup } = usePlus();

  // Tài khoản / thẻ đích theo tên trong file (ưu tiên thẻ)
  const targets = useMemo(
    () => [
      ...data.cards.map(c => ({ id: c.id, name: c.name, isCard: true, balance: Number(c.currentBalance) || 0 })),
      ...data.accts.map(a => ({ id: a.id, name: a.name, isCard: false, balance: Number(a.balance) || 0 })),
    ],
    [data.cards, data.accts]
  );
  const [targetId, setTargetId] = useState('');
  useEffect(() => {
    const t = norm(file.target);
    const hit = targets.find(x => norm(x.name) === t) || targets.find(x => t && (norm(x.name).includes(t) || t.includes(norm(x.name))));
    setTargetId(hit?.id || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  const target = targets.find(t => t.id === targetId);

  const today = getTodayDateString();
  const oldOpening: OpeningBalance | undefined = useMemo(
    () => (target ? plus.openings?.[target.id] || migrateOpening(data, target.id, target.balance, today, plus.deletedTxIds) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [target?.id, plus.openings, data.records]
  );

  const lookupCat = useMemo(
    () => buildCategoryLookup({ expense: allExpenseCategories, income: allIncomeCategories }),
    [allExpenseCategories, allIncomeCategories]
  );
  const plan = useMemo(
    () => (target ? planSync(file, data, target.id, { deleted: plus.deletedTxIds, lookupCat, opening: oldOpening }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [file, target?.id, lookupCat, data.records, plus.deletedTxIds]
  );

  // Ngày chốt sao kê = ngày lớn nhất của các dòng đã lên sao kê; nhãn chờ = tháng kế tiếp
  const cutoff = useMemo(
    () => file.rows.filter(r => r.action === 'add' && !r.pending && r.date).reduce((m, r) => (r.date > m ? r.date : m), ''),
    [file]
  );
  const pendingTag = useMemo(() => {
    if (!cutoff) return '[Chờ sao kê kỳ sau]';
    let [y, m] = cutoff.split('-').map(Number);
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
    return `[Chờ SK T${String(m).padStart(2, '0')}/${y}]`;
  }, [cutoff]);

  const openingMatches = Boolean(file.opening && oldOpening && Math.round(oldOpening.balance) === Math.round(file.opening.oldBalance));
  const openingDone = Boolean(
    file.opening && oldOpening && Math.round(oldOpening.balance) === Math.round(file.opening.newBalance) && oldOpening.date <= file.opening.newDate
  );

  const [sel, setSel] = useState<SyncSelection>({ opening: false, rows: [], manual: {}, cats: {} });
  const [usePendingTag, setUsePendingTag] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(false);
  const [periodFilter, setPeriodFilter] = useState('');
  useEffect(() => {
    if (!plan) return;
    setSel({ opening: openingMatches, rows: plan.rows.map(p => p.defaultSel), manual: {}, cats: {} });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);

  const changes = useMemo(() => {
    if (!plan || !target || !oldOpening || sel.rows.length !== plan.rows.length) return null;
    return buildSyncChanges(file, plan, { ...sel, pendingTag: usePendingTag ? pendingTag : undefined }, data, target.id, {
      stored: target.balance,
      oldOpening,
      deleted: plus.deletedTxIds,
      now: Date.now(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, sel, usePendingTag, target?.id, target?.balance, oldOpening, data.records]);

  if (summary) {
    return (
      <div className="p-4 rounded-2xl bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 space-y-1.5 text-[12px]" aria-label="Kết quả đồng bộ">
        <p className="text-sm font-extrabold text-green-800 dark:text-green-200">✓ Đồng bộ xong vào {summary.target}</p>
        {summary.opening && (
          <p>
            • Đổi Số dư đầu kỳ: <b className="money-mask">{formatVND(summary.opening.from)}</b> → <b className="money-mask">{formatVND(summary.opening.to)}</b> (chốt hết ngày{' '}
            {dmy(summary.opening.date)})
          </p>
        )}
        <p>
          • Đã sửa {summary.edited.length} dòng{summary.edited.length ? `: ${summary.edited.join(', ')}` : ''}
        </p>
        <p>
          • Đã xóa {summary.deleted.length} dòng{summary.deleted.length ? `: ${summary.deleted.join(', ')}` : ''}
        </p>
        <p>• Đã thêm {summary.added} dòng mới</p>
        {summary.updated > 0 && <p>• Đã cập nhật {summary.updated} dòng có sẵn theo file mới (danh mục / trạng thái)</p>}
        <p>• Bỏ qua {summary.skippedDup} dòng đã có (trùng mã đối chiếu)</p>
        <p className="font-bold">
          • {summary.isCard ? 'Dư nợ' : 'Số dư'} mới: <span className="money-mask">{formatVND(summary.balance)}</span>
        </p>
        <button type="button" onClick={onDone} className="mt-2 w-full min-h-[42px] rounded-xl bg-emerald-600 text-white text-sm font-bold cursor-pointer">
          Đóng
        </button>
      </div>
    );
  }

  const setRow = (i: number, v: boolean) => setSel(s => ({ ...s, rows: s.rows.map((x, k) => (k === i ? v : x)) }));
  const rowsOf = (a: 'edit' | 'delete' | 'add') => (plan ? plan.rows.map((p, i) => ({ p, i })).filter(x => x.p.row.action === a) : []);
  const edits = rowsOf('edit');
  const dels = rowsOf('delete');
  const adds = rowsOf('add');
  const periods = Array.from(new Set(adds.map(x => x.p.row.period)));

  // Cảnh báo ràng buộc
  const pairWarn = (plan?.pairs || [])
    .filter(([a, b]) => Boolean(sel.rows[a]) !== Boolean(sel.rows[b]))
    .map(([a, b]) => `${file.rows[a].code} ↔ ${file.rows[b].code}`);
  const groupSel = (plan?.openingGroup || []).filter(i => sel.rows[i]).length;
  const groupN = plan?.openingGroup.length || 0;
  const openingWarn =
    file.opening && groupN > 0 && !openingDone
      ? sel.opening && groupSel < groupN
        ? `Đã tick đổi Số dư đầu kỳ nhưng bỏ ${groupN - groupSel}/${groupN} dòng kỳ cũ → dư nợ sẽ bị thiếu.`
        : !sel.opening && groupSel > 0
          ? `Đang thêm ${groupSel} dòng kỳ cũ nhưng KHÔNG đổi Số dư đầu kỳ → có thể bị cộng dôi.`
          : ''
      : '';
  const catWarn = plan ? plan.rows.filter((p, i) => sel.rows[i] && p.catMissing && !sel.cats[i]).length : 0;
  const dupWarn = plan ? plan.rows.filter((p, i) => sel.rows[i] && (p.status === 'maybeDup' || p.twin)).length : 0;
  const selAdds = adds.filter(x => sel.rows[x.i] && x.p.status !== 'refresh');
  const nRefresh = adds.filter(x => sel.rows[x.i] && x.p.status === 'refresh').length;
  const sumC = selAdds.reduce((s, x) => s + x.p.row.credit, 0);
  const sumN = selAdds.reduce((s, x) => s + x.p.row.debit, 0);
  const atCut = changes && cutoff ? changes.at(cutoff) : null;
  const nSel = sel.rows.filter(Boolean).length + (sel.opening ? 1 : 0);
  const debtLabel = target?.isCard ? 'Dư nợ' : 'Số dư';

  const confirmSync = () => {
    if (!changes || !target || !oldOpening || busy) return;
    if (pairWarn.length || openingWarn) {
      if (!confirm(`Còn cảnh báo:\n${[...pairWarn.map(p => 'Cặp chỉ tick một bên: ' + p), openingWarn].filter(Boolean).join('\n')}\n\nVẫn đồng bộ?`)) return;
    }
    setBusy(true);
    const prevOpenings = plus.openings;
    try {
      applySyncChanges({ targetId: target.id, removeIds: changes.removeIds, txs: changes.txs, finalBalance: changes.finalBalance });
      if (changes.newOpening) {
        const op = changes.newOpening;
        updatePlus(prev => ({ openings: { ...(prev.openings || {}), [target.id]: op } }));
      }
      const res: Summary = {
        opening: changes.newOpening ? { from: oldOpening.balance, to: changes.newOpening.balance, date: changes.newOpening.date } : undefined,
        edited: changes.edited,
        deleted: changes.deleted,
        added: changes.added,
        updated: changes.updated,
        skippedDup: changes.skippedDup,
        balance: target.isCard ? Math.max(0, changes.finalBalance) : changes.finalBalance,
        isCard: target.isCard,
        target: target.name,
      };
      setSummary(res);
      showToast('success', 'Đã đồng bộ dữ liệu', `${target.name}: sửa ${res.edited.length}, xóa ${res.deleted.length}, thêm ${res.added}${res.updated ? `, cập nhật ${res.updated}` : ''}`);
    } catch (e: any) {
      updatePlus({ openings: prevOpenings });
      showToast('danger', 'Đồng bộ thất bại — đã khôi phục như cũ', e?.message || '');
    } finally {
      setBusy(false);
    }
  };

  const catSelect = (i: number, type: 'out' | 'in' | 'refund', current: string) => {
    const list = type === 'in' ? allIncomeCategories : allExpenseCategories;
    return (
      <select
        className={selCls}
        value={sel.cats[i] || current}
        onChange={e => setSel(s => ({ ...s, cats: { ...s.cats, [i]: e.target.value } }))}
        aria-label={`Danh mục dòng ${file.rows[i].code}`}
      >
        {!list.some(c => c.key === (sel.cats[i] || current)) && <option value={sel.cats[i] || current}>{categoryMap[sel.cats[i] || current]?.name || current}</option>}
        {list.map(c => (
          <option key={c.key} value={c.key}>
            {c.name}
          </option>
        ))}
      </select>
    );
  };

  const money = (credit: number, debit: number) => (
    <span className="tabular-nums money-mask">
      {credit > 0 && <span className="text-green-600 font-bold">Có {formatVND(credit)}</span>}
      {credit > 0 && debit > 0 && ' · '}
      {debit > 0 && <span className="text-rose-600 font-bold">Nợ {formatVND(debit)}</span>}
      {credit === 0 && debit === 0 && <span className="text-slate-400">0 đ</span>}
    </span>
  );

  const candidateSelect = (i: number, cands: typeof data.records) => (
    <select
      className={selCls}
      value={sel.manual[i] || ''}
      onChange={e => {
        const v = e.target.value;
        setSel(s => {
          const manual = { ...s.manual };
          if (v) manual[i] = v;
          else delete manual[i];
          return { ...s, manual, rows: s.rows.map((x, k) => (k === i ? Boolean(v) : x)) };
        });
      }}
      aria-label={`Chọn giao dịch cho ${file.rows[i].code}`}
    >
      <option value="">— Chọn tay giao dịch cần {file.rows[i].action === 'delete' ? 'xóa' : 'sửa'} —</option>
      {cands.map(t => (
        <option key={t.id} value={t.id}>
          {dmy(t.date)} · {t.type === 'out' ? 'Nợ' : 'Có'} {formatVND(t.amount)} · {(t.note || categoryMap[t.cat]?.name || '').slice(0, 40)}
        </option>
      ))}
    </select>
  );

  return (
    <div className="space-y-3">
      <div className="p-2.5 rounded-xl bg-violet-50 dark:bg-violet-950/30 text-[11px] text-violet-800 dark:text-violet-200">
        <b>File đồng bộ Sổ Thu Chi</b> · {fileName} · trang “{file.sheetName}” · {edits.length} SỬA · {dels.length} XÓA · {adds.length} THÊM MỚI
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-[180px]">
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block mb-1">
            Tài khoản đích {file.target ? `(file ghi: “${file.target}”)` : ''}
          </label>
          <select className={selCls + ' !min-h-[40px] !text-sm'} value={targetId} onChange={e => setTargetId(e.target.value)} aria-label="Tài khoản đích đồng bộ">
            <option value="">— Chọn tài khoản / thẻ —</option>
            {targets.map(t => (
              <option key={t.id} value={t.id}>
                {t.isCard ? '💳 ' : ''}
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={exportFullBackup}
          className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-[12px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
        >
          <Download size={14} /> Tải sao lưu JSON trước khi đồng bộ
        </button>
      </div>

      {!target && <p className="text-xs font-semibold text-rose-600">Chưa tìm thấy “{file.target}” trong app — hãy chọn tài khoản / thẻ đích.</p>}

      {target && plan && (
        <>
          {/* 1. Đầu kỳ */}
          {file.opening && oldOpening && (
            <section className="p-3 rounded-2xl bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900 space-y-1.5" aria-label="Sửa đầu kỳ">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5 w-4 h-4"
                  checked={sel.opening}
                  disabled={openingDone}
                  onChange={e => setSel(s => ({ ...s, opening: e.target.checked }))}
                  aria-label="Đổi số dư đầu kỳ"
                />
                <span className="text-[12px] text-orange-900 dark:text-orange-100">
                  <b>SỬA ĐẦU KỲ {target.name}:</b> {debtLabel} đầu kỳ <b className="money-mask">{formatVND(file.opening.oldBalance)}</b> →{' '}
                  <b className="money-mask">{formatVND(file.opening.newBalance)}</b> · Ngày chốt {dmy(oldOpening.date)} → <b>{dmy(file.opening.newDate)}</b>
                  {file.opening.newStart && <> (kỳ bắt đầu {dmy(file.opening.newStart)})</>}
                </span>
              </label>
              {file.opening.notice && <p className="text-[11px] font-semibold text-orange-800 dark:text-orange-200">{file.opening.notice}</p>}
              {file.opening.detailNotice && file.opening.detailNotice !== file.opening.notice && (
                <p className="text-[11px] text-orange-700 dark:text-orange-300">{file.opening.detailNotice}</p>
              )}
              {openingDone ? (
                <p className="text-[11px] font-bold text-green-700 dark:text-green-300">✓ Đã đổi đầu kỳ trước đó (hiện là {formatVND(oldOpening.balance)}).</p>
              ) : (
                !openingMatches && (
                  <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                    ⚠ Số dư đầu kỳ hiện tại trên app là <span className="money-mask">{formatVND(oldOpening.balance)}</span> (chốt {dmy(oldOpening.date)}), khác số cũ trong file — đã bỏ tick, hãy kiểm tra trước khi đổi.
                  </p>
                )
              )}
            </section>
          )}

          {/* 2. SỬA */}
          {edits.length > 0 && (
            <section className="space-y-1.5" aria-label="Nhóm SỬA">
              <p className="text-xs font-extrabold text-amber-800 dark:text-amber-300 px-1">SỬA · {edits.length} giao dịch ghi sai</p>
              {edits.map(({ p, i }) => {
                const r = p.row;
                const o = r.old!;
                return (
                  <div key={i} data-sync={r.code} className="p-2.5 rounded-2xl bg-yellow-50 dark:bg-yellow-950/20 border border-yellow-200 dark:border-yellow-900 text-[11px] space-y-1">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input type="checkbox" className="mt-0.5 w-4 h-4" checked={Boolean(sel.rows[i])} onChange={e => setRow(i, e.target.checked)} aria-label={`Chọn ${r.code}`} />
                      <span className="min-w-0 flex-1">
                        <b className="font-mono">{r.code}</b>
                        {p.status === 'synced' && <span className={`${badge} ml-1 bg-green-100 text-green-700`}>Đã đồng bộ</span>}
                        {p.status === 'match' && p.matchTx && <span className={`${badge} ml-1 bg-white/70 text-slate-600`}>Khớp: {(p.matchTx.note || '').slice(0, 40)}</span>}
                        <span className="block text-slate-700 dark:text-slate-200">
                          Ngày {dmy(o.date)} → <b>{dmy(r.date)}</b> · {money(o.credit, o.debit)} → {money(r.credit, r.debit)}
                        </span>
                        <span className="block text-slate-600 dark:text-slate-300">
                          Danh mục → <b>{r.catName || '—'}</b> · {TYPE_LABEL[r.type]}
                          {r.exclude && ' · Loại trừ'}
                        </span>
                        {o.note !== r.note && (
                          <span className="block text-slate-500 break-words">
                            “{o.note}” → <b className="text-slate-700 dark:text-slate-200">“{r.note}”</b>
                          </span>
                        )}
                        {r.notice && <span className="block text-amber-800 dark:text-amber-300 italic">{r.notice}</span>}
                      </span>
                    </label>
                    {(p.status === 'noMatch' || p.status === 'multiMatch') && (
                      <div className="pl-6 space-y-1">
                        <p className="font-bold text-amber-700">
                          ⚠ {p.status === 'noMatch' ? 'Không tìm thấy giao dịch cũ khớp ngày + số tiền' : `Khớp ${p.candidates.length} giao dịch`} — chọn tay hoặc bỏ qua.
                        </p>
                        {candidateSelect(i, p.candidates)}
                      </div>
                    )}
                    {sel.rows[i] && p.catMissing && (
                      <div className="pl-6">
                        <p className="font-bold text-amber-700">⚠ Chưa có danh mục “{r.catName}” — chọn danh mục tương ứng:</p>
                        {catSelect(i, r.type, p.catKey)}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {/* 3. XÓA */}
          {dels.length > 0 && (
            <section className="space-y-1.5" aria-label="Nhóm XÓA">
              <p className="text-xs font-extrabold text-rose-700 dark:text-rose-300 px-1">XÓA · {dels.length} giao dịch</p>
              {dels.map(({ p, i }) => {
                const r = p.row;
                const o = r.old!;
                return (
                  <div key={i} data-sync={r.code} className="p-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-[11px] space-y-1">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input type="checkbox" className="mt-0.5 w-4 h-4" checked={Boolean(sel.rows[i])} onChange={e => setRow(i, e.target.checked)} aria-label={`Chọn ${r.code}`} />
                      <span className="min-w-0 flex-1">
                        <b className="font-mono">{r.code}</b> · {dmy(o.date)} · {money(o.credit, o.debit)} · {o.note || r.note}
                        <span className="block font-bold text-rose-700 dark:text-rose-300">
                          Sẽ xóa khỏi {target.name} — bỏ tích nếu muốn giữ lại hoặc tự chuyển sang ví/thẻ khác
                        </span>
                        {r.notice && <span className="block text-rose-800/80 dark:text-rose-200/80 italic">{r.notice}</span>}
                      </span>
                    </label>
                    {(p.status === 'noMatch' || p.status === 'multiMatch') && (
                      <div className="pl-6 space-y-1">
                        <p className="font-bold text-amber-700">
                          {p.status === 'noMatch' ? 'Không còn giao dịch khớp (có thể đã xóa trước đó).' : `Khớp ${p.candidates.length} giao dịch — chọn tay.`}
                        </p>
                        {candidateSelect(i, p.candidates)}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {/* 4. THÊM MỚI */}
          <section className="space-y-1.5" aria-label="Nhóm THÊM MỚI">
            <p className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300 px-1">THÊM MỚI · {adds.length} giao dịch</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {periods.map(per => {
                const g = adds.filter(x => x.p.row.period === per);
                const gs = g.filter(x => sel.rows[x.i]);
                const all = gs.length === g.length;
                return (
                  <div key={per} className="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-[11px]">
                    <label className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={all}
                        onChange={e => setSel(s => ({ ...s, rows: s.rows.map((v, k) => (g.some(x => x.i === k) && plan.rows[k].status !== 'dupRef' ? e.target.checked : v)) }))}
                        aria-label={`Chọn cả nhóm ${per}`}
                      />
                      {per || 'Khác'}
                    </label>
                    <p className="text-slate-500 tabular-nums">
                      {gs.length}/{g.length} dòng · <span className="money-mask">Có {formatVND(gs.reduce((s, x) => s + x.p.row.credit, 0))}</span> ·{' '}
                      <span className="money-mask">Nợ {formatVND(gs.reduce((s, x) => s + x.p.row.debit, 0))}</span>
                    </p>
                  </div>
                );
              })}
            </div>
            {adds.some(x => x.p.row.pending) && (
              <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setSel(s => ({ ...s, rows: s.rows.map((v, k) => (plan.rows[k].row.action === 'add' && plan.rows[k].row.pending ? false : v)) }))}
                  className="px-2.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 cursor-pointer"
                >
                  Bỏ tích nhóm “Chưa lên SK”
                </button>
                <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 cursor-pointer">
                  <input type="checkbox" checked={usePendingTag} onChange={e => setUsePendingTag(e.target.checked)} aria-label="Gắn nhãn chờ sao kê" />
                  Gắn nhãn {pendingTag} vào ghi chú nhóm chưa lên SK
                </label>
              </div>
            )}
            <div className="flex flex-wrap gap-1 text-[11px] font-semibold">
              {['', ...periods].map(per => (
                <button
                  key={per || 'all'}
                  type="button"
                  onClick={() => setPeriodFilter(per)}
                  className={`px-2 py-1 rounded-full cursor-pointer ${periodFilter === per ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-800'}`}
                >
                  {per || 'Tất cả'}
                </button>
              ))}
            </div>
            {adds
              .filter(x => !periodFilter || x.p.row.period === periodFilter)
              .map(({ p, i }) => {
                const r = p.row;
                return (
                  <div
                    key={i}
                    data-sync={r.code}
                    className={`p-2 rounded-2xl border text-[11px] ${sel.rows[i] ? 'border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900' : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 opacity-80'}`}
                  >
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        className="mt-0.5 w-4 h-4"
                        checked={Boolean(sel.rows[i])}
                        disabled={p.status === 'dupRef'}
                        onChange={e => setRow(i, e.target.checked)}
                        aria-label={`Chọn ${r.code}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex justify-between gap-2">
                          <span>
                            <b className="font-mono">{r.code}</b> · {dmy(r.date)} · {TYPE_LABEL[r.type]} · {r.catName}
                          </span>
                          {money(r.credit, r.debit)}
                        </span>
                        <span className="block text-slate-600 dark:text-slate-300 break-words">{r.note}</span>
                        <span className="flex flex-wrap gap-1 mt-0.5">
                          <span className={`${badge} ${r.pending ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{r.period}</span>
                          {r.exclude && <span className={`${badge} bg-slate-200 text-slate-600`}>Loại trừ khỏi báo cáo</span>}
                          {p.status === 'refresh' && p.matchTx && (
                            <span className={`${badge} bg-sky-100 text-sky-800`}>
                              Đã có · sẽ CẬP NHẬT
                              {p.matchTx.cat !== (sel.cats[i] || p.catKey) &&
                                ` danh mục “${categoryMap[p.matchTx.cat]?.name || p.matchTx.cat}” → “${categoryMap[sel.cats[i] || p.catKey]?.name || r.catName}”`}
                              {Boolean(p.matchTx.excludeFromReport) !== r.exclude && ` · ${r.exclude ? 'Loại trừ' : 'Tính vào ngân sách'}`}
                              {Math.round(p.matchTx.amount) !== r.amount && ` · ${formatVND(p.matchTx.amount)} → ${formatVND(r.amount)}`}
                              {p.matchTx.date !== r.date && ` · ngày ${dmy(p.matchTx.date)} → ${dmy(r.date)}`}
                            </span>
                          )}
                          {p.status === 'dupRef' && <span className={`${badge} bg-green-100 text-green-700`}>Đã có (trùng mã đối chiếu) — bỏ qua</span>}
                          {p.status === 'maybeDup' && (
                            <span className={`${badge} bg-amber-100 text-amber-700`}>Nghi trùng ngày/tiền: “{(p.maybeTx?.note || '').slice(0, 40)}” — vẫn giữ tick</span>
                          )}
                          {p.twin && p.status !== 'dupRef' && <span className={`${badge} bg-amber-100 text-amber-700`}>Nghi trùng ngày/tiền (2 dòng thật trong file)</span>}
                          {p.catMissing && <span className={`${badge} bg-amber-100 text-amber-700`}>Chưa có danh mục “{r.catName}”</span>}
                        </span>
                      </span>
                    </label>
                    {sel.rows[i] && p.catMissing && <div className="pl-6 mt-1">{catSelect(i, r.type, p.catKey)}</div>}
                  </div>
                );
              })}
          </section>

          {/* Cảnh báo & tổng kết */}
          {(pairWarn.length > 0 || openingWarn) && (
            <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-[11px] font-bold text-rose-700 dark:text-rose-300 space-y-0.5" aria-label="Cảnh báo ràng buộc">
              {pairWarn.map(p => (
                <p key={p} className="flex gap-1">
                  <AlertTriangle size={13} className="shrink-0" /> Cặp phải đi cùng nhau nhưng chỉ tick một bên: {p}
                </p>
              ))}
              {openingWarn && (
                <p className="flex gap-1">
                  <AlertTriangle size={13} className="shrink-0" /> {openingWarn}
                </p>
              )}
            </div>
          )}

          <div className="sticky bottom-0 -mx-1 px-1 pt-1.5 pb-1 bg-white/95 dark:bg-slate-900/95 backdrop-blur space-y-1.5" aria-label="Tổng kết đồng bộ">
            <div className="px-2 text-[10.5px] tabular-nums leading-snug text-slate-600 dark:text-slate-300">
              <p>
                {nRefresh > 0 && <b className="text-sky-700">Cập nhật {nRefresh} dòng có sẵn · </b>}
                Thêm {selAdds.length} · <span className="money-mask text-green-700">Có {formatVND(sumC)}</span> · <span className="money-mask text-rose-700">Nợ {formatVND(sumN)}</span>
                {catWarn > 0 && <span className="text-amber-700 font-bold"> · {catWarn} thiếu danh mục</span>}
                {dupWarn > 0 && <span className="text-amber-700 font-bold"> · {dupWarn} nghi trùng</span>}
              </p>
              {changes && (
                <p className="font-bold text-slate-800 dark:text-slate-100">
                  {debtLabel} <span className="money-mask">{formatVND(target.balance)}</span> →{' '}
                  <span className="money-mask text-emerald-700 dark:text-emerald-300">{formatVND(changes.finalBalance)}</span>
                  {atCut && (
                    <span className="font-normal text-slate-500">
                      {' '}
                      · mốc {dmy(cutoff)}: <span className="money-mask">{formatVND(atCut.balance)}</span> ({atCut.count} dòng)
                    </span>
                  )}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={confirmSync}
              disabled={!changes || busy || nSel === 0}
              className="w-full min-h-[42px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-bold cursor-pointer"
            >
              Xác nhận đồng bộ ({nSel} mục)
            </button>
          </div>
        </>
      )}
    </div>
  );
};
