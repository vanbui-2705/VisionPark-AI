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
import { can } from '../lib/permissions.ts'
import { useAuth } from '../modules/auth/AuthContext.tsx'

type Page<T> = { items: T[]; total: number }
export function HistoryBrowser({ kind }: { kind: 'detections' | 'parking' }) {
  const { user } = useAuth()
  const showOperations = kind === 'detections' || can(user, 'transactions.operations.read')
  const mayReadLanes = can(user, 'lanes.read')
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
      const params = { paginated: true, limit: 20, page, skip: page * 20, q, status, lane_id: showOperations ? lane : undefined,
        direction: kind === 'detections' ? direction : undefined, input_kind: kind === 'detections' ? inputKind : undefined,
        from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
        to: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
        min_confidence: min ? Number(min) / 100 : undefined, max_confidence: max ? Number(max) / 100 : undefined }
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
  const statuses = kind === 'detections' ? ['DETECTED', 'NEEDS_CONFIRMATION', 'CONFIRMED', 'CORRECTED', 'NO_PLATE'] : ['PARKED', 'COMPLETED', 'CANCELLED']
  const identifierLabel = translate(kind === 'parking' ? 'Biển số / Mã vé' : 'Biển số')
  const filter = (setter: (value: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setter(e.target.value); setPage(0) }
  return (
    <section className={`data-page ${kind === 'detections' ? 'detections-page' : 'parking-page'}`}>
      <div className={`data-hero data-hero--forest ${kind === 'detections' ? 'detection-hero' : 'parking-hero'}`}>
        <div className="data-hero-copy">
          <span className="data-kicker">{kind === 'detections' ? 'ALPR · VISIONPARK' : 'OPERATIONS · VISIONPARK'}</span>
          <h2>{kind === 'detections' ? translate("Lịch sử nhận diện") : translate("Lịch sử đỗ xe")}</h2>
          <p>{kind === 'detections' ? translate("Tra cứu lịch sử nhận diện ALPR theo biển số, làn và trạng thái.") : translate("Tra cứu giao dịch theo biển số, mã vé và thời gian.")}</p>
        </div>
        <div className="data-hero-stat">
          <strong>{total}</strong>
          <span>{translate("kết quả từ database")}</span>
        </div>
      </div>

      <div className={`data-filter-card ${kind === 'detections' ? 'detection-filter-card' : 'parking-filter-card'}`}>
        <div className="parking-filter-head">
          <span className="data-section-kicker">{translate("Bộ lọc dữ liệu")}</span>
          <button type="button" className="btn btn-sm" onClick={() => setRefresh(v => v + 1)}>{translate("Làm mới")}</button>
        </div>
        <div className={`data-filter-grid ${kind === 'parking' ? 'parking-filter-grid' : ''}`}>
          <label className="field"><span>{identifierLabel}</span><input value={q} onChange={filter(setQ)} placeholder={kind === 'parking' ? 'VD: 29A12345 hoặc BIKE-001' : 'VD: 29A12345'} /></label>
          {showOperations && mayReadLanes && <label className="field"><span>{translate("Làn")}</span><select value={lane} onChange={filter(setLane)}><option value="">{translate("Tất cả")}</option>{lanes.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
          <label className="field"><span>{translate("Trạng thái")}</span><select value={status} onChange={filter(setStatus)}><option value="">{translate("Tất cả")}</option>{statuses.map(s => <option key={s}>{s}</option>)}</select></label>
          <label className="field"><span>{translate("Từ ngày")}</span><input type="date" value={from} onChange={filter(setFrom)} /></label>
          <label className="field"><span>{translate("Đến ngày")}</span><input type="date" value={to} onChange={filter(setTo)} /></label>
          {kind === 'detections' && <>
            <label className="field"><span>{translate("Hướng")}</span><select value={direction} onChange={filter(setDirection)}><option value="">{translate("Tất cả")}</option><option>IN</option><option>OUT</option></select></label>
            <label className="field"><span>{translate("Đầu vào")}</span><select value={inputKind} onChange={filter(setInputKind)}><option value="">{translate("Tất cả")}</option><option value="IMAGE_UPLOAD">{translate("Ảnh")}</option><option value="VIDEO_FRAME">Video</option></select></label>
            <label className="field"><span>Confidence min %</span><input type="number" min="0" max="100" value={min} onChange={filter(setMin)} /></label>
            <label className="field"><span>Confidence max %</span><input type="number" min="0" max="100" value={max} onChange={filter(setMax)} /></label>
          </>}
        </div>
      </div>

      {error && <Alert variant="error">{error}</Alert>}
      {loading && <p role="status" className="muted">{translate("Đang tải…")}</p>}

      <div className={`data-table-card ${kind === 'detections' ? 'detection-table-card' : 'parking-table-card'}`}>
        <div className="table-wrap data-table-wrap">
          <table className="table data-table">
            <thead>
              <tr>
                <th>{identifierLabel}</th>
                <th>{translate(showOperations ? 'Làn' : 'Loại xe')}</th>
                <th>{translate("Trạng thái")}</th>
                <th>{translate(showOperations ? 'Nguồn / đầu vào' : 'Phí gửi xe')}</th>
                <th>{translate("Thời gian")}</th>
                <th className="parking-action-col" />
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const detection = row as Detection
                const parking = row as ParkingTransaction
                const identifier = kind === 'detections'
                  ? detection.final_plate ?? detection.normalized_plate ?? translate("Không đọc được")
                  : parking.license_plate || parking.ticket_code || '—'
                return (
                  <tr key={row.id}>
                    <td><span className="data-plate">{identifier}</span></td>
                    <td className="data-lane">{showOperations ? row.lane_name ?? row.lane_id : parking.vehicle_type ?? '—'}</td>
                    <td><span className={`badge ${row.status === 'PARKED' || row.status === 'CONFIRMED' || row.status === 'CORRECTED' ? 'badge-success' : row.status === 'NEEDS_CONFIRMATION' ? 'badge-warning' : 'badge-muted'}`}>{row.status}</span></td>
                    <td>{showOperations
                      ? kind === 'detections' ? detection.input_kind ?? 'Unknown' : parking.source
                      : parking.fee == null ? '—' : `${parking.fee.toLocaleString('vi-VN')} ₫`}</td>
                    <td className="data-time">{new Date(kind === 'detections' ? detection.created_at : parking.check_in_time).toLocaleString()}</td>
                    <td><Link className="btn btn-sm parking-detail-link" to={kind === 'detections' ? `/detections/${row.id}` : `/parking/${row.id}`}>{translate("Chi tiết")} <span aria-hidden="true">→</span></Link></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!loading && !rows.length && <div className="empty"><p>{translate("Không có kết quả phù hợp.")}</p></div>}
        <div className="data-pager parking-pager">
          <span>Trang {page + 1} / {Math.max(1, Math.ceil(total / 20))}</span>
          <div className="data-pager-actions">
            <button type="button" className="btn btn-sm" disabled={page === 0 || loading} onClick={() => setPage(p => p - 1)}>{translate("Trước")}</button>
            <button type="button" className="btn btn-sm btn-primary" disabled={(page + 1) * 20 >= total || loading} onClick={() => setPage(p => p + 1)}>Sau</button>
          </div>
        </div>
      </div>
    </section>
  )
}
