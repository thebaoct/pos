# Tool Bán Hàng Nội Bộ (POS & Kho Thẻ) — GitHub Pages

Ứng dụng bán hàng nội bộ chạy trực tiếp trên trình duyệt (HTML/CSS/JS thuần, không cần server backend), hỗ trợ hoạt động **100% Offline** bằng IndexedDB (`localforage`), đồng bộ đám mây qua **Firebase Auth + Firestore**, và **lưu trữ song song / dự phòng toàn diện trên Google Sheet (Apps Script v3)**.

## 1. Tính năng nổi bật

* **Bán hàng POS & In hóa đơn nhiệt (K80 / K57)**: Tự động tính phụ thu, giảm giá, trừ ví tiền thừa, gộp công nợ cũ theo FIFO, tạo mã VietQR EMVCo chuẩn Napas 24/7, xuất/chia sẻ ảnh hóa đơn, khung mã thẻ nét đứt chống tràn giấy (`MÃ:` / `SERI:`), tối ưu cột **THÀNH TIỀN** trên cả K80/K57 không bị cắt chữ, hỗ trợ **chỉnh giờ bán thủ công** khi tạo/sửa đơn, **Ghi chú công khai theo đơn**, **Ghi chú công khai riêng từng sản phẩm** (nút biểu tượng tờ giấy có dấu `+`, lưu đồng bộ Firebase & Sheet) và **Ghi chú chân trang hóa đơn** cấu hình trong Cài đặt Cửa hàng.

* **Gợi ý khách hàng 2 chiều**: Gõ SĐT tự gợi ý tên khách, gõ tên khách tự gợi ý SĐT từ danh bạ CRM.

* **Kho thẻ tự động (FIFO) & Đổi tên sản phẩm an toàn**: Nạp thẻ hàng loạt (lọc trùng tự động), xuất thẻ theo FIFO, hoàn thẻ đúng nguồn khi sửa/xóa đơn. Cho phép đổi tên Danh mục & Sản phẩm trong Cài đặt kèm tự động di chuyển toàn bộ mã thẻ tồn kho sang SKU mới.

* **Hồ sơ khách hàng (CRM), Sổ nợ & Ví tiền thừa**: Theo dõi **Tổng chi tiêu**, công nợ, lịch sử trả nợ từng đợt, ví tiền thừa, đổi SĐT tự động di chuyển toàn bộ lịch sử/nợ/ví.

* **Trợ lý Chatbot BÁO MINI**: Tra cứu nhanh đơn hàng, khách hàng, công nợ, thống kê ngày; tự động đối chiếu đa năm trên Google Sheet (ưu tiên hiển thị kết quả nội bộ trước, lọc trùng `MaDon`, hỗ trợ lọc theo từng năm) và có nút `🏠 Menu` quay về menu chính.

* **Bảo mật tài khoản Firebase**: Đăng nhập, Đăng ký, **Quên mật khẩu qua Gmail**, **Đổi mật khẩu** ngay trong Cài đặt; tự động xóa sạch dữ liệu cửa hàng cũ trên máy khi đăng xuất hoặc đổi sang tài khoản cửa hàng khác.

* **Đồng bộ Google Sheet v3 (Song song & Dự phòng Firebase)**: Lưu toàn bộ cửa hàng lên Google Sheet, gom gói chống nghẽn, hàng đợi gửi bù khi rớt mạng, khôi phục toàn bộ phân trang không giới hạn số đơn, và xuất/nhập gói cấu hình kết nối mã hóa.

## 2. Cấu trúc thư mục

```
tool mới/
├── index.html                  # Giao diện chính, các modal Cài đặt / CRM / Sổ nợ / Lịch sử / Chatbot
├── css/
│   └── style.css               # Giao diện POS, in nhiệt K80/K57, responsive
├── js/
│   ├── config.js               # Cấu hình mặc định, bảng giá mẫu, hằng số hệ thống
│   ├── calc.js                 # Công thức tính hóa đơn, nợ FIFO, ví, VietQR EMVCo
│   ├── schema-adapter.js       # Chuẩn hóa & tương thích ngược dữ liệu Firestore / Sheet
│   ├── store.js                # Trạng thái trung tâm, IndexedDB (localforage), EventBus
│   ├── qr-media.js             # Xuất ảnh hóa đơn, chia sẻ, tải file JSONL/CSV/Excel
│   ├── firebase-sync.js        # Đồng bộ Firebase Auth + Firestore, đổi/quên mật khẩu, tách phiên
│   ├── gsheet-sync.js          # Đồng bộ Google Sheet v3, debounce 1.8s, retry queue, phân trang khôi phục
│   ├── pos.js                  # Nghiệp vụ tạo/sửa đơn, gợi ý khách 2 chiều, in & copy mã thẻ
│   ├── modals-history-debt.js  # Modal Lịch sử đơn hàng, Sổ nợ & Ví tiền thừa
│   ├── modals-crm-settings.js  # Modal CRM, Cài đặt 5 tab, xuất/nhập gói cấu hình mã hóa
│   ├── chatbot.js              # Chatbot BÁO MINI tra cứu nội bộ + đa năm Google Sheet
│   └── main.js                 # Khởi chạy ứng dụng & gắn sự kiện toàn cục
├── apps-script/
│   └── Code.gs                 # Mã Google Apps Script v3 (15+1 cột hóa đơn, 5 tab hệ thống, phân trang)
└── tests/
    ├── logic-check.html        # Bộ kiểm thử chạy trực tiếp trên trình duyệt
    └── run-node-tests.js       # Bộ kiểm thử tự động Node.js (29 test case)

```

