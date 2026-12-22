# BÁO CÁO RÀ SOÁT — Sổ Thu Chi (Bước 1, chưa sửa mã)

Ngày rà soát: 22/12/2026 · Nhánh: `claude/ra-soat-so-lieu` · Bản đang chạy: so-thu-chi-delta.vercel.app

Ở bước này mình chỉ đọc mã và chạy thử bộ số mẫu mục D qua các hàm tính của app, trên dữ liệu giả và tách khỏi tài khoản thật. Mình **chưa sửa dòng code nào**, cũng **chưa đụng vào dữ liệu thật** của bạn.

---

## 1. Nguyên nhân từng lỗi mục A

| # | Lỗi | Nguyên nhân trong mã | File : dòng |
|---|---|---|---|
| 1 | Lịch 12/12 ra khoảng −1,8tr, Sổ thu chi ra −1.292.388 | Lịch lấy `data.records` (bản ghi gốc, **chưa tách món**), nên đơn gộp được tính nguyên cục. Sổ thu chi thì dùng bản tách món `expandReportRecords`. Khoản chênh 505.303 = VoiSport 251.599 + AONIJIE 253.704, tức 2 món mua hộ trong 2 đơn gộp ngày 12/12. | `src/components/views/OverviewView.tsx:115-118` (nguồn dữ liệu), `:166-180` (cộng theo ngày) |
| 2 | "Còn được tiêu" có 2 số: −565.935 và +2.384.759 | **Hai công thức khác gốc nhau.** Tổng quan tính = Ngân sách chi (`settings.budget` 23tr) − đã chi. Thẻ 6 Hũ tính = (thu nhập định mức × % hũ NEC + PLAY) − đã chi theo hũ. Thêm nữa, số "/ngày" lại chia theo **NEC + PLAY + EDUC**, khác với nhãn "NEC + PLAY". Khi ngân sách tổng đã vượt, thẻ Hũ vẫn gợi ý "277.000/ngày". | `OverviewView.tsx:297-303, 438-455`; `src/components/overview/JarBudgetCard.tsx:56-71, 103-117, 164` |
| 3 | Ba mức trần: 23tr / 22,7tr / 24tr | Có ba nguồn độc lập và không nguồn nào kiểm tra nguồn nào. (a) `data.settings.budget` = 23tr. (b) Tổng `plus.categoryCaps` = 22,7tr. (c) Hũ = `plus.monthlyIncome` × % (48tr × 50% = 24tr). `suggestCaps` có so với ngân sách, nhưng chỉ khi bấm "Tối ưu". | `OverviewView.tsx:219, 300`; `src/utils/categoryCaps.ts:90-…`; `src/utils/jars.ts:128`; `ReportsView.tsx:478` |
| 4 | "Nguy cơ hụt 566k" so với mục tiêu tiết kiệm 25tr | "Tiết kiệm mục tiêu" = thu nhập định mức − ngân sách = 48 − 23 = 25tr. Còn "Nguy cơ hụt" thực chất là **số vượt ngân sách chi** (23.565.935 − 23.000.000), không liên quan tới số đã tiết kiệm. Thu − chi thực tế mới là 24.552.214 − 23.565.935 = 986.279, nhưng app không hiện con số này. | `OverviewView.tsx:303, 457-466` |
| 5 | Sổ đáo hạn 17/12, ngày 22/12 vẫn báo "sắp đáo hạn / hôm nay" | `calculateDepositAccrued` có `daysLeft = Math.max(0, …)`, nên quá hạn bao nhiêu ngày thì vẫn ra 0, dẫn đến nhãn "Đáo hạn hôm nay". Tiêu đề thì luôn ghi "sắp đáo hạn". Ngoài ra `new Date('YYYY-MM-DD')` hiểu theo giờ **UTC** (tức 7h sáng giờ VN) trong khi "bây giờ" lấy theo giờ máy, nên có thể lệch 1 ngày. Có 22 chỗ khác cũng dùng `new Date()` trực tiếp. | `src/utils/formatters.ts:120-135`; `OverviewView.tsx:264-279` |
| 6 | Cashback HSBC 74.519 bị tính là thu nhập, VIB thì không | **Phụ thuộc vào cách nhập.** Nút "Hoàn tiền" (CashbackModal) tự đặt `excludeFromReport: true`. Còn khi nhập sao kê, cashback thành `type:'in', cat:'hoan_tien'` mà **không** có cờ đó. Hàm `countsAsIncome` không loại `hoan_tien` nên khoản này bị tính là thu. | `src/utils/bankStatement.ts:217`; `src/components/modals/BankImportModal.tsx:200`; `src/utils/reportScope.ts:15, 34-37`; `CashbackModal.tsx:42-61` |
| 7 | Xem tháng cũ vẫn hiện "Số dư khả dụng" hiện tại | Sổ thu chi luôn lấy `a.balance` hiện tại. Với thẻ thì hiện hạn mức − dư nợ nhưng vẫn dùng cùng nhãn đó. Hàm `snapshotAt` (đã viết cho tab Tài sản) chưa được dùng ở đây. | `src/components/views/LedgerView.tsx:120-130, 236` |
| 8 | So với tháng trước khi tháng 11 thiếu dữ liệu | `fiveMonthStats.expChangePct` so thẳng hai tháng mà không kiểm tra ngày bắt đầu có dữ liệu (`plus.openings[...].date`, ví dụ ngân hàng từ 22/11). | `OverviewView.tsx:139-163, 789-795` |
| 9 | Khoản 5tr ngày 04/12 chuyển cho cá nhân nhưng xếp loại "trả thẻ" | Kiểu giao dịch **không có trường** chỉ rõ thẻ hay khoản nợ nào được giảm. Danh mục `tra_no` chỉ là nhãn, nên khoản 5tr này không làm giảm dư nợ thẻ hay sổ nợ nào. Màn hình thêm/sửa cũng không bắt chọn. Riêng luồng "Thanh toán sao kê" thì có gắn thẻ, nhưng qua mã `tx_pay_` và ghi chú. | `src/types/finance.ts:110-130`; `AddTransactionModal.tsx` (không xử lý `tra_no`); `creditCardStatement.ts:150-172` |
| 10 | "Xóa hết" và "Dọn nháp" nằm sát bộ lọc | Hai nút này nằm ngay dưới ô tìm kiếm. Hộp xoá chỉ có **đường link** gợi ý sao lưu, không tự sao lưu, không bắt gõ xác nhận, và không có cách khôi phục. | `LedgerView.tsx:316-332`; `src/components/modals/ClearTransactionsModal.tsx:112-137` |
| 11 | "Đầu tư & Vàng" hiện 17 | Số đếm là `data.holds.length`, tức số **lần mua**. Danh sách thì nhóm theo mã (`h.code`), nên chỉ có 10 dòng. | `src/components/views/AssetsView.tsx:368`; `src/components/assets/HoldingsGrouped.tsx:85-89` |

