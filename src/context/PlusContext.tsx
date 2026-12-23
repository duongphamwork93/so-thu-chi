import { markBackupDone } from '../utils/backupReminder';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { DEFAULT_CATEGORY_CAPS } from '../utils/categoryCaps';
import { db } from '../firebase';
import { useAuth } from './AuthContext';
import { TX_DELETED_EVENT, useFinance } from './FinanceContext';
import { sanitizeId } from '../utils/firestoreSync';
import { DEFAULT_MONTHLY_INCOME, PaydayPlan, PeriodMode, PlusData, BalanceCheckpoint } from '../types/plus';
import { getPeriodRange, PeriodRange } from '../utils/period';
import { StorageData } from '../types/finance';
import { removeVietnameseAccents } from '../constants/categories';
import { normalizeOpenings, OpeningMap, setOpeningRegistry } from '../utils/openings';
import { normalizeFxMap, setRecurringFxRegistry } from '../utils/fx';
import { decodePlusPayload, encodePlusPayload } from '../utils/plusCodec';

export const PLUS_STORAGE_KEY = 'sothuchi.plus.v1';

export function getDefaultPlus(): PlusData {
  return {
    version: 1,
    updatedAtMs: 0,
    monthlyIncome: DEFAULT_MONTHLY_INCOME,
    periodMode: 'calendar',
    payrollStartDay: 30,
    paydayPlans: [],
    paydayDone: {},
    cardSelfLimits: {},
    stmtOverrides: {},
    txSplits: {},
    refundLinks: {},
    goalDepositLinks: {},
    cashbackToNec: {},
    dismissedAutoTx: {},
    recurringSeeded: false,
    categoryOverrides: {},
    buffer: { midIncomeFromDay: 10, midIncomeToDay: 12, startDay: 25, dailyEssential: 100_000 },
    loanSettled: {},
    savingsTargetPct: 46,
    familyPlanApplied: false,
    familyPlanV2Applied: false,
    familyPlanV3Applied: false,
    familyPlanV3Reverted: false,
    cardSelfLimitsSeeded: false,
    categoryCaps: DEFAULT_CATEGORY_CAPS.map(c => ({ ...c })),
    categoryCapsReviewedMonth: '',
    familyPlanV4Applied: false,
    cardLimitsV2Applied: false,
    debtRepaymentExcludedV1: false,
    categoryCapsResetV2: false,
    familyPlanV5Applied: false,
    cardLimitsV3Applied: false,
    checkpoints: [],
    openings: {},
    recurringFx: {},
    deletedTxIds: {},
    draftCleanupV1Applied: false,
    manualPrices: {},
  };
}

