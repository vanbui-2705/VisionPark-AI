import type { ReactNode } from "react";
import { t as translate } from "../../../lib/i18n"
import type { DetectionResult } from "../types";
export default function ResultPanel({
  result,
  actions
}: {
  result: DetectionResult | null;
  actions?: ReactNode;
}) {
  if (!result) return <div className="scan-result-empty">
    <strong>{translate("Kết quả")}</strong>
    <span>{translate("Chưa có kết quả nhận diện.")}</span>
  </div>;
  return <div className="scan-result-body">
    <div className="scan-plate-wrap">
      <div className="plate"><strong>{result.normalized_plate_number ?? translate("Chưa đọc OCR")}</strong></div>
      {!result.normalized_plate_number && result.bbox && <p className="scan-manual-note">{translate("Đã phát hiện vùng biển số. Vui lòng xác nhận thủ công.")}</p>}
      <p className="scan-result-summary">
        <span>{vehicleTypeLabel(result.vehicle_type)}</span>
        <span className="scan-summary-sep" aria-hidden="true">·</span>
        <span>Độ tin cậy {(result.confidence * 100).toFixed(1)}%</span>
        <span className="scan-summary-sep" aria-hidden="true">·</span>
        <span>{result.processing_time_ms}ms</span>
      </p>
    </div>
    {actions}
    <details className="scan-ai-details">
      <summary className="scan-ai-details-summary">{translate("Chi tiết kỹ thuật AI")}</summary>
      <div className="scan-ai-details-grid">
        <div className="scan-ai-detail-item">
          <span className="muted">RAW OCR</span>
          <div title={result.raw_plate_number ?? undefined}>{result.raw_plate_number ?? "-"}</div>
        </div>
        <div className="scan-ai-detail-item">
          <span className="muted">DETECTOR / OCR</span>
          <div>{result.detector_confidence == null ? "-" : `${(result.detector_confidence * 100).toFixed(1)}%`} · {result.ocr_confidence == null ? "-" : `${(result.ocr_confidence * 100).toFixed(1)}%`}</div>
        </div>
        <div className="scan-ai-detail-item">
          <span className="muted">COMBINED / QUALITY</span>
          <div>{result.combined_confidence == null ? "-" : `${(result.combined_confidence * 100).toFixed(1)}%`} · {result.quality_flags?.length ? result.quality_flags.join(", ") : "OK"}</div>
        </div>
        <div className="scan-ai-detail-item">
          <span className="muted">MODEL / PROVIDER</span>
          <div title={`${result.model_version} · ${result.provider ?? "-"}`}>{result.model_version} · {result.provider ?? "-"}</div>
        </div>
      </div>
    </details>
  </div>;
}

function vehicleTypeLabel(value: DetectionResult['vehicle_type']): string {
  if (value === 'CAR') return 'Ô tô'
  if (value === 'MOTORBIKE') return 'Xe máy'
  if (value === 'BICYCLE') return 'Xe đạp'
  return 'Chưa xác định'
}
