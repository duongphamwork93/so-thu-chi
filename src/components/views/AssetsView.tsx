import React, { useEffect, useMemo, useState } from 'react';
import {
  Wallet,
  PiggyBank,
  TrendingUp,
  CreditCard as CardIcon,
  HandCoins,
  Target,
  Plus,
  ArrowRightLeft,
  Calendar,
  AlertCircle,
  CheckCircle,
  Coins,
  ShieldCheck,
  ChevronRight,
  Percent,
  RefreshCw,
  Sparkles,
  Edit3,
  Trash2,
  Star,
  Gift,
  Upload,
  Camera,
} from 'lucide-react';
import BankBadge from '../ui/BankBadge';
import { detectBankBrand } from '../../utils/bankBrand';
import confetti from 'canvas-confetti';
import { usePlus } from '../../context/PlusContext';
import { CashbackModal } from '../modals/CashbackModal';
import { SinkingFundsSection } from '../assets/SinkingFundsSection';
import { PendingLoansCard } from '../assets/PendingLoansCard';
import { useFinance } from '../../context/FinanceContext';
import {
  calculateDepositAccrued,
  calculateHoldingValue,
  calculateNetWorthBreakdown,
  formatVND,
  formatVNDShort,
} from '../../utils/formatters';
import { AssetCategoryType } from '../modals/AddAssetModal';
import { EditAssetModal, EditableAssetType } from '../modals/EditAssetModal';
import { DepositActionModal } from '../modals/DepositActionModal';
import { computeRollover } from '../../utils/depositRollover';
import { GoldImportModal } from '../modals/GoldImportModal';
import { HoldingImageImportModal } from '../modals/HoldingImageImportModal';
import { countHoldingCodes, HoldingsGrouped } from '../assets/HoldingsGrouped';
import { CardSelfLimitBar } from '../assets/CardSelfLimitBar';
import { cardCycleSpentLikeBank, cycleLabel } from '../../utils/cardSelfLimit';
import { holdingUnit, normalizeMetalPrice } from '../../utils/metalUnits';
import { formatDepositTerm, getTodayDateString as todayIso } from '../../utils/formatters';
import { snapshotAt } from '../../utils/openings';
import { readStored, writeStored } from '../../hooks/usePersistentState';
import { showToast } from '../../utils/toast';
import { AccountDetailTarget, AccountDetailView } from '../modals/AccountDetailView';
import { SavingsDeposit } from '../../types/finance';
import { getCardCycleSpending, getCardStatementSummary } from '../../utils/creditCardStatement';
import { notesCardName } from '../../utils/openings';
import { aiFetch } from '../../utils/aiFetch';

interface AssetsViewProps {
  onOpenAddAsset: (type: AssetCategoryType) => void;
  onOpenTransfer: (toId?: string) => void;
  initialSubTab?: AssetCategoryType;
}

