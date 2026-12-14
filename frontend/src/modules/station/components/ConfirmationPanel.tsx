import { t as translate } from "../../../lib/i18n"
import { useState } from "react";
import type { DetectionResult } from "../types";
type Props = {
  result: DetectionResult | null;
  onConfirmCorrect: (id: string) => Promise<void>;
  onConfirmCorrection: (id: string, plate: string) => Promise<void>;
  disabled?: boolean;
  onEditingChange?: (editing: boolean) => void;

};
export default function ConfirmationPanel({
  result,
  onConfirmCorrect,
  onConfirmCorrection,
  disabled = false,
  onEditingChange
}: Props) {
  const [editing, setEditing] = useState(false);
  const [plate, setPlate] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [messageIsError, setMessageIsError] = useState(false);
  const [completed, setCompleted] = useState(false);
  if (!result) return null;
  const run = async (fn: () => Promise<void>, success: string) => {
    setSubmitting(true);
    setMessage("");
    setMessageIsError(false);
    try {
      await fn();
      setCompleted(true);
      setMessage(success);
      setEditing(false);
      onEditingChange?.(false);
    } catch (err) {
      const detail =
        typeof err === "object" && err !== null && "message" in err && typeof (err as { message?: unknown }).message === "string"
          ? (err as { message: string }).message
          : "";
      setMessageIsError(true);
      setMessage(detail ? `${translate("Xác nhận thất bại.")} ${detail}` : translate("Xác nhận thất bại."));
    } finally {
      setSubmitting(false);
    }
  };
  const normalized = plate.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const canAccept = Boolean(result.normalized_plate_number);
  const candidateId = result.candidate_id ?? result.detection_id;
  const locked = submitting || disabled || completed || !candidateId;
  return <div className="scan-confirm-box">
    <div className="scan-result-actions">
      <button type="button" className="btn btn-primary btn-small" data-station-shortcut={editing ? undefined : "confirm"} aria-keyshortcuts="F4" disabled={locked || !canAccept} onClick={() => void run(() => onConfirmCorrect(candidateId!), translate("Đã xác nhận biển số."))}>{translate("✓ Biển số đúng")}</button>
      <button type="button" className="btn btn-small" disabled={locked} onClick={() => {
        if (!plate) setPlate(result.normalized_plate_number ?? result.raw_plate_number ?? "");
        setEditing(true);
        onEditingChange?.(true);
      }}>{translate("✎ Sai / Không có biển")}</button>
    </div>
    {editing && <div className="stack scan-confirm-edit">
      <div className="field">
        <label htmlFor="corrected-plate">{translate("Biển số chính xác")}</label>
        <input id="corrected-plate" value={plate} onChange={e => setPlate(e.target.value)} placeholder="29A12345" />
      </div>
      <div className="scan-result-actions" style={{ marginTop: 0 }}>
        <button type="button" className="btn btn-primary btn-small" data-station-shortcut="confirm" aria-keyshortcuts="F4" disabled={locked || normalized.length < 3} onClick={() => void run(() => onConfirmCorrection(candidateId!, normalized), `Đã sửa thành ${normalized}.`)}>{translate("Xác nhận sửa")}</button>
        <button type="button" className="btn btn-small" disabled={submitting || disabled} onClick={() => { setEditing(false); onEditingChange?.(false); }}>{translate("Hủy sửa")}</button>
      </div>
    </div>}
    {submitting && <p className="muted scan-confirm-status">{translate("Đang gửi xác nhận...")}</p>}
    {message && <p role="status" className={`alert ${messageIsError ? "alert-danger" : "alert-info"} scan-confirm-status`}>{message}</p>}
  </div>;
}
