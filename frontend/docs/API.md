# API Contract — Phase 2

Tạo tòa nhà từ `/admin/buildings` gọi `POST /api/v1/buildings/provision` với `building` (code, name, address, timezone) và `admin` (username, display_name, email). Backend tạo Building, ParkingLot, tài khoản BUILDING_ADMIN và membership trong cùng một transaction; phản hồi gồm `building`, `admin`, `temporary_password` với `Cache-Control: no-store`. Mật khẩu tạm không được ghi vào audit và chỉ hiển thị một lần trên giao diện.
Tòa nhà đã có dùng `POST /api/v1/buildings/{id}/admins` để thêm quản trị viên, trả về `user` và `temporary_password`.

Nguồn: `src/api/client.ts`, `src/api/services.ts`, OpenAPI backend tại `/docs`.
Base URL là origin backend (`VITE_API_BASE_URL`), không chứa `/api/v1`.
Trong Compose dùng `/` để đi qua reverse proxy cùng origin.

- Auth: POST `/api/v1/auth/login`, GET `/api/v1/auth/me`.
- Register: POST `/api/v1/auth/register`, mặc định tắt trên backend; nếu bật chỉ nhận username/display_name/email/password, server gán OPERATOR.
- Lanes: GET/POST `/api/v1/lanes/`, GET `/api/v1/lanes/active`, GET/PATCH `/api/v1/lanes/{id}`, POST `/api/v1/lanes/{id}/deactivate`. Không DELETE.
- `GET/POST /api/v1/users`, `GET/PATCH /api/v1/users/{id}` và `POST /api/v1/users/{id}/revoke-sessions` áp dụng theo vai trò tài khoản đích. `SYSTEM_ADMIN` quản lý `BUILDING_ADMIN`. `BUILDING_ADMIN` quản lý `OPERATOR` và `ACCOUNTANT` trong tòa nhà của mình. `GET /api/v1/roles` trả danh mục vai trò cho tài khoản đã xác thực.
- ALPR: POST `/api/v1/alpr/detections` multipart JPEG/PNG, lane_id, mode, persist. Preview không lưu; final có capture_id UUID để retry cùng frame không tạo detection mới.
- Fire monitor: POST `/api/v1/alpr/fire-detection` multipart với `image`, `camera_id`, optional `building_id`/`zone_code`. Station demo gửi `demo_mode=true` để đặt temporal debounce còn 1 frame; request không có cờ này vẫn dùng bộ lọc nhiều frame mặc định của runtime. Response là danh sách sự kiện `FIRE`/`SMOKE`.
- `SYSTEM_ADMIN`, `BUILDING_ADMIN` và `OPERATOR` đọc lịch sử qua GET `/api/v1/alpr/detections` và GET `/api/v1/alpr/detections/{id}`. Phạm vi của Building Admin và Operator giới hạn theo tòa.
- Backend dùng `operate_station` cho nhận diện ảnh, Fire, xác nhận biển số, kiểm tra quyền ra vào, check-in, preview/checkout, thanh toán tại Station và tải ảnh phiên. Quyền này dành cho System Admin và Operator. Thêm `check_in=true` và `Idempotency-Key` vào yêu cầu xác nhận biển số để tạo transaction cùng audit.
- Cả bốn vai trò đọc GET `/api/v1/parking/transactions`, GET `/api/v1/parking/transactions/{id}` và GET `/api/v1/parking/summary`. Với Kế toán, các giao dịch trả về những trường dùng để đối soát như biển số hoặc mã vé, thời gian, phí và trạng thái. Danh sách trả mảng mặc định. Chế độ phân trang trả `items`, `data`, `total`, `page`, `pageSize`, `totalPages`, `limit` và `offset`.
- GET `/api/v1/audit-logs/` dành cho `SYSTEM_ADMIN`, `BUILDING_ADMIN` và `ACCOUNTANT`. Kế toán có phạm vi phí, hóa đơn và thanh toán. Phân trang dùng cùng cấu trúc với lịch sử đỗ xe.
- GET `/api/v1/errors` trả lỗi hệ thống cho System Admin và lỗi trong tòa được gán cho Building Admin.
- GET `/api/v1/m5/daily-stats` và các bản CSV, PDF cùng `/api/v1/m5/cash-shifts` kiểm tra `view_revenue`. Kế toán nhận dữ liệu doanh thu trong tòa được gán. Thiết bị và cảnh báo thiết bị dành cho System Admin và Building Admin.
- Health: GET `/health/live`, `/health/ready`; readiness trả status ready/not_ready, provider/version/ocr_enabled.

Service adapter chuyển `is_active` → `active`, raw_plate → ai_plate,
confirmed_plate → final_plate và flags → status. Bbox history dùng pixel,
hiển thị được scale theo natural image dimensions. Auth giữ vai trò do backend cấp.