## 3. Cách đưa lên GitHub Pages trong 2 phút

1. Tạo một repository mới trên GitHub (ví dụ `pos-ban-hang`).

2. Giải nén toàn bộ file trong thư mục `tool mới/` và upload lên nhánh `main` của repository (đảm bảo `index.html` nằm ở thư mục gốc).

3. Vào **Settings → Pages → Build and deployment**:

   * **Source**: `Deploy from a branch`

   * **Branch**: `main` / `/ (root)` → bấm **Save**.

4. Mở đường dẫn GitHub Pages của bạn (ví dụ `https://<username>.github.io/pos-ban-hang/`).

## 4. Kết nối Firebase Cloud (Tùy chọn)

Ứng dụng chạy được ngay ở **Chế độ Offline**. Khi muốn đồng bộ nhiều thiết bị qua Firebase:

1. Vào **⚙️ Cài đặt → 💾 Dữ liệu → 🔑 Cấu hình Firebase Web Config**, dán thông tin dự án Firebase của bạn và bấm **💾 Lưu cấu hình Firebase** (hoặc điền sẵn trong `js/config.js`).

2. Trong Firebase Console → **Authentication → Sign-in method**, bật **Email/Password** để sử dụng đăng nhập, đăng ký, quên mật khẩu qua Gmail và đổi mật khẩu.

3. Trong Firebase Console → **Firestore Database → Rules**, dán quy tắc bảo mật sau để chỉ chủ tài khoản mới đọc/ghi được dữ liệu của mình:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /UserData/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}

