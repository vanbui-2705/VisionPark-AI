import { t as translate } from "../../lib/i18n";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { auditApi, parkingTransactionsApi } from "../../api/services.ts";
import { can } from "../../lib/permissions.ts";
import { useAuth } from "../auth/AuthContext.tsx";
import type { AuditLog, ParkingTransaction } from "../../api/domain.ts";
import { Alert } from "../../components/ui/Alert.tsx";
import { Skeleton } from "../../components/ui/Skeleton.tsx";
import { Badge } from "../../components/ui/Badge.tsx";
import { Breadcrumb } from "../../components/ui/Breadcrumb.tsx";

function sanitize(obj: unknown): unknown {
    if (!obj || typeof obj !== "object") return obj;
    const o = obj as Record<string, unknown>;
    const out: Record<string, unknown> = { ...o };
    for (const k of [
        "password",
        "password_hash",
        "hash",
        "jwt",
        "access_token",
        "secret",
        "token",
    ])
        if (k in out) out[k] = "[REDACTED]";
    return out;
}

const SOURCE_LABEL: Record<string, string> = {
    AI_ACCEPTED: "AI được xác nhận",
    OPERATOR_CORRECTED: "Sửa biển số",
    MANUAL_ENTRY: "Nhập tay",
    STATION_AUTO: "Tự động (Station)",
    OPERATOR_MANUAL: "Thủ công (Operator)",
};