export const getHoldingTypeBadge = (type: string) => {
  switch (type) {
    case 'stock':
      return { label: 'Cổ phiếu', color: 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300' };
    case 'gold':
      return { label: 'Vàng', color: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' };
    case 'silver':
      return { label: 'Bạc', color: 'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200 font-bold' };
    case 'fund':
      return { label: 'Chứng chỉ quỹ', color: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' };
    case 'crypto':
      return { label: 'Crypto', color: 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300' };
    default:
      return { label: 'Tài sản', color: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' };
  }
};

export const AssetsView: React.FC<AssetsViewProps> = ({
  onOpenAddAsset,
  onOpenTransfer,
  initialSubTab,
}) => {
  const {
    data,
    deleteAccount,
    closeDeposit,
    deleteDeposit,
    addHolding,
    deleteHolding,
    updateHoldingsPrices,
    payCreditCard,
    recordDebtPayment,
    deleteDebt,
    contributeGoal,
    deleteGoal,
    deleteCreditCard,
    updateSettings,
    updateDeposit,
  } = useFinance();

  const [activeSubTab, setActiveSubTab] = useState<AssetCategoryType>(() => initialSubTab || readStored<AssetCategoryType>('stc.assetTab', 'card'));
  useEffect(() => writeStored('stc.assetTab', activeSubTab), [activeSubTab]);
  const { plus, updatePlus, periodRange } = usePlus();
  // Xem lại tháng trước: số dư / dư nợ thẻ tại cuối kỳ đang chọn
  const todayStr = todayIso();
  const refDate = periodRange.end < todayStr ? periodRange.end : todayStr;
  const isPastView = refDate < todayStr;
  const viewData = useMemo(() => (isPastView ? snapshotAt(data, refDate, plus.deletedTxIds) : data), [isPastView, data, refDate, plus.deletedTxIds]);
  const [cashbackCardId, setCashbackCardId] = useState<string | null>(null);
  const [isGoldImportOpen, setIsGoldImportOpen] = useState(false);
  const [isImageImportOpen, setIsImageImportOpen] = useState(false);

  useEffect(() => {
    if (initialSubTab) {
      setActiveSubTab(initialSubTab);
    }
  }, [initialSubTab]);
  const [editingAssetType, setEditingAssetType] = useState<EditableAssetType | null>(null);
  const [editingAssetData, setEditingAssetData] = useState<any | null>(null);

  const [actionDeposit, setActionDeposit] = useState<SavingsDeposit | null>(null);
  const [actionDepositMode, setActionDepositMode] = useState<'withdraw' | 'settle'>('withdraw');
  const [detailTarget, setDetailTarget] = useState<AccountDetailTarget | null>(null);

  const handleEditAsset = (type: EditableAssetType, asset: any) => {
    setEditingAssetType(type);
    setEditingAssetData(asset);
  };

  const [isUpdatingMarket, setIsUpdatingMarket] = useState<boolean>(false);
  const [marketStatusMsg, setMarketStatusMsg] = useState<string | null>(null);
  // Bảng kết quả lần cập nhật giá gần nhất: tìm được / không tìm thấy
  const [marketReport, setMarketReport] = useState<
    { code: string; name: string; found: boolean; manual?: boolean; oldPrice: number; newPrice: number; note: string }[] | null
  >(null);
  const [lastMarketTimeSession, setLastMarketTime] = useState<string | null>(null);
  // Lần cập nhật giá thị trường gần nhất (lưu cùng dữ liệu, không mất khi tải lại trang)
  const lastMarketTime = useMemo(() => {
    const ats = Object.values(plus.priceUpdatedAt || {})
      .filter(v => v.source === 'market')
      .map(v => v.at);
    if (ats.length === 0) return lastMarketTimeSession;
    const d = new Date(Math.max(...ats));
    return `${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ${d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}`;
  }, [plus.priceUpdatedAt, lastMarketTimeSession]);

  // Breakdown calculations
  const breakdown = calculateNetWorthBreakdown(viewData, plus, refDate);

  // Helper trigger celebration
  const triggerCelebration = () => {
    confetti({
      particleCount: 80,
      spread: 70,
      origin: { y: 0.6 },
    });
  };

  // Update market prices handler
  const handleUpdateMarketPrices = async () => {
    if (data.holds.length === 0) {
      alert('Danh mục hiện chưa có mã đầu tư nào. Hãy bấm "+ Thêm mã" để thêm Cổ phiếu, Vàng hoặc Bạc trước!');
      return;
    }

    setIsUpdatingMarket(true);
    setMarketStatusMsg(null);

    try {
      const res = await aiFetch('/api/gemini/update-market-prices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ holdings: data.holds }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Không thể cập nhật giá thị trường');
      }

      const updated = json.updatedHoldings || [];
      if (updated.length > 0) {
        const report: NonNullable<typeof marketReport> = [];
        const changes: { id: string; currentPrice: number }[] = [];
        updated.forEach((item: any) => {
          const h = data.holds.find(x => x.id === item.id);
          if (!h) return;
          const note = String(item.note || '');
          const found = Number(item.newPrice) > 0 && !/^(Không tìm thấy|Giữ nguyên|Chưa)/.test(note);
          // Giá bạn tự nhập tay hôm nay được ưu tiên giữ nguyên
          const manual = plus.manualPrices?.[h.code.toUpperCase()];
          if (manual && manual.date === todayIso()) {
            report.push({ code: h.code, name: h.name, found: true, manual: true, oldPrice: h.currentPrice, newPrice: manual.price, note: 'Giữ giá bạn nhập tay hôm nay' });
            return;
          }
          if (!found) {
            report.push({ code: h.code, name: h.name, found: false, oldPrice: h.currentPrice, newPrice: h.currentPrice, note });
            return; // không tìm thấy → giữ giá cũ
          }
          const price = normalizeMetalPrice(h.type, Number(item.newPrice) || 0, holdingUnit(h));
          changes.push({ id: h.id, currentPrice: price });
          report.push({ code: h.code, name: h.name, found: true, oldPrice: h.currentPrice, newPrice: price, note });
        });
        if (changes.length) updateHoldingsPrices(changes);
        // Lưu thời điểm có giá thị trường cho từng mã tìm được (kể cả giá không đổi) → hiện "cập nhật lúc …"
        const stamp = Date.now();
        const foundCodes = report.filter(r => r.found && !r.manual).map(r => r.code.toUpperCase());
        if (foundCodes.length)
          updatePlus(prev => ({
            priceUpdatedAt: {
              ...(prev.priceUpdatedAt || {}),
              ...Object.fromEntries(foundCodes.map(c => [c, { at: stamp, source: 'market' as const }])),
            },
          }));
        setMarketReport(report);
        const timeStr = json.updatedAt || new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        setLastMarketTime(timeStr);
        if (changes.length) triggerCelebration();
      }
    } catch (err: any) {
      alert(err.message || 'Lỗi khi cập nhật giá thị trường');
    } finally {
      setIsUpdatingMarket(false);
    }
  };

  return (
    <div className="space-y-4 pb-24">
      {/* 1. Net Worth Hero Card */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-100 via-teal-50 to-cyan-100 dark:from-emerald-950/70 dark:via-teal-950/50 dark:to-slate-900 text-slate-900 dark:text-white p-6 shadow-sm border border-emerald-200/90 dark:border-emerald-800/50">
        <div className="relative z-10 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs uppercase tracking-wider font-bold text-emerald-700 dark:text-emerald-300">
              Tiền đang có
            </span>
            <div className="flex items-center gap-1.5">
              {lastMarketTime && (
                <span className="hidden sm:inline-block text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold">
                  Giá lúc {lastMarketTime}
                </span>
              )}
              <div className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/80 dark:bg-white/10 backdrop-blur-md border border-emerald-200/80 dark:border-white/15 text-emerald-700 dark:text-emerald-300">
                Trực tiếp
              </div>
            </div>
          </div>

          {/* Số chính: tiền trong ví & tài khoản (không gồm tiết kiệm, đầu tư) */}
          <div>
            <div className="money-mask">
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                {formatVND(breakdown.accountsTotal)}
              </h2>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-emerald-200/80 font-medium mt-0.5">
              Tiền mặt, ví &amp; tài khoản ngân hàng (chưa trừ nợ thẻ)
            </p>
          </div>

          {/* Các phần còn lại của tài sản, mỗi phần một dòng */}
          <div className="pt-2 border-t border-emerald-200/70 dark:border-white/10 text-xs space-y-1.5">
            {(() => {
              const rows: { label: string; hint?: string; value: number; tone: 'plus' | 'minus' }[] = [
                { label: 'Sổ tiết kiệm', hint: 'gồm lãi tạm tính', value: breakdown.depositsTotal, tone: 'plus' },
                { label: 'Đầu tư', hint: 'theo giá thị trường', value: breakdown.investmentsTotal, tone: 'plus' },
              ];
              if (breakdown.otherAssetsTotal > 0) rows.push({ label: 'Tài sản khác', value: breakdown.otherAssetsTotal, tone: 'plus' });
              if (breakdown.receivables > 0) rows.push({ label: 'Người khác còn nợ mình', hint: 'mua hộ, cho vay', value: breakdown.receivables, tone: 'plus' });
              if (breakdown.creditCardsDebt > 0) rows.push({ label: 'Nợ thẻ tín dụng', value: breakdown.creditCardsDebt, tone: 'minus' });
              if (breakdown.payables > 0) rows.push({ label: 'Khoản đi vay', value: breakdown.payables, tone: 'minus' });
              return rows.map(r => (
                <div key={r.label} className="flex items-baseline justify-between gap-2">
                  <span className="text-slate-700 dark:text-slate-200 font-medium min-w-0">
                    {r.label}
                    {r.hint && <span className="text-[10px] text-slate-500 dark:text-slate-400 font-normal"> ({r.hint})</span>}
                  </span>
                  <span className={`money-mask font-bold tabular-nums shrink-0 ${r.tone === 'minus' ? 'text-rose-600 dark:text-rose-300' : 'text-slate-800 dark:text-slate-100'}`}>
                    {r.tone === 'minus' ? '−' : ''}{formatVND(r.value)}
                  </span>
                </div>
              ));
            })()}
          </div>

          {/* Tổng tài sản ròng: vẫn giữ, nhưng để nhỏ phía dưới */}
          <div className="flex items-baseline justify-between gap-2 pt-2 border-t border-emerald-200/70 dark:border-white/10 text-xs">
            <span className="text-emerald-800 dark:text-emerald-200 font-bold">Tổng tài sản ròng</span>
            <span className="money-mask font-extrabold text-sm tabular-nums text-emerald-800 dark:text-emerald-200">
              {formatVND(breakdown.netWorth)}
            </span>
          </div>

          {/* Quick Actions in Hero Banner */}
          <div className="flex items-center justify-between pt-2 border-t border-emerald-200/70 dark:border-white/10">
            <button
              type="button"
              onClick={handleUpdateMarketPrices}
              disabled={isUpdatingMarket || data.holds.length === 0}
              className="min-h-[38px] px-4 py-2 rounded-xl bg-white/85 hover:bg-white dark:bg-white/15 dark:hover:bg-white/25 backdrop-blur-md border border-emerald-200/90 dark:border-white/20 text-emerald-700 dark:text-white text-xs font-bold flex items-center gap-1.5 active:scale-95 disabled:opacity-50 transition-all cursor-pointer shadow-xs"
              title="Tự động cập nhật giá cổ phiếu, vàng, bạc theo giá thị trường"
            >
              <RefreshCw size={14} className={isUpdatingMarket ? 'animate-spin' : ''} />
              <span>{isUpdatingMarket ? 'Đang cập nhật...' : 'Cập Nhật Giá Thị Trường'}</span>
            </button>
          </div>
        </div>
      </div>

      {marketStatusMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center gap-2 animate-in fade-in">
          <Sparkles size={16} className="text-emerald-600 shrink-0" />
          <span>{marketStatusMsg}</span>
        </div>
      )}

      {marketReport && (
        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
              Kết quả cập nhật giá: <span className="text-green-600">{marketReport.filter(r => r.found).length} tìm được</span>
              {(() => {
                const up = marketReport.filter(r => r.found && !r.manual && r.newPrice > r.oldPrice).length;
                const down = marketReport.filter(r => r.found && !r.manual && r.newPrice < r.oldPrice).length;
                const same = marketReport.filter(r => r.found && !r.manual && r.newPrice === r.oldPrice).length;
                return (
                  <span className="font-semibold">
                    {' ('}
                    <span className="text-green-600">▲ {up} tăng</span>
                    {' · '}
                    <span className="text-rose-600">▼ {down} giảm</span>
                    {' · '}
                    <span className="text-slate-500">{same} không đổi</span>
                    {')'}
                  </span>
                );
              })()}
              {marketReport.some(r => !r.found) && (
                <>
                  {' · '}
                  <span className="text-amber-600">{marketReport.filter(r => !r.found).length} không tìm thấy</span>
                </>
              )}
            </p>
            <button type="button" onClick={() => setMarketReport(null)} className="text-xs font-semibold text-slate-400 hover:text-slate-600 cursor-pointer">
              Đóng
            </button>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
            {[...marketReport].sort((a, b) => Number(a.found) - Number(b.found)).map((r, i) => (
              <li key={`${r.code}_${i}`} className="py-1.5 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-slate-800 dark:text-slate-100 truncate">
                    {r.found ? '✓' : '⚠️'} {r.code} <span className="font-normal text-slate-400">· {r.name}</span>
                  </p>
                  <p className={`truncate ${r.found ? 'text-slate-500' : 'text-amber-700 dark:text-amber-300'}`}>{r.note}</p>
                </div>
                <span className="money-mask tabular-nums shrink-0 text-right">
                  {r.found && !r.manual && r.newPrice !== r.oldPrice ? (
                    <>
                      <span className="text-slate-400 line-through">{formatVND(r.oldPrice)}</span>
                      <br />
                      <strong className="text-slate-900 dark:text-white">{formatVND(r.newPrice)}</strong>
                      <br />
                      {(() => {
                        const d = r.newPrice - r.oldPrice;
                        const pct = r.oldPrice > 0 ? (d / r.oldPrice) * 100 : 0;
                        return (
                          <span className={`font-bold ${d > 0 ? 'text-green-600 dark:text-green-400' : 'text-rose-600'}`}>
                            {d > 0 ? '▲ +' : '▼ −'}
                            {formatVND(Math.abs(d))} ({d > 0 ? '+' : '−'}
                            {Math.abs(pct).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%)
                          </span>
                        );
                      })()}
                    </>
                  ) : r.found && !r.manual ? (
                    <span className="text-slate-700 dark:text-slate-200 font-semibold">
                      {formatVND(r.newPrice)}
                      <span className="block text-[10px] text-slate-400">không đổi</span>
                    </span>
                  ) : (
                    <span className={r.found ? 'text-slate-700 dark:text-slate-200 font-semibold' : 'text-slate-500'}>
                      {formatVND(r.newPrice)}
                      {!r.found && <span className="block text-[10px]">giữ giá cũ</span>}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {marketReport.some(r => !r.found) && (
            <p className="text-[10.5px] text-slate-400">Mục không tìm thấy: bấm vào giá TT ✎ của mục đó để tự nhập giá đúng.</p>
          )}
        </div>
      )}

      {/* Khoản mua hộ / cho vay chờ thu hồi */}
      <PendingLoansCard
        pastNote={
          isPastView
            ? `Danh sách tính đến HÔM NAY (để bấm "Đã nhận tiền"). Tài sản cuối ${refDate.slice(8)}/${refDate.slice(5, 7)} ở trên dùng số còn chưa thu tại ngày đó.`
            : undefined
        }
      />

      {/* 2. Sub Category Navigation Tabs */}
      <div className="flex gap-1.5 overflow-x-auto p-1.5 bg-slate-100 dark:bg-slate-800 rounded-2xl no-scrollbar sm:grid sm:grid-cols-3 sm:overflow-visible">
        {[
          { key: 'card' as AssetCategoryType, label: 'Thẻ tín dụng', count: data.cards.length, icon: CardIcon },
          { key: 'account' as AssetCategoryType, label: 'Ví & Ngân hàng', count: data.accts.length, icon: Wallet },
          { key: 'deposit' as AssetCategoryType, label: 'Sổ tiết kiệm', count: data.deps.filter(d => !d.closed).length, icon: PiggyBank },
          { key: 'holding' as AssetCategoryType, label: 'Đầu tư & Vàng', count: countHoldingCodes(data.holds), icon: TrendingUp },
          { key: 'debt' as AssetCategoryType, label: 'Vay & Nợ', count: data.debts.filter(d => !d.closed).length, icon: HandCoins },
          { key: 'goal' as AssetCategoryType, label: 'Quỹ mục tiêu', count: data.goals.length, icon: Target },
        ].map(tab => {
          const Icon = tab.icon;
          const isActive = activeSubTab === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setActiveSubTab(tab.key)}
              className={`min-h-[42px] flex items-center sm:justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                isActive
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              <Icon size={15} className={isActive ? 'text-emerald-600 dark:text-emerald-400' : ''} />
              <span>{tab.label}</span>
              {tab.count > 0 && (
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-200 dark:bg-slate-600 text-slate-700 dark:text-slate-200">
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {isPastView && (
        <div className="mx-1 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <Calendar size={14} className="mt-0.5 shrink-0" />
          <span>
            Đang xem số liệu <b>cuối ngày {refDate.slice(8)}/{refDate.slice(5, 7)}/{refDate.slice(0, 4)}</b>: số dư tài khoản, dư nợ thẻ, sao kê & trần quẹt
            của kỳ đó. Đầu tư, vàng bạc vẫn theo giá hiện tại. Bấm › trên thanh tháng để về hôm nay.
          </span>
        </div>
      )}

      {/* 3. Sub Tab Content */}

      {/* A. ACCOUNTS & WALLETS */}
      {activeSubTab === 'account' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Tài khoản thanh toán ({formatVND(breakdown.accountsTotal)})
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => onOpenTransfer()}
                className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900 flex items-center gap-1.5 hover:bg-blue-100 active:scale-95 transition-all cursor-pointer"
              >
                <ArrowRightLeft size={14} />
                <span>Chuyển tiền</span>
              </button>
              <button
                onClick={() => onOpenAddAsset('account')}
                className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-emerald-600 text-white flex items-center gap-1.5 hover:bg-emerald-700 shadow-xs active:scale-95 transition-all cursor-pointer"
              >
                <Plus size={14} />
                <span>Thêm ví</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {viewData.accts.map(acc => {
              const txCount = viewData.records.filter(r => r.accountId === acc.id).length;
              return (
                <div
                  key={acc.id}
                  onClick={() => setDetailTarget({ kind: 'account', id: acc.id })}
                  className="bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm flex items-center justify-between gap-3 cursor-pointer hover:border-emerald-300 dark:hover:border-emerald-700 hover:shadow-md active:scale-[0.99] transition-all"
                  title="Chạm để xem chi tiết các giao dịch của tài khoản này"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <BankBadge
                      brand={acc.type === 'cash' ? null : detectBankBrand(acc.bankName, acc.name)}
                      size={44}
                      fallback={
                        <div
                          className="w-11 h-11 rounded-2xl flex items-center justify-center font-bold text-white shrink-0 shadow-sm"
                          style={{ backgroundColor: acc.color || '#10B981' }}
                        >
                          <Wallet size={20} />
                        </div>
                      }
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-bold text-slate-900 dark:text-white text-sm truncate">
                          {acc.name}
                        </p>
                        {data.settings.defaultPaymentAccountId === acc.id ? (
                          <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold flex items-center gap-0.5 border border-indigo-200/70 dark:border-indigo-800/60">
                            <Star size={9} className="fill-current" />
                            <span>Ví chính</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              updateSettings({ defaultPaymentAccountId: acc.id });
                            }}
                            className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                            title="Đặt làm ví thanh toán chính mặc định"
                          >
                            Đặt chính
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-slate-400">
                        {acc.type === 'bank' ? 'Tài khoản ngân hàng' : acc.type === 'wallet' ? 'Ví điện tử' : 'Tiền mặt'}
                        {' · '}
                        <span className="text-sky-600 dark:text-sky-400 font-semibold">
                          {txCount} giao dịch ›
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="text-right">
                      <p className="money-mask font-bold text-base text-slate-900 dark:text-white">
                        {formatVND(acc.balance)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        handleEditAsset('account', data.accts.find(a => a.id === acc.id) || acc);
                      }}
                      className="w-9 h-9 rounded-xl flex items-center justify-center bg-slate-50 dark:bg-slate-800/80 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 active:scale-95 transition-all cursor-pointer"
                      title="Sửa tài khoản / số dư"
                    >
                      <Edit3 size={16} />
                    </button>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        if (confirm(`Bạn có chắc chắn muốn xóa tài khoản "${acc.name}" không?`)) {
                          deleteAccount(acc.id);
                        }
                      }}
                      className="w-9 h-9 rounded-xl flex items-center justify-center bg-rose-50/70 dark:bg-rose-950/30 text-rose-500 hover:text-rose-600 hover:bg-rose-100 dark:hover:bg-rose-950/50 active:scale-95 transition-all cursor-pointer"
                      title="Xóa tài khoản này"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* B. SAVINGS DEPOSITS */}
      {activeSubTab === 'deposit' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Sổ tiết kiệm ({formatVND(breakdown.depositsTotal)})
            </span>
            <button
              onClick={() => onOpenAddAsset('deposit')}
              className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-emerald-600 text-white flex items-center gap-1.5 hover:bg-emerald-700 shadow-xs active:scale-95 transition-all cursor-pointer"
            >
              <Plus size={14} />
              <span>Gửi sổ mới</span>
            </button>
          </div>

          {data.deps.length === 0 ? (
            <div className="p-8 bg-white dark:bg-slate-900 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 text-center">
              <p className="text-xs text-slate-400">Chưa có sổ tiết kiệm nào được tạo.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {data.deps.map(dep => {
                const { accrued, maturityInterest, daysLeft, daysToMaturity } = calculateDepositAccrued(dep);
                const roll = computeRollover(dep, todayIso());
                const matured = !dep.closed && dep.maturityDate <= todayIso();
                return (
                  <div
                    key={dep.id}
                    className={`bg-white dark:bg-slate-900 p-4 rounded-3xl border shadow-sm space-y-3 ${
                      dep.closed
                        ? 'opacity-60 border-slate-200 dark:border-slate-800'
                        : 'border-slate-200/80 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <BankBadge
                          brand={detectBankBrand(dep.bank)}
                          size={36}
                          className="!rounded-xl"
                          fallback={
                            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 flex items-center justify-center font-bold">
                              <PiggyBank size={18} />
                            </div>
                          }
                        />
                        <div>
                          <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                            {dep.bank} ({formatDepositTerm(dep)})
                          </h4>
                          <div className="flex flex-wrap items-center gap-2 mt-0.5">
                            <span className="text-[11px] text-slate-400">
                              Lãi suất: <strong className="text-emerald-600">{dep.interestRate}%/năm</strong>
                            </span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              {dep.rollover === 'all'
                                ? '🔄 Quay vòng gốc & lãi'
                                : dep.rollover === 'principal'
                                ? '🔁 Quay vòng gốc (rút lãi)'
                                : '⏹️ Tất toán khi đáo hạn'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right">
                        <span className="money-mask font-bold text-base text-slate-900 dark:text-white">
                          {formatVND(dep.amount)}
                        </span>
                        <div className="text-[11px] text-emerald-600 font-medium">
                          + Lãi: {formatVND(accrued)}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-slate-100 dark:border-slate-800 text-slate-500">
                      <div className="flex items-center gap-1.5">
                        <Calendar size={13} className="text-slate-400" />
                        <span>Đáo hạn: {dep.maturityDate.split('-').reverse().join('/')}</span>
                        {!dep.closed && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ml-1 ${
                              matured
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                : 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400'
                            }`}
                          >
                            {matured ? (daysToMaturity < 0 ? `Đã đáo hạn ${-daysToMaturity} ngày · cần cập nhật tái tục` : 'Đáo hạn hôm nay') : `Còn ${daysLeft} ngày`}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {roll && (
                          <button
                            type="button"
                            onClick={() => {
                              const fmt = (d: string) => d.split('-').reverse().join('/');
                              if (
                                !confirm(
                                  `Cập nhật tái tục sổ ${dep.bank}:\n` +
                                    `• Cộng lãi ${roll.cycles} kỳ: +${formatVND(roll.interestAdded)}\n` +
                                    `• Gốc mới: ${formatVND(roll.amount)}\n` +
                                    `• Kỳ mới: ${fmt(roll.startDate)} → đáo hạn ${fmt(roll.maturityDate)}\n\nĐồng ý?`
                                )
                              )
                                return;
                              updateDeposit(dep.id, { amount: roll.amount, startDate: roll.startDate, maturityDate: roll.maturityDate });
                              showToast('success', `Đã tái tục sổ ${dep.bank}`, `Gốc mới ${formatVND(roll.amount)} · đáo hạn ${fmt(roll.maturityDate)}`);
                            }}
                            className="min-h-[36px] px-3 py-1.5 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95 transition-all cursor-pointer"
                            title="Cộng lãi kỳ trước vào gốc và dời ngày đáo hạn"
                          >
                            🔄 Cập nhật tái tục
                          </button>
                        )}
                        {!dep.closed && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setActionDeposit(dep);
                                setActionDepositMode('withdraw');
                              }}
                              className="min-h-[36px] px-3 py-1.5 text-xs font-bold rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 active:scale-95 transition-all cursor-pointer"
                              title="Rút một phần gốc linh hoạt"
                            >
                              Rút một phần
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActionDeposit(dep);
                                setActionDepositMode('settle');
                              }}
                              className="min-h-[36px] px-3 py-1.5 text-xs font-bold rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 active:scale-95 transition-all cursor-pointer"
                              title="Tất toán toàn bộ sổ tiết kiệm"
                            >
                              Tất toán
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => handleEditAsset('deposit', dep)}
                          className="min-h-[36px] px-3 py-1.5 text-xs font-bold rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
                          title="Sửa thông tin sổ tiết kiệm"
                        >
                          <Edit3 size={14} />
                          <span>Sửa</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm('Bạn có chắc chắn muốn xóa thông tin sổ tiết kiệm này không?')) {
                              deleteDeposit(dep.id);
                            }
                          }}
                          className="min-h-[36px] px-3 py-1.5 text-xs font-bold rounded-xl bg-rose-50/80 dark:bg-rose-950/30 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-950/50 active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
                        >
                          <Trash2 size={14} />
                          <span>Xóa</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* C. INVESTMENTS & HOLDINGS */}
      {activeSubTab === 'holding' && (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
            <div>
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block">
                Danh mục đầu tư & Vàng, Bạc ({formatVND(breakdown.investmentsTotal)})
              </span>
              {lastMarketTime && (
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                  ✓ Giá thị trường cập nhật lúc {lastMarketTime}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleUpdateMarketPrices}
                disabled={isUpdatingMarket || data.holds.length === 0}
                className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 text-white flex items-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
                title="Tự động cập nhật giá cổ phiếu, vàng, bạc theo thị trường mới nhất"
              >
                <RefreshCw size={14} className={isUpdatingMarket ? 'animate-spin' : ''} />
                <span>{isUpdatingMarket ? 'Đang cập nhật giá...' : 'Cập Nhật Giá Thị Trường'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsImageImportOpen(true)}
                className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-violet-100 dark:bg-violet-950/50 text-violet-800 dark:text-violet-200 border border-violet-300 dark:border-violet-700 flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                title="Chụp màn hình app chứng khoán / quỹ / vàng bạc để thêm nhanh"
              >
                <Camera size={14} />
                <span>Thêm từ ảnh</span>
              </button>

              <button
                type="button"
                onClick={() => setIsGoldImportOpen(true)}
                className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700 flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                title="Nhập vàng / bạc từ file Excel Sổ Vàng"
              >
                <Upload size={14} />
                <span>Nhập Sổ Vàng</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenAddAsset('holding')}
                className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-emerald-600 text-white flex items-center gap-1.5 hover:bg-emerald-700 shadow-xs active:scale-95 transition-all cursor-pointer"
              >
                <Plus size={14} />
                <span>Thêm mã</span>
              </button>
            </div>
          </div>

          {data.holds.length === 0 ? (
            <div className="p-8 bg-white dark:bg-slate-900 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-3">
              <p className="text-xs text-slate-400">Chưa có mã đầu tư nào trong danh mục.</p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                <span className="text-[11px] text-slate-400 block w-full">Thêm nhanh để theo dõi giá thị trường:</span>
                <button
                  type="button"
                  onClick={() => {
                    addHolding({ code: 'FPT', name: 'Cổ phiếu FPT Corp', type: 'stock', quantity: 100, buyPrice: 120000, currentPrice: 138500 });
                    triggerCelebration();
                  }}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-bold rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 hover:bg-blue-100 active:scale-95 transition-all cursor-pointer"
                >
                  + Cổ phiếu FPT
                </button>
                <button
                  type="button"
                  onClick={() => {
                    addHolding({ code: 'SJC', name: 'Vàng miếng SJC 999.9 (chỉ)', type: 'gold', quantity: 5, buyPrice: 7800000, currentPrice: 8850000 });
                    triggerCelebration();
                  }}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-bold rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 border border-amber-200 hover:bg-amber-100 active:scale-95 transition-all cursor-pointer"
                >
                  + Vàng SJC
                </button>
                <button
                  type="button"
                  onClick={() => {
                    addHolding({ code: 'BAC', name: 'Bạc 999 Phú Quý (lượng)', type: 'silver', quantity: 10, buyPrice: 950000, currentPrice: 1080000 });
                    triggerCelebration();
                  }}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-bold rounded-xl bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-200 active:scale-95 transition-all cursor-pointer"
                >
                  + Bạc 999 Phú Quý
                </button>
              </div>
            </div>
          ) : (
            <HoldingsGrouped
              holds={data.holds}
              priceTimes={plus.priceUpdatedAt}
              onEdit={h => handleEditAsset('holding', h)}
              onDelete={h => {
                if (confirm(`Bạn có chắc chắn muốn xóa ${h.code} (${h.name})?`)) deleteHolding(h.id);
              }}
              onSetPrice={(ids, price) => {
                updateHoldingsPrices(ids.map(id => ({ id, currentPrice: price })));
                const code = data.holds.find(h => h.id === ids[0])?.code.toUpperCase();
                if (code)
                  updatePlus(prev => ({
                    manualPrices: { ...prev.manualPrices, [code]: { price, date: todayIso() } },
                    priceUpdatedAt: { ...(prev.priceUpdatedAt || {}), [code]: { at: Date.now(), source: 'manual' } },
                  }));
                showToast('success', `Đã cập nhật giá ${formatVND(price)}`, `Áp dụng cho ${ids.length} lần mua`);
              }}
            />
          )}
        </div>
      )}

      {/* D. CREDIT CARDS */}
      {activeSubTab === 'card' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Thẻ tín dụng (Tổng dư nợ: {formatVND(breakdown.creditCardsDebt)})
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onOpenTransfer(viewData.cards[0]?.id)}
                className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900 flex items-center gap-1.5 hover:bg-blue-100 active:scale-95 transition-all cursor-pointer"
              >
                <ArrowRightLeft size={14} />
                <span>Chuyển tiền</span>
              </button>
              <button
                onClick={() => onOpenAddAsset('card')}
                className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-emerald-600 text-white flex items-center gap-1.5 hover:bg-emerald-700 shadow-xs active:scale-95 transition-all cursor-pointer"
              >
                <Plus size={14} />
                <span>Thêm thẻ</span>
              </button>
            </div>
          </div>

          {[...viewData.cards]
            .sort((a, b) => {
              const aPrimary = data.settings.defaultPaymentAccountId === a.id ? 1 : 0;
              const bPrimary = data.settings.defaultPaymentAccountId === b.id ? 1 : 0;
              return bPrimary - aPrimary;
            })
            .map(card => {
              const usagePct = card.limit > 0 ? Math.round((card.currentBalance / card.limit) * 100) : 0;
              const txCount = viewData.records.filter(r => r.accountId === card.id).length;
              // Lần "Thanh toán thẻ" ghi ở ví nguồn (không nằm trong thẻ nhưng có trong file Excel xuất của thẻ)
              const payCount = viewData.records.filter(
                r => r.accountId !== card.id && r.type === 'out' && r.id.startsWith('tx_pay_') && notesCardName(r.note, card.name)
              ).length;
              const stmt = getCardStatementSummary(card, viewData.records, refDate, plus.stmtOverrides);
              const selfLimit = plus.cardSelfLimits[card.id] || 0;
              // Trần quẹt: cả kỳ sao kê chứa ngày đang xem (kể cả phần sang tháng sau), theo từng món (món mua hộ / món huỷ không tính)
              const limitCycle = cardCycleSpentLikeBank(card, data, plus.stmtOverrides, refDate, todayStr, plus.deletedTxIds);
              const isUrgentDue = !stmt.isPaidInFull && stmt.remainingDue > 0 && stmt.daysUntilDue <= 5;

              return (
                <div
                  key={card.id}
                  onClick={() => setDetailTarget({ kind: 'card', id: card.id })}
                  className="bg-white dark:bg-slate-900 p-5 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-3 cursor-pointer hover:border-sky-300 dark:hover:border-sky-700 hover:shadow-md active:scale-[0.99] transition-all"
                  title="Chạm để xem chi tiết các giao dịch của thẻ này"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <BankBadge
                        brand={detectBankBrand(card.bank, card.name)}
                        fallback={
                          <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-slate-800 to-slate-950 text-white flex items-center justify-center font-bold shadow-sm shrink-0">
                            <CardIcon size={20} />
                          </div>
                        }
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="font-bold text-sm text-slate-900 dark:text-white">{card.name}</h4>
                          {data.settings.defaultPaymentAccountId === card.id ? (
                            <span className="px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold flex items-center gap-0.5 border border-indigo-200/70 dark:border-indigo-800/60">
                              <Star size={9} className="fill-current" />
                              <span>Thẻ chính</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                updateSettings({ defaultPaymentAccountId: card.id });
                              }}
                              className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-indigo-600 hover:bg-indigo-50 cursor-pointer"
                              title="Đặt làm thẻ thanh toán chính mặc định"
                            >
                              Đặt thẻ chính
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-slate-400">
                          Sao kê {card.statementDay} · hạn {card.dueDay}
                          {' · '}
                          <span
                            className="text-sky-600 dark:text-sky-400 font-semibold"
                            title={payCount ? `${txCount} giao dịch ghi trên thẻ + ${payCount} lần thanh toán thẻ ghi từ tài khoản khác (file Excel của thẻ có ${txCount + payCount} dòng)` : undefined}
                          >
                            {txCount} giao dịch{payCount ? ` + ${payCount} lần trả thẻ` : ''} ›
                          </span>
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-xs text-slate-400 block">{isPastView ? `Dư nợ cuối ${refDate.slice(8)}/${refDate.slice(5, 7)}:` : 'Dư nợ'}</span>
                      <span className="money-mask font-bold text-base text-rose-500">
                        {formatVND(card.currentBalance)}
                      </span>
                    </div>
                  </div>

                  {/* Auto-recorded Statement Box */}
                  <div
                    className={`rounded-2xl px-3.5 py-2.5 border text-xs flex flex-col gap-1 ${
                      stmt.isPaidInFull
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200/80 dark:border-emerald-900/60'
                        : isUrgentDue
                        ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-200/80 dark:border-rose-900/60'
                        : 'bg-slate-50/90 dark:bg-slate-800/60 border-slate-200/70 dark:border-slate-700/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                        <Calendar size={13} className="text-slate-400 shrink-0" />
                        <span className="whitespace-nowrap">
                          Sao kê chốt {stmt.statementDateShort}
                        </span>
                      </span>
                      {stmt.isPaidInFull ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300 flex items-center gap-1">
                          <CheckCircle size={11} />
                          <span>Đã trả đủ</span>
                        </span>
                      ) : stmt.remainingDue > 0 ? (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${
                            stmt.daysUntilDue < 0
                              ? 'bg-rose-600 text-white'
                              : isUrgentDue
                              ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                          }`}
                        >
                          {stmt.daysUntilDue < 0
                            ? `Quá hạn ${Math.abs(stmt.daysUntilDue)} ngày`
                            : stmt.daysUntilDue === 0
                            ? 'Hạn trả hôm nay'
                            : `Hạn ${stmt.dueDateShort} · còn ${stmt.daysUntilDue} ngày`}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400">Hạn trả {stmt.dueDateShort}</span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-slate-500 dark:text-slate-400">
                        {stmt.isPaidInFull
                          ? `Tổng sao kê đã thanh toán (${formatVND(stmt.statementBalance)})`
                          : stmt.remainingDue > 0
                          ? 'Cần thanh toán theo sao kê:'
                          : 'Không có dư nợ sao kê kỳ này'}
                      </span>
                      {stmt.remainingDue > 0 && (
                        <span className="money-mask font-extrabold text-sm text-rose-600 dark:text-rose-400">
                          {formatVND(stmt.remainingDue)}
                        </span>
                      )}
                    </div>

                    {(stmt.paidAmount > 0 && !stmt.isPaidInFull) || stmt.postStatementSpending > 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 pt-0.5 border-t border-slate-200/60 dark:border-slate-700/50">
                        {stmt.paidAmount > 0 && !stmt.isPaidInFull && (
                          <span>
                            Đã trả kỳ này: <strong className="text-emerald-600">{formatVND(stmt.paidAmount)}</strong> /{' '}
                            {formatVND(stmt.statementBalance)}
                          </span>
                        )}
                        {stmt.postStatementSpending > 0 && (
                          <span>
                            Chi mới kỳ sau (chốt {stmt.nextStatementDate.slice(8)}/{stmt.nextStatementDate.slice(5, 7)}
                            ): <strong>+{formatVND(stmt.postStatementSpending)}</strong>
                          </span>
                        )}
                      </div>
                    ) : null}
                  </div>

                  {/* Trần quẹt thẻ tự giới hạn theo tháng */}
                  <CardSelfLimitBar
                    cardName={card.name}
                    spent={limitCycle.spent}
                    limit={selfLimit}
                    monthLabel={cycleLabel(limitCycle)}
                    onSave={v =>
                      updatePlus(prev => {
                        const next = { ...prev.cardSelfLimits };
                        if (v > 0) next[card.id] = v;
                        else delete next[card.id];
                        return { cardSelfLimits: next };
                      })
                    }
                  />

                  {/* Limit usage */}
                  <div>
                    <div className="flex justify-between text-xs text-slate-500 mb-1">
                      <span>Hạn mức: {formatVND(card.limit)}</span>
                      <span className="font-bold">{usagePct}%</span>
                    </div>
                    <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          usagePct >= 80 ? 'bg-rose-500' : 'bg-indigo-600'
                        }`}
                        style={{ width: `${Math.max(0, Math.min(100, usagePct))}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          handleEditAsset('card', data.cards.find(c => c.id === card.id) || card);
                        }}
                        className="min-h-[36px] px-2.5 py-1.5 whitespace-nowrap text-xs font-bold rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
                        title="Sửa thẻ tín dụng"
                      >
                        <Edit3 size={14} />
                        <span>Sửa</span>
                      </button>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          if (confirm(`Bạn có chắc chắn muốn xóa thẻ tín dụng "${card.name}" không?`)) {
                            deleteCreditCard(card.id);
                          }
                        }}
                        className="min-h-[36px] px-2.5 py-1.5 whitespace-nowrap text-xs font-bold rounded-xl bg-rose-50/80 dark:bg-rose-950/30 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-950/50 active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
                        title="Xóa thẻ"
                      >
                        <Trash2 size={14} />
                        <span>Xóa</span>
                      </button>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          setCashbackCardId(card.id);
                        }}
                        className="min-h-[36px] px-2.5 py-1.5 whitespace-nowrap text-xs font-bold rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
                        title="Nhận hoàn tiền / Voucher"
                      >
                        <Gift size={14} />
                        <span>Hoàn tiền</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        onOpenTransfer(card.id);
                      }}
                      className="min-h-[38px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap active:scale-95 transition-all cursor-pointer"
                    >
                      {stmt.remainingDue > 0 ? 'Trả sao kê' : 'Trả thẻ'}
                    </button>
                  </div>
                </div>
              );
            })}
        </div>
      )}

      {/* E. DEBTS (VAY & CHO VAY) */}
      {activeSubTab === 'debt' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              Sổ nợ (Phải thu: {formatVNDShort(breakdown.debtReceivables)} • Phải trả: {formatVNDShort(breakdown.payables)})
            </span>
            <button
              onClick={() => onOpenAddAsset('debt')}
              className="min-h-[38px] px-3.5 py-2 text-xs font-bold rounded-xl bg-emerald-600 text-white flex items-center gap-1.5 hover:bg-emerald-700 shadow-xs active:scale-95 transition-all cursor-pointer"
            >
              <Plus size={14} />
              <span>Thêm khoản</span>
            </button>
          </div>

          {data.debts.length === 0 ? (
            <div className="p-8 bg-white dark:bg-slate-900 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 text-center">
              <p className="text-xs text-slate-400">Không có khoản nợ hay cho vay nào.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {data.debts.map(debt => {
                const remaining = debt.amount - (debt.paidAmount || 0);
                const progressPct = debt.amount > 0 ? Math.round(((debt.paidAmount || 0) / debt.amount) * 100) : 0;
                const isLend = debt.dir === 'lend';
                return (
                  <div
                    key={debt.id}
                    className="bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              isLend
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400'
                                : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-400'
                            }`}
                          >
                            {isLend ? 'Cho vay (+)' : 'Đi vay (-)'}
                          </span>
                          <span className="font-bold text-sm text-slate-900 dark:text-white">
                            {debt.targetName}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">{debt.name}</p>
                      </div>

                      <div className="text-right">
                        <span className="text-xs text-slate-400 block">Còn lại:</span>
                        <span className="money-mask font-bold text-base text-slate-900 dark:text-white">
                          {formatVND(remaining)}
                        </span>
                      </div>
                    </div>

                    {/* Progress */}
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                        <span>Đã trả: {formatVND(debt.paidAmount || 0)} / {formatVND(debt.amount)}</span>
                        <span>{progressPct}%</span>
                      </div>
                      <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isLend ? 'bg-green-500' : 'bg-rose-500'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                      <span className="text-slate-400">
                        {debt.dueDate ? `Hạn trả: ${debt.dueDate}` : 'Không có hạn'}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {remaining > 0 && (
                          <button
                            onClick={() => {
                              const promptVal = prompt(
                                `Nhập số tiền ${isLend ? 'thu hồi' : 'trả bớt'}:`,
                                String(remaining)
                              );
                              if (promptVal) {
                                const val = parseFloat(promptVal);
                                if (val > 0) {
                                  recordDebtPayment(debt.id, val, data.accts[0]?.id);
                                  if (val >= remaining) triggerCelebration();
                                }
                              }
                            }}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs active:scale-95 transition-all cursor-pointer"
                          >
                            {isLend ? 'Ghi thu hồi' : 'Ghi trả nợ'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleEditAsset('debt', debt)}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
                        >
                          <Edit3 size={14} />
                          <span>Sửa</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm(`Bạn có chắc muốn xóa khoản nợ "${debt.name}" không?`)) deleteDebt(debt.id);
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-950/50 font-bold text-xs active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
                        >
                          <Trash2 size={14} />
                          <span>Xóa</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* F. QUỸ MỤC TIÊU (SINKING FUNDS) */}
      {activeSubTab === 'goal' && (
        <SinkingFundsSection
          onAddGoal={() => onOpenAddAsset('goal')}
          onEditGoal={goal => handleEditAsset('goal', goal)}
          onCelebrate={triggerCelebration}
        />
      )}

      {/* Edit Asset Modal */}
      <EditAssetModal
        isOpen={editingAssetType !== null}
        onClose={() => {
          setEditingAssetType(null);
          setEditingAssetData(null);
        }}
        assetType={editingAssetType}
        assetData={editingAssetData}
      />

      {/* Deposit Action Modal (Rút một phần & Tất toán) */}
      <GoldImportModal isOpen={isGoldImportOpen} onClose={() => setIsGoldImportOpen(false)} />
      <HoldingImageImportModal isOpen={isImageImportOpen} onClose={() => setIsImageImportOpen(false)} />

      <DepositActionModal
        isOpen={actionDeposit !== null}
        onClose={() => setActionDeposit(null)}
        deposit={actionDeposit}
        mode={actionDepositMode}
      />

      <CashbackModal isOpen={cashbackCardId !== null} cardId={cashbackCardId} onClose={() => setCashbackCardId(null)} />

      {/* Dedicated Account / Credit Card Transaction History View */}
      <AccountDetailView
        target={detailTarget}
        onClose={() => setDetailTarget(null)}
      />
    </div>
  );
};
