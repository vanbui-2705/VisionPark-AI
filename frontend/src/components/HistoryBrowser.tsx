import { t as translate } from "../lib/i18n"
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiClient } from '../api/client'
import { mapDetection } from '../api/services'
import type { DetectionResponse } from '../api/services'
import type { Detection, ParkingTransaction } from '../api/domain'
import { lanesApi } from '../api/lanesApi'
import type { Lane } from '../api/types'
import { Alert } from './ui/Alert'
import { EmptyState } from './ui/EmptyState'
import { can } from '../lib/permissions.ts'
import { useAuth } from '../modules/auth/AuthContext.tsx'

type Page<T> = { items: T[]; total: number }
type BadgeTone = 'emerald' | 'indigo' | 'amber' | 'sky' | 'slate' | 'danger'
type StatusMeta = { label: string; tone: BadgeTone }
type DatePreset = 'today' | '7d' | 'month'

const DETECTION_STATUS_META: Record<string, StatusMeta> = {
  CONFIRMED: { label: 'Đã xác nhận', tone: 'emerald' },
  CORRECTED: { label: 'Đã sửa tay', tone: 'indigo' },
  NEEDS_CONFIRMATION: { label: 'Cần xác nhận', tone: 'amber' },
  DETECTED: { label: 'Đã nhận diện', tone: 'sky' },
  NO_PLATE: { label: 'Không có biển', tone: 'slate' },
  REJECTED: { label: 'Từ chối', tone: 'danger' },
  ERROR: { label: 'Lỗi', tone: 'danger' },
}

const PARKING_STATUS_META: Record<string, StatusMeta> = {
  COMPLETED: { label: 'Hoàn tất', tone: 'emerald' },
  EXITED: { label: 'Hoàn tất', tone: 'emerald' },
  PAID: { label: 'Đã thanh toán', tone: 'emerald' },
  PARKED: { label: 'Đang đỗ', tone: 'sky' },
  ACTIVE: { label: 'Đang đỗ', tone: 'sky' },
  PAYMENT_PENDING: { label: 'Chờ thanh toán', tone: 'amber' },
  CANCELLED: { label: 'Đã hủy', tone: 'danger' },
  EXCEPTION: { label: 'Ngoại lệ', tone: 'danger' },
}

const INPUT_KIND_LABEL: Record<string, string> = {
  IMAGE_UPLOAD: 'Tải ảnh lên',
  VIDEO_FRAME: 'Video MP4',
  VIDEO_MP4: 'Video MP4',
  VIDEO: 'Video MP4',
  WEBCAM: 'Camera trực tiếp',
  CAMERA: 'Camera trực tiếp',
  RTSP: 'Luồng RTSP',
  FILE_UPLOAD: 'Tải tệp lên',
}

const PARKING_SOURCE_LABEL: Record<string, string> = {
  AI_ACCEPTED: 'AI tự duyệt',
  OPERATOR_CORRECTED: 'AI (đã sửa)',
  AI_CORRECTED: 'AI (đã sửa)',
  MANUAL_ENTRY: 'Nhập thủ công',
  STATION_AUTO: 'Tự động (Station)',
  OPERATOR_MANUAL: 'Thủ công (Operator)',
}

const VEHICLE_TYPE_LABEL: Record<string, string> = {
  CAR: 'Ô tô',
  MOTORBIKE: 'Xe máy',
  BICYCLE: 'Xe đạp',
}

function getStatusMeta(kind: 'detections' | 'parking', status: string): StatusMeta {
  const map = kind === 'detections' ? DETECTION_STATUS_META : PARKING_STATUS_META
  return map[status] ?? { label: status, tone: 'slate' }
}

function formatInputKind(value?: string | null): string {
  if (!value) return translate('Không xác định')
  return INPUT_KIND_LABEL[value] ?? value
}

function formatParkingSource(value?: string | null): string {
  if (!value) return '—'
  return PARKING_SOURCE_LABEL[value] ?? value
}

function formatVehicleType(value?: string | null): string {
  if (!value) return '—'
  return VEHICLE_TYPE_LABEL[value] ?? value
}

function formatLocalDate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function getDateRange(preset: DatePreset): { from: string; to: string } {
  const now = new Date()
  const to = formatLocalDate(now)
  if (preset === 'today') return { from: to, to }
  if (preset === '7d') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)
    return { from: formatLocalDate(start), to }
  }
  const start = new Date(now.getFullYear(), now.getMonth(), 1)
  return { from: formatLocalDate(start), to }
}

