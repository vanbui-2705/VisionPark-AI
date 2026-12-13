# Users

`SYSTEM_ADMIN` quản lý tài khoản `BUILDING_ADMIN` và chọn tòa nhà khi cấp tài khoản.
`BUILDING_ADMIN` quản lý `OPERATOR` và `ACCOUNTANT` trong tòa nhà được gán.
Các màn hình tại `/admin/users` và các trang con dùng `GET/POST /api/v1/users`,
`GET/PATCH /api/v1/users/{id}` và `POST /api/v1/users/{id}/revoke-sessions`.

Username readonly khi edit; display_name/email/role/active có thể sửa.
Backend normalize username/email, hash mật khẩu, chặn trùng username/email,
không trả hash/mật khẩu và audit không ghi secret. Admin không tự khóa/hạ quyền
chính mình. Active=false vô hiệu hóa login và bearer token hiện tại.

Bốn vai trò là `SYSTEM_ADMIN`, `BUILDING_ADMIN`, `OPERATOR` và `ACCOUNTANT` (chi tiết quyền xem `RBAC.md`).
API roles trả danh sách vai trò đã được tạo trong cơ sở dữ liệu. Các biểu mẫu
chỉ hiển thị vai trò mà người dùng hiện tại được phép quản lý.
Backend tắt đăng ký công khai. Quản trị viên đặt lại mật khẩu qua `PATCH /api/v1/users/{id}`.
Người dùng tự đổi mật khẩu qua `POST /api/v1/auth/change-password`.

Trang edit cho đổi mật khẩu bằng trường optional (8–128 ký tự), giữ trống để giữ nguyên; checkbox active khóa/mở tài khoản qua cùng PATCH.
Biểu mẫu chỉ gửi các trường thay đổi. Sửa tên hoặc email giữ phiên đăng nhập;
đổi quyền, trạng thái hoặc đặt lại mật khẩu thu hồi các phiên. Building Admin
chỉ chọn vai trò Operator hoặc Accountant khi sửa quyền nhân viên.
