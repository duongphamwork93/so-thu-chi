// Sổ Plus lưu trên đám mây dưới dạng 1 chuỗi `payload` — quy tắc Firestore giới hạn 200.000 ký tự.
// Khi dữ liệu lớn hơn (nhiều mốc, giao dịch đã xoá, khoản mua hộ…), nén gzip + base64 với tiền tố "gz:"
// (JSON thường nén còn ~1/5–1/10). Dùng CompressionStream có sẵn trong trình duyệt, không cần thư viện.

export const PLUS_PAYLOAD_LIMIT = 200_000;
const RAW_MAX = 190_000;

const toB64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const res = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

/** Chuỗi lưu đám mây: JSON thô nếu đủ nhỏ, ngược lại "gz:<base64>". Trả null nếu vẫn quá giới hạn. */
export async function encodePlusPayload(json: string): Promise<string | null> {
  if (json.length <= RAW_MAX) return json;
  if (typeof CompressionStream === 'undefined') return null;
  const gz = await pipe(new TextEncoder().encode(json), new CompressionStream('gzip'));
  const out = 'gz:' + toB64(gz);
  return out.length < PLUS_PAYLOAD_LIMIT ? out : null;
}

export async function decodePlusPayload(payload: string): Promise<string> {
  if (!payload.startsWith('gz:')) return payload;
  const raw = await pipe(fromB64(payload.slice(3)), new DecompressionStream('gzip'));
  return new TextDecoder().decode(raw);
}