export function HistoryBrowser({ kind }: { kind: 'detections' | 'parking' }) {
  const { user } = useAuth()
  const showOperations = kind === 'detections' || can(user, 'transactions.operations.read')
  const mayReadLanes = can(user, 'lanes.read')
  const showLaneFilter = showOperations && mayReadLanes
  const [rows, setRows] = useState<(Detection | ParkingTransaction)[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [lane, setLane] = useState('')
  const [direction, setDirection] = useState('')
  const [inputKind, setInputKind] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [min, setMin] = useState('')
  const [max, setMax] = useState('')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [lanes, setLanes] = useState<Lane[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    if (!mayReadLanes || !showOperations) return
    let active = true
    lanesApi.getActiveLanes().then((items) => { if (active) setLanes(items) }).catch(() => undefined)
    return () => { active = false }
  }, [mayReadLanes, showOperations])

  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => {
      setLoading(true); setError('')
      const params = {
        paginated: true,
        limit: 20,
        page,
        skip: page * 20,
        q,
        status,
        lane_id: showOperations ? lane : undefined,
        direction: kind === 'detections' ? direction : undefined,
        input_kind: kind === 'detections' ? inputKind : undefined,
        from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
        to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
        min_confidence: min ? Number(min) / 100 : undefined,
        max_confidence: max ? Number(max) / 100 : undefined,
      }
      const url = kind === 'detections' ? '/api/v1/alpr/detections' : '/api/v1/parking/transactions'
      apiClient.get<Page<DetectionResponse | ParkingTransaction>>(url, { params }).then(data => {
        if (!alive) return
        setRows(kind === 'detections' ? data.items.map(row => mapDetection(row as DetectionResponse)) : data.items as ParkingTransaction[])
        setTotal(data.total)
      }).catch(e => { if (alive) setError(e instanceof Error ? e.message : translate("Không tải được lịch sử.")) })
        .finally(() => { if (alive) setLoading(false) })
    }, 200)
    return () => { alive = false; clearTimeout(timer) }
  }, [kind, page, q, status, lane, direction, inputKind, from, to, min, max, refresh, showOperations])

  const statuses = kind === 'detections'
    ? ['DETECTED', 'NEEDS_CONFIRMATION', 'CONFIRMED', 'CORRECTED', 'NO_PLATE']
    : ['PARKED', 'COMPLETED', 'CANCELLED']
  const identifierLabel = translate(kind === 'parking' ? 'Biển số / Mã vé' : 'Biển số')
  const filter = (setter: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setter(e.target.value)
    setPage(0)
  }

  const advancedActiveCount = kind === 'detections'
    ? [direction, inputKind, min, max].filter(Boolean).length
    : 0
  const hasActiveFilters = Boolean(q || status || lane || from || to || advancedActiveCount > 0)

  const clearFilters = () => {
    setQ('')
    setLane('')
    setStatus('')
    setFrom('')
    setTo('')
    setDirection('')
    setInputKind('')
    setMin('')
    setMax('')
    setPage(0)
  }

  const applyDatePreset = (preset: DatePreset) => {
    const range = getDateRange(preset)
    if (from === range.from && to === range.to) {
      setFrom('')
      setTo('')
    } else {
      setFrom(range.from)
      setTo(range.to)
    }
    setPage(0)
  }

  const isPresetActive = (preset: DatePreset) => {
    const range = getDateRange(preset)
    return from === range.from && to === range.to
  }

  const totalPages = Math.max(1, Math.ceil(total / 20))

  return (
    <section className={`hx-page ${kind === 'detections' ? 'detections-page' : 'parking-page'}`}>
      <header className="hx-hero">
        <div className="hx-hero-copy">
          <h2>{kind === 'detections' ? translate("Lịch sử nhận diện") : translate("Lịch sử đỗ xe")}</h2>
          <p>{kind === 'detections'
            ? translate("Tra cứu bản ghi nhận diện ALPR theo biển số, làn xe và trạng thái.")
            : translate("Tra cứu giao dịch theo biển số, mã vé và thời gian.")}</p>
        </div>
        <div className="hx-hero-actions">
          <div className="hx-hero-total" aria-live="polite">
            <strong>{total.toLocaleString('vi-VN')}</strong>
            <span>{kind === 'detections' ? translate("bản ghi") : translate("lượt đỗ")}</span>
          </div>
          <button
            type="button"
            className="btn btn-sm hx-refresh-btn"
            disabled={loading}
            onClick={() => setRefresh(v => v + 1)}
          >
            {loading ? translate("Đang tải…") : translate("Làm mới")}
          </button>
        </div>
      </header>

      <div className="hx-filter-card">
        <div className={`hx-filter-primary${showLaneFilter ? '' : ' hx-filter-primary--4'}`}>
          <label className="field hx-field">
            <span>{identifierLabel}</span>
            <input
              value={q}
              onChange={filter(setQ)}
              placeholder={kind === 'parking' ? 'VD: 29A12345 hoặc BIKE-001' : 'VD: 29A12345'}
            />
          </label>
          {showLaneFilter && (
            <label className="field hx-field">
              <span>{translate("Làn")}</span>
              <select value={lane} onChange={filter(setLane)}>
                <option value="">{translate("Tất cả")}</option>
                {lanes.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </label>
          )}
          <label className="field hx-field">
            <span>{translate("Trạng thái")}</span>
            <select value={status} onChange={filter(setStatus)}>
              <option value="">{translate("Tất cả")}</option>
              {statuses.map(s => (
                <option key={s} value={s}>{getStatusMeta(kind, s).label}</option>
              ))}
            </select>
          </label>
          <label className="field hx-field">
            <span>{translate("Từ ngày")}</span>
            <input type="date" value={from} onChange={filter(setFrom)} />
          </label>
          <label className="field hx-field">
            <span>{translate("Đến ngày")}</span>
            <input type="date" value={to} onChange={filter(setTo)} />
          </label>
        </div>

        <div className="hx-filter-bar">
          <div className="hx-quick-chips" role="group" aria-label={translate("Chọn nhanh khoảng ngày")}>
            <span className="hx-chips-label">{translate("Nhanh:")}</span>
            <button
              type="button"
              className={`hx-chip${isPresetActive('today') ? ' is-active' : ''}`}
              aria-pressed={isPresetActive('today')}
              onClick={() => applyDatePreset('today')}
            >
              {translate("Hôm nay")}
            </button>
            <button
              type="button"
              className={`hx-chip${isPresetActive('7d') ? ' is-active' : ''}`}
              aria-pressed={isPresetActive('7d')}
              onClick={() => applyDatePreset('7d')}
            >
              {translate("7 ngày qua")}
            </button>
            <button
              type="button"
              className={`hx-chip${isPresetActive('month') ? ' is-active' : ''}`}
              aria-pressed={isPresetActive('month')}
              onClick={() => applyDatePreset('month')}
            >
              {translate("Tháng này")}
            </button>
          </div>

          <div className="hx-filter-actions">
            {kind === 'detections' && (
              <button
                type="button"
                className={`hx-toggle-advanced${showAdvanced ? ' is-open' : ''}`}
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced(v => !v)}
              >
                <span>{translate("Bộ lọc nâng cao")}</span>
                {advancedActiveCount > 0 && (
                  <span className="hx-filter-count" aria-label={`${advancedActiveCount} bộ lọc nâng cao đang áp dụng`}>
                    {advancedActiveCount}
                  </span>
                )}
                <span className="hx-chevron" aria-hidden="true">{showAdvanced ? '▴' : '▾'}</span>
              </button>
            )}
            {hasActiveFilters && (
              <button type="button" className="hx-clear-btn" onClick={clearFilters}>
                {translate("Xóa bộ lọc")}
              </button>
            )}
          </div>
        </div>

        {kind === 'detections' && showAdvanced && (
          <div className="hx-filter-advanced">
            <label className="field hx-field">
              <span>{translate("Hướng")}</span>
              <select value={direction} onChange={filter(setDirection)}>
                <option value="">{translate("Tất cả")}</option>
                <option value="IN">{translate("Làn vào (IN)")}</option>
                <option value="OUT">{translate("Làn ra (OUT)")}</option>
              </select>
            </label>
            <label className="field hx-field">
              <span>{translate("Đầu vào")}</span>
              <select value={inputKind} onChange={filter(setInputKind)}>
                <option value="">{translate("Tất cả")}</option>
                <option value="IMAGE_UPLOAD">{translate("Tải ảnh lên")}</option>
                <option value="VIDEO_FRAME">Video MP4</option>
              </select>
            </label>
            <label className="field hx-field">
              <span>{translate("Độ tin cậy từ (%)")}</span>
              <input type="number" min="0" max="100" placeholder="0" value={min} onChange={filter(setMin)} />
            </label>
            <label className="field hx-field">
              <span>{translate("Độ tin cậy đến (%)")}</span>
              <input type="number" min="0" max="100" placeholder="100" value={max} onChange={filter(setMax)} />
            </label>
          </div>
        )}
      </div>

      {error && <Alert variant="error">{error}</Alert>}

      <div className="hx-table-card">
        {loading && <div role="status" className="hx-loading-bar">{translate("Đang tải dữ liệu…")}</div>}
        <div className="table-wrap hx-table-wrap">
          <table className="table hx-table">
            <thead>
              <tr>
                <th>{identifierLabel}</th>
                <th>{translate(showOperations ? 'Làn' : 'Loại xe')}</th>
                <th>{translate("Trạng thái")}</th>
                <th>{translate(showOperations ? 'Nguồn / đầu vào' : 'Phí gửi xe')}</th>
                <th className="is-right">{translate("Thời gian")}</th>
                <th className="hx-action-col" aria-label={translate("Thao tác")} />
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const detection = row as Detection
                const parking = row as ParkingTransaction
                const identifier = kind === 'detections'
                  ? detection.final_plate ?? detection.normalized_plate ?? translate("Không đọc được")
                  : parking.license_plate || parking.ticket_code || '—'
                const statusMeta = getStatusMeta(kind, row.status)
                const timestamp = kind === 'detections' ? detection.created_at : parking.check_in_time
                return (
                  <tr key={row.id}>
                    <td>
                      <span className={`hx-plate${identifier === translate("Không đọc được") ? ' is-muted' : ''}`}>
                        {identifier}
                      </span>
                    </td>
                    <td className="hx-lane">
                      {showOperations
                        ? row.lane_name ?? row.lane_id ?? '—'
                        : formatVehicleType(parking.vehicle_type)}
                    </td>
                    <td>
                      <span className={`hx-badge hx-badge--${statusMeta.tone}`}>
                        <span className="hx-badge-dot" aria-hidden="true" />
                        {statusMeta.label}
                      </span>
                    </td>
                    <td className={showOperations ? 'hx-source' : 'hx-fee'}>
                      {showOperations
                        ? kind === 'detections'
                          ? formatInputKind(detection.input_kind)
                          : formatParkingSource(parking.source)
                        : parking.fee == null ? '—' : `${parking.fee.toLocaleString('vi-VN')} ₫`}
                    </td>
                    <td className="hx-time is-right">
                      {new Date(timestamp).toLocaleString('vi-VN')}
                    </td>
                    <td className="hx-action-cell">
                      <Link
                        className="btn btn-sm hx-detail-btn"
                        to={kind === 'detections' ? `/detections/${row.id}` : `/parking/${row.id}`}
                      >
                        {translate("Chi tiết")} <span aria-hidden="true">→</span>
                      </Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {!loading && !rows.length && (
          <EmptyState
            title={hasActiveFilters ? translate("Không tìm thấy kết quả khớp bộ lọc") : translate("Chưa có dữ liệu lịch sử")}
            description={hasActiveFilters
              ? translate("Thử điều chỉnh điều kiện tìm kiếm hoặc xóa bộ lọc để xem toàn bộ bản ghi.")
              : translate("Các lượt nhận diện và giao dịch mới sẽ hiển thị tại đây.")}
            action={hasActiveFilters ? (
              <button type="button" className="btn btn-sm hx-empty-reset-btn" onClick={clearFilters}>
                {translate("Xóa bộ lọc")}
              </button>
            ) : undefined}
          />
        )}

        <div className="hx-pager">
          <span className="hx-pager-info">
            {translate("Trang")} {page + 1} / {totalPages}
          </span>
          <div className="hx-pager-actions">
            <button type="button" className="btn btn-sm" disabled={page === 0 || loading} onClick={() => setPage(p => p - 1)}>
              {translate("Trước")}
            </button>
            <button type="button" className="btn btn-sm hx-btn-primary" disabled={(page + 1) * 20 >= total || loading} onClick={() => setPage(p => p + 1)}>
              {translate("Sau")}
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