```

## 5. Kết nối Google Sheet (Apps Script v3 — Lưu song song & Dự phòng Firebase)

### 5.1. Kiến trúc trang tính tự động

* **Các tab hóa đơn tách theo từng năm (`<TiềnTố>_YYYY`, VD: `HoaDon_2026`, `HoaDon_2025`...)**:

  * Giữ nguyên **15 cột báo cáo A → O**: `MaDon`, `Ngay`, `Gio`, `SDT`, `KhachHang`, `DoanhThu`, `PhuThu`, `GiamGia`, `DungVi`, `ThucThuDon`, `TraTruoc`, `PhuongThuc`, `DaThanhToan`, `LaiRong`, `GhiChu`.

  * **Cột 16 (cột P — tự động ẩn)**: `ChiTietDon_JSON` lưu chi tiết giỏ hàng (`items`, mã thẻ, seri), `selectedBank`, `publicNote`, `internalNote` giúp khôi phục và in lại nguyên vẹn hóa đơn khi Firebase gặp sự cố.

* **5 trang tính hệ thống tự động tạo** (cập nhật đè theo khóa chính, tự cắt mảnh `< 44.000` ký tự/ô để không bao giờ vượt trần 50.000 ký tự của Google Sheets):

  * `POS_KhachHang`: Danh bạ khách hàng (`SDT`, `TenKhach`, `GhiChu`, `NgayTao`, `UpdatedAt`).

  * `POS_CongNo`: Công nợ & lịch sử trả từng đợt (`MaNo`, `MaDon`, `SDT`, `KhachHang`, `Ngay`, `NoGoc`, `DaTra`, `ConLai`, `LichSuTra_JSON`, `UpdatedAt`).

  * `POS_ViKhach` & `POS_LichSuVi`: Số dư ví tiền thừa và nhật ký biến động ví.

  * `POS_KhoThe`: Tồn kho mã thẻ theo SKU (`SKU`, `ChunkIdx`, `SoLuongTon`, `Cards_JSON`, `UpdatedAt`).

  * `POS_CauHinh`: Cấu hình cửa hàng (`StoreConfig`) và bảng giá sản phẩm (`ProductCatalog`).

### 5.2. Cơ chế chống nghẽn, gửi bù & dự phòng

* **Gom gói thông minh (Debounce 1,8 giây)**: Mọi thay đổi (chốt đơn, trừ kho, cập nhật khách/nợ/ví/cấu hình) được gom thành 1 request `batchSync` duy nhất để tránh nghẽn `LockService`.

* **Hàng đợi gửi bù (Retry Queue) & Đèn Topbar**: Khi rớt mạng hoặc Apps Script bận, dữ liệu chưa gửi được lưu tạm trên máy và tự gửi bù khi có mạng lại. Có thể bấm trực tiếp vào đèn trạng thái (`Sheet: OK` / `Sheet: N mục chờ gửi`) trên thanh Topbar để đẩy bù ngay.

* **Tách cấu hình theo từng tài khoản (`uid`)**: Mỗi tài khoản Firebase (và phiên Offline) lưu cấu hình Google Sheet riêng biệt để tránh đẩy nhầm dữ liệu giữa các cửa hàng.

* **Đồng bộ & Khôi phục Toàn bộ không giới hạn**: Trong **⚙️ Cài đặt → 💾 Dữ liệu → 📊 Cấu hình Google Sheet**:

  * **⬆ Đồng bộ Toàn bộ lên Sheet**: Đẩy toàn bộ cấu hình, sản phẩm, kho thẻ, khách hàng, công nợ, ví và lịch sử đơn lên đủ các tab.

  * **⬇ Đồng bộ 50 đơn gần nhất từ Sheet**: Tải nhanh cấu hình, sản phẩm, kho thẻ, khách hàng, sổ nợ, ví và đúng 50 đơn mới nhất để tránh lag máy.

  * **⬇ Khôi phục Toàn bộ từ Sheet**: Tự động phân trang tải từng đợt **400 đơn/lượt** xuyên qua tất cả các tab năm (không bị giới hạn 500 đơn) để dựng lại toàn bộ cửa hàng kể cả khi Firebase gặp sự cố.

### 5.3. Cách cài đặt & cập nhật `apps-script/Code.gs`

1. Mở file Google Sheet của bạn → **Tiện ích mở rộng (Extensions) → Apps Script**.

2. Dán toàn bộ nội dung file `apps-script/Code.gs` vào trình soạn thảo, chỉnh lại 2 dòng đầu:

   * `SECRET_TOKEN`: Đặt chuỗi bí mật dài, khó đoán.

   * `DEFAULT_SHEET_PREFIX`: Tiền tố tên tab hóa đơn (VD: `HoaDon` hoặc `THEBAOPOS`).

3. Bấm **Lưu (Ctrl+S)**, chọn hàm `initSheet` trên thanh công cụ rồi bấm **Run** 1 lần để cấp quyền và tự khởi tạo sẵn các tab `POS_*` + cột 16 ẩn.

4. Bấm **Deploy → New deployment** (hoặc **Manage deployments → biểu tượng cây bút → Version: New version → Deploy** khi cập nhật):

   * **Type**: `Web app`

   * **Execute as**: `Me`

   * **Who has access**: `Anyone`

5. Copy đường dẫn `.../exec` dán vào **⚙️ Cài đặt → 💾 Dữ liệu → 📊 Cấu hình Google Sheet**, nhập đúng `SECRET_TOKEN` và Tiền tố Sheet, bấm **💾 Lưu cấu hình** và **🧪 Kiểm tra kết nối**.

> **Lưu ý bảo mật quan trọng**: Vì tab `POS_KhoThe` chứa mã thẻ chưa bán, hãy luôn giữ quyền chia sẻ file Google Sheet ở chế độ **Riêng tư (Chỉ mình tôi)** và không chia sẻ `SECRET_TOKEN`.

## 6. Xuất / Nhập gói cấu hình kết nối mã hóa (Firebase + Google Sheet)

Trong **⚙️ Cài đặt → 💾 Dữ liệu → 🔑 Cấu hình Firebase Web Config**:

* Bấm **🔐 Xuất gói cấu hình mã hóa (FB + Sheet)** và đặt mật khẩu khóa (mã hóa bằng Web Crypto API `PBKDF2` + `AES-256-GCM`) để tạo chuỗi `TBCFG1:...`.

* Sang máy mới, bấm **🔓 Nhập gói cấu hình mã hóa**, dán chuỗi và nhập mật khẩu để khôi phục đồng thời cả cấu hình Firebase lẫn Google Sheet trong vài giây mà không lộ khóa công khai.

## 7. Kiểm thử tự động (Chống sửa chỗ này hỏng chỗ kia)

Mỗi khi chỉnh sửa mã nguồn, hãy chạy kiểm thử để đảm bảo toàn bộ công thức hóa đơn, gộp nợ FIFO, ví tiền thừa, kho thẻ, VietQR EMVCo, tương thích Firestore cũ và đồng bộ Google Sheet v3 hoạt động chính xác:

* **Trên trình duyệt**: Mở trực tiếp file `tests/logic-check.html`.

* **Trên dòng lệnh (Node.js)**:

```
node tests/run-node-tests.js

```