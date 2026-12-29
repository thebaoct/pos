# Tool Bán Hàng Nội Bộ (POS & Kho Thẻ) — GitHub Pages

Ứng dụng bán hàng nội bộ chạy trực tiếp trên trình duyệt (HTML/CSS/JS thuần), hỗ trợ hoạt động **100% Offline** bằng IndexedDB (`localforage`) và đồng bộ đám mây tùy chọn qua **Firebase Auth + Firestore**.

## 1. Cách đưa lên GitHub Pages trong 2 phút

1. Tạo một repository mới trên GitHub (ví dụ `pos-ban-hang`).
2. Giải nén toàn bộ file trong gói này và upload lên nhánh `main` của repository (đảm bảo `index.html` nằm ở thư mục gốc).
3. Vào **Settings → Pages → Build and deployment**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` / `/ (root)` → bấm **Save**.
4. Mở đường dẫn GitHub Pages của bạn (ví dụ `https://<username>.github.io/pos-ban-hang/`).

## 2. Kết nối Firebase Cloud (Tùy chọn)

Ứng dụng cho phép dùng ngay ở **Chế độ Offline**. Khi muốn đồng bộ nhiều thiết bị qua Firebase:
1. Vào **⚙️ Cài đặt → 💾 Dữ liệu → Cấu hình Firebase Web Config**, dán thông tin dự án Firebase của bạn và bấm **Lưu cấu hình Firebase** (hoặc điền sẵn trong `js/config.js`).
2. Trong Firebase Console → **Firestore Database → Rules**, dán quy tắc bảo mật sau để chỉ chủ tài khoản mới đọc/ghi được dữ liệu của mình:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /UserData/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}
```

## 3. Kiểm thử tự động (Chống sửa chỗ này hỏng chỗ kia)

- Mở file `tests/logic-check.html` trên trình duyệt hoặc chạy `node tests/run-node-tests.js` mỗi khi chỉnh sửa logic để đảm bảo toàn bộ công thức hóa đơn, gộp nợ FIFO, ví tiền thừa, kho thẻ và VietQR EMVCo luôn chính xác.
