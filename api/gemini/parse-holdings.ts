import { verifyRequestUser } from '../_auth.js';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

// Đọc ảnh chụp màn hình danh mục đầu tư (app chứng khoán, chứng chỉ quỹ, sổ vàng bạc)
// → danh sách mã: loại, số lượng, giá vốn, giá hiện tại (VNĐ đầy đủ).

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const PROMPT = `Bạn là chuyên viên đọc ảnh chụp màn hình DANH MỤC ĐẦU TƯ của nhà đầu tư Việt Nam (app chứng khoán TCBS/TCInvest, SSI, VPS, VNDirect, MBS…; app chứng chỉ quỹ Fmarket, TCBF, VCBF, DCDS…; bảng vàng/bạc đang nắm giữ).
Trích xuất TẤT CẢ các mã đang nắm giữ trong ảnh vào mảng "holdings".

QUY TẮC ĐƠN VỊ (RẤT QUAN TRỌNG — mọi giá trả về là ĐỒNG VIỆT NAM ĐẦY ĐỦ cho 1 đơn vị):
1. CỔ PHIẾU / ETF niêm yết: app chứng khoán hiển thị giá theo NGHÌN ĐỒNG. "18.55" hoặc "18,55" = 18.550 ₫; "21.41" = 21.410 ₫; "120.5" = 120.500 ₫. → nhân 1000.
   Cột "GTTT (tr)", "Vốn (tr)", "Lãi (tr)" là triệu đồng — KHÔNG dùng làm giá.
   Số lượng cổ phiếu là số nguyên (KL tổng). Giá hiện tại = giá thị trường hiện tại cạnh mã (VD "↓18.55 | 0.8%" → 18.550).
2. CHỨNG CHỈ QUỸ MỞ (TCBF, VCBF, DCDS, VESAF, E1VFVN30 dạng quỹ mở…): giá/NAV thường hiển thị ĐỦ ĐỒNG có phần lẻ, VD "21,220.49" = 21220.49 ₫ (dấu phẩy là phân cách nghìn, dấu chấm là thập phân). Số lượng có thể lẻ (9.98).
   Nếu ảnh có BẢNG CHI TIẾT TỪNG LÔ (Số lượng | Giá vốn ...) → mỗi lô là 1 phần tử riêng (cùng mã, giá hiện tại như nhau).
   Nếu chỉ có tổng: dùng Số lượng tổng; giá vốn = (Tổng giá trị − Lợi nhuận) / Số lượng.
3. VÀNG: giá theo CHỈ (nếu ảnh ghi theo lượng/cây thì chia 10). BẠC: giá theo LƯỢNG.
4. Không lặp lại cùng một lô hai lần (ảnh tổng quan và ảnh chi tiết của cùng mã → chỉ lấy chi tiết).
5. Không đoán số không có trên ảnh: thiếu giá hiện tại thì để bằng giá vốn.
6. "code" là MÃ CỤ THỂ in trên ảnh (VD: MBB, SSI, TCBF, VCBF-TBF, E1VFVN30, VANG_NHAN_SJC). TUYỆT ĐỐI không dùng chữ chung chung như "CCQ", "QUY", "CP", "CO PHIEU". Màn hình chi tiết lô của quỹ thường không ghi mã → lấy mã ở ảnh tổng quan cùng quỹ (VD "TCBF").
7. "type": stock | fund | gold | silver | crypto. "name": tên đầy đủ nếu ảnh có (VD "Quỹ trái phiếu Techcom TCBF"), không có thì để trống.
Trả về JSON đúng schema.`;

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Chỉ người đã đăng nhập app mới được dùng AI (chặn người lạ dùng hết hạn mức)
  const who = await verifyRequestUser(req);
  if (!who.ok) return res.status(who.status).json({ error: who.error });

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(400).json({ error: 'Chưa cấu hình GEMINI_API_KEY trên Vercel.' });

  const { images } = req.body || {};
  if (!Array.isArray(images) || images.length === 0) return res.status(400).json({ error: 'Chưa có ảnh.' });

  const parts: any[] = images.slice(0, 6).map((img: any) => {
    const raw = String(img?.base64 || '');
    const i = raw.indexOf(';base64,');
    return { inlineData: { mimeType: img?.mimeType || 'image/jpeg', data: i >= 0 ? raw.slice(i + 8) : raw } };
  });
  parts.push({ text: PROMPT });

  const ai = new GoogleGenAI({ apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } });
  const config: any = {
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        holdings: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              code: { type: Type.STRING, description: 'Mã chứng khoán / quỹ / loại vàng, viết hoa' },
              name: { type: Type.STRING },
              type: { type: Type.STRING, enum: ['stock', 'fund', 'gold', 'silver', 'crypto'] },
              quantity: { type: Type.NUMBER },
              buyPrice: { type: Type.NUMBER, description: 'Giá vốn 1 đơn vị, VNĐ đầy đủ' },
              currentPrice: { type: Type.NUMBER, description: 'Giá hiện tại 1 đơn vị, VNĐ đầy đủ' },
            },
            required: ['code', 'type', 'quantity', 'buyPrice', 'currentPrice'],
          },
        },
      },
      required: ['holdings'],
    },
  };

  const attempts = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-3.1-flash-lite' },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  ];
  let lastErr: any = null;
  for (let i = 0; i < attempts.length; i++) {
    const a = attempts[i];
    if (i > 0) await sleep(800);
    try {
      const call = ai.models.generateContent({
        model: a.model,
        contents: [{ role: 'user', parts }],
        config: a.thinkingLevel ? { ...config, thinkingConfig: { thinkingLevel: a.thinkingLevel } } : config,
      });
      const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 25000));
      const r: any = await Promise.race([call, timeout]);
      const parsed = JSON.parse(r.text || '{}');
      const list = (Array.isArray(parsed.holdings) ? parsed.holdings : [])
        .map((h: any) => {
          const type = ['stock', 'fund', 'gold', 'silver', 'crypto'].includes(h.type) ? h.type : 'stock';
          let buy = Math.max(0, Number(h.buyPrice) || 0);
          let cur = Math.max(0, Number(h.currentPrice) || 0) || buy;
          // An toàn: cổ phiếu VN không có giá < 500đ → AI quên nhân 1000
          if (type === 'stock') {
            if (buy > 0 && buy < 500) buy *= 1000;
            if (cur > 0 && cur < 500) cur *= 1000;
          }
          if (type === 'gold') {
            if (buy >= 40_000_000) buy /= 10;
            if (cur >= 40_000_000) cur /= 10;
          }
          return {
            code: String(h.code || '').toUpperCase().replace(/\s+/g, '').slice(0, 40),
            name: String(h.name || '').slice(0, 120),
            type,
            quantity: Number(h.quantity) || 0,
            buyPrice: Math.round(buy),
            currentPrice: Math.round(cur),
          };
        })
        .filter((h: any) => h.code && h.quantity > 0);
      return res.status(200).json({ success: true, holdings: list });
    } catch (e: any) {
      lastErr = e;
      console.warn('[parse-holdings] attempt', i + 1, a.model, e?.message || e);
    }
  }
  return res.status(502).json({ error: 'AI chưa đọc được ảnh, bạn thử lại sau ít giây.', detail: String(lastErr?.message || lastErr) });
}
