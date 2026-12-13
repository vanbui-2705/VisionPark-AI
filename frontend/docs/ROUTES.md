# Routes

`SYSTEM_ADMIN` mở `/admin/dashboard` để xem tổng quan toàn hệ thống: số tòa nhà, tài khoản và trạng thái dịch vụ. Mục `/admin/buildings` chỉ dành cho `SYSTEM_ADMIN`, dùng API thật để liệt kê, tạo tòa nhà kèm quản trị viên trong một thao tác và bật/tắt tòa nhà. Mật khẩu tạm chỉ hiển thị sau khi tạo thành công; tài khoản quản trị viên phải đổi mật khẩu khi đăng nhập lần đầu. `BUILDING_ADMIN` và `ACCOUNTANT` vẫn xem dashboard vận hành theo quyền hiện có.

Tòa nhà được tạo trước luồng mới nhưng chưa có quản trị viên có nút **Thêm admin** ngay trên danh sách tòa nhà; thao tác này không tạo thêm tòa nhà.
Danh sách tòa nhà hiển thị username của từng BUILDING_ADMIN và liên kết đến chi tiết tài khoản ở `/admin/users/:id`. Mật khẩu tạm không thể xem lại sau lần tạo.

Public: `/login`, `/register` (feature-gated).
ADMIN/OPERATOR/TECHNICIAN: `/station/scan`, `/detections`, `/detections/:id`.
ADMIN/OPERATOR/ACCOUNTANT: `/parking`, `/parking/:id`.

Lanes: `/admin/lanes`, `/admin/lanes/:id` đọc cho ADMIN/OPERATOR/TECHNICIAN;
`/new`, `/:id/edit` chỉ ADMIN. Nút ghi bị ẩn với OPERATOR.
Dashboard: ADMIN/ACCOUNTANT. Audit: ADMIN/ACCOUNTANT. ALPR status và system health:
ADMIN/TECHNICIAN. Hai vai trò quản trị dùng `/admin/users` theo phạm vi tài khoản
trong [Users](./USERS.md). Các màn hình roles, permissions, alpr/test, errors và docs thuộc SYSTEM_ADMIN.
Tài khoản: `/profile`, `/settings`, `/notifications`, `/help`.

`/` redirect ADMIN/ACCOUNTANT tới dashboard, OPERATOR/TECHNICIAN tới Station.
Fullscreen/Station history và legacy Admin operations URLs redirect về route
canonical. API backend luôn enforce quyền độc lập với route guard.

BUILDING_ADMIN dùng `/settings` để quản lý ba tab Loại vé, Bảng giá, Hạng khách.
Trang `/settings` có thêm quản lý đăng ký/gia hạn vé tháng theo biển số và nhập danh sách xe CSV.
SYSTEM_ADMIN/BUILDING_ADMIN xem `/admin/m5` qua quyền `operations.report.read` để cấu hình sức chứa,
báo cáo doanh thu tiền mặt theo ca và xuất CSV lượt xe. Route có mục điều hướng riêng trên sidebar.
SYSTEM_ADMIN tạo tòa nhà tại `/settings`, sau đó chọn tòa nhà khi cấp tài khoản BUILDING_ADMIN.