const isObj = (v: unknown): v is Record<string, any> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Chuẩn hoá dữ liệu Plus đọc từ localStorage / file / đám mây (bỏ qua trường hỏng). */
export function normalizePlus(raw: unknown): PlusData {
  const base = getDefaultPlus();
  if (!isObj(raw)) return base;
  const num = (v: any, fb: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
  return {
    version: 1,
    updatedAtMs: num(raw.updatedAtMs, 0),
    monthlyIncome: Math.max(0, num(raw.monthlyIncome, base.monthlyIncome)),
    periodMode: raw.periodMode === 'payroll' ? 'payroll' : 'calendar',
    payrollStartDay: Math.min(31, Math.max(1, Math.round(num(raw.payrollStartDay, 30)))),
    paydayPlans: Array.isArray(raw.paydayPlans)
      ? raw.paydayPlans
          .filter((p: any) => isObj(p) && typeof p.id === 'string')
          .map((p: any) => ({
            id: p.id,
            name: String(p.name || 'Kỳ lương'),
            day: Math.min(31, Math.max(1, Math.round(num(p.day, 1)))),
            items: Array.isArray(p.items)
              ? p.items
                  .filter((it: any) => isObj(it) && typeof it.id === 'string')
                  .map((it: any) => ({
                    id: it.id,
                    label: String(it.label || 'Khoản trích'),
                    amount: Math.max(0, num(it.amount, 0)),
                    kind: ['transfer', 'expense', 'card', 'goal'].includes(it.kind) ? it.kind : 'expense',
                    fromAccountId: typeof it.fromAccountId === 'string' ? it.fromAccountId : undefined,
                    toAccountId: typeof it.toAccountId === 'string' ? it.toAccountId : undefined,
                    cat: typeof it.cat === 'string' ? it.cat : undefined,
                    cardId: typeof it.cardId === 'string' ? it.cardId : undefined,
                    goalId: typeof it.goalId === 'string' ? it.goalId : undefined,
                  }))
              : [],
          }))
      : [],
    paydayDone: isObj(raw.paydayDone) ? { ...raw.paydayDone } : {},
    cardSelfLimits: isObj(raw.cardSelfLimits) ? { ...raw.cardSelfLimits } : {},
    stmtOverrides: isObj(raw.stmtOverrides) ? { ...raw.stmtOverrides } : {},
    txSplits: isObj(raw.txSplits)
      ? Object.fromEntries(
          Object.entries(raw.txSplits as Record<string, unknown>)
            .filter(([, v]) => Array.isArray(v))
            .map(([k, v]) => [
              k,
              (v as any[])
                .filter(it => it && typeof it.id === 'string' && Number(it.amount) > 0)
                .map(it => ({
                  id: String(it.id),
                  name: String(it.name || ''),
                  amount: Math.round(Number(it.amount)),
                  cat: String(it.cat || 'khac'),
                  beneficiary: typeof it.beneficiary === 'string' ? it.beneficiary : undefined,
                  ...(typeof it.counterparty === 'string' && it.counterparty ? { counterparty: it.counterparty } : {}),
                })),
            ])
        )
      : {},
    refundLinks: isObj(raw.refundLinks)
      ? Object.fromEntries(
          Object.entries(raw.refundLinks as Record<string, any>)
            .filter(([, v]) => v && typeof v.txId === 'string')
            .map(([k, v]) => [k, { txId: v.txId, itemId: typeof v.itemId === 'string' ? v.itemId : undefined }])
        )
      : {},
    goalDepositLinks: isObj(raw.goalDepositLinks) ? { ...raw.goalDepositLinks } : {},
    cashbackToNec: isObj(raw.cashbackToNec) ? { ...raw.cashbackToNec } : {},
    dismissedAutoTx: isObj(raw.dismissedAutoTx) ? { ...raw.dismissedAutoTx } : {},
    recurringSeeded: Boolean(raw.recurringSeeded),
    categoryOverrides: isObj(raw.categoryOverrides) ? { ...raw.categoryOverrides } : {},
    buffer: {
      accountId: isObj(raw.buffer) && typeof raw.buffer.accountId === 'string' ? raw.buffer.accountId : undefined,
      midIncomeFromDay: Math.min(28, Math.max(1, Math.round(num(isObj(raw.buffer) ? raw.buffer.midIncomeFromDay : 10, 10)))),
      midIncomeToDay: Math.min(28, Math.max(1, Math.round(num(isObj(raw.buffer) ? raw.buffer.midIncomeToDay : 12, 12)))),
      startDay: Math.min(31, Math.max(1, Math.round(num(isObj(raw.buffer) ? raw.buffer.startDay : 25, 25)))),
      // 0 (bản cũ = tự ước tính) → dùng định mức mặc định 100.000đ/ngày
      dailyEssential: num(isObj(raw.buffer) ? raw.buffer.dailyEssential : 0, 0) > 0 ? raw.buffer.dailyEssential : 100_000,
      cardIds:
        isObj(raw.buffer) && Array.isArray(raw.buffer.cardIds)
          ? raw.buffer.cardIds.filter((x: unknown) => typeof x === 'string')
          : undefined,
    },
    loanSettled: isObj(raw.loanSettled) ? { ...raw.loanSettled } : {},
    savingsTargetPct: Math.min(100, Math.max(0, num(raw.savingsTargetPct, 46))),
    familyPlanApplied: Boolean(raw.familyPlanApplied),
    familyPlanV2Applied: Boolean(raw.familyPlanV2Applied),
    familyPlanV3Applied: Boolean(raw.familyPlanV3Applied),
    familyPlanV3Reverted: Boolean(raw.familyPlanV3Reverted),
    cardSelfLimitsSeeded: Boolean(raw.cardSelfLimitsSeeded),
    categoryCaps:
      Array.isArray(raw.categoryCaps) && raw.categoryCaps.length > 0
        ? raw.categoryCaps
            .filter((c: any) => c && typeof c.id === 'string')
            .map((c: any) => ({ ...c, amount: Math.max(0, Number(c.amount) || 0), cats: Array.isArray(c.cats) ? c.cats : [] }))
        : DEFAULT_CATEGORY_CAPS.map(c => ({ ...c })),
    categoryCapsReviewedMonth: typeof raw.categoryCapsReviewedMonth === 'string' ? raw.categoryCapsReviewedMonth : '',
    familyPlanV4Applied: Boolean(raw.familyPlanV4Applied),
    cardLimitsV2Applied: Boolean(raw.cardLimitsV2Applied),
    debtRepaymentExcludedV1: Boolean(raw.debtRepaymentExcludedV1),
    categoryCapsResetV2: Boolean(raw.categoryCapsResetV2),
    claudeDec2026FixV1: Boolean(raw.claudeDec2026FixV1),
    vibOpeningFixV1: Boolean(raw.vibOpeningFixV1),
    claudeFxDec2026V1: Boolean(raw.claudeFxDec2026V1),
    vibStmtNextDec2026V1: Boolean(raw.vibStmtNextDec2026V1),
    categoryEducFixV1: Boolean(raw.categoryEducFixV1),
    familyPlanV6Applied: Boolean(raw.familyPlanV6Applied),
    categoryCapsV6Applied: Boolean(raw.categoryCapsV6Applied),
    categoryCapsV7Applied: Boolean(raw.categoryCapsV7Applied),
    vibShopeeMerge1212V1: Boolean(raw.vibShopeeMerge1212V1),
    vibShopeeBundle1212V2: Boolean(raw.vibShopeeBundle1212V2),
    vibBodyShopRefundV1: Boolean(raw.vibBodyShopRefundV1),
    shopeeNamesV1: Boolean(raw.shopeeNamesV1),
    vib530BundleV1: Boolean(raw.vib530BundleV1),
    shopeeFoodNamesV1: Boolean(raw.shopeeFoodNamesV1),
    cardLimitsV4Applied: Boolean(raw.cardLimitsV4Applied),
    cardLimitVib95Applied: Boolean(raw.cardLimitVib95Applied),
    vibStmtShift1511V1: Boolean(raw.vibStmtShift1511V1),
    recurringFx: normalizeFxMap(raw.recurringFx),
    recurringLinks: isObj(raw.recurringLinks)
      ? Object.fromEntries(Object.entries(raw.recurringLinks).filter(([, v]) => typeof v === 'string')) as Record<string, string>
      : {},
    fxLastRate: Number(raw.fxLastRate) > 0 ? Number(raw.fxLastRate) : undefined,
    familyPlanV5Applied: Boolean(raw.familyPlanV5Applied),
    cardLimitsV3Applied: Boolean(raw.cardLimitsV3Applied),
    checkpoints: normalizeCheckpoints(raw.checkpoints),
    openings: normalizeOpenings(raw.openings),
    deletedTxIds: isObj(raw.deletedTxIds) ? { ...raw.deletedTxIds } : {},
    draftCleanupV1Applied: Boolean(raw.draftCleanupV1Applied),
    manualPrices: isObj(raw.manualPrices) ? { ...raw.manualPrices } : {},
    priceUpdatedAt: isObj(raw.priceUpdatedAt)
      ? (Object.fromEntries(
          Object.entries(raw.priceUpdatedAt).filter(
            ([, v]: [string, any]) => isObj(v) && Number(v.at) > 0 && (v.source === 'market' || v.source === 'manual')
          )
        ) as Record<string, { at: number; source: 'market' | 'manual' }>)
      : {},
  };
}

function loadPlus(): PlusData {
  try {
    const stored = localStorage.getItem(PLUS_STORAGE_KEY);
    if (stored) return normalizePlus(JSON.parse(stored));
  } catch (e) {
    console.warn('Không đọc được dữ liệu Sổ Plus:', e);
  }
  return getDefaultPlus();
}

const findByName = <T extends { id: string; name?: string; title?: string }>(list: T[], keyword: string) =>
  list.find(x => removeVietnameseAccents(x.name || x.title || '').includes(keyword));

/** Kịch bản chia lương mẫu (dựa trên ví dụ thực tế), tự khớp ví/thẻ/quỹ đang có. */
export function buildDefaultPaydayPlans(data: StorageData): PaydayPlan[] {
  const bank =
    findByName(data.accts, 'tech') ||
    data.accts.find(a => a.type === 'bank') ||
    data.accts[0];
  const vib = findByName(data.cards, 'vib') || data.cards[0];
  const tetGoal = findByName(data.goals, 'tet');
  return [
    {
      id: 'plan_k1',
      name: 'Kỳ 1',
      day: 30,
      items: [
        tetGoal
          ? { id: 'k1_tet', label: 'Trích Quỹ Tết', amount: 10_500_000, kind: 'goal', goalId: tetGoal.id, fromAccountId: bank?.id }
          : { id: 'k1_tet', label: 'Trích Quỹ Tết', amount: 10_500_000, kind: 'expense', cat: 'tiet_kiem', fromAccountId: bank?.id },
        { id: 'k1_dien_nuoc', label: 'Đóng điện nước', amount: 3_900_000, kind: 'expense', cat: 'dien', fromAccountId: bank?.id },
      ],
    },
    {
      id: 'plan_k2',
      name: 'Kỳ 2',
      day: 10,
      items: vib
        ? [{ id: 'k2_vib', label: `Trả sao kê thẻ ${vib.name}`, amount: 7_060_000, kind: 'card', cardId: vib.id, fromAccountId: bank?.id }]
        : [],
    },
  ];
}

interface PlusContextType {
  plus: PlusData;
  updatePlus: (updater: Partial<PlusData> | ((prev: PlusData) => Partial<PlusData>)) => void;
  /** Kịch bản chia lương (mặc định nếu người dùng chưa cấu hình) */
  paydayPlans: PaydayPlan[];
  // Kỳ thời gian
  periodMode: PeriodMode;
  setPeriodMode: (mode: PeriodMode) => void;
  periodRange: PeriodRange;
  getRangeForMonth: (month: string) => PeriodRange;
  isInPeriod: (date: string | undefined) => boolean;
  // Sao lưu
  exportFullBackup: () => void;
  buildFullBackupJson: () => string;
  importFullBackup: (json: string) => boolean;
  plusCloudState: 'off' | 'synced' | 'blocked';
}

const PlusContext = createContext<PlusContextType | undefined>(undefined);

/** Danh sách mốc chốt số dư hợp lệ (bỏ mục hỏng; file sao lưu cũ không có → []). */
function normalizeCheckpoints(raw: unknown): BalanceCheckpoint[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c: any) => c && typeof c.accountId === 'string' && Number(c.timestamp) > 0 && isFinite(Number(c.balance)))
    .map((c: any) => ({
      id: typeof c.id === 'string' && c.id ? c.id : `cp_${Number(c.timestamp).toString(36)}`,
      accountId: c.accountId,
      timestamp: Number(c.timestamp),
      balance: Number(c.balance),
    }))
    .slice(-2000);
}