Errors: `{code,message,details,correlation_id}`; 401 xóa token, 403 giữ phiên,
503 cho phép retry/manual. FormData không tự đặt Content-Type. Tất cả Station
requests dùng client và token `visionpark.access_token` chung.

# Phase 3 building isolation (VAN-60)

Authenticated requests resolve the building from the signed token and current server membership.
Client-supplied building IDs cannot widen access. Detection images under `/api/v1/alpr/media/`
now require Bearer authentication; `DetectionImage` loads them with `apiClient.getBlob`, displays
a temporary object URL, and revokes it on cleanup. Local Station previews remain local blob URLs.

## Phase 3 M4

- `POST/GET /api/v1/buildings`: SYSTEM_ADMIN tạo; BUILDING_ADMIN thao tác trong membership của mình.
- `/api/v1/pricing/customer-classes`, `/ticket-products`, `/versions`: GET theo tòa nhà; BUILDING_ADMIN tạo và cập nhật class/product. Phiên bản giá chỉ thêm mới.
- Check-in và xác nhận ALPR trên làn đã gán tòa nhà gửi thêm `vehicle_type`, `ticket_kind`, `customer_class_id` và `zone_id` khi cần chọn gói; backend chụp snapshot giá và hạn vé đăng ký đang hiệu lực. Station chọn thông tin này trước khi tạo giao dịch.
- Check-in thủ công cho xe đạp có thể gửi `ticket_code` thay cho `license_plate`; hệ thống tra đăng ký theo mã vé.
- Lịch sử đỗ xe tìm theo biển số hoặc mã vé qua `GET /api/v1/parking/transactions?q=...`.
  Giao diện chi tiết chỉ tải vết kiểm toán khi tài khoản có quyền `audit.read`.
- `POST /api/v1/pricing/preview`: tính phí từ quy tắc hiện hành; `GET /active` lấy snapshot đang áp dụng.
- `/api/v1/tickets/vehicles`, `/quotas`, `/subscriptions`, `/guest-invites`, `/access`: quản lý vé và tra quyết định ALLOW/DENY/REVIEW. `POST /vehicles/import` nhận CSV tối đa 1 MB/1000 dòng.
- `/api/v1/m5/cash-shifts`: tổng hợp lượt vào, lượt ra và tiền mặt đã thanh toán trong khoảng `start`/`end` có timezone; `/api/v1/lifecycle/sessions/export-csv` xuất danh sách lượt xe theo bộ lọc thời gian.
- `/api/v1/settings/lot` GET/PUT: đọc và cập nhật sức chứa an toàn theo loại xe, với kiểm soát revision.
- `POST/GET /api/v1/invoices`: tạo hóa đơn từ snapshot lúc check-in; phụ thu là dòng riêng.
- `POST /api/v1/payments` cần `Idempotency-Key`; `GET /payments/{id}` để polling; `GET /payments/reconcile` cho BUILDING_ADMIN. Callback mock `POST /payments/callback` cần HMAC-SHA256 trên raw body trong header `X-Mock-Signature`, dùng `MOCK_VIETQR_CALLBACK_SECRET`.
- Job đối soát chạy một lần: `python scripts/reconcile_m4_payments.py --building-id <UUID>` từ thư mục `backend`; mã thoát 1 khi có chênh lệch.

## Phase 4 Station OUT

- POST /api/v1/parking/check-out/preview nhận license_plate (hoặc session_id), exit_lane_id,
  exit_image_url optional. Trả biển số, ảnh vào/ra, check_in_time và exit_time có múi giờ,
  duration_minutes, fee, fee_breakdown, status. Preview không đóng phiên.
- OUT final detection dùng confirm với check_in=false. URL ảnh đã lưu được truyền vào
  preview và checkout; không tạo check-in trên làn OUT.
- POST /api/v1/parking/check-out nhận session_id, exit_lane_id, exit_image_url optional,
  payment_method=CASH và expected_fee. Khóa ổn định: station-exit-<session_id>.
  CASH một chạm ghi nhận thanh toán, hoàn tất phiên và mở barrier mô phỏng. Xe phí 0
  hoặc trạng thái PAID không gửi CASH. Không gọi thêm /payments để tránh ghi nhận hai lần.
- expected_fee optional không ảnh hưởng caller cũ. Phí khác số đã hiển thị trả 409
  FEE_CHANGED trước khi thu tiền; phải cập nhật preview và xác nhận lại phí mới.
- Thành công trả transaction, fee, status, barrier_opened, message. Frontend chỉ báo
  hoàn tất khi đúng phiên/làn/phí, trạng thái COMPLETED/EXITED và barrier_opened=true.
- Backend kiểm tra `operate_station` cho Operator và System Admin. Frontend dùng `checkout.create`.
  Barrier chỉ ghi sự kiện mô phỏng, chưa điều khiển thiết bị vật lý.
