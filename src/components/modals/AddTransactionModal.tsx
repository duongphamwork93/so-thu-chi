import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Sparkles,
  Check,
  Calendar,
  CreditCard,
  FileText,
  ArrowDownLeft,
  ArrowUpRight,
  Plus,
  Users,
  Mic,
  Search,
  ChevronDown,
  ChevronUp,
  Compass,
  MapPin,
  EyeOff,
  Camera,
  Edit3,
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { canonicalCategoryKey, guessCategoryByText, removeVietnameseAccents } from '../../constants/categories';
import { CategoryIcon } from '../CategoryIcon';
import { formatVND, getTodayDateString, parseVietnameseMoneyText } from '../../utils/formatters';
import { formatCurrencyInput, parseCurrencyInput } from '../../utils/numberFormatters';
import { resolveDefaultPaymentAccountId } from '../../utils/paymentMatcher';
import { TransactionType, TxType, BeneficiaryKey } from '../../types/finance';
import { getBeneficiaries } from '../../constants/beneficiaries';
import { AddCategoryModal } from './AddCategoryModal';
import { ParsedVoiceTransaction } from './VoiceTransactionModal';
import { ReceiptScannerPanel } from '../ReceiptScannerPanel';
import { CategorySelectDropdown } from '../CategorySelectDropdown';
import { BudgetGuardrailNote, useBudgetGuardrail } from '../BudgetGuardrail';
import { AlertTriangle, ArrowRightLeft } from 'lucide-react';
import { usePlus } from '../../context/PlusContext';
import { getCardCycleLimitSpending, selfLimitLevel } from '../../utils/cardSelfLimit';
import { parseQuickText } from '../../utils/quickParse';
import { evaluateSpendNotices } from '../../utils/spendGuard';
import { showToast } from '../../utils/toast';
import { computeFx, DEFAULT_FX_FEE_RATE, DEFAULT_USD_RATE, fmtPct, fmtRate, fmtUsd, parseRate, parseUsd } from '../../utils/fx';
import { aiFetch } from '../../utils/aiFetch';

interface AddTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialType?: TransactionType;
  defaultAccountId?: string;
  initialDate?: string;
  prefilledData?: ParsedVoiceTransaction | null;
  onOpenVoice?: () => void;
  /** Mở màn Chuyển tiền giữa các tài khoản (không tính thu/chi) */
  onOpenTransfer?: () => void;
  /** Chế độ mở mặc định — mặc định 'receipt' (Quét hoá đơn) */
  initialMode?: 'receipt' | 'manual';
  /** Ảnh hoá đơn đã chọn sẵn từ lối tắt ở trang Tổng quan → quét ngay */
  initialFiles?: File[] | null;
}

