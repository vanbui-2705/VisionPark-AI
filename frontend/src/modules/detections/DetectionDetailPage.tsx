import { t as translate } from '../../lib/i18n'
import { DetectionImage } from '../../components/DetectionImage.tsx'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { detectionsApi, auditApi } from '../../api/services.ts'
import { can } from '../../lib/permissions.ts'
import { useAuth } from '../auth/AuthContext.tsx'
import type { Detection, AuditLog } from '../../api/domain.ts'
import { Alert } from '../../components/ui/Alert.tsx'
import { Skeleton } from '../../components/ui/Skeleton.tsx'
import {
  formatAuditAction,
  formatDirection,
  getConfidenceTone,
  getDetectionStatusMeta,
  shortUuid,
} from '../../lib/detailLabels.ts'

type DetailTabKey = 'overview' | 'media' | 'audit' | 'raw'

export function DetectionDetailPage() {
  const { user } = useAuth()
  const mayReadAudit = can(user, 'audit.read')
  const mayReadRawData = can(user, 'alpr.read')
  const { id } = useParams()
  const [detState, setDetState] = useState<{ id: string; data: Detection | null; err: string | null } | null>(null)
  const [auditState, setAuditState] = useState<{ id: string; rows: AuditLog[] } | null>(null)
  const [tab, setTab] = useState<DetailTabKey>('overview')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState(false)

  useEffect(() => {
    if (!id) return
    let active = true
    detectionsApi
      .get(id)
      .then((data) => { if (active) setDetState({ id, data, err: null }) })
      .catch((e: unknown) => {
        if (active) setDetState({ id, data: null, err: e instanceof Error ? e.message : translate('Không tải được chi tiết.') })
      })
    if (mayReadAudit) {
      auditApi
        .list({ resource_id: id, limit: 100 })
        .then((rows) => { if (active) setAuditState({ id, rows }) })
        .catch(() => { if (active) setAuditState({ id, rows: [] }) })
    }
    return () => { active = false }
  }, [id, mayReadAudit])

  const loading = Boolean(id) && (!detState || detState.id !== id)
  const d = detState && detState.id === id ? detState.data : null
  const err = detState && detState.id === id ? detState.err : null
  const audit = auditState && auditState.id === id ? auditState.rows : []

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      // Fallback still provides feedback in non-HTTPS/test contexts
    }
    setCopiedKey(key)
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600)
  }

  if (loading) return <Skeleton lines={6} />
  if (err) return <Alert variant="error">{err}</Alert>
  if (!d) return <Alert variant="info">{translate('Không tìm thấy bản ghi nhận diện.')}</Alert>

  const plate = d.final_plate ?? d.normalized_plate ?? d.ai_plate ?? '—'
  const statusMeta = getDetectionStatusMeta(d.status)
  const confidencePct = d.confidence != null ? Math.round(d.confidence * 100) : null
  const confidenceTone = d.confidence != null ? getConfidenceTone(d.confidence) : 'emerald'

  const tabs: { key: DetailTabKey; label: string; visible: boolean }[] = [
    { key: 'overview', label: translate('Tổng quan'), visible: true },
    { key: 'media', label: translate('Hình ảnh'), visible: true },
    { key: 'audit', label: translate('Nhật ký'), visible: mayReadAudit },
    { key: 'raw', label: translate('Dữ liệu thô'), visible: mayReadRawData },
  ]

  return (
    <div className="dt-page">
      <header className="dt-hero">
        <div className="dt-hero-copy">
          <h2 className="dt-hero-plate">{plate}</h2>
          <p className="dt-hero-meta">
            <span>{new Date(d.created_at).toLocaleString('vi-VN')}</span>
            <span aria-hidden="true">·</span>
            <span>{d.lane_name ?? d.lane_id}</span>
            {d.direction ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{translate('Hướng')} {formatDirection(d.direction)}</span>
              </>
            ) : null}
          </p>
        </div>
        <div className="dt-hero-actions">
          <span className={`dt-hero-badge dt-hero-badge--${statusMeta.tone}`}>
            <span className="dt-badge-dot" aria-hidden="true" />
            {statusMeta.label}
          </span>
          <Link to="/detections" className="btn btn-sm dt-back-btn">
            <span aria-hidden="true">←</span> {translate('Quay lại')}
          </Link>
        </div>
      </header>

      <div className="dt-tabs" role="group" aria-label={translate('Mục chi tiết nhận diện')}>
        {tabs.filter((item) => item.visible).map((item) => (
          <button
            type="button"
            key={item.key}
            aria-pressed={tab === item.key}
            className={`dt-tab-btn${tab === item.key ? ' is-active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="dt-grid-3">
          <section className="dt-card">
            <h3 className="dt-card-kicker">{translate('KẾT QUẢ AI')}</h3>
            <ul className="dt-kv-list">
              <li className="dt-kv-row">
                <span>{translate('Biển số gốc')}</span>
                <strong className="data-mono">{d.ai_plate ?? '—'}</strong>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Biển số chuẩn hóa')}</span>
                <strong className="data-mono">{d.normalized_plate ?? '—'}</strong>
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
                <span>{translate('Thời gian xử lý')}</span>
                <span className="dt-num">{d.processing_ms != null ? `${d.processing_ms} ms` : '—'}</span>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Mô hình AI')}</span>
                <span>{d.model_version ?? '—'}</span>
              </li>
            </ul>
          </section>

          <section className="dt-card">
            <h3 className="dt-card-kicker">{translate('KẾT QUẢ CUỐI')}</h3>
            <ul className="dt-kv-list">
              <li className="dt-kv-row">
                <span>{translate('Biển số cuối cùng')}</span>
                <span className="hx-plate">{d.final_plate ?? d.normalized_plate ?? '—'}</span>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Trạng thái')}</span>
                <span className={`hx-badge hx-badge--${statusMeta.tone}`}>
                  <span className="hx-badge-dot" aria-hidden="true" />
                  {statusMeta.label}
                </span>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Người xác nhận')}</span>
                <span>{d.confirmed_by ?? '—'}</span>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Thời điểm xác nhận')}</span>
                <span className="dt-num">{d.confirmed_at ? new Date(d.confirmed_at).toLocaleString('vi-VN') : '—'}</span>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Nhân viên vận hành')}</span>
                <span>{d.operator ?? '—'}</span>
              </li>
            </ul>
          </section>

          <section className="dt-card">
            <h3 className="dt-card-kicker">{translate('THÔNG TIN BẢN GHI')}</h3>
            <ul className="dt-kv-list">
              <li className="dt-kv-row">
                <span>{translate('Mã bản ghi')}</span>
                <div className="dt-copy-wrap">
                  <code className="dt-uuid" title={d.id}>{shortUuid(d.id)}</code>
                  <button
                    type="button"
                    className={`dt-copy-btn${copiedKey === 'det-id' ? ' is-copied' : ''}`}
                    onClick={() => void copyText('det-id', d.id)}
                  >
                    {copiedKey === 'det-id' ? translate('Đã sao chép') : translate('Sao chép')}
                  </button>
                </div>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Làn xe')}</span>
                <strong>{d.lane_name ?? d.lane_id}</strong>
              </li>
              <li className="dt-kv-row">
                <span>{translate('Hướng')}</span>
                {d.direction ? (
                  <span className={`hx-badge ${d.direction === 'IN' ? 'hx-badge--emerald' : 'hx-badge--amber'}`}>
                    {formatDirection(d.direction)}
                  </span>
                ) : (
                  <span>—</span>
                )}
              </li>
              <li className="dt-kv-row">
                <span>{translate('Thời điểm tạo')}</span>
                <span className="dt-num">{new Date(d.created_at).toLocaleString('vi-VN')}</span>
              </li>
            </ul>
          </section>
        </div>
      )}

      {tab === 'media' && (
        <section className="dt-card dt-media-card">
          <div className="dt-section-head">
            <div>
              <h3 className="dt-card-kicker">{translate('KHUNG HÌNH GHI NHẬN')}</h3>
              <p className="dt-section-sub">{translate('Ảnh chụp từ camera kèm vùng nhận diện biển số (nếu có).')}</p>
            </div>
            {d.image_url ? (
              <button
                type="button"
                className="btn btn-sm dt-zoom-btn"
                onClick={() => setZoomed((v) => !v)}
              >
                {zoomed ? translate('Thu gọn ảnh') : translate('Phóng to ảnh')}
              </button>
            ) : null}
          </div>
          {d.image_url ? (
            <div className={`dt-media-stage${zoomed ? ' is-zoomed' : ''}`}>
              <DetectionImage src={d.image_url} bbox={d.bbox} />
            </div>
          ) : (
            <p className="muted">{translate('Không có ảnh ghi nhận cho bản ghi này.')}</p>
          )}
          {d.bbox ? (
            <p className="dt-bbox-note">
              {translate('Vùng biển số (BBox):')}{' '}
              <code>{`x=${d.bbox.x}, y=${d.bbox.y}, w=${d.bbox.w}, h=${d.bbox.h}`}</code>
            </p>
          ) : null}
        </section>
      )}

      {tab === 'audit' && mayReadAudit && (
        <section className="dt-audit-card">
          <div className="dt-audit-head">
            <div>
              <h3 className="dt-card-kicker">{translate('NHẬT KÝ BẢN GHI')}</h3>
              <p className="dt-section-sub">{translate('Lịch sử thao tác liên quan tới bản ghi nhận diện này.')}</p>
            </div>
            <span className="hx-badge hx-badge--sky">{audit.length} {translate('bản ghi')}</span>
          </div>
          {audit.length === 0 ? (
            <div className="dt-audit-empty">
              <p className="muted">{translate('Chưa có nhật ký nào cho bản ghi nhận diện này.')}</p>
            </div>
          ) : (
            <div className="table-wrap hx-table-wrap">
              <table className="table hx-table">
                <thead>
                  <tr>
                    <th>{translate('Thời gian')}</th>
                    <th>{translate('Người thực hiện')}</th>
                    <th>{translate('Hành động')}</th>
                    <th>{translate('Tài nguyên')}</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((a) => (
                    <tr key={a.id}>
                      <td className="hx-time">
                        {new Date((a as unknown as { time?: string }).time ?? 0).toLocaleString('vi-VN')}
                      </td>
                      <td><strong>{a.actor ?? '—'}</strong></td>
                      <td><span className="hx-badge hx-badge--slate">{formatAuditAction(a.action)}</span></td>
                      <td><code className="dt-uuid">{a.resource}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'raw' && mayReadRawData && (
        <section className="dt-card">
          <div className="dt-section-head">
            <div>
              <h3 className="dt-card-kicker">{translate('DỮ LIỆU THÔ (JSON)')}</h3>
              <p className="dt-section-sub">{translate('Phản hồi API nguyên bản phục vụ kiểm tra kỹ thuật.')}</p>
            </div>
            <button
              type="button"
              className={`dt-copy-btn${copiedKey === 'raw-json' ? ' is-copied' : ''}`}
              onClick={() => void copyText('raw-json', JSON.stringify(d, null, 2))}
            >
              {copiedKey === 'raw-json' ? translate('Đã sao chép') : translate('Sao chép JSON')}
            </button>
          </div>
          <pre className="code-block dt-code-block">{JSON.stringify(d, null, 2)}</pre>
        </section>
      )}
    </div>
  )
}
