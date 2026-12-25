import { verifyRequestUser } from '../_auth.js';
import { GoogleGenAI, Type } from '@google/genai';

// Reference benchmark prices for Vietnamese stocks, gold, silver, crypto & funds
const BENCHMARK_MAP: Record<string, { price: number; name: string; note: string }> = {
  FPT: { price: 138500, name: 'Cổ phiếu FPT Corp', note: 'Sàn HOSE' },
  VCB: { price: 91500, name: 'Vietcombank', note: 'Sàn HOSE' },
  HPG: { price: 27400, name: 'Tập đoàn Hòa Phát', note: 'Sàn HOSE' },
  MWG: { price: 64200, name: 'Thế Giới Di Động', note: 'Sàn HOSE' },
  SSI: { price: 32600, name: 'Chứng khoán SSI', note: 'Sàn HOSE' },
  TCB: { price: 24200, name: 'Techcombank', note: 'Sàn HOSE' },
  VHM: { price: 42500, name: 'Vinhomes', note: 'Sàn HOSE' },
  VIC: { price: 41800, name: 'Vingroup', note: 'Sàn HOSE' },
  MBB: { price: 25400, name: 'MBBank', note: 'Sàn HOSE' },
  MSN: { price: 74500, name: 'Masan Group', note: 'Sàn HOSE' },
  VPB: { price: 19800, name: 'VPBank', note: 'Sàn HOSE' },
  CTG: { price: 36500, name: 'VietinBank', note: 'Sàn HOSE' },
  ACB: { price: 25800, name: 'Á Châu ACB', note: 'Sàn HOSE' },
  VNM: { price: 68500, name: 'Vinamilk', note: 'Sàn HOSE' },
  DGC: { price: 114000, name: 'Hóa chất Đức Giang', note: 'Sàn HOSE' },

  // Vàng
  SJC: { price: 8850000, name: 'Vàng miếng SJC (1 chỉ)', note: 'Giá vàng SJC niêm yết' },
  SJC9999: { price: 8850000, name: 'Vàng miếng SJC 999.9 (1 chỉ)', note: 'Giá vàng SJC niêm yết' },
  VANG9999: { price: 8750000, name: 'Vàng nhẫn trơn 999.9 (1 chỉ)', note: 'Giá vàng nhẫn 9999' },
  VANG_NHAN: { price: 8750000, name: 'Vàng nhẫn 999.9 (1 chỉ)', note: 'Giá vàng nhẫn tròn trơn' },
  VANG_24K: { price: 8700000, name: 'Vàng 24K (1 chỉ)', note: 'Giá vàng 24K trang sức' },
  DOJI: { price: 8820000, name: 'Vàng DOJI (1 chỉ)', note: 'Giá tập đoàn DOJI' },
  PNJ: { price: 8780000, name: 'Vàng PNJ (1 chỉ)', note: 'Giá vàng PNJ 24K' },

  // Bạc
  BAC: { price: 1080000, name: 'Bạc 999 Phú Quý (1 lượng)', note: 'Giá bạc miếng 999' },
  BAC999: { price: 1080000, name: 'Bạc ta 999 (1 lượng)', note: 'Giá bạc nguyên chất' },
  BAC_PHU_QUY: { price: 1080000, name: 'Bạc Phú Quý 999 (1 lượng)', note: 'Giá bạc Phú Quý' },
  BAC_THOI: { price: 10800000, name: 'Bạc thỏi (10 lượng / cây)', note: 'Giá bạc thỏi 10 lượng' },
  SILVER: { price: 1080000, name: 'Bạc nguyên chất (1 lượng)', note: 'Giá bạc thị trường' },

  // Quỹ & Crypto
  DCDS: { price: 67200, name: 'Quỹ Dragon Capital DCDS', note: 'NAV chứng chỉ quỹ' },
  VESAF: { price: 34500, name: 'Quỹ VinaCapital VESAF', note: 'NAV chứng chỉ quỹ' },
  BTC: { price: 2420000000, name: 'Bitcoin (BTC)', note: 'Quy đổi VNĐ' },
  ETH: { price: 85000000, name: 'Ethereum (ETH)', note: 'Quy đổi VNĐ' },
  USDT: { price: 25650, name: 'Tether USD (USDT)', note: 'Tỷ giá P2P VNĐ' },
};

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Chỉ người đã đăng nhập app mới được dùng AI (chặn người lạ dùng hết hạn mức)
  const who = await verifyRequestUser(req);
  if (!who.ok) return res.status(who.status).json({ error: who.error });

  try {
    const { holdings = [] } = req.body || {};

    if (!Array.isArray(holdings) || holdings.length === 0) {
      return res.status(200).json({
        success: true,
        updatedHoldings: [],
        message: 'Chưa có mã đầu tư nào trong danh mục để cập nhật.',
      });
    }

    const apiKey = process.env.GEMINI_API_KEY;

    // Vàng / bạc: đọc thẳng bảng giá niêm yết (Phú Quý, Bảo Tín Mạnh Hải, DOJI) — chính xác hơn AI
    const metalsAll = holdings.filter((h: any) => h.type === 'gold' || h.type === 'silver');
    const [metalQuotes, marketQuotes] = await Promise.all([
      scrapeMetalPrices(metalsAll).catch(() => new Map<string, { price: number; source: string }>()),
      scrapeMarketPrices(holdings.filter((h: any) => h.type === 'stock' || h.type === 'fund')).catch(
        () => new Map<string, { price: number; source: string }>()
      ),
    ]);
    const scraped = new Map([...metalQuotes, ...marketQuotes]);
    const applyScraped = (list: any[]) =>
      list.map((u: any) => {
        const hit = scraped.get(u.id);
        if (!hit) return u;
        const diff = hit.price - u.oldPrice;
        return {
          ...u,
          newPrice: hit.price,
          diff,
          changePercent: u.oldPrice > 0 ? Number(((diff / u.oldPrice) * 100).toFixed(2)) : 0,
          note: hit.source,
        };
      });

    // Helper fallback using benchmark map
    const applyFallback = () => {
      return holdings.map((h: any) => {
        const cleanCode = (h.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        // Vàng/bạc/cổ phiếu/quỹ chỉ dùng giá thật từ nguồn niêm yết — không dùng bảng tĩnh hay AI đoán
        const isMetal = ['gold', 'silver', 'stock', 'fund'].includes(h.type);
        // Vàng / bạc: bảng tham chiếu tĩnh đã lỗi thời → không áp dụng, giữ nguyên giá
        const matched = isMetal
          ? undefined
          : BENCHMARK_MAP[cleanCode] || Object.entries(BENCHMARK_MAP).find(([k]) => cleanCode.includes(k))?.[1];

        if (matched) {
          const oldPrice = Number(h.currentPrice) || Number(h.buyPrice) || matched.price;
          const newPrice = matched.price;
          const diff = newPrice - oldPrice;
          const changePercent = oldPrice > 0 ? (diff / oldPrice) * 100 : 0;
          return {
            id: h.id,
            code: h.code,
            name: h.name || matched.name,
            oldPrice,
            newPrice,
            diff,
            changePercent: Number(changePercent.toFixed(2)),
            note: matched.note,
          };
        }

        // Keep current price if unknown code
        const price = Number(h.currentPrice) || Number(h.buyPrice) || 0;
        return {
          id: h.id,
          code: h.code,
          name: h.name,
          oldPrice: price,
          newPrice: price,
          diff: 0,
          changePercent: 0,
          note: isMetal
            ? 'Không tìm thấy giá đúng hãng/mã trên nguồn đọc được — giữ giá cũ'
            : 'Giữ nguyên giá hiện tại (Mã chưa có trong danh mục tham chiếu)',
        };
      });
    };

    const REAL_SOURCED = ['gold', 'silver', 'stock', 'fund'];
    if (!apiKey || holdings.every((h: any) => REAL_SOURCED.includes(h.type))) {
      const fallbackResult = applyScraped(applyFallback());
      return res.status(200).json({
        success: true,
        updatedHoldings: fallbackResult,
        source: 'benchmark',
        updatedAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
      });
    }

    // Call Gemini 3.1 Flash Lite to fetch realistic current market prices
    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      // Vàng bạc chỉ dùng bảng giá niêm yết đọc được — không để AI đoán
      const metalPrices = new Map(metalQuotes);

      const promptItems = holdings.map((h: any) => ({
        id: h.id,
        code: h.code,
        name: h.name,
        type: h.type,
        currentPrice: h.currentPrice,
      }));

      const prompt = `Bạn là chuyên viên tài chính thị trường Việt Nam.
Hãy cập nhật GIÁ THỊ TRƯỜNG THỰC TẾ HÔM NAY (bằng VNĐ) cho danh sách tài sản sau:
${JSON.stringify(promptItems, null, 2)}

Quy tắc đơn vị và giá thực tế:
1. Cổ phiếu Việt Nam: Đơn vị VNĐ/cổ phiếu (VD: FPT khoảng 130k-145k, VCB 85k-95k, HPG 26k-30k, MWG 60k-68k...).
2. Vàng / bạc: giữ nguyên currentPrice (được định giá riêng bằng tra cứu trực tuyến).
4. Tiền điện tử (BTC, ETH, USDT): Quy đổi sang VNĐ (BTC ~2.3 - 2.5 tỷ VNĐ, ETH ~80-90 triệu VNĐ, USDT ~25.600 VNĐ).
5. Quỹ (DCDS, VESAF): NAV khoảng 30k-70k VNĐ.

Hãy trả về giá thị trường mới nhất thực tế và hợp lý cho từng mã.`;

      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Yêu cầu Gemini quá thời gian xử lý')), 25000)
      );

      const callPromise = ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                code: { type: Type.STRING },
                newPrice: { type: Type.NUMBER, description: 'Giá thị trường mới (VNĐ, số nguyên dương)' },
                note: { type: Type.STRING, description: 'Ghi chú nguồn giá (VD: Sàn HOSE, Vàng SJC, Bạc Phú Quý...)' },
              },
              required: ['id', 'code', 'newPrice'],
            },
          },
        },
      });

      const response: any = await Promise.race([callPromise, timeoutPromise]);
      const parsedArray = JSON.parse(response.text || '[]');

      if (Array.isArray(parsedArray) && parsedArray.length > 0) {
        const resultMap = new Map(parsedArray.map((item: any) => [item.id || item.code, item]));
        const updatedHoldings = holdings.map((h: any) => {
          const real = metalPrices.get(h.id) || marketQuotes.get(h.id);
          const resItem = real
            ? { newPrice: real.price, note: real.source }
            : ['gold', 'silver', 'stock', 'fund'].includes(h.type)
            ? { newPrice: 0, note: 'Không tìm thấy giá đúng hãng/mã trên nguồn đọc được — giữ giá cũ' }
            : resultMap.get(h.id) || resultMap.get(h.code);
          const oldPrice = Number(h.currentPrice) || Number(h.buyPrice) || 0;
          const newPrice = resItem && Number(resItem.newPrice) > 0 ? Number(resItem.newPrice) : oldPrice;
          const diff = newPrice - oldPrice;
          const changePercent = oldPrice > 0 ? (diff / oldPrice) * 100 : 0;
          return {
            id: h.id,
            code: h.code,
            name: h.name,
            oldPrice,
            newPrice,
            diff,
            changePercent: Number(changePercent.toFixed(2)),
            note: resItem?.note || 'Cập nhật từ AI thị trường',
          };
        });

        return res.status(200).json({
          success: true,
          updatedHoldings,
          source: 'gemini-ai',
          updatedAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
        });
      }
    } catch (aiErr) {
      console.warn('Gemini price update failed, falling back to benchmark:', aiErr);
    }

    // Fallback if AI call timed out or failed
    const fallbackResult = applyScraped(applyFallback());
    return res.status(200).json({
      success: true,
      updatedHoldings: fallbackResult,
      source: 'benchmark',
      updatedAt: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
    });
  } catch (err: any) {
    console.error('Error updating market prices:', err);
    return res.status(500).json({ error: err.message || 'Lỗi khi cập nhật giá thị trường' });
  }
}


