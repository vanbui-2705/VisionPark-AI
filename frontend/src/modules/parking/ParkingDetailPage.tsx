import { t as translate } from '../../lib/i18n'
import { Fragment, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { auditApi, parkingTransactionsApi } from '../../api/services.ts'
import { can } from '../../lib/permissions.ts'
import { useAuth } from '../auth/AuthContext.tsx'
import type { AuditLog, ParkingTransaction } from '../../api/domain.ts'
import { Alert } from '../../components/ui/Alert.tsx'
import { Skeleton } from '../../components/ui/Skeleton.tsx'
import {
  formatAuditAction,
  formatParkingSource,
  formatVehicleType,
  getConfidenceTone,
  getParkingStatusMeta,
  shortUuid,
} from '../../lib/detailLabels.ts'

function sanitize(obj: unknown): unknown {
  if (!obj || typeof obj !== 'object') return obj
  const o = obj as Record<string, unknown>
  const out: Record<string, unknown> = { ...o }
  for (const k of [
    'password',
    'password_hash',
    'hash',
    'jwt',
    'access_token',
    'secret',
    'token',
  ]) {
    if (k in out) out[k] = '[REDACTED]'
  }
  return out
}

export function ParkingDetailPage() {
  const { user } = useAuth()
  const { id } = useParams()
  const mayReadAudit = can(user, 'audit.read')
  const mayReadOperations = can(user, 'transactions.operations.read')
  const mayReadDetections = can(user, 'detections.read')

  const [txState, setTxState] = useState<{ id: string; tx: ParkingTransaction | null; err: string | null } | null>(null)
  const [auditState, setAuditState] = useState<{ id: string; rows: AuditLog[] | null; err: string | null } | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [expandedAudit, setExpandedAudit] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (!id) return
    let active = true
    parkingTransactionsApi
      .get(id)
      .then((transaction) => { if (active) setTxState({ id, tx: transaction, err: null }) })
      .catch((e: unknown) => {
        if (active) setTxState({ id, tx: null, err: e instanceof Error ? e.message : translate('Không tải được chi tiết.') })
      })
    return () => { active = false }
  }, [id])

  useEffect(() => {
    if (!id || !mayReadAudit) return
    let active = true
    auditApi
      .list({ resource_id: id, limit: 100 })
      .then((rows) => { if (active) setAuditState({ id, rows, err: null }) })
      .catch((error: unknown) => {
        if (active) setAuditState({ id, rows: null, err: error instanceof Error ? error.message : translate('Không tải được vết kiểm toán.') })
      })
    return () => { active = false }
  }, [id, mayReadAudit])

  const loading = Boolean(id) && (!txState || txState.id !== id)
  const tx = txState && txState.id === id ? txState.tx : null
  const err = txState && txState.id === id ? txState.err : null
  const audit = auditState && auditState.id === id ? auditState.rows : null
  const auditError = auditState && auditState.id === id ? auditState.err : null

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      // Fallback still provides feedback in non-HTTPS/test contexts
    }
    setCopiedKey(key)
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600)
  }

  const toggleAuditRow = (auditId: string) => {
    setExpandedAudit((prev) => ({ ...prev, [auditId]: !prev[auditId] }))
  }

  if (loading) return <Skeleton lines={6} />
  if (err) return <Alert variant="error">{err}</Alert>
  if (!tx) {
    return (
      <Alert variant="info">
        {translate('Không tìm thấy giao dịch.')}
      </Alert>
    )
  }

  const identifier = tx.license_plate || tx.ticket_code || '—'
  const statusMeta = getParkingStatusMeta(tx.status)
  const feeDisplay = tx.fee != null
    ? `${Number(tx.fee).toLocaleString('vi-VN')} ₫`
    : translate('Chưa ghi nhận')
  const confidencePct = tx.confidence != null ? Math.round(tx.confidence * 100) : null
  const confidenceTone = tx.confidence != null ? getConfidenceTone(tx.confidence) : 'emerald'
  const auditColCount = mayReadOperations ? 6 : 4

  return (
    <div className="dt-page">
      <header className="dt-hero">
        <div className="dt-hero-copy">
          <h2 className="dt-hero-plate">{identifier}</h2>
          <p className="dt-hero-meta">
            <span>{new Date(tx.check_in_time).toLocaleString('vi-VN')}</span>
            {mayReadOperations && (tx.lane_name || tx.lane_id) ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{tx.lane_name ?? tx.lane_id}</span>
              </>
            ) : null}
            {tx.vehicle_type ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatVehicleType(tx.vehicle_type)}</span>
              </>
            ) : null}
            {mayReadOperations && tx.source ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatParkingSource(tx.source)}</span>
              </>
            ) : null}
          </p>
        </div>

        <div className="dt-hero-actions">
          <div className="dt-hero-fee">
            <span>{translate('Phí gửi xe')}</span>
            <strong>{feeDisplay}</strong>
          </div>
          <span className={`dt-hero-badge dt-hero-badge--${statusMeta.tone}`}>
            <span className="dt-badge-dot" aria-hidden="true" />
            {statusMeta.label}
          </span>
          {mayReadOperations && (
            <span className={`dt-hero-badge ${tx.is_manual_override ? 'dt-hero-badge--amber' : 'dt-hero-badge--sky'}`}>
              {tx.is_manual_override ? translate('Sửa tay') : 'AI'}
            </span>
          )}
          {tx.detection_id && mayReadDetections ? (
            <Link to={`/detections/${tx.detection_id}`} className="btn btn-sm dt-hero-secondary">
              {translate('Xem nhận diện')}
            </Link>
          ) : null}
          <Link to="/parking" className="btn btn-sm dt-back-btn">
            <span aria-hidden="true">←</span> {translate('Quay lại')}
          </Link>
        </div>
      </header>

      <section className="dt-payment-strip" aria-label={translate('Tóm tắt thanh toán và thời gian gửi')}>
        <div className="dt-metric-tile">
          <span className="dt-metric-label">{translate('Giờ vào')}</span>
          <strong className="dt-metric-value dt-num">{new Date(tx.check_in_time).toLocaleString('vi-VN')}</strong>
        </div>
        <div className="dt-metric-tile">
          <span className="dt-metric-label">{translate('Giờ ra')}</span>
          <strong className="dt-metric-value dt-num">
            {tx.exit_time ? new Date(tx.exit_time).toLocaleString('vi-VN') : translate('Đang trong bãi')}
          </strong>
        </div>
        <div className="dt-metric-tile">
          <span className="dt-metric-label">{translate('Trạng thái')}</span>
          <div className="dt-metric-badge">
            <span className={`hx-badge hx-badge--${statusMeta.tone}`}>
              <span className="hx-badge-dot" aria-hidden="true" />
              {statusMeta.label}
            </span>
          </div>
        </div>
        <div className="dt-metric-tile dt-metric-tile--fee">
          <span className="dt-metric-label">{translate('Phí gửi xe')}</span>
          <strong className="dt-metric-value dt-metric-fee dt-num">{feeDisplay}</strong>
        </div>
      </section>

      <div className={mayReadOperations ? 'dt-grid-2' : 'dt-grid-1'}>
        <section className="dt-card">
          <h3 className="dt-card-kicker">
            {translate(mayReadOperations ? 'BIỂN SỐ & NGUỒN' : 'THÔNG TIN LƯỢT XE')}
          </h3>
          <ul className="dt-kv-list">
            <li className="dt-kv-row">
              <span>{!tx.license_plate && tx.ticket_code ? translate('Mã vé') : translate('Biển số chính thức')}</span>
              <span className="hx-plate">{identifier}</span>
            </li>
            <li className="dt-kv-row">
              <span>{translate('Loại xe')}</span>
              <strong>{formatVehicleType(tx.vehicle_type)}</strong>
            </li>
            {mayReadOperations && (
              <>
                <li className="dt-kv-row">
                  <span>{translate('Biển số AI đọc')}</span>
                  <span className="data-mono">{tx.original_ai_plate ?? '—'}</span>
                </li>
                <li className="dt-kv-row">
                  <span>{translate('Biển số chuẩn hóa')}</span>
                  <span className="data-mono">{tx.normalized_plate ?? '—'}</span>
                </li>
                <li className="dt-kv-row">
                  <span>{translate('Độ tin cậy')}</span>
                  {confidencePct != null ? (
                    <div className="dt-conf-wrap">
                      <span className="dt-conf-bar" aria-hidden="true">
                        <span
                          className={`dt-conf-fill dt-conf-fill--${confidenceTone}`}
                          style={{ width: `${Math.min(100, Math.max(0, confidencePct))}%` }}
                        />
                      </span>
                      <span className={`hx-badge hx-badge--${confidenceTone}`}>{confidencePct}%</span>
                    </div>
                  ) : (
                    <span>—</span>
                  )}
                </li>
                <li className="dt-kv-row">
                  <span>{translate('Sửa tay')}</span>
                  <span className={`hx-badge ${tx.is_manual_override ? 'hx-badge--amber' : 'hx-badge--slate'}`}>
                    {translate(tx.is_manual_override ? 'Có' : 'Không')}
                  </span>
                </li>
              </>
            )}
          </ul>
        </section>

        {mayReadOperations && (
          <section className="dt-card">
            <h3 className="dt-card-kicker">{translate('VẬN HÀNH')}</h3>
            <ul className="dt-kv-list">
              <li className="dt-kv-row">
                <span>{translate('Làn xe')}</span>
                <strong>{tx.lane_name ?? tx.lane_id ?? '—'}</strong>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Mã làn')}</span>
                {tx.lane_id ? (
                  <div className="dt-copy-wrap">
                    <code className="dt-uuid" title={tx.lane_id}>{shortUuid(tx.lane_id)}</code>
                    <button
                      type="button"
                      className={`dt-copy-btn${copiedKey === 'lane-id' ? ' is-copied' : ''}`}
                      onClick={() => void copyText('lane-id', tx.lane_id!)}
                    >
                      {copiedKey === 'lane-id' ? translate('Đã sao chép') : translate('Sao chép')}
                    </button>
                  </div>
                ) : (
                  <span>—</span>
                )}
              </li>
              <li className="dt-kv-row">
                <span>{translate('Nhân viên')}</span>
                <span>{tx.check_in_operator_name ?? '—'}</span>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Mã giao dịch')}</span>
                <div className="dt-copy-wrap">
                  <code className="dt-uuid" title={tx.id}>{shortUuid(tx.id)}</code>
                  <button
                    type="button"
                    className={`dt-copy-btn${copiedKey === 'tx-id' ? ' is-copied' : ''}`}
                    onClick={() => void copyText('tx-id', tx.id)}
                  >
                    {copiedKey === 'tx-id' ? translate('Đã sao chép') : translate('Sao chép')}
                  </button>
                </div>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Bản ghi nhận diện')}</span>
                {tx.detection_id && mayReadDetections ? (
                  <Link to={`/detections/${tx.detection_id}`} className="dt-inline-link" title={tx.detection_id}>
                    {shortUuid(tx.detection_id)} <span aria-hidden="true">→</span>
                  </Link>
                ) : (
                  <span className="data-mono">{tx.detection_id ? shortUuid(tx.detection_id) : '—'}</span>
                )}
              </li>
            </ul>

            {tx.notes ? (
              <div className="dt-note-box">
                <span className="dt-note-label">{translate('Ghi chú')}</span>
                <p className="dt-note-text">{tx.notes}</p>
              </div>
            ) : null}
          </section>
        )}
      </div>

      {mayReadAudit ? (
        <section className="dt-audit-card">
          <div className="dt-audit-head">
            <div>
              <h3 className="dt-card-kicker">{translate(mayReadOperations ? 'NHẬT KÝ GIAO DỊCH' : 'NHẬT KÝ TÀI CHÍNH')}</h3>
              <p className="dt-section-sub">
                {translate('Vết kiểm toán liên kết theo mã giao dịch:')}{' '}
                <code className="dt-uuid" title={tx.id}>{shortUuid(tx.id)}</code>
              </p>
            </div>
            {audit && (
              <span className={`hx-badge ${audit.length ? 'hx-badge--sky' : 'hx-badge--slate'}`}>
                {audit.length} {translate('bản ghi')}
              </span>
            )}
          </div>

          {auditError ? (
            <div className="dt-audit-empty"><Alert variant="error">{auditError}</Alert></div>
          ) : audit === null ? (
            <div className="dt-audit-empty"><Skeleton lines={3} /></div>
          ) : audit.length === 0 ? (
            <div className="dt-audit-empty">
              <p className="muted">{translate('Chưa có nhật ký kiểm toán cho giao dịch này.')}</p>
            </div>
          ) : (
            <div className="table-wrap hx-table-wrap">
              <table className="table hx-table dt-audit-table">
                <thead>
                  <tr>
                    <th>{translate('Thời gian')}</th>
                    {mayReadOperations && <th>{translate('Người thực hiện')}</th>}
                    <th>{translate('Hành động')}</th>
                    {mayReadOperations && <th>{translate('Nguồn')}</th>}
                    <th>{translate('Mã liên kết')}</th>
                    <th className="is-right">{translate('Chi tiết')}</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((r) => {
                    const isOpen = Boolean(expandedAudit[r.id])
                    return (
                      <Fragment key={r.id}>
                        <tr className={isOpen ? 'dt-audit-row-open' : undefined}>
                          <td className="hx-time">
                            {new Date(r.time).toLocaleString('vi-VN')}
                          </td>
                          {mayReadOperations && (
                            <td><strong>{r.actor ?? '—'}</strong></td>
                          )}
                          <td>
                            <span className="hx-badge hx-badge--emerald">{formatAuditAction(r.action)}</span>
                          </td>
                          {mayReadOperations && (
                            <td className="hx-source">{formatParkingSource(r.source)}</td>
                          )}
                          <td>
                            <code className="dt-uuid" title={r.correlation_id ?? undefined}>
                              {r.correlation_id ? shortUuid(r.correlation_id) : '—'}
                            </code>
                          </td>
                          <td className="hx-action-cell">
                            <button
                              type="button"
                              className={`dt-audit-toggle${isOpen ? ' is-open' : ''}`}
                              aria-expanded={isOpen}
                              onClick={() => toggleAuditRow(r.id)}
                            >
                              {isOpen ? translate('Thu gọn ▴') : translate('Xem dữ liệu ▾')}
                            </button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="dt-audit-expand-row">
                            <td colSpan={auditColCount}>
                              <div className="dt-json-grid">
                                <div className="dt-json-col">
                                  <div className="dt-json-label">{translate('Trước (Before)')}</div>
                                  <pre className="code-block dt-code-block">
                                    {JSON.stringify(sanitize(r.before), null, 2) ?? '—'}
                                  </pre>
                                </div>
                                <div className="dt-json-col">
                                  <div className="dt-json-label">{translate('Sau (After)')}</div>
                                  <pre className="code-block dt-code-block">
                                    {JSON.stringify(sanitize(r.after), null, 2) ?? '—'}
                                  </pre>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </div>
  )
}