---

## 2. Những nơi tính trùng công thức (cùng một khái niệm, mỗi nơi tính một kiểu)

**Tổng chi / tổng thu:** có 11 nơi tự lọc và tự cộng.

| Nơi | Dữ liệu dùng | Tách món? | Bỏ cặp mua–huỷ? | Bỏ trả nợ / mua hộ | Ghi chú |
|---|---|---|---|---|---|
| Tổng quan – KPI (`OverviewView.tsx:120-136, 297`) | reportRecords | ✔ | ✔ (kể cả khác tháng) | ✔ + `isDebtRepayment` | KPI ≠ `totalExpense` khi có khoản trả nợ không dùng danh mục `tra_no` |
| Tổng quan – biểu đồ 5 tháng (`:139-150`) | reportRecords | ✔ | ✘ | ✔ | Có thể lệch KPI cùng tháng |
| Tổng quan – Lịch (`:115, 166`) | **data.records** | ✘ | ✘ | ✔ | **Lỗi A1** |
| Sổ thu chi (`LedgerView.tsx:52-62, 111`) | expand | ✔ | ✘ (cộng trừ tự triệt tiêu) | ✔ | |
| Báo cáo (`ReportsView.tsx:107-125`) | reportRecords | ✔ | ✔ | ✔ | Phần hũ (`:472`) dùng data.records |
| 6 Hũ (`jars.ts:110-121`) | reportRecords | ✔ | ✘ | lọc riêng theo `classifyJar` | Có thêm trừ cashback→NEC |
| Trần nhóm (`categoryCaps.ts:49-84`) | reportRecords | ✔ | ✔ | danh sách `NOT_SPENDING` riêng | **Mọi khoản hoàn không nối được đều bị bỏ** (xem mục 3 – N2) |
| Trần quẹt thẻ (`cardSelfLimit.ts`) | data | — | — | — | Riêng theo sao kê, đúng mục đích |
| Tư vấn / Kiểm toán (`financialAudit.ts:127-137`) | **data.records** | ✘ | ✘ | ✔ | Mua hộ trong đơn gộp bị tính là chi |
| Chuyến đi / Liên hệ (`TripsContactsModal.tsx`) | — | — | — | — | Có công thức riêng |
| Excel (`exportData.ts`, `ledgerExport.ts:49-57`) | **data.records** | ✘ | ✘ | Trạng thái chỉ xét `excludeFromReport` / trả nợ | Gửi tiết kiệm, đầu tư bị ghi "Tính vào ngân sách". Không có bảng tổng chi theo danh mục |

**Số dư / tài sản:**
- `calculateNetWorthBreakdown` (`formatters.ts:148`) dùng cho Tổng quan và Tài sản.
- `snapshotAt` (`openings.ts`) dùng cho tháng cũ ở Tài sản.
- Sổ thu chi lại có công thức số dư riêng (`LedgerView.tsx:120`).

**Đếm ngày:** có `diffDays` (`period.ts`), có `Date.parse(...)/86_400_000` (OverviewView, JarBudgetCard), và có `new Date(str).getTime()` (formatters), tức ba cách khác nhau, lẫn UTC với giờ máy.

---

## 3. Lỗi mới tìm thấy

