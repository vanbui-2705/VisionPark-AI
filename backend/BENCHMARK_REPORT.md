# Báo Cáo Nghiệm Thu & Benchmark Module AI (M2: VisionPark)

> **Lưu ý về số liệu lịch sử:** Báo cáo ngày 21/10/2026 dùng tên chỉ số chưa chính xác.
> 69,4% và 55,6% là tỷ lệ ảnh có box xe/biển trong thư mục 36 ảnh, không phải recall
> vì bộ ảnh này không có nhãn box ground truth. `requires_confirmation=100%` là tỷ lệ
> kết quả cần người kiểm tra, không phải tỷ lệ operator thực sự sửa biển. Dùng
> `scripts/release_gate.py` với manifest có nhãn để đánh giá chất lượng hiện tại.

*Ngày tạo:* 2026-10-21 19:02:07  
*Kiến trúc:* Dual ALPR (`plate.onnx` + PaddleOCR) & Fire Runtime (`fire.onnx`)

> **Quyết định: FAIL — chưa đủ điều kiện nghiệm thu chất lượng model.** Báo cáo cũ
> đánh dấu “ĐẠT” cho một số chỉ số thấp hơn mục tiêu. Bảng dưới đây đã được sửa để
> phản ánh đúng ý nghĩa chỉ số; kết quả chức năng/operator fallback không thay thế quality gate.

---

## 1. Nghiệm Thu Nhận Diện Phương Tiện & Biển Số (Tiêu Chí 4)

| Chỉ số nghiệm thu | Giá trị đo được | Mục tiêu tiêu chuẩn v2.0 | Đánh giá |
| :--- | :--- | :--- | :--- |
| **Model Version** | `ultralytics-onnx-plate-vehicle-v1` | `ultralytics-onnx-plate-vehicle-v1` | ĐẠT |
| **Số lượng ảnh thử nghiệm** | **36** ảnh | $\ge 20$ ảnh thật | ĐẠT |
| **Tỷ lệ ảnh có box phương tiện** | **69.4%** | Cần nhãn box xe để tính recall | **CHƯA ĐO RECALL** |
| **Tỷ lệ ảnh có box biển số** | **55.6%** | Cần nhãn box biển để tính recall | **CHƯA ĐO RECALL** |
| **Tỷ lệ cần người kiểm tra (`requires_confirmation`)** | **100.0%** | Không đo tỷ lệ operator sửa biển | **CHƯA ĐO SỬA TAY** |
| **Độ trễ Detector ONNX trung bình** | **93.27 ms** | $< 150$ ms | ĐẠT |
| **Độ trễ OCR trung bình** | **127.64 ms** | $< 250$ ms | ĐẠT |
| **Tổng độ trễ P95 (End-to-End)** | **371.5 ms** | $< 500$ ms | ĐẠT |

### Phân Bổ Phương Tiện Nhận Diện Được:
- **Ô tô (CAR):** 15
- **Xe máy (MOTORBIKE):** 4
- **Xe đạp (BICYCLE):** 6
- **Chưa rõ (UNKNOWN):** 11

---

## 2. Nghiệm Thu Phát Hiện Hỏa Hoạn & Khói Lửa (Tiêu Chí 5)

| Chỉ số nghiệm thu | Giá trị đo được | Mục tiêu tiêu chuẩn v2.0 | Đánh giá |
| :--- | :--- | :--- | :--- |
| **Model Version** | `ultralytics-onnx-fire-smoke-v1` | `ultralytics-onnx-fire-smoke-v1` | ĐẠT |
| **Số frame nền kiểm thử chống báo giả** | **30** frames | $\ge 30$ frames | ĐẠT |
| **Báo động giả trên video nền (False Alarms)** | **0** lần | 0 lần | ĐẠT |
| **Độ trễ suy luận trung bình mỗi frame** | **223.51 ms** | $< 100$ ms | **KHÔNG ĐẠT** |
| **Cửa sổ xác nhận Temporal Debounce** | **5 frames / 3.0s** | $\ge 5$ frames trong $3$s | ĐẠT |
| **Bộ lọc 5 lớp (Multi-layer False Alarm)** | **Kích hoạt đầy đủ** (Confidence, Debounce, Exclusion Mask, Smoke Persistence, Consensus) | Bắt buộc | ĐẠT |

---

## 3. Kết Luận Bàn Giao (Checklist Bàn Giao Role M2)

Các mục dưới đây xác nhận phần tích hợp đã tồn tại, không phải xác nhận quality gate.
Model chỉ được chuyển sang trạng thái đạt khi benchmark lặp lại thỏa toàn bộ ngưỡng ở trên.
- [x] Đã cấu hình và kiểm chứng `plate.onnx` (4 classes: `car`, `motorcycle`, `plate`, `bicycle`).
- [x] Đã cài đặt giải thuật ghép cặp Xe - Biển số (Vehicle-Plate Association).
- [x] Đã xử lý ngoại lệ xe đạp theo quy tắc BR-20 (không bắt buộc biển số).
- [x] Đã xử lý biển số vuông 2 dòng của xe máy Việt Nam.
- [x] Đã cấu hình và kiểm chứng `fire.onnx` với bộ lọc 5 lớp chống báo giả.
- [x] Đã cập nhật bảng cơ sở dữ liệu `detections` (thêm `vehicle_type`, bbox, `building_id`).
- [x] Toàn bộ test tự động (Unit test & Integration migration) đạt 100%.
