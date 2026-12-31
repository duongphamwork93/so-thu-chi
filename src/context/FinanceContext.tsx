import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { computeFx, fmtPct, fmtRate, fmtUsd, getRecurringFx } from '../utils/fx';
import { countsForBalance, xferCreatedAt } from '../utils/openings';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Account,
  AppSettings,
  CreditCard,
  CustomCategory,
  DebtItem,
  InvestmentHolding,
  RecurringItem,
  SavingsDeposit,
  SavingsGoal,
  StorageData,
  Transaction,
} from '../types/finance';
import { formatDepositTerm, formatVND, getCurrentMonthString, getTodayDateString, shiftMonthString } from '../utils/formatters';
import { findManualPayment } from '../utils/recurringMatch';
import { isCardCashback } from '../utils/txKind';
import {
  cardActivityAfter,
  computeStatementSnapshot,
  getCardStatementSummary,
  getLatestStatementDate,
  StatementOverrides,
} from '../utils/creditCardStatement';
import {
  CategoryInfo,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  CATEGORY_MAP,
  LEGACY_CATEGORIES,
  MERGED_LEGACY_KEYS,
  applyCategoryOverride,
} from '../constants/categories';
import type { CategoryOverride } from '../types/plus';
import { DEFAULT_JARS } from '../utils/jars';
import { getColorThemeOption } from '../constants/themes';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { useAuth } from './AuthContext';
import {
  ensureUserProfileDoc,
  fromFirestoreAccount,
  fromFirestoreCard,
  fromFirestoreCustomCategory,
  fromFirestoreDebt,
  fromFirestoreDeposit,
  fromFirestoreGoal,
  fromFirestoreHolding,
  fromFirestoreRecurring,
  fromFirestoreSettings,
  fromFirestoreTransaction,
  fromFirestoreTransfer,
  sanitizeId,
  toFirestoreAccount,
  toFirestoreCard,
  toFirestoreCustomCategory,
  toFirestoreDebt,
  toFirestoreDeposit,
  toFirestoreGoal,
  toFirestoreHolding,
  toFirestoreRecurring,
  toFirestoreSettings,
  toFirestoreTransaction,
  toFirestoreTransfer,
  uploadLocalLedgerToCloud,
} from '../utils/firestoreSync';

const STORAGE_KEY = 'sothuchi.v1';

export type SyncStatus = 'local' | 'syncing' | 'synced' | 'error';

/** Một dòng nhập từ sao kê ngân hàng */
export type BankImportItem =
  | {
      kind: 'tx';
      tx: Omit<Transaction, 'id' | 'createdAt'>;
      createdAt?: number;
      /** Khoản "mở mới tiền gửi": tạo luôn sổ tiết kiệm tương ứng (tiền đã trừ qua giao dịch, không trừ lần nữa) */
      deposit?: Omit<SavingsDeposit, 'id'>;
    }
  | { kind: 'xfer'; fromId: string; toId: string; amount: number; note?: string; date: string; bankRef?: string; createdAt?: number };

export function getInitialDemoData(): StorageData {
  const defaultAccounts: Account[] = [
    { id: 'acc_cash', name: 'Tiền mặt trong ví', type: 'cash', balance: 0, color: '#10B981' },
    { id: 'acc_bank', name: 'Tài khoản ngân hàng chính', type: 'bank', balance: 0, bankName: 'Ngân hàng', color: '#2563EB' },
  ];

  const defaultSettings: AppSettings = {
    ledgerName: 'Sổ Thu Chi',
    budget: 20000000,
    goal: 'Tiết kiệm 30% thu nhập',
    risk: 'trung bình',
    privacyMask: false,
    theme: 'light',
    colorTheme: 'emerald',
    currency: 'VND',
    jarTargets: { ...DEFAULT_JARS },
  };

  return {
    records: [],
    settings: defaultSettings,
    advice: {},
    assets: [],
    debts: [],
    goals: [],
    recs: [],
    cards: [],
    accts: defaultAccounts,
    xfers: [],
    deps: [],
    holds: [],
    nws: {},
    customCategories: [],
  };
}

export interface PendingLocalItem {
  key: string; // `${kind}:${id}`
  kind: 'tx' | 'card' | 'dep' | 'hold';
  id: string;
  title: string;
  sub: string;
  amount: number;
}

/** Giao dịch trả nợ thẻ / trả góp (chỉ là dòng tiền, không phải chi tiêu mới). */
export function isDebtRepayment(tx: Pick<Transaction, 'cat' | 'note'> & { id?: string }): boolean {
  return (
    tx.cat === 'tra_no' ||
    Boolean(tx.id && tx.id.startsWith('tx_pay_')) ||
    /^\s*thanh toán sao kê/i.test(tx.note || '')
  );
}

/** Báo cho Sổ Plus ghi nhớ giao dịch đã xoá (để không bị gộp/xuất lại). */
export const TX_DELETED_EVENT = 'sothuchi:tx-deleted';
function notifyTxDeleted(ids: string[]) {
  if (ids.length === 0 || typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(TX_DELETED_EVENT, { detail: { ids, at: Date.now() } }));
}

function loadLocalData(): StorageData {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed && typeof parsed === 'object') {
        const cleanedRecords = Array.isArray(parsed.records)
          ? parsed.records.filter((r: any) => !r.id || !/^tx_\d+$/.test(r.id))
          : [];
        const cleanedHolds = Array.isArray(parsed.holds)
          ? parsed.holds.filter((h: any) => !h.id || !/^inv_\d+$/.test(h.id))
          : [];
        const cleanedDeps = Array.isArray(parsed.deps)
          ? parsed.deps.filter((d: any) => !d.id || !/^dep_\d+$/.test(d.id))
          : [];
        const cleanedCards = Array.isArray(parsed.cards)
          ? parsed.cards.filter((c: any) => !c.id || !/^card_\d+$/.test(c.id))
          : [];
        const cleanedDebts = Array.isArray(parsed.debts)
          ? parsed.debts.filter((d: any) => !d.id || !/^debt_\d+$/.test(d.id))
          : [];
        const cleanedGoals = Array.isArray(parsed.goals)
          ? parsed.goals.filter((g: any) => !g.id || !/^goal_\d+$/.test(g.id))
          : [];
        const cleanedRecs = Array.isArray(parsed.recs)
          ? parsed.recs.filter((r: any) => !r.id || !/^rec_\d+$/.test(r.id))
          : [];

        let cleanedAccts = Array.isArray(parsed.accts) ? parsed.accts : [];
        if (cleanedAccts.some((a: any) => a.id === 'acc_vcb' && a.balance === 24500000)) {
          cleanedAccts = getInitialDemoData().accts;
        }

        return {
          records: cleanedRecords,
          settings: { ...getInitialDemoData().settings, ...(parsed.settings || {}) },
          advice: parsed.advice || {},
          assets: Array.isArray(parsed.assets) ? parsed.assets : [],
          debts: cleanedDebts,
          goals: cleanedGoals,
          recs: cleanedRecs,
          cards: cleanedCards,
          accts: cleanedAccts.length > 0 ? cleanedAccts : getInitialDemoData().accts,
          xfers: Array.isArray(parsed.xfers) ? parsed.xfers : [],
          deps: cleanedDeps,
          holds: cleanedHolds,
          nws: parsed.nws || {},
          customCategories: Array.isArray(parsed.customCategories) ? parsed.customCategories : [],
        };
      }
    }
  } catch (e) {
    console.warn('Failed to parse localStorage data:', e);
  }
  return getInitialDemoData();
}

interface FinanceContextType {
  data: StorageData;
  currentMonth: string;
  setCurrentMonth: (month: string) => void;
  shiftMonth: (offset: number) => void;

  // Cloud Sync State & Actions
  syncStatus: SyncStatus;
  syncError: string | null;
  lastSyncedAt: number | null;
  pendingLocalMigrationCount: number;
  mergeLocalToCloud: (onlyKeys?: string[]) => Promise<boolean>;
  /** Các mục cũ trên máy chưa có trên đám mây (để xem trước khi gộp) */
  pendingLocalItems: PendingLocalItem[];
  dismissLocalMigration: () => void;
  forceUploadAllToCloud: () => Promise<boolean>;

  // Transactions
  addTransaction: (tx: Omit<Transaction, 'id' | 'createdAt'>) => Transaction;
  updateTransaction: (id: string, updates: Partial<Transaction>) => void;
  deleteTransaction: (id: string) => void;
  clearAllTransactions: (options?: { revertBalances?: boolean }) => void;
  /** Gỡ giao dịch đã xoá trước đó nhưng bị gộp/đồng bộ lại (không hoàn số dư lần nữa) */
  purgeTransactions: (ids: string[]) => void;
  /** Bật cờ "Không tính báo cáo" cho nhiều giao dịch (không đụng số dư) */
  markExcludedFromReport: (ids: string[]) => void;
  /** Xoá nhiều giao dịch một lần và hoàn số dư ví / dư nợ thẻ tương ứng */
  deleteTransactions: (ids: string[]) => { deleted: number; accDeltas: Record<string, number>; cardDeltas: Record<string, number> };

  // Accounts
  addAccount: (acc: Omit<Account, 'id'>) => Account;
  updateAccount: (id: string, updates: Partial<Account>) => void;
  deleteAccount: (id: string) => void;
  transferMoney: (fromAccId: string, toAccId: string, amount: number, note?: string) => void;
  /** Xoá một lần chuyển tiền giữa ví: hoàn lại số dư 2 ví (chỉ phần đã tính sau mốc đầu kỳ). */
  deleteTransfer: (id: string) => void;
  /** Nhập nhiều dòng sao kê một lần (giao dịch + chuyển khoản), cập nhật số dư theo mốc đầu kỳ. */
  /** `out` (tuỳ chọn) nhận lại các giao dịch vừa tạo (có id thật) */
  importBankItems: (items: BankImportItem[], out?: Transaction[]) => number;
  /** Đồng bộ từ file: xoá các giao dịch cũ, ghi các giao dịch mới (đã có mã), đặt số dư / dư nợ cuối cùng. Lỗi → khôi phục nguyên trạng. */
  /** Đổi danh mục nhiều giao dịch cùng lúc (không đổi số tiền / số dư). */
  setTransactionsCategory: (ids: string[], cat: string) => number;
  applySyncChanges: (p: { targetId: string; removeIds: string[]; txs: Transaction[]; finalBalance: number }) => void;

  // Savings deposits
  addDeposit: (dep: Omit<SavingsDeposit, 'id'>, sourceAccountId?: string) => void;
  updateDeposit: (id: string, updates: Partial<SavingsDeposit>) => void;
  deleteDeposit: (id: string) => void;
  closeDeposit: (id: string, intoAccountId?: string) => void;
  withdrawPartialDeposit: (id: string, withdrawAmount: number, destAccountId: string, note?: string) => void;
  settleFullDeposit: (id: string, destAccountId: string, interestAmount?: number) => void;

  // Investments
  addHolding: (h: Omit<InvestmentHolding, 'id'>, sourceAccountId?: string) => void;
  updateHolding: (id: string, updates: Partial<InvestmentHolding>) => void;
  deleteHolding: (id: string) => void;
  updateHoldingsPrices: (updates: { id: string; currentPrice: number }[]) => void;

  // Cards
  addCreditCard: (card: Omit<CreditCard, 'id'>) => CreditCard;
  updateCreditCard: (id: string, updates: Partial<CreditCard>) => void;
  deleteCreditCard: (id: string) => void;
  payCreditCard: (cardId: string, fromAccountId: string, amount: number, note?: string) => void;
  /**
   * Đối soát số chốt sao kê thực tế từ ngân hàng: tự sinh bút toán điều chỉnh
   * (phí khi ngân hàng chốt cao hơn, hoàn tiền khi thấp hơn) và đồng bộ dư nợ hiện tại.
   * Trả về phần chênh lệch đã điều chỉnh (dương = phí, âm = hoàn tiền).
   */
  reconcileCardStatement: (cardId: string, actualStatement: number, overrides?: StatementOverrides) => number;

  // Debts
  addDebt: (debt: Omit<DebtItem, 'id'>, sourceAccountId?: string) => void;
  updateDebt: (id: string, updates: Partial<DebtItem>) => void;
  deleteDebt: (id: string) => void;
  recordDebtPayment: (debtId: string, amount: number, accountId?: string) => void;

  // Goals
  addGoal: (goal: Omit<SavingsGoal, 'id'>) => void;
  updateGoal: (id: string, updates: Partial<SavingsGoal>) => void;
  deleteGoal: (id: string) => void;
  contributeGoal: (goalId: string, amount: number, accountId?: string, note?: string) => void;

  // Recurring
  addRecurring: (rec: Omit<RecurringItem, 'id'>) => RecurringItem;
  updateRecurring: (id: string, updates: Partial<RecurringItem>) => void;
  deleteRecurring: (id: string) => void;
  recordRecurringNow: (recId: string) => void;
  /**
   * Ghi sổ các khoản định kỳ đến hạn trong tháng hiện tại (idempotent).
   * - Không có recIds: tự động ghi mọi khoản đang bật, đã tới ngày trừ, tháng này chưa ghi.
   * - Có recIds + force: ghi ngay các khoản đó cho tháng này (vẫn không bao giờ trùng).
   */
  postRecurring: (options?: { recIds?: string[]; force?: boolean; todayStr?: string }) => PostedRecurring[];

  // Settings & Utilities
  updateSettings: (updates: Partial<AppSettings>) => void;
  togglePrivacyMask: () => void;
  exportBackupJSON: () => void;
  importBackupJSON: (jsonString: string) => boolean;
  resetToSampleData: () => void;
  clearAllAssets: () => void;

  // Custom Categories
  customCategories: CustomCategory[];
  allExpenseCategories: CategoryInfo[];
  allIncomeCategories: CategoryInfo[];
  categoryMap: Record<string, CategoryInfo>;
  addCustomCategory: (cat: Omit<CustomCategory, 'key'> & { key?: string }) => CustomCategory;
  deleteCustomCategory: (key: string) => void;
  categoryOverrides: Record<string, CategoryOverride>;
  setCategoryOverrides: (o: Record<string, CategoryOverride>) => void;
}