| # | Lỗi | Ảnh hưởng | File : dòng |
|---|---|---|---|
| N1 | **Tự nối khoản hoàn tiền dễ nối nhầm.** Nó cho phép nối khoản hoàn với đơn mua **sau** nó tới 3 ngày, và có thể nối vào **món mua hộ** chỉ vì trùng số tiền. | Ở bộ số mẫu, khoản "trả hàng 1tr" bị nối nhầm vào món "mua hộ B 1tr". Hệ quả là mọi màn hình đều ra **tổng chi 16 thay vì 15**, Mua sắm 8 thay vì 7. | `src/utils/txSplits.ts:41-62` |
| N2 | Trần nhóm bỏ qua **mọi khoản hoàn không nối được** (`capNeutralIds`), trong khi Tổng quan lại trừ các khoản này. | Tổng các nhóm trần ≠ Tổng quan | `src/utils/reportScope.ts:96-103`; `categoryCaps.ts:74` |
| N3 | Cặp mua–huỷ **khác tháng** (mua T11, hoàn T12): Tổng quan và Báo cáo bỏ cả hai dòng, nên T11 giảm chi. Sổ thu chi và Lịch thì trừ vào T12. | Hai màn hình lệch nhau, vi phạm quy tắc B6 | `reportScope.ts:53-75` so với `LedgerView.tsx:52` |
| N4 | **Tài sản ròng không cộng khoản mua hộ chưa thu lại.** Phải thu chỉ lấy từ Sổ nợ (`data.debts`). Món mua hộ (danh mục `cho_vay` hoặc món mua hộ trong đơn gộp) hiện ở thẻ "Chờ thu hồi" nhưng không được cộng vào tài sản. | Tài sản ròng bị thấp hơn thực tế đúng bằng số tiền mua hộ chưa thu. Ở bộ mẫu, nếu ghi cho A vay bằng giao dịch thường thì ra 49,5 thay vì 50,5. | `formatters.ts:172-174`; `src/utils/loans.ts` |
| N5 | **Mã GitHub (token) được lưu trong bộ nhớ trình duyệt** (`localStorage`). Nếu trang dính mã độc thì mã này có thể bị đọc mất. | Rủi ro bảo mật cho kho mã | `src/components/modals/GitHubPushModal.tsx:28, 74` |
| N6 | "Số dư khả dụng" khi chọn "Tất cả" cộng luôn **tài khoản đầu tư**, trong khi Tổng quan bỏ loại này ra. | Hai nơi ra hai số khác nhau | `LedgerView.tsx:122` so với `OverviewView.tsx:209` |
| N7 | Excel: đơn gộp xuất ra một dòng duy nhất (không tách món mua hộ hay món huỷ). Gửi tiết kiệm và đầu tư bị ghi "Tính vào ngân sách". | File Excel không khớp số trên app | `ledgerExport.ts:57`; `exportData.ts` |

**Những phần mình đã kiểm tra và thấy ổn:**
- Khoá AI (Gemini) chỉ nằm ở máy chủ (`api/gemini`), không có trong mã trình duyệt.
- Khoá `AIza…` trong bản build là khoá web Firebase. Khoá này công khai theo thiết kế của Firebase, nên không phải lỗi.
- Luật Firestore chặn mọi đường dẫn mặc định và chỉ cho chủ tài khoản (`isOwner(userId)`) đọc/ghi dữ liệu của mình.

---

## 4. Kết quả bộ số mẫu (mục D)

Mình chạy các hàm tính của app (`expandReportRecords`, `reportSpend`, `spendingByCap`, `computeJarStatuses`, `calculateNetWorthBreakdown`) trên dữ liệu giả, theo đúng 13 bước trong đề.

| Chỉ số | Bắt buộc | Khoản hoàn 1tr được nối tay vào đơn 6tr | Khoản hoàn 1tr để app tự nối |
|---|---|---|---|
| Thu | 40 | **40** ✔ | 40 ✔ |
| Chi – Tổng quan | 15 | **15** ✔ | 16 ✘ (N1) |
| Chi – Sổ thu chi | 15 | **15** ✔ | 16 ✘ |
| Chi – Lịch | 15 | **16** ✘ (A1) | 16 ✘ |
| Theo danh mục | Ăn uống 3, Mua sắm 7, Giáo dục 5 | **3 / 7 / 5** ✔ | 3 / 8 / 5 ✘ |
| Theo nhóm trần | 15 | **15** ✔ | 16 ✘ |
| Theo hũ (không gồm tiết kiệm/đầu tư) | 15 | **15** ✔ | 16 ✘ |
| Excel | 15 | Không có bảng tổng chi. Dòng đơn gộp 3tr không tách món ✘ (N7) | — |
| Tài sản ròng cuối | 50,5 | **50,5** ✔ nếu cho A vay ghi qua **Sổ nợ**; **49,5** ✘ nếu chỉ ghi giao dịch (N4) | — |
| Theo người, số dư từng ví/thẻ | | Cần chạy trong giao diện thật (Bước 2) | |

Script chạy thử nằm tại: `/tmp/claude-0/-home-user-so-thu-chi/74ba42f7-c0d7-5e1c-b100-9ab27469b3fa/scratchpad/mau/sample.ts`. Bước 2 sẽ chuyển script này thành kiểm thử tự động trong dự án.

**So số thật trước/sau:** mình không đọc được dữ liệu trên đám mây của bạn, và cũng không nên đọc. Để so từng đồng, mình cần **một file sao lưu JSON** (Cài đặt → Sao lưu dữ liệu). Mình sẽ chỉ dùng bản sao này trên máy thử.

