import { auth } from '../firebase';

export const AI_LOGIN_REQUIRED = 'Cần đăng nhập Google (nút "Đăng nhập" ở đầu trang) để dùng tính năng AI.';

/**
 * Gọi các API AI (/api/gemini/*) kèm mã đăng nhập Firebase của người dùng.
 * Máy chủ chỉ trả lời khi mã hợp lệ, nên người lạ biết địa chỉ cũng không dùng được hạn mức AI.
 */
export async function aiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const user = auth.currentUser;
  if (!user) throw new Error(AI_LOGIN_REQUIRED);
  const token = await user.getIdToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...init, headers });
}
