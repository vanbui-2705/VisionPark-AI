# RBAC

Frontend lấy vai trò từ `GET /api/v1/auth/me`. Menu, route và chức năng con dùng
`can()` với `PERMISSION_MATRIX` trong `src/lib/permissions.ts`. Khi thiếu quyền,
`PermissionGuard` hiển thị trang 403 của ứng dụng. Backend xác thực độc lập và lọc
dữ liệu theo tòa nhà đã gán.

Quyền `buildings.manage` chỉ dành cho `SYSTEM_ADMIN`: mở `/admin/buildings`, xem và tạo tòa nhà, quản lý tài khoản quản trị tòa nhà và bật/tắt trạng thái.

- `SYSTEM_ADMIN` quản trị hệ thống, tòa nhà, người dùng, phân quyền, báo cáo, audit, Error Center và chẩn đoán hạ tầng ALPR/hệ thống. Vai trò này xem cấu hình làn và **không** thực hiện vận hành trạm (`Quét biển số`, `Lịch sử nhận diện`, `Lịch sử đỗ xe`).
- `BUILDING_ADMIN` quản lý làn, cấu hình bãi, biểu phí, vé và nhân viên trong tòa. Vai trò này xem lịch sử nhận diện, lịch sử đỗ xe, audit và Error Center theo tòa. Quyền xử lý hóa đơn và sự cố theo phạm vi tòa dùng các API riêng.
- `OPERATOR` vận hành Station (`Quét biển số`, check-in/check-out), xem lịch sử nhận diện, lịch sử đỗ xe và thông tin làn.
- `ACCOUNTANT` xem Dashboard, đối soát lượt xe và tra cứu nhật ký tài chính. `/admin/m5` cung cấp số liệu doanh thu, ca tiền mặt, CSV và PDF chỉ đọc theo tòa.

`station.use`, `detections.confirm`, `checkin.create` và `checkout.create` chỉ dành cho
Operator. Các API vận hành của Station dùng quyền backend `operate_station`.
`finance.report.read` khớp với `view_revenue`. `operations.report.read` mở các phần
giám sát sức chứa và thiết bị cho System Admin và Building Admin.

`SYSTEM_ADMIN` tạo tòa nhà (`/admin/buildings`), quản lý tài khoản `BUILDING_ADMIN`, xem ma trận vai trò/phân quyền, trạng thái ALPR, Audit Logs nền tảng, Error Center, System Health và Docs (không vận hành trạm và không truy cập dữ liệu vận hành/doanh thu từng tòa nhà).
`BUILDING_ADMIN` quản lý làn xe, nhân sự (`OPERATOR`, `ACCOUNTANT`), biểu phí, vé tháng, báo cáo vận hành/doanh thu (`/admin/m5`), giám sát lịch sử đỗ xe/nhận diện và audit logs trong đúng tòa nhà được gán.
`OPERATOR` vận hành cổng vào/ra (`station.use`, `checkin.create`, `checkout.create`, `detections.confirm`), đọc làn xe và lịch sử đỗ xe.
`ACCOUNTANT` đọc Dashboard, báo cáo doanh thu (`/admin/m5`), lịch sử đỗ xe (ẩn chi tiết vận hành), đối soát thanh toán và nhật ký tài chính (`/admin/audit-logs`).
Thay đổi quyền hoặc phạm vi tòa nhà làm mất hiệu lực phiên đăng nhập cũ. Xem các đường dẫn và điều kiện truy cập trong `ROUTES.md`.