---

## 5. Kế hoạch sửa (đề xuất)

**Bước 2: Bộ hàm chung và kiểm thử**
- Tạo `src/utils/ledgerMath.ts`, nơi **duy nhất** tính:
  - `reportLines(records, plus)`: tách món, nối hoàn tiền, xếp loại từng dòng (chi / thu / chuyển / tài sản / phải thu).
  - `sumSpend`, `sumIncome`, `byDay`, `byCategory`, `byPerson`, `byCap`, `byJar`.
  - `netWorth(data, at)`, gồm cả khoản mua hộ chưa thu.
  - `daysBetweenVN` / `todayVN`: tính ngày theo giờ Việt Nam.
- Thêm Vitest. Kiểm thử gồm: bộ mẫu D (sai lệch 0 đồng), đối chiếu mục C, các trường hợp cuối tháng / kỳ lương / ngày chốt sao kê.
- Sửa A1–A9:
  - **A1:** Lịch dùng `byDay`.
  - **A2:** Chỉ một số "Còn được tiêu". Thẻ hũ đổi thành "Còn lại trong hũ". Ẩn "/ngày" khi đã vượt.
  - **A3:** Giữ một mức gốc. Hiện "chưa phân bổ" và cảnh báo khi các mức lệch nhau.
  - **A4:** Tách "Theo kế hoạch" và "Thực tế đến hôm nay".
  - **A5:** Hiện "Đã đáo hạn X ngày, cần cập nhật tái tục".
  - **A6:** Theo câu trả lời của bạn ở mục 6.
  - **A7:** Hiện số dư cuối kỳ đang xem.
  - **A8:** Thêm ghi chú "dữ liệu chưa đủ".
  - **A9:** Khi chọn "Trả nợ" phải chọn thẻ hoặc khoản nợ được giảm, không chọn được thì hiện cảnh báo.
- Sửa thêm **N1–N3**: không tự nối hoàn tiền vào món mua hộ, không nối với đơn mua sau khoản hoàn, xử lý cặp khác tháng theo một quy tắc chung.

**Bước 3: Chuyển cả app sang bộ hàm chung**
- Chuyển Tổng quan, Sổ thu chi, Báo cáo, Hũ, Trần, Tư vấn, Excel sang bộ hàm chung.
- Sửa A10 (chuyển "Xóa hết" vào Cài đặt, bắt gõ xác nhận, tự sao lưu, cho khôi phục) và A11 (đếm theo mã).
- Sửa **N4–N7**.
- Thêm mục **"Kiểm tra số liệu"** trong Cài đặt: đối chiếu C1–C5 và danh sách "Nghi nhập trùng" (chỉ cảnh báo, không tự xoá).

**Bước 4:** Chạy toàn bộ kiểm thử, so số trước/sau trên bản sao dữ liệu, gửi bạn đường link bản xem thử (Vercel Preview). **Chỉ đưa lên bản chính khi bạn đồng ý.**

---

## 6. Câu hỏi cho bạn

1. **Mức gốc của ngân sách (A3):** mình đề xuất lấy **"Ngân sách chi tháng" (hiện 23tr)** làm gốc. Trần nhóm và hũ chi tiêu (NEC + PLAY + EDUC…) là phần chia ra từ mức này, phần còn lại hiện là "chưa phân bổ". Bạn đồng ý không, hay muốn lấy **thu nhập × 50%** làm gốc?
2. **Cashback (A6):** áp quy tắc "cashback = giảm nợ thẻ, không tính thu nhập" cho **cả dữ liệu cũ** không? Nếu có, khoản HSBC 74.519 sẽ không còn tính là thu, và thu tháng của khoản đó giảm 74.519.
3. **Hoàn tiền khác tháng (B6):** khi mua T11 và hoàn T12, bạn muốn trừ vào **tháng mua (T11)** hay **tháng hoàn (T12)**? Mình đề xuất: nếu khoản hoàn đã nối được vào đơn gốc thì trừ vào **tháng mua**, còn không nối được thì trừ vào **tháng hoàn**, và app hiện ghi chú rõ đang trừ vào tháng nào.
4. **Khoản 5.000.000 ngày 04/12 (A9):** thực chất là khoản gì? Trả nợ người thân, trả thẻ hộ ai, hay chuyển tiền thường? Mình sẽ **không tự sửa**, chỉ cần bạn cho biết để mình gợi ý cách ghi.
5. **Mua hộ thu dư (B4):** khi người nhờ trả dư, bạn muốn ghi phần dư là "Thu nhập khác" hay "Phải trả lại họ"?
6. **Dữ liệu để so trước/sau:** bạn gửi giúp mình một file sao lưu JSON nhé (Cài đặt → Sao lưu).
7. **Mã GitHub trong app (N5):** bỏ tính năng "Đẩy lên GitHub" trong app, hay giữ lại và chỉ cảnh báo?
8. **"Còn được tiêu" (A2):** khi đã vượt ngân sách, hiện "Đã vượt X, nên dừng chi các khoản không thiết yếu" thay cho số tiền mỗi ngày, được không?

---

# BƯỚC 2: ĐÃ LÀM (nhánh `claude/ra-soat-so-lieu`, chưa đưa lên bản chính)

