// Dữ liệu mở rộng "Sổ Plus" — lưu tách biệt khỏi schema gốc `sothuchi.v1`
// để không phá vỡ dữ liệu cũ và luật bảo mật Firestore hiện có.

export type PeriodMode = 'calendar' | 'payroll';

/** Loại hành động khi tick một dòng trong checklist chia lương */
export type PaydayItemKind =
  | 'transfer' // Chuyển khoản nội bộ giữa 2 ví/tài khoản
  | 'expense' // Ghi một khoản chi vào danh mục (→ hũ tương ứng)
  | 'card' // Thanh toán sao kê thẻ tín dụng
  | 'goal'; // Trích vào Quỹ mục tiêu

export interface PaydayItem {
  id: string;
  label: string;
  amount: number;
  kind: PaydayItemKind;
  fromAccountId?: string;
  toAccountId?: string; // transfer
  cat?: string; // expense
  cardId?: string; // card
  goalId?: string; // goal
}

export interface PaydayPlan {
  id: string;
  name: string; // "Kỳ 1"
  day: number; // ngày nhận lương trong tháng (30, 10…)
  items: PaydayItem[];
}

export interface PlusData {
  version: 1;
  updatedAtMs: number;
  /** Thu nhập định mức tháng dùng làm trần ngân sách 6 hũ */
  monthlyIncome: number;
  /** Bộ lọc thời gian: tháng dương lịch hay kỳ lương */
  periodMode: PeriodMode;
  /** Ngày bắt đầu kỳ lương (mặc định 30 → 30 tháng trước – 29 tháng này) */
  payrollStartDay: number;
  paydayPlans: PaydayPlan[];
  /** Key `${planId}:${itemId}:${YYYY-MM-DD ngày lương}` → id giao dịch đã sinh (hoặc 'done') */
  paydayDone: Record<string, string>;
  /** Ngân sách chi tiêu mục tiêu mỗi kỳ cho từng thẻ tín dụng */
  cardSelfLimits: Record<string, number>;
  /** Giao dịch thẻ được chuyển kỳ sao kê thủ công: txId → kỳ */
  stmtOverrides: Record<string, 'current' | 'next'>;
  /** Đơn nhiều món: id khoản chi (1 lần thanh toán) → danh sách món bên trong */
  txSplits: Record<string, TxSplitItem[]>;
  /** Khoản hoàn tiền → hoàn cho khoản chi nào (và món nào trong đơn) */
  refundLinks: Record<string, RefundLink>;
  /** Quỹ mục tiêu ↔ Sổ tiết kiệm liên kết: goalId → depositIds */
  goalDepositLinks: Record<string, string[]>;
  /** Giao dịch hoàn tiền/voucher được cộng trả lại hũ NEC: txId → số tiền */
  cashbackToNec: Record<string, number>;
  /** Giao dịch định kỳ tự ghi đã được người dùng đóng thông báo: txId → true */
  dismissedAutoTx: Record<string, true>;
  /** Đã tạo 2 mẫu định kỳ (Claude Pro, YouTube Premium) hay chưa */
  recurringSeeded: boolean;
  /** Đổi tên / đổi hũ / ẩn danh mục: key → chỉnh sửa */
  categoryOverrides: Record<string, CategoryOverride>;
  /** Vùng đệm an toàn chờ kỳ thu nhập giữa tháng */
  buffer: IncomeBufferSettings;
  /** Khoản cho vay / mua hộ đã thu hồi: txId khoản chi → txId khoản thu (hoặc 'manual') */
  loanSettled: Record<string, string>;
  /** Mục tiêu tiết kiệm hằng tháng (% thu nhập định mức) */
  savingsTargetPct: number;
  /** Đã áp dụng kế hoạch tài chính gia đình (tỷ lệ 6 hũ 44/42/11/3 + học phí Bun) */
  familyPlanApplied: boolean;
  /** Đã áp dụng tỷ lệ tách GIVE/LTS (bộ cũ 44/37/11/5/3/0) */
  familyPlanV2Applied: boolean;
  /** Đã áp dụng tỷ lệ 6 hũ 44/32/16/5/3/0 */
  familyPlanV3Applied: boolean;
  /** Đã hoàn tác phần "bỏ HSBC khỏi vùng đệm + gắn cờ trả nợ thẻ" của bản V3 đầu tiên */
  familyPlanV3Reverted: boolean;
  /** Đã khởi tạo trần quẹt thẻ mặc định (Tech Visa 6tr · HSBC 4tr · VIB Max 5tr) */
  cardSelfLimitsSeeded: boolean;
  /** Trần chi tiêu theo nhóm (sửa tay được) */
  categoryCaps: CategoryCap[];
  /** Tháng (YYYY-MM) đã xem/xử lý gợi ý tối ưu trần */
  categoryCapsReviewedMonth: string;
  /** Đã áp dụng 6 hũ 37/35/16/8/4/0 */
  familyPlanV4Applied: boolean;
  /** Đã cập nhật trần thẻ 8/7/2,5tr và từ khoá tự chọn thẻ */
  cardLimitsV2Applied: boolean;
  /** Đã gắn "Không tính báo cáo" cho mọi giao dịch trả nợ thẻ / trả góp cũ */
  debtRepaymentExcludedV1: boolean;
  /** Đã đặt lại bộ trần chi tiêu chuẩn (31,2tr: ăn ngoài 3tr, điện nước 3tr, cá nhân 2,1tr) */
  categoryCapsResetV2: boolean;
  /** Đã khôi phục khoản Claude Pro 19/12/2026 về 600.000đ (chờ sao kê T01/2027) */
  claudeDec2026FixV1?: boolean;
  vibOpeningFixV1?: boolean;
  /** Đã tách Claude Pro 19/12/2026 thành gốc USD quy đổi + phí ngoại tệ 4,4% */
  claudeFxDec2026V1?: boolean;
  /** Đã chuyển 2 đơn Shopee 14–15/12/2026 (VIB chưa hạch toán) sang Kỳ sao kê sau */
  vibStmtNextDec2026V1?: boolean;
  /** Đã chuyển Học can thiệp sang hũ EDUC (bỏ gán NEC cũ) */
  categoryEducFixV1?: boolean;
  /** Đã áp kế hoạch 6 hũ V6 (22/18/3/3/0/54) */
  familyPlanV6Applied?: boolean;
  /** Đã áp trần chi theo nhóm V6 (tổng 22tr) */
  categoryCapsV6Applied?: boolean;
  /** Đã áp trần V7 (tách sữa bỉm bé 5,7tr) */
  categoryCapsV7Applied?: boolean;
  /** Đã gỡ đơn Shopee gộp 1.109.400đ tính trùng (VIB 12/12/2026) */
  vibShopeeMerge1212V1?: boolean;
  /** Đã dựng lại đơn gộp VIB 12/12 đủ 8 món (máy đã chạy bản cũ) */
  vibShopeeBundle1212V2?: boolean;
  /** Đã nối hoàn 197.460đ vào đơn The Body Shop 04/12 */
  vibBodyShopRefundV1?: boolean;
  /** Đã ghi đủ tên các dòng 'Mua Hàng / Shopee' chung chung */
  shopeeNamesV1?: boolean;
  /** Đã tách đơn VIB 12/12 530.236đ thành 3 món */
  vib530BundleV1?: boolean;
  shopeeFoodNamesV1?: boolean;
  /** Trần quẹt thẻ V4: VIB 7,5tr · Tech 3,5tr · HSBC 1,5tr */
  cardLimitsV4Applied?: boolean;
  cardLimitVib95Applied?: boolean;
  vibStmtShift1511V1?: boolean;
  /** Khoản định kỳ tính bằng ngoại tệ: recId → {amountUsd, exchangeRate, fxFeeRate} */
  recurringFx: Record<string, import('../utils/fx').FxConfig>;
  /**
   * Khoản định kỳ đã được bạn xác nhận là "đã ghi tay rồi": `${recId}:${YYYY-MM}` → id giao dịch bạn tự ghi.
   * Có liên kết thì app không tự ghi thêm khoản đó trong tháng (chống trùng).
   */
  recurringLinks?: Record<string, string>;
  /** Tỷ giá USD dùng gần nhất (gợi ý khi nhập tay khoản ngoại tệ) */
  fxLastRate?: number;
  /** Phương án cân bằng: chi 26tr, tiết kiệm 46% */
  familyPlanV5Applied: boolean;
  /** Trần thẻ VIB 6tr · HSBC 4tr · Tech Visa 3tr */
  cardLimitsV3Applied: boolean;
  /** Mốc chốt & khớp số dư từng tài khoản/ví */
  checkpoints: BalanceCheckpoint[];
  /** Số dư đầu kỳ + ngày chốt đầu kỳ cho từng tài khoản / ví / thẻ (id → mốc) */
  openings: import('../utils/openings').OpeningMap;
  /** Giao dịch người dùng đã xoá: txId → thời điểm xoá (ms). Dùng để không xuất CSV / gộp lại bản cũ. */
  deletedTxIds: Record<string, number>;
  /** Đã chạy dọn 5 giao dịch nháp 2024 (VIB Max) & tái tục sổ đáo hạn */
  draftCleanupV1Applied: boolean;
  /** Giá tự nhập tay theo mã: mã → { giá, ngày YYYY-MM-DD } — được giữ khi bấm cập nhật giá trong cùng ngày */
  manualPrices: Record<string, { price: number; date: string }>;
  /** Thời điểm cập nhật giá gần nhất theo mã (VIẾT HOA): at = mili-giây, source = tự động (thị trường) / nhập tay */
  priceUpdatedAt?: Record<string, { at: number; source: 'market' | 'manual' }>;
}