/** Đơn vị tính suy ra từ tên (VD "Bạc Doji 1 Lượng", "Vàng nhẫn SJC (chỉ)"). */
/** Quy ước của sổ: vàng tính theo CHỈ, bạc tính theo LƯỢNG. */
function unitOf(h: any): string {
  return h.type === 'silver' ? 'lượng' : 'chỉ';
}

/**
 * Giá vàng / bạc hôm nay: Gemini tra cứu Google (bảng giá niêm yết của đúng thương hiệu),
 * lấy GIÁ MUA VÀO theo đúng đơn vị. Có kiểm tra hợp lý so với giá mua để loại kết quả sai đơn vị.
 */
async function fetchMetalPrices(ai: any, metals: any[]): Promise<Map<string, { price: number; source: string }>> {
  const out = new Map<string, { price: number; source: string }>();
  if (metals.length === 0) return out;
  const today = new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const items = metals.map(h => ({
    id: h.id,
    ten: h.name,
    loai: h.type === 'silver' ? 'bạc' : 'vàng',
    don_vi: unitOf(h),
    gia_mua_cu: Number(h.buyPrice) > 10000 ? Number(h.buyPrice) : undefined,
  }));
  const prompt = `Hôm nay là ${today}. Hãy dùng Google Search để tra BẢNG GIÁ NIÊM YẾT HÔM NAY tại Việt Nam cho từng sản phẩm vàng/bạc dưới đây, đúng thương hiệu (SJC, Bảo Tín Mạnh Hải, Bảo Tín Minh Châu, DOJI, PNJ, Phú Quý...) và đúng loại (vàng miếng, vàng nhẫn tròn trơn 999.9, bạc miếng/thỏi 999).
${JSON.stringify(items, null, 2)}

Quy tắc:
- Lấy GIÁ MUA VÀO (giá cửa hàng mua lại của khách) hôm nay; nếu không có thì lấy giá bán ra.
- Quy đổi đúng đơn vị "don_vi": 1 lượng (cây) = 10 chỉ = 37,5 gram; 1 kg bạc ≈ 26,67 lượng. Bảng giá vàng thường niêm yết theo lượng → chia 10 nếu đơn vị là chỉ.
- Nếu không tìm thấy đúng thương hiệu, dùng giá cùng loại của thương hiệu lớn gần nhất.
- Chỉ trả về MẢNG JSON thuần, không giải thích: [{"id":"...","newPrice":123,"source":"Tên nguồn + ngày cập nhật"}]`;

  const models = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  for (const model of models) {
    try {
      const call = ai.models.generateContent({ model, contents: prompt, config: { tools: [{ googleSearch: {} }] } });
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 22000));
      const response: any = await Promise.race([call, timeout]);
      const text: string = response?.text || '';
      const m = text.match(/\[[\s\S]*\]/);
      if (!m) continue;
      const arr = JSON.parse(m[0]);
      if (!Array.isArray(arr)) continue;
      arr.forEach((it: any) => {
        const h = metals.find(x => x.id === it?.id);
        let price = Math.round(Number(it?.newPrice));
        if (!h || !(price > 0)) return;
        const sibling = metals.find(x => x.code === h.code && Number(x.buyPrice) > 10000);
        const ref = Number(h.buyPrice) > 10000 ? Number(h.buyPrice) : Number(sibling?.buyPrice) || 0;
        if (ref > 0) {
          // Nhầm đơn vị lượng ↔ chỉ (lệch đúng ~10 lần) → tự quy đổi; lệch vô lý khác → bỏ
          const ok = (p: number) => p >= ref * 0.3 && p <= ref * 5;
          if (!ok(price)) {
            if (ok(price / 10)) price = Math.round(price / 10);
            else if (ok(price * 10)) price = price * 10;
            else return;
          }
        }
        out.set(h.id, { price, source: String(it?.source || 'Giá niêm yết hôm nay (Google)').slice(0, 120) });
      });
      if (out.size > 0) return out;
    } catch (e) {
      console.warn('Metal price lookup failed with', model, e);
    }
  }
  return out;
}