Bạn chưa trả lời các câu hỏi ở mục 6, nên mình làm theo **đề xuất của mình** trong mục đó:
- Mức gốc = Ngân sách chi.
- Khoản hoàn đã nối vào đơn gốc thì trừ vào tháng mua.
- Cashback: chỉ áp quy tắc mới cho **giao dịch nhập mới**. Dữ liệu cũ chưa đụng.
- Khoản 5tr ngày 04/12: chưa đụng.

## Bộ hàm chung và kiểm thử
- **`src/utils/ledgerMath.ts`** (mới) gồm:
  - `todayVN` (ngày theo giờ Việt Nam), `daysBetween` / `daysUntil` (đếm ngày, ra số âm khi đã quá hạn).
  - `reportLines` (tách từng món, trừ hoàn tiền).
  - `periodTotals`: tổng thu/chi, kèm chi tiết theo ngày, danh mục và người.
  - `incompleteDataFrom`: phát hiện kỳ thiếu dữ liệu.
- `getTodayDateString()` giờ trả về ngày theo **giờ Việt Nam** ở mọi nơi.
- **Kiểm thử tự động** (`npm test`, file `tests/sampleD.test.ts`):
  - Bộ số mẫu D chạy 2 trường hợp: khoản hoàn được nối tay, và để app tự nối.
  - Kết quả: Thu 40; Chi 15 = lịch = danh mục = người = trần = hũ; Mua sắm vượt 3; tài sản ròng 50,5. Sai lệch **0 đồng**. ✔
  - Kiểm thử giờ Việt Nam: 23:30 UTC ngày 21/12 là ngày 22/12; sổ đáo hạn 17/12 thì ngày 22/12 ra −5 ngày. ✔

## Lỗi đã sửa
| # | Đã sửa thế nào |
|---|---|
| A1 | Lịch dùng cùng hàm `periodTotals` với Sổ thu chi. Chi tiết ngày hiện "tính chi X". Dòng đơn gộp có thêm ghi chú "Tính vào chi: … (món mua hộ / huỷ / hoàn không tính)". Thử với ngày 12/12 mẫu: **1.292.388** ✔ |
| A2 | Tổng quan giữ **một** số "Còn được tiêu". Thẻ Hũ đổi thành **"Còn lại trong hũ (NEC + PLAY)"**. Hạn mức mỗi ngày không vượt phần ngân sách chi còn lại. Khi ngân sách tổng đã vượt thì hiện "🚨 đã vượt X — không còn hạn mức tiêu thêm mỗi ngày". |
| A3 | Mức gốc là **Ngân sách chi**. Thẻ Trần hiện "Chưa phân bổ vào nhóm nào: 300.000 (23tr − 22,7tr)", hoặc cảnh báo nếu tổng trần vượt ngân sách. Thẻ Hũ cảnh báo khi tổng hũ chi tiêu lệch ngân sách. |
| A4 | Thẻ thứ 3 đổi thành **"Tiết kiệm thực tế đến hôm nay" = thu − chi**, bên dưới ghi "Kế hoạch 25tr · vượt chi → còn …". |
| A5 | Sổ đã quá hạn hiện **"Sổ tiết kiệm … đã đáo hạn 5 ngày — cần cập nhật tái tục / tất toán"**, ở cả Tổng quan và Tài sản. Mọi phép đếm ngày theo giờ Việt Nam. |
| A6 | Khi nhập sao kê **thẻ**, cashback (`hoan_tien`) tự được đánh dấu "không tính báo cáo": giảm nợ thẻ, không tính thu. Dữ liệu cũ **chưa đổi**, chờ bạn đồng ý. |
| A7 | Sổ thu chi: khi xem kỳ đã qua thì hiện **"Số dư cuối 30/11"**, kỳ này thì hiện **"Số dư hiện tại"**. Với thẻ thì ghi "Hạn mức còn lại". Mục "Tất cả" không cộng tài khoản đầu tư (sửa luôn N6). |
| A8 | Biểu đồ 5 tháng: tháng trước thiếu dữ liệu thì hiện **"T11 dữ liệu chưa đủ (từ dd/mm) — chưa so sánh"** thay cho %. |
| A9 | Ghi danh mục "Trả nợ" thì **bắt buộc chọn** thẻ / khoản nợ được giảm, hoặc chọn "Không gắn" (sẽ có hộp cảnh báo). Chọn thẻ thì app dùng luồng thanh toán thẻ: giảm tiền ví và giảm dư nợ thẻ. Chọn khoản nợ thì giảm sổ nợ. Không tính là chi tiêu. |
| N1 | Khoản hoàn ghi **trước** ngày mua không còn tự nối vào **món mua hộ**. App cũng ưu tiên nối vào đơn mua trước hoặc cùng ngày với khoản hoàn. |
| N2 | Trần nhóm giờ trừ cả khoản hoàn chưa nối được, nên tổng các nhóm trần = tổng chi. |
| N3 | Tổng quan và Báo cáo bỏ bước tự lọc "cặp mua–huỷ" riêng. Mọi màn hình cùng dùng `reportLines`, nên cặp mua–huỷ khác tháng được xử lý giống nhau. Biểu đồ 5 tháng cũng dùng chung hàm này. Khoản trả thẻ (`tx_pay_…`, ghi chú "Thanh toán sao kê") không bao giờ bị tính là chi. |

