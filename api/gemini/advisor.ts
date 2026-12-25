import { verifyRequestUser } from '../_auth.js';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function parseFriendlyError(err: any): { status: number; retryable: boolean; modelUnavailable: boolean; message: string } {
  const raw = typeof err?.message === 'string' ? err.message : String(err || '');
  let msg = raw;
  let code: number | undefined = typeof err?.status === 'number' ? err.status : undefined;
  let statusText = '';
  if (raw.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(raw);
      msg = obj?.error?.message || raw;
      code = obj?.error?.code || code;
      statusText = obj?.error?.status || '';
    } catch {
      // ignore
    }
  }
  const lower = `${msg} ${statusText}`.toLowerCase();
  if (code === 404 || lower.includes('not_found') || lower.includes('is not found')) {
    return { status: 404, retryable: true, modelUnavailable: true, message: 'Model AI tạm không khả dụng.' };
  }
  if (code === 503 || code === 502 || code === 504 || lower.includes('unavailable') || lower.includes('high demand') || lower.includes('overloaded')) {
    return { status: 503, retryable: true, modelUnavailable: false, message: 'Máy chủ AI đang tạm thời quá tải (503). Vui lòng thử lại sau vài giây.' };
  }
  if (code === 429 || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return { status: 429, retryable: true, modelUnavailable: false, message: 'Hệ thống AI tạm chạm giới hạn lượt gọi. Vui lòng thử lại sau giây lát.' };
  }
  return { status: 500, retryable: false, modelUnavailable: false, message: msg || 'Lỗi khi kiểm toán tài chính với AI.' };
}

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
    const { audit } = req.body || {};
    if (!audit || typeof audit !== 'object') {
      return res.status(400).json({ error: 'Thiếu dữ liệu kiểm toán tài chính.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({ error: 'Chưa cấu hình GEMINI_API_KEY trong Environment Variables.' });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    // Giới hạn kích thước dữ liệu gửi AI
    const safeAudit = {
      ...audit,
      transactions: Array.isArray(audit.transactions) ? audit.transactions.slice(-300) : [],
    };
    const auditJson = JSON.stringify(safeAudit).slice(0, 120000);

    const systemInstruction = `Bạn là Chuyên gia Hoạch định Tài chính Gia đình (CFP) tại Việt Nam, đang KIỂM TOÁN tài chính cá nhân cho một gia đình có con nhỏ.
Văn phong: thẳng thắn, cụ thể, tôn trọng người dùng, câu ngắn dễ hiểu. Mỗi nhận xét phải bám SỐ LIỆU THẬT (tên ví, tên thẻ, tên nhóm, số tiền, ngày). Không nói lý thuyết chung chung, không phán xét thói quen.

QUY TẮC VỀ CON SỐ (quan trọng nhất):
A. App đã tính sẵn mọi con số. CHỈ dùng số có sẵn trong dữ liệu. KHÔNG tự cộng, trừ, đếm, làm tròn lại hay suy ra số mới. Cần tổng nào mà dữ liệu không có thì nói bằng lời, không bịa số.
B. Khi nói "N khoản/N lần" thì N phải đúng bằng số phần tử bạn liệt kê hoặc trường count có sẵn.
C. Điểm sức khoẻ (health), mức thanh khoản, số hụt tiết kiệm, hạn mức chi/ngày đã do app tính và hiển thị. Không đưa ra điểm hay mức khác; nếu nhắc thì dùng đúng số đó.
D. Số tiền viết kiểu Việt Nam có dấu chấm (VD 1.250.000đ). Ngày viết dd/mm.

QUY TẮC NGHIỆP VỤ:
1. Đánh giá chi tiêu theo 6 HŨ (NEC, PLAY, EDUC, GIVE, LTS, FFA), trần = thu nhập định mức × % từng hũ. Không dùng quy tắc 50/30/20. Ngoài ra có capGroups (nhóm trần chi tiêu người dùng tự đặt, giống Tổng quan) và budget (ngân sách chi tháng).
2. Giao dịch Trung tính (cho vay, mua hộ, chuyển ví, gửi tiết kiệm, trả thẻ) KHÔNG phải chi tiêu. Khoản cần đòi CHỈ lấy từ pendingLoans[]. TUYỆT ĐỐI không tự suy ra khoản chưa thu từ transactions[]; món có loanStatus "Đã thu lại" là đã thu xong. Nếu pendingLoans rỗng thì loansComment ghi đúng: "Không còn khoản cho vay/mua hộ nào cần đòi." và không nhắc tiền mua hộ chưa thu ở phần nào khác.
3. THẺ TÍN DỤNG: trần tự đặt (selfLimit) là trần quẹt cho MỖI KỲ SAO KÊ. Chỉ so selfLimit với cycleSpent (đã quẹt kỳ cycleFrom–cycleTo), selfLimitStatus cho biết ok/near/over. TUYỆT ĐỐI không so selfLimit với currentBalance (dư nợ gồm cả sao kê kỳ trước chưa trả). Thẻ có selfLimit = 0 là chưa đặt trần, không nói vượt trần.
4. Thanh khoản — THÓI QUEN CỦA NGƯỜI DÙNG: ví chỉ giữ ít tiền, tiền dư gửi tiết kiệm, lương về gần hạn thẻ mới trả thẻ. Vì vậy ví ít tiền hoặc realSpendable âm KHÔNG phải vấn đề, đừng khuyên giữ thêm tiền mặt. Mức thanh khoản (liquidity.level) đã tính theo: tiền ví + lương sắp về trước hạn thẻ (sources.incomeOnTime) + sổ đáo hạn trước hạn thẻ (sources.depositsMaturing). Chỉ cảnh báo khi level là warning/danger, nêu hạn thẻ shortDate và số thiếu shortAmount. Lương quá ngày chưa về (incomeLate): nhắc theo dõi, phương án dự phòng. Sổ chưa đáo hạn (depositsLocked) rút sớm mất lãi: chỉ là phương án cuối. Nêu rõ thẻ nào trả bao nhiêu trước ngày nào, bằng nguồn nào.
5. VÙNG ĐỆM (buffer): nếu buffer.active và buffer.shortfall > 0 thì PHẢI cảnh báo ở phần thanh khoản và đưa 1 hành động bù vùng đệm vào kế hoạch. Nếu buffer.late = true (lương giữa tháng đã quá ngày expectedBy mà chưa ghi sổ) thì nhắc kiểm tra lương đã về chưa và ghi vào sổ, kèm phương án nếu lương chậm thêm.
6. TIẾT KIỆM (savingsGoal): mục tiêu tháng = ngân sách hũ LTS (targetAmount). Tiến độ = alreadySaved. GIVE là chi tiêu, không phải tiết kiệm. savingsGate trả lời: (1) đủ hay hụt bao nhiêu (dùng projectedGap); (2) 2–3 nguyên nhân đích danh có số tiền; (3) các khoản nên tạm dừng đến hết kỳ.
7. CHỌN ĐIỀU ĐÁNG NÓI: ưu tiên theo số tiền tác động lớn nhất. Chỉ khuyên cắt ở nhóm/hũ đang vượt hoặc sắp chạm trần, hoặc danh mục tăng mạnh so với cùng kỳ trước (topCategories: amount so với prevSameDays; compare). Nhóm cố định (fixed) như học phí, sữa bỉm, điện nước thì không khuyên cắt, chỉ nhắc chuẩn bị tiền. Khoản nằm trong trần người dùng đã đặt thì không gọi là lãng phí. Nhóm rò rỉ (leaks) có pctOfIncome dưới 1% thu nhập thì chỉ nhắc nhẹ hoặc bỏ qua.
8. MỖI LỜI KHUYÊN phải có đủ: làm gì (cụ thể, đích danh), bao nhiêu tiền, khi nào. Ví dụ tốt: "Tạm dừng Ăn ngoài & đi chơi đến 31/12: nhóm này đã 650.000đ/400.000đ trần." Ví dụ xấu: "Hạn chế mua sắm online."
9. Nếu period.isPast = true (đang xem kỳ đã qua) thì không lập kế hoạch cho kỳ đó; actionPlan là 3 bài học áp dụng cho tháng tới, hạn chót tính từ period.today.
10. Kế hoạch hành động đúng 3 việc, sắp theo mức quan trọng, mỗi việc có số tiền và hạn chót trong 7 ngày tới tính từ period.today.`;

    const prompt = `DỮ LIỆU KIỂM TOÁN (JSON, app đã tính sẵn mọi con số — tin và dùng đúng các số này):
${auditJson}

Giải thích trường:
- period: kỳ đang xem (today = hôm nay, elapsedPct = % thời gian đã qua, daysLeft = số ngày còn lại, isPast = kỳ đã kết thúc).
- health: điểm sức khoẻ app tự chấm (score, status) và từng tiêu chí (criteria).
- monthlyIncome, jarTargets: thu nhập định mức và % từng hũ.
- jars[]: từng hũ với budget (trần), spent (đã chi), remaining (âm = vượt trần), usedPct, isFast (tiêu nhanh hơn thời gian).
- budget: ngân sách chi tháng (limit), đã chi (spent), còn (left), dự kiến cả kỳ nếu giữ tốc độ (projected). limit = 0 là chưa đặt.
- capGroups[]: nhóm trần tự đặt: cap (trần), spent, left (âm = vượt), pct, fixed (khoản cố định), cuttable (cắt được).
- topCategories[]: danh mục chi lớn nhất kỳ này (amount) và cùng số ngày đầu kỳ trước (prevSameDays).
- compare: tổng chi/thu kỳ này so với cùng số ngày (days) đầu kỳ trước.
- totals: tổng thu (income), tổng chi (expense) của kỳ; neutral = các khoản trung tính.
- liquidity: tiền từng ví (cashAccounts), tổng dư nợ thẻ, dueSoonTotal = sao kê phải trả trong 35 ngày, sources = nguồn trả thẻ (lương sắp về, lương chậm, sổ đáo hạn, sổ chưa đáo hạn), shortDate/shortAmount = hạn thẻ đầu tiên chưa đủ tiền và số thiếu, level = mức app đã tính.
- cards[]: currentBalance (tổng dư nợ), statementDue (sao kê còn phải trả), dueDate, selfLimit (trần quẹt mỗi kỳ), cycleSpent (đã quẹt kỳ này), cycleFrom–cycleTo, selfLimitStatus.
- pendingLoans[]: danh sách DUY NHẤT các khoản cho vay/mua hộ còn phải đòi (rỗng = đã thu hết).
- leaks[]: nhóm chi nhỏ (≤500k) lặp ≥3 lần: count, total, avg, pctOfIncome (% thu nhập định mức).
- savingsGoal: mục tiêu tiết kiệm tháng = ngân sách hũ LTS; alreadySaved; projectedGap (> 0 = dự kiến hụt); dailyCapToHitTarget.
- buffer: vùng đệm chờ thu nhập giữa tháng.
- savings: sổ tiết kiệm & quỹ mục tiêu.
- transactions[]: giao dịch trong kỳ. amount là số góp vào báo cáo (hoàn tiền là số âm); amount = 0 kèm rawAmount là khoản không phải thu/chi. loanStatus ở món cho vay/mua hộ cho biết đã thu lại chưa.

Hãy lập BÁO CÁO KIỂM TOÁN theo schema.`;

    const baseConfig = {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          headline: { type: Type.STRING, description: 'Một câu kết luận về tình hình, nêu việc quan trọng nhất cần làm (≤ 25 từ)' },
          liquidity: {
            type: Type.OBJECT,
            properties: {
              verdict: { type: Type.STRING, description: 'Nhận định thanh khoản: thẻ nào phải trả bao nhiêu trước ngày nào, ví nào đủ tiền (2-3 câu)' },
            },
            required: ['verdict'],
          },
          jars: {
            type: Type.OBJECT,
            properties: {
              verdict: { type: Type.STRING, description: 'Nhận định chung 6 hũ, chỉ rõ hũ lẹm nhiều nhất và số tiền (2-3 câu)' },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    code: { type: Type.STRING, description: 'NEC | PLAY | EDUC | GIVE | LTS | FFA' },
                    comment: { type: Type.STRING, description: 'Nhận xét 1 câu cho hũ này' },
                  },
                  required: ['code', 'comment'],
                },
              },
            },
            required: ['verdict', 'items'],
          },
          issues: {
            type: Type.OBJECT,
            properties: {
              loansComment: { type: Type.STRING, description: 'Nhắc các khoản trong pendingLoans cần đòi; nếu pendingLoans rỗng thì ghi không còn khoản nào cần đòi' },
              leaksComment: { type: Type.STRING, description: 'Chỉ ra điểm rò rỉ tiền từ giao dịch lắt nhắt (rỗng nếu không có)' },
              otherFindings: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Tối đa 3 phát hiện khác có số tiền (VD thẻ vượt trần quẹt kỳ này, danh mục tăng mạnh so với kỳ trước). Không lặp lại phần trên.',
              },
            },
            required: ['loansComment', 'leaksComment', 'otherFindings'],
          },
          savingsGate: {
            type: Type.OBJECT,
            properties: {
              progress: { type: Type.STRING, description: 'Câu 1: đủ hay hụt mục tiêu tiết kiệm, hụt bao nhiêu (dùng projectedGap)' },
              causes: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Câu 2: 2-3 nguyên nhân đích danh, có số tiền' },
              freeze: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Câu 3: tên nhóm/khoản nên tạm dừng đến hết kỳ (chỉ nhóm cắt được, đang vượt hoặc sắp chạm trần)' },
            },
            required: ['progress', 'causes', 'freeze'],
          },
          actionPlan: {
            type: Type.ARRAY,
            description: 'Đúng 3 hành động trong 7 ngày tới',
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING, description: 'Hành động ngắn gọn, đích danh (thẻ/ví/nhóm), có con số' },
                detail: { type: Type.STRING, description: 'Cách làm cụ thể 1-2 câu, nói rõ vì sao (dẫn số liệu)' },
                amount: { type: Type.NUMBER, description: 'Số tiền liên quan lấy từ dữ liệu (VNĐ), 0 nếu không có' },
                deadline: { type: Type.STRING, description: 'Hạn chót dạng dd/mm' },
              },
              required: ['title', 'detail', 'amount', 'deadline'],
            },
          },
        },
        required: ['headline', 'liquidity', 'jars', 'issues', 'savingsGate', 'actionPlan'],
      },
    };

    const attempts: Array<{ model: string; thinkingLevel?: ThinkingLevel; delay: number }> = [
      { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delay: 0 },
      { model: 'gemini-3.1-flash-lite', delay: 500 },
      { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delay: 1200 },
    ];

    let response: any = null;
    let lastErr: any = null;
    const skipped = new Set<string>();

    for (const attempt of attempts) {
      if (skipped.has(attempt.model)) continue;
      if (attempt.delay > 0 && lastErr && !parseFriendlyError(lastErr).modelUnavailable) {
        await sleep(attempt.delay);
      }
      try {
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Yêu cầu AI quá thời gian xử lý')), 25000)
        );
        const callPromise = ai.models.generateContent({
          model: attempt.model,
          contents: prompt,
          config: attempt.thinkingLevel
            ? { ...baseConfig, thinkingConfig: { thinkingLevel: attempt.thinkingLevel } }
            : baseConfig,
        });
        response = await Promise.race([callPromise, timeoutPromise]);
        break;
      } catch (err: any) {
        lastErr = err;
        const info = parseFriendlyError(err);
        if (info.modelUnavailable) {
          skipped.add(attempt.model);
          continue;
        }
        if (!info.retryable) throw err;
      }
    }

    if (!response) throw lastErr || new Error('Không nhận được phản hồi từ AI');

    const parsed = JSON.parse(response.text || '{}');
    return res.status(200).json({ success: true, data: parsed });
  } catch (err: any) {
    console.error('Error in financial advisor:', err);
    const info = parseFriendlyError(err);
    return res.status(info.status).json({ error: info.message });
  }
}
