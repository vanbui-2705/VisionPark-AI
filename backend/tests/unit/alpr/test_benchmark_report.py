import pytest

from scripts import benchmark_alpr_and_fire

generate_markdown_report = benchmark_alpr_and_fire.generate_markdown_report


def test_legacy_benchmark_report_does_not_claim_unmeasured_recall_or_pass(tmp_path):
    alpr = {
        "model_version": "ultralytics-onnx-plate-vehicle-v1",
        "total_images": 36,
        "vehicle_detection_coverage": 0.694,
        "plate_detection_coverage": 0.556,
        "review_required_rate": 0.917,
        "avg_detector_latency_ms": 200,
        "avg_ocr_latency_ms": 300,
        "p95_latency_ms": 600,
    }
    fire = {
        "model_version": "ultralytics-onnx-fire-smoke-v1",
        "tested_frames": 30,
        "false_alarm_count": 0,
        "avg_inference_latency_ms": 223,
    }

    report = generate_markdown_report(alpr, fire, tmp_path / "report.md")

    assert "69.4%** | Cần nhãn xe và box ground truth để đo recall | CHƯA KIỂM CHỨNG" in report
    assert "55.6%** | Cần nhãn biển và box ground truth để đo recall | CHƯA KIỂM CHỨNG" in report
    assert "91.7%** | Không đo số lần operator thực sự sửa biển | CHƯA KIỂM CHỨNG" in report
    assert "200 ms** | $< 150$ ms | KHÔNG ĐẠT" in report
    assert "300 ms** | $< 250$ ms | KHÔNG ĐẠT" in report
    assert "600 ms** | $< 500$ ms | KHÔNG ĐẠT" in report
    assert "223 ms** | $< 100$ ms | KHÔNG ĐẠT" in report
    assert "Toàn bộ test tự động" not in report


def test_legacy_benchmark_refuses_empty_media_directory(monkeypatch, tmp_path):
    class ReadyRuntime:
        def is_ready(self):
            return True, "ready"

    monkeypatch.setattr(
        benchmark_alpr_and_fire,
        "UltralyticsPaddleALPRRuntime",
        lambda *args, **kwargs: ReadyRuntime(),
    )

    with pytest.raises(FileNotFoundError, match="No real benchmark images"):
        benchmark_alpr_and_fire.run_alpr_benchmark("unused-manifest", tmp_path)

    assert list(tmp_path.iterdir()) == []
