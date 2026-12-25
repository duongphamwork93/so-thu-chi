import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

/**
 * Chỉ cho người đã đăng nhập app (Firebase, Google) gọi các API AI — người lạ biết địa chỉ cũng không dùng được hạn mức AI.
 * Kiểm chữ ký mã đăng nhập (ID token) bằng khoá công khai của Google: không cần thêm khoá bí mật nào.
 * Muốn chỉ cho đúng vài tài khoản: đặt biến môi trường ALLOWED_EMAILS trên Vercel (các email cách nhau dấu phẩy).
 */
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0625605176';
const JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

export type AuthResult = { ok: true; uid: string; email?: string } | { ok: false; status: number; error: string };

/** `keys` chỉ để kiểm thử (khoá giả); bình thường dùng khoá công khai của Google. */
export async function verifyRequestUser(req: any, keys: JWTVerifyGetKey = JWKS): Promise<AuthResult> {
  const header = String(req.headers?.authorization || req.headers?.Authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return { ok: false, status: 401, error: 'Cần đăng nhập Google trong app để dùng tính năng AI.' };
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: `https://securetoken.google.com/${PROJECT_ID}`,
      audience: PROJECT_ID,
    });
    const uid = String(payload.sub || '');
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : undefined;
    if (!uid) return { ok: false, status: 401, error: 'Phiên đăng nhập không hợp lệ, hãy đăng nhập lại.' };
    if (payload.email_verified !== true) return { ok: false, status: 403, error: 'Email đăng nhập chưa được xác minh.' };
    const allowed = (process.env.ALLOWED_EMAILS || '')
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
    if (allowed.length > 0 && (!email || !allowed.includes(email)))
      return { ok: false, status: 403, error: 'Tài khoản này không được phép dùng AI của sổ.' };
    return { ok: true, uid, email };
  } catch {
    return { ok: false, status: 401, error: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ, hãy đăng nhập lại.' };
  }
}