// ===================== Đọc bảng giá niêm yết trực tiếp =====================
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';

async function getText(url: string, ms = 8000): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: ctrl.signal });
    if (!r.ok) return '';
    return await r.text();
  } catch {
    return '';
  } finally {
    clearTimeout(t);
  }
}

const decodeEntities = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));

/** HTML → danh sách đoạn chữ (mỗi ô / thẻ là 1 phần tử). */
function tokensOf(html: string): string[] {
  return decodeEntities(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' '))
    .split(/<[^>]+>/)
    .map(x => x.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const isNum = (t: string) => /^\d{1,3}([.,]\d{3})+$|^\d{4,}$/.test(t.trim());
const toNum = (t: string) => Number(t.replace(/[^\d]/g, ''));

/**
 * Tìm giá MUA VÀO sau nhãn sản phẩm (khớp chính xác ô nhãn).
 * - Nếu ngay sau có chữ "Mua vào" → lấy số sau chữ đó (kiểu Bảo Tín Mạnh Hải: Bán ra X, Mua vào Y)
 * - Ngược lại lấy số đầu tiên (bảng cột Mua vào trước Bán ra).
 */
function priceAfter(tokens: string[], label: string, scale = 1): number {
  const want = fold(label);
  const i = tokens.findIndex(t => fold(t) === want);
  if (i < 0) return 0;
  const win = tokens.slice(i + 1, i + 9);
  const mv = win.findIndex(t => fold(t) === 'mua vao');
  if (mv >= 0) {
    const n = win.slice(mv + 1).find(isNum);
    if (n) return toNum(n) * scale;
  }
  const n = win.find(isNum);
  return n ? toNum(n) * scale : 0;
}

interface Quote {
  price: number;
  source: string;
}

async function scrapeMetalPrices(metals: any[]): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  if (metals.length === 0) return out;
  const today = new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

  const [mvbGoldHtml, mvbSilverHtml, pqGoldHtml, pqSilverHtml, btmhHtml, dojiHtml, cafefHtml] = await Promise.all([
    getText('https://muavangbac.vn/gia-vang/trong-nuoc'),
    getText('https://muavangbac.vn/gia-bac/trong-nuoc'),
    getText('https://phuquygroup.vn/'),
    getText('https://giabac.phuquygroup.vn/'),
    getText('https://baotinmanhhai.vn/'),
    getText('https://giavang.doji.vn/', 6000),
    getText('https://cafef.vn/du-lieu/gia-vang-hom-nay/trong-nuoc.chn'),
  ]);
  const cf = tokensOf(cafefHtml);
  // CafeF: "Giá vàng miếng SJC | Mua vào | 130,000" — đơn vị nghìn đồng/lượng → ×1000 ÷10 = đồng/chỉ
  const cafefSjc = (() => {
    const v = priceAfter(cf, 'Giá vàng miếng SJC');
    return v > 50_000 && v < 1_000_000 ? v * 100 : 0;
  })();
  const pqG = tokensOf(pqGoldHtml);
  const pqS = tokensOf(pqSilverHtml);
  const bt = tokensOf(btmhHtml);
  const dj = tokensOf(dojiHtml);

  // Giá vàng / chỉ, bạc / lượng — đều là giá MUA VÀO
  const q = (price: number, src: string): Quote | null =>
    price > 0 ? { price, source: `${src} · mua vào ${today}` } : null;
  // DOJI niêm yết theo nghìn đồng
  const dojiK = (label: string) => {
    const v = priceAfter(dj, label);
    return v > 0 && v < 1_000_000 ? v * 1000 : v;
  };
  const P = {
    sjcBar:
      q(cafefSjc, 'SJC (CafeF) – Vàng miếng SJC') ||
      q(dojiK('VÀNG MIẾNG SJC'), 'DOJI – Vàng miếng SJC') ||
      q(priceAfter(pqG, 'Vàng miếng SJC'), 'Phú Quý – Vàng miếng SJC'),
    ringPQ: q(priceAfter(pqG, 'Nhẫn tròn Phú Quý 999.9'), 'Phú Quý – Nhẫn tròn 999.9'),
    ringBTMH: q(priceAfter(bt, 'Kim Gia Bảo 24K'), 'Bảo Tín Mạnh Hải – Nhẫn Kim Gia Bảo 24K'),
    ringDOJI: q(dojiK('NHẪN TRÒN 9999 HƯNG THỊNH VƯỢNG'), 'DOJI – Nhẫn tròn 9999 Hưng Thịnh Vượng'),
    silverPQ: q(priceAfter(pqS, 'BẠC MIẾNG PHÚ QUÝ 999 1 LƯỢNG'), 'Phú Quý – Bạc miếng 999 1 lượng'),
    silverBTMH: q(priceAfter(bt, 'Ngân Gia Bảo - Bạc thỏi 5 lượng, 10 lượng (ĐVT: lượng)'), 'Bảo Tín Mạnh Hải – Bạc Ngân Gia Bảo'),
    silverDOJI: q(dojiK('BẠC DOJI 99.9 - 1 LƯỢNG'), 'DOJI – Bạc 99.9 1 lượng'),
  };

  // muavangbac.vn: bảng giá MUA VÀO theo từng hãng (nguồn chính)
  const mvb = parseMuavangbac(tokensOf(mvbGoldHtml), tokensOf(mvbSilverHtml));
  // Trang riêng từng hãng (ổn định hơn trang tổng hợp) — chỉ tải hãng đang có trong danh mục
  const brandOfHolding = (h: any) => {
    const n = fold(`${h.code || ''} ${h.name || ''}`.replace(/_/g, ' '));
    const has = (...k: string[]) => k.some(x => n.includes(x));
    return has('doji') ? 'DOJI' : has('manh hai', 'btmh', 'kim gia bao', 'ngan gia bao') ? 'BTMH' : has('minh chau', 'btmc') ? 'BTMC'
      : has('phu quy', ' pq') ? 'PHU QUY' : has('pnj') ? 'PNJ' : has('ancarat') ? 'ANCARAT' : has('sjc') ? 'SJC' : '';
  };
  const needed = new Set<string>();
  metals.forEach(h => {
    const b = brandOfHolding(h) || (h.type === 'gold' && fold(`${h.code} ${h.name}`).includes('mieng') ? 'SJC' : '');
    if (b) needed.add(`${h.type === 'silver' ? 'silver' : 'gold'}|${b}`);
  });
  await Promise.all(
    Array.from(needed).map(async key => {
      const [metal, brand] = key.split('|') as ['gold' | 'silver', string];
      const slug = MVB_SLUG[brand];
      if (!slug) return;
      const html = await getText(`https://muavangbac.vn/${metal === 'gold' ? 'gia-vang' : 'gia-bac'}/trong-nuoc/${slug}`);
      const got = parseMuavangbacBrandPage(tokensOf(html), metal);
      Object.entries(got).forEach(([kind, v]) => {
        if (v > 0) mvb.set(`${metal}|${brand}|${kind}`, v); // ưu tiên trang riêng của hãng
      });
    })
  );
  const mq = (metal: 'gold' | 'silver', brand: string, kind: 'bar' | 'ring' | 'silver'): Quote | null => {
    const v = mvb.get(`${metal}|${brand}|${kind}`);
    if (!v) return null;
    const NAME: Record<string, string> = { SJC: 'SJC', DOJI: 'DOJI', PNJ: 'PNJ', BTMH: 'Bảo Tín Mạnh Hải', BTMC: 'Bảo Tín Minh Châu', 'PHU QUY': 'Phú Quý', ANCARAT: 'Ancarat' };
    const b = NAME[brand] || brand;
    const label = kind === 'bar' ? (brand === 'SJC' ? 'Vàng miếng SJC' : `Vàng miếng SJC tại ${b}`) : kind === 'ring' ? `Vàng nhẫn ${b}` : `Bạc miếng ${b}`;
    return { price: v, source: `muavangbac.vn – ${label} · mua vào ${today}` };
  };

  // Chỉ nhận giá ĐÚNG hãng & đúng loại — không lấy giá hãng khác "tham chiếu"
  const pqSjcBar = q(priceAfter(pqG, 'Vàng miếng SJC'), 'Phú Quý – Vàng miếng SJC');
  const dojiSjcBar = q(dojiK('VÀNG MIẾNG SJC'), 'DOJI – Vàng miếng SJC');
  const sjcOfficial = q(cafefSjc, 'SJC (CafeF) – Vàng miếng SJC');
  metals.forEach(h => {
    const n = fold(`${h.code || ''} ${h.name || ''}`.replace(/_/g, ' '));
    const has = (...k: string[]) => k.some(x => n.includes(x));
    const brand = has('doji')
      ? 'DOJI'
      : has('manh hai', 'btmh', 'kim gia bao', 'ngan gia bao')
      ? 'BTMH'
      : has('minh chau', 'btmc')
      ? 'BTMC'
      : has('phu quy', ' pq')
      ? 'PHU QUY'
      : has('pnj')
      ? 'PNJ'
      : has('ancarat')
      ? 'ANCARAT'
      : has('sjc')
      ? 'SJC'
      : '';
    let quote: Quote | null = null;
    if (h.type === 'silver') {
      quote = brand ? mq('silver', brand, 'silver') : null;
      if (!quote) quote = brand === 'DOJI' ? P.silverDOJI : brand === 'BTMH' ? P.silverBTMH : brand === 'PHU QUY' ? P.silverPQ : null;
    } else if (has('mieng')) {
      const dealer = brand || 'SJC';
      quote = mq('gold', dealer, 'bar') || (dealer === 'DOJI' ? dojiSjcBar : dealer === 'PHU QUY' ? pqSjcBar : dealer === 'SJC' ? sjcOfficial : null);
    } else {
      quote = brand ? mq('gold', brand, 'ring') : null;
      if (!quote) quote = brand === 'BTMH' ? P.ringBTMH : brand === 'DOJI' ? P.ringDOJI : brand === 'PHU QUY' ? P.ringPQ : null;
    }
    if (quote) {
      // Đơn vị theo mã chuẩn hoá: vàng mặc định /chỉ (…_LUONG → ×10), bạc mặc định /lượng (…_KG → ×26,667)
      const unit = String(h.code || '').toUpperCase().match(/_(CHI|LUONG|KG)$/)?.[1];
      let price = quote.price;
      let suffix = h.type === 'silver' ? '/lượng' : '/chỉ';
      if (h.type === 'gold' && unit === 'LUONG') {
        price = price * 10;
        suffix = '/lượng';
      } else if (h.type === 'silver' && unit === 'KG') {
        price = Math.round((price * 1000) / 37.5);
        suffix = '/kg';
      }
      out.set(h.id, { price, source: `${quote.source} (${suffix})` });
    }
  });
  return out;
}


