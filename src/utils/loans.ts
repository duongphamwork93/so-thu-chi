import { removeVietnameseAccents } from '../constants/categories';
import { StorageData, Transaction } from '../types/finance';
import { PlusData } from '../types/plus';
import { diffDays } from './period';
import { expandReportRecords } from './txSplits';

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

/**
 * Khoản "Cho vay / Mua hộ" chưa thu hồi:
 * - chưa được bấm "Đã nhận tiền" (plus.loanSettled), và
 * - chưa thấy bút toán Thu nợ đối ứng (cùng người hoặc cùng số tiền, ghi sau ngày chi).
 */
export function getPendingLoans(data: StorageData, plus: PlusData, todayStr: string): PendingLoan[] {
  const sourceName = (id?: string) =>
    data.cards.find(c => c.id === id)?.name || data.accts.find(a => a.id === id)?.name || '';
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
        }
      }
      // Không rõ người: chỉ khớp khoản thu nợ ĐÚNG số tiền
      if (rem > 1000 && rem === t.amount) {
        const m = repayments.find(r => r.date >= t.date && !byPerson(r) && Math.abs((left.get(r.id) || 0) - t.amount) < 1000);
        if (m) {
          left.set(m.id, (left.get(m.id) || 0) - t.amount);
          rem = 0;
        }
      }
      if (rem > 1000) pending.push({ t, rem: Math.round(rem) });
    });
  return pending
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
