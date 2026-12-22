# Sổ Thu Chi — quy tắc làm việc

App sổ thu chi gia đình (React 19 + TS + Vite + Tailwind 4 + Firebase Firestore), deploy Vercel. Người dùng không rành kỹ thuật: trả lời tiếng Việt, dễ hiểu.

- KHÔNG viết lại, KHÔNG đổi công nghệ, KHÔNG thêm tính năng mới khi chưa hỏi.
- App chứa dữ liệu thật + đồng bộ đám mây: chỉ thử trên dữ liệu/tài khoản thử. Không tự sửa/xoá giao dịch của người dùng — khoản nghi sai chỉ liệt kê.
- Không ép số cho khớp: tìm nguyên nhân gốc trong mã.
- Làm trên nhánh git riêng; chỉ deploy bản chính khi người dùng đồng ý.
- Trước khi xong: `npx tsc --noEmit` và `npm run build`.

## B. Quy tắc tính toán dùng chung

Mọi màn hình, báo cáo và file Excel dùng MỘT bộ hàm tính duy nhất.

1. Tiền VND là số nguyên.
2. Quẹt thẻ: ghi chi vào ngày mua và tăng nợ thẻ. Trả thẻ: giảm tiền và giảm nợ, không ghi chi lần hai.
3. Những khoản sau không phải thu/chi: chuyển ví, gửi/rút gốc tiết kiệm, mua/bán đầu tư, vay và trả gốc. Lãi và cổ tức là thu. Phí là chi.
4. Mua hộ: không tính là chi, ghi thành khoản phải thu và cộng vào tài sản.
   - Khi thu lại tiền thì giảm khoản phải thu, không tính là thu.
   - Thu thiếu thì phần còn lại vẫn là nợ. Thu dư thì hỏi người dùng cách ghi.
5. Đơn nhiều món được tính theo từng món: món của mình, món mua hộ, món huỷ, món được hoàn tiền.
6. Trả hàng/hoàn tiền làm giảm chi của danh mục gốc. Nếu hoàn khác tháng với lúc mua, ghi rõ đang tính vào tháng nào và để người dùng chọn.
7. "Không tính báo cáo" chỉ loại khỏi thu/chi, nhưng vẫn làm thay đổi số dư ví/thẻ.
8. Quỹ mục tiêu gắn với sổ tiết kiệm không được cộng vào tài sản hai lần.
9. Sửa/xoá một giao dịch phải cập nhật ở mọi nơi. Những trường hợp sau không được tạo giao dịch trùng: nhập sao kê, bấm lưu hai lần, khoản định kỳ, đồng bộ trên hai máy.
10. Chế độ "Tháng" và "Kỳ lương" dùng cùng một công thức, chỉ khác khoảng ngày.

## C. Đối chiếu tự động (sai lệch cho phép: 0 đồng)

Có kiểm thử và mục "Kiểm tra số liệu" trong Cài đặt.

1. Với mỗi ví/thẻ: đầu kỳ + vào − ra = cuối kỳ.
2. Tổng chi phải bằng nhau ở mọi nơi: Tổng quan, Sổ thu chi, tổng các ngày trên lịch, theo danh mục, theo người, theo nhóm trần, theo hũ (không gồm tiền đưa vào tiết kiệm/đầu tư), và Excel. Tổng thu cũng vậy.
3. Tài sản ròng = ví + tiết kiệm (gồm lãi tạm tính) + đầu tư + phải thu − nợ thẻ − phải trả.
4. Tài sản ròng cuối kỳ = tài sản ròng đầu kỳ, cộng/trừ các khoản sau:
   - \+ thu − chi
   - \+ hoàn tiền ngoài báo cáo
   - \+ lãi/lỗ và quà tặng đầu tư chưa ghi thu
   - \+ thay đổi lãi tạm tính
   - ± điều chỉnh số dư
5. Dư nợ thẻ = phần còn phải trả theo sao kê + chi mới sau ngày sao kê.

Khi có lệch: chỉ ra số tiền lệch và giao dịch gây lệch. Có danh sách "Nghi nhập trùng" (cùng ngày, cùng số tiền, cùng tài khoản, cùng nội dung). Danh sách này chỉ để cảnh báo, không tự xoá.