export interface BalanceCheckpoint {
  id: string;
  accountId: string;
  /** Thời điểm chốt (ms) */
  timestamp: number;
  /** Số dư thực tế tại thời điểm chốt */
  balance: number;
}

export interface CategoryCap {
  id: string;
  name: string;
  amount: number;
  /** Khoản cố định — không tự điều chỉnh */
  fixed?: boolean;
  /** Được cắt khi tổng trần vượt 65% thu nhập */
  cuttable?: boolean;
  /** Nhóm hứng các khoản chi khác */
  catchAll?: boolean;
  /** Thiết yếu (true) hay Linh hoạt */
  essential?: boolean;
  /** Danh mục thuộc nhóm */
  cats: string[];
}

export interface IncomeBufferSettings {
  /** Ví/tài khoản giữ vùng đệm (mặc định: ví Tech / tài khoản ngân hàng đầu tiên) */
  accountId?: string;
  /** Khoản thu giữa tháng có thể về từ ngày… đến ngày… */
  midIncomeFromDay: number;
  midIncomeToDay: number;
  /** Ngày bắt đầu theo dõi vùng đệm (quanh kỳ lương cuối tháng) */
  startDay: number;
  /** Định mức chi sinh hoạt thiết yếu mỗi ngày (mặc định 100.000đ) */
  dailyEssential: number;
  /** Thẻ tín dụng được thanh toán từ ví vùng đệm (undefined = tất cả thẻ) */
  cardIds?: string[];
}

/** Một món trong đơn nhiều món (VD đơn Shopee gộp nhiều shop) */
export interface TxSplitItem {
  id: string;
  name: string;
  amount: number;
  cat: string;
  beneficiary?: string;
  /** Người nhờ mua hộ (món mua hộ trong đơn gộp) */
  counterparty?: string;
}

export interface RefundLink {
  txId: string;
  itemId?: string;
}

export type JarChoice = 'nec' | 'ffa' | 'educ' | 'play' | 'give' | 'lts' | 'none';

/** Chỉnh sửa của người dùng lên một danh mục (có sẵn hoặc tự tạo). */
export interface CategoryOverride {
  name?: string;
  shortName?: string;
  section?: string;
  color?: string;
  iconName?: string;
  jar?: JarChoice;
  hidden?: boolean;
}

export const DEFAULT_MONTHLY_INCOME = 48_000_000;
