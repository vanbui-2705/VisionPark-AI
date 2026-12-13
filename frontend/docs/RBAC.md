# RBAC

Quyền `buildings.manage` chỉ dành cho `SYSTEM_ADMIN`: mở `/admin/buildings`, xem/tạo tòa nhà và bật/tắt trạng thái. Dashboard của vai trò này dùng dữ liệu toàn hệ thống; dashboard vận hành của các vai trò khác không gọi API quản trị tòa nhà để thực hiện thao tác ghi.

Nguồn: `src/lib/permissions.ts` (`PERMISSION_MATRIX` + `can()`), `src/layouts/AppShell.tsx`, `src/app/router.tsx`.

- Roles hiện hành: `SYSTEM_ADMIN`, `BUILDING_ADMIN`, `OPERATOR`, `ACCOUNTANT` (derive từ `GET /api/v1/auth/me`).
- Sidebar lọc bằng `can(user, perm)` — không `role ===` rải rác.
- `PermissionGuard` render `ForbiddenPage` (403) khi role thiếu quyền; `AdminGuard` chỉ còn
  cho các trang system-only như role matrix, test lab và docs nội bộ.
- OPERATOR vận hành Station/check-in, đọc detection, parking và lanes; không đọc audit hay quản trị users/lanes.
- ACCOUNTANT đọc dashboard, parking và audit; không check-in hoặc xem detection.

Không fake role ở client; quyền thực thi ở backend.

`PERMISSION_MATRIX` trong `src/lib/permissions.ts` là cấu hình quyền của frontend; `can()` đọc trực tiếp ma trận này. `PermissionGuard` bảo vệ route theo từng quyền, kể cả dashboard/audit/ALPR/system. Backend kiểm tra role ở từng API; ma trận frontend không thay thế kiểm tra đó. Admin được quản lý users/roles/lanes. Operator chỉ đọc lane, không thêm/sửa/deactivate.

M1 thêm `BUILDING_ADMIN` với membership tòa nhà được xác thực ở backend. Vai trò này được đọc
dữ liệu tòa nhà và ghi cấu hình giá/vé, hóa đơn và thanh toán trong tòa nhà đó.
SYSTEM_ADMIN tạo tòa nhà và gán membership cho tài khoản. Thay đổi membership làm mất
hiệu lực token cũ. Callback thanh toán xác thực bằng chữ ký thay vì bearer token.

Phase 4 thêm checkout.create cho OPERATOR, SYSTEM_ADMIN và BUILDING_ADMIN, khớp
require_roles ở API checkout. ACCOUNTANT không được thu tiền/cho xe ra.
Luồng OUT không tự gọi payment API riêng; CASH đi qua endpoint checkout.

`operations.report.read` bảo vệ `/admin/m5` và mục “Báo cáo vận hành” trên sidebar.
Quyền này dành cho SYSTEM_ADMIN và BUILDING_ADMIN; ACCOUNTANT chỉ có dashboard tổng quan.
SYSTEM_ADMIN không ghi lane trực tiếp vì API lane mutation yêu cầu BUILDING_ADMIN có tenant
context; frontend phản ánh đúng giới hạn này. BUILDING_ADMIN được quản lý users trong tòa nhà.