## Đã kiểm tra trên bản thử (dữ liệu giả, máy thử)
`npx tsc --noEmit` ✔ · `npm run build` ✔ · `npm test` 4/4 ✔. Thử giao diện bằng Playwright trên điện thoại giả lập, không có lỗi trang:
- Tổng quan = Sổ thu chi = 21.792.388 (đã bỏ 505.303 tiền mua hộ). Ô lịch ngày 12/12 = 1.292.388.
- Sổ tiết kiệm đáo hạn 17/12 hiện "đã đáo hạn 5 ngày".
- Xem tháng 11 thì hiện "Số dư cuối 30/11".
- Ghi "trả nợ thẻ 1tr": chưa chọn khoản nợ thì app chặn lưu. Chọn thẻ VIB thì dư nợ VIB 9,1tr → 8,1tr và tài khoản Tech 7,6tr → 6,6tr; khoản này không tính là chi.

## Số liệu thật có thể đổi sau Bước 2 (cần file sao lưu để giải thích từng đồng)
- Thu nhập từ Tổng quan tháng 12: **không đổi**, vì cashback cũ chưa đụng.
- Chi tiêu: có thể đổi ở các chỗ sau:
  - Khoản hoàn từng bị tự nối nhầm vào món mua hộ (N1).
  - Khoản trả thẻ ghi bằng danh mục khác nhưng có ghi chú "Thanh toán sao kê" (trước đây KPI đã bỏ, các tổng khác thì chưa).
  - Cặp mua–huỷ khác tháng (N3).
- Tổng quan: thẻ KPI "Đã chi" và tổng chi trong khung "Tổng thu / Tổng chi" giờ là **một số**. Trước đây hai số này có thể lệch nhau.

## Để làm ở Bước 3
- A10 (chuyển "Xóa hết" vào Cài đặt, bắt gõ xác nhận, tự sao lưu và cho khôi phục) và A11 (đếm theo mã).
- N4: tài sản ròng cộng thêm khoản mua hộ chưa thu.
- N5: mã GitHub.
- N7: Excel tách món.
- Chuyển nốt Tư vấn, Chuyến đi và Excel sang bộ hàm chung.
- Thêm mục **"Kiểm tra số liệu"** trong Cài đặt (C1–C5 và danh sách nghi nhập trùng).

---

# BƯỚC 3: ĐÃ LÀM (nhánh `claude/ra-soat-so-lieu`, chưa đưa lên bản chính)

## Chuyển sang bộ hàm chung
| Màn hình | Trước | Sau |
|---|---|---|
| Tư vấn / Kiểm toán (`financialAudit.ts`) | Dùng bản ghi gốc (chưa tách món), bỏ những khoản có danh mục "trung tính" | Dùng `reportLines`, `lineSpend` / `lineIncome` |
| Chuyến đi (`TripsContactsModal.tsx`) | Chi chuyến đi cộng cả món mua hộ, gửi tiết kiệm | Chi theo từng món, dùng `lineSpend` |
| Excel | Chỉ có trang sao kê đối soát (dòng tiền ra/vào) | Thêm trang **"Thu chi theo món"**: mỗi món một dòng, cột "Tính vào chi" và "Tính vào thu", tổng cộng tính bằng công thức, kèm bảng chi theo danh mục. Số tổng khớp app tới từng đồng. Trang sao kê cũ giữ nguyên để tính năng đồng bộ file vẫn chạy. |

## Lỗi đã sửa
| # | Đã sửa thế nào |
|---|---|
| A10 | Bỏ nút "Xóa hết" khỏi Sổ thu chi (giữ "Dọn nháp"). Thêm khu **Cài đặt → Vùng nguy hiểm**. Muốn xóa phải **gõ "XOA HET"**. Trước khi xóa, app **tự sao lưu**: lưu một bản trong máy và tải file .json về. Sau đó có nút **"Khôi phục bản trước khi xoá"**. Đã thử: xóa 18 giao dịch rồi khôi phục lại đủ 18. |
| A11 | Tab "Đầu tư & Vàng" đếm theo **số mã** (cùng cách gộp với danh sách). Thử: 3 lần mua của 2 mã thì hiện 2. |
| N4 | Tài sản ròng giờ cộng thêm **tiền mua hộ / cho vay chưa thu**, tính theo từng món, kể cả món mua hộ trong đơn gộp. Những khoản đã có trong Sổ nợ thì không cộng lại lần nữa. Nếu người ta mới trả **một phần** thì phần còn lại vẫn tính là phải thu. Tên người được so theo cả từ, nên chữ "A" không còn khớp nhầm vào mọi ghi chú. Trang Tài sản ghi rõ "gồm mua hộ / cho vay chưa thu X". |
| C | Thêm **Cài đặt → Kiểm tra số liệu** (chỉ đọc dữ liệu, không sửa gì). Xem chi tiết bảng bên dưới. |

