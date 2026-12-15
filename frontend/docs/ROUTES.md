# Routes

Khách truy cập `/login`. Các trang bảo vệ chuyển về đăng nhập khi chưa có phiên.
Trang `/` chuyển Operator đến Station và chuyển các vai trò còn lại đến Dashboard.

`SYSTEM_ADMIN` dùng `/admin/buildings` để quản lý tòa nhà và cấp tài khoản quản trị tòa nhà. Mật khẩu tạm chỉ hiện sau khi tạo thành công.

| Trang | Quyền truy cập |
| --- | --- |
| `/station/scan` | `OPERATOR` |
| `/detections`, `/detections/:id` | `BUILDING_ADMIN`, `OPERATOR` |
| `/parking`, `/parking/:id` | `BUILDING_ADMIN`, `OPERATOR`, `ACCOUNTANT`. Kế toán xem dữ liệu phục vụ đối soát. |
| `/admin/dashboard` | `SYSTEM_ADMIN`, `BUILDING_ADMIN`, `ACCOUNTANT` |
| `/admin/lanes`, `/admin/lanes/:id` | `SYSTEM_ADMIN`, `BUILDING_ADMIN`, `OPERATOR`. Chỉ `BUILDING_ADMIN` mở được `/new` và `/:id/edit`. |
| `/admin/users` và các trang con | `SYSTEM_ADMIN` quản lý `BUILDING_ADMIN`; `BUILDING_ADMIN` quản lý nhân viên (`OPERATOR`, `ACCOUNTANT`) theo phạm vi tòa. |
| `/admin/m5` | `SYSTEM_ADMIN` và `BUILDING_ADMIN` xem báo cáo vận hành. `ACCOUNTANT` xem và xuất báo cáo doanh thu chỉ đọc. Chỉ `BUILDING_ADMIN` sửa sức chứa. |
| `/admin/audit-logs` | `SYSTEM_ADMIN`, `BUILDING_ADMIN`, `ACCOUNTANT`. Kế toán xem nhật ký tài chính. |
| `/admin/errors` | `SYSTEM_ADMIN` xem lỗi hệ thống. `BUILDING_ADMIN` xem lỗi trong tòa được gán. |
| `/admin/roles`, `/admin/permissions`, `/admin/alpr`, `/admin/alpr/test`, `/admin/system`, `/docs` | `SYSTEM_ADMIN` |
| `/dev/ui-kit` | `SYSTEM_ADMIN` trong chế độ phát triển |
| `/profile`, `/settings`, `/notifications`, `/help` | Cả bốn vai trò. Cài đặt tòa nhà dành cho `SYSTEM_ADMIN`, cấu hình vé và biểu phí dành cho `BUILDING_ADMIN`. |

`SYSTEM_ADMIN` quản lý tòa nhà tại `/admin/buildings` và `/settings`, phân công tài khoản `BUILDING_ADMIN` tại `/admin/users`; không truy cập các màn hình vận hành/doanh thu của từng tòa nhà (`/station/*`, `/detections*`, `/parking*`, `/admin/lanes*`, `/admin/m5`).
`BUILDING_ADMIN` cấu hình loại vé, bảng giá, vé tháng, danh sách cho phép/từ chối tại `/settings` và theo dõi báo cáo vận hành + sức chứa tại `/admin/m5`.
`ACCOUNTANT` xem báo cáo doanh thu (`/admin/m5`), lịch sử đỗ xe và nhật ký tài chính (`/admin/audit-logs`).
Các URL Station cũ chuyển đến trang hiện hành và áp dụng cùng quyền. Các URL cũ của trang chi tiết đỗ xe và nhận diện giữ ID khi chuyển hướng. API kiểm tra quyền và phạm vi tòa nhà theo tài khoản đã xác thực.
