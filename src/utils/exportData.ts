import { CategoryInfo } from '../constants/categories';
import { StorageData, Transaction } from '../types/finance';
import { classifyJar, JAR_META } from './jars';
import { buildXlsx, XCell } from './xlsx';

function csvCell(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function download(content: BlobPart, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Xuất toàn bộ giao dịch ra CSV (UTF-8 có BOM để Excel đọc đúng tiếng Việt). */
export function exportTransactionsCSV(
  data: StorageData,
  categoryMap: Record<string, CategoryInfo>,
  records: Transaction[] = data.records,
  suffix = 'tat_ca'
) {
  const sourceName = (id?: string) => {
    if (!id) return '';
    return data.accts.find(a => a.id === id)?.name || data.cards.find(c => c.id === id)?.name || id;
  };
  const header = ['Ngày', 'Loại', 'Danh mục', 'Hũ', 'Số tiền', 'Ví / Thẻ', 'Ghi chú', 'Đối tượng', 'Chuyến đi / Sự kiện', 'Không tính báo cáo'];
  const rows = [...records]
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || 0) - (b.createdAt || 0))
    .map(r => [
      r.date,
      r.type === 'in' ? 'Thu' : r.type === 'refund' ? 'Hoàn tiền' : 'Chi',
      categoryMap[r.cat]?.name || r.cat,
      r.type !== 'in' ? (() => {
        const jar = classifyJar(r, categoryMap);
        return jar ? JAR_META[jar].code : 'Trung tính';
      })() : '',
      r.type !== 'out' ? r.amount : -r.amount,
      sourceName(r.accountId),
      r.note || '',
      r.counterparty || '',
      r.tripName || '',
      r.excludeFromReport ? 'x' : '',
    ]);
  const csv = [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
  const stamp = new Date().toISOString().slice(0, 10);
  download('﻿' + csv, `sothuchi_giao_dich_${suffix}_${stamp}.csv`, 'text/csv;charset=utf-8');
}

/** Xuất giao dịch ra file Excel (.xlsx) đã định dạng: tiêu đề, cột vừa khít, ngày dd/mm/yyyy, tiền có dấu chấm, tổng cuối bảng. */
export function exportTransactionsXLSX(
  data: StorageData,
  categoryMap: Record<string, CategoryInfo>,
  records: Transaction[],
  suffix: string,
  periodLabel: string
) {
  const sourceName = (id?: string) => {
    if (!id) return '';
    return data.accts.find(a => a.id === id)?.name || data.cards.find(c => c.id === id)?.name || '';
  };
  const sorted = [...records].sort(
    (a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || 0) - (b.createdAt || 0)
  );
  const hasCounterparty = sorted.some(r => r.counterparty);
  const hasTrip = sorted.some(r => r.tripName);
  const hasExclude = sorted.some(r => r.excludeFromReport);

  const cols: { title: string; width: number; cell: (r: Transaction) => XCell }[] = [
    { title: 'Ngày', width: 12, cell: r => ({ t: 'date', v: r.date, s: 'date' }) },
    { title: 'Loại', width: 10, cell: r => ({ t: 'text', v: r.type === 'in' ? 'Thu' : r.type === 'refund' ? 'Hoàn tiền' : 'Chi', s: 'center' }) },
    { title: 'Danh mục', width: 24, cell: r => ({ t: 'text', v: categoryMap[r.cat]?.name || r.cat, s: 'text' }) },
    {
      title: 'Hũ',
      width: 8,
      cell: r => {
        if (r.type === 'in') return { t: 'text', v: '', s: 'center' };
        const jar = classifyJar(r, categoryMap);
        return { t: 'text', v: jar ? JAR_META[jar].code : '—', s: 'center' };
      },
    },
    { title: 'Số tiền (₫)', width: 15, cell: r => ({ t: 'num', v: r.type !== 'out' ? r.amount : -r.amount, s: 'money' }) },
    { title: 'Ví / Thẻ', width: 15, cell: r => ({ t: 'text', v: sourceName(r.accountId), s: 'text' }) },
    { title: 'Ghi chú', width: 60, cell: r => ({ t: 'text', v: r.note || '', s: 'text' }) },
  ];
  if (hasCounterparty) cols.push({ title: 'Đối tượng', width: 18, cell: r => ({ t: 'text', v: r.counterparty || '', s: 'text' }) });
  if (hasTrip) cols.push({ title: 'Chuyến đi / Sự kiện', width: 20, cell: r => ({ t: 'text', v: r.tripName || '', s: 'text' }) });
  if (hasExclude) cols.push({ title: 'Ngoài báo cáo', width: 11, cell: r => ({ t: 'text', v: r.excludeFromReport ? '✓' : '', s: 'center' }) });

  const totalIn = sorted.filter(r => r.type === 'in').reduce((s, r) => s + r.amount, 0);
  // Tổng chi đã trừ hoàn tiền
  const totalOut = sorted.reduce((s, r) => s + (r.type === 'out' ? r.amount : r.type === 'refund' ? -r.amount : 0), 0);
  const today = new Date();
  const todayStr = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
  const blank = (): XCell[] => cols.map(() => null);
  const moneyIdx = 4;
  const totalRow = (label: string, v: number): XCell[] => {
    const row = blank();
    row[2] = { t: 'text', v: label, s: 'totalLabel' };
    row[3] = { t: 'text', v: '', s: 'totalLabel' };
    row[moneyIdx] = { t: 'num', v, s: 'totalMoney' };
    return row;
  };

  const rows: XCell[][] = [
    [{ t: 'text', v: `SỔ THU CHI — ${periodLabel}`, s: 'title' }],
    [{ t: 'text', v: `Xuất ngày ${todayStr} · ${sorted.length} giao dịch`, s: 'sub' }],
    [],
    cols.map(c => ({ t: 'text', v: c.title, s: 'header' })),
    ...sorted.map(r => cols.map(c => c.cell(r))),
    [],
    totalRow('Tổng thu', totalIn),
    totalRow('Tổng chi', -totalOut),
    totalRow('Chênh lệch', totalIn - totalOut),
  ];

  const bytes = buildXlsx([
    { name: 'Giao dịch', columns: cols.map(c => ({ width: c.width })), rows, headerRow: 3, dataRows: sorted.length },
  ]);
  const stamp = new Date().toISOString().slice(0, 10);
  download(bytes as Uint8Array<ArrayBuffer>, `sothuchi_giao_dich_${suffix}_${stamp}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
