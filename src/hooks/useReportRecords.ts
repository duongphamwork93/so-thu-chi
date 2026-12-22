import { useMemo } from 'react';
import { useFinance } from '../context/FinanceContext';
import { usePlus } from '../context/PlusContext';
import { expandReportRecords } from '../utils/txSplits';

/** Giao dịch dùng cho báo cáo: tách đơn nhiều món, trừ hoàn tiền vào đúng món / khoản chi gốc. */
export function useReportRecords() {
  const { data } = useFinance();
  const { plus } = usePlus();
  return useMemo(
    () => expandReportRecords(data.records, plus),
    [data.records, plus.txSplits, plus.refundLinks]
  );
}
