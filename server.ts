import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '20mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, hasKey: !!process.env.GEMINI_API_KEY });
});

// 1. Quét & bóc tách hóa đơn / sao kê ngân hàng qua ảnh hoặc văn bản
app.all('/api/gemini/parse-receipt', async (req, res) => {
  const handler = (await import('./api/gemini/parse-receipt.ts')).default;
  return handler(req, res);
});

// 2. Nhập nhanh câu lệnh tiếng Việt tự nhiên
app.all('/api/gemini/quick-text', async (req, res) => {
  const handler = (await import('./api/gemini/quick-text.ts')).default;
  return handler(req, res);
});

// 3. Phân tích tài chính cá nhân & đưa ra lời khuyên thông minh
app.all('/api/gemini/advisor', async (req, res) => {
  const handler = (await import('./api/gemini/advisor.ts')).default;
  return handler(req, res);
});

// Endpoint cập nhật giá thị trường tự động cho cổ phiếu, vàng, bạc, crypto
app.all('/api/gemini/update-market-prices', async (req, res) => {
  const handler = (await import('./api/gemini/update-market-prices.ts')).default;
  return handler(req, res);
});

// Endpoint nhận diện giọng nói & bóc tách giao dịch (gemini-3.5-transcribe + gemini-3.1-flash-lite)
app.all('/api/gemini/voice-parse', async (req, res) => {
  const handler = (await import('./api/gemini/voice-parse.ts')).default;
  return handler(req, res);
});

// Setup Vite middlewares in development or static files in production
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