export const AddTransactionModal: React.FC<AddTransactionModalProps> = ({
  isOpen,
  onClose,
  initialType = 'out',
  defaultAccountId,
  initialDate,
  prefilledData,
  onOpenVoice,
  onOpenTransfer,
  initialMode = 'receipt',
  initialFiles,
}) => {
  const { addTransaction, importBankItems, updateSettings, data, allExpenseCategories, allIncomeCategories, categoryMap, payCreditCard, recordDebtPayment } = useFinance();
  const { plus, updatePlus } = usePlus();
  // Khoản trả bằng USD: Gốc = USD × tỷ giá, Phí ngoại tệ = Gốc × % phí → ghi 2 dòng
  const [fxOn, setFxOn] = useState(false);
  const [usdStr, setUsdStr] = useState('');
  const [fxRateStr, setFxRateStr] = useState('');
  const [fxFeeStr, setFxFeeStr] = useState(String(DEFAULT_FX_FEE_RATE * 100).replace('.', ','));

  const [entryMode, setEntryMode] = useState<'manual' | 'receipt'>(initialMode);
  const [type, setType] = useState<TxType>(initialType);
  const [amountStr, setAmountStr] = useState<string>('');
  const [selectedCat, setSelectedCat] = useState<string>(initialType === 'out' ? 'an_uong' : 'luong');
  const [selectedAccount, setSelectedAccount] = useState<string>(() =>
    defaultAccountId || resolveDefaultPaymentAccountId({ type: initialType, data }).accountId
  );
  const [hasManualAccount, setHasManualAccount] = useState<boolean>(Boolean(defaultAccountId));
  const [date, setDate] = useState<string>(initialDate || getTodayDateString());
  const [note, setNote] = useState<string>('');
  // Trả nợ gốc / trả thẻ: BẮT BUỘC chọn thẻ hoặc khoản nợ được giảm ('card:<id>' | 'debt:<id>' | 'none')
  const [debtTarget, setDebtTarget] = useState<string>('');
  const [debtTargetError, setDebtTargetError] = useState<string>('');
  const [beneficiary, setBeneficiary] = useState<BeneficiaryKey>('family');
  const [isAddCategoryOpen, setIsAddCategoryOpen] = useState<boolean>(false);

  // Extended details (MISA Thêm chi tiết)
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const [tripName, setTripName] = useState<string>('');
  const [counterparty, setCounterparty] = useState<string>('');
  const [location, setLocation] = useState<string>('');
  const [excludeFromReport, setExcludeFromReport] = useState<boolean>(false);
  /** Bạn đã tự bật/tắt ô "Không tính vào báo cáo" → không tự đổi theo loại giao dịch nữa */
  const [excludeTouched, setExcludeTouched] = useState<boolean>(false);

  // Hoàn tiền / cashback về THẺ tín dụng: chỉ giảm dư nợ thẻ, mặc định KHÔNG tính là thu (bạn vẫn bỏ chọn được)
  const isCardCashback = type === 'in' && selectedCat === 'hoan_tien' && data.cards.some(c => c.id === selectedAccount);
  const excludeEffective = excludeTouched ? excludeFromReport : excludeFromReport || isCardCashback;

  // Category search & section filter
  const [catSearch, setCatSearch] = useState<string>('');
  const [selectedSection, setSelectedSection] = useState<string>('all');

  // Quick text input
  const [quickInput, setQuickInput] = useState<string>('');
  const [isParsingQuick, setIsParsingQuick] = useState<boolean>(false);

  // Sync state when modal opens (including prefilledData from Voice or initialDate from Calendar)
  useEffect(() => {
    if (!isOpen) return;

    setEntryMode(prefilledData ? 'manual' : initialMode);
    setCatSearch('');
    setSelectedSection('all');
    setQuickInput('');

    if (prefilledData) {
      setType(prefilledData.type);
      setAmountStr(prefilledData.amount > 0 ? formatCurrencyInput(prefilledData.amount) : '');
      setSelectedCat(prefilledData.category || (prefilledData.type === 'in' ? 'luong' : 'an_uong'));
      setDate(prefilledData.date || getTodayDateString());
      setNote(prefilledData.note || '');
      setBeneficiary(prefilledData.beneficiary || 'family');
      setTripName(prefilledData.tripName || '');
      setCounterparty(prefilledData.counterparty || '');
      setLocation(prefilledData.location || '');
      setExcludeFromReport(false);
      setExcludeTouched(false);
      setShowDetails(Boolean(prefilledData.tripName || prefilledData.counterparty || prefilledData.location));
      if (prefilledData.accountId) {
        setSelectedAccount(prefilledData.accountId);
        setHasManualAccount(true);
      } else {
        setHasManualAccount(false);
        const resolved = resolveDefaultPaymentAccountId({ type: prefilledData.type, data });
        setSelectedAccount(resolved.accountId);
      }
      return;
    }

    setType(initialType);
    setSelectedCat(initialType === 'out' ? 'an_uong' : 'luong');
    setAmountStr('');
    setFxOn(false);
    setUsdStr('');
    setNote('');
    setDebtTarget('');
    setDebtTargetError('');
    setBeneficiary('family');
    setTripName('');
    setCounterparty('');
    setLocation('');
    setExcludeFromReport(false);
    setExcludeTouched(false);
    setShowDetails(false);
    setDate(initialDate || getTodayDateString());

    if (defaultAccountId) {
      setHasManualAccount(true);
      setSelectedAccount(defaultAccountId);
    } else {
      setHasManualAccount(false);
      const resolved = resolveDefaultPaymentAccountId({ type: initialType, data });
      setSelectedAccount(resolved.accountId);
    }
  }, [isOpen, initialType, defaultAccountId, initialDate, prefilledData]);

  const autoResolved = useMemo(
    () =>
      resolveDefaultPaymentAccountId({
        type: type === 'in' ? 'in' : 'out',
        text: `${quickInput} ${note}`,
        data,
      }),
    [type, quickInput, note, data]
  );

  // Automatically pick primary card or matching keyword rule unless user manually overrode dropdown
  useEffect(() => {
    if (!isOpen || hasManualAccount) return;
    if (autoResolved.accountId) {
      setSelectedAccount(autoResolved.accountId);
    }
  }, [isOpen, hasManualAccount, autoResolved.accountId]);

  const beneficiariesList = useMemo(
    () => getBeneficiaries(data?.settings?.memberNames, data?.settings?.customMembers) || [],
    [data?.settings?.memberNames, data?.settings?.customMembers]
  );
  const activeBeneficiary = (beneficiariesList || []).find(b => b.key === beneficiary) || beneficiariesList[0];

  const currentCategories = type !== 'in' ? (allExpenseCategories || []) : (allIncomeCategories || []);

  // Top "Hay dùng" categories computed from existing transaction frequency
  const frequentCategories = useMemo(() => {
    const counts: Record<string, number> = {};
    (data?.records || []).forEach(r => {
      if (r.type === type && r.cat) {
        counts[r.cat] = (counts[r.cat] || 0) + 1;
      }
    });
    const sorted = [...currentCategories]
      .filter(c => (counts[c.key] || 0) > 0)
      .sort((a, b) => (counts[b.key] || 0) - (counts[a.key] || 0))
      .slice(0, 6);
    if (sorted.length > 0) return sorted;
    return currentCategories.slice(0, 6);
  }, [data?.records, type, currentCategories]);

  const availableSections = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    currentCategories.forEach(c => {
      if (c.section && !seen.has(c.section)) {
        seen.add(c.section);
        list.push(c.section);
      }
    });
    return list;
  }, [currentCategories]);

  const filteredCategories = useMemo(() => {
    const hasSearch = catSearch.trim().length > 0;
    const q = hasSearch ? removeVietnameseAccents(catSearch.trim()) : '';
    return currentCategories.filter(c => {
      if (hasSearch) {
        return (
          removeVietnameseAccents(c.name).includes(q) ||
          removeVietnameseAccents(c.shortName).includes(q) ||
          removeVietnameseAccents(c.section || '').includes(q)
        );
      }
      if (selectedSection !== 'all') {
        return c.section === selectedSection;
      }
      return true;
    });
  }, [currentCategories, catSearch, selectedSection]);

  const activeSavedTrips = useMemo(
    () => (data?.settings?.savedTrips || []).filter(t => !t.ended),
    [data?.settings?.savedTrips]
  );
  const savedContacts = useMemo(
    () => data?.settings?.savedContacts || [],
    [data?.settings?.savedContacts]
  );

  const fxRate = parseRate(fxRateStr) || plus.fxLastRate || DEFAULT_USD_RATE;
  const fxFeeRate = (Number(fxFeeStr.replace(',', '.')) || 0) / 100;
  const fxCalc = fxOn && type === 'out' ? computeFx(parseUsd(usdStr), fxRate, fxFeeRate) : null;
  const currentAmountNum = fxCalc ? fxCalc.totalVnd : parseCurrencyInput(amountStr) || parseVietnameseMoneyText(amountStr);
  const guardrail = useBudgetGuardrail({ type: type === 'in' ? 'in' : 'out', cat: selectedCat, amount: type === 'refund' ? 0 : currentAmountNum, date });

  if (!isOpen || typeof document === 'undefined' || !document.body) return null;

  /** Bộ đọc trên máy: điền ngay lập tức, không cần mạng. Trả về true nếu đủ tin cậy. */
  const applyLocalParse = (text: string): boolean => {
    const parsed = parseQuickText(text, data);
    if (parsed.amount > 0) setAmountStr(formatCurrencyInput(parsed.amount));
    setType(parsed.type);
    setSelectedCat(parsed.cat);
    setSelectedSection('all');
    setCatSearch('');
    if (parsed.note) setNote(parsed.note);
    if (parsed.date) setDate(parsed.date);
    if (parsed.accountId) {
      setSelectedAccount(parsed.accountId);
      setHasManualAccount(true);
    }
    return parsed.amount > 0 && parsed.cat !== 'khac' && parsed.cat !== 'thu_khac';
  };

  const handleQuickParse = async (textOverride?: string) => {
    const text = (textOverride ?? quickInput).trim();
    if (!text) return;
    if (applyLocalParse(text)) return;
    setIsParsingQuick(true);

    try {
      const res = await aiFetch('/api/gemini/quick-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          currentDate: date,
          categories: [
            ...allExpenseCategories.map(c => ({ key: c.key, name: c.name, type: 'out' })),
            ...allIncomeCategories.map(c => ({ key: c.key, name: c.name, type: 'in' })),
          ],
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          const parsed = json.data;
          if (parsed.type === 'in' || parsed.type === 'out') {
            setType(parsed.type);
          }
          if (parsed.amount && parsed.amount > 0) {
            setAmountStr(formatCurrencyInput(parsed.amount));
          }
          if (parsed.category) {
            setSelectedCat(canonicalCategoryKey(parsed.category));
            setSelectedSection('all');
            setCatSearch('');
          }
          if (parsed.note) {
            setNote(parsed.note);
          }
          if (parsed.date) {
            setDate(parsed.date);
          }
          const nextType = parsed.type === 'in' || parsed.type === 'out' ? parsed.type : type;
          if (parsed.account && !parseQuickText(text, data).accountId) {
            const accMatch =
              data.accts.find(a => a.name.toLowerCase().includes(parsed.account.toLowerCase())) ||
              data.cards.find(c => c.name.toLowerCase().includes(parsed.account.toLowerCase()));
            if (accMatch) {
              setSelectedAccount(accMatch.id);
              setHasManualAccount(true);
            }
          } else if (!parseQuickText(text, data).accountId) {
            const auto = resolveDefaultPaymentAccountId({
              type: nextType,
              text: `${text} ${parsed.note || ''}`,
              data,
            });
            if (auto.accountId) setSelectedAccount(auto.accountId);
          }
          setIsParsingQuick(false);
          return;
        }
      }
    } catch (e) {
      console.warn('AI Quick parse error, falling back to local rule engine:', e);
    }

    setIsParsingQuick(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (currentAmountNum <= 0) return;

    // Trả nợ gốc / trả thẻ: phải giảm đúng một thẻ hoặc một khoản nợ — không ghi chi lần hai
    if (type === 'out' && selectedCat === 'tra_no') {
      if (!debtTarget) {
        setDebtTargetError('Chọn thẻ hoặc khoản nợ được giảm (hoặc chọn "Không gắn" nếu đây không phải trả nợ).');
        return;
      }
      const fromWallet = data.accts.some(a => a.id === selectedAccount);
      if (debtTarget.startsWith('card:') || debtTarget.startsWith('debt:')) {
        if (!fromWallet) {
          setDebtTargetError('Chọn ví / tài khoản ngân hàng đã dùng để trả (không chọn thẻ tín dụng).');
          return;
        }
        if (date !== getTodayDateString()) {
          setDebtTargetError('Khoản trả nợ gắn thẻ / sổ nợ được ghi vào HÔM NAY. Đổi ngày về hôm nay để lưu.');
          return;
        }
        const id = debtTarget.slice(5);
        if (debtTarget.startsWith('card:')) payCreditCard(id, selectedAccount, currentAmountNum, note.trim() || undefined);
        else recordDebtPayment(id, currentAmountNum, selectedAccount);
        showToast('success', `Đã ghi trả nợ ${formatVND(currentAmountNum)}`, 'Đã giảm đúng thẻ / khoản nợ đã chọn — không tính là chi tiêu.');
        onClose();
        return;
      }
      if (
        debtTarget === 'none' &&
        !window.confirm(
          'Khoản "Trả nợ" này KHÔNG gắn với thẻ hay khoản nợ nào, nên không có số nợ nào giảm đi.\n' +
            'Nếu đây là chuyển tiền cho người khác / chi tiêu, hãy đổi danh mục.\n\nVẫn lưu?'
        )
      )
        return;
    }

    const cleanTrip = tripName.trim() || undefined;
    const cleanContact = counterparty.trim() || undefined;
    const cleanLocation = location.trim() || undefined;

    const newTx = {
      type,
      cat: selectedCat,
      amount: currentAmountNum,
      date,
      note: note.trim() || undefined,
      accountId: selectedAccount || undefined,
      beneficiary: type === 'out' ? beneficiary : undefined,
      tripName: cleanTrip,
      counterparty: cleanContact,
      location: cleanLocation,
      // false rõ ràng khi bạn bỏ chọn cho hoàn tiền thẻ → không bị mặc định ghi đè
      excludeFromReport: excludeEffective ? true : isCardCashback ? false : undefined,
    };
    // Tính cảnh báo dựa trên dữ liệu TRƯỚC khi lưu
    const notices = evaluateSpendNotices({
      tx: newTx,
      data,
      plus,
      categoryMap,
      todayStr: getTodayDateString(),
    });
    if (fxCalc && fxCalc.baseVnd > 0) {
      const usdNote = `-${fmtUsd(parseUsd(usdStr))} USD, tạm tính ~${fmtRate(fxRate)}đ/USD`;
      const label = note.trim() || 'Khoản ngoại tệ';
      importBankItems([
        { kind: 'tx', tx: { ...newTx, amount: fxCalc.baseVnd, note: `${label} (${usdNote})` } },
        ...(fxCalc.fxFeeVnd > 0
          ? [{ kind: 'tx' as const, tx: { ...newTx, amount: fxCalc.fxFeeVnd, note: `Phí Giao Dịch Ngoại Tệ (${fmtPct(fxFeeRate)} tạm tính - ${label})` } }]
          : []),
      ]);
      updatePlus({ fxLastRate: fxRate });
      showToast('success', `Đã ghi ${formatVND(fxCalc.totalVnd)}`, `Gốc ${formatVND(fxCalc.baseVnd)} + phí ngoại tệ ${formatVND(fxCalc.fxFeeVnd)} · sửa lại khi có sao kê`);
    } else addTransaction(newTx);
    notices.forEach(n => showToast(n.tone, n.title, n.message));

    // Save newly typed trip or contact into settings for 1-tap reuse
    const curTrips = data.settings.savedTrips || [];
    const curContacts = data.settings.savedContacts || [];
    const updates: any = {};
    if (cleanTrip && !curTrips.some(t => t.name.toLowerCase() === cleanTrip.toLowerCase())) {
      updates.savedTrips = [...curTrips, { id: 'trip_' + Date.now().toString(36), name: cleanTrip, ended: false }];
    }
    if (cleanContact && !curContacts.some(c => c.toLowerCase() === cleanContact.toLowerCase())) {
      updates.savedContacts = [...curContacts, cleanContact];
    }
    if (Object.keys(updates).length > 0) {
      updateSettings(updates);
    }

    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm transition-opacity">
      <div className="relative bg-white dark:bg-slate-900 w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 animate-in fade-in slide-in-from-bottom duration-200 overflow-hidden">
        {/* Header */}
        <div className="px-5 pt-4 pb-3 flex items-center justify-between border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">Ghi Sổ Giao Dịch</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full flex items-center justify-center bg-slate-100/80 dark:bg-slate-800 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 active:scale-95 transition-all cursor-pointer"
            aria-label="Đóng"
          >
            <X size={20} />
          </button>
        </div>

        {/* Thanh chế độ: Quét hóa đơn (mặc định) | Nhập tay | Giọng nói */}
        <div className="px-5 py-2.5 bg-slate-50/70 dark:bg-slate-900/90 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div
            className={`grid ${
              onOpenVoice ? 'grid-cols-[1.4fr_1fr_1fr]' : 'grid-cols-[1.4fr_1fr]'
            } p-1 bg-slate-200/70 dark:bg-slate-800 rounded-2xl gap-1`}
          >
            <button
              type="button"
              onClick={() => setEntryMode('receipt')}
              className={`min-h-[40px] px-2 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                entryMode === 'receipt'
                  ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Camera size={14} className="shrink-0" />
              <span className="truncate">Quét hóa đơn</span>
            </button>

            <button
              type="button"
              onClick={() => setEntryMode('manual')}
              className={`min-h-[40px] px-2 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                entryMode === 'manual'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Edit3 size={14} className="shrink-0" />
              <span className="truncate">Nhập tay</span>
            </button>


            {onOpenVoice && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenVoice();
                }}
                className="min-h-[40px] px-2 py-2 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 text-emerald-700 dark:text-emerald-300 hover:bg-white/70 dark:hover:bg-slate-700/70 active:scale-95 transition-all cursor-pointer"
                title="Ghi bằng giọng nói"
              >
                <Mic size={14} className="shrink-0" />
                <span className="truncate">Giọng nói</span>
              </button>
            )}
          </div>
        </div>

        {/* Modal Body: AI Receipt Scanner OR Manual Form */}
        {entryMode === 'receipt' ? (
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 pb-[max(2rem,env(safe-area-inset-bottom,24px))]">
            <ReceiptScannerPanel
              compact
              defaultDate={initialDate || getTodayDateString()}
              onSavedAndClose={onClose}
              initialFiles={initialFiles || undefined}
            />
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
          {/* Quick Natural Text Input + Voice Mic Button */}
          <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200/70 dark:border-slate-700/60">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1.5 font-medium">
              <span className="flex items-center gap-1">
                <Sparkles size={13} className="text-emerald-600 dark:text-emerald-400" />
                <span>Nhập nhanh thông minh</span>
              </span>
              <span className="text-[11px] text-slate-400">Dán tin nhắn trừ tiền cũng được</span>
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={quickInput}
                onChange={e => setQuickInput(e.target.value)}
                onPaste={e => {
                  const pasted = e.clipboardData.getData('text');
                  if (pasted && pasted.trim().length > 8) {
                    e.preventDefault();
                    const combined = (quickInput ? quickInput + ' ' : '') + pasted.trim();
                    setQuickInput(combined);
                    handleQuickParse(combined);
                  }
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleQuickParse();
                  }
                }}
                placeholder="VD: sữa chua cho con 85k thẻ VIB, hoặc dán SMS ngân hàng"
                className="flex-1 min-h-[40px] text-xs sm:text-sm bg-white dark:bg-slate-900 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              {onOpenVoice && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenVoice();
                  }}
                  className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-200 flex items-center justify-center shrink-0 cursor-pointer active:scale-95 transition-all"
                  title="Nói để ghi giao dịch"
                >
                  <Mic size={17} />
                </button>
              )}
              <button
                type="button"
                onClick={() => handleQuickParse()}
                disabled={isParsingQuick || !quickInput.trim()}
                className="min-h-[40px] px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 text-white rounded-xl text-xs font-bold hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50 active:scale-95 transition-all flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {isParsingQuick ? 'Đang đọc...' : 'Điền'}
              </button>
            </div>
          </div>

          {/* Type Segmented Buttons */}
          <div className={`grid ${onOpenTransfer ? 'grid-cols-4' : 'grid-cols-3'} p-1 bg-slate-100 dark:bg-slate-800 rounded-2xl gap-1`}>
            <button
              type="button"
              onClick={() => {
                setType('out');
                setSelectedCat('an_uong');
                setSelectedSection('all');
              }}
              className={`flex items-center justify-center gap-0.5 px-0.5 py-2.5 rounded-xl font-bold text-xs whitespace-nowrap transition-all cursor-pointer ${
                type === 'out'
                  ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              <ArrowDownLeft size={14} className="shrink-0" />
              <span>Chi tiêu</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setType('in');
                setSelectedCat('luong');
                setSelectedSection('all');
              }}
              className={`flex items-center justify-center gap-0.5 px-0.5 py-2.5 rounded-xl font-bold text-xs whitespace-nowrap transition-all cursor-pointer ${
                type === 'in'
                  ? 'bg-emerald-600 text-white shadow-md shadow-emerald-500/20'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              <ArrowUpRight size={14} className="shrink-0" />
              <span>Thu nhập</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setType('refund');
                // Hoàn tiền: chọn lại danh mục CHI đã mua (giữ nếu đang là danh mục chi)
                if (!allExpenseCategories.some(c => c.key === selectedCat)) setSelectedCat('mua_sam');
                setSelectedSection('all');
              }}
              className={`flex items-center justify-center gap-0.5 px-0.5 py-2.5 rounded-xl font-bold text-xs whitespace-nowrap transition-all cursor-pointer ${
                type === 'refund'
                  ? 'bg-sky-600 text-white shadow-md shadow-sky-500/20'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
              title="Hủy đơn / hoàn tiền: trừ ngược vào chi tiêu, không tính là thu nhập"
            >
              <span>↩ Hoàn tiền</span>
            </button>
            {onOpenTransfer && (
              <button
                type="button"
                onClick={onOpenTransfer}
                className="flex items-center justify-center gap-0.5 px-0.5 py-2.5 rounded-xl font-bold text-xs whitespace-nowrap transition-all cursor-pointer text-slate-600 dark:text-slate-400 hover:text-slate-900"
                title="Chuyển tiền giữa các tài khoản / trả thẻ: không tính là thu hay chi"
              >
                <ArrowRightLeft size={14} className="shrink-0" />
                <span>Chuyển</span>
              </button>
            )}
          </div>

          {/* Big Amount Input */}
          <div className="text-center py-2">
            <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
              Số tiền giao dịch
            </label>
            <div className="flex items-center justify-center gap-1.5">
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                value={fxCalc ? formatCurrencyInput(fxCalc.totalVnd) : amountStr}
                readOnly={Boolean(fxCalc)}
                onChange={e => setAmountStr(formatCurrencyInput(e.target.value))}
                placeholder="0"
                className="w-full text-center text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white bg-transparent border-0 border-b-2 border-slate-200 dark:border-slate-700 focus:border-emerald-500 dark:focus:border-emerald-400 focus:outline-none pb-1 tabular-nums"
              />
              <span className="text-2xl font-bold text-slate-400">₫</span>
            </div>
            {currentAmountNum > 0 && !fxCalc && (
              <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400 mt-1">
                = {formatVND(currentAmountNum)}
              </p>
            )}
            {type === 'out' && (
              <div className="mt-2 text-left">
                <button
                  type="button"
                  onClick={() => setFxOn(v => !v)}
                  aria-pressed={fxOn}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer ${
                    fxOn ? 'bg-violet-600 text-white border-violet-600' : 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800'
                  }`}
                >
                  💱 Trả bằng USD (+ phí ngoại tệ)
                </button>
                {fxOn && (
                  <div className="mt-2 p-2.5 rounded-2xl bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800 space-y-2">
                    <div className="grid grid-cols-3 gap-1.5">
                      <label className="text-[10px] font-semibold text-slate-500">
                        Số USD
                        <input inputMode="decimal" value={usdStr} onChange={e => setUsdStr(e.target.value.replace(/[^\d.,]/g, ''))} placeholder="22,22" aria-label="Số USD" className="mt-0.5 w-full min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold text-slate-900 dark:text-white" />
                      </label>
                      <label className="text-[10px] font-semibold text-slate-500">
                        Tỷ giá đ/USD
                        <input inputMode="numeric" value={fxRateStr} onChange={e => setFxRateStr(e.target.value.replace(/[^\d.,]/g, ''))} placeholder={fmtRate(plus.fxLastRate || DEFAULT_USD_RATE)} aria-label="Tỷ giá" className="mt-0.5 w-full min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold text-slate-900 dark:text-white" />
                      </label>
                      <label className="text-[10px] font-semibold text-slate-500">
                        Phí %
                        <input inputMode="decimal" value={fxFeeStr} onChange={e => setFxFeeStr(e.target.value.replace(/[^\d.,]/g, ''))} aria-label="Phí ngoại tệ phần trăm" className="mt-0.5 w-full min-h-[36px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm font-bold text-slate-900 dark:text-white" />
                      </label>
                    </div>
                    {fxCalc && fxCalc.baseVnd > 0 && (
                      <p className="text-[11px] text-slate-700 dark:text-slate-200 text-center" aria-label="Xem trước quy đổi">
                        Gốc <b className="tabular-nums">{formatVND(fxCalc.baseVnd)}</b> + Phí {fmtPct(fxFeeRate)} <b className="tabular-nums">{formatVND(fxCalc.fxFeeVnd)}</b> ={' '}
                        <b className="text-violet-700 dark:text-violet-300 tabular-nums">{formatVND(fxCalc.totalVnd)}</b>
                      </p>
                    )}
                    <p className="text-[10px] text-slate-500">Ghi 2 dòng như sao kê (gốc + phí). Có sao kê thì sửa lại số tiền từng dòng.</p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Hay dùng + Category Selector Grid */}
          <div className="space-y-2">
            {/* Hay dùng bar */}
            {frequentCategories.length > 0 && (
              <div className="space-y-1">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                  Hay dùng
                </span>
                <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {frequentCategories.map(cat => {
                    const isSelected = selectedCat === cat.key;
                    return (
                      <button
                        key={cat.key}
                        type="button"
                        onClick={() => setSelectedCat(cat.key)}
                        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap transition-all shrink-0 cursor-pointer ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <CategoryIcon catKey={cat.key} size="sm" showBackground={false} />
                        <span>{cat.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <CategorySelectDropdown
              type={type === 'in' ? 'in' : 'out'}
              label="Danh mục"
              value={selectedCat}
              onChange={setSelectedCat}
              showFrequent={false}
            />
            <BudgetGuardrailNote state={guardrail} amount={currentAmountNum} />
          </div>

          {/* Beneficiary Selector: Chi Cho Ai */}
          {type === 'out' && (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Users size={14} className="text-slate-400" />
                  <span>Khoản chi này cho ai?</span>
                </span>
                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                  {activeBeneficiary?.shortLabel || activeBeneficiary?.name || 'Chung'}
                </span>
              </label>

              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                {(beneficiariesList || []).map(b => (
                  <button
                    key={b.key}
                    type="button"
                    onClick={() => setBeneficiary(b.key)}
                    className={`py-2 px-1 rounded-xl border text-center transition-all flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                      beneficiary === b.key
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 shadow-xs font-bold ring-1 ring-emerald-500/30'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="text-base">{b.avatarText || b.avatar || '👤'}</span>
                    <span className="text-[10px] leading-tight truncate w-full font-bold">
                      {b.shortLabel || b.name}
                    </span>
                  </button>
                ))}
              </div>
              {beneficiary === 'both_children' && (
                <div className="px-2.5 py-1.5 rounded-lg bg-orange-50 dark:bg-orange-950/40 border border-orange-200/60 dark:border-orange-900/40 text-[11px] text-orange-700 dark:text-orange-300 flex items-center gap-1.5">
                  <span>⚡</span>
                  <span>Khoản này sẽ tự động <strong>chia đôi 50%</strong> cho Con 1 và Con 2 trong báo cáo cá nhân.</span>
                </div>
              )}
            </div>
          )}

          {/* Account / Wallet Selector */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <CreditCard size={14} className="text-slate-400" />
                <span>Tài khoản / Ví thanh toán</span>
              </label>
              {!hasManualAccount && selectedAccount === autoResolved.accountId && (autoResolved.reason === 'rule' || autoResolved.reason === 'default') && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60">
                  {autoResolved.reason === 'rule'
                    ? `Tự động theo "${autoResolved.matchedKeyword}"`
                    : 'Thẻ thanh toán chính'}
                </span>
              )}
            </div>
            <select
              value={selectedAccount}
              onChange={e => {
                setSelectedAccount(e.target.value);
                setHasManualAccount(true);
              }}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer"
            >
              <option value="">-- Không liên kết ví cụ thể --</option>
              {(data?.cards || []).length > 0 && (
                <optgroup label="Thẻ tín dụng">
                  {(data?.cards || []).map(card => (
                    <option key={card.id} value={card.id}>
                      💳 {card.name} (Dư nợ: {formatVND(card.currentBalance)} / Hạn mức: {formatVND(card.limit)})
                    </option>
                  ))}
                </optgroup>
              )}
              {(data?.accts || []).length > 0 && (
                <optgroup label="Ví & Tài khoản ngân hàng">
                  {(data?.accts || []).map(acc => (
                    <option key={acc.id} value={acc.id}>
                      🏦 {acc.name} (Số dư: {formatVND(acc.balance)})
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {(() => {
              const card = (data?.cards || []).find(c => c.id === selectedAccount);
              const limit = card ? plus.cardSelfLimits?.[card.id] || 0 : 0;
              if (!card || !limit || type !== 'out') return null;
              const spent = getCardCycleLimitSpending(card, data.records, plus.stmtOverrides, date || getTodayDateString()).spent;
              const after = spent + (currentAmountNum || 0);
              const lv = selfLimitLevel(after, limit);
              return (
                <p
                  className={`mt-1.5 text-[11px] font-semibold ${
                    lv === 'over' ? 'text-rose-600' : lv === 'near' ? 'text-amber-600' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {lv === 'over'
                    ? `🚨 Vượt trần tự giới hạn ${card.name} (+${formatVND(after - limit)}) — vẫn lưu được`
                    : lv === 'near'
                    ? `⚠️ Sắp chạm trần kỳ sao kê: ${formatVND(after)} / ${formatVND(limit)}`
                    : `Trần kỳ sao kê ${card.name}: đã quẹt ${formatVND(spent)} / ${formatVND(limit)}`}
                </p>
              );
            })()}
          </div>

          {/* Trả nợ / trả thẻ: chọn khoản nợ được giảm */}
          {type === 'out' && selectedCat === 'tra_no' && (
            <div className="p-3 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">Khoản nợ được giảm (bắt buộc)</label>
              <select
                value={debtTarget}
                onChange={e => {
                  setDebtTarget(e.target.value);
                  setDebtTargetError('');
                }}
                className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                <option value="">-- Chọn thẻ / khoản nợ --</option>
                {data.cards.length > 0 && (
                  <optgroup label="Thẻ tín dụng">
                    {data.cards.map(c => (
                      <option key={c.id} value={`card:${c.id}`}>
                        💳 {c.name} (dư nợ {formatVND(c.currentBalance)})
                      </option>
                    ))}
                  </optgroup>
                )}
                {data.debts.some(d => d.dir === 'borrow' && !d.closed) && (
                  <optgroup label="Khoản đang nợ người khác">
                    {data.debts
                      .filter(d => d.dir === 'borrow' && !d.closed)
                      .map(d => (
                        <option key={d.id} value={`debt:${d.id}`}>
                          🤝 {d.targetName} – {d.name} (còn {formatVND(Math.max(0, d.amount - (d.paidAmount || 0)))})
                        </option>
                      ))}
                  </optgroup>
                )}
                <option value="none">⚠️ Không gắn (số nợ sẽ không giảm)</option>
              </select>
              {debtTargetError ? (
                <p className="text-[11px] font-semibold text-rose-600">{debtTargetError}</p>
              ) : (
                <p className="text-[10.5px] text-slate-500 dark:text-slate-400">Trả nợ chỉ làm giảm tiền và giảm nợ — không tính là chi tiêu.</p>
              )}
            </div>
          )}

          {/* Date & Note Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
            <div className="min-w-0">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5 mb-1.5">
                <Calendar size={14} className="text-slate-400" />
                <span>Ngày ghi sổ</span>
              </label>
              <input
                type="date"
                value={date}
                onChange={e => setDate(e.target.value)}
                className="w-full max-w-full min-w-0 block box-border bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
            <div className="min-w-0">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5 mb-1.5">
                <FileText size={14} className="text-slate-400" />
                <span>Ghi chú</span>
              </label>
              <input
                type="text"
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="VD: Cơm tấm sườn bì chả..."
                className="w-full max-w-full min-w-0 block box-border bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
          </div>

          {isCardCashback && (
            <p className="px-3 py-2 rounded-xl bg-pink-50 dark:bg-pink-950/30 border border-pink-200/70 dark:border-pink-900/60 text-[11px] text-pink-800 dark:text-pink-200 leading-snug">
              {excludeEffective
                ? 'Hoàn tiền về thẻ: chỉ giảm dư nợ thẻ, KHÔNG tính là thu nhập (mặc định). Muốn tính là thu thì bỏ chọn “Không tính vào báo cáo” ở Thêm chi tiết.'
                : 'Hoàn tiền về thẻ này đang được tính là THU NHẬP theo lựa chọn của bạn.'}
            </p>
          )}

          {/* Collapsible Extended Details (MISA "Thêm chi tiết") */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowDetails(prev => !prev)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-slate-100/70 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <span>
                {showDetails
                  ? 'Ẩn chi tiết mở rộng'
                  : 'Thêm chi tiết (Chuyến đi, Với ai, Địa điểm, Báo cáo)'}
              </span>
              {showDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            {showDetails && (
              <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-200/60 dark:border-slate-700/60 space-y-3">
                {/* Chuyến đi / Sự kiện */}
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Compass size={13} className="text-emerald-600" />
                    <span>Chuyến đi / Sự kiện</span>
                  </label>
                  <input
                    type="text"
                    value={tripName}
                    onChange={e => setTripName(e.target.value)}
                    placeholder="VD: Du lịch Đà Lạt, Tết 2026..."
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none"
                  />
                  {activeSavedTrips.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {activeSavedTrips.map(t => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setTripName(t.name)}
                          className={`px-2 py-0.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                            tripName === t.name
                              ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {t.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Với ai & Địa điểm */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <Users size={13} className="text-teal-600" />
                      <span>Với ai (Đối tượng thu/chi)</span>
                    </label>
                    <input
                      type="text"
                      value={counterparty}
                      onChange={e => setCounterparty(e.target.value)}
                      placeholder="VD: Anh Nam, Chị Lan..."
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none"
                    />
                    {savedContacts.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {savedContacts.slice(0, 5).map(c => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setCounterparty(c)}
                            className={`px-2 py-0.5 rounded-lg text-[11px] font-medium border cursor-pointer ${
                              counterparty === c
                                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <MapPin size={13} className="text-cyan-600" />
                      <span>Địa điểm</span>
                    </label>
                    <input
                      type="text"
                      value={location}
                      onChange={e => setLocation(e.target.value)}
                      placeholder="VD: Siêu thị WinMart, Q1..."
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none"
                    />
                  </div>
                </div>

                {/* Không tính vào báo cáo */}
                <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 cursor-pointer">
                  <div className="flex items-start gap-2 min-w-0">
                    <EyeOff size={15} className="text-slate-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        Không tính vào báo cáo
                      </p>
                      <p className="text-[10px] text-slate-400">
                        Vẫn cập nhật số dư ví/thẻ, nhưng không cộng vào tổng Thu/Chi tháng
                      </p>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={excludeEffective}
                    onChange={e => {
                      setExcludeTouched(true);
                      setExcludeFromReport(e.target.checked);
                    }}
                    className="w-4 h-4 accent-emerald-600 rounded cursor-pointer shrink-0"
                  />
                </label>
              </div>
            )}
          </div>

          </div>

          {/* Action Buttons — ghim cố định ở đáy */}
          <div className="shrink-0 sticky bottom-0 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,16px))] bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[48px] py-3 rounded-2xl border border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm active:scale-95 transition-all cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={currentAmountNum <= 0}
              className={`flex-[2] min-h-[48px] py-3 rounded-2xl text-white font-bold text-sm shadow-md disabled:opacity-50 active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer ${
                guardrail.over
                  ? 'bg-orange-500 hover:bg-orange-600 shadow-orange-500/25'
                  : 'bg-gradient-to-r from-emerald-600 to-teal-600 shadow-emerald-500/25 hover:from-emerald-700 hover:to-teal-700'
              }`}
            >
              {guardrail.over ? <AlertTriangle size={18} /> : <Check size={18} />}
              <span>{guardrail.over ? 'Xác nhận lưu (Vượt ngân sách)' : 'Lưu Giao Dịch'}</span>
            </button>
          </div>
        </form>
        )}
      </div>

      {/* Custom Category Modal */}
      <AddCategoryModal
        isOpen={isAddCategoryOpen}
        onClose={() => setIsAddCategoryOpen(false)}
        initialType={type === 'in' ? 'in' : 'out'}
        onCreated={newCatKey => {
          setSelectedCat(newCatKey);
        }}
      />
    </div>,
    document.body
  );
};