## Mục "Kiểm tra số liệu" làm được gì
- **C2:** so tổng chi ở 7 nơi (Sổ thu chi, lịch, danh mục, người, nhóm trần, hũ, Excel) và tổng thu ở 4 nơi với số trên Tổng quan. Chỗ nào lệch thì bấm vào để xem **giao dịch gây lệch**.
- **C1:** với mỗi ví/thẻ, kiểm tra đầu kỳ + vào − ra có bằng số dư hiện tại không. Nếu lệch thì báo số tiền lệch; phần lệch này thường là chỗ sửa tay số dư hoặc gửi tiết kiệm mà không có giao dịch đi kèm.
- **C5:** dư nợ thẻ được tách thành: còn phải trả theo sao kê + chi mới sau ngày sao kê.
- **C3:** liệt kê từng phần cấu thành tài sản ròng và kiểm tra tổng.
- **Nghi nhập trùng:** gom các giao dịch cùng ngày, cùng số tiền, cùng tài khoản, cùng loại, cùng nội dung. Chỉ cảnh báo, không tự xóa.
- **Cashback về thẻ đang tính là thu nhập:** liệt kê riêng các khoản cũ để bạn quyết (câu hỏi số 2).

## Kiểm tra
- `npx tsc --noEmit` ✔ · `npm run build` ✔ · `npm test` **7/7** ✔:
  - Bộ mẫu D: tổng chi và tổng thu khớp ở mọi nơi. Số dư Tiền mặt 5, Ngân hàng 36, Thẻ 4 đều khớp 0 đồng. A còn nợ 1, B còn nợ 0. Tài sản ròng 50,5.
  - Cài thêm một khoản nhập trùng: app phát hiện được, và số dư tiền mặt báo lệch đúng 3tr.
- Thử giao diện bằng Playwright, điện thoại giả lập, không có lỗi trang:
  - Kiểm tra số liệu: 7 nơi tính chi đều ra 22.584.776. Phát hiện được khoản nhập trùng và ví có số dư lệch.
  - Xóa hết: nút bị khoá cho tới khi gõ chữ xác nhận; app tải file .json; khôi phục lại đủ dữ liệu.
  - Tab Đầu tư đếm theo mã.

## Còn lại / cần bạn quyết
- **C4** (tài sản ròng cuối kỳ = đầu kỳ + thu − chi + …): chưa tự động. Muốn làm được thì cần lưu ảnh số dư tiết kiệm và đầu tư theo từng ngày. Hiện app chỉ có giá trị hiện tại của hai khoản này, nên mình chưa làm để tránh ép số cho khớp.
- **B6** (hoàn tiền khác tháng): hiện app trừ vào **tháng mua** nếu khoản hoàn đã nối được vào đơn, và trừ vào **tháng hoàn** nếu chưa nối được. Chưa có nút để chọn từng khoản (câu hỏi số 3).
- **N5** (mã GitHub lưu trong trình duyệt): chờ bạn trả lời câu hỏi số 7.
- **E** (đồng bộ hai máy, mất mạng, nhập lại cùng một file sao kê): chưa kiểm thử tự động, cần một tài khoản thử riêng trên đám mây.
- Cashback cũ và khoản 5tr ngày 04/12: vẫn để nguyên.

---

# BƯỚC 4: KIỂM TRA CUỐI VÀ SO SÁNH TRƯỚC / SAU

## Kiểm thử
- `npx tsc --noEmit` ✔ · `npm run build` ✔ · `npm test` 7/7 ✔. Không có lỗi trang nào khi chạy.

## So trước / sau trên cùng một bộ dữ liệu thử
Bản chính (main) và bản đã sửa được chạy trên cùng dữ liệu thử, giả lập ngày 22/12/2026. Bộ dữ liệu thử có:
- đơn Shopee gộp 1.005.303 ngày 12/12, trong đó 505.303 là đồ mua hộ;
- cashback HSBC 74.519;
- sổ MSB đáo hạn 17/12.

| Chỗ | Trước | Sau | Vì sao |
|---|---|---|---|
| Đã chi tháng 12 (Tổng quan, Sổ, nhóm trần) | 21.792.388 | 21.792.388 | Không đổi; các nơi vốn đã khớp nhau |
| Lịch ngày 12/12 | −1,8 tr | −1,3 tr | Bỏ 2 món mua hộ AONIJIE 253.704 + VoiSport 251.599 = 505.303 |
| Tài sản ròng | 204.474.849 | 204.980.152 | +505.303: 2 món mua hộ trên chưa được trả tiền nên tính là khoản phải thu |
| Thẻ "Tiết kiệm" | "Tiết kiệm mục tiêu 1tr ✓ Đạt" | "Tiết kiệm thực tế 2.282.131 (thu − chi) · kế hoạch 1tr" | Hiện số thật thay vì chỉ hiện số dự kiến |
| Sổ MSB | "Đáo hạn hôm nay" | "Đã đáo hạn 5 ngày — cần cập nhật" | Ngày tính theo giờ Việt Nam |
| So với tháng 11 | "Chi −5%" | "T11 dữ liệu chưa đủ — chưa so sánh" | Tháng 11 chưa có đủ dữ liệu từ đầu tháng |
| Nhóm trần | (không báo gì) | "Chưa phân bổ vào nhóm nào: 300.000" | Ngân sách 23tr, tổng các trần mới 22,7tr |
| Tab Đầu tư | 3 | 2 | Đếm theo mã (VCB, FPT) thay vì theo lần mua |
| Sổ thu chi | "Số dư khả dụng", có nút Xóa hết | "Số dư hiện tại", không còn nút Xóa hết | Chuyển nút Xóa hết vào Cài đặt |
| Tài sản → Mua hộ chờ thu | (không có) | Liệt kê 2 món, tổng 505.303 | Món mua hộ nằm trong đơn gộp trước đây bị bỏ sót |