// ===================== Giá cổ phiếu (CafeF) & chứng chỉ quỹ (Fmarket) =====================
async function getJson(url: string, init: RequestInit = {}, ms = 8000): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { ...init, headers: { 'User-Agent': UA, Accept: 'application/json', ...(init.headers || {}) }, signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Giá đóng cửa gần nhất của 1 mã niêm yết (HOSE/HNX/UPCoM, gồm ETF) — CafeF, đơn vị nghìn đồng. */
async function cafefClose(code: string): Promise<{ price: number; date: string } | null> {
  const url = `https://cafef.vn/du-lieu/Ajax/PageNew/DataHistory/PriceHistory.ashx?Symbol=${encodeURIComponent(code)}&StartDate=&EndDate=&PageIndex=1&PageSize=1`;
  const d = await getJson(url);
  const row = d?.Data?.Data?.[0];
  const close = Number(row?.GiaDongCua);
  if (!row || !(close > 0)) return null;
  return { price: Math.round(close * 1000), date: String(row.Ngay || '') };
}

/** NAV mới nhất các chứng chỉ quỹ mở bán trên Fmarket: mã viết tắt → NAV (đồng). */
async function fmarketNavs(): Promise<Map<string, number>> {
  const body = {
    types: ['NEW_FUND', 'TRADING_FUND'],
    issuerIds: [],
    sortOrder: 'DESC',
    sortField: 'navTo6Months',
    page: 1,
    pageSize: 200,
    isIpo: false,
    fundAssetTypes: [],
    bondRemainPeriods: [],
    searchField: '',
    isBuyByReward: false,
    thirdAppIds: [],
  };
  const d = await getJson('https://api.fmarket.vn/res/products/filter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const out = new Map<string, number>();
  (d?.data?.rows || []).forEach((r: any) => {
    const nav = Number(r?.nav);
    const code = String(r?.shortName || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code && nav > 0) out.set(code, Math.round(nav));
  });
  return out;
}

async function scrapeMarketPrices(list: any[]): Promise<Map<string, { price: number; source: string }>> {
  const out = new Map<string, { price: number; source: string }>();
  if (list.length === 0) return out;
  const codes = Array.from(new Set(list.map(h => String(h.code || '').toUpperCase().trim()).filter(Boolean))).slice(0, 30);
  const needFunds = list.some(h => h.type === 'fund');
  const live = await vpsQuotes(codes);
  const [closes, navs] = await Promise.all([
    Promise.all(codes.filter(c => !live.has(c)).map(async c => [c, await cafefClose(c)] as const)),
    needFunds ? fmarketNavs() : Promise.resolve(new Map<string, number>()),
  ]);
  const closeMap = new Map(closes);
  list.forEach(h => {
    const code = String(h.code || '').toUpperCase().trim();
    const key = code.replace(/[^A-Z0-9]/g, '');
    const nav = navs.get(key);
    const cl = closeMap.get(code);
    const lv = live.get(code);
    if (h.type === 'fund' && nav) out.set(h.id, { price: nav, source: `Fmarket – NAV ${code}` });
    else if (lv) out.set(h.id, { price: lv.price, source: lv.source });
    else if (cl) out.set(h.id, { price: cl.price, source: `CafeF – giá đóng cửa ${code} ngày ${cl.date}` });
    else if (nav) out.set(h.id, { price: nav, source: `Fmarket – NAV ${code}` });
  });
  return out;
}


/**
 * Đọc bảng giá muavangbac.vn: "Giá vàng SJC | … | Vàng Miếng | Mua vào | 132,000,000 | đ/lượng …".
 * Trả về map `gold|HÃNG|bar|ring` (đồng/CHỈ) và `silver|HÃNG|silver` (đồng/LƯỢNG).
 */
function parseMuavangbac(goldTokens: string[], silverTokens: string[]): Map<string, number> {
  const out = new Map<string, number>();
  const brandOf = (t: string) => {
    const f = fold(t).replace(/^gia (vang|bac)\s+/, '').trim();
    if (f.startsWith('sjc')) return 'SJC';
    if (f.startsWith('doji')) return 'DOJI';
    if (f.startsWith('pnj')) return 'PNJ';
    if (f.startsWith('btmh') || f.includes('manh hai')) return 'BTMH';
    if (f.startsWith('btmc') || f.includes('minh chau')) return 'BTMC';
    if (f.startsWith('phu quy')) return 'PHU QUY';
    if (f.startsWith('ancarat')) return 'ANCARAT';
    return '';
  };
  const scan = (tokens: string[], metal: 'gold' | 'silver') => {
    let brand = '';
    for (let i = 0; i < tokens.length; i++) {
      const f = fold(tokens[i]);
      if (/^gia (vang|bac) /.test(f)) {
        const b = brandOf(tokens[i]);
        if (b) brand = b;
        continue;
      }
      if (!brand) continue;
      let kind: 'bar' | 'ring' | 'silver' | null = null;
      if (metal === 'gold' && f.startsWith('vang mieng')) kind = 'bar';
      else if (metal === 'gold' && f.startsWith('vang nhan')) kind = 'ring';
      else if (metal === 'silver' && f === 'bac mieng') kind = 'silver';
      if (!kind) continue;
      const win = tokens.slice(i + 1, i + 6);
      const mv = win.findIndex(t => fold(t) === 'mua vao');
      const num = mv >= 0 ? win.slice(mv + 1).find(isNum) : undefined;
      const unit = mv >= 0 ? fold(win.slice(mv + 2, mv + 3)[0] || '') : '';
      if (!num) continue;
      const v = toNum(num);
      if (!(v > 0)) continue;
      const key = `${metal}|${brand}|${kind}`;
      if (out.has(key)) continue;
      if (metal === 'gold') {
        // Niêm yết đ/lượng → đ/chỉ
        out.set(key, unit.includes('luong') || v > 40_000_000 ? Math.round(v / 10) : v);
      } else {
        out.set(key, v);
      }
    }
  };
  scan(goldTokens, 'gold');
  scan(silverTokens, 'silver');
  return out;
}


/**
 * Bảng giá VPS (khớp lệnh trong ngày, HOSE/HNX/UPCoM/ETF): giá khớp gần nhất;
 * chưa có lệnh khớp hôm nay → giá tham chiếu (= giá đóng cửa phiên trước). Đơn vị nghìn đồng.
 */
async function vpsQuotes(codes: string[]): Promise<Map<string, { price: number; source: string }>> {
  const out = new Map<string, { price: number; source: string }>();
  if (codes.length === 0) return out;
  const d = await getJson(`https://bgapidatafeed.vps.com.vn/getliststockdata/${codes.map(encodeURIComponent).join(',')}`);
  if (!Array.isArray(d)) return out;
  const now = new Date();
  const today = now.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const time = now.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
  d.forEach((r: any) => {
    const sym = String(r?.sym || '').toUpperCase();
    const last = Number(r?.lastPrice);
    const ref = Number(r?.r);
    if (!sym) return;
    if (last > 0) out.set(sym, { price: Math.round(last * 1000), source: `VPS – giá khớp ${sym} lúc ${time} ${today}` });
    else if (ref > 0) out.set(sym, { price: Math.round(ref * 1000), source: `VPS – ${sym} hôm nay chưa khớp lệnh, giá tham chiếu (đóng cửa phiên trước)` });
  });
  return out;
}


const MVB_SLUG: Record<string, string> = {
  SJC: 'sjc',
  DOJI: 'doji',
  PNJ: 'pnj',
  BTMH: 'bao-tin-manh-hai',
  BTMC: 'bao-tin-minh-chau',
  'PHU QUY': 'phu-quy',
  ANCARAT: 'ancarat',
};

/** Trang 1 hãng trên muavangbac.vn: "Vàng Miếng | Mua vào | 131,500,000 | đ/lượng" … → giá vàng /chỉ, bạc /lượng. */
function parseMuavangbacBrandPage(tokens: string[], metal: 'gold' | 'silver'): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = 0; i < tokens.length; i++) {
    const f = fold(tokens[i]);
    const kind = metal === 'gold' ? (f === 'vang mieng' ? 'bar' : f === 'vang nhan' ? 'ring' : null) : f === 'bac mieng' ? 'silver' : null;
    if (!kind || out[kind]) continue;
    const win = tokens.slice(i + 1, i + 5);
    const mv = win.findIndex(t => fold(t) === 'mua vao');
    const num = mv >= 0 ? win.slice(mv + 1).find(isNum) : undefined;
    const v = num ? toNum(num) : 0;
    if (!(v > 0)) continue;
    out[kind] = metal === 'gold' ? Math.round(v / 10) : v; // vàng niêm yết đ/lượng → đ/chỉ
  }
  return out;
}
