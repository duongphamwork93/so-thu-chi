import { removeVietnameseAccents } from '../constants/categories';
import { StorageData, Transaction } from '../types/finance';
import { PlusData } from '../types/plus';
import { diffDays } from './period';
import { expandReportRecords, SPLIT_SEP } from './txSplits';

export interface PendingLoan {
  txId: string;
  person: string;
  item: string;
  date: string;
  daysAgo: number;
  amount: number;
  sourceName: string;
}

const norm = (s?: string) => removeVietnameseAccents(s || '').replace(/\s+/g, ' ').trim();

const FILLER_RE = /(^|\s)(mua hộ|mua giúp|trả hộ|đặt hộ|cho vay|tạm ứng|ứng trước|cho)(?=\s|$)/giu;

const PERSON_RE = /\b(chị|chi|anh|em|cô|co|chú|chu|bác|bac|dì|di|cậu|cau|mợ|mo|mẹ|me|bố|bo|ông|ong|bà|ba|bạn|ban)\s+([A-ZÀ-Ỹa-zà-ỹđĐ][\wÀ-ỹđĐ]*)/iu;

/** Tách "người được mua hộ" và "tên món" từ đối tượng / ghi chú. */
export function splitLoanParty(tx: Pick<Transaction, 'counterparty' | 'note'>): { person: string; item: string } {
  const note = (tx.note || '').trim();
  if (tx.counterparty?.trim()) {
    const who = tx.counterparty.trim();
    const item = note.replace(new RegExp(who.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '').replace(FILLER_RE, ' ').replace(/\s+/g, ' ').trim();
    return { person: who, item: item || note };
  }
  const m = note.match(PERSON_RE);
  if (m) {
    const person = `${m[1].charAt(0).toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2].charAt(0).toUpperCase()}${m[2].slice(1)}`;
    const item = note
      .replace(m[0], '')
      .replace(FILLER_RE, ' ')
      .replace(/^[\s,:;-]+|[\s,:;-]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return { person, item };
  }
  return { person: 'Chưa ghi tên', item: note || 'Cho vay / Mua hộ' };
}

/** Khoá so khớp tên món: bỏ dấu, chữ thường, chỉ giữ chữ + số; lấy tối đa `len` ký tự đầu. */
function itemKey(s: string, len = 20): string {
  return (s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, len);
}

/** Một món mua hộ đã được thu lại bằng một khoản thu nợ (bấm "Đã nhận tiền" hoặc app tự ghép). */
export interface LoanLink {
  loanId: string; // id dòng mua hộ (có thể là món trong đơn gộp: "txId#itemId")
  repId: string; // id khoản thu nợ
  amount: number;
  auto: boolean; // true = app tự ghép (theo tên món / tên người / đúng số tiền)
  loan?: Transaction; // dòng mua hộ (đã tách món)
  rep?: Transaction; // khoản thu nợ
}

function matchLoans(data: StorageData, plus: PlusData): { pending: { t: Transaction; rem: number }[]; links: LoanLink[]; lines: Transaction[] } {
  const links: LoanLink[] = [];
  // Mỗi khoản thu nợ có "sức chứa" = số tiền − các khoản đã gạch bằng nó (plus.loanSettled):
  // nhận gộp 1 lần từ 1 người gạch được nhiều khoản (cũ nhất trước), kể cả khi danh sách đã gạch chưa đồng bộ hết sang máy này
  // Tính theo TỪNG MÓN: món mua hộ nằm trong đơn gộp nhiều món cũng là khoản phải thu (mục B4, B5)
  const lines = expandReportRecords(data.records, plus);
  const byId = new Map([...data.records, ...lines].map(r => [r.id, r]));
  const used: Record<string, number> = {};
  Object.entries(plus.loanSettled).forEach(([loanId, repId]) => {
    used[repId] = (used[repId] || 0) + (byId.get(loanId)?.amount ?? Infinity) /* khoản cho vay đã xoá / gộp vào đơn → coi như đã dùng hết khoản thu */;
  });
  const repayments = data.records.filter(
    t => t.type === 'in' && (t.cat === 'thu_no' || t.cat === 'thu_khac') && t.amount - (used[t.id] || 0) > 1000
  );
  const left = new Map(repayments.map(r => [r.id, r.amount - (used[r.id] || 0)]));

  const pending: { t: Transaction; rem: number }[] = [];
  const unmatched: { t: Transaction; byPerson: (r: Transaction) => boolean }[] = [];
  lines
    .filter(t => t.type === 'out' && t.cat === 'cho_vay' && !plus.loanSettled[t.id])
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach(t => {
      const { person } = splitLoanParty(t);
      const who = norm(person);
      const named = Boolean(who && who !== 'chua ghi ten');
      // So khớp tên theo TỪ (tránh "a" khớp nhầm mọi ghi chú có chữ a)
      const esc = who.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wordRe = new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`);
      const byPerson = (r: Transaction) => named && (norm(r.counterparty) === who || wordRe.test(norm(r.note)));
      let rem = t.amount;
      // Khoản thu ghi rõ TÊN MÓN (vd "Thu tiền mua hộ gộp 4 khoản: …; VoiSportSaiGon …") → gạch đúng món đó, kể cả món chưa ghi tên người
      const key = itemKey(splitLoanParty(t).item);
      if (key.length >= 8) {
        for (const r of repayments) {
          if (rem <= 1000) break;
          if (r.date < t.date || !itemKey(r.note || '', 100000).includes(key)) continue;
          const l = left.get(r.id) || 0;
          if (l <= 0) continue;
          const take = Math.min(l, rem);
          left.set(r.id, l - take);
          rem -= take;
          links.push({ loanId: t.id, repId: r.id, amount: Math.round(take), auto: true });
        }
      }
      // Cùng người: trừ dần các khoản đã trả (trả thiếu → phần còn lại vẫn là nợ)
      if (named) {
        for (const r of repayments) {
          if (rem <= 1000) break;
          if (r.date < t.date || !byPerson(r)) continue;
          const l = left.get(r.id) || 0;
          if (l <= 0) continue;
          const take = Math.min(l, rem);
          left.set(r.id, l - take);
          rem -= take;
          links.push({ loanId: t.id, repId: r.id, amount: Math.round(take), auto: true });
        }
      }
      if (rem > 1000 && rem === t.amount) unmatched.push({ t, byPerson });
      else if (rem > 1000) pending.push({ t, rem: Math.round(rem) });
    });
  // Không rõ người, không khớp tên món: chỉ khớp phần CÒN LẠI của khoản thu nợ ĐÚNG bằng số tiền.
  // Làm SAU khi mọi khoản đã ghép theo tên món / tên người, để khoản thu gộp nhiều món (vd 1.435.438 = 4 món)
  // đã trừ xong các món ghép được → phần dư đúng bằng món cuối (tên món ghi trong khoản thu khác tên trong sổ).
  unmatched.forEach(({ t, byPerson }) => {
    const m = repayments.find(r => r.date >= t.date && !byPerson(r) && Math.abs((left.get(r.id) || 0) - t.amount) < 1000);
    if (m) {
      left.set(m.id, (left.get(m.id) || 0) - t.amount);
      links.push({ loanId: t.id, repId: m.id, amount: Math.round(t.amount), auto: true });
    } else pending.push({ t, rem: Math.round(t.amount) });
  });
  pending.sort((a, b) => a.t.date.localeCompare(b.t.date));
  Object.entries(plus.loanSettled).forEach(([loanId, repId]) => {
    const line = byId.get(loanId);
    if (line && line.type === 'out') links.push({ loanId, repId, amount: Math.round(line.amount), auto: false });
  });
  return { pending, links, lines };
}

/** Các cặp "món mua hộ ↔ khoản thu nợ đã thu lại món đó" — để xem chi tiết 2 chiều. */
export function getLoanLinks(data: StorageData, plus: PlusData): LoanLink[] {
  const { links, lines } = matchLoans(data, plus);
  const byId = new Map([...data.records, ...lines].map(r => [r.id, r]));
  return links.map(l => ({ ...l, loan: byId.get(l.loanId), rep: byId.get(l.repId) }));
}

/**
 * Khoản "Cho vay / Mua hộ" chưa thu hồi:
 * - chưa được bấm "Đã nhận tiền" (plus.loanSettled), và
 * - chưa thấy bút toán Thu nợ đối ứng (cùng người hoặc cùng số tiền, ghi sau ngày chi).
 */
export function getPendingLoans(data: StorageData, plus: PlusData, todayStr: string): PendingLoan[] {
  const sourceName = (id?: string) =>
    data.cards.find(c => c.id === id)?.name || data.accts.find(a => a.id === id)?.name || '';
  return matchLoans(data, plus).pending
    .map(({ t, rem }) => {
      const { person, item } = splitLoanParty(t);
      return {
        txId: t.id,
        person,
        item,
        date: t.date,
        daysAgo: Math.max(0, diffDays(t.date, todayStr)),
        amount: rem,
        sourceName: sourceName(t.accountId),
      };
    })
    .reverse();
}

/**
 * Tiền MUA HỘ / CHO VAY chưa thu lại — là khoản PHẢI THU, cộng vào tài sản (mục B4).
 * Bỏ các khoản đã có trong Sổ nợ (tạo từ "Cho vay" ở Sổ nợ → đã tính trong phải thu của Sổ nợ), tránh cộng 2 lần.
 */
export function pendingLoanReceivable(data: StorageData, plus: PlusData, todayStr: string): number {
  const openLends = (data.debts || []).filter(d => d.dir === 'lend' && !d.closed);
  const used = new Set<string>();
  return getPendingLoans(data, plus, todayStr).reduce((s, l) => {
    const tx = data.records.find(r => r.id === l.txId);
    if (tx && /^cho vay: /i.test(tx.note || '')) {
      const d = openLends.find(x => !used.has(x.id) && Math.round(x.amount) === Math.round(tx.amount) && (tx.note || '').includes(x.targetName));
      if (d) {
        used.add(d.id);
        return s;
      }
    }
    return s + Math.round(l.amount);
  }, 0);
}

/** Ghi chú đánh dấu món mua hộ đã nhận lại tiền (tránh bấm/ghi thu lặp). */
export const RECEIVED_MARK = 'Đã nhận tiền hoàn';
export function withReceivedMark(text: string | undefined, dateStr: string): string {
  const t = (text || '').trim();
  if (t.includes(RECEIVED_MARK)) return t;
  const dm = `${dateStr.slice(8, 10)}/${dateStr.slice(5, 7)}`;
  return `${t}${t ? ' · ' : ''}✓ ${RECEIVED_MARK} ${dm}`;
}

/** Ghi "✓ Đã nhận tiền hoàn dd/mm" vào chính khoản mua hộ: giao dịch thường → ghi chú; món trong đơn gộp → tên món. */
export function markLoanReceivedNote(
  loanId: string,
  dateStr: string,
  records: Transaction[],
  updateTransaction: (id: string, u: Partial<Transaction>) => void,
  updatePlus: (fn: (prev: PlusData) => Partial<PlusData>) => void
): void {
  if (loanId.includes(SPLIT_SEP)) {
    const [base, itemId] = loanId.split(SPLIT_SEP);
    updatePlus(prev => {
      const items = prev.txSplits?.[base];
      if (!items?.some(it => it.id === itemId)) return {};
      return { txSplits: { ...prev.txSplits, [base]: items.map(it => (it.id === itemId ? { ...it, name: withReceivedMark(it.name, dateStr) } : it)) } };
    });
    return;
  }
  const tx = records.find(r => r.id === loanId);
  if (tx) updateTransaction(loanId, { note: withReceivedMark(tx.note, dateStr) });
}
