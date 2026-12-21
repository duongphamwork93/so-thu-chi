// Đọc sheet đầu tiên của file bảng tính thành các dòng chữ.
// .xlsx → dùng bộ đọc sẵn có (xlsxRead); file ".xls" dạng bảng HTML (nhiều ngân hàng xuất kiểu này) và .csv cũng đọc được.
// File .xls nhị phân đời cũ (BIFF) chưa hỗ trợ → báo người dùng lưu lại thành .xlsx.
import { readXlsx } from './xlsxRead';

function readHtmlTable(text: string): string[][] {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return Array.from(doc.querySelectorAll('tr')).map(tr =>
    Array.from(tr.querySelectorAll('td,th')).map(td => (td.textContent || '').replace(/\s+/g, ' ').trim())
  );
}

function readCsv(text: string): string[][] {
  const first = text.split('\n')[0] || '';
  const delim = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  if (cur || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

export async function readSpreadsheetRows(file: File): Promise<string[][]> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  let rows: string[][];
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const sheets = await readXlsx(file);
    const sheet = sheets.find(s => s.rows.length > 0) || sheets[0];
    rows = (sheet?.rows || []).map(r => Array.from(r, v => (v === null || v === undefined ? '' : String(v))));
  } else if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) {
    throw new Error('File .xls đời cũ chưa đọc được. Mở file bằng Excel / Google Sheets, chọn "Lưu thành" .xlsx rồi chọn lại.');
  } else {
    let text = await file.text();
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    rows = /<table[\s>]/i.test(text) ? readHtmlTable(text) : readCsv(text);
  }
  return rows.map(r => r.map(c => String(c ?? '').trim()));
}

export interface SheetRows {
  name: string;
  rows: string[][];
}

/** Đọc tất cả trang tính. skipFormulas: ô công thức bỏ trống (không dùng giá trị tính sẵn). File .csv / bảng HTML → 1 trang. */
export async function readSpreadsheetSheets(file: File, opts?: { skipFormulas?: boolean }): Promise<SheetRows[]> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const sheets = await readXlsx(file, { skipFormulas: Boolean(opts?.skipFormulas) });
    return sheets.map(s => ({
      name: s.name,
      rows: s.rows.map(r => Array.from(r, v => (v === null || v === undefined ? '' : String(v)))),
    }));
  }
  return [{ name: file.name, rows: await readSpreadsheetRows(file) }];
}
