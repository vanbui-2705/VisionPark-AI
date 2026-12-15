# Routes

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
BUILDING_ADMIN/ACCOUNTANT xem `/admin/m5` qua quyền `operations.report.read` để xem
báo cáo doanh thu tiền mặt theo ca và xuất CSV lượt xe (chỉ BUILDING_ADMIN được lưu cấu hình sức chứa). Route có mục điều hướng riêng trên sidebar.
SYSTEM_ADMIN tạo tòa nhà tại `/settings`, sau đó chọn tòa nhà khi cấp tài khoản BUILDING_ADMIN; không truy cập các màn hình vận hành bãi (`/station/*`, `/detections*`, `/parking*`, `/admin/lanes*`, `/admin/m5`).
