import { CategoryInfo, canonicalCategoryKey } from '../constants/categories';
import { Transaction } from '../types/finance';
import { spendAmount } from './txKind';
import { CategoryCap } from '../types/plus';
import { classifyJar } from './jars';
import { capNeutralIds } from './reportScope';

/** Bộ trần mặc định V6 — theo chi tiêu thật T11–T12/2026: tổng 22.000.000đ/tháng (= ngân sách chi), tiết kiệm 54% trên 48tr. */
export const CAPS_V6: Record<string, number> = {
  educ: 8_000_000,
  be: 4_800_000,
  dien_nuoc: 3_000_000,
  an_di_lam: 800_000,
  sinh_hoat: 800_000,
  di_lai: 500_000,
  y_te: 600_000,
  sieu_thi: 1_000_000,
  an_ngoai: 500_000,
  ca_nhan: 1_000_000,
  hieu_hi: 700_000,
  du_phong: 300_000,
};
export const DEFAULT_CATEGORY_CAPS: CategoryCap[] = [
  // ----- Thiết yếu (18.000.000đ) -----
  { id: 'educ', name: 'Học phí & Giáo dục (Bun)', amount: 8_000_000, essential: true, fixed: true, cats: ['giao_duc', 'con_hoc_can_thiep', 'con_sach_vo'] },
  { id: 'be', name: 'Sữa, bỉm & đồ cho 2 bé', amount: 4_800_000, essential: true, fixed: true, cats: ['con_sua_bim', 'con_do_dung', 'con_quan_ao', 'con_tieu_vat'] },
  { id: 'dien_nuoc', name: 'Điện, nước, mạng', amount: 3_000_000, essential: true, fixed: true, cats: ['dien', 'nuoc', 'internet', 'gas', 'truyen_hinh', 'dien_thoai_cd'] },
  { id: 'an_di_lam', name: 'Ăn sáng & ăn trưa đi làm', amount: 800_000, essential: true, cats: ['an_sang', 'an_trua', 'an_uong'] },
  { id: 'sinh_hoat', name: 'Đồ dùng sinh hoạt', amount: 800_000, essential: true, cats: ['do_sinh_hoat', 'mua_sam_do_dac', 'sua_chua_nha'] },
  { id: 'di_lai', name: 'Đi lại, xăng xe', amount: 500_000, essential: true, cats: ['di_lai', 'xang_xe', 'gui_xe', 'rua_xe', 'sua_xe', 'bao_hiem_xe'] },
  { id: 'y_te', name: 'Y tế & thuốc men', amount: 600_000, essential: true, cats: ['suc_khoe', 'kham_chua_benh', 'thuoc_men', 'con_y_te'] },
  // ----- Linh hoạt (8.000.000đ) — cắt được khi cần -----
  { id: 'sieu_thi', name: 'Siêu thị cuối tuần', amount: 1_000_000, cuttable: true, cats: ['cho_sieu_thi'] },
  { id: 'an_ngoai', name: 'Ăn ngoài & đi chơi cuối tuần', amount: 500_000, cuttable: true, cats: ['an_tiem', 'an_toi', 'cafe', 'giai_tri', 'du_lich', 'phim_nhac', 'the_thao', 'giao_luu'] },
  { id: 'ca_nhan', name: 'Cá nhân (quần áo, mỹ phẩm, Claude, YouTube)', amount: 1_000_000, cuttable: true, cats: ['mua_sam', 'quan_ao', 'giay_dep', 'phu_kien', 'lam_dep', 'my_pham', 'thue_bao', 'hoc_hanh', 'dien_thoai_dd'] },
  { id: 'hieu_hi', name: 'Hiếu hỉ, biếu tặng', amount: 700_000, cuttable: true, cats: ['hieu_hi', 'cuoi_xin', 'tham_hoi', 'ma_chay'] },
  { id: 'du_phong', name: 'Dự phòng phát sinh', amount: 300_000, cuttable: true, catchAll: true, cats: [] },
];

// Từ khoá sửa chữa đột xuất (phân biệt "sửa" với "sữa" của bé nhờ dấu)
const REPAIR_RE = /(^|[^\p{L}])(sửa|bảo hành)(?=$|[^\p{L}])/iu;