export interface PostedRecurring {
  recId: string;
  txId: string;
  name: string;
  amount: number;
  sourceName: string;
}

/** Mã giao dịch cố định cho mỗi khoản định kỳ theo tháng → chống tạo trùng. */
export function recurringTxId(recId: string, monthKey: string): string {
  return sanitizeId(`tx_rec_${recId}_${monthKey.replace('-', '')}`);
}

/** Ngày trừ tiền thực tế trong tháng (ngày 31 → co về ngày cuối tháng ngắn). */
export function recurringDueDate(dayOfMonth: number, monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const d = Math.min(Math.max(1, Math.round(dayOfMonth || 1)), last);
  return `${monthKey}-${String(d).padStart(2, '0')}`;
}

const FinanceContext = createContext<FinanceContextType | undefined>(undefined);

export const FinanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authReady } = useAuth();
  // Tháng đang xem: tải lại trang (cùng phiên) vẫn giữ tháng cũ
  const [currentMonth, setCurrentMonth] = useState<string>(() => {
    try {
      const m = sessionStorage.getItem('stc.month');
      if (m && /^\d{4}-\d{2}$/.test(m)) return m;
    } catch { /* bỏ qua */ }
    return getCurrentMonthString();
  });
  useEffect(() => {
    try { sessionStorage.setItem('stc.month', currentMonth); } catch { /* bỏ qua */ }
  }, [currentMonth]);
  const [data, setData] = useState<StorageData>(() => loadLocalData());

  const [syncStatus, setSyncStatus] = useState<SyncStatus>('local');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [pendingLocalData, setPendingLocalData] = useState<StorageData | null>(null);
  const [pendingLocalMigrationCount, setPendingLocalMigrationCount] = useState(0);

  const dataRef = useRef<StorageData>(data);
  dataRef.current = data;

  const activeUidRef = useRef<string | null>(null);
  activeUidRef.current = user?.uid ? sanitizeId(user.uid) : null;

  // Save to localStorage whenever data changes (works as offline/instant cache)
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.error('Error saving to localStorage:', e);
    }
  }, [data]);

  // Auto-record credit card statement balance whenever statement day arrives
  const autoClosedStatementKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!authReady) return;
    if (user && syncStatus !== 'synced') return;
    if (data.cards.length === 0) return;

    const todayStr = getTodayDateString();
    const pendingUpdates: Array<{
      id: string;
      statementBalance: number;
      statementPaidAmount: number;
      lastStatementDate: string;
    }> = [];

    for (const card of data.cards) {
      const latestStmtDate = getLatestStatementDate(card.statementDay, todayStr);
      const needsClose =
        !card.lastStatementDate ||
        card.lastStatementDate < latestStmtDate ||
        card.statementBalance === undefined;
      if (!needsClose) continue;

      const dedupeKey = `${card.id}:${latestStmtDate}`;
      if (autoClosedStatementKeysRef.current.has(dedupeKey)) continue;
      autoClosedStatementKeysRef.current.add(dedupeKey);

      const snapshot = computeStatementSnapshot(card, data.records, latestStmtDate, todayStr);
      pendingUpdates.push({
        id: card.id,
        statementBalance: snapshot,
        statementPaidAmount: 0,
        lastStatementDate: latestStmtDate,
      });
    }

    if (pendingUpdates.length === 0) return;

    const updateMap = new Map(pendingUpdates.map(u => [u.id, u]));
    setData(prev => ({
      ...prev,
      cards: prev.cards.map(c => {
        const u = updateMap.get(c.id);
        return u
          ? {
              ...c,
              statementBalance: u.statementBalance,
              statementPaidAmount: u.statementPaidAmount,
              lastStatementDate: u.lastStatementDate,
            }
          : c;
      }),
    }));

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      pendingUpdates.forEach(u => {
        batch.update(doc(db, 'users', uid, 'cards', sanitizeId(u.id)), {
          statementBalance: u.statementBalance,
          statementPaidAmount: u.statementPaidAmount,
          lastStatementDate: u.lastStatementDate,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/cards`)
      );
    });
  }, [authReady, user, syncStatus, data.cards, data.records]);

  // Apply privacy mask class to document root
  useEffect(() => {
    if (data.settings.privacyMask) {
      document.documentElement.classList.add('privacy-mask');
    } else {
      document.documentElement.classList.remove('privacy-mask');
    }
  }, [data.settings.privacyMask]);

  // Apply colorTheme attribute, Light/Dark class, and mobile theme-color meta tag
  useEffect(() => {
    const root = document.documentElement;
    const themeOpt = getColorThemeOption(data.settings.colorTheme);
    if (themeOpt.id === 'emerald') {
      root.removeAttribute('data-color-theme');
    } else {
      root.setAttribute('data-color-theme', themeOpt.id);
    }

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', themeOpt.themeColorHex);
    }

    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const applyAppearance = () => {
      const mode = data.settings.theme || 'light';
      const isDark = mode === 'dark' || (mode === 'system' && Boolean(mq?.matches));
      root.classList.toggle('dark', isDark);
    };

    applyAppearance();
    if (data.settings.theme === 'system' && mq) {
      mq.addEventListener('change', applyAppearance);
      return () => mq.removeEventListener('change', applyAppearance);
    }
  }, [data.settings.colorTheme, data.settings.theme]);

  // Helper to run cloud writes cleanly without crashing React synchronous render
  const runCloudWrite = (task: (uid: string) => Promise<void>) => {
    const uid = activeUidRef.current;
    if (!uid) return;
    setSyncStatus('syncing');
    task(uid)
      .then(() => {
        setSyncStatus('synced');
        setSyncError(null);
        setLastSyncedAt(Date.now());
      })
      .catch(err => {
        setSyncStatus('error');
        setSyncError(err instanceof Error ? err.message : 'Lỗi đồng bộ đám mây');
      });
  };

  // Real-time Firestore listener setup when user logs in
  useEffect(() => {
    if (!authReady) return;

    if (!user) {
      setSyncStatus('local');
      setSyncError(null);
      setPendingLocalData(null);
      setPendingLocalMigrationCount(0);
      return;
    }

    const uid = sanitizeId(user.uid);
    let isCancelled = false;
    const unsubscribes: Array<() => void> = [];

    const preLoginSnapshot: StorageData = JSON.parse(JSON.stringify(dataRef.current));
    setSyncStatus('syncing');
    setSyncError(null);

    const cache: {
      settings: AppSettings;
      records: Transaction[];
      accts: Account[];
      cards: CreditCard[];
      deps: SavingsDeposit[];
      holds: InvestmentHolding[];
      debts: DebtItem[];
      goals: SavingsGoal[];
      recs: RecurringItem[];
      xfers: any[];
      customCategories: CustomCategory[];
    } = {
      settings: preLoginSnapshot.settings,
      records: [],
      accts: [],
      cards: [],
      deps: [],
      holds: [],
      debts: [],
      goals: [],
      recs: [],
      xfers: [],
      customCategories: [],
    };

    const loadedFlags = new Set<string>();
    const ALL_KEYS = [
      'settings',
      'transactions',
      'accounts',
      'cards',
      'deposits',
      'holdings',
      'debts',
      'goals',
      'recurrings',
      'transfers',
      'customCategories',
    ];
    let migrationChecked = false;

    const flushCacheToState = () => {
      if (isCancelled) return;

      const sortedRecords = [...cache.records].sort((a, b) => {
        const dCmp = (b.date || '').localeCompare(a.date || '');
        if (dCmp !== 0) return dCmp;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });

      const nextData: StorageData = {
        records: sortedRecords,
        settings: cache.settings,
        advice: preLoginSnapshot.advice || {},
        assets: preLoginSnapshot.assets || [],
        debts: cache.debts,
        goals: cache.goals,
        recs: cache.recs,
        cards: cache.cards,
        accts: cache.accts,
        xfers: cache.xfers,
        deps: cache.deps,
        holds: cache.holds,
        nws: preLoginSnapshot.nws || {},
        customCategories: cache.customCategories,
      };

      setData(nextData);

      if (loadedFlags.size === ALL_KEYS.length) {
        setSyncStatus('synced');
        setLastSyncedAt(Date.now());

        if (!migrationChecked) {
          migrationChecked = true;
          const cloudTxIds = new Set(cache.records.map(r => r.id));
          const unsyncedTx = (preLoginSnapshot.records || []).filter(r => !cloudTxIds.has(r.id));
          const cloudCardIds = new Set(cache.cards.map(c => c.id));
          const unsyncedCards = (preLoginSnapshot.cards || []).filter(c => !cloudCardIds.has(c.id));
          const cloudDepIds = new Set(cache.deps.map(d => d.id));
          const unsyncedDeps = (preLoginSnapshot.deps || []).filter(d => !cloudDepIds.has(d.id));
          const cloudHoldIds = new Set(cache.holds.map(h => h.id));
          const unsyncedHolds = (preLoginSnapshot.holds || []).filter(h => !cloudHoldIds.has(h.id));

          const extraCount =
            unsyncedTx.length + unsyncedCards.length + unsyncedDeps.length + unsyncedHolds.length;

          if (extraCount > 0) {
            setPendingLocalData(preLoginSnapshot);
            setPendingLocalMigrationCount(extraCount);
          }
        }
      }
    };

    const startSync = async () => {
      try {
        await ensureUserProfileDoc(user);
        if (isCancelled) return;

        const settingsRef = doc(db, 'users', uid, 'settings', 'main');
        const settingsSnap = await getDoc(settingsRef).catch(err =>
          handleFirestoreError(err, OperationType.GET, `users/${uid}/settings/main`)
        );
        if (isCancelled) return;

        // First-ever login on this Google account -> migrate local data to cloud automatically
        if (!settingsSnap.exists()) {
          migrationChecked = true; // no prompt needed since we just uploaded everything
          await uploadLocalLedgerToCloud(uid, preLoginSnapshot);
        }
        if (isCancelled) return;

        // 1. Settings listener
        unsubscribes.push(
          onSnapshot(
            settingsRef,
            snap => {
              if (snap.exists()) {
                cache.settings = fromFirestoreSettings(snap.data());
              }
              loadedFlags.add('settings');
              flushCacheToState();
            },
            err => {
              setSyncStatus('error');
              setSyncError(err.message);
              handleFirestoreError(err, OperationType.GET, `users/${uid}/settings/main`);
            }
          )
        );

        // Helper for owned subcollections
        const subscribeCol = <T,>(
          colName: string,
          mapper: (data: Record<string, any>) => T,
          assign: (items: T[]) => void
        ) => {
          const path = `users/${uid}/${colName}`;
          const q = query(collection(db, 'users', uid, colName), where('ownerId', '==', uid));
          unsubscribes.push(
            onSnapshot(
              q,
              snap => {
                const items = snap.docs.map(d => mapper(d.data()));
                assign(items);
                loadedFlags.add(colName);
                flushCacheToState();
              },
              err => {
                setSyncStatus('error');
                setSyncError(err.message);
                handleFirestoreError(err, OperationType.LIST, path);
              }
            )
          );
        };

        subscribeCol('transactions', fromFirestoreTransaction, items => {
          cache.records = items;
        });
        subscribeCol('accounts', fromFirestoreAccount, items => {
          cache.accts = items;
        });
        subscribeCol('cards', fromFirestoreCard, items => {
          cache.cards = items;
        });
        subscribeCol('deposits', fromFirestoreDeposit, items => {
          cache.deps = items;
        });
        subscribeCol('holdings', fromFirestoreHolding, items => {
          cache.holds = items;
        });
        subscribeCol('debts', fromFirestoreDebt, items => {
          cache.debts = items;
        });
        subscribeCol('goals', fromFirestoreGoal, items => {
          cache.goals = items;
        });
        subscribeCol('recurrings', fromFirestoreRecurring, items => {
          cache.recs = items;
        });
        subscribeCol('transfers', fromFirestoreTransfer, items => {
          cache.xfers = items;
        });
        subscribeCol('customCategories', fromFirestoreCustomCategory, items => {
          cache.customCategories = items;
        });
      } catch (err: any) {
        if (!isCancelled) {
          setSyncStatus('error');
          setSyncError(err?.message || 'Không thể kết nối Firestore');
        }
      }
    };

    startSync();

    return () => {
      isCancelled = true;
      unsubscribes.forEach(fn => {
        try {
          fn();
        } catch {
          // ignore
        }
      });
    };
  }, [user, authReady]);

  const mergeLocalToCloud = async (onlyKeys?: string[]): Promise<boolean> => {
    const uid = activeUidRef.current;
    if (!uid || !pendingLocalData) return false;
    // Chỉ gộp các mục được chọn (nếu có danh sách)
    const pick = onlyKeys ? new Set(onlyKeys) : null;
    const source: StorageData = pick
      ? {
          ...pendingLocalData,
          records: pendingLocalData.records.filter(r => pick.has(`tx:${r.id}`)),
          cards: pendingLocalData.cards.filter(c => pick.has(`card:${c.id}`)),
          deps: pendingLocalData.deps.filter(d => pick.has(`dep:${d.id}`)),
          holds: pendingLocalData.holds.filter(h => pick.has(`hold:${h.id}`)),
          accts: [],
          debts: [],
          goals: [],
          recs: [],
          xfers: [],
          customCategories: [],
        }
      : pendingLocalData;

    setSyncStatus('syncing');
    setSyncError(null);
    const cur = dataRef.current;
    const existingIds = new Set<string>();
    cur.records.forEach(r => existingIds.add(`transactions:${sanitizeId(r.id)}`));
    cur.accts.forEach(a => existingIds.add(`accounts:${sanitizeId(a.id)}`));
    cur.cards.forEach(c => existingIds.add(`cards:${sanitizeId(c.id)}`));
    cur.deps.forEach(d => existingIds.add(`deposits:${sanitizeId(d.id)}`));
    cur.holds.forEach(h => existingIds.add(`holdings:${sanitizeId(h.id)}`));
    cur.debts.forEach(d => existingIds.add(`debts:${sanitizeId(d.id)}`));
    cur.goals.forEach(g => existingIds.add(`goals:${sanitizeId(g.id)}`));
    cur.recs.forEach(r => existingIds.add(`recurrings:${sanitizeId(r.id)}`));
    cur.xfers.forEach(x => existingIds.add(`transfers:${sanitizeId(x.id)}`));
    (cur.customCategories || []).forEach(c =>
      existingIds.add(`customCategories:${sanitizeId(c.key)}`)
    );

    try {
      await uploadLocalLedgerToCloud(uid, source, {
        mergeOnly: true,
        existingIds,
      });
      setPendingLocalData(null);
      setPendingLocalMigrationCount(0);
      setSyncStatus('synced');
      setSyncError(null);
      setLastSyncedAt(Date.now());
      return true;
    } catch (err: any) {
      setSyncStatus('error');
      setSyncError(err?.message || 'Lỗi khi gộp dữ liệu');
      return false;
    }
  };

  const dismissLocalMigration = () => {
    setPendingLocalData(null);
    setPendingLocalMigrationCount(0);
  };

  const forceUploadAllToCloud = async (): Promise<boolean> => {
    const uid = activeUidRef.current;
    if (!uid || !user) return false;
    setSyncStatus('syncing');
    setSyncError(null);
    try {
      await ensureUserProfileDoc(user);
      await uploadLocalLedgerToCloud(uid, dataRef.current);
      setSyncStatus('synced');
      setSyncError(null);
      setLastSyncedAt(Date.now());
      return true;
    } catch (err: any) {
      setSyncStatus('error');
      setSyncError(err?.message || 'Lỗi đồng bộ lên Đám mây');
      return false;
    }
  };

  // Shift month helper
  const shiftMonth = (offset: number) => {
    setCurrentMonth(prev => shiftMonthString(prev, offset));
  };

  // Số dư ví ghi lên đám mây dạng CỘNG/TRỪ (increment), không ghi đè cả con số:
  // máy đang giữ số dư cũ (vừa mở app, hoặc khoản khác được ghi ở máy/trình duyệt khác) không làm mất tiền đã ghi.
  const balanceInc = (next: number, prev: number | undefined) => increment(Math.round(next - (prev || 0)));

  // Transaction operations (supports both Accounts and Credit Cards)
  const addTransaction = (tx: Omit<Transaction, 'id' | 'createdAt'>): Transaction => {
    const newTx: Transaction = {
      ...tx,
      // Trả nợ thẻ / trả góp: chỉ là dòng tiền, khoản chi thật đã tính lúc quẹt → mặc định không tính báo cáo
      ...(isDebtRepayment(tx) && tx.excludeFromReport === undefined ? { excludeFromReport: true } : {}),
      // Hoàn tiền / cashback về THẺ tín dụng: chỉ giảm dư nợ thẻ, không phải thu nhập mới → mặc định không tính báo cáo
      // (chỉ áp cho giao dịch mới; khoản cũ app chỉ gợi ý ở "Kiểm tra số liệu" để bạn tự bấm)
      ...(isCardCashback(tx, dataRef.current.cards) && tx.excludeFromReport === undefined ? { excludeFromReport: true } : {}),
      // Hoàn tiền dùng tiền tố riêng để nhận lại được khi tải từ đám mây (Firestore chỉ lưu type in/out)
      id: (tx.type === 'refund' ? 'tx_rf_' : 'tx_') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      createdAt: Date.now(),
    };

    const prevSnap = dataRef.current;
    const todayStr = getTodayDateString();
    // Giao dịch ghi lùi về trước ngày chốt đầu kỳ: vẫn lưu lịch sử nhưng không cộng/trừ số dư
    const k = countsForBalance(newTx.accountId, newTx.date, newTx.createdAt) ? 1 : 0;
    let updatedAccount: Account | undefined;
    let updatedCard: CreditCard | undefined;
    let shouldAlsoUpdateCardStmtBal = false;

    if (tx.accountId) {
      const targetAcc = prevSnap.accts.find(a => a.id === tx.accountId);
      if (targetAcc) {
        const diff = (tx.type !== 'out' ? tx.amount : -tx.amount) * k;
        updatedAccount = { ...targetAcc, balance: targetAcc.balance + diff };
      } else {
        const targetCard = prevSnap.cards.find(c => c.id === tx.accountId);
        if (targetCard) {
          const diff = (tx.type === 'out' ? tx.amount : -tx.amount) * k;
          const nextBal = Math.max(0, targetCard.currentBalance + diff);
          const isSameStatementClosingDay =
            Boolean(targetCard.lastStatementDate) &&
            targetCard.statementBalance !== undefined &&
            tx.date === targetCard.lastStatementDate &&
            tx.date === todayStr;
          shouldAlsoUpdateCardStmtBal = isSameStatementClosingDay;
          updatedCard = {
            ...targetCard,
            currentBalance: nextBal,
            ...(isSameStatementClosingDay
              ? { statementBalance: Math.max(0, (targetCard.statementBalance || 0) + diff) }
              : {}),
          };
        }
      }
    }

    setData(prev => {
      let nextAccts = [...prev.accts];
      let nextCards = [...prev.cards];
      if (tx.accountId) {
        if (nextAccts.some(a => a.id === tx.accountId)) {
          nextAccts = nextAccts.map(acc => {
            if (acc.id === tx.accountId) {
              const diff = (tx.type !== 'out' ? tx.amount : -tx.amount) * k;
              return { ...acc, balance: acc.balance + diff };
            }
            return acc;
          });
        } else {
          nextCards = nextCards.map(c => {
            if (c.id === tx.accountId) {
              const diff = (tx.type === 'out' ? tx.amount : -tx.amount) * k;
              const isSameStatementClosingDay =
                Boolean(c.lastStatementDate) &&
                c.statementBalance !== undefined &&
                tx.date === c.lastStatementDate &&
                tx.date === todayStr;
              return {
                ...c,
                currentBalance: Math.max(0, c.currentBalance + diff),
                ...(isSameStatementClosingDay
                  ? { statementBalance: Math.max(0, (c.statementBalance || 0) + diff) }
                  : {}),
              };
            }
            return c;
          });
        }
      }

      return {
        ...prev,
        records: [newTx, ...prev.records],
        accts: nextAccts,
        cards: nextCards,
      };
    });

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const txId = sanitizeId(newTx.id);
      batch.set(
        doc(db, 'users', uid, 'transactions', txId),
        toFirestoreTransaction(newTx, uid, true)
      );
      if (updatedAccount) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(updatedAccount.id)), {
          balance: balanceInc(updatedAccount.balance, prevSnap.accts.find(a => a.id === updatedAccount!.id)?.balance),
          updatedAt: serverTimestamp(),
        });
      } else if (updatedCard) {
        const cardPatch: Record<string, any> = {
          currentBalance: updatedCard.currentBalance,
          updatedAt: serverTimestamp(),
        };
        if (shouldAlsoUpdateCardStmtBal && updatedCard.statementBalance !== undefined) {
          cardPatch.statementBalance = updatedCard.statementBalance;
        }
        batch.update(doc(db, 'users', uid, 'cards', sanitizeId(updatedCard.id)), cardPatch);
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/transactions/${txId}`)
      );
    });

    return newTx;
  };

  const updateTransaction = (id: string, updates: Partial<Transaction>) => {
    const prevSnap = dataRef.current;
    const oldTx = prevSnap.records.find(r => r.id === id);
    if (!oldTx) return;

    // Đổi sang / ra khỏi "Hoàn tiền" cần đổi mã (tx_rf_…) → xoá rồi ghi lại (số dư tự hoàn & áp lại đúng)
    if (updates.type !== undefined && (updates.type === 'refund') !== (oldTx.type === 'refund')) {
      const { id: _oldId, createdAt: _oldCreated, ...rest } = { ...oldTx, ...updates };
      deleteTransaction(id);
      addTransaction(rest);
      return;
    }

    const mergedTx: Transaction = { ...oldTx, ...updates };
    const oldAccountId = oldTx.accountId;
    const newAccountId = updates.accountId !== undefined ? updates.accountId : oldAccountId;
    const oldAmount = oldTx.amount;
    const newAmount = updates.amount !== undefined ? updates.amount : oldAmount;
    const oldType = oldTx.type;
    const newType = updates.type !== undefined ? updates.type : oldType;

    // Compute updated account & card maps for both local and Firestore
    const accMap = new Map(prevSnap.accts.map(a => [a.id, { ...a }]));
    const cardMap = new Map(prevSnap.cards.map(c => [c.id, { ...c }]));
    const touchedAccIds = new Set<string>();
    const touchedCardIds = new Set<string>();
    const kOld = countsForBalance(oldAccountId, oldTx.date, oldTx.createdAt) ? 1 : 0;
    const kNew = countsForBalance(newAccountId, mergedTx.date, mergedTx.createdAt) ? 1 : 0;

    if (oldAccountId) {
      if (accMap.has(oldAccountId)) {
        const a = accMap.get(oldAccountId)!;
        a.balance += (oldType !== 'out' ? -oldAmount : oldAmount) * kOld;
        touchedAccIds.add(oldAccountId);
      } else if (cardMap.has(oldAccountId)) {
        const c = cardMap.get(oldAccountId)!;
        c.currentBalance = Math.max(0, c.currentBalance + (oldType === 'out' ? -oldAmount : oldAmount) * kOld);
        touchedCardIds.add(oldAccountId);
      }
    }
    if (newAccountId) {
      if (accMap.has(newAccountId)) {
        const a = accMap.get(newAccountId)!;
        a.balance += (newType !== 'out' ? newAmount : -newAmount) * kNew;
        touchedAccIds.add(newAccountId);
      } else if (cardMap.has(newAccountId)) {
        const c = cardMap.get(newAccountId)!;
        c.currentBalance = Math.max(0, c.currentBalance + (newType === 'out' ? newAmount : -newAmount) * kNew);
        touchedCardIds.add(newAccountId);
      }
    }

    setData(prev => ({
      ...prev,
      records: prev.records.map(r => (r.id === id ? { ...r, ...updates } : r)),
      accts: prev.accts.map(a => accMap.get(a.id) || a),
      cards: prev.cards.map(c => cardMap.get(c.id) || c),
    }));

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const txId = sanitizeId(id);
      batch.update(
        doc(db, 'users', uid, 'transactions', txId),
        toFirestoreTransaction(mergedTx, uid, false)
      );
      touchedAccIds.forEach(accId => {
        const a = accMap.get(accId)!;
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(accId)), {
          balance: balanceInc(a.balance, prevSnap.accts.find(p => p.id === accId)?.balance),
          updatedAt: serverTimestamp(),
        });
      });
      touchedCardIds.forEach(cardId => {
        const c = cardMap.get(cardId)!;
        batch.update(doc(db, 'users', uid, 'cards', sanitizeId(cardId)), {
          currentBalance: c.currentBalance,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/transactions/${txId}`)
      );
    });
  };

  const markExcludedFromReport = (ids: string[]) => {
    const pick = new Set(ids);
    const targets = dataRef.current.records.filter(r => pick.has(r.id) && !r.excludeFromReport);
    if (targets.length === 0) return;
    const nextRecords = dataRef.current.records.map(r => (pick.has(r.id) ? { ...r, excludeFromReport: true } : r));
    dataRef.current = { ...dataRef.current, records: nextRecords };
    setData(prev => ({ ...prev, records: prev.records.map(r => (pick.has(r.id) ? { ...r, excludeFromReport: true } : r)) }));
    runCloudWrite(async uid => {
      for (let i = 0; i < targets.length; i += 400) {
        const batch = writeBatch(db);
        targets.slice(i, i + 400).forEach(t =>
          batch.update(doc(db, 'users', uid, 'transactions', sanitizeId(t.id)), {
            excludeFromReport: true,
            updatedAt: serverTimestamp(),
          })
        );
        await batch.commit().catch(err => handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/transactions`));
      }
    });
  };

  const purgeTransactions = (ids: string[]) => {
    if (ids.length === 0) return;
    const drop = new Set(ids);
    setData(prev => ({ ...prev, records: prev.records.filter(r => !drop.has(r.id)) }));
    runCloudWrite(async uid => {
      for (let i = 0; i < ids.length; i += 400) {
        const batch = writeBatch(db);
        ids.slice(i, i + 400).forEach(id => batch.delete(doc(db, 'users', uid, 'transactions', sanitizeId(id))));
        await batch.commit().catch(err => handleFirestoreError(err, OperationType.DELETE, `users/${uid}/transactions`));
      }
    });
  };

  const deleteTransactions: FinanceContextType['deleteTransactions'] = ids => {
    const prevSnap = dataRef.current;
    const drop = new Set(ids);
    const txs = prevSnap.records.filter(r => drop.has(r.id));
    const accDeltas: Record<string, number> = {};
    const cardDeltas: Record<string, number> = {};
    txs.forEach(tx => {
      if (!tx.accountId || !countsForBalance(tx.accountId, tx.date, tx.createdAt)) return;
      if (prevSnap.accts.some(a => a.id === tx.accountId)) {
        accDeltas[tx.accountId] = (accDeltas[tx.accountId] || 0) + (tx.type !== 'out' ? -tx.amount : tx.amount);
      } else if (prevSnap.cards.some(c => c.id === tx.accountId)) {
        cardDeltas[tx.accountId] = (cardDeltas[tx.accountId] || 0) + (tx.type === 'out' ? -tx.amount : tx.amount);
      }
    });
    if (txs.length === 0) return { deleted: 0, accDeltas, cardDeltas };
    notifyTxDeleted(txs.map(t => t.id));

    const newAcc = prevSnap.accts.filter(a => accDeltas[a.id]).map(a => ({ id: a.id, balance: a.balance + accDeltas[a.id] }));
    const newCard = prevSnap.cards
      .filter(c => cardDeltas[c.id])
      .map(c => ({ id: c.id, currentBalance: Math.max(0, c.currentBalance + cardDeltas[c.id]) }));

    setData(prev => ({
      ...prev,
      records: prev.records.filter(r => !drop.has(r.id)),
      accts: prev.accts.map(a => (accDeltas[a.id] ? { ...a, balance: a.balance + accDeltas[a.id] } : a)),
      cards: prev.cards.map(c =>
        cardDeltas[c.id] ? { ...c, currentBalance: Math.max(0, c.currentBalance + cardDeltas[c.id]) } : c
      ),
    }));

    runCloudWrite(async uid => {
      const refs = txs.map(t => doc(db, 'users', uid, 'transactions', sanitizeId(t.id)));
      for (let i = 0; i < refs.length; i += 400) {
        const batch = writeBatch(db);
        refs.slice(i, i + 400).forEach(r => batch.delete(r));
        await batch.commit().catch(err => handleFirestoreError(err, OperationType.DELETE, `users/${uid}/transactions`));
      }
      if (newAcc.length || newCard.length) {
        const batch = writeBatch(db);
        newAcc.forEach(a =>
          batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(a.id)), { balance: increment(Math.round(accDeltas[a.id])), updatedAt: serverTimestamp() })
        );
        newCard.forEach(c =>
          batch.update(doc(db, 'users', uid, 'cards', sanitizeId(c.id)), {
            currentBalance: c.currentBalance,
            updatedAt: serverTimestamp(),
          })
        );
        await batch.commit().catch(err => handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/accounts`));
      }
    });
    return { deleted: txs.length, accDeltas, cardDeltas };
  };

  const deleteTransaction = (id: string) => {
    notifyTxDeleted([id]);
    const prevSnap = dataRef.current;
    const oldTx = prevSnap.records.find(r => r.id === id);
    const kDel = oldTx && countsForBalance(oldTx.accountId, oldTx.date, oldTx.createdAt) ? 1 : 0;
    // Cập nhật ngay bản tham chiếu (để thao tác ngay sau đó — VD ghi lại giao dịch — dùng số dư mới)
    const syncRef = (acc?: Account, cardU?: CreditCard) => {
      dataRef.current = {
        ...dataRef.current,
        records: dataRef.current.records.filter(r => r.id !== id),
        accts: acc ? dataRef.current.accts.map(a => (a.id === acc.id ? acc : a)) : dataRef.current.accts,
        cards: cardU ? dataRef.current.cards.map(c => (c.id === cardU.id ? cardU : c)) : dataRef.current.cards,
      };
    };

    let updatedAcc: Account | undefined;
    let updatedCard: CreditCard | undefined;

    if (oldTx && oldTx.accountId) {
      const acc = prevSnap.accts.find(a => a.id === oldTx.accountId);
      if (acc) {
        const revert = (oldTx.type !== 'out' ? -oldTx.amount : oldTx.amount) * kDel;
        updatedAcc = { ...acc, balance: acc.balance + revert };
      } else {
        const card = prevSnap.cards.find(c => c.id === oldTx.accountId);
        if (card) {
          const revert = (oldTx.type === 'out' ? -oldTx.amount : oldTx.amount) * kDel;
          updatedCard = { ...card, currentBalance: Math.max(0, card.currentBalance + revert) };
        }
      }
    }
    syncRef(updatedAcc, updatedCard);

    setData(prev => {
      let nextAccts = [...prev.accts];
      let nextCards = [...prev.cards];
      if (oldTx && oldTx.accountId) {
        if (nextAccts.some(a => a.id === oldTx.accountId)) {
          nextAccts = nextAccts.map(a => {
            if (a.id === oldTx.accountId) {
              const revert = (oldTx.type !== 'out' ? -oldTx.amount : oldTx.amount) * kDel;
              return { ...a, balance: a.balance + revert };
            }
            return a;
          });
        } else {
          nextCards = nextCards.map(c => {
            if (c.id === oldTx.accountId) {
              const revert = (oldTx.type === 'out' ? -oldTx.amount : oldTx.amount) * kDel;
              return { ...c, currentBalance: Math.max(0, c.currentBalance + revert) };
            }
            return c;
          });
        }
      }

      return {
        ...prev,
        records: prev.records.filter(r => r.id !== id),
        accts: nextAccts,
        cards: nextCards,
      };
    });

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const txId = sanitizeId(id);
      batch.delete(doc(db, 'users', uid, 'transactions', txId));
      if (updatedAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(updatedAcc.id)), {
          balance: balanceInc(updatedAcc.balance, prevSnap.accts.find(a => a.id === updatedAcc!.id)?.balance),
          updatedAt: serverTimestamp(),
        });
      } else if (updatedCard) {
        batch.update(doc(db, 'users', uid, 'cards', sanitizeId(updatedCard.id)), {
          currentBalance: updatedCard.currentBalance,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/transactions/${txId}`)
      );
    });
  };

  const clearAllTransactions = (options?: { revertBalances?: boolean }) => {
    const revertBalances = Boolean(options?.revertBalances);
    const prevSnap = dataRef.current;
    notifyTxDeleted(prevSnap.records.map(r => r.id));

    const accDeltas = new Map<string, number>();
    const cardDeltas = new Map<string, number>();

    if (revertBalances) {
      prevSnap.records.forEach(tx => {
        if (!tx.accountId || !countsForBalance(tx.accountId, tx.date, tx.createdAt)) return;
        if (prevSnap.accts.some(a => a.id === tx.accountId)) {
          const revert = tx.type !== 'out' ? -tx.amount : tx.amount;
          accDeltas.set(tx.accountId, (accDeltas.get(tx.accountId) || 0) + revert);
        } else if (prevSnap.cards.some(c => c.id === tx.accountId)) {
          const revert = tx.type === 'out' ? -tx.amount : tx.amount;
          cardDeltas.set(tx.accountId, (cardDeltas.get(tx.accountId) || 0) + revert);
        }
      });
    }

    const updatedAccMap = new Map<string, number>();
    const updatedCardMap = new Map<string, number>();

    if (revertBalances) {
      prevSnap.accts.forEach(a => {
        const delta = accDeltas.get(a.id);
        if (delta) {
          updatedAccMap.set(a.id, a.balance + delta);
        }
      });
      prevSnap.cards.forEach(c => {
        const delta = cardDeltas.get(c.id);
        if (delta) {
          updatedCardMap.set(c.id, Math.max(0, c.currentBalance + delta));
        }
      });
    }

    setData(prev => {
      const nextAccts = revertBalances
        ? prev.accts.map(a => {
            const delta = accDeltas.get(a.id);
            if (!delta) return a;
            return { ...a, balance: a.balance + delta };
          })
        : prev.accts;

      const nextCards = revertBalances
        ? prev.cards.map(c => {
            const delta = cardDeltas.get(c.id);
            if (!delta) return c;
            return { ...c, currentBalance: Math.max(0, c.currentBalance + delta) };
          })
        : prev.cards;

      const next: StorageData = {
        ...prev,
        records: [],
        accts: nextAccts,
        cards: nextCards,
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch (e) {
        console.error('Error saving cleared transactions:', e);
      }
      return next;
    });

    runCloudWrite(async uid => {
      // Query actual existing transactions owned by this user so batch.delete never fails on missing docs
      const txSnap = await getDocs(
        query(collection(db, 'users', uid, 'transactions'), where('ownerId', '==', uid))
      ).catch(err => {
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/transactions`);
        return null;
      });

      const txRefs = txSnap ? txSnap.docs.map(d => d.ref) : [];
      for (let i = 0; i < txRefs.length; i += 400) {
        const chunk = txRefs.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach(ref => batch.delete(ref));
        await batch.commit().catch(err =>
          handleFirestoreError(err, OperationType.DELETE, `users/${uid}/transactions`)
        );
      }

      if (revertBalances && (updatedAccMap.size > 0 || updatedCardMap.size > 0)) {
        const batch = writeBatch(db);
        let hasUpdates = false;

        if (updatedAccMap.size > 0) {
          const accSnap = await getDocs(
            query(collection(db, 'users', uid, 'accounts'), where('ownerId', '==', uid))
          ).catch(err => {
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/accounts`);
            return null;
          });
          const existingAccIds = new Set(accSnap ? accSnap.docs.map(d => d.id) : []);
          updatedAccMap.forEach((_balance, id) => {
            const cleanId = sanitizeId(id);
            if (existingAccIds.has(cleanId)) {
              batch.update(doc(db, 'users', uid, 'accounts', cleanId), {
                balance: increment(Math.round(accDeltas.get(id) || 0)),
                updatedAt: serverTimestamp(),
              });
              hasUpdates = true;
            }
          });
        }

        if (updatedCardMap.size > 0) {
          const cardSnap = await getDocs(
            query(collection(db, 'users', uid, 'cards'), where('ownerId', '==', uid))
          ).catch(err => {
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/cards`);
            return null;
          });
          const existingCardIds = new Set(cardSnap ? cardSnap.docs.map(d => d.id) : []);
          updatedCardMap.forEach((currentBalance, id) => {
            const cleanId = sanitizeId(id);
            if (existingCardIds.has(cleanId)) {
              batch.update(doc(db, 'users', uid, 'cards', cleanId), {
                currentBalance,
                updatedAt: serverTimestamp(),
              });
              hasUpdates = true;
            }
          });
        }

        if (hasUpdates) {
          await batch.commit().catch(err =>
            handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/accounts`)
          );
        }
      }
    });
  };

  // Account operations
  const addAccount = (acc: Omit<Account, 'id'>) => {
    const newAcc: Account = {
      ...acc,
      id: 'acc_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    };
    setData(prev => ({ ...prev, accts: [...prev.accts, newAcc] }));

    runCloudWrite(async uid => {
      const id = sanitizeId(newAcc.id);
      await setDoc(doc(db, 'users', uid, 'accounts', id), toFirestoreAccount(newAcc, uid, true)).catch(
        err => handleFirestoreError(err, OperationType.CREATE, `users/${uid}/accounts/${id}`)
      );
    });
    return newAcc;
  };

  const updateAccount = (id: string, updates: Partial<Account>) => {
    const oldAcc = dataRef.current.accts.find(a => a.id === id);
    if (!oldAcc) return;
    const mergedAcc = { ...oldAcc, ...updates };

    setData(prev => ({
      ...prev,
      accts: prev.accts.map(a => (a.id === id ? mergedAcc : a)),
    }));

    runCloudWrite(async uid => {
      const accId = sanitizeId(id);
      await updateDoc(
        doc(db, 'users', uid, 'accounts', accId),
        toFirestoreAccount(mergedAcc, uid, false)
      ).catch(err =>
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/accounts/${accId}`)
      );
    });
  };

  const deleteAccount = (id: string) => {
    setData(prev => ({
      ...prev,
      accts: prev.accts.filter(a => a.id !== id),
    }));

    runCloudWrite(async uid => {
      const accId = sanitizeId(id);
      await deleteDoc(doc(db, 'users', uid, 'accounts', accId)).catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/accounts/${accId}`)
      );
    });
  };

  const transferMoney = (fromAccId: string, toAccId: string, amount: number, note?: string) => {
    if (fromAccId === toAccId || amount <= 0) return;
    const prevSnap = dataRef.current;
    const fromAcc = prevSnap.accts.find(a => a.id === fromAccId);
    const toAcc = prevSnap.accts.find(a => a.id === toAccId);
    if (!fromAcc || !toAcc) return;

    const newFromBal = fromAcc.balance - amount;
    const newToBal = toAcc.balance + amount;
    const xferRecord = {
      id: 'xfer_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      fromId: fromAccId,
      toId: toAccId,
      amount,
      note: note || `Chuyển từ ${fromAcc.name} sang ${toAcc.name}`,
      date: getTodayDateString(),
    };

    setData(prev => ({
      ...prev,
      accts: prev.accts.map(a => {
        if (a.id === fromAccId) return { ...a, balance: a.balance - amount };
        if (a.id === toAccId) return { ...a, balance: a.balance + amount };
        return a;
      }),
      xfers: [xferRecord, ...(prev.xfers || [])],
    }));

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const xferId = sanitizeId(xferRecord.id);
      batch.set(
        doc(db, 'users', uid, 'transfers', xferId),
        toFirestoreTransfer(xferRecord, uid, true)
      );
      batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(fromAccId)), {
        balance: increment(-amount),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(toAccId)), {
        balance: increment(amount),
        updatedAt: serverTimestamp(),
      });
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/transfers/${xferId}`)
      );
    });
  };

  const deleteTransfer = (id: string) => {
    const prevSnap = dataRef.current;
    const x = (prevSnap.xfers || []).find((t: any) => t.id === id);
    if (!x) return;
    notifyTxDeleted([id]);
    const amount = Number(x.amount) || 0;
    const createdAt = xferCreatedAt(x);
    // Chỉ hoàn lại phần đã thực sự làm đổi số dư (sau mốc đầu kỳ của từng ví)
    const fromDelta = prevSnap.accts.some(a => a.id === x.fromId) && countsForBalance(x.fromId, x.date, createdAt) ? amount : 0;
    const toDelta = prevSnap.accts.some(a => a.id === x.toId) && countsForBalance(x.toId, x.date, createdAt) ? -amount : 0;
    const applyAccts = (accts: Account[]) =>
      accts.map(a => {
        if (a.id === x.fromId && fromDelta) return { ...a, balance: a.balance + fromDelta };
        if (a.id === x.toId && toDelta) return { ...a, balance: a.balance + toDelta };
        return a;
      });
    dataRef.current = {
      ...dataRef.current,
      accts: applyAccts(dataRef.current.accts),
      xfers: (dataRef.current.xfers || []).filter((t: any) => t.id !== id),
    };
    setData(prev => ({
      ...prev,
      accts: applyAccts(prev.accts),
      xfers: (prev.xfers || []).filter((t: any) => t.id !== id),
    }));

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const xferId = sanitizeId(id);
      batch.delete(doc(db, 'users', uid, 'transfers', xferId));
      if (fromDelta) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(x.fromId)), {
          balance: increment(fromDelta),
          updatedAt: serverTimestamp(),
        });
      }
      if (toDelta) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(x.toId)), {
          balance: increment(toDelta),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/transfers/${xferId}`)
      );
    });
  };

  // Nhập sao kê ngân hàng: ghi một lần, số dư tính gộp (tránh lệch khi gọi addTransaction liên tiếp)
  const importBankItems = (items: BankImportItem[], out?: Transaction[]): number => {
    if (items.length === 0) return 0;
    const prevSnap = dataRef.current;
    const now = Date.now();
    const rand = () => Math.random().toString(36).slice(2, 6);
    const refPart = (ref?: string) => {
      const r = (ref || '').trim().replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
      return r ? `bk_${r}__${rand()}` : now.toString(36) + rand();
    };
    const accDelta: Record<string, number> = {};
    const cardDelta: Record<string, number> = {};
    const isAcc = (id?: string) => Boolean(id && prevSnap.accts.some(a => a.id === id));
    const isCardId = (id?: string) => Boolean(id && prevSnap.cards.some(c => c.id === id));
    const newTxs: Transaction[] = [];
    const newXfers: any[] = [];
    const newDeps: SavingsDeposit[] = [];

    items.forEach((it, i) => {
      const createdAt = it.createdAt ?? now + i;
      if (it.kind === 'xfer') {
        if (!isAcc(it.fromId) || !isAcc(it.toId) || it.fromId === it.toId || !(it.amount > 0)) return;
        const ts = createdAt.toString(36).padStart(8, '0').slice(-8);
        const x = {
          id: 'xfer_' + ts + Math.random().toString(36).slice(2, 5) + (it.bankRef ? '_' + refPart(it.bankRef) : ''),
          fromId: it.fromId,
          toId: it.toId,
          amount: it.amount,
          note: it.note || 'Chuyển khoản',
          date: it.date,
        };
        newXfers.push(x);
        if (countsForBalance(it.fromId, it.date, createdAt)) accDelta[it.fromId] = (accDelta[it.fromId] || 0) - it.amount;
        if (countsForBalance(it.toId, it.date, createdAt)) accDelta[it.toId] = (accDelta[it.toId] || 0) + it.amount;
        return;
      }
      const t = it.tx;
      const tx: Transaction = {
        ...t,
        ...(isDebtRepayment(t) && t.excludeFromReport === undefined ? { excludeFromReport: true } : {}),
        id: (t.type === 'refund' ? 'tx_rf_' : 'tx_') + refPart(t.bankRef),
        createdAt,
      };
      newTxs.push(tx);
      if (it.deposit) {
        const r = (t.bankRef || '').trim().replace(/[^A-Za-z0-9-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
        newDeps.push({ ...it.deposit, id: 'dep_' + (r ? `bk_${r}__${rand()}` : now.toString(36) + rand()) });
      }
      if (!tx.accountId || !countsForBalance(tx.accountId, tx.date, createdAt)) return;
      if (isAcc(tx.accountId)) accDelta[tx.accountId] = (accDelta[tx.accountId] || 0) + (tx.type !== 'out' ? tx.amount : -tx.amount);
      else if (isCardId(tx.accountId)) cardDelta[tx.accountId] = (cardDelta[tx.accountId] || 0) + (tx.type === 'out' ? tx.amount : -tx.amount);
    });

    const nextAccts = prevSnap.accts.map(a => (accDelta[a.id] ? { ...a, balance: a.balance + accDelta[a.id] } : a));
    const nextCards = prevSnap.cards.map(c =>
      cardDelta[c.id] ? { ...c, currentBalance: Math.max(0, c.currentBalance + cardDelta[c.id]) } : c
    );
    const byDateDesc = (a: Transaction, b: Transaction) =>
      (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0);
    dataRef.current = {
      ...dataRef.current,
      records: [...newTxs, ...dataRef.current.records].sort(byDateDesc),
      xfers: [...newXfers, ...(dataRef.current.xfers || [])],
      deps: [...dataRef.current.deps, ...newDeps],
      accts: nextAccts,
      cards: nextCards,
    };
    setData(prev => ({
      ...prev,
      records: [...newTxs, ...prev.records].sort(byDateDesc),
      xfers: [...newXfers, ...(prev.xfers || [])],
      deps: [...prev.deps, ...newDeps],
      accts: prev.accts.map(a => (accDelta[a.id] ? { ...a, balance: a.balance + accDelta[a.id] } : a)),
      cards: prev.cards.map(c =>
        cardDelta[c.id] ? { ...c, currentBalance: Math.max(0, c.currentBalance + cardDelta[c.id]) } : c
      ),
    }));

    runCloudWrite(async uid => {
      const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [];
      newTxs.forEach(tx => ops.push(b => b.set(doc(db, 'users', uid, 'transactions', sanitizeId(tx.id)), toFirestoreTransaction(tx, uid, true))));
      newXfers.forEach(x => ops.push(b => b.set(doc(db, 'users', uid, 'transfers', sanitizeId(x.id)), toFirestoreTransfer(x, uid, true))));
      newDeps.forEach(d => ops.push(b => b.set(doc(db, 'users', uid, 'deposits', sanitizeId(d.id)), toFirestoreDeposit(d, uid, true))));
      nextAccts
        .filter(a => accDelta[a.id])
        .forEach(a => ops.push(b => b.update(doc(db, 'users', uid, 'accounts', sanitizeId(a.id)), { balance: increment(Math.round(accDelta[a.id])), updatedAt: serverTimestamp() })));
      nextCards
        .filter(c => cardDelta[c.id])
        .forEach(c =>
          ops.push(b => b.update(doc(db, 'users', uid, 'cards', sanitizeId(c.id)), { currentBalance: c.currentBalance, updatedAt: serverTimestamp() }))
        );
      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        ops.slice(i, i + 400).forEach(op => op(batch));
        await batch.commit().catch(err => handleFirestoreError(err, OperationType.WRITE, `users/${uid}/transactions`));
      }
    });
    out?.push(...newTxs);
    return newTxs.length + newXfers.length;
  };

  const setTransactionsCategory: FinanceContextType['setTransactionsCategory'] = (ids, cat) => {
    const pick = new Set(ids);
    const changed = dataRef.current.records.filter(r => pick.has(r.id) && r.cat !== cat).map(r => ({ ...r, cat }));
    if (changed.length === 0) return 0;
    const byId = new Map(changed.map(r => [r.id, r]));
    const apply = (prev: StorageData): StorageData => ({ ...prev, records: prev.records.map(r => byId.get(r.id) || r) });
    dataRef.current = apply(dataRef.current);
    setData(prev => apply(prev));
    runCloudWrite(async uid => {
      for (let i = 0; i < changed.length; i += 400) {
        const batch = writeBatch(db);
        changed.slice(i, i + 400).forEach(tx => batch.update(doc(db, 'users', uid, 'transactions', sanitizeId(tx.id)), toFirestoreTransaction(tx, uid, false)));
        await batch.commit().catch(err => handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/transactions`));
      }
    });
    return changed.length;
  };

  const applySyncChanges: FinanceContextType['applySyncChanges'] = ({ targetId, removeIds, txs, finalBalance }) => {
    const snapshot = dataRef.current;
    try {
      const drop = new Set(removeIds);
      const removed = snapshot.records.filter(r => drop.has(r.id));
      const isCardT = snapshot.cards.some(c => c.id === targetId);
      const isAccT = snapshot.accts.some(a => a.id === targetId);
      if (!isCardT && !isAccT) throw new Error('Không tìm thấy tài khoản / thẻ đích');
      const bal = Math.round(isCardT ? Math.max(0, finalBalance) : finalBalance);
      const byDateDesc = (a: Transaction, b: Transaction) =>
        (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0);
      // Thẻ: làm mới luôn số chốt sao kê kỳ gần nhất theo sổ giao dịch mới (không giữ số tự chốt cũ)
      const nextRecords = [...txs, ...snapshot.records.filter(r => !drop.has(r.id))];
      const tCard = snapshot.cards.find(c => c.id === targetId);
      const stmtDate = tCard ? getLatestStatementDate(tCard.statementDay, getTodayDateString()) : '';
      const stmtBal = tCard ? computeStatementSnapshot({ ...tCard, currentBalance: bal }, nextRecords, stmtDate) : 0;
      const stmtPaid = tCard ? cardActivityAfter(tCard, nextRecords, stmtDate).paid : 0;
      const cardPatch = { currentBalance: bal, statementBalance: stmtBal, statementPaidAmount: stmtPaid, lastStatementDate: stmtDate };
      const apply = (prev: StorageData): StorageData => ({
        ...prev,
        records: [...txs, ...prev.records.filter(r => !drop.has(r.id))].sort(byDateDesc),
        accts: isAccT ? prev.accts.map(a => (a.id === targetId ? { ...a, balance: bal } : a)) : prev.accts,
        cards: isCardT ? prev.cards.map(c => (c.id === targetId ? { ...c, ...cardPatch } : c)) : prev.cards,
      });
      dataRef.current = apply(dataRef.current);
      setData(prev => apply(prev));
      if (removed.length) notifyTxDeleted(removed.map(t => t.id));

      runCloudWrite(async uid => {
        const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [];
        removed.forEach(t => ops.push(b => b.delete(doc(db, 'users', uid, 'transactions', sanitizeId(t.id)))));
        txs.forEach(tx => ops.push(b => b.set(doc(db, 'users', uid, 'transactions', sanitizeId(tx.id)), toFirestoreTransaction(tx, uid, true))));
        ops.push(b =>
          b.update(
            doc(db, 'users', uid, isCardT ? 'cards' : 'accounts', sanitizeId(targetId)),
            isCardT ? { ...cardPatch, updatedAt: serverTimestamp() } : { balance: bal, updatedAt: serverTimestamp() }
          )
        );
        for (let i = 0; i < ops.length; i += 400) {
          const batch = writeBatch(db);
          ops.slice(i, i + 400).forEach(op => op(batch));
          await batch.commit().catch(err => handleFirestoreError(err, OperationType.WRITE, `users/${uid}/transactions`));
        }
      });
    } catch (err) {
      // Khôi phục ảnh chụp trước khi đồng bộ
      dataRef.current = snapshot;
      setData(snapshot);
      throw err;
    }
  };

  // Savings deposits
  const addDeposit = (dep: Omit<SavingsDeposit, 'id'>, sourceAccountId?: string) => {
    const newDep: SavingsDeposit = {
      ...dep,
      id: 'dep_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    };

    const prevSnap = dataRef.current;
    const sourceAcc = sourceAccountId
      ? prevSnap.accts.find(a => a.id === sourceAccountId)
      : undefined;
    const newTx: Transaction | null = sourceAccountId
      ? {
          id: 'tx_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          type: 'out',
          cat: 'tiet_kiem',
          amount: dep.amount,
          date: dep.startDate || getTodayDateString(),
          note: `Gửi sổ tiết kiệm ${dep.bank} (Kỳ hạn ${formatDepositTerm(dep)} - ${dep.interestRate}%/năm)`,
          accountId: sourceAccountId,
          createdAt: Date.now(),
        }
      : null;

    setData(prev => {
      let nextAccts = [...prev.accts];
      let nextRecords = [...prev.records];
      if (sourceAccountId) {
        nextAccts = nextAccts.map(a =>
          a.id === sourceAccountId ? { ...a, balance: a.balance - dep.amount } : a
        );
        if (newTx) nextRecords = [newTx, ...nextRecords];
      }
      return {
        ...prev,
        deps: [...prev.deps, newDep],
        accts: nextAccts,
        records: nextRecords,
      };
    });

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const depId = sanitizeId(newDep.id);
      batch.set(doc(db, 'users', uid, 'deposits', depId), toFirestoreDeposit(newDep, uid, true));
      if (sourceAccountId && sourceAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(sourceAccountId)), {
          balance: increment(-dep.amount),
          updatedAt: serverTimestamp(),
        });
      }
      if (newTx) {
        batch.set(
          doc(db, 'users', uid, 'transactions', sanitizeId(newTx.id)),
          toFirestoreTransaction(newTx, uid, true)
        );
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/deposits/${depId}`)
      );
    });
  };

  const updateDeposit = (id: string, updates: Partial<SavingsDeposit>) => {
    const oldDep = dataRef.current.deps.find(d => d.id === id);
    if (!oldDep) return;
    const merged = { ...oldDep, ...updates };

    setData(prev => ({
      ...prev,
      deps: prev.deps.map(d => (d.id === id ? merged : d)),
    }));

    if (oldDep.closed) return;

    runCloudWrite(async uid => {
      const depId = sanitizeId(id);
      await updateDoc(
        doc(db, 'users', uid, 'deposits', depId),
        toFirestoreDeposit(merged, uid, false)
      ).catch(err =>
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/deposits/${depId}`)
      );
    });
  };

  const deleteDeposit = (id: string) => {
    setData(prev => ({
      ...prev,
      deps: prev.deps.filter(d => d.id !== id),
    }));

    runCloudWrite(async uid => {
      const depId = sanitizeId(id);
      await deleteDoc(doc(db, 'users', uid, 'deposits', depId)).catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/deposits/${depId}`)
      );
    });
  };

  const closeDeposit = (id: string, intoAccountId?: string) => {
    const prevSnap = dataRef.current;
    const dep = prevSnap.deps.find(d => d.id === id);
    if (!dep || dep.closed) return;

    const targetAcc = intoAccountId ? prevSnap.accts.find(a => a.id === intoAccountId) : undefined;

    setData(prev => {
      let nextAccts = [...prev.accts];
      if (intoAccountId) {
        nextAccts = nextAccts.map(a =>
          a.id === intoAccountId ? { ...a, balance: a.balance + dep.amount } : a
        );
      }
      return {
        ...prev,
        deps: prev.deps.map(d => (d.id === id ? { ...d, closed: true } : d)),
        accts: nextAccts,
      };
    });

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const depId = sanitizeId(id);
      batch.update(doc(db, 'users', uid, 'deposits', depId), {
        closed: true,
        updatedAt: serverTimestamp(),
      });
      if (intoAccountId && targetAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(intoAccountId)), {
          balance: increment(dep.amount),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/deposits/${depId}`)
      );
    });
  };

  const withdrawPartialDeposit = (
    id: string,
    withdrawAmount: number,
    destAccountId: string,
    note?: string
  ) => {
    if (withdrawAmount <= 0) return;
    const prevSnap = dataRef.current;
    const dep = prevSnap.deps.find(d => d.id === id);
    if (!dep || dep.closed || withdrawAmount > dep.amount) return;

    const remainingPrincipal = dep.amount - withdrawAmount;
    const nextClosed = remainingPrincipal <= 0 ? true : Boolean(dep.closed);
    const destAcc = prevSnap.accts.find(a => a.id === destAccountId);

    const tx: Transaction = {
      id: 'tx_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      type: 'in',
      cat: 'tiet_kiem',
      amount: withdrawAmount,
      date: getTodayDateString(),
      note: note || `Rút một phần gốc sổ tiết kiệm ${dep.bank}`,
      accountId: destAccountId,
      createdAt: Date.now(),
    };

    setData(prev => ({
      ...prev,
      deps: prev.deps.map(d =>
        d.id === id ? { ...d, amount: remainingPrincipal, closed: nextClosed } : d
      ),
      accts: prev.accts.map(a =>
        a.id === destAccountId ? { ...a, balance: a.balance + withdrawAmount } : a
      ),
      records: [tx, ...prev.records],
    }));

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const depId = sanitizeId(id);
      batch.update(doc(db, 'users', uid, 'deposits', depId), {
        amount: remainingPrincipal,
        closed: nextClosed,
        updatedAt: serverTimestamp(),
      });
      if (destAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(destAccountId)), {
          balance: increment(withdrawAmount),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(
        doc(db, 'users', uid, 'transactions', sanitizeId(tx.id)),
        toFirestoreTransaction(tx, uid, true)
      );
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/deposits/${depId}`)
      );
    });
  };

  const settleFullDeposit = (id: string, destAccountId: string, interestAmount: number = 0) => {
    const prevSnap = dataRef.current;
    const dep = prevSnap.deps.find(d => d.id === id);
    if (!dep || dep.closed) return;

    const totalReturn = dep.amount + interestAmount;
    const destAcc = prevSnap.accts.find(a => a.id === destAccountId);

    const txPrincipal: Transaction = {
      id: 'tx_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      type: 'in',
      cat: 'tiet_kiem',
      amount: dep.amount,
      date: getTodayDateString(),
      note: `Tất toán tiền gốc sổ tiết kiệm ${dep.bank}`,
      accountId: destAccountId,
      createdAt: Date.now(),
    };

    const newRecords: Transaction[] = [txPrincipal];
    if (interestAmount > 0) {
      newRecords.push({
        id: 'tx_' + (Date.now() + 1).toString(36) + Math.random().toString(36).slice(2, 6),
        type: 'in',
        cat: 'loi_dau_tu',
        amount: interestAmount,
        date: getTodayDateString(),
        note: `Tiền lãi tất toán sổ tiết kiệm ${dep.bank}`,
        accountId: destAccountId,
        createdAt: Date.now() + 1,
      });
    }

    setData(prev => ({
      ...prev,
      deps: prev.deps.map(d => (d.id === id ? { ...d, closed: true } : d)),
      accts: prev.accts.map(a =>
        a.id === destAccountId ? { ...a, balance: a.balance + totalReturn } : a
      ),
      records: [...newRecords, ...prev.records],
    }));

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const depId = sanitizeId(id);
      batch.update(doc(db, 'users', uid, 'deposits', depId), {
        closed: true,
        updatedAt: serverTimestamp(),
      });
      if (destAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(destAccountId)), {
          balance: increment(totalReturn),
          updatedAt: serverTimestamp(),
        });
      }
      newRecords.forEach(r => {
        batch.set(
          doc(db, 'users', uid, 'transactions', sanitizeId(r.id)),
          toFirestoreTransaction(r, uid, true)
        );
      });
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/deposits/${depId}`)
      );
    });
  };

  // Investments
  const addHolding = (h: Omit<InvestmentHolding, 'id'>, sourceAccountId?: string) => {
    const newH: InvestmentHolding = {
      ...h,
      id: 'inv_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    };

    const prevSnap = dataRef.current;
    const totalCost = Math.round(h.quantity * h.buyPrice);
    const sourceAcc = sourceAccountId
      ? prevSnap.accts.find(a => a.id === sourceAccountId)
      : undefined;

    const newTx: Transaction | null = sourceAccountId
      ? {
          id: 'tx_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          type: 'out',
          cat: 'tiet_kiem',
          amount: totalCost,
          date: getTodayDateString(),
          note: `Mua đầu tư: ${h.name || h.code} (${h.quantity} x ${formatVND(h.buyPrice)})`,
          accountId: sourceAccountId,
          createdAt: Date.now(),
        }
      : null;

    setData(prev => {
      let nextAccts = [...prev.accts];
      let nextRecords = [...prev.records];
      if (sourceAccountId) {
        nextAccts = nextAccts.map(a =>
          a.id === sourceAccountId ? { ...a, balance: a.balance - totalCost } : a
        );
        if (newTx) nextRecords = [newTx, ...nextRecords];
      }
      return {
        ...prev,
        holds: [...prev.holds, newH],
        accts: nextAccts,
        records: nextRecords,
      };
    });

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const holdId = sanitizeId(newH.id);
      batch.set(doc(db, 'users', uid, 'holdings', holdId), toFirestoreHolding(newH, uid, true));
      if (sourceAccountId && sourceAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(sourceAccountId)), {
          balance: increment(-totalCost),
          updatedAt: serverTimestamp(),
        });
      }
      if (newTx) {
        batch.set(
          doc(db, 'users', uid, 'transactions', sanitizeId(newTx.id)),
          toFirestoreTransaction(newTx, uid, true)
        );
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/holdings/${holdId}`)
      );
    });
  };

  const updateHolding = (id: string, updates: Partial<InvestmentHolding>) => {
    const oldH = dataRef.current.holds.find(h => h.id === id);
    if (!oldH) return;
    const merged = { ...oldH, ...updates };

    setData(prev => ({
      ...prev,
      holds: prev.holds.map(h => (h.id === id ? merged : h)),
    }));

    runCloudWrite(async uid => {
      const holdId = sanitizeId(id);
      await updateDoc(
        doc(db, 'users', uid, 'holdings', holdId),
        toFirestoreHolding(merged, uid, false)
      ).catch(err =>
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/holdings/${holdId}`)
      );
    });
  };

  const deleteHolding = (id: string) => {
    setData(prev => ({
      ...prev,
      holds: prev.holds.filter(h => h.id !== id),
    }));

    runCloudWrite(async uid => {
      const holdId = sanitizeId(id);
      await deleteDoc(doc(db, 'users', uid, 'holdings', holdId)).catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/holdings/${holdId}`)
      );
    });
  };

  const updateHoldingsPrices = (updates: { id: string; currentPrice: number }[]) => {
    setData(prev => {
      const priceMap = new Map(updates.map(u => [u.id, u.currentPrice]));
      const nextHolds = prev.holds.map(h =>
        priceMap.has(h.id) ? { ...h, currentPrice: priceMap.get(h.id)! } : h
      );
      const next = { ...prev, holds: nextHolds };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch (e) {
        console.error(e);
      }
      return next;
    });

    if (updates.length > 0) {
      runCloudWrite(async uid => {
        const batch = writeBatch(db);
        updates.forEach(u => {
          batch.update(doc(db, 'users', uid, 'holdings', sanitizeId(u.id)), {
            currentPrice: Math.max(0, Number(u.currentPrice) || 0),
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit().catch(err =>
          handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/holdings`)
        );
      });
    }
  };

  // Credit cards
  const addCreditCard = (card: Omit<CreditCard, 'id'>) => {
    const newCard: CreditCard = {
      ...card,
      id: 'card_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    };
    setData(prev => ({ ...prev, cards: [...prev.cards, newCard] }));

    runCloudWrite(async uid => {
      const cardId = sanitizeId(newCard.id);
      await setDoc(doc(db, 'users', uid, 'cards', cardId), toFirestoreCard(newCard, uid, true)).catch(
        err => handleFirestoreError(err, OperationType.CREATE, `users/${uid}/cards/${cardId}`)
      );
    });
    return newCard;
  };

  const updateCreditCard = (id: string, updates: Partial<CreditCard>) => {
    const oldCard = dataRef.current.cards.find(c => c.id === id);
    if (!oldCard) return;
    const merged = { ...oldCard, ...updates };
    dataRef.current = { ...dataRef.current, cards: dataRef.current.cards.map(c => (c.id === id ? merged : c)) };

    setData(prev => ({
      ...prev,
      cards: prev.cards.map(c => (c.id === id ? merged : c)),
    }));

    runCloudWrite(async uid => {
      const cardId = sanitizeId(id);
      await updateDoc(
        doc(db, 'users', uid, 'cards', cardId),
        toFirestoreCard(merged, uid, false)
      ).catch(err => handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/cards/${cardId}`));
    });
  };

  const deleteCreditCard = (id: string) => {
    setData(prev => ({
      ...prev,
      cards: prev.cards.filter(c => c.id !== id),
    }));

    runCloudWrite(async uid => {
      const cardId = sanitizeId(id);
      await deleteDoc(doc(db, 'users', uid, 'cards', cardId)).catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/cards/${cardId}`)
      );
    });
  };

  const payCreditCard = (cardId: string, fromAccountId: string, amount: number, note?: string) => {
    if (amount <= 0) return;
    const prevSnap = dataRef.current;
    const card = prevSnap.cards.find(c => c.id === cardId);
    if (!card) return;

    const todayStr = getTodayDateString();
    const latestStmtDate = getLatestStatementDate(card.statementDay, todayStr);
    const isCurrentCycle = card.lastStatementDate === latestStmtDate && card.statementBalance !== undefined;
    const cycleStatementBalance = isCurrentCycle
      ? Math.max(0, Number(card.statementBalance) || 0)
      : computeStatementSnapshot(card, prevSnap.records, latestStmtDate, todayStr);
    const prevPaidAmount = isCurrentCycle ? Math.max(0, Number(card.statementPaidAmount) || 0) : 0;
    const nextPaidAmount = prevPaidAmount + amount;

    const fromAcc = prevSnap.accts.find(a => a.id === fromAccountId);
    const newCardBalance = Math.max(0, card.currentBalance - amount);

    const payTx: Transaction = {
      id: 'tx_pay_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      type: 'out',
      cat: 'tra_no',
      amount,
      date: todayStr,
      // Luôn kèm tên thẻ trong ghi chú để xuất Excel/đối soát theo thẻ nhận ra khoản trả nợ này
      note: (() => {
        const n = note?.trim();
        if (!n) return `Thanh toán sao kê thẻ ${card.name}`;
        const squash = (x: string) => x.toLowerCase().replace(/\s+/g, '');
        return squash(n).includes(squash(card.name)) ? n : `${n} – thẻ ${card.name}`;
      })(),
      accountId: fromAccountId,
      createdAt: Date.now(),
      // Trả nợ thẻ: khoản chi đã tính lúc quẹt thẻ → không cộng trùng vào báo cáo
      excludeFromReport: true,
    };

    setData(prev => ({
      ...prev,
      cards: prev.cards.map(c =>
        c.id === cardId
          ? {
              ...c,
              currentBalance: newCardBalance,
              statementBalance: cycleStatementBalance,
              statementPaidAmount: nextPaidAmount,
              lastStatementDate: latestStmtDate,
            }
          : c
      ),
      accts: prev.accts.map(a =>
        a.id === fromAccountId ? { ...a, balance: a.balance - amount } : a
      ),
      records: [payTx, ...prev.records],
    }));

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const cid = sanitizeId(cardId);
      batch.update(doc(db, 'users', uid, 'cards', cid), {
        currentBalance: newCardBalance,
        statementBalance: cycleStatementBalance,
        statementPaidAmount: nextPaidAmount,
        lastStatementDate: latestStmtDate,
        updatedAt: serverTimestamp(),
      });
      if (fromAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(fromAccountId)), {
          balance: increment(-amount),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(
        doc(db, 'users', uid, 'transactions', sanitizeId(payTx.id)),
        toFirestoreTransaction(payTx, uid, true)
      );
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/cards/${cid}`)
      );
    });
  };

  const reconcileCardStatement = (
    cardId: string,
    actualStatement: number,
    overrides?: StatementOverrides
  ): number => {
    const prevSnap = dataRef.current;
    const card = prevSnap.cards.find(c => c.id === cardId);
    if (!card || !Number.isFinite(actualStatement) || actualStatement < 0) return 0;

    const todayStr = getTodayDateString();
    const summary = getCardStatementSummary(card, prevSnap.records, todayStr, overrides);
    const latestStmtDate = summary.latestStatementDate;
    const diff = Math.round(actualStatement - summary.statementBalance);
    const newCardBalance = Math.max(0, card.currentBalance + diff);

    const adjTx: Transaction | null =
      diff !== 0
        ? {
            id: 'tx_adj_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
            type: diff > 0 ? 'out' : 'in',
            cat: diff > 0 ? 'phi_chuyen_khoan' : 'hoan_tien',
            amount: Math.abs(diff),
            // Thuộc kỳ sao kê vừa chốt → ghi đúng ngày chốt để số chốt (tính từ sổ) khớp ngân hàng
            date: latestStmtDate,
            note:
              diff > 0
                ? `Điều chỉnh sao kê ${card.name}: phí/lãi ngân hàng`
                : `Điều chỉnh sao kê ${card.name}: hoàn tiền`,
            accountId: cardId,
            // Hoàn tiền không phải thu nhập mới → không tính vào báo cáo
            excludeFromReport: diff < 0 ? true : undefined,
            createdAt: Date.now(),
          }
        : null;

    setData(prev => ({
      ...prev,
      cards: prev.cards.map(c =>
        c.id === cardId
          ? {
              ...c,
              currentBalance: newCardBalance,
              statementBalance: Math.max(0, Math.round(actualStatement)),
              statementPaidAmount: summary.hasRecordedStatement ? c.statementPaidAmount : 0,
              lastStatementDate: latestStmtDate,
            }
          : c
      ),
      records: adjTx ? [adjTx, ...prev.records] : prev.records,
    }));

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const cid = sanitizeId(cardId);
      batch.update(doc(db, 'users', uid, 'cards', cid), {
        currentBalance: newCardBalance,
        statementBalance: Math.max(0, Math.round(actualStatement)),
        statementPaidAmount: summary.hasRecordedStatement
          ? Math.max(0, Number(card.statementPaidAmount) || 0)
          : 0,
        lastStatementDate: latestStmtDate,
        updatedAt: serverTimestamp(),
      });
      if (adjTx) {
        batch.set(
          doc(db, 'users', uid, 'transactions', sanitizeId(adjTx.id)),
          toFirestoreTransaction(adjTx, uid, true)
        );
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/cards/${cid}`)
      );
    });

    return diff;
  };

  // Debts
  const addDebt = (debt: Omit<DebtItem, 'id'>, sourceAccountId?: string) => {
    const newDebt: DebtItem = {
      ...debt,
      id: 'debt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    };

    const prevSnap = dataRef.current;
    const sourceAcc =
      debt.dir === 'lend' && sourceAccountId
        ? prevSnap.accts.find(a => a.id === sourceAccountId)
        : undefined;

    const newTx: Transaction | null =
      debt.dir === 'lend' && sourceAccountId
        ? {
            id: 'tx_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            type: 'out',
            cat: 'cho_vay',
            amount: debt.amount,
            date: getTodayDateString(),
            note: `Cho vay: ${debt.targetName} (${debt.name})`,
            accountId: sourceAccountId,
            createdAt: Date.now(),
          }
        : null;

    setData(prev => {
      let nextAccts = [...prev.accts];
      let nextRecords = [...prev.records];
      if (debt.dir === 'lend' && sourceAccountId) {
        nextAccts = nextAccts.map(a =>
          a.id === sourceAccountId ? { ...a, balance: a.balance - debt.amount } : a
        );
        if (newTx) nextRecords = [newTx, ...nextRecords];
      }
      return {
        ...prev,
        debts: [...prev.debts, newDebt],
        accts: nextAccts,
        records: nextRecords,
      };
    });

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const did = sanitizeId(newDebt.id);
      batch.set(doc(db, 'users', uid, 'debts', did), toFirestoreDebt(newDebt, uid, true));
      if (sourceAccountId && sourceAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(sourceAccountId)), {
          balance: increment(-debt.amount),
          updatedAt: serverTimestamp(),
        });
      }
      if (newTx) {
        batch.set(
          doc(db, 'users', uid, 'transactions', sanitizeId(newTx.id)),
          toFirestoreTransaction(newTx, uid, true)
        );
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/debts/${did}`)
      );
    });
  };

  const updateDebt = (id: string, updates: Partial<DebtItem>) => {
    const oldDebt = dataRef.current.debts.find(d => d.id === id);
    if (!oldDebt) return;
    const merged = { ...oldDebt, ...updates };

    setData(prev => ({
      ...prev,
      debts: prev.debts.map(d => (d.id === id ? merged : d)),
    }));

    if (oldDebt.closed) return;

    runCloudWrite(async uid => {
      const did = sanitizeId(id);
      await updateDoc(doc(db, 'users', uid, 'debts', did), toFirestoreDebt(merged, uid, false)).catch(
        err => handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/debts/${did}`)
      );
    });
  };

  const deleteDebt = (id: string) => {
    setData(prev => ({
      ...prev,
      debts: prev.debts.filter(d => d.id !== id),
    }));

    runCloudWrite(async uid => {
      const did = sanitizeId(id);
      await deleteDoc(doc(db, 'users', uid, 'debts', did)).catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/debts/${did}`)
      );
    });
  };

  const recordDebtPayment = (debtId: string, amount: number, accountId?: string) => {
    if (amount <= 0) return;
    const prevSnap = dataRef.current;
    const debt = prevSnap.debts.find(d => d.id === debtId);
    if (!debt || debt.closed) return;

    const newPaid = (debt.paidAmount || 0) + amount;
    const isClosed = newPaid >= debt.amount;
    const isLend = debt.dir === 'lend';
    const targetAcc = accountId ? prevSnap.accts.find(a => a.id === accountId) : undefined;

    const payTx: Transaction | null = accountId
      ? {
          id: 'tx_debt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          type: isLend ? 'in' : 'out',
          // Thu hồi tiền cho vay / trả nợ gốc: chỉ là dòng tiền, không phải thu nhập hay chi tiêu
          cat: isLend ? 'thu_no' : 'tra_no',
          amount,
          date: getTodayDateString(),
          note: isLend ? `Thu hồi nợ từ ${debt.targetName}` : `Trả nợ cho ${debt.targetName}`,
          accountId,
          createdAt: Date.now(),
          excludeFromReport: true,
        }
      : null;

    setData(prev => {
      let nextAccts = [...prev.accts];
      let nextRecords = [...prev.records];
      if (accountId) {
        nextAccts = nextAccts.map(a =>
          a.id === accountId ? { ...a, balance: a.balance + (isLend ? amount : -amount) } : a
        );
        if (payTx) nextRecords = [payTx, ...nextRecords];
      }
      return {
        ...prev,
        debts: prev.debts.map(d =>
          d.id === debtId ? { ...d, paidAmount: newPaid, closed: isClosed } : d
        ),
        accts: nextAccts,
        records: nextRecords,
      };
    });

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const did = sanitizeId(debtId);
      batch.update(doc(db, 'users', uid, 'debts', did), {
        paidAmount: newPaid,
        closed: isClosed,
        updatedAt: serverTimestamp(),
      });
      if (accountId && targetAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(accountId)), {
          balance: increment(isLend ? amount : -amount),
          updatedAt: serverTimestamp(),
        });
      }
      if (payTx) {
        batch.set(
          doc(db, 'users', uid, 'transactions', sanitizeId(payTx.id)),
          toFirestoreTransaction(payTx, uid, true)
        );
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/debts/${did}`)
      );
    });
  };

  // Goals
  const addGoal = (goal: Omit<SavingsGoal, 'id'>) => {
    const newGoal: SavingsGoal = {
      ...goal,
      id: 'goal_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    };
    setData(prev => ({ ...prev, goals: [...prev.goals, newGoal] }));

    runCloudWrite(async uid => {
      const gid = sanitizeId(newGoal.id);
      await setDoc(doc(db, 'users', uid, 'goals', gid), toFirestoreGoal(newGoal, uid, true)).catch(
        err => handleFirestoreError(err, OperationType.CREATE, `users/${uid}/goals/${gid}`)
      );
    });
  };

  const updateGoal = (id: string, updates: Partial<SavingsGoal>) => {
    const oldGoal = dataRef.current.goals.find(g => g.id === id);
    if (!oldGoal) return;
    const merged = { ...oldGoal, ...updates };

    setData(prev => ({
      ...prev,
      goals: prev.goals.map(g => (g.id === id ? merged : g)),
    }));

    runCloudWrite(async uid => {
      const gid = sanitizeId(id);
      await updateDoc(doc(db, 'users', uid, 'goals', gid), toFirestoreGoal(merged, uid, false)).catch(
        err => handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/goals/${gid}`)
      );
    });
  };

  const deleteGoal = (id: string) => {
    setData(prev => ({
      ...prev,
      goals: prev.goals.filter(g => g.id !== id),
    }));

    runCloudWrite(async uid => {
      const gid = sanitizeId(id);
      await deleteDoc(doc(db, 'users', uid, 'goals', gid)).catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/goals/${gid}`)
      );
    });
  };

  const contributeGoal = (goalId: string, amount: number, accountId?: string, note?: string) => {
    if (amount <= 0) return;
    const prevSnap = dataRef.current;
    const goal = prevSnap.goals.find(g => g.id === goalId);
    if (!goal) return;

    const newCurrentAmount = goal.currentAmount + amount;
    const targetAcc = accountId ? prevSnap.accts.find(a => a.id === accountId) : undefined;
    const newTx: Transaction | null = accountId
      ? {
          id: 'tx_goal_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          type: 'out',
          cat: 'tiet_kiem',
          amount,
          date: getTodayDateString(),
          note: note || `Góp mục tiêu: ${goal.title}`,
          accountId,
          createdAt: Date.now(),
        }
      : null;

    setData(prev => {
      let nextAccts = [...prev.accts];
      let nextRecords = [...prev.records];
      if (accountId) {
        nextAccts = nextAccts.map(a =>
          a.id === accountId ? { ...a, balance: a.balance - amount } : a
        );
        if (newTx) nextRecords = [newTx, ...nextRecords];
      }
      return {
        ...prev,
        goals: prev.goals.map(g =>
          g.id === goalId ? { ...g, currentAmount: newCurrentAmount } : g
        ),
        accts: nextAccts,
        records: nextRecords,
      };
    });

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      const gid = sanitizeId(goalId);
      batch.update(doc(db, 'users', uid, 'goals', gid), {
        currentAmount: newCurrentAmount,
        updatedAt: serverTimestamp(),
      });
      if (accountId && targetAcc) {
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(accountId)), {
          balance: increment(-amount),
          updatedAt: serverTimestamp(),
        });
      }
      if (newTx) {
        batch.set(
          doc(db, 'users', uid, 'transactions', sanitizeId(newTx.id)),
          toFirestoreTransaction(newTx, uid, true)
        );
      }
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/goals/${gid}`)
      );
    });
  };

  // Recurring
  const addRecurring = (rec: Omit<RecurringItem, 'id'>): RecurringItem => {
    const newRec: RecurringItem = {
      ...rec,
      id: 'rec_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    };
    setData(prev => ({ ...prev, recs: [...prev.recs, newRec] }));

    runCloudWrite(async uid => {
      const rid = sanitizeId(newRec.id);
      await setDoc(
        doc(db, 'users', uid, 'recurrings', rid),
        toFirestoreRecurring(newRec, uid, true)
      ).catch(err => handleFirestoreError(err, OperationType.CREATE, `users/${uid}/recurrings/${rid}`));
    });
    return newRec;
  };

  const updateRecurring = (id: string, updates: Partial<RecurringItem>) => {
    const oldRec = dataRef.current.recs.find(r => r.id === id);
    if (!oldRec) return;
    const merged = { ...oldRec, ...updates };

    setData(prev => ({
      ...prev,
      recs: prev.recs.map(r => (r.id === id ? merged : r)),
    }));

    runCloudWrite(async uid => {
      const rid = sanitizeId(id);
      await updateDoc(
        doc(db, 'users', uid, 'recurrings', rid),
        toFirestoreRecurring(merged, uid, false)
      ).catch(err =>
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/recurrings/${rid}`)
      );
    });
  };

  const deleteRecurring = (id: string) => {
    setData(prev => ({
      ...prev,
      recs: prev.recs.filter(r => r.id !== id),
    }));

    runCloudWrite(async uid => {
      const rid = sanitizeId(id);
      await deleteDoc(doc(db, 'users', uid, 'recurrings', rid)).catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/recurrings/${rid}`)
      );
    });
  };

  const postRecurring: FinanceContextType['postRecurring'] = (options = {}) => {
    const todayStr = options.todayStr || getTodayDateString();
    const monthKey = todayStr.slice(0, 7);
    const snap = dataRef.current;
    const existingIds = new Set(snap.records.map(r => r.id));

    const due = snap.recs.filter(rec => {
      if (rec.cycle && rec.cycle !== 'monthly') return false;
      if (!(rec.amount > 0)) return false;
      if (existingIds.has(recurringTxId(rec.id, monthKey))) return false; // đã có giao dịch tháng này
      if (options.recIds) return options.recIds.includes(rec.id) && Boolean(options.force);
      if (findManualPayment(rec, monthKey, snap.records)) return false; // bạn đã tự ghi khoản trả tháng này
      if (rec.autoRecord === false) return false; // đang tạm dừng
      if ((rec.lastRecorded || '').slice(0, 7) >= monthKey) return false; // đã đánh dấu ghi tháng này
      return recurringDueDate(rec.dayOfMonth, monthKey) <= todayStr;
    });
    if (due.length === 0) return [];

    const now = Date.now();
    const newTxs: Transaction[] = due.flatMap((rec, i) => {
      const dueDate = recurringDueDate(rec.dayOfMonth, monthKey);
      const base: Transaction = {
        id: recurringTxId(rec.id, monthKey),
        type: rec.type,
        cat: rec.cat,
        amount: rec.amount,
        date: dueDate <= todayStr ? dueDate : todayStr,
        note: rec.name,
        accountId: rec.accountId,
        createdAt: now + i * 2,
      };
      // Khoản ngoại tệ: tách 2 dòng như sao kê ngân hàng — gốc quy đổi + phí giao dịch ngoại tệ (tạm tính)
      const fx = rec.type === 'out' ? getRecurringFx(rec.id) : undefined;
      if (!fx) return [base];
      const { baseVnd, fxFeeVnd } = computeFx(fx.amountUsd, fx.exchangeRate, fx.fxFeeRate);
      if (!(baseVnd > 0)) return [base];
      const mm = `T${monthKey.slice(5, 7)}`;
      const out: Transaction[] = [
        { ...base, amount: baseVnd, note: `${rec.name} (-${fmtUsd(fx.amountUsd)} USD, tạm tính ~${fmtRate(fx.exchangeRate)}đ/USD)` },
      ];
      if (fxFeeVnd > 0)
        out.push({
          ...base,
          id: `${base.id}_fx`,
          amount: fxFeeVnd,
          note: `Phí Giao Dịch Ngoại Tệ (${fmtPct(fx.fxFeeRate)} tạm tính - ${rec.name} ${mm})`,
          createdAt: (base.createdAt || now) + 1,
        });
      return out;
    });

    const accts = new Map(snap.accts.map(a => [a.id, { ...a }]));
    const cards = new Map(snap.cards.map(c => [c.id, { ...c }]));
    const touchedAcc = new Set<string>();
    const touchedCard = new Set<string>();
    newTxs.forEach(tx => {
      if (!tx.accountId || !countsForBalance(tx.accountId, tx.date, tx.createdAt)) return;
      const a = accts.get(tx.accountId);
      if (a) {
        a.balance += tx.type !== 'out' ? tx.amount : -tx.amount;
        touchedAcc.add(a.id);
        return;
      }
      const c = cards.get(tx.accountId);
      if (c) {
        c.currentBalance = Math.max(0, c.currentBalance + (tx.type === 'out' ? tx.amount : -tx.amount));
        touchedCard.add(c.id);
      }
    });
    const dueIds = new Set(due.map(r => r.id));

    setData(prev => {
      const prevIds = new Set(prev.records.map(r => r.id));
      const fresh = newTxs.filter(t => !prevIds.has(t.id));
      if (fresh.length === 0) return prev;
      return {
        ...prev,
        records: [...fresh, ...prev.records].sort((a, b) => {
          const d = (b.date || '').localeCompare(a.date || '');
          return d !== 0 ? d : (b.createdAt || 0) - (a.createdAt || 0);
        }),
        accts: prev.accts.map(a => (touchedAcc.has(a.id) ? accts.get(a.id)! : a)),
        cards: prev.cards.map(c => (touchedCard.has(c.id) ? cards.get(c.id)! : c)),
        recs: prev.recs.map(r => (dueIds.has(r.id) ? { ...r, lastRecorded: monthKey } : r)),
      };
    });

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      newTxs.forEach(tx =>
        batch.set(doc(db, 'users', uid, 'transactions', sanitizeId(tx.id)), toFirestoreTransaction(tx, uid, true))
      );
      touchedAcc.forEach(id =>
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(id)), {
          balance: balanceInc(accts.get(id)!.balance, snap.accts.find(a => a.id === id)?.balance),
          updatedAt: serverTimestamp(),
        })
      );
      touchedCard.forEach(id =>
        batch.update(doc(db, 'users', uid, 'cards', sanitizeId(id)), {
          currentBalance: cards.get(id)!.currentBalance,
          updatedAt: serverTimestamp(),
        })
      );
      due.forEach(rec =>
        batch.update(doc(db, 'users', uid, 'recurrings', sanitizeId(rec.id)), {
          lastRecorded: monthKey,
          updatedAt: serverTimestamp(),
        })
      );
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.WRITE, `users/${uid}/recurrings`)
      );
    });

    return due.map(rec => ({
      recId: rec.id,
      txId: recurringTxId(rec.id, monthKey),
      name: rec.name,
      amount: rec.amount,
      sourceName:
        snap.cards.find(c => c.id === rec.accountId)?.name ||
        snap.accts.find(a => a.id === rec.accountId)?.name ||
        '',
    }));
  };

  const recordRecurringNow = (recId: string) => {
    postRecurring({ recIds: [recId], force: true });
  };

  // Settings
  const updateSettings = (updates: Partial<AppSettings>) => {
    const nextSettings: AppSettings = { ...dataRef.current.settings, ...updates };
    // Cập nhật ngay bản tham chiếu để nhiều lần gọi liên tiếp không đè lên nhau
    dataRef.current = { ...dataRef.current, settings: nextSettings };
    setData(prev => ({
      ...prev,
      settings: nextSettings,
    }));

    runCloudWrite(async uid => {
      await updateDoc(
        doc(db, 'users', uid, 'settings', 'main'),
        toFirestoreSettings(nextSettings, uid, false)
      ).catch(err =>
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/settings/main`)
      );
    });
  };

  const togglePrivacyMask = () => {
    updateSettings({ privacyMask: !dataRef.current.settings.privacyMask });
  };

  // Backup & Restore
  const exportBackupJSON = () => {
    try {
      const jsonStr = JSON.stringify(dataRef.current, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.href = url;
      a.download = `sothuchi_backup_${timestamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('Failed to export backup JSON:', e);
    }
  };

  const importBackupJSON = (jsonString: string): boolean => {
    try {
      const parsed = JSON.parse(jsonString);
      if (!parsed || typeof parsed !== 'object') return false;

      const validData: StorageData = {
        records: Array.isArray(parsed.records) ? parsed.records : [],
        settings: { ...getInitialDemoData().settings, ...(parsed.settings || {}) },
        advice: parsed.advice || {},
        assets: Array.isArray(parsed.assets) ? parsed.assets : [],
        debts: Array.isArray(parsed.debts) ? parsed.debts : [],
        goals: Array.isArray(parsed.goals) ? parsed.goals : [],
        recs: Array.isArray(parsed.recs) ? parsed.recs : [],
        cards: Array.isArray(parsed.cards) ? parsed.cards : [],
        accts: Array.isArray(parsed.accts) ? parsed.accts : [],
        xfers: Array.isArray(parsed.xfers) ? parsed.xfers : [],
        deps: Array.isArray(parsed.deps) ? parsed.deps : [],
        holds: Array.isArray(parsed.holds) ? parsed.holds : [],
        nws: parsed.nws || {},
        customCategories: Array.isArray(parsed.customCategories) ? parsed.customCategories : [],
      };

      setData(validData);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(validData));

      if (activeUidRef.current) {
        runCloudWrite(async uid => {
          await uploadLocalLedgerToCloud(uid, validData);
        });
      }
      return true;
    } catch (e) {
      console.error('Invalid backup file JSON:', e);
      return false;
    }
  };

  const resetToSampleData = () => {
    const fresh = getInitialDemoData();
    setData(fresh);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
  };

  const clearAllAssets = () => {
    const snap = dataRef.current;
    const next: StorageData = {
      ...snap,
      deps: [],
      holds: [],
      cards: [],
      debts: [],
      goals: [],
      recs: [],
      accts: snap.accts.map(a => ({ ...a, balance: 0 })),
    };

    setData(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (e) {
      console.error('Error saving cleared assets:', e);
    }

    runCloudWrite(async uid => {
      const batch = writeBatch(db);
      snap.deps.forEach(d => batch.delete(doc(db, 'users', uid, 'deposits', sanitizeId(d.id))));
      snap.holds.forEach(h => batch.delete(doc(db, 'users', uid, 'holdings', sanitizeId(h.id))));
      snap.cards.forEach(c => batch.delete(doc(db, 'users', uid, 'cards', sanitizeId(c.id))));
      snap.debts.forEach(d => batch.delete(doc(db, 'users', uid, 'debts', sanitizeId(d.id))));
      snap.goals.forEach(g => batch.delete(doc(db, 'users', uid, 'goals', sanitizeId(g.id))));
      snap.recs.forEach(r => batch.delete(doc(db, 'users', uid, 'recurrings', sanitizeId(r.id))));
      snap.accts.forEach(a =>
        batch.update(doc(db, 'users', uid, 'accounts', sanitizeId(a.id)), {
          balance: 0,
          updatedAt: serverTimestamp(),
        })
      );
      await batch.commit().catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}`)
      );
    });
  };

  // Custom category actions
  const addCustomCategory = (
    cat: Omit<CustomCategory, 'key'> & { key?: string }
  ): CustomCategory => {
    const cleanKey = sanitizeId(
      cat.key || 'cat_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
    );
    const newCat: CustomCategory = {
      ...cat,
      key: cleanKey,
      shortName: cat.shortName || cat.name,
      createdAt: Date.now(),
    };

    setData(prev => ({
      ...prev,
      customCategories: [...(prev.customCategories || []), newCat],
    }));

    runCloudWrite(async uid => {
      await setDoc(
        doc(db, 'users', uid, 'customCategories', cleanKey),
        toFirestoreCustomCategory(newCat, uid, true)
      ).catch(err =>
        handleFirestoreError(err, OperationType.CREATE, `users/${uid}/customCategories/${cleanKey}`)
      );
    });

    return newCat;
  };

  const deleteCustomCategory = (key: string) => {
    setData(prev => ({
      ...prev,
      customCategories: (prev.customCategories || []).filter(c => c.key !== key),
    }));

    runCloudWrite(async uid => {
      const catId = sanitizeId(key);
      await deleteDoc(doc(db, 'users', uid, 'customCategories', catId)).catch(err =>
        handleFirestoreError(err, OperationType.DELETE, `users/${uid}/customCategories/${catId}`)
      );
    });
  };

  const customCategories = useMemo(() => data.customCategories || [], [data.customCategories]);

  // Chỉnh sửa danh mục (đổi tên/đổi hũ/ẩn) do PlusContext đẩy sang
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, CategoryOverride>>({});

  const customToInfo = (c: CustomCategory): CategoryInfo => ({
    key: c.key,
    name: c.name,
    shortName: c.shortName || c.name,
    color: c.color || (c.type === 'in' ? '#16A34A' : '#EA580C'),
    group: c.group || (c.type === 'in' ? 'income' : 'need'),
    section: c.section || (c.type === 'in' ? 'Thu nhập' : 'Tự tạo'),
    iconName: c.iconName || (c.type === 'in' ? 'Coins' : 'Utensils'),
  });

  /** Danh mục đang hiện trong danh sách chọn = mặc định + tự tạo + danh mục cũ được bật lại, trừ mục đã ẩn. */
  const buildVisible = (base: CategoryInfo[], legacy: CategoryInfo[], customs: CategoryInfo[]) =>
    [
      ...base,
      ...legacy.filter(c => categoryOverrides[c.key]?.hidden === false && !MERGED_LEGACY_KEYS.has(c.key)),
      ...customs,
    ]
      .filter(c => !categoryOverrides[c.key]?.hidden)
      .map(c => applyCategoryOverride(c, categoryOverrides[c.key]));

  const allExpenseCategories = useMemo<CategoryInfo[]>(
    () =>
      buildVisible(
        EXPENSE_CATEGORIES,
        LEGACY_CATEGORIES,
        customCategories.filter(c => c.type === 'out').map(customToInfo)
      ),
    [customCategories, categoryOverrides]
  );

  const allIncomeCategories = useMemo<CategoryInfo[]>(
    () => buildVisible(INCOME_CATEGORIES, [], customCategories.filter(c => c.type === 'in').map(customToInfo)),
    [customCategories, categoryOverrides]
  );

  // Bản đồ đầy đủ (kể cả danh mục đã ẩn) để giao dịch cũ luôn hiển thị đúng
  const categoryMap = useMemo<Record<string, CategoryInfo>>(() => {
    const map: Record<string, CategoryInfo> = {};
    Object.values(CATEGORY_MAP).forEach(c => {
      map[c.key] = applyCategoryOverride(c, categoryOverrides[c.key]);
    });
    customCategories.forEach(c => {
      map[c.key] = applyCategoryOverride(customToInfo(c), categoryOverrides[c.key]);
    });
    return map;
  }, [customCategories, categoryOverrides]);

  const pendingLocalItems = useMemo<PendingLocalItem[]>(() => {
    if (!pendingLocalData) return [];
    const nameOf = (id?: string) =>
      (id && (data.accts.find(a => a.id === id)?.name || data.cards.find(c => c.id === id)?.name)) || '';
    const has = <T extends { id: string }>(list: T[], id: string) => list.some(x => x.id === id);
    const out: PendingLocalItem[] = [];
    pendingLocalData.records
      .filter(r => !has(data.records, r.id))
      .forEach(r =>
        out.push({
          key: `tx:${r.id}`,
          kind: 'tx',
          id: r.id,
          title: r.note || categoryMap[r.cat]?.name || r.cat,
          sub: `Giao dịch ${r.type === 'in' ? 'thu' : r.type === 'refund' ? 'hoàn tiền' : 'chi'} · ${(r.date || '').split('-').reverse().join('/')}${
            nameOf(r.accountId) ? ` · ${nameOf(r.accountId)}` : ''
          }`,
          amount: r.type !== 'out' ? r.amount : -r.amount,
        })
      );
    pendingLocalData.cards
      .filter(c => !has(data.cards, c.id))
      .forEach(c => out.push({ key: `card:${c.id}`, kind: 'card', id: c.id, title: c.name, sub: 'Thẻ tín dụng', amount: -c.currentBalance }));
    pendingLocalData.deps
      .filter(d => !has(data.deps, d.id))
      .forEach(d =>
        out.push({
          key: `dep:${d.id}`,
          kind: 'dep',
          id: d.id,
          title: `Sổ tiết kiệm ${d.bank}`,
          sub: `${d.closed ? 'Đã tất toán · ' : ''}đáo hạn ${(d.maturityDate || '').split('-').reverse().join('/')}`,
          amount: d.amount,
        })
      );
    pendingLocalData.holds
      .filter(h => !has(data.holds, h.id))
      .forEach(h =>
        out.push({
          key: `hold:${h.id}`,
          kind: 'hold',
          id: h.id,
          title: `${h.code} · ${h.name}`,
          sub: `Đầu tư · SL ${h.quantity}`,
          amount: Math.round(h.quantity * (h.currentPrice || h.buyPrice)),
        })
      );
    return out;
  }, [pendingLocalData, data.records, data.cards, data.deps, data.holds, data.accts, categoryMap]);


  return (
    <FinanceContext.Provider
      value={{
        data,
        currentMonth,
        setCurrentMonth,
        shiftMonth,
        syncStatus,
        syncError,
        lastSyncedAt,
        pendingLocalMigrationCount,
        mergeLocalToCloud,
        dismissLocalMigration,
        forceUploadAllToCloud,
        addTransaction,
        updateTransaction,
        deleteTransaction,
        pendingLocalItems,
        purgeTransactions,
        markExcludedFromReport,
        deleteTransactions,
        clearAllTransactions,
        addAccount,
        updateAccount,
        deleteAccount,
        transferMoney,
        deleteTransfer,
        importBankItems,
        applySyncChanges,
        setTransactionsCategory,
        addDeposit,
        updateDeposit,
        deleteDeposit,
        closeDeposit,
        withdrawPartialDeposit,
        settleFullDeposit,
        addHolding,
        updateHolding,
        deleteHolding,
        updateHoldingsPrices,
        addCreditCard,
        updateCreditCard,
        deleteCreditCard,
        payCreditCard,
        reconcileCardStatement,
        addDebt,
        updateDebt,
        deleteDebt,
        recordDebtPayment,
        addGoal,
        updateGoal,
        deleteGoal,
        contributeGoal,
        addRecurring,
        updateRecurring,
        deleteRecurring,
        recordRecurringNow,
        postRecurring,
        updateSettings,
        togglePrivacyMask,
        exportBackupJSON,
        importBackupJSON,
        resetToSampleData,
        clearAllAssets,
        customCategories,
        allExpenseCategories,
        allIncomeCategories,
        categoryMap,
        addCustomCategory,
        deleteCustomCategory,
        categoryOverrides,
        setCategoryOverrides,
      }}
    >
      {children}
    </FinanceContext.Provider>
  );
};

export const useFinance = () => {
  const context = useContext(FinanceContext);
  if (!context) {
    throw new Error('useFinance must be used within a FinanceProvider');
  }
  return context;
};