## Với dữ liệu thật của bạn (từ số ngày 22/12)
Mình không đọc được dữ liệu thật trên đám mây. Dựa vào cách mã chạy thì:
- **Thu tháng 12 (24.552.214) và tháng 11:** không đổi. Cashback cũ vẫn để nguyên, chờ bạn quyết.
- **Chi tháng 12 (23.565.935):** con số mới bằng tổng chi thực theo từng món, và Tổng quan, Sổ, lịch, Excel sẽ ra cùng một số.
- **Tài sản ròng (396.325.050):** sẽ **tăng** đúng bằng tổng tiền mua hộ / cho vay chưa ai trả, khoản nào cũng được liệt kê ở Tài sản. Ví, tiết kiệm, đầu tư, nợ thẻ không đổi.
- Muốn giải thích lệch từng đồng theo từng giao dịch thì cần file sao lưu JSON của bạn (Cài đặt → Sao lưu).

## So trước / sau trên DỮ LIỆU THẬT (file sao lưu 22/12 15:38)
Mình chạy trên một bản sao dữ liệu trong máy thử. Máy thử không đăng nhập và đã chặn mọi kết nối ra ngoài, nên không có gì được ghi lên đám mây. Bản cũ ra đúng các số bạn gửi.

| Số | Trước | Sau | Giải thích |
|---|---|---|---|
| Thu T12 | 24.552.214 | 24.552.214 | Không đổi |
| Chi T12 | 23.565.935 | 23.565.935 | Không đổi |
| Thu T11 | 21.578.362 | 21.578.362 | Không đổi |
| Chi T11 | 10.978.774 | 10.978.774 | Không đổi |
| Ví / Tiết kiệm / Đầu tư / Nợ thẻ | 5.026.044 / 34.249.932 / 373.418.277 / 16.369.203 | như cũ | Không đổi |
| **Tài sản ròng hôm nay** | 396.325.050 | **396.325.050** | Không đổi. Các món mua hộ đều đã được trả (xem dòng dưới). |
| Lịch ngày 12/12 | −1,8 tr | **−1,3 tr** | Bỏ 2 món mua hộ trong đơn Shopee gộp: AONIJIE 253.704 + VoiSport 251.599 = **505.303**. Giờ khớp với tổng chi. |
| Tài sản ròng cuối 30/11 | 399.523.671 | **400.044.471** | **+520.800**: túi sơ cứu Aonijie mua hộ ngày 22/11 (thẻ VIB). Đến 03/12 mới nhận lại tiền, nên ngày 30/11 khoản này vẫn là tiền người khác còn nợ bạn. |
| Số dư Sổ thu chi khi xem T11 | 5.026.044 (số hôm nay) | **24.038.938** (cuối 30/11) | Xem tháng cũ thì hiện số dư cuối tháng đó |
| Tab Đầu tư | 17 | **10** | Đếm theo mã |
| Thẻ Tiết kiệm T12 | "Mục tiêu 25tr · nguy cơ hụt 566k" | "Thực tế 986.279 (= 24.552.214 − 23.565.935) · kế hoạch 25tr, chi vượt → còn 24,4tr" | |
| Sổ Techcombank 4,1tr | "Đáo hạn hôm nay" | "Đã đáo hạn 5 ngày" | Đáo hạn 17/12 |

**Lỗi tìm thêm nhờ dữ liệu thật (đã sửa):** món VoiSport 251.599 trong đơn gộp chưa ghi tên người. Ngày 21/12 bạn thu 1.435.438 "gộp 4 khoản", bằng đúng 830.835 + 99.300 + 253.704 + 251.599, nhưng bản sửa vẫn coi món này là chưa thu. Giờ app ghép khoản thu với món mua hộ cả theo **tên món** ghi trong khoản thu. Đã thêm kiểm thử cho trường hợp này (8/8).

## Kiểm tra số liệu trên dữ liệu thật (tháng 12)
- 17/17 mục khớp, lệch 0 đồng. Cả 5 ví/thẻ đều đúng: đầu kỳ + vào − ra = số dư hiện tại.
- VIB Max: dư nợ 12.382.754 = còn phải trả theo sao kê 10.567.154 + chi mới sau sao kê 1.815.600.
- **Nghi nhập trùng (chỉ liệt kê, bạn tự quyết):**
  1. 13/12 · Tech STK · "Mua ga bàn cho bố Long" 75.000 × 2. Hai mã giao dịch ngân hàng khác nhau, có thể là 2 lần thật.
  2. 10/11 · VIB Max · Shopee sữa Nestle NAN Supremepro 2 800g, 650.000 × 2. Hai dòng sao kê khác nhau, có thể là mua 2 lần.
- **Cashback đang tính là thu nhập:** 15/12 · HSBC · "CASHBACK CREDITED" 74.519. Chờ bạn quyết (câu hỏi số 2).