// Không phải "chi tiêu thực": trả nợ thẻ, mua hộ/cho vay, tích luỹ tài sản
const NOT_SPENDING = new Set(['tra_no', 'cho_vay', 'tiet_kiem', 'dau_tu', 'mua_vang']);

/** Nhóm trần của một giao dịch chi (null = không tính). */
export function capGroupOf(tx: Transaction, caps: CategoryCap[], categoryMap: Record<string, CategoryInfo>): string | null {
  if ((tx.type !== 'out' && tx.type !== 'refund') || tx.excludeFromReport || tx.id.startsWith('tx_pay_')) return null;
  const key = canonicalCategoryKey(tx.cat);
  if (NOT_SPENDING.has(key) || NOT_SPENDING.has(tx.cat)) return null;
  // Sửa chữa / bảo hành đột xuất (VD "Tiền sửa điện thoại") → luôn vào Dự phòng phát sinh
  if (REPAIR_RE.test((tx.note || '').normalize('NFC'))) {
    const fallback = caps.find(c => c.catchAll);
    if (fallback) return fallback.id;
  }
  const hit = caps.find(c => c.cats.includes(key) || c.cats.includes(tx.cat));
  if (hit) return hit.id;
  if (classifyJar(tx, categoryMap) === null) return null; // danh mục trung tính
  return caps.find(c => c.catchAll)?.id || null;
}

/** Đã chi theo từng nhóm trong khoảng [start, end]. */
export function spendingByCap(
  caps: CategoryCap[],
  records: Transaction[],
  categoryMap: Record<string, CategoryInfo>,
  start: string,
  end: string
): Record<string, number> {
  const out: Record<string, number> = {};
  caps.forEach(c => (out[c.id] = 0));
  const neutral = capNeutralIds(records);
  records.forEach(r => {
    if (!r.date || r.date < start || r.date > end || neutral.has(r.id)) return;
    const g = capGroupOf(r, caps, categoryMap);
    if (g) out[g] = (out[g] || 0) + spendAmount(r); // hoàn tiền trừ ngược
  });
  return out;
}

const round100k = (v: number) => Math.round(v / 100_000) * 100_000;

/**
 * Đề xuất trần tháng mới từ thực chi tháng trước:
 * nhóm cố định giữ nguyên; nhóm linh hoạt = làm tròn 100k (70% trần cũ + 30% thực chi);
 * nếu tổng > ngân sách chi tháng → cắt tỷ lệ thuận ở các nhóm cắt được (Ăn ngoài, Cá nhân, Dự phòng).
 */
export function suggestCaps(caps: CategoryCap[], prevSpent: Record<string, number>, spendLimit: number) {
  // Tổng trần tối đa = ngân sách chi tháng (VD 26tr để giữ 46% tiết kiệm)
  const limit = Math.round(spendLimit);
  // Nhóm cố định hoặc tháng trước chưa ghi khoản chi nào (0đ) → giữ nguyên trần
  const next = caps.map(c => {
    const actual = prevSpent[c.id] || 0;
    const keep = c.fixed || actual <= 0;
    return {
      ...c,
      old: c.amount,
      actual,
      skipped: !c.fixed && actual <= 0,
      amount: keep ? c.amount : Math.max(0, round100k(0.7 * c.amount + 0.3 * actual)),
    };
  });
  let total = next.reduce((s, c) => s + c.amount, 0);
  let trimmed = false;
  if (total > limit) {
    const cut = next.filter(c => c.cuttable && !c.fixed && !c.skipped);
    const cutSum = cut.reduce((s, c) => s + c.amount, 0);
    const excess = total - limit;
    if (cutSum > 0) {
      const factor = Math.max(0, (cutSum - excess) / cutSum);
      cut.forEach(c => (c.amount = Math.floor((c.amount * factor) / 100_000) * 100_000));
      trimmed = true;
    }
    total = next.reduce((s, c) => s + c.amount, 0);
  }
  return { rows: next, total, limit, trimmed };
}