export const PlusProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authReady } = useAuth();
  const { data, currentMonth, importBackupJSON, setCategoryOverrides, purgeTransactions } = useFinance();
  const [plus, setPlus] = useState<PlusData>(() => loadPlus());
  const [plusCloudState, setPlusCloudState] = useState<'off' | 'synced' | 'blocked'>('off');

  const plusRef = useRef(plus);
  plusRef.current = plus;
  const lastCloudStampRef = useRef<number>(-1);
  const cloudReadyRef = useRef(false);
  const cloudBlockedRef = useRef(false);
  // FinanceContext cần biết mốc đầu kỳ để không cộng/trừ số dư cho giao dịch cũ hơn mốc
  setOpeningRegistry(plus.openings);
  setRecurringFxRegistry(plus.recurringFx);

  useEffect(() => {
    try {
      localStorage.setItem(PLUS_STORAGE_KEY, JSON.stringify(plus));
    } catch (e) {
      console.error('Không lưu được Sổ Plus:', e);
    }
  }, [plus]);

  const updatePlus = useCallback<PlusContextType['updatePlus']>(updater => {
    setPlus(prev => {
      const patch = typeof updater === 'function' ? updater(prev) : updater;
      return { ...prev, ...patch, updatedAtMs: Date.now() };
    });
  }, []);

  // Đồng bộ đám mây (tài liệu riêng users/{uid}/plus/main). Nếu luật Firestore chưa
  // được triển khai, thao tác bị từ chối → giữ nguyên chế độ lưu trên máy, không ảnh hưởng sổ chính.
  useEffect(() => {
    cloudReadyRef.current = false;
    if (!authReady || !user) {
      setPlusCloudState('off');
      return;
    }
    let cancelled = false;
    const uid = sanitizeId(user.uid);
    const ref = doc(db, 'users', uid, 'plus', 'main');
    getDoc(ref)
      .then(async snap => {
        if (cancelled) return;
        const cloud = snap.exists() ? snap.data() : null;
        const text = cloud && typeof cloud.payload === 'string' ? await decodePlusPayload(cloud.payload) : null;
        if (cancelled) return;
        if (text) {
          const parsed = normalizePlus(JSON.parse(text));
          // Mốc đầu kỳ: gộp theo từng tài khoản/thẻ, giữ mốc đặt SAU CÙNG (setAt) — tránh máy khác còn
          // mốc cũ ghi đè mốc mới (VD: đồng bộ file đã đặt đầu kỳ thẻ về 0 nhưng máy kia đẩy lại 6.033.834đ)
          const local = plusRef.current.openings || {};
          const mergeOps = (base: OpeningMap, other: OpeningMap) => {
            const out: OpeningMap = { ...base };
            let changed = false;
            Object.entries(other).forEach(([id, op]) => {
              if (!out[id] || (op.setAt || 0) > (out[id].setAt || 0)) {
                if (!out[id] || out[id].balance !== op.balance || out[id].date !== op.date) changed = true;
                out[id] = op;
              }
            });
            return { out, changed };
          };
          // Khoản mua hộ đã gạch & giao dịch đã xoá: gộp hợp của 2 bên (không mất dấu khi máy kia chưa đồng bộ)
          const mergeSets = (a: PlusData, b: PlusData) => {
            const loanSettled = { ...b.loanSettled, ...a.loanSettled };
            const deletedTxIds = { ...b.deletedTxIds };
            Object.entries(a.deletedTxIds || {}).forEach(([id, t]) => (deletedTxIds[id] = Math.max(Number(t) || 0, deletedTxIds[id] || 0)));
            const changed =
              Object.keys(loanSettled).length !== Object.keys(a.loanSettled || {}).length ||
              Object.keys(deletedTxIds).length !== Object.keys(a.deletedTxIds || {}).length;
            return { loanSettled, deletedTxIds, changed };
          };
          if (parsed.updatedAtMs > plusRef.current.updatedAtMs) {
            const { out, changed } = mergeOps(parsed.openings || {}, local);
            const sets = mergeSets(parsed, plusRef.current);
            lastCloudStampRef.current = parsed.updatedAtMs;
            setOpeningRegistry(out);
            setPlus(
              changed || sets.changed
                ? { ...parsed, openings: out, loanSettled: sets.loanSettled, deletedTxIds: sets.deletedTxIds, updatedAtMs: Date.now() }
                : parsed
            );
          } else {
            const { out, changed } = mergeOps(local, parsed.openings || {});
            const sets = mergeSets(plusRef.current, parsed);
            if (changed || sets.changed) {
              setOpeningRegistry(out);
              setPlus(prev => ({ ...prev, openings: out, loanSettled: sets.loanSettled, deletedTxIds: sets.deletedTxIds, updatedAtMs: Date.now() }));
            }
          }
        }
        cloudReadyRef.current = true;
        cloudBlockedRef.current = false;
        setPlusCloudState('synced');
      })
      .catch(err => {
        if (cancelled) return;
        cloudBlockedRef.current = true;
        setPlusCloudState('blocked');
        console.warn('Sổ Plus: chưa đồng bộ được đám mây (dữ liệu vẫn lưu trên máy).', err?.message || err);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  useEffect(() => {
    if (!user || !cloudReadyRef.current || cloudBlockedRef.current) return;
    if (plus.updatedAtMs === 0 || plus.updatedAtMs === lastCloudStampRef.current) return;
    const uid = sanitizeId(user.uid);
    const timer = setTimeout(async () => {
      const stamp = plusRef.current.updatedAtMs;
      // Quy tắc đám mây chỉ nhận tối đa 200.000 ký tự → dữ liệu lớn được nén (gz:)
      const payload = await encodePlusPayload(JSON.stringify(plusRef.current)).catch(() => null);
      if (!payload) {
        setPlusCloudState('blocked');
        console.warn('Sổ Plus: dữ liệu quá lớn để lưu đám mây, tiếp tục lưu trên máy.');
        return;
      }
      setDoc(doc(db, 'users', uid, 'plus', 'main'), {
        ownerId: uid,
        payload,
        updatedAtMs: stamp,
      })
        .then(() => {
          lastCloudStampRef.current = stamp;
          setPlusCloudState('synced');
        })
        .catch(err => {
          cloudBlockedRef.current = true;
          setPlusCloudState('blocked');
          console.warn('Sổ Plus: ghi đám mây bị từ chối, tiếp tục lưu trên máy.', err?.message || err);
        });
    }, 1200);
    return () => clearTimeout(timer);
  }, [plus, user]);

  // Ghi nhớ giao dịch đã xoá (giữ tối đa 5.000 mục gần nhất)
  useEffect(() => {
    const onDeleted = (e: Event) => {
      const { ids, at } = (e as CustomEvent<{ ids: string[]; at: number }>).detail || { ids: [], at: 0 };
      if (!ids?.length) return;
      updatePlus(prev => {
        const next = { ...prev.deletedTxIds };
        ids.forEach(id => (next[id] = at));
        const keys = Object.keys(next);
        if (keys.length > 5000) {
          keys.sort((a, b) => next[a] - next[b]).slice(0, keys.length - 5000).forEach(k => delete next[k]);
        }
        return { deletedTxIds: next };
      });
    };
    window.addEventListener(TX_DELETED_EVENT, onDeleted);
    return () => window.removeEventListener(TX_DELETED_EVENT, onDeleted);
  }, [updatePlus]);

  // Giao dịch đã xoá nhưng bị gộp/đồng bộ lại từ bản cũ → tự gỡ (không đụng số dư)
  useEffect(() => {
    const del = plus.deletedTxIds;
    if (!del || Object.keys(del).length === 0) return;
    const revived = data.records.filter(r => del[r.id] !== undefined && (r.createdAt || 0) <= del[r.id]).map(r => r.id);
    if (revived.length > 0) purgeTransactions(revived);
  }, [data.records, plus.deletedTxIds]);

  // Đẩy chỉnh sửa danh mục sang sổ chính để mọi màn hình dùng chung tên/hũ mới
  useEffect(() => {
    setCategoryOverrides(plus.categoryOverrides);
  }, [plus.categoryOverrides]);

  const paydayPlans = useMemo(
    () => (plus.paydayPlans.length > 0 ? plus.paydayPlans : buildDefaultPaydayPlans(data)),
    [plus.paydayPlans, data.accts, data.cards, data.goals]
  );

  const getRangeForMonth = useCallback(
    (month: string) => getPeriodRange(month, plus.periodMode, plus.payrollStartDay),
    [plus.periodMode, plus.payrollStartDay]
  );

  const periodRange = useMemo(() => getRangeForMonth(currentMonth), [getRangeForMonth, currentMonth]);

  const isInPeriod = useCallback(
    (date: string | undefined) => Boolean(date) && date! >= periodRange.start && date! <= periodRange.end,
    [periodRange]
  );

  const setPeriodMode = useCallback((mode: PeriodMode) => updatePlus({ periodMode: mode }), [updatePlus]);

  /** Nội dung file sao lưu đầy đủ (sổ chính + Sổ Plus) — dùng cho "Xuất JSON" và sao lưu tự động trước khi xoá. */
  const buildFullBackupJson = useCallback((): string => {
    // `checkpoints` ghi thêm ở cấp ngoài cùng để dễ đọc/khôi phục; bản cũ không có trường này vẫn nhập được
    const ops = plusRef.current.openings || {};
    const withOpening = <T extends { id: string }>(x: T) =>
      ops[x.id] ? { ...x, openingBalance: ops[x.id].balance, openingDate: ops[x.id].date } : x;
    const payload = {
      ...data,
      accts: data.accts.map(withOpening),
      cards: data.cards.map(withOpening),
      plus: plusRef.current,
      checkpoints: plusRef.current.checkpoints,
      openings: ops,
    };
    return JSON.stringify(payload, null, 2);
  }, [data]);

  const exportFullBackup = useCallback(() => {
    try {
      const blob = new Blob([buildFullBackupJson()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.href = url;
      a.download = `sothuchi_backup_${timestamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      markBackupDone();
    } catch (e) {
      console.error('Xuất sao lưu thất bại:', e);
    }
  }, [buildFullBackupJson]);

  const importFullBackup = useCallback(
    (json: string): boolean => {
      // Bỏ 2 trường đầu kỳ khỏi tài khoản/thẻ trước khi nạp sổ chính (đám mây chỉ nhận các trường cố định)
      let clean = json;
      let fromFields: Record<string, { balance: number; date: string; setAt: number }> = {};
      try {
        const raw = JSON.parse(json);
        const strip = (arr: unknown) =>
          Array.isArray(arr)
            ? arr.map((x: any) => {
                if (!x || typeof x !== 'object') return x;
                const { openingBalance, openingDate, ...rest } = x;
                if (openingDate && Number.isFinite(Number(openingBalance)) && rest.id) {
                  fromFields[rest.id] = { balance: Number(openingBalance), date: String(openingDate), setAt: 0 };
                }
                return rest;
              })
            : arr;
        if (raw && typeof raw === 'object') {
          raw.accts = strip(raw.accts);
          raw.cards = strip(raw.cards);
          clean = JSON.stringify(raw);
        }
      } catch {
        fromFields = {};
      }
      const ok = importBackupJSON(clean);
      if (!ok) return false;
      try {
        const parsed = JSON.parse(json);
        const fileOpenings = normalizeOpenings(
          parsed?.plus?.openings && Object.keys(parsed.plus.openings).length ? parsed.plus.openings : parsed?.openings || fromFields
        );
        if (parsed && parsed.plus) {
          const next = normalizePlus(parsed.plus);
          if (next.checkpoints.length === 0 && Array.isArray(parsed.checkpoints)) next.checkpoints = normalizeCheckpoints(parsed.checkpoints);
          next.openings = fileOpenings;
          setOpeningRegistry(next.openings);
          setPlus({ ...next, updatedAtMs: Date.now() });
        } else if (parsed) {
          // File cũ: chưa có mốc đầu kỳ → để trống, app tự tạo mốc giữ nguyên số dư
          setOpeningRegistry(fileOpenings);
          setPlus(prev => ({
            ...prev,
            ...(Array.isArray(parsed.checkpoints) ? { checkpoints: normalizeCheckpoints(parsed.checkpoints) } : {}),
            openings: fileOpenings,
            updatedAtMs: Date.now(),
          }));
        }
      } catch {
        // File hợp lệ với sổ chính nhưng không có phần Plus → giữ cấu hình hiện tại
      }
      return true;
    },
    [importBackupJSON]
  );

  const value: PlusContextType = {
    plus,
    updatePlus,
    paydayPlans,
    periodMode: plus.periodMode,
    setPeriodMode,
    periodRange,
    getRangeForMonth,
    isInPeriod,
    exportFullBackup,
    buildFullBackupJson,
    importFullBackup,
    plusCloudState,
  };

  return <PlusContext.Provider value={value}>{children}</PlusContext.Provider>;
};

export const usePlus = () => {
  const ctx = useContext(PlusContext);
  if (!ctx) throw new Error('usePlus must be used within a PlusProvider');
  return ctx;
};
