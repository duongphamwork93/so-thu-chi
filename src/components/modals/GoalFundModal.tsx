import React, { useEffect, useState } from 'react';
import { Check, Link2, PiggyBank, Wallet } from 'lucide-react';
import { CategorySelectDropdown } from '../CategorySelectDropdown';
import { BottomSheet, inputClass, labelClass } from '../ui/BottomSheet';
import { useFinance } from '../../context/FinanceContext';
import { usePlus } from '../../context/PlusContext';
import { formatCurrencyInput, parseCurrencyInput } from '../../utils/numberFormatters';
import { calculateDepositAccrued, formatDepositTerm, formatVND, formatVNDShort, getTodayDateString } from '../../utils/formatters';
import { showToast } from '../../utils/toast';

interface GoalFundModalProps {
  goalId: string | null;
  mode: 'contribute' | 'link' | 'spend';
  onClose: () => void;
  onReached?: () => void;
}

export const GoalFundModal: React.FC<GoalFundModalProps> = ({ goalId, mode, onClose, onReached }) => {
  const { data, contributeGoal, updateGoal, updateDeposit, addTransaction } = useFinance();
  const { plus, updatePlus } = usePlus();
  const goal = data.goals.find(g => g.id === goalId);

  const [amountStr, setAmountStr] = useState('');
  const [accountId, setAccountId] = useState('');
  const [linked, setLinked] = useState<string[]>([]);
  // Chi quỹ
  const [spendSource, setSpendSource] = useState(''); // 'acc:<id>' | 'card:<id>' | 'dep:<id>'
  const [spendCat, setSpendCat] = useState('khac');
  const [spendNote, setSpendNote] = useState('');

  useEffect(() => {
    if (!goalId) return;
    setAmountStr('');
    setAccountId(data.accts.find(a => a.type === 'bank')?.id || data.accts[0]?.id || '');
    setLinked(plus.goalDepositLinks[goalId] || []);
    const tech = data.accts.find(a => a.type !== 'invest' && a.name.toLowerCase().includes('tech'));
    setSpendSource(`acc:${tech?.id || data.accts.find(a => a.type === 'bank')?.id || data.accts[0]?.id || ''}`);
    setSpendCat('khac');
    const g = data.goals.find(x => x.id === goalId);
    setSpendNote(g ? `Chi từ quỹ: ${g.title}` : "Chi từ quỹ");
  }, [goalId, mode]);

  if (!goal) return null;

  const ownerOf = (depId: string): string | undefined =>
    Object.entries(plus.goalDepositLinks).find(([gid, ids]) => gid !== goal.id && ids.includes(depId))?.[0];

  const activeDeps = data.deps.filter(d => !d.closed);
  const amount = parseCurrencyInput(amountStr);

  const handleContribute = () => {
    if (amount <= 0) return;
    contributeGoal(goal.id, amount, accountId || undefined);
    showToast('success', `Đã nạp ${formatVND(amount)} vào "${goal.title}"`);
    const linkedSum = (plus.goalDepositLinks[goal.id] || []).reduce((s, id) => {
      const d = data.deps.find(x => x.id === id && !x.closed);
      return s + (d ? d.amount + calculateDepositAccrued(d).accrued : 0);
    }, 0);
    if (goal.currentAmount + linkedSum < goal.targetAmount && goal.currentAmount + linkedSum + amount >= goal.targetAmount) {
      onReached?.();
    }
    onClose();
  };

  // ----- Chi quỹ -----
  const linkedActiveDeps = (plus.goalDepositLinks[goal.id] || [])
    .map(id => data.deps.find(d => d.id === id && !d.closed))
    .filter((d): d is NonNullable<typeof d> => Boolean(d));
  const srcKind = spendSource.split(':')[0] as 'acc' | 'card' | 'dep';
  const srcId = spendSource.slice(srcKind.length + 1);
  const srcDep = srcKind === 'dep' ? linkedActiveDeps.find(d => d.id === srcId) : undefined;
  const spendLimit = srcKind === 'dep' ? srcDep?.amount || 0 : goal.currentAmount;
  const spendTooBig = amount > spendLimit;

  const handleSpend = () => {
    if (amount <= 0 || spendTooBig) return;
    const note = spendNote.trim() || `Chi từ quỹ: ${goal.title}`;
    if (srcKind === 'dep' && srcDep) {
      // Chi thẳng từ sổ tiết kiệm liên kết: giảm gốc sổ (quỹ tự giảm theo vì đã tính số dư sổ)
      updateDeposit(srcDep.id, { amount: srcDep.amount - amount, closed: srcDep.amount - amount <= 0 ? true : srcDep.closed });
      addTransaction({ type: 'out', cat: spendCat, amount, date: getTodayDateString(), note: `${note} (từ sổ ${srcDep.bank})`, excludeFromReport: true });
    } else {
      // Chi từ ví/thẻ: trừ phần tích luỹ của quỹ + ghi khoản chi ở nguồn tiền thực chi
      updateGoal(goal.id, { currentAmount: Math.max(0, goal.currentAmount - amount) });
      addTransaction({
        type: 'out',
        cat: spendCat,
        amount,
        date: getTodayDateString(),
        note,
        accountId: srcId || undefined,
        excludeFromReport: true,
      });
    }
    showToast('success', `Đã chi ${formatVND(amount)} từ "${goal.title}"`, 'Không tính vào báo cáo 6 Hũ hằng tháng.');
    onClose();
  };

  const handleSaveLinks = () => {
    updatePlus(prev => {
      const next: Record<string, string[]> = {};
      // Một sổ chỉ thuộc một quỹ: gỡ khỏi quỹ khác nếu vừa được chọn ở quỹ này
      Object.entries(prev.goalDepositLinks).forEach(([gid, ids]) => {
        if (gid === goal.id) return;
        const kept = ids.filter(id => !linked.includes(id));
        if (kept.length > 0) next[gid] = kept;
      });
      if (linked.length > 0) next[goal.id] = linked;
      return { goalDepositLinks: next };
    });
    showToast('success', `Đã cập nhật sổ tiết kiệm liên kết cho "${goal.title}"`);
    onClose();
  };

  return (
    <BottomSheet
      isOpen={Boolean(goalId)}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {mode === 'spend' ? (
            <Wallet size={18} className="text-rose-500" />
          ) : mode === 'contribute' ? (
            <PiggyBank size={18} className="text-emerald-600" />
          ) : (
            <Link2 size={18} className="text-emerald-600" />
          )}
          {mode === 'spend' ? 'Chi tiền từ quỹ' : mode === 'contribute' ? 'Nạp tiền vào quỹ' : 'Liên kết sổ tiết kiệm'}
        </span>
      }
      subtitle={goal.title}
      footer={
        mode === 'spend' ? (
          <button
            type="button"
            disabled={amount <= 0 || spendTooBig}
            onClick={handleSpend}
            className="w-full min-h-[46px] rounded-2xl bg-rose-500 hover:bg-rose-600 disabled:opacity-40 text-white text-sm font-bold active:scale-95 transition-all cursor-pointer"
          >
            Xác nhận chi {amount > 0 ? formatVND(amount) : ''}
          </button>
        ) : mode === 'contribute' ? (
          <button
            type="button"
            disabled={amount <= 0}
            onClick={handleContribute}
            className="w-full min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-sm font-bold active:scale-95 transition-all cursor-pointer"
          >
            Nạp {amount > 0 ? formatVND(amount) : ''}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSaveLinks}
            className="w-full min-h-[46px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
          >
            <Check size={16} />
            Lưu liên kết ({linked.length} sổ)
          </button>
        )
      }
    >
      {mode === 'spend' ? (
        <>
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 text-xs flex justify-between gap-2">
            <span className="text-slate-500">Quỹ đang có (nạp tay)</span>
            <strong className="money-mask tabular-nums">{formatVND(goal.currentAmount)}</strong>
          </div>
          <div>
            <label className={labelClass}>Số tiền chi (₫)</label>
            <input
              className={inputClass}
              inputMode="numeric"
              autoFocus
              value={amountStr}
              onChange={e => setAmountStr(formatCurrencyInput(e.target.value))}
              placeholder="VD: 3.000.000"
            />
            {spendTooBig && (
              <p className="text-[11px] text-rose-500 mt-1">
                Vượt số tiền có thể chi từ nguồn này ({formatVND(spendLimit)}).
                {srcKind !== 'dep' && linkedActiveDeps.length > 0 ? ' Chọn sổ tiết kiệm liên kết làm nguồn chi.' : ''}
              </p>
            )}
          </div>
          <div>
            <label className={labelClass}>Nguồn tiền thực chi</label>
            <select className={inputClass} value={spendSource} onChange={e => setSpendSource(e.target.value)}>
              <optgroup label="Ví & Tài khoản (trừ vào phần nạp tay của quỹ)">
                {data.accts.map(a => (
                  <option key={a.id} value={`acc:${a.id}`}>
                    🏦 {a.name}
                  </option>
                ))}
              </optgroup>
              {data.cards.length > 0 && (
                <optgroup label="Thẻ tín dụng">
                  {data.cards.map(c => (
                    <option key={c.id} value={`card:${c.id}`}>
                      💳 {c.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {linkedActiveDeps.length > 0 && (
                <optgroup label="Sổ tiết kiệm liên kết với quỹ">
                  {linkedActiveDeps.map(d => (
                    <option key={d.id} value={`dep:${d.id}`}>
                      🐷 Sổ {d.bank} · {formatVND(d.amount)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          <CategorySelectDropdown type="out" label="Danh mục" value={spendCat} onChange={setSpendCat} showFrequent={false} />
          <div>
            <label className={labelClass}>Ghi chú</label>
            <input className={inputClass} value={spendNote} onChange={e => setSpendNote(e.target.value)} />
          </div>
          <p className="text-[11px] text-slate-400">
            Khoản chi này tự bật <strong>Không tính vào báo cáo</strong> — chi lớn từ quỹ tích luỹ (biếu Tết, sửa răng cho mẹ…) không
            làm vượt trần 6 Hũ hằng tháng.
          </p>
        </>
      ) : mode === 'contribute' ? (
        <>
          <div>
            <label className={labelClass}>Số tiền nạp (₫)</label>
            <input
              className={inputClass}
              inputMode="numeric"
              autoFocus
              value={amountStr}
              onChange={e => setAmountStr(formatCurrencyInput(e.target.value))}
              placeholder="VD: 5.000.000"
            />
          </div>
          <div>
            <label className={labelClass}>Trích từ ví</label>
            <select className={inputClass} value={accountId} onChange={e => setAccountId(e.target.value)}>
              <option value="">Không trừ ví (chỉ cập nhật số đã có)</option>
              {data.accts.map(a => (
                <option key={a.id} value={a.id}>
                  {a.name} · {formatVNDShort(a.balance)}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400 mt-1">
              Khi trừ ví, app ghi một khoản "Tiết kiệm" (hũ LTS) để số dư ví luôn khớp thực tế.
            </p>
          </div>
        </>
      ) : activeDeps.length === 0 ? (
        <p className="text-sm text-slate-500 text-center py-6">Bạn chưa có sổ tiết kiệm nào đang mở.</p>
      ) : (
        <div className="space-y-2">
          <p className="text-[11px] text-slate-500">
            Số dư (gốc + lãi tạm tính) của các sổ được chọn sẽ cộng thẳng vào tiến độ quỹ.
          </p>
          {activeDeps.map(d => {
            const checked = linked.includes(d.id);
            const owner = ownerOf(d.id);
            const ownerTitle = owner ? data.goals.find(g => g.id === owner)?.title : undefined;
            const { accrued } = calculateDepositAccrued(d);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => setLinked(prev => (checked ? prev.filter(x => x !== d.id) : [...prev, d.id]))}
                className={`w-full min-h-[60px] text-left p-3 rounded-2xl border flex items-center gap-3 transition-all cursor-pointer ${
                  checked
                    ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 ${
                    checked ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {checked && <Check size={14} strokeWidth={3} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {d.bank} · {formatDepositTerm(d)} · {d.interestRate}%
                  </p>
                  <p className="text-[11px] text-slate-400 truncate">
                    Đáo hạn {d.maturityDate.split('-').reverse().join('/')}
                    {ownerTitle && !checked ? ` · đang thuộc "${ownerTitle}"` : ''}
                  </p>
                </div>
                <span className="money-mask text-sm font-extrabold text-slate-900 dark:text-white tabular-nums shrink-0">
                  {formatVNDShort(d.amount + accrued)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </BottomSheet>
  );
};
