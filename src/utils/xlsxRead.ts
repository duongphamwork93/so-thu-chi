// Đọc file Excel (.xlsx) ngay trên trình duyệt, không cần thư viện ngoài.
// Trả về từng trang tính dưới dạng mảng hàng → mảng ô (chuỗi / số).

export type XlsxValue = string | number | null;
export interface XlsxSheetData {
  name: string;
  rows: XlsxValue[][];
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const DS = (globalThis as any).DecompressionStream;
  if (!DS) throw new Error('Trình duyệt chưa hỗ trợ giải nén file Excel. Hãy cập nhật trình duyệt.');
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DS('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buf: ArrayBuffer): Promise<Map<string, string>> {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('File không phải định dạng Excel (.xlsx).');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOff = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue;
    const lNameLen = view.getUint16(localOff + 26, true);
    const lExtraLen = view.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = bytes.subarray(start, start + compSize);
    const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null;
    if (data) out.set(name, dec.decode(data));
  }
  return out;
}

const colIndex = (ref: string) => {
  const letters = ref.replace(/[0-9]/g, '');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

const textOf = (el: Element) =>
  Array.from(el.getElementsByTagName('t'))
    .map(t => t.textContent || '')
    .join('');

/** opts.skipFormulas: ô có công thức trả về null (không dùng giá trị tính sẵn lưu trong file). */
export async function readXlsx(file: File, opts?: { skipFormulas?: boolean }): Promise<XlsxSheetData[]> {
  const files = await unzip(await file.arrayBuffer());
  const parser = new DOMParser();
  const xml = (name: string) => {
    const s = files.get(name);
    return s ? parser.parseFromString(s, 'application/xml') : null;
  };

  const shared: string[] = [];
  const sst = xml('xl/sharedStrings.xml');
  if (sst) Array.from(sst.getElementsByTagName('si')).forEach(si => shared.push(textOf(si)));

  const wb = xml('xl/workbook.xml');
  const rels = xml('xl/_rels/workbook.xml.rels');
  const relMap = new Map<string, string>();
  if (rels) {
    Array.from(rels.getElementsByTagName('Relationship')).forEach(r => {
      const target = r.getAttribute('Target') || '';
      relMap.set(r.getAttribute('Id') || '', target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    });
  }
  const sheets: XlsxSheetData[] = [];
  const sheetEls = wb ? Array.from(wb.getElementsByTagName('sheet')) : [];
  for (const sh of sheetEls) {
    const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || '';
    const path = relMap.get(rid);
    const doc = path ? xml(path) : null;
    if (!doc) continue;
    const rows: XlsxValue[][] = [];
    Array.from(doc.getElementsByTagName('row')).forEach(rowEl => {
      const rIdx = Number(rowEl.getAttribute('r') || rows.length + 1) - 1;
      const row: XlsxValue[] = [];
      Array.from(rowEl.getElementsByTagName('c')).forEach((c, ci) => {
        const ref = c.getAttribute('r');
        const idx = ref ? colIndex(ref) : ci;
        const t = c.getAttribute('t');
        const v = c.getElementsByTagName('v')[0]?.textContent ?? null;
        let val: XlsxValue = null;
        if (opts?.skipFormulas && c.getElementsByTagName('f').length > 0) val = null;
        else if (t === 's') val = v !== null ? shared[Number(v)] ?? '' : '';
        else if (t === 'inlineStr') val = textOf(c);
        else if (t === 'str' || t === 'b' || t === 'e') val = v;
        else if (v !== null && v !== '') val = Number(v);
        row[idx] = val;
      });
      rows[rIdx] = row;
    });
    sheets.push({ name: sh.getAttribute('name') || '', rows: Array.from(rows, r => r || []) });
  }
  return sheets;
}

/** Số ngày Excel → YYYY-MM-DD */
export function excelDateToIso(v: XlsxValue): string {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return s.slice(0, 10);
}