export function ParkingDetailPage() {
    const { user } = useAuth();
    const { id } = useParams();
    const [tx, setTx] = useState<ParkingTransaction | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [audit, setAudit] = useState<AuditLog[] | null>(null);
    const [auditError, setAuditError] = useState<string | null>(null);
    const mayReadAudit = can(user, "audit.read");
    const mayReadOperations = can(user, "transactions.operations.read");

    useEffect(() => {
        if (!id) return;
        let active = true;
        setLoading(true);
        setErr(null);
        setTx(null);
        parkingTransactionsApi
            .get(id)
            .then((transaction) => { if (active) setTx(transaction); })
            .catch((e: unknown) => {
                if (active) setErr(e instanceof Error ? e.message : translate("Không tải được chi tiết."));
            })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [id]);

    useEffect(() => {
        if (!id || !mayReadAudit) return;
        let active = true;
        setAudit(null);
        setAuditError(null);
        auditApi
            .list({ resource_id: id, limit: 100 })
            .then((rows) => { if (active) setAudit(rows); })
            .catch((error: unknown) => {
                if (active) setAuditError(error instanceof Error ? error.message : translate("Không tải được vết kiểm toán."));
            });
        return () => { active = false; };
    }, [id, mayReadAudit]);

    if (loading) return <Skeleton lines={6} />;
    if (err) return <Alert variant="error">{err}</Alert>;
    if (!tx)
        return (
            <Alert variant="info">
                {translate("Không tìm thấy giao dịch.")}
            </Alert>
        );

    const identifier = tx.license_plate || tx.ticket_code || "—";
    const statusVariant =
        tx.status === "PARKED"
            ? "success"
            : tx.status === "COMPLETED"
              ? "neutral"
              : "danger";

    return (
        <div className="data-page">
            <Breadcrumb
                items={[
                    { label: translate("Lịch sử đỗ xe"), to: "/parking" },
                    { label: identifier },
                ]}
            />

            <section className="data-hero data-hero--forest">
                <div className="data-hero-copy">
                    <span className="data-kicker">
                        {translate("Lượt gửi xe")}
                        {mayReadOperations && tx.source ? ` · ${SOURCE_LABEL[tx.source] ?? tx.source}` : ""}
                    </span>
                    <h2>{identifier}</h2>
                    <p>
                        {new Date(tx.check_in_time).toLocaleString("vi-VN")}
                        {mayReadOperations && (tx.lane_name || tx.lane_id) ? ` · ${tx.lane_name ?? tx.lane_id}` : ""}
                    </p>
                </div>
                <div className="row-actions">
                    <Badge variant={statusVariant as never}>{tx.status}</Badge>
                    {mayReadOperations && (tx.is_manual_override ? (
                        <Badge variant="warning">{translate("sửa tay")}</Badge>
                    ) : (
                        <Badge variant="info">AI</Badge>
                    ))}
                    {tx.detection_id && can(user, "detections.read") ? (
                        <Link
                            to={`/detections/${tx.detection_id}`}
                            className="btn btn-secondary"
                        >
                            Xem detection
                        </Link>
                    ) : null}
                    <Link to="/parking" className="btn btn-secondary">
                        {translate("Quay lại")}
                    </Link>
                </div>
            </section>

            <div className="grid-2">
                <section className="utility-panel">
                    <span className="utility-section-kicker">
                        {translate(mayReadOperations ? "Biển số & nguồn" : "Thông tin lượt xe")}
                    </span>
                    <ul
                        className="role-permission-list"
                        style={{ marginTop: 12 }}
                    >
                        <li className="role-permission-row">
                            <span>{!tx.license_plate && tx.ticket_code ? translate("Mã vé") : "Final plate"}</span>
                            <strong className="data-mono">
                                {identifier}
                            </strong>
                        </li>
                        <li className="role-permission-row">
                            <span>{translate("Loại xe")}</span>
                            <span>{tx.vehicle_type ?? "—"}</span>
                        </li>
                        {mayReadOperations && <>
                            <li className="role-permission-row">
                                <span>AI plate</span>
                                <span className="data-mono">{tx.original_ai_plate ?? "—"}</span>
                            </li>
                            <li className="role-permission-row">
                                <span>Normalized</span>
                                <span className="data-mono">{tx.normalized_plate ?? "—"}</span>
                            </li>
                            <li className="role-permission-row">
                                <span>Confidence</span>
                                <span>{tx.confidence == null ? "—" : `${Math.round(tx.confidence * 100)}%`}</span>
                            </li>
                            <li className="role-permission-row">
                                <span>{translate("Sửa tay")}</span>
                                <Badge variant={tx.is_manual_override ? "warning" : "neutral"}>
                                    {translate(tx.is_manual_override ? "Có" : "Không")}
                                </Badge>
                            </li>
                        </>}
                    </ul>
                </section>

                {mayReadOperations && <section className="utility-panel">
                    <span className="utility-section-kicker">
                        {translate("Vận hành")}
                    </span>
                    <ul
                        className="role-permission-list"
                        style={{ marginTop: 12 }}
                    >
                        <li className="role-permission-row">
                            <span>{translate("Làn")}</span>
                            <strong>{tx.lane_name ?? tx.lane_id}</strong>
                        </li>
                        <li className="role-permission-row">
                            <span>Lane ID</span>
                            <span
                                className="data-mono"
                                style={{ fontSize: 12 }}
                            >
                                {tx.lane_id}
                            </span>
                        </li>
                        <li className="role-permission-row">
                            <span>{translate("Nhân viên")}</span>
                            <span>{tx.check_in_operator_name ?? "—"}</span>
                        </li>
                        <li className="role-permission-row">
                            <span>{translate("ID giao dịch")}</span>
                            <span
                                className="data-mono"
                                style={{ fontSize: 11 }}
                            >
                                {tx.id.slice(0, 8)}…
                            </span>
                        </li>
                        <li className="role-permission-row">
                            <span>Detection</span>
                            {tx.detection_id && can(user, "detections.read") ? (
                                <Link
                                    to={`/detections/${tx.detection_id}`}
                                    className="data-inline-action"
                                    style={{ fontSize: 12 }}
                                >
                                    {tx.detection_id.slice(0, 8)}…
                                </Link>
                            ) : (
                                <span>
                                    {tx.detection_id
                                        ? `${tx.detection_id.slice(0, 8)}…`
                                        : "—"}
                                </span>
                            )}
                        </li>
                    </ul>
                    {tx.notes ? (
                        <div
                            className="utility-callout"
                            style={{ marginTop: 12 }}
                        >
                            <div style={{ fontSize: 11, marginBottom: 4 }}>
                                {translate("Ghi chú")}
                            </div>
                            <div>{tx.notes}</div>
                        </div>
                    ) : null}
                </section>}
            </div>

            <section className="utility-panel" style={{ marginTop: 24 }}>
                <span className="utility-section-kicker">
                    THÔNG TIN THANH TOÁN
                </span>

                <ul className="role-permission-list" style={{ marginTop: 12 }}>
                    <li className="role-permission-row">
                        <span>{translate("Giờ ra")}</span>
                        <span>{tx.exit_time ? new Date(tx.exit_time).toLocaleString("vi-VN") : "—"}</span>
                    </li>
                    <li className="role-permission-row">
                        <span>Trạng thái</span>
                        <Badge variant={statusVariant as never}>
                            {tx.status}
                        </Badge>
                    </li>

                    <li className="role-permission-row">
                        <span>Phí gửi xe</span>
                        <strong>
                            {tx.fee != null
                                ? `${Number(tx.fee).toLocaleString("vi-VN")} đ`
                                : "Chưa ghi nhận"}
                        </strong>
                    </li>
                </ul>
            </section>

            {mayReadAudit ? <section className="utility-table-panel">
                <div className="utility-panel-head">
                    <div>
                        <span className="utility-section-kicker">
                            AUDIT TRAIL · {tx.id}
                        </span>
                        <h3>{translate(mayReadOperations ? "Nhật ký giao dịch" : "Nhật ký tài chính")}</h3>
                        <p className="muted">
                            {translate(
                                "Vết kiểm toán liên kết theo resource_id =",
                            )}
                            {tx.id}
                        </p>
                    </div>
                    {audit && <Badge variant={audit.length ? "info" : "neutral"}>
                        {audit.length} {translate("bản ghi")}
                    </Badge>}
                </div>

                {auditError ? (
                    <Alert variant="error">{auditError}</Alert>
                ) : audit === null ? (
                    <Skeleton lines={3} />
                ) : audit.length === 0 ? (
                    <div style={{ padding: 24 }}>
                        <p className="muted" style={{ margin: 0 }}>
                            {translate("Chưa có audit cho giao dịch này.")}
                        </p>
                    </div>
                ) : (
                    <div style={{ padding: 24, display: "grid", gap: 16 }}>
                        <div className="utility-table-wrap">
                            <table className="table utility-table">
                                <thead>
                                    <tr>
                                        <th>Time</th>
                                        {mayReadOperations && <th>Actor</th>}
                                        <th>Action</th>
                                        {mayReadOperations && <th>Source</th>}
                                        <th>Correlation</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {audit.map((r) => (
                                        <tr key={r.id}>
                                            <td className="data-time">
                                                {new Date(
                                                    r.time,
                                                ).toLocaleString("vi-VN")}
                                            </td>
                                            {mayReadOperations && <td>
                                                <strong>{r.actor}</strong>
                                            </td>}
                                            <td>
                                                <Badge>{r.action}</Badge>
                                            </td>
                                            {mayReadOperations && <td>{r.source ?? "—"}</td>}
                                            <td
                                                className="data-mono"
                                                style={{ fontSize: 11 }}
                                            >
                                                {r.correlation_id ?? "—"}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {audit.map((r) => (
                            <div key={r.id} className="grid-2">
                                <div>
                                    <div
                                        className="utility-section-kicker"
                                        style={{ marginBottom: 6 }}
                                    >
                                        Before
                                    </div>
                                    <pre
                                        className="code-block"
                                        style={{ margin: 0 }}
                                    >
                                        {JSON.stringify(
                                            sanitize(r.before),
                                            null,
                                            2,
                                        ) ?? "—"}
                                    </pre>
                                </div>
                                <div>
                                    <div
                                        className="utility-section-kicker"
                                        style={{ marginBottom: 6 }}
                                    >
                                        After
                                    </div>
                                    <pre
                                        className="code-block"
                                        style={{ margin: 0 }}
                                    >
                                        {JSON.stringify(
                                            sanitize(r.after),
                                            null,
                                            2,
                                        ) ?? "—"}
                                    </pre>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </section> : null}
        </div>
    );
}
