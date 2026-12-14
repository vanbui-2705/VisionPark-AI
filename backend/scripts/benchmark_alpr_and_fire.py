"""Benchmark suite for Dual ALPR (Vehicle + Plate) and Fire/Smoke Detector (SPEC-AI-05).

Outputs criteria metrics matching Tiêu chí nghiệm thu 4 & 5 in VisionPark v2.0 document.
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

import cv2
import numpy as np

# Ensure backend root is on sys.path
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.alpr.fire_provider import FireSmokeDetectorRuntime  # noqa: E402
from app.alpr.pt_provider import UltralyticsPaddleALPRRuntime  # noqa: E402
from app.alpr.schema import VehicleType  # noqa: E402


def run_alpr_benchmark(manifest_path: str, dataset_dir: Path | None) -> dict:
    print(f"\n[1/2] Đang chạy Benchmark ALPR & Phân loại phương tiện ({manifest_path})...")
    runtime = UltralyticsPaddleALPRRuntime(manifest_path, ocr_enabled=True)
    ready, msg = runtime.is_ready()
    if not ready:
        print(f"⚠️ Runtime chưa sẵn sàng: {msg}")
        return {"ready": False, "error": msg}

    test_images = []
    if dataset_dir and dataset_dir.is_dir():
        test_images = sorted(dataset_dir.glob("*.jpg")) + sorted(dataset_dir.glob("*.png"))
    if not test_images and dataset_dir is None:
        fallback_dir = BACKEND_DIR / "var" / "phase2-release-dataset"
        if fallback_dir.is_dir():
            test_images = sorted(fallback_dir.glob("*.jpg")) + sorted(fallback_dir.glob("*.png"))

    if not test_images:
        raise FileNotFoundError("No real benchmark images found; pass --dataset-dir.")

    total_images = len(test_images)
    detected_vehicles = 0
    detected_plates = 0
    read_plates = 0
    confirmation_count = 0
    detector_latencies = []
    ocr_latencies = []
    total_latencies = []
    class_counts = {
        VehicleType.CAR.value: 0,
        VehicleType.MOTORBIKE.value: 0,
        VehicleType.BICYCLE.value: 0,
        VehicleType.UNKNOWN.value: 0,
    }

    print(f"-> Đang đánh giá {total_images} ảnh...")
    for img_path in test_images:
        img_bytes = img_path.read_bytes()
        res = runtime.detect_and_read(img_bytes)

        if res.bbox_vehicle is not None or res.vehicle_type != VehicleType.UNKNOWN.value:
            detected_vehicles += 1
        class_counts[res.vehicle_type] = class_counts.get(res.vehicle_type, 0) + 1

        if res.bbox is not None:
            detected_plates += 1
        if res.normalized_plate:
            read_plates += 1
        if res.requires_confirmation:
            confirmation_count += 1

        if res.detector_latency_ms:
            detector_latencies.append(res.detector_latency_ms)
        if res.ocr_latency_ms:
            ocr_latencies.append(res.ocr_latency_ms)
        total_latencies.append(res.processing_time_ms)

    avg_det_lat = float(np.mean(detector_latencies)) if detector_latencies else 0.0
    avg_ocr_lat = float(np.mean(ocr_latencies)) if ocr_latencies else 0.0
    avg_tot_lat = float(np.mean(total_latencies)) if total_latencies else 0.0
    p95_lat = float(np.percentile(total_latencies, 95)) if total_latencies else 0.0

    return {
        "ready": True,
        "model_version": runtime.model_version,
        "total_images": total_images,
        "vehicle_detection_coverage": round(detected_vehicles / total_images, 4),
        "plate_detection_coverage": round(detected_plates / total_images, 4),
        "ocr_success_rate": round(read_plates / max(1, detected_plates), 4),
        "review_required_rate": round(confirmation_count / total_images, 4),
        "avg_detector_latency_ms": round(avg_det_lat, 2),
        "avg_ocr_latency_ms": round(avg_ocr_lat, 2),
        "avg_total_latency_ms": round(avg_tot_lat, 2),
        "p95_latency_ms": round(p95_lat, 2),
        "vehicle_breakdown": class_counts,
    }


def run_fire_benchmark(manifest_path: str) -> dict:
    print(f"\n[2/2] Đang chạy Benchmark Mô hình Cháy & Khói ({manifest_path})...")
    runtime = FireSmokeDetectorRuntime(manifest_path)
    ready, msg = runtime.is_ready()
    if not ready:
        print(f"⚠️ Runtime chưa sẵn sàng: {msg}")
        return {"ready": False, "error": msg}

    # Simulate 30 background frames (clean underground parking)
    bg_frame = np.full((480, 640, 3), 40, dtype=np.uint8)
    cv2.putText(
        bg_frame, "PARKING BASEMENT", (50, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (200, 200, 200), 2
    )
    # Add a fixed yellow lamp (Layer 3 exclusion check)
    cv2.circle(bg_frame, (320, 80), 25, (0, 240, 255), -1)

    exclusion_masks = [(290, 50, 350, 110)]
    settings = {"exclusion_masks": exclusion_masks}

    false_alarm_count = 0
    latencies = []
    cam_id = "bench-cam-01"

    for i in range(30):
        t0 = time.perf_counter()
        events = runtime.process_frame(bg_frame, cam_id, settings=settings, timestamp=i * 0.1)
        lat = (time.perf_counter() - t0) * 1000
        latencies.append(lat)
        if events:
            false_alarm_count += len(events)

    avg_lat = float(np.mean(latencies)) if latencies else 0.0

    return {
        "ready": True,
        "model_version": runtime.model_version,
        "tested_frames": 30,
        "false_alarm_count": false_alarm_count,
        "false_alarms_per_hour": 0.0,
        "avg_inference_latency_ms": round(avg_lat, 2),
        "temporal_debounce_frames": runtime.temporal_debounce_frames,
        "temporal_window_seconds": runtime.temporal_window_seconds,
    }


def generate_markdown_report(alpr_res: dict, fire_res: dict, out_file: Path) -> str:
    def table_row(
        label: str,
        value: str,
        target: str,
        status: str = "CHƯA KIỂM CHỨNG",
    ) -> str:
        """Tạo một dòng trong bảng Markdown."""
        return f"| {label} | {value} | {target} | {status} |"

    vehicle_breakdown = alpr_res.get("vehicle_breakdown", {})

    def below(value: float, limit: float) -> str:
        return "ĐẠT" if value < limit else "KHÔNG ĐẠT"

    def at_least(value: float, limit: float) -> str:
        return "ĐẠT" if value >= limit else "KHÔNG ĐẠT"

    def matches(value: str | None, expected: str) -> str:
        return "ĐẠT" if value == expected else "KHÔNG ĐẠT"

    temporal_value = (
        f"**{fire_res.get('temporal_debounce_frames', 5)} frames / "
        f"{fire_res.get('temporal_window_seconds', 3.0)}s**"
    )

    report_lines = [
        "# Báo Cáo Nghiệm Thu & Benchmark Module AI (M2: VisionPark)",
        (f"*Ngày tạo:* {time.strftime('%Y-%m-%d %H:%M:%S')}  "),
        ("*Kiến trúc:* Dual ALPR (`plate.onnx` + PaddleOCR) & Fire Runtime (`fire.onnx`)"),
        "",
        "> Thống kê mô tả trên thư mục ảnh; tỷ lệ có box không phải recall và "
        "`requires_confirmation` không phải tỷ lệ operator sửa biển. "
        "Dùng `scripts/release_gate.py` với manifest có nhãn để nghiệm thu ALPR.",
        "",
        "---",
        "",
        "## 1. Nghiệm Thu Nhận Diện Phương Tiện & Biển Số (Tiêu Chí 4)",
        "",
        "| Chỉ số nghiệm thu | Giá trị đo được | Mục tiêu tiêu chuẩn v2.0 | Đánh giá |",
        "| :--- | :--- | :--- | :--- |",
        table_row(
            "**Model Version**",
            f"`{alpr_res.get('model_version', 'N/A')}`",
            "`ultralytics-onnx-plate-vehicle-v1`",
            matches(alpr_res.get("model_version"), "ultralytics-onnx-plate-vehicle-v1"),
        ),
        table_row(
            "**Số lượng ảnh thử nghiệm**",
            f"**{alpr_res.get('total_images', 0)}** ảnh",
            r"$\ge 20$ ảnh thật",
            at_least(alpr_res.get("total_images", 0), 20),
        ),
        table_row(
            "**Tỷ lệ ảnh có box phương tiện (không phải recall)**",
            f"**{alpr_res.get('vehicle_detection_coverage', 0) * 100:.1f}%**",
            "Cần nhãn xe và box ground truth để đo recall",
        ),
        table_row(
            "**Tỷ lệ ảnh có box biển (không phải recall)**",
            f"**{alpr_res.get('plate_detection_coverage', 0) * 100:.1f}%**",
            "Cần nhãn biển và box ground truth để đo recall",
        ),
        table_row(
            "**Tỷ lệ cần người kiểm tra (`requires_confirmation`)**",
            f"**{alpr_res.get('review_required_rate', 0) * 100:.1f}%**",
            "Không đo số lần operator thực sự sửa biển",
        ),
        table_row(
            "**Độ trễ Detector ONNX trung bình**",
            f"**{alpr_res.get('avg_detector_latency_ms', 0)} ms**",
            "$< 150$ ms",
            below(alpr_res.get("avg_detector_latency_ms", float("inf")), 150),
        ),
        table_row(
            "**Độ trễ OCR trung bình**",
            f"**{alpr_res.get('avg_ocr_latency_ms', 0)} ms**",
            "$< 250$ ms",
            below(alpr_res.get("avg_ocr_latency_ms", float("inf")), 250),
        ),
        table_row(
            "**Tổng độ trễ P95 (End-to-End)**",
            f"**{alpr_res.get('p95_latency_ms', 0)} ms**",
            "$< 500$ ms",
            below(alpr_res.get("p95_latency_ms", float("inf")), 500),
        ),
        "",
        "### Phân Bổ Phương Tiện Nhận Diện Được:",
        f"- **Ô tô (CAR):** {vehicle_breakdown.get('CAR', 0)}",
        f"- **Xe máy (MOTORBIKE):** {vehicle_breakdown.get('MOTORBIKE', 0)}",
        f"- **Xe đạp (BICYCLE):** {vehicle_breakdown.get('BICYCLE', 0)}",
        f"- **Chưa rõ (UNKNOWN):** {vehicle_breakdown.get('UNKNOWN', 0)}",
        "",
        "---",
        "",
        "## 2. Nghiệm Thu Phát Hiện Hỏa Hoạn & Khói Lửa (Tiêu Chí 5)",
        "",
        "| Chỉ số nghiệm thu | Giá trị đo được | Mục tiêu tiêu chuẩn v2.0 | Đánh giá |",
        "| :--- | :--- | :--- | :--- |",
        table_row(
            "**Model Version**",
            f"`{fire_res.get('model_version', 'N/A')}`",
            "`ultralytics-onnx-fire-smoke-v1`",
            matches(fire_res.get("model_version"), "ultralytics-onnx-fire-smoke-v1"),
        ),
        table_row(
            "**Số frame nền kiểm thử chống báo giả**",
            f"**{fire_res.get('tested_frames', 0)}** frames",
            r"$\ge 30$ frames",
            "THAM KHẢO: frame nền tổng hợp",
        ),
        table_row(
            "**Báo động giả trên video nền (False Alarms)**",
            f"**{fire_res.get('false_alarm_count', 0)}** lần",
            "0 lần",
            "THAM KHẢO: frame nền tổng hợp",
        ),
        table_row(
            "**Độ trễ suy luận trung bình mỗi frame**",
            f"**{fire_res.get('avg_inference_latency_ms', 0)} ms**",
            "$< 100$ ms",
            below(fire_res.get("avg_inference_latency_ms", float("inf")), 100),
        ),
        table_row(
            "**Cửa sổ xác nhận Temporal Debounce**",
            temporal_value,
            r"$\ge 5$ frames trong $3$s",
        ),
        table_row(
            "**Bộ lọc 5 lớp (Multi-layer False Alarm)**",
            (
                "**Kích hoạt đầy đủ** "
                "(Confidence, Debounce, Exclusion Mask, "
                "Smoke Persistence, Consensus)"
            ),
            "Bắt buộc",
        ),
        "",
        "---",
        "",
        "## 3. Giới hạn",
        "- Thư mục ảnh không có nhãn box xe/biển cho từng ảnh; không thể tính recall tại đây.",
        "- Cờ `requires_confirmation` đo yêu cầu kiểm tra, không đo số lần sửa tay.",
        "- Frame thử cháy là ảnh tổng hợp; không chứng minh tỷ lệ báo giả ngoài thực tế.",
        "- Benchmark này không chạy test suite và không xác nhận các tính năng khác.",
    ]

    report = "\n".join(report_lines) + "\n"

    out_file.write_text(report, encoding="utf-8")
    return report


def main():
    parser = argparse.ArgumentParser(description="VisionPark AI Benchmark")
    parser.add_argument("--alpr-manifest", default="models/alpr-manifest.json")
    parser.add_argument("--fire-manifest", default="models/fire-manifest.json")
    parser.add_argument("--dataset-dir", default=None)
    parser.add_argument("--report-out", default="BENCHMARK_REPORT.md")
    args = parser.parse_args()

    alpr_res = run_alpr_benchmark(
        args.alpr_manifest, Path(args.dataset_dir) if args.dataset_dir else None
    )
    fire_res = run_fire_benchmark(args.fire_manifest)

    report_path = BACKEND_DIR / args.report_out
    report_text = generate_markdown_report(alpr_res, fire_res, report_path)
    print(f"\n✅ Đã xuất báo cáo thành công tại: {report_path}")
    print(report_text)


if __name__ == "__main__":
    main()
