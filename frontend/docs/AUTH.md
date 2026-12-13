# Auth

Nguồn: `src/modules/auth/AuthContext.tsx`, `src/api/client.ts`, `src/app/router.tsx`, `src/lib/permissions.ts`.

- Token key `visionpark.access_token`; remember key `visionpark.remember_user`.
- `AuthProvider` expose `initialized`, `isAuthenticated`, `isAdmin`, `user`, `login`, `logout`.
- `POST /api/v1/auth/login` → Bearer token. `GET /api/v1/auth/me` → user.
- `ProtectedRoute` kiểm tra phiên. `PermissionGuard` dùng `can()` và hiển thị trang 403 khi thiếu quyền. Backend thực thi quyền riêng trên API.
- `/` đưa Operator đến `/station/scan`, ba vai trò còn lại đến `/admin/dashboard` và khách đến `/login`. Đường dẫn không tồn tại chuyển đến `/404`.

Không hard-code JWT, không hard-code role, không lưu/log password hay access token.
