/**
 * Nhận diện ngân hàng/ví từ tên thẻ, tên tài khoản hoặc tên ngân hàng để vẽ huy hiệu
 * theo màu thương hiệu (chỉ là phần hiển thị, không ảnh hưởng số liệu).
 */
export interface BankBrand {
  key: string;
  /** Chữ hiện trên huy hiệu (≤ 4 ký tự) */
  label: string;
  /** Tên đầy đủ (chú thích khi rê chuột) */
  name: string;
  /** Màu nền chính */
  bg: string;
  /** Màu điểm nhấn (vạch nhỏ ở đáy huy hiệu) */
  accent: string;
  /** Màu chữ */
  fg?: string;
}

const BRANDS: { re: RegExp; brand: BankBrand }[] = [
  { re: /\bvib\b/, brand: { key: 'vib', label: 'VIB', name: 'VIB', bg: '#0A4DA2', accent: '#F9B200' } },
  { re: /\bhsbc\b/, brand: { key: 'hsbc', label: 'HSBC', name: 'HSBC', bg: '#DB0011', accent: '#FFFFFF' } },
  { re: /techcom|\btcb\b|\btech\b/, brand: { key: 'tcb', label: 'TCB', name: 'Techcombank', bg: '#E11B22', accent: '#111111' } },
  { re: /vietcombank|\bvcb\b/, brand: { key: 'vcb', label: 'VCB', name: 'Vietcombank', bg: '#00703C', accent: '#8DC63F' } },
  { re: /vietinbank|\bctg\b/, brand: { key: 'ctg', label: 'VTB', name: 'VietinBank', bg: '#005993', accent: '#ED1C24' } },
  { re: /\bbidv\b/, brand: { key: 'bidv', label: 'BIDV', name: 'BIDV', bg: '#006B68', accent: '#FFC20E' } },
  { re: /agribank/, brand: { key: 'agr', label: 'AGR', name: 'Agribank', bg: '#AE1C3F', accent: '#F7A21B' } },
  { re: /\bmb\b|mbbank|mb bank/, brand: { key: 'mb', label: 'MB', name: 'MB Bank', bg: '#141ED2', accent: '#E41E26' } },
  { re: /tpbank|\btpb\b/, brand: { key: 'tpb', label: 'TPB', name: 'TPBank', bg: '#5E2E86', accent: '#F58220' } },
  { re: /vpbank|\bvpb\b/, brand: { key: 'vpb', label: 'VPB', name: 'VPBank', bg: '#00A651', accent: '#E31837' } },
  { re: /\bacb\b/, brand: { key: 'acb', label: 'ACB', name: 'ACB', bg: '#0055A5', accent: '#7FB2E5' } },
  { re: /sacombank|\bstb\b/, brand: { key: 'stb', label: 'STB', name: 'Sacombank', bg: '#0066B3', accent: '#F7941D' } },
  { re: /shinhan/, brand: { key: 'shb-kr', label: 'SHIN', name: 'Shinhan Bank', bg: '#0046FF', accent: '#8BB4FF' } },
  { re: /\bciti/, brand: { key: 'citi', label: 'CITI', name: 'Citibank', bg: '#056DAE', accent: '#EE1C25' } },
  { re: /\bocb\b/, brand: { key: 'ocb', label: 'OCB', name: 'OCB', bg: '#008C44', accent: '#F58220' } },
  { re: /\bmsb\b|maritime/, brand: { key: 'msb', label: 'MSB', name: 'MSB', bg: '#E4002B', accent: '#1D1D1B' } },
  { re: /\bhdbank\b|\bhdb\b/, brand: { key: 'hdb', label: 'HDB', name: 'HDBank', bg: '#E30613', accent: '#FFD200' } },
  { re: /\bshb\b/, brand: { key: 'shb', label: 'SHB', name: 'SHB', bg: '#F37021', accent: '#0F4C81' } },
  { re: /\bseabank\b/, brand: { key: 'seab', label: 'SEA', name: 'SeABank', bg: '#E31E24', accent: '#FDB913' } },
  { re: /\btimo\b/, brand: { key: 'timo', label: 'TIMO', name: 'Timo', bg: '#3B1F6E', accent: '#FF5A5F' } },
  { re: /\bcake\b/, brand: { key: 'cake', label: 'CAKE', name: 'Cake', bg: '#F26B8A', accent: '#FFFFFF' } },
  { re: /\bmomo\b/, brand: { key: 'momo', label: 'MoMo', name: 'MoMo', bg: '#A50064', accent: '#FFFFFF' } },
  { re: /zalo ?pay/, brand: { key: 'zalopay', label: 'ZLP', name: 'ZaloPay', bg: '#0068FF', accent: '#00CF6A' } },
  { re: /shopee ?pay/, brand: { key: 'spay', label: 'SPay', name: 'ShopeePay', bg: '#EE4D2D', accent: '#FFFFFF' } },
];

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();

/** Tìm thương hiệu ngân hàng trong các chuỗi (ưu tiên chuỗi đứng trước, ví dụ tên ngân hàng rồi tới tên thẻ). */
export function detectBankBrand(...texts: (string | undefined | null)[]): BankBrand | null {
  for (const t of texts) {
    if (!t) continue;
    const s = normalize(t);
    for (const { re, brand } of BRANDS) if (re.test(s)) return brand;
  }
  return null;
}

/** Mọi ngân hàng/ví được nhắc tới trong một chuỗi (VD ghi chú "Tech STK gửi sổ Vietcombank" → TCB, VCB). */
export function detectBankBrands(text: string | undefined | null): BankBrand[] {
  if (!text) return [];
  const s = normalize(text);
  return BRANDS.filter(({ re }) => re.test(s)).map(b => b.brand);
}
