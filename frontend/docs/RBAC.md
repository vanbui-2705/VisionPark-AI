# RBAC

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
SYSTEM_ADMIN tạo tòa nhà và quản lý tài khoản BUILDING_ADMIN. BUILDING_ADMIN xem,
tạo, sửa và thu hồi phiên của OPERATOR và ACCOUNTANT trong tòa nhà của mình.
Thay đổi membership làm mất hiệu lực token cũ. Callback thanh toán xác thực bằng chữ ký.

Phase 4 + SaaS RBAC: `SYSTEM_ADMIN` chỉ quản trị nền tảng (tòa nhà, tài khoản `BUILDING_ADMIN`, vai trò/ma trận quyền, trạng thái ALPR, Audit Logs, Error Center, System Health, Docs). Toàn bộ nghiệp vụ vận hành bãi (`station.use`, `detections.*`, `checkin.create`, `checkout.create`, `transactions.read`, `lanes.*`, `operations.report.read`, barriers/emergency-exit) thuộc `BUILDING_ADMIN`, `OPERATOR`, và `ACCOUNTANT` trong phạm vi tòa nhà của họ.
`operations.report.read` bảo vệ `/admin/m5` và mục “Báo cáo vận hành” trên sidebar cho `BUILDING_ADMIN` và `ACCOUNTANT` (khớp quyền `view_revenue` ở backend; cấu hình sức chứa trên `/admin/m5` chỉ mở cho `BUILDING_ADMIN`).
