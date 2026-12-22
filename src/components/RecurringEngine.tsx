import { Transaction } from '../types/finance';
import type { TxSplitItem } from '../types/plus';
import { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useFinance, recurringDueDate, isDebtRepayment } from '../context/FinanceContext';
import { usePlus } from '../context/PlusContext';
import { removeVietnameseAccents } from '../constants/categories';
import { computeFx, DEFAULT_FX_FEE_RATE } from '../utils/fx';
import { derivedBalance } from '../utils/openings';
import { formatVND, getTodayDateString } from '../utils/formatters';
import { showToast } from '../utils/toast';
import { DEFAULT_JARS } from '../utils/jars';
import { computeRollover } from '../utils/depositRollover';
import { DEFAULT_CATEGORY_CAPS, CAPS_V7 } from '../utils/categoryCaps';
import { holdingUnit, normalizeMetalPrice } from '../utils/metalUnits';
import { migrateOpening, OpeningMap } from '../utils/openings';

const findByName = <T extends { id: string; name: string }>(list: T[], kw: string) =>
  list.find(x => removeVietnameseAccents(x.name).includes(kw));

/**
 * Chạy nền (không có giao diện):
 * 1) Tạo sẵn 2 mẫu định kỳ một lần duy nhất.
 * 2) Mỗi khi mở app / quay lại app / sang ngày mới → tự ghi sổ các khoản định kỳ đến hạn.
 */
/** Tên 3 món Shopee bị huỷ trong đơn gộp VIB 12/12/2026 (hoàn 228.935 / 268.704 / 72.596đ) */
const VIB1212_CANCELLED = [
  'HIOHYU – Trò chơi cầm tay cho trẻ 6-12 tuổi (lưới Schulte)',
  'AONIJIE Running Store – Túi Trekking E4432 chống nước',
  'haostonetiu.vn – Đồ chơi phân loại màu sắc cảm giác',
];

/** Tên đầy đủ cho các dòng "Mua Hàng / Shopee" chung chung trên VIB (theo lịch sử đơn & mục Đã huỷ của Shopee) */
type ShopeeFix = {
  date: string;
  amount: number;
  note: string;
  refunds?: { date: string; amount: number; item?: number }[];
  items?: { name: string; amount: number; cat?: string; cancelled?: boolean }[];
  keepNote?: boolean;
};
const SHOPEE_FIXES: ShopeeFix[] = [
  {
    date: '2026-10-14', amount: 588_100, note: 'Shopee – đơn Aiwibi 2 món (đã huỷ cả đơn)',
    items: [
      { name: 'Aiwina Việt Nam – Nước xả vải Aiwibi combo 2 túi 1.6L', amount: 199_841, cancelled: true },
      { name: 'AIWIBI Official – Khăn ướt không cồn combo 10 gói (3 sp)', amount: 388_259, cancelled: true },
    ],
    refunds: [{ date: '2026-10-14', amount: 199_841, item: 0 }, { date: '2026-10-14', amount: 388_259, item: 1 }],
  },
  { date: '2026-10-17', amount: 598_916, note: 'Shopee - vinamilk_official - Sữa bột Vinamilk Dielac Grow Plus 2+ (đơn huỷ)', refunds: [{ date: '2026-10-21', amount: 598_916 }] },
  { date: '2026-10-20', amount: 595_102, note: 'Shopee - seeyoustudio.vn - Áo ren đa năng (3 sp, đơn huỷ)', refunds: [{ date: '2026-10-20', amount: 595_102 }] },
  { date: '2026-10-20', amount: 94_560, note: 'Shopee - seeyoustudio.vn - Áo ren đa năng (đơn huỷ)', refunds: [{ date: '2026-10-20', amount: 94_560 }] },
  { date: '2026-10-23', amount: 124_000, note: 'Shopee - Camellia Mart - Khăn choàng len tam giác Yakee (đơn huỷ)', refunds: [{ date: '2026-10-23', amount: 124_000 }] },
  { date: '2026-11-10', amount: 392_026, note: 'Shopee - vinamilk_official - Thùng 48 hộp Sữa non Dielac Grow Plus (đơn huỷ, đã đặt lại 16/11)', refunds: [{ date: '2026-11-11', amount: 392_026 }] },
  { date: '2026-11-10', amount: 40_168, note: 'Shopee - Tổ Ấm Homeware - Túi đựng đồ lót du lịch TOAM 3in1 (đơn huỷ)', refunds: [{ date: '2026-11-11', amount: 40_168 }] },
  { date: '2026-11-13', amount: 110_400, note: 'Shopee - Tiệm Xinh nhà Tấm - Combo 10 đôi tất ngắn Godry (2 sp, đơn huỷ)', refunds: [{ date: '2026-11-13', amount: 110_400 }] },
  { date: '2026-11-14', amount: 55_200, note: 'Shopee - Tiệm Xinh nhà Tấm - Combo 10 đôi tất ngắn Godry (2 sp, đơn huỷ)', refunds: [{ date: '2026-11-15', amount: 55_200 }] },
  { date: '2026-11-21', amount: 90_300, note: 'Shopee - NGỌC HOME - Hộp vải đựng quần áo, combo 3 hộp (đơn huỷ, đã đặt lại 26/11)', refunds: [{ date: '2026-11-22', amount: 90_300 }] },
  { date: '2026-11-24', amount: 206_700, note: 'Shopee - Dbra Corset - Áo lót nữ su đệm dày 5cm (đơn huỷ, đã đặt lại)', refunds: [{ date: '2026-11-24', amount: 206_700 }] },
  { date: '2026-11-30', amount: 993_500, note: 'Shopee - aimee.auth - Sữa thuỷ phân Aptamil AllerPro số 3 (đơn huỷ, đã đặt lại 02/12)', refunds: [{ date: '2026-11-30', amount: 993_500 }] },
  {
    date: '2026-12-04', amount: 828_479, note: '', keepNote: true,
    items: [
      { name: 'The Body Shop – Sữa dưỡng thể White Musk', amount: 631_019 },
      { name: 'HIOHYU – Trò chơi cầm tay cho trẻ 6-12 tuổi', amount: 197_460, cat: 'mua_sam', cancelled: true },
    ],
    refunds: [{ date: '2026-12-04', amount: 197_460, item: 1 }],
  },
];

export const RecurringEngine: React.FC = () => {
  const { user, authReady } = useAuth();
  const { data, syncStatus, addTransaction, addRecurring, postRecurring, updateSettings, deleteTransactions, updateDeposit, updateHoldingsPrices, markExcludedFromReport, updateRecurring, updateTransaction, updateCreditCard, importBankItems } = useFinance();
  const { plus, updatePlus, plusCloudState } = usePlus();
  const lastRunDayRef = useRef<string>('');
  const postRef = useRef(postRecurring);
  postRef.current = postRecurring;

  const ready = authReady && (!user || syncStatus === 'synced');

  // 0) Số dư đầu kỳ: tài khoản / thẻ chưa có mốc → tạo mốc giữ NGUYÊN số dư hiện tại
  //    (đầu kỳ = số dư hiện tại − mọi phát sinh; ngày chốt = trước giao dịch đầu tiên)
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off')) return;
    const ops = plus.openings || {};
    const missing = [...data.accts.map(a => ({ id: a.id, cur: a.balance })), ...data.cards.map(c => ({ id: c.id, cur: c.currentBalance }))].filter(
      x => !ops[x.id]
    );
    if (missing.length === 0) return;
    const today = getTodayDateString();
    const add: OpeningMap = {};
    missing.forEach(x => {
      add[x.id] = migrateOpening(data, x.id, Number(x.cur) || 0, today, plus.deletedTxIds);
    });
    updatePlus(prev => ({ openings: { ...(prev.openings || {}), ...add } }));
  }, [ready, user, plusCloudState, data, plus.openings, plus.deletedTxIds, updatePlus]);

  // 1) Mẫu khởi tạo
  useEffect(() => {
    if (!ready || plus.recurringSeeded) return;
    const todayStr = getTodayDateString();
    const monthKey = todayStr.slice(0, 7);
    const hasName = (kw: string) => data.recs.some(r => removeVietnameseAccents(r.name).includes(kw));
    const samples = [
      { kw: 'claude', name: 'Claude Pro', amount: 600_000, day: 19, card: 'vib', cat: 'hoc_hanh' },
      { kw: 'youtube', name: 'YouTube Premium', amount: 79_000, day: 25, card: 'tech', cat: 'giai_tri' },
    ];
    samples.forEach(sm => {
      if (hasName(sm.kw)) return;
      const card = findByName(data.cards, sm.card) || data.cards[0];
      addRecurring({
        type: 'out',
        name: sm.name,
        amount: sm.amount,
        cat: sm.cat,
        cycle: 'monthly',
        dayOfMonth: sm.day,
        accountId: card?.id || data.accts[0]?.id,
        autoRecord: true,
        // Ngày trừ tháng này đã qua lúc tạo mẫu → bắt đầu tự ghi từ tháng sau để tránh trùng khoản
        // bạn có thể đã tự ghi tay (vẫn bấm "Ghi ngay" được nếu muốn ghi cho tháng này).
        lastRecorded: recurringDueDate(sm.day, monthKey) <= todayStr ? monthKey : undefined,
      });
    });
    updatePlus({ recurringSeeded: true });
  }, [ready, plus.recurringSeeded]);

  // 1c) Dọn dữ liệu nháp MỘT LẦN: 5 giao dịch test ngày 13/11/2024 trên VIB Max (hoàn dư nợ thẻ)
  //     + tái tục sổ tiết kiệm quay vòng đã đáo hạn. Chỉ tác động bản ghi còn tồn tại → an toàn khi chạy lại.
  useEffect(() => {
    if (!ready || plus.draftCleanupV1Applied) return;
    const DRAFT_IDS = ['tx_mwek9ie53fy0', 'tx_mwek9ie4sd7t', 'tx_mwek9ie1itxt', 'tx_mweezrd09oxb', 'tx_mweezrctad4f'];
    const drafts = data.records.filter(r => DRAFT_IDS.includes(r.id) && (r.date || '').startsWith('2024-11-13'));
    let msg: string[] = [];
    if (drafts.length > 0) {
      const res = deleteTransactions(drafts.map(r => r.id));
      const cardFix = Object.entries(res.cardDeltas)
        .map(([id, d]) => `${data.cards.find(c => c.id === id)?.name || 'thẻ'} ${formatVND(d)}`)
        .join(', ');
      msg.push(`Đã xoá ${res.deleted} giao dịch nháp 13/11/2024${cardFix ? ` (dư nợ ${cardFix})` : ''}`);
    }
    const todayStr = getTodayDateString();
    const dep = data.deps.find(d => d.id === 'dep_mwajqh9i4rqz');
    const roll = dep ? computeRollover(dep, todayStr) : null;
    if (dep && roll) {
      updateDeposit(dep.id, { amount: roll.amount, startDate: roll.startDate, maturityDate: roll.maturityDate });
      msg.push(`Tái tục sổ ${dep.bank}: +${formatVND(roll.interestAdded)} lãi, đáo hạn ${roll.maturityDate.split('-').reverse().join('/')}`);
    }
    updatePlus({ draftCleanupV1Applied: true });
    if (msg.length) showToast('success', 'Đã chuẩn hoá dữ liệu', msg.join(' · '));
  }, [ready, plus.draftCleanupV1Applied]);

  // 1d) Giá vàng (tính theo CHỈ) từng bị ghi nhầm theo LƯỢNG → chia 10. Chạy mỗi khi danh mục thay đổi, chỉ đụng giá sai.
  useEffect(() => {
    if (!ready) return;
    const fixes = data.holds
      .map(h => {
        let price = normalizeMetalPrice(h.type, h.currentPrice, holdingUnit(h));
        // Cổ phiếu / chứng chỉ quỹ: giá hiện tại gấp >100 lần giá mua = gõ nhầm phần lẻ (VD 21.722,192 → 21.722.192) → chia 1.000
        if ((h.type === 'stock' || h.type === 'fund') && h.buyPrice > 0 && price > h.buyPrice * 100) {
          price = Math.round((price / 1000) * 100) / 100;
        }
        return { id: h.id, currentPrice: price, old: h.currentPrice };
      })
      .filter(x => x.currentPrice !== x.old);
    if (fixes.length === 0) return;
    updateHoldingsPrices(fixes.map(({ id, currentPrice }) => ({ id, currentPrice })));
    showToast('info', `Đã sửa giá ${fixes.length} mục bị ghi lệch`, 'Giá vàng ghi theo lượng → về giá 1 chỉ; giá quỹ/cổ phiếu gõ nhầm phần lẻ → sửa lại.');
  }, [ready, data.holds]);

  // 1b) Kế hoạch tài chính gia đình — áp dụng MỘT LẦN lên dữ liệu hiện có
  useEffect(() => {
    if (!ready || plus.familyPlanApplied) return;
    const todayStr = getTodayDateString();
    const monthKey = todayStr.slice(0, 7);
    updateSettings({ jarTargets: { ...DEFAULT_JARS } });
    const tech =
      data.accts.find(a => a.type !== 'invest' && removeVietnameseAccents(a.name).includes('tech')) ||
      data.accts.find(a => a.type === 'bank') ||
      data.accts[0];
    const hasName = (kw: string) => data.recs.some(r => removeVietnameseAccents(r.name).includes(kw));
    const fixed = [
      { kw: 'hoc phi mau giao bun', name: 'Học phí mẫu giáo Bun', amount: 5_000_000, cat: 'giao_duc' },
      { kw: 'lop can thiep bun', name: 'Lớp can thiệp Bun', amount: 2_400_000, cat: 'con_hoc_can_thiep' },
    ];
    fixed.forEach(f => {
      if (hasName(f.kw)) return;
      addRecurring({
        type: 'out',
        name: f.name,
        amount: f.amount,
        cat: f.cat,
        cycle: 'monthly',
        dayOfMonth: 10,
        accountId: tech?.id,
        autoRecord: true,
        // Ngày 10 tháng này đã qua → tự ghi từ tháng sau (tránh trùng khoản đã ghi tay)
        lastRecorded: recurringDueDate(10, monthKey) <= todayStr ? monthKey : undefined,
      });
    });
    // Lần đầu: áp dụng luôn bộ tỷ lệ mới nhất → đánh dấu cả V2 để không áp lại
    updatePlus({ monthlyIncome: 48_000_000, familyPlanApplied: true, familyPlanV2Applied: true });
  }, [ready, plus.familyPlanApplied]);

  // 1c) Tách GIVE / LTS (44/37/11/5/3/0) — áp dụng MỘT LẦN lên dữ liệu hiện có
  useEffect(() => {
    if (!ready || !plus.familyPlanApplied || plus.familyPlanV2Applied) return;
    updateSettings({ jarTargets: { ...DEFAULT_JARS } });
    updatePlus({ monthlyIncome: 48_000_000, familyPlanV2Applied: true });
  }, [ready, plus.familyPlanApplied, plus.familyPlanV2Applied]);

  // 1e) Kế hoạch ngân sách gia đình V3 — MỘT LẦN: 6 hũ 44/32/16/5/3/0
  //     (EDUC đủ gánh học phí Bun 4,98tr + can thiệp 2,4tr) nếu đang dùng bộ cũ 37/11
  useEffect(() => {
    if (!ready || plus.familyPlanV3Applied) return;
    const jt = data.settings.jarTargets;
    if (!jt || (jt.lts === 37 && jt.educ === 11)) {
      updateSettings({ jarTargets: { ...DEFAULT_JARS } });
      showToast('success', 'Đã cập nhật tỷ lệ 6 hũ', 'NEC 44 · LTS 32 · EDUC 16 · GIVE 5 · PLAY 3 · FFA 0');
    }
    updatePlus({ monthlyIncome: plus.monthlyIncome || 48_000_000, familyPlanV3Applied: true, familyPlanV3Reverted: true });
  }, [ready, plus.familyPlanV3Applied]);

  // 1f) Hoàn tác phần thừa của bản V3 đầu tiên (nếu đã lỡ chạy): trả HSBC về vùng đệm, bỏ cờ ở giao dịch trả nợ thẻ
  useEffect(() => {
    if (!ready || !plus.familyPlanV3Applied || plus.familyPlanV3Reverted) return;
    const hsbc = data.cards.filter(
      c => c.id === 'card_mwak23ykca4t' || removeVietnameseAccents(c.name).toLowerCase().includes('hsbc')
    );
    const ids = plus.buffer.cardIds;
    const nextBuffer =
      ids && hsbc.some(h => !ids.includes(h.id)) ? { ...plus.buffer, cardIds: [...ids, ...hsbc.map(h => h.id).filter(id => !ids.includes(id))] } : plus.buffer;
    updatePlus({ buffer: nextBuffer, familyPlanV3Reverted: true });
  }, [ready, plus.familyPlanV3Applied, plus.familyPlanV3Reverted]);

  // 1g) Trần quẹt thẻ mặc định — MỘT LẦN, chỉ khi chưa đặt trần nào (không ghi đè chỉnh tay)
  useEffect(() => {
    // (Bộ trần mới 8/7/2,5tr ở bước 1i thay cho bộ mặc định cũ này)
    if (!ready || plus.cardSelfLimitsSeeded || !plus.cardLimitsV2Applied) return;
    if (Object.keys(plus.cardSelfLimits || {}).length === 0 && data.cards.length > 0) {
      const norm = (n: string) => removeVietnameseAccents(n).toLowerCase();
      const defaults: { id: string; kw: string; limit: number }[] = [
        { id: 'card_mwak00rhu2a8', kw: 'tech', limit: 6_000_000 },
        { id: 'card_mwak23ykca4t', kw: 'hsbc', limit: 4_000_000 },
        { id: 'card_mwak418qxlm4', kw: 'vib', limit: 5_000_000 },
      ];
      const next: Record<string, number> = {};
      defaults.forEach(d => {
        const card = data.cards.find(c => c.id === d.id) || data.cards.find(c => norm(c.name).includes(d.kw));
        if (card && !next[card.id]) next[card.id] = d.limit;
      });
      if (Object.keys(next).length > 0) {
        updatePlus({ cardSelfLimits: next, cardSelfLimitsSeeded: true });
        showToast(
          'success',
          'Đã đặt trần quẹt thẻ mỗi kỳ sao kê',
          Object.entries(next)
            .map(([id, v]) => `${data.cards.find(c => c.id === id)?.name} ${formatVND(v)}`)
            .join(' · ')
        );
        return;
      }
    }
    updatePlus({ cardSelfLimitsSeeded: true });
  }, [ready, plus.cardSelfLimitsSeeded]);

  // 1h) Kế hoạch V4 — MỘT LẦN: 6 hũ 37/35/16/8/4/0 (giữ 35% tiết kiệm) nếu đang dùng bộ LTS 32 hoặc 37
  useEffect(() => {
    if (!ready || plus.familyPlanV4Applied) return;
    const jt = data.settings.jarTargets;
    if (!jt || jt.lts === 32 || jt.lts === 37) {
      updateSettings({ jarTargets: { ...DEFAULT_JARS } });
      showToast('success', 'Đã cập nhật tỷ lệ 6 hũ', 'NEC 37 · LTS 35 · EDUC 16 · PLAY 8 · GIVE 4 · FFA 0');
    }
    updatePlus({ monthlyIncome: plus.monthlyIncome || 48_000_000, familyPlanV4Applied: true });
  }, [ready, plus.familyPlanV4Applied]);

  // 1i) Trần quẹt thẻ 8 / 7 / 2,5 triệu + từ khoá tự chọn thẻ — MỘT LẦN
  useEffect(() => {
    if (!ready || plus.cardLimitsV2Applied) return;
    const norm = (n: string) => removeVietnameseAccents(n).toLowerCase();
    const find = (id: string, kw: string) => data.cards.find(c => c.id === id) || data.cards.find(c => norm(c.name).includes(kw));
    const vib = find('card_mwak418qxlm4', 'vib');
    const hsbc = find('card_mwak23ykca4t', 'hsbc');
    const tech = find('card_mwak00rhu2a8', 'tech');
    const limits = { ...plus.cardSelfLimits };
    const msg: string[] = [];
    if (vib) limits[vib.id] = 8_000_000;
    if (hsbc) limits[hsbc.id] = 7_000_000;
    if (tech) limits[tech.id] = 2_500_000;
    if (vib || hsbc || tech) msg.push('Trần thẻ: VIB 8tr · HSBC 7tr · Tech Visa 2,5tr');
    const rules = [...(data.settings.autoPaymentRules || [])];
    const setRule = (kw: string, accountId?: string) => {
      if (!accountId) return;
      const i = rules.findIndex(r => r.keyword.toLowerCase() === kw);
      if (i >= 0) rules[i] = { keyword: kw, accountId };
      else rules.push({ keyword: kw, accountId });
    };
    setRule('tiền điện', tech?.id);
    setRule('evn', tech?.id);
    setRule('winmart', hsbc?.id);
    setRule('fujimart', hsbc?.id);
    if (tech || hsbc) {
      updateSettings({ autoPaymentRules: rules.slice(0, 30) });
      msg.push('Từ khoá: tiền điện, evn → Tech Visa · winmart, fujimart → HSBC');
    }
    updatePlus({ cardSelfLimits: limits, cardSelfLimitsSeeded: true, cardLimitsV2Applied: true });
    if (msg.length && plus.cardLimitsV3Applied) showToast('success', 'Đã cập nhật thẻ tín dụng', msg.join(' · '));
  }, [ready, plus.cardLimitsV2Applied]);

  // 1j) MỘT LẦN: mọi giao dịch trả nợ thẻ / trả góp cũ → "Không tính báo cáo" (tránh tính trùng chi tiêu)
  useEffect(() => {
    if (!ready || plus.debtRepaymentExcludedV1) return;
    const ids = data.records.filter(r => r.type === 'out' && !r.excludeFromReport && isDebtRepayment(r)).map(r => r.id);
    if (ids.length) {
      markExcludedFromReport(ids);
      showToast('success', `Đã loại ${ids.length} khoản trả nợ thẻ khỏi báo cáo`, 'Vẫn giữ trong lịch sử và số dư ví — chỉ không tính trùng vào chi tiêu.');
    }
    updatePlus({ debtRepaymentExcludedV1: true });
  }, [ready, plus.debtRepaymentExcludedV1]);

  // 1p) MỘT LẦN: thẻ VIB Max bị áp lại mốc đầu kỳ cũ 6.033.834đ (chốt 13/11/2026) sau khi đồng bộ file đã đặt về 0đ
  //     tính từ đầu lịch sử → 53 giao dịch 08/10–13/11 bị bỏ khỏi dư nợ (hụt 958.312đ). Đặt lại mốc 0đ trước giao dịch đầu tiên.
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.vibOpeningFixV1) return;
    const vib = data.cards.find(c => /vib/i.test(`${c.name} ${c.bank || ''}`) && plus.openings?.[c.id]?.balance === 6_033_834);
    const op = vib ? plus.openings[vib.id] : undefined;
    if (!vib || !op || op.date < '2026-11-01') {
      updatePlus({ vibOpeningFixV1: true });
      return;
    }
    const first = data.records
      .filter(r => r.accountId === vib.id && r.date)
      .reduce((m, r) => (r.date < m ? r.date : m), op.date);
    const d = new Date(first + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - 1);
    const date = d.toISOString().slice(0, 10);
    updatePlus(prev => ({ vibOpeningFixV1: true, openings: { ...(prev.openings || {}), [vib.id]: { balance: 0, date, setAt: Date.now() } } }));
    showToast('success', `Đã gỡ mốc đầu kỳ cũ của thẻ ${vib.name}`, `6.033.834 ₫ (chốt ${op.date.split('-').reverse().join('/')}) → 0 ₫ từ ${date.split('-').reverse().join('/')} · dư nợ sẽ tự tính lại`);
  }, [ready, user, plusCloudState, plus.vibOpeningFixV1, plus.openings, data.cards]);

  // 1q) MỘT LẦN: Claude Pro / ANTHROPIC* CLAUDE SUB trên thẻ VIB tính theo USD như sao kê 19/11/2026
  //     (gốc 579.275đ + phí ngoại tệ 4,4% = 25.488đ). Kỳ 19/12/2026: 22,22 USD ~25.919đ/USD →
  //     gốc 575.912đ + phí 25.340đ = 601.252đ (tạm tính chờ sao kê T01/2027). Không đụng 2 dòng 19/11.
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.claudeFxDec2026V1) return;
    const plain = (x?: string) => removeVietnameseAccents(x || '').toLowerCase();
    const vibIds = new Set(data.cards.filter(c => plain(`${c.name} ${c.bank || ''}`).includes('vib')).map(c => c.id));
    const onDay = data.records.filter(
      r => r.accountId && vibIds.has(r.accountId) && r.type === 'out' && r.date === '2026-12-19' && !(plus.deletedTxIds || {})[r.id]
    );
    const isFee = (r: { note?: string }) => /phi giao dich ngoai te|ngoai te/.test(plain(r.note));
    const main = onDay.find(r => !isFee(r) && /claude|anthropic/.test(plain(r.note)));
    const fee = onDay.find(r => isFee(r));
    // Tỷ giá suy từ chênh lệch dư nợ trên app VIB: 575.912 / 22,22 ≈ 25.918,64đ/USD (≈ 25.919)
    const FX = { amountUsd: 22.22, exchangeRate: 25_918.64, fxFeeRate: DEFAULT_FX_FEE_RATE };
    const BASE = 575_912;
    const FEE = Math.round(BASE * FX.fxFeeRate); // 25.340
    const claudeRecs = data.recs.filter(r => r.type === 'out' && /claude|anthropic/.test(plain(r.name)));
    updatePlus(prev => {
      const next = { ...(prev.recurringFx || {}) };
      claudeRecs.forEach(r => (next[r.id] = FX));
      return { claudeFxDec2026V1: true, recurringFx: next, fxLastRate: FX.exchangeRate };
    });
    const total = computeFx(FX.amountUsd, FX.exchangeRate, FX.fxFeeRate).totalVnd;
    claudeRecs.forEach(r => r.amount !== total && updateRecurring(r.id, { amount: total }));
    if (!main) return;
    updateTransaction(main.id, {
      amount: BASE,
      cat: 'thue_bao',
      note: 'Mua Hàng / ANTHROPIC* CLAUDE SUB (-22.22 USD, tạm tính) – tạm tính chờ sao kê T01/2027',
    });
    const feeNote = 'Phí Giao Dịch Ngoại Tệ (4,4% tạm tính - Claude Pro T12) – tạm tính chờ sao kê T01/2027';
    // Ghi dòng phí sau khi dòng gốc đã cập nhật xong (tránh tính số dư thẻ trên bản cũ)
    window.setTimeout(() => {
      if (fee) updateTransaction(fee.id, { amount: FEE, cat: 'thue_bao', note: feeNote });
      else addTransaction({ type: 'out', cat: 'thue_bao', amount: FEE, date: '2026-12-19', note: feeNote, accountId: main.accountId });
    }, 1200);
    showToast(
      'success',
      'Đã tách Claude Pro 19/12 theo USD',
      `22,22 USD × ~25.919 = ${formatVND(BASE)} + phí ngoại tệ 4,4% ${formatVND(FEE)} = ${formatVND(BASE + FEE)} (tạm tính chờ sao kê T01/2027)`
    );
  }, [ready, user, plusCloudState, plus.claudeFxDec2026V1]);

  // 1r) MỘT LẦN: 2 đơn Shopee sát ngày chốt 15/12/2026 trên thẻ VIB (ADCBook 14/12 · 105.449đ, LIFE Mi 15/12 · 94.423đ)
  //     ngân hàng chưa hạch toán → không nằm trong sao kê T12 (10.567.154đ) → chuyển sang "Kỳ sao kê sau".
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.vibStmtNextDec2026V1) return;
    const plain = (x?: string) => removeVietnameseAccents(x || '').toLowerCase();
    const vibIds = new Set(data.cards.filter(c => plain(`${c.name} ${c.bank || ''}`).includes('vib')).map(c => c.id));
    const targets: [string, number][] = [
      ['2026-12-14', 105_449],
      ['2026-12-15', 94_423],
    ];
    const ids = targets
      .map(([d, amt]) =>
        data.records.find(r => r.accountId && vibIds.has(r.accountId) && r.type === 'out' && r.date === d && Math.round(r.amount) === amt)
      )
      .filter(Boolean)
      .map(r => r!.id);
    updatePlus(prev => ({
      vibStmtNextDec2026V1: true,
      stmtOverrides: { ...prev.stmtOverrides, ...Object.fromEntries(ids.map(id => [id, 'next' as const])) },
    }));
    if (ids.length)
      showToast('success', `Đã chuyển ${ids.length} đơn Shopee 14–15/12 sang Kỳ sao kê sau`, 'VIB chưa hạch toán 2 đơn này → số chốt sao kê T12 khớp app VIB.');
  }, [ready, user, plusCloudState, plus.vibStmtNextDec2026V1]);

  const vibMergeTimer = useRef<number | null>(null);
  // 1v) MỘT LẦN: VIB 12/12/2026 — "Mua Hàng / Shopee 1.109.400đ" (đang ghi là Bỉm) là ĐƠN GỘP 8 món nhiều shop:
  //     5 món đã nhận (ADCBook 105.449 · LIFE Mi 94.423 · VoiSport 251.599 · 2 đồ chơi 19.245 + 68.449 = 539.165đ)
  //     + 3 món huỷ, ngân hàng hoàn cùng ngày (228.935 + 268.704 + 72.596 = 570.235đ). 539.165 + 570.235 = 1.109.400 ✔
  //     Giữ NGUYÊN 1 dòng thanh toán như sao kê; liệt kê 8 món bên trong (3 món "Đã huỷ · đã hoàn"),
  //     nối 3 khoản hoàn vào đúng món; xoá 5 dòng ghi riêng đang bị tính trùng.
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.vibShopeeMerge1212V1) return;
    const plain = (x?: string) => removeVietnameseAccents(x || '').toLowerCase();
    const vibIds = new Set(data.cards.filter(c => plain(`${c.name} ${c.bank || ''}`).includes('vib')).map(c => c.id));
    const onVib = (r: Transaction) => Boolean(r.accountId && vibIds.has(r.accountId));
    const used = new Set<string>();
    const pick = (f: (r: Transaction) => boolean) => {
      const r = data.records.find(x => !used.has(x.id) && onVib(x) && f(x));
      if (r) used.add(r.id);
      return r;
    };
    const gross = pick(r => r.type === 'out' && r.date === '2026-12-12' && Math.round(r.amount) === 1_109_400);
    const refunds = [228_935, 268_704, 72_596].map(a => pick(r => r.type === 'refund' && r.date === '2026-12-12' && Math.round(r.amount) === a));
    const items = [105_449, 94_423, 251_599, 19_245, 68_449].map(a =>
      pick(r => r.type === 'out' && r.date >= '2026-12-12' && r.date <= '2026-12-20' && Math.round(r.amount) === a)
    );
    if (!gross || refunds.some(x => !x) || items.some(x => !x)) {
      updatePlus({ vibShopeeMerge1212V1: true });
      return;
    }
    const sid = (n: number) => `it_vib1212_${n}`;
    const splitItems = [
      ...items.map((r, n) => ({ id: sid(n), name: (r!.note || '').replace(/^Shopee - /, ''), amount: r!.amount, cat: r!.cat, beneficiary: r!.beneficiary })),
      ...refunds.map((r, n) => ({ id: sid(10 + n), name: VIB1212_CANCELLED[n], amount: r!.amount, cat: 'mua_sam' })),
    ];
    // Khoản mua hộ (VoiSport) đã thu tiền: giữ dấu đã thu cho lần thu gộp
    updatePlus(prev => {
      const ov = { ...prev.stmtOverrides };
      items.forEach(x => delete ov[x!.id]);
      const links = { ...prev.refundLinks };
      refunds.forEach((r, n) => (links[r!.id] = { txId: gross.id, itemId: sid(10 + n) }));
      return {
        vibShopeeMerge1212V1: true,
        stmtOverrides: ov,
        txSplits: { ...prev.txSplits, [gross.id]: splitItems },
        refundLinks: links,
      };
    });
    updateTransaction(gross.id, { cat: 'mua_sam', note: 'Mua Hàng / Shopee – đơn gộp 8 món (5 nhận · 3 huỷ)' });
    // Đợi bản cập nhật dòng gốc ghi xong rồi mới xoá 5 dòng trùng (tránh ghi đè số dư thẻ)
    vibMergeTimer.current = window.setTimeout(() => deleteTransactions(items.map(x => x!.id)), 1500);
    showToast(
      'success',
      'Đơn Shopee 1.109.400đ (VIB 12/12) đã tách đúng 8 món',
      '5 món đã nhận · 3 món "Đã huỷ · đã hoàn tiền". Xoá 5 dòng ghi riêng bị trùng → chi tiêu & dư nợ VIB giảm 539.165đ.'
    );
  }, [ready, user, plusCloudState, plus.vibShopeeMerge1212V1]);

  // 1w) MỘT LẦN: máy đã chạy bản cũ của 1v (xoá dòng tổng + 3 dòng hoàn, chỉ còn 5 món lẻ ngày 12/12)
  //     → dựng lại đúng 1 lần thanh toán 1.109.400đ gồm 8 món (5 nhận · 3 "Đã huỷ · đã hoàn" có tên món),
  //     ghi lại 3 khoản hoàn nối vào đúng món, rồi gỡ 5 dòng lẻ. Dư nợ thẻ không đổi (+1.109.400 − 570.235 − 539.165 = 0).
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || !plus.vibShopeeMerge1212V1 || plus.vibShopeeBundle1212V2) return;
    const plain = (x?: string) => removeVietnameseAccents(x || '').toLowerCase();
    const vib = data.cards.find(c => plain(`${c.name} ${c.bank || ''}`).includes('vib'));
    const done = () => updatePlus({ vibShopeeBundle1212V2: true });
    if (!vib) return done();
    const onDay = (r: Transaction) => r.accountId === vib.id && r.date === '2026-12-12';
    // Đã có đơn gộp (bản mới của 1v) → chỉ đặt lại tên món huỷ
    const bundled = data.records.find(r => onDay(r) && r.type === 'out' && Math.round(r.amount) === 1_109_400 && plus.txSplits?.[r.id]?.length);
    if (bundled) {
      updatePlus(prev => ({
        vibShopeeBundle1212V2: true,
        txSplits: {
          ...prev.txSplits,
          [bundled.id]: (prev.txSplits[bundled.id] || []).map(it => {
            const k = ['it_vib1212_10', 'it_vib1212_11', 'it_vib1212_12'].indexOf(it.id);
            return k >= 0 ? { ...it, name: VIB1212_CANCELLED[k] } : it;
          }),
        },
      }));
      return;
    }
    if (data.records.some(r => onDay(r) && r.type === 'out' && Math.round(r.amount) === 1_109_400)) return done();
    const used = new Set<string>();
    const items = [105_449, 94_423, 251_599, 19_245, 68_449].map(a => {
      const r = data.records.find(x => !used.has(x.id) && onDay(x) && x.type === 'out' && Math.round(x.amount) === a);
      if (r) used.add(r.id);
      return r;
    });
    if (items.some(x => !x)) return done();
    const created: Transaction[] = [];
    const base = { accountId: vib.id, date: '2026-12-12' };
    importBankItems(
      [
        { kind: 'tx', tx: { ...base, type: 'out', cat: 'mua_sam', amount: 1_109_400, note: 'Mua Hàng / Shopee – đơn gộp 8 món (5 nhận · 3 huỷ)' } },
        ...[228_935, 268_704, 72_596].map((amount, n) => ({
          kind: 'tx' as const,
          tx: { ...base, type: 'refund' as const, cat: 'mua_sam', amount, note: `Hoàn Trả Mua Hàng / Shopee – ${VIB1212_CANCELLED[n]}` },
        })),
      ],
      created
    );
    const gross = created.find(t => t.type === 'out');
    const rfs = created.filter(t => t.type === 'refund');
    if (!gross || rfs.length !== 3) return done();
    const sid = (n: number) => `it_vib1212_${n}`;
    updatePlus(prev => {
      const links = { ...prev.refundLinks };
      rfs.forEach((r, n) => (links[r.id] = { txId: gross.id, itemId: sid(10 + n) }));
      const ov = { ...prev.stmtOverrides };
      items.forEach(x => delete ov[x!.id]);
      return {
        vibShopeeBundle1212V2: true,
        stmtOverrides: ov,
        refundLinks: links,
        txSplits: {
          ...prev.txSplits,
          [gross.id]: [
            ...items.map((r, n) => ({ id: sid(n), name: (r!.note || '').replace(/^Shopee - /, ''), amount: r!.amount, cat: r!.cat, beneficiary: r!.beneficiary })),
            ...rfs.map((r, n) => ({ id: sid(10 + n), name: VIB1212_CANCELLED[n], amount: r.amount, cat: 'mua_sam' })),
          ],
        },
      };
    });
    vibMergeTimer.current = window.setTimeout(() => deleteTransactions(items.map(x => x!.id)), 1500);
    showToast('success', 'Đơn Shopee 12/12 (VIB) đã gộp lại đủ 8 món', '5 món đã nhận + 3 món "Đã huỷ · đã hoàn tiền" ghi rõ tên. Dư nợ thẻ không đổi.');
  }, [ready, user, plusCloudState, plus.vibShopeeMerge1212V1, plus.vibShopeeBundle1212V2]);

  // 1x) MỘT LẦN: VIB 04/12 — hoàn 197.460đ là phần huỷ trong đơn The Body Shop 828.479đ cùng ngày
  //     (đơn thực nhận 631.019đ theo lịch sử Shopee: 828.479 − 631.019 = 197.460) → nối khoản hoàn vào đơn đó.
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.vibBodyShopRefundV1) return;
    const plain = (x?: string) => removeVietnameseAccents(x || '').toLowerCase();
    const vibIds = new Set(data.cards.filter(c => plain(`${c.name} ${c.bank || ''}`).includes('vib')).map(c => c.id));
    const on = (r: Transaction) => Boolean(r.accountId && vibIds.has(r.accountId) && r.date === '2026-12-04');
    const rf = data.records.find(r => on(r) && r.type === 'refund' && Math.round(r.amount) === 197_460);
    const buy = data.records.find(r => on(r) && r.type === 'out' && Math.round(r.amount) === 828_479);
    updatePlus(prev => ({
      vibBodyShopRefundV1: true,
      ...(rf && buy && !prev.refundLinks[rf.id] ? { refundLinks: { ...prev.refundLinks, [rf.id]: { txId: buy.id } } } : {}),
    }));
  }, [ready, user, plusCloudState, plus.vibBodyShopRefundV1]);

  // 1y) MỘT LẦN: ghi đủ tên món cho các dòng "Mua Hàng / Shopee" chung chung (và khoản hoàn đi kèm),
  //     tách đơn 2 món (Aiwibi 14/10, Body Shop + HIOHYU 04/12) & nối khoản hoàn vào đúng món. Chỉ đổi ghi chú, không đổi số tiền.
  const shopeeNamesTimer = useRef<number | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.shopeeNamesV1) return;
    if (shopeeNamesTimer.current) return;
    shopeeNamesTimer.current = window.setTimeout(() => {
      const recs = dataRef.current.records;
      const plain = (x?: string) => removeVietnameseAccents(x || '').toLowerCase();
      const vibIds = new Set(dataRef.current.cards.filter(c => plain(`${c.name} ${c.bank || ''}`).includes('vib')).map(c => c.id));
      const used = new Set<string>();
      const find = (type: 'out' | 'refund', date: string, amount: number, generic: boolean) => {
        const r = recs.find(
          x =>
            !used.has(x.id) && x.type === type && x.date === date && Math.round(x.amount) === amount &&
            Boolean(x.accountId && vibIds.has(x.accountId)) &&
            (!generic || /^(hoan tra )?mua hang \/ shopee$/.test(plain(x.note).trim()))
        );
        if (r) used.add(r.id);
        return r;
      };
      const noteUpd: [string, string][] = [];
      const splits: Record<string, TxSplitItem[]> = {};
      const links: Record<string, { txId: string; itemId?: string }> = {};
      let n = 0;
      SHOPEE_FIXES.forEach((f, fi) => {
        const buy = find('out', f.date, f.amount, !f.keepNote);
        if (!buy) return;
        n++;
        if (!f.keepNote) noteUpd.push([buy.id, f.note]);
        const ids = (f.items || []).map((_, k) => `it_shp${fi}_${k}`);
        if (f.items) {
          splits[buy.id] = f.items.map((it, k) => ({
            id: ids[k],
            name: it.name,
            amount: it.amount,
            cat: it.cat || buy.cat,
            ...(buy.beneficiary && !it.cancelled ? { beneficiary: buy.beneficiary } : {}),
          }));
        }
        (f.refunds || []).forEach(rf => {
          const r = find('refund', rf.date, rf.amount, false);
          if (!r) return;
          const label = rf.item !== undefined && f.items ? f.items[rf.item].name : (f.note || buy.note || '').replace(/^Shopee\s*[-–]\s*/, '');
          if (/^hoan tra mua hang \/ shopee$/.test(plain(r.note).trim())) noteUpd.push([r.id, `Hoàn Trả Shopee – ${label}`]);
          links[r.id] = { txId: buy.id, ...(rf.item !== undefined ? { itemId: ids[rf.item] } : {}) };
        });
      });
      noteUpd.forEach(([id, note]) => updateTransaction(id, { note }));
      updatePlus(prev => {
        const txSplits = { ...prev.txSplits };
        Object.entries(splits).forEach(([k, v]) => { if (!txSplits[k]?.length) txSplits[k] = v; });
        // Đặt lại tên 3 món huỷ của đơn gộp VIB 12/12
        Object.keys(txSplits).forEach(k => {
          txSplits[k] = txSplits[k].map(it => {
            const j = ['it_vib1212_10', 'it_vib1212_11', 'it_vib1212_12'].indexOf(it.id);
            return j >= 0 ? { ...it, name: VIB1212_CANCELLED[j] } : it;
          });
        });
        return { shopeeNamesV1: true, txSplits, refundLinks: { ...prev.refundLinks, ...links } };
      });
      if (n) showToast('success', `Đã ghi đủ tên ${n} đơn Shopee`, 'Các dòng "Mua Hàng / Shopee" chung chung nay có tên shop & món; món huỷ ghi rõ "Đã huỷ · đã hoàn".');
    }, 3000);
  }, [ready, user, plusCloudState, plus.shopeeNamesV1]);

  // 1z) MỘT LẦN: VIB 12/12 530.236đ = 3 món đặt lại sau khi huỷ trong đơn gộp 1.109.400đ (cùng ngày, voucher khác):
  //     HIOHYU 213.935 + AONIJIE 253.704 + haostonetiu 62.597. Hai dòng lẻ HIOHYU (19/12) & AONIJIE (20/12) là ghi trùng
  //     (sao kê VIB không có khoản riêng) → gộp vào đơn & gỡ dòng lẻ.
  const vib530Timer = useRef<number | null>(null);
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.vib530BundleV1) return;
    const plain = (x?: string) => removeVietnameseAccents(x || '').toLowerCase();
    const vibIds = new Set(data.cards.filter(c => plain(`${c.name} ${c.bank || ''}`).includes('vib')).map(c => c.id));
    const onVib = (r: Transaction) => Boolean(r.accountId && vibIds.has(r.accountId));
    const main = data.records.find(r => onVib(r) && r.type === 'out' && r.date === '2026-12-12' && Math.round(r.amount) === 530_236);
    if (!main || plus.txSplits?.[main.id]?.length) return void updatePlus({ vib530BundleV1: true });
    const dup = (a: number) => data.records.find(r => onVib(r) && r.type === 'out' && r.id !== main.id && Math.round(r.amount) === a && r.date >= '2026-12-12' && r.date <= '2026-12-31');
    const h = dup(213_935), a = dup(253_704);
    const nm = (r: Transaction | undefined, fb: string) => (r?.note || '').replace(/^Shopee\s*-\s*/, '') || fb;
    const items: TxSplitItem[] = [
      { id: 'it_vib530_0', name: nm(h, 'HIOHYU - Trò chơi cầm tay cho trẻ 6-12 tuổi (lưới Schulte)'), amount: 213_935, cat: h?.cat || 'con_do_dung', ...((h?.beneficiary || main.beneficiary) ? { beneficiary: h?.beneficiary || main.beneficiary } : {}) },
      { id: 'it_vib530_1', name: nm(a, 'AONIJIE Running Store - Túi Trekking E4432 chống nước'), amount: 253_704, cat: a?.cat || 'cho_vay', ...(a?.beneficiary ? { beneficiary: a.beneficiary } : {}) },
      { id: 'it_vib530_2', name: 'haostonetiu.vn - Đồ chơi phân loại màu sắc cảm giác (đặt lại)', amount: 62_597, cat: main.cat, ...(main.beneficiary ? { beneficiary: main.beneficiary } : {}) },
    ];
    const del = [h, a].filter(Boolean).map(x => x!.id);
    updatePlus(prev => {
      const ov = { ...prev.stmtOverrides };
      del.forEach(id => delete ov[id]);
      return { vib530BundleV1: true, stmtOverrides: ov, txSplits: { ...prev.txSplits, [main.id]: items } };
    });
    updateTransaction(main.id, { note: 'Mua Hàng / Shopee – đơn 3 món đặt lại sau khi huỷ (12/12)' });
    if (del.length) vib530Timer.current = window.setTimeout(() => deleteTransactions(del), 1500);
    showToast('success', 'Đơn Shopee 530.236đ (VIB 12/12) đã tách 3 món', del.length ? `Gỡ ${del.length} dòng ghi trùng (HIOHYU / AONIJIE) — dư nợ thẻ khớp sao kê hơn.` : 'HIOHYU · AONIJIE · haostonetiu.');
  }, [ready, user, plusCloudState, plus.vib530BundleV1]);

  // 1za) MỘT LẦN: 2 dòng "Mua Hàng / Shopee" mã MCC 5814 (Fast Food) trên sao kê VIB là đơn ShopeeFood
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.shopeeFoodNamesV1) return;
    const plain = (x?: string) => removeVietnameseAccents(x || '').toLowerCase();
    const vibIds = new Set(data.cards.filter(c => plain(`${c.name} ${c.bank || ''}`).includes('vib')).map(c => c.id));
    [['2026-10-17', 96_600], ['2026-11-12', 53_000]].forEach(([d, a]) => {
      const r = data.records.find(x => x.type === 'out' && x.date === d && Math.round(x.amount) === a && Boolean(x.accountId && vibIds.has(x.accountId)) && plain(x.note).trim() === 'mua hang / shopee');
      if (r) updateTransaction(r.id, { note: 'ShopeeFood – đặt đồ ăn (sao kê: Mua Hàng / Shopee · Fast Food)' });
    });
    updatePlus({ shopeeFoodNamesV1: true });
  }, [ready, user, plusCloudState, plus.shopeeFoodNamesV1]);

  // 1t) Kế hoạch V6 — MỘT LẦN (theo chi tiêu thật T11–T12/2026):
  //     NEC 22 (10,5tr) · EDUC 18 (8,6tr) · PLAY 3 · GIVE 3 · FFA 0 · LTS 54 (gồm Quỹ Tết); chi tối đa ~22tr/tháng
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.familyPlanV6Applied || plus.categoryCapsV7Applied) return;
    updateSettings({
      jarTargets: { nec: 22, educ: 18, play: 3, give: 3, ffa: 0, lts: 54 },
      budget: 22_000_000,
      goal: 'Chi tối đa 22 triệu/tháng, để dành phần còn lại (gồm Quỹ Tết)',
    });
    updatePlus({ familyPlanV6Applied: true });
    showToast('success', 'Đã áp mức 6 hũ mới', 'NEC 22 · EDUC 18 · PLAY 3 · GIVE 3 · FFA 0 · LTS 54');
  }, [ready, user, plusCloudState, plus.familyPlanV6Applied]);

  // 1u) MỘT LẦN: trần chi theo nhóm V7 — tách "Sữa & bỉm" (cố định 5,7tr: Aptamil dị ứng 3–4 lon, 2 thùng sữa tươi, bỉm)
  //     khỏi "Đồ chơi, quần áo bé" (800k); tổng 22,7tr. 6 hũ: NEC 26 · EDUC 18 · PLAY 3 · GIVE 3 · FFA 0 · LTS 50
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.categoryCapsV7Applied) return;
    updatePlus(prev => {
      const base = prev.categoryCaps?.length ? prev.categoryCaps : DEFAULT_CATEGORY_CAPS;
      const def = (id: string) => DEFAULT_CATEGORY_CAPS.find(c => c.id === id)!;
      let caps = base.map(c => {
        if (c.id === 'be') return { ...def('be'), cats: [...def('be').cats] };
        return CAPS_V7[c.id] !== undefined ? { ...c, amount: CAPS_V7[c.id], cats: [...c.cats] } : c;
      });
      if (!caps.some(c => c.id === 'be_do')) {
        const extra = { ...def('be_do'), cats: [...def('be_do').cats] };
        const moved = new Set(extra.cats);
        caps = caps.map(c => ({ ...c, cats: c.cats.filter(k => !moved.has(k)) }));
        const at = caps.findIndex(c => c.id === 'be');
        caps.splice(at >= 0 ? at + 1 : caps.length, 0, extra);
      }
      return {
        categoryCaps: caps,
        categoryCapsReviewedMonth: getTodayDateString().slice(0, 7),
        categoryCapsV6Applied: true,
        categoryCapsV7Applied: true,
      };
    });
    updateSettings({
      jarTargets: { nec: 26, educ: 18, play: 3, give: 3, ffa: 0, lts: 50 },
      budget: 23_000_000,
      goal: 'Chi tối đa 23 triệu/tháng (sữa & bỉm bé 5,7tr), để dành phần còn lại (gồm Quỹ Tết)',
    });
    showToast('success', 'Đã chỉnh lại trần cho sữa & bỉm bé', 'Sữa & bỉm 5,7tr · Đồ chơi, quần áo bé 800k · Tổng 22,7tr · NEC 26% · LTS 50%');
  }, [ready, user, plusCloudState, plus.categoryCapsV7Applied]);

  // 1s) MỘT LẦN: "Học can thiệp" (con) là chi GIÁO DỤC → hũ EDUC. Bỏ gán tay hũ NEC cũ nếu có.
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.categoryEducFixV1) return;
    const ov = plus.categoryOverrides?.con_hoc_can_thiep;
    updatePlus(prev => {
      const cur = prev.categoryOverrides?.con_hoc_can_thiep;
      if (!cur || cur.jar !== 'nec') return { categoryEducFixV1: true };
      const { jar: _drop, ...rest } = cur;
      return { categoryEducFixV1: true, categoryOverrides: { ...prev.categoryOverrides, con_hoc_can_thiep: rest } };
    });
    if (ov?.jar === 'nec') showToast('success', 'Học can thiệp → hũ EDUC (Giáo dục)', 'Đã bỏ gán hũ NEC cũ cho danh mục này.');
  }, [ready, user, plusCloudState, plus.categoryEducFixV1]);

  // 1o) Dư nợ thẻ tín dụng = Số dư đầu kỳ + phát sinh sau mốc (gồm chi, hoàn tiền, cashback, khoản trả thẻ từ ví khác).
  //     Bản cũ chặn dư nợ ≥ 0 sau từng thao tác → khi dư nợ đang 0 mà ghi hoàn tiền / cashback thì phần đó bị "nuốt".
  //     Sau khi dữ liệu ổn định vài giây, nếu dư nợ đang lưu lệch so với sổ giao dịch → tự tính lại.
  //     An toàn: chỉ chạy khi Sổ Plus (chứa mốc đầu kỳ) đã tải xong từ đám mây, và BỎ QUA thẻ có giao dịch
  //     ghi lùi trước mốc sau khi mốc được đặt (mốc có thể đã cũ → tính lại sẽ làm hụt dư nợ).
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off')) return;
    const del = plus.deletedTxIds || {};
    const timer = window.setTimeout(() => {
      data.cards.forEach(c => {
        const op = plus.openings?.[c.id];
        if (!op) return;
        const backfilled = data.records.some(
          r =>
            r.accountId === c.id &&
            (r.date || '') <= op.date &&
            (r.createdAt || 0) > (op.setAt || 0) &&
            !(del[r.id] !== undefined && (r.createdAt || 0) <= del[r.id])
        );
        if (backfilled) return;
        // Đám mây chỉ cho lưu dư nợ ≥ 0 (thẻ đang dư có → 0)
        const should = Math.max(0, Math.round(derivedBalance(data, c.id, op, plus.deletedTxIds)));
        const stored = Math.round(Number(c.currentBalance) || 0);
        if (should === stored) return;
        updateCreditCard(c.id, { currentBalance: should });
        showToast('info', `Đã tính lại dư nợ thẻ ${c.name} theo sổ giao dịch`, `${formatVND(stored)} → ${formatVND(should)}`);
      });
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [ready, user, plusCloudState, data.cards, data.records, plus.openings, plus.deletedTxIds]);

  // 1n) MỘT LẦN: khoản Claude Pro 19/12/2026 trên thẻ VIB bị ghi nhầm 579.275đ (số của dòng 19/11 đã khớp sao kê)
  //     → trả về 600.000đ tạm tính, chờ sao kê T01/2027 xác nhận tỷ giá & phí ngoại tệ.
  //     Không đụng dòng đồng bộ từ file (mã …_bk_…) như "Mua Hàng / ANTHROPIC* CLAUDE SUB" 19/11 & phí ngoại tệ.
  useEffect(() => {
    if (!ready || plus.claudeDec2026FixV1) return;
    const vibIds = new Set(data.cards.filter(c => removeVietnameseAccents(c.name).toLowerCase().includes('vib')).map(c => c.id));
    const wrong = data.records.filter(
      r =>
        r.accountId &&
        vibIds.has(r.accountId) &&
        r.type === 'out' &&
        r.date === '2026-12-19' &&
        Math.round(r.amount) === 579_275 &&
        !r.id.includes('_bk_') &&
        removeVietnameseAccents(`${r.note || ''}`).toLowerCase().includes('claude')
    );
    wrong.forEach(r => updateTransaction(r.id, { amount: 600_000 }));
    data.recs
      .filter(r => removeVietnameseAccents(r.name).toLowerCase().includes('claude') && Math.round(r.amount) === 579_275)
      .forEach(r => updateRecurring(r.id, { amount: 600_000 }));
    updatePlus({ claudeDec2026FixV1: true });
    if (wrong.length) showToast('info', 'Đã trả khoản Claude Pro 19/12 về 600.000đ', 'Tạm tính — chờ sao kê T01/2027 xác nhận tỷ giá & phí ngoại tệ.');
  }, [ready, plus.claudeDec2026FixV1]);

  // 1k) MỘT LẦN: đặt lại bộ trần chi tiêu chuẩn (tổng 31,2tr = 65% thu nhập, giữ 35% tiết kiệm)
  useEffect(() => {
    if (!ready || plus.categoryCapsResetV2) return;
    updatePlus({
      categoryCaps: DEFAULT_CATEGORY_CAPS.map(c => ({ ...c, cats: [...c.cats] })),
      categoryCapsReviewedMonth: getTodayDateString().slice(0, 7),
      categoryCapsResetV2: true,
    });
    showToast('success', 'Đã đặt lại trần chi tiêu theo nhóm', 'Tổng 31.200.000đ · Điện nước mạng 3tr · Ăn ngoài 3tr · Cá nhân 2,1tr');
  }, [ready, plus.categoryCapsResetV2]);

  // 1l) Phương án cân bằng V5 — MỘT LẦN (không ghi đè lại nếu sau này bạn tự sửa):
  //     chi tối đa 26tr/tháng, tiết kiệm 46% (22tr) trên 48tr
  useEffect(() => {
    if (!ready || plus.familyPlanV5Applied) return;
    updateSettings({
      jarTargets: { ...DEFAULT_JARS },
      budget: 26_000_000,
      goal: 'Tiết kiệm 46% thu nhập (22 triệu/tháng)',
    });
    // Claude Pro & YouTube Premium → Thuê bao (nhóm Cá nhân), không lẫn vào Học phí của Bun
    data.recs.forEach(r => {
      const n = removeVietnameseAccents(r.name).toLowerCase();
      const isSub = r.id === 'rec_mwxeznygr6z5' || r.id === 'rec_mwxeznyhbmtr' || n.includes('claude') || n.includes('youtube');
      if (isSub && r.cat !== 'thue_bao') updateRecurring(r.id, { cat: 'thue_bao' });
    });
    updatePlus(prev => ({
      monthlyIncome: prev.monthlyIncome || 48_000_000,
      savingsTargetPct: 46,
      buffer: { ...prev.buffer, dailyEssential: 100_000 },
      categoryCaps: DEFAULT_CATEGORY_CAPS.map(c => ({ ...c, cats: [...c.cats] })),
      categoryCapsReviewedMonth: getTodayDateString().slice(0, 7),
      categoryCapsResetV2: true,
      familyPlanV5Applied: true,
    }));
    showToast(
      'success',
      'Đã áp dụng phương án ngân sách cân bằng',
      '6 hũ LTS 46 · NEC 31 · EDUC 16 · PLAY 4 · GIVE 3 · Trần chi 26tr · Sinh hoạt 100k/ngày'
    );
  }, [ready, plus.familyPlanV5Applied]);

  // 1m) Trần quẹt thẻ V3 — MỘT LẦN (kể cả khi đang trống): VIB 6tr · HSBC 4tr · Tech Visa 3tr
  useEffect(() => {
    if (!ready || plus.cardLimitsV3Applied) return;
    const norm = (n: string) => removeVietnameseAccents(n).toLowerCase();
    const find = (id: string, kw: string) => data.cards.find(c => c.id === id) || data.cards.find(c => norm(c.name).includes(kw));
    const set: Record<string, number> = {};
    const vib = find('card_mwak418qxlm4', 'vib');
    const hsbc = find('card_mwak23ykca4t', 'hsbc');
    const tech = find('card_mwak00rhu2a8', 'tech');
    if (vib) set[vib.id] = 6_000_000;
    if (hsbc) set[hsbc.id] = 4_000_000;
    if (tech) set[tech.id] = 3_000_000;
    updatePlus(prev => ({ cardSelfLimits: { ...prev.cardSelfLimits, ...set }, cardSelfLimitsSeeded: true, cardLimitsV3Applied: true }));
    if (Object.keys(set).length) showToast('success', 'Đã cập nhật trần quẹt thẻ', 'VIB Max 6tr · HSBC 4tr · Tech Visa 3tr (tổng 13tr)');
  }, [ready, plus.cardLimitsV3Applied]);

  // 1n) Trần quẹt thẻ V4 — MỘT LẦN, theo chi tiêu thực tế & kế hoạch V7 (22,7tr/tháng):
  //     VIB Max (Shopee: sữa Aptamil + bỉm 5,7tr, đồ bé 0,8tr, sinh hoạt/cá nhân ~1tr) 7,5tr ·
  //     Tech Visa (hoá đơn điện nước ~3tr + nhà thuốc) 3,5tr · HSBC (WinMart, siêu thị) 1,5tr. Mua hộ không tính vào trần.
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.cardLimitsV4Applied) return;
    const norm = (n: string) => removeVietnameseAccents(`${n}`).toLowerCase();
    const find = (kw: string) => data.cards.find(c => norm(`${c.name} ${c.bank || ''}`).includes(kw));
    const set: Record<string, number> = {};
    const vib = find('vib'), tech = find('tech'), hsbc = find('hsbc');
    if (vib) set[vib.id] = 7_500_000;
    if (tech) set[tech.id] = 3_500_000;
    if (hsbc) set[hsbc.id] = 1_500_000;
    updatePlus(prev => ({ cardSelfLimits: { ...prev.cardSelfLimits, ...set }, cardSelfLimitsSeeded: true, cardLimitsV3Applied: true, cardLimitsV4Applied: true }));
    if (Object.keys(set).length) showToast('success', 'Đã cập nhật trần quẹt thẻ theo thực tế', 'VIB Max 7,5tr (Shopee, sữa bỉm) · Tech Visa 3,5tr (hoá đơn) · HSBC 1,5tr (siêu thị) — tổng 12,5tr/kỳ');
  }, [ready, user, plusCloudState, plus.cardLimitsV4Applied]);

  // 1o2) Trần VIB Max 9,5tr (đã quẹt tính giống ngân hàng, gồm ~2tr đồ mua hộ) — MỘT LẦN
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.cardLimitVib95Applied) return;
    const vib = data.cards.find(c => removeVietnameseAccents(`${c.name} ${c.bank || ''}`).toLowerCase().includes('vib'));
    updatePlus(prev => ({
      cardLimitVib95Applied: true,
      ...(vib ? { cardSelfLimits: { ...prev.cardSelfLimits, [vib.id]: 9_500_000 } } : {}),
    }));
    if (vib) showToast('success', 'Trần quẹt VIB Max: 9,5 triệu/kỳ', '7,5tr tự tiêu + ~2tr đồ mua hộ (tính giống sao kê ngân hàng)');
  }, [ready, user, plusCloudState, plus.cardLimitVib95Applied]);

  // 1o3) MỘT LẦN: VIB — các khoản ngân hàng hạch toán SAU ngày chốt 15/11 (ngày ghi sổ 14–15/11) → chuyển sang kỳ sau,
  //      để sao kê T11 khớp ngân hàng 7.060.201đ: 19.070 · 35.700 · 176.695 · 56.182 (chi) và hoàn 55.200.
  useEffect(() => {
    if (!ready || (user && plusCloudState === 'off') || plus.vibStmtShift1511V1) return;
    const vib = data.cards.find(c => removeVietnameseAccents(`${c.name} ${c.bank || ''}`).toLowerCase().includes('vib'));
    const set: Record<string, 'next'> = {};
    if (vib) {
      const pick = (type: string, date: string, amount: number) =>
        data.records.find(r => r.accountId === vib.id && r.type === type && r.date === date && Math.round(r.amount) === amount && !set[r.id]);
      ([['out', '2026-11-14', 19_070], ['out', '2026-11-15', 35_700], ['out', '2026-11-15', 176_695], ['out', '2026-11-15', 56_182], ['refund', '2026-11-15', 55_200]] as const).forEach(
        ([t, d, a]) => {
          const r = pick(t, d, a);
          if (r) set[r.id] = 'next';
        }
      );
    }
    updatePlus(prev => ({ vibStmtShift1511V1: true, stmtOverrides: { ...prev.stmtOverrides, ...set } }));
  }, [ready, user, plusCloudState, plus.vibStmtShift1511V1]);

  // 2) Tự động ghi sổ
  useEffect(() => {
    if (!ready) return;
    const run = () => {
      const today = getTodayDateString();
      if (lastRunDayRef.current === today) return;
      lastRunDayRef.current = today;
      const posted = postRef.current();
      if (posted.length === 1) {
        const p = posted[0];
        showToast('info', `Đã tự động ghi nhận: ${p.name} ${formatVND(p.amount)}`, p.sourceName ? `Vào ${p.sourceName}` : undefined);
      } else if (posted.length > 1) {
        showToast(
          'info',
          `Đã tự động ghi nhận ${posted.length} khoản định kỳ`,
          posted.map(p => `${p.name} ${formatVND(p.amount)}`).join(' · ')
        );
      }
    };
    // Đợi một nhịp để mẫu vừa tạo / dữ liệu đám mây kịp cập nhật
    const t = setTimeout(run, 600);
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearTimeout(t);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [ready]);

  // Khi danh sách khoản định kỳ thay đổi (thêm/sửa/bật lại), kiểm tra lại ngay trong ngày
  useEffect(() => {
    lastRunDayRef.current = '';
  }, [data.recs]);

  return null;
};
