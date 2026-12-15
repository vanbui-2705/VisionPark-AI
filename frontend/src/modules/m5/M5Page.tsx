import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { apiClient } from '../../api/client.ts'
import { Alert } from '../../components/ui/Alert.tsx'
import { Drawer } from '../../components/ui/Drawer.tsx'
import { can } from '../../lib/permissions.ts'
import { useAuth } from '../auth/AuthContext.tsx'

type Building = { id: string; name: string }
type Capacity = { physical_capacity: number; safe_capacity: number; nearly_full_threshold: number; full_threshold: number }
type LotSettings = { schema_version: 1; information: Record<string, unknown>; capacities: Record<string, Capacity>; [key: string]: unknown }
type SettingsResponse = { revision: number; settings: LotSettings }
type Summary = { building_id: string; lanes_total: number; lanes_active: number; parked: number; capacity: number | null; available: number | null; occupancy_status: string }
type Stat = { stat_date: string; vehicle_type: string; entries: number; exits: number; revenue: number | string; occupancy_peak?: number }
type Device = { code: string; name: string; device_type: string; status: string; last_heartbeat_at: string | null }
type Availability = { vehicle_type: string; occupied: number; safe_capacity: number; physical_capacity: number; available: number; available_for_visitor: number; status: string }
type CashReport = { entries: number; exits: number; cash_revenue_vnd: number }

const base = '/api/v1/m5'

const formatDateInput = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const todayLocal = () => formatDateInput(new Date())

const daysAgoLocal = (days: number) => {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return formatDateInput(d)
}

const monthStartLocal = () => {
  const d = new Date()
  return formatDateInput(new Date(d.getFullYear(), d.getMonth(), 1))
}

const VEHICLE_LABELS: Record<string, string> = {
  CAR: 'Ô tô',
  MOTORBIKE: 'Xe máy',
  BICYCLE: 'Xe đạp',
  ALL: 'Tất cả',
}

const VEHICLE_ORDER = ['CAR', 'MOTORBIKE', 'BICYCLE']

function formatVehicleType(type: string): string {
  return VEHICLE_LABELS[type.toUpperCase()] ?? type
}

const SHIFT_PRESETS = [
  { id: 'morning', label: 'Ca sáng', rangeLabel: '06:00 – 14:00', start: '06:00', end: '14:00' },
  { id: 'afternoon', label: 'Ca chiều', rangeLabel: '14:00 – 22:00', start: '14:00', end: '22:00' },
  { id: 'night', label: 'Ca đêm', rangeLabel: '22:00 – 06:00', start: '22:00', end: '06:00' },
] as const

function occupancyTone(pct: number | null): 'emerald' | 'amber' | 'red' {
  if (pct === null || pct < 75) return 'emerald'
  if (pct <= 90) return 'amber'
  return 'red'
}

export function M5Page() {
  const { user } = useAuth()
  const [buildings, setBuildings] = useState<Building[]>([])
  const [buildingId, setBuildingId] = useState('')
  const [start, setStart] = useState(todayLocal())
  const [end, setEnd] = useState(todayLocal())
  const [shiftStart, setShiftStart] = useState('06:00')
  const [shiftEnd, setShiftEnd] = useState('14:00')
  const [summary, setSummary] = useState<Summary | null>(null)
  const [stats, setStats] = useState<Stat[]>([])
  const [devices, setDevices] = useState<Device[]>([])
  const [alerts, setAlerts] = useState<Device[]>([])
  const [cashReport, setCashReport] = useState<CashReport | null>(null)
  const [availability, setAvailability] = useState<Availability[]>([])
  const [lot, setLot] = useState<SettingsResponse | null>(null)
  const [capacities, setCapacities] = useState<Record<string, Capacity> | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [capacityDrawerOpen, setCapacityDrawerOpen] = useState(false)
  const exportMenuRef = useRef<HTMLDivElement>(null)

  const mayReadOperations = can(user, 'operations.report.read')
  const mayManageBuildings = can(user, 'buildings.manage')
  const canConfigureCapacity = can(user, 'lot-settings.manage')

  useEffect(() => {
    if (!exportOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setExportOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExportOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [exportOpen])

  useEffect(() => {
    apiClient.get<Building[]>('/api/v1/buildings')
      .then(items => { setBuildings(items); if (items.length) setBuildingId(items[0].id) })
      .catch(e => setError(String(e)))
  }, [])

  useEffect(() => {
    if (!buildingId) return
    let active = true
    const load = async () => {
      try {
        const params = { building_id: buildingId }
        const [dailyStats, operations] = await Promise.all([
          apiClient.get<Stat[]>(`${base}/daily-stats`, { params: { ...params, start, end } }),
          mayReadOperations ? Promise.all([
            apiClient.get<Summary>(`${base}/dashboard`, { params }),
            apiClient.get<Device[]>(`${base}/devices`, { params }),
            apiClient.get<Device[]>(`${base}/devices/alerts`, { params }),
            apiClient.get<Availability[]>('/api/v1/parking/availability', { params }),
          ]) : Promise.resolve(null),
        ])
        if (!active) return
        setStats(dailyStats)
        if (operations) {
          const [lotSummary, monitoredDevices, deviceAlerts, parkingAvailability] = operations
          setSummary(lotSummary)
          setDevices(monitoredDevices)
          setAlerts(deviceAlerts)
          setAvailability(parkingAvailability)
        }
        setError('')
      } catch (e) { if (active) setError(e instanceof Error ? e.message : String(e)) }
    }
    void load()
    const interval = window.setInterval(() => { void load() }, 15000)
    return () => { active = false; window.clearInterval(interval) }
  }, [buildingId, start, end, mayReadOperations])

  useEffect(() => {
    if (!buildingId || !mayReadOperations) return
    let active = true
    apiClient.get<SettingsResponse>('/api/v1/settings/lot', {
      params: mayManageBuildings ? { building_id: buildingId } : undefined,
    }).then(result => {
      if (active) { setLot(result); setCapacities(result.settings.capacities) }
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : String(e)) })
    return () => { active = false }
  }, [buildingId, mayReadOperations, mayManageBuildings])

  const totalCapacity = useMemo(
    () => (capacities ? Object.values(capacities).reduce((sum, value) => sum + Number(value.safe_capacity || 0), 0) : 0),
    [capacities],
  )
  const totalOccupied = useMemo(
    () => availability.reduce((sum, value) => sum + value.occupied, 0),
    [availability],
  )
  const availableByType = useMemo(() => {
    const map: Record<string, number | null> = {}
    for (const item of availability) {
      const cap = capacities?.[item.vehicle_type]
      map[item.vehicle_type] = cap && cap.safe_capacity > 0 ? Math.max(0, cap.safe_capacity - item.occupied) : null
    }
    return map
  }, [availability, capacities])

  const available = useMemo(() => {
    if (!capacities || totalCapacity <= 0) return null
    return availability.reduce((sum, item) => {
      const cap = capacities[item.vehicle_type]
      return sum + (cap?.safe_capacity ? Math.max(0, cap.safe_capacity - item.occupied) : 0)
    }, 0)
  }, [availability, capacities, totalCapacity])

  const occupancy = totalCapacity > 0 ? Math.min(100, (totalOccupied / totalCapacity) * 100) : null
  const occTone = occupancyTone(occupancy)

  const orderedAvailability = useMemo(() => {
    const rank = (type: string) => {
      const idx = VEHICLE_ORDER.indexOf(type)
      return idx === -1 ? 99 : idx
    }
    return [...availability].sort((a, b) => rank(a.vehicle_type) - rank(b.vehicle_type))
  }, [availability])

  const orderedCapacityEntries = useMemo(() => {
    if (!capacities) return []
    const rank = (type: string) => {
      const idx = VEHICLE_ORDER.indexOf(type)
      return idx === -1 ? 99 : idx
    }
    return Object.entries(capacities).sort(([a], [b]) => rank(a) - rank(b))
  }, [capacities])

  const hasCapacityError = useMemo(() => {
    if (!capacities) return false
    return Object.values(capacities).some(
      (c) =>
        Number.isNaN(c.physical_capacity) ||
        Number.isNaN(c.safe_capacity) ||
        c.physical_capacity < 0 ||
        c.safe_capacity < 0 ||
        c.safe_capacity > c.physical_capacity,
    )
  }, [capacities])

  const today = todayLocal()
  const activeDatePreset =
    start === today && end === today
      ? 'today'
      : start === daysAgoLocal(6) && end === today
        ? '7d'
        : start === monthStartLocal() && end === today
          ? 'month'
          : null

  const applyDatePreset = (preset: 'today' | '7d' | 'month') => {
    const t = todayLocal()
    if (preset === 'today') {
      setStart(t)
      setEnd(t)
    } else if (preset === '7d') {
      setStart(daysAgoLocal(6))
      setEnd(t)
    } else {
      setStart(monthStartLocal())
      setEnd(t)
    }
  }

  const isOvernightShift = shiftEnd <= shiftStart

  const download = async (format: 'csv' | 'pdf') => {
    setExportOpen(false)
    setBusy(true)
    try {
      const blob = await apiClient.getBlob(`${base}/daily-stats.${format}`, {
        params: { building_id: buildingId, start, end },
        timeoutMs: 30000,
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `visionpark-m5-${start}-${end}.${format}`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  const exportSessions = async () => {
    setExportOpen(false)
    setBusy(true)
    try {
      const from = new Date(`${start}T00:00:00`).toISOString()
      const to = new Date(`${end}T23:59:59`).toISOString()
      const blob = await apiClient.getBlob('/api/v1/lifecycle/sessions/export-csv', {
        params: { building_id: buildingId, from_time: from, to_time: to },
        timeoutMs: 30000,
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `parking-sessions-${start}-${end}.csv`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  const loadCashReport = async () => {
    setBusy(true)
    setError('')
    setCashReport(null)
    try {
      const from = new Date(`${start}T${shiftStart}:00`)
      const to = new Date(`${end}T${shiftEnd}:00`)
      if (isOvernightShift || to <= from) {
        to.setDate(to.getDate() + 1)
      }
      const report = await apiClient.get<CashReport>(`${base}/cash-shifts`, {
        params: { building_id: buildingId, start: from.toISOString(), end: to.toISOString() },
      })
      setCashReport(report)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  const saveCapacity = async (event: FormEvent) => {
    event.preventDefault()
    if (!lot || !capacities || hasCapacityError) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await apiClient.put<SettingsResponse>('/api/v1/settings/lot', {
        revision: lot.revision,
        settings: { ...lot.settings, capacities },
      })
      setLot(result)
      setCapacities(result.settings.capacities)
      setMessage('Đã lưu sức chứa an toàn.')
      setCapacityDrawerOpen(false)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return (
    <div className="data-page m5-page">
      {/* 1. Compact Emerald Header with Actions */}
      <header className="m5-hero">
        <div className="m5-hero-copy">
          <span className="m5-hero-kicker">
            <span className="m5-live-dot" aria-hidden="true" />
            {mayReadOperations ? 'OPERATIONS REPORT · VISIONPARK' : 'REVENUE REPORT · VISIONPARK'}
          </span>
          <h1>{mayReadOperations ? 'Báo cáo vận hành' : 'Báo cáo doanh thu'}</h1>
          <p>
            {mayReadOperations
              ? 'Giám sát sức chứa bãi xe, đối soát doanh thu theo ca, thống kê ngày và trạng thái thiết bị theo tòa nhà.'
              : 'Theo dõi số liệu doanh thu theo ngày, đối soát ca tiền mặt và xuất báo cáo tài chính.'}
          </p>
        </div>

        <div className="m5-hero-actions">
          {canConfigureCapacity && capacities && (
            <button
              type="button"
              className="btn m5-btn-glass"
              onClick={() => {
                setMessage('')
                setCapacityDrawerOpen(true)
              }}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M12 3v18M3 12h18" strokeLinecap="round" />
                <circle cx="12" cy="12" r="9" />
              </svg>
              Cấu hình sức chứa
            </button>
          )}

          <div className="m5-export-wrap" ref={exportMenuRef}>
            <button
              type="button"
              className="btn m5-btn-emerald"
              disabled={!buildingId || busy}
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              onClick={() => setExportOpen((prev) => !prev)}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Xuất báo cáo
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>

            {exportOpen && (
              <div className="m5-export-menu" role="menu" aria-label="Tùy chọn xuất báo cáo">
                <button
                  type="button"
                  role="menuitem"
                  className="m5-export-item"
                  disabled={!buildingId || busy}
                  onClick={() => void download('csv')}
                >
                  <span>Xuất thống kê CSV</span>
                  <small>Bảng thống kê ngày (.csv)</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="m5-export-item"
                  disabled={!buildingId || busy}
                  onClick={() => void download('pdf')}
                >
                  <span>Xuất thống kê PDF</span>
                  <small>Bản in báo cáo chuẩn (.pdf)</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="m5-export-item"
                  disabled={!buildingId || busy}
                  onClick={() => void exportSessions()}
                >
                  <span>Xuất danh sách lượt xe CSV</span>
                  <small>Chi tiết lượt vào/ra theo ngày</small>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {error && <Alert variant="error">{error}</Alert>}
      {message && <Alert variant="success">{message}</Alert>}

      {/* 2. Single-row Filter Bar */}
      <section className="card card-polished m5-filter-card" aria-label="Bộ lọc báo cáo">
        <div className="m5-filter-bar">
          <label className="field m5-filter-field m5-filter-field--building">
            <span>Tòa nhà</span>
            <select value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
              {buildings.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </label>

          <label className="field m5-filter-field">
            <span>Từ ngày</span>
            <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>

          <label className="field m5-filter-field">
            <span>Đến ngày</span>
            <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>

          <div className="m5-quick-dates" role="group" aria-label="Chọn nhanh khoảng thời gian">
            <button
              type="button"
              className={`m5-preset-btn${activeDatePreset === 'today' ? ' is-active' : ''}`}
              onClick={() => applyDatePreset('today')}
            >
              Hôm nay
            </button>
            <button
              type="button"
              className={`m5-preset-btn${activeDatePreset === '7d' ? ' is-active' : ''}`}
              onClick={() => applyDatePreset('7d')}
            >
              7 ngày qua
            </button>
            <button
              type="button"
              className={`m5-preset-btn${activeDatePreset === 'month' ? ' is-active' : ''}`}
              onClick={() => applyDatePreset('month')}
            >
              Tháng này
            </button>
          </div>
        </div>
      </section>

      {/* 3. Four Overview KPI Cards */}
      {mayReadOperations && (
        <section className="m5-kpi-grid" aria-label="Chỉ số tổng quan bãi xe">
          <article className={`m5-kpi-card m5-kpi-card--${occTone}`}>
            <div className="m5-kpi-top">
              <span className="m5-kpi-title">TỶ LỆ LẤP ĐẦY</span>
              <span className={`m5-badge m5-badge--${occTone}`}>
                {occupancy === null ? 'CHƯA CẤU HÌNH' : occupancy > 90 ? 'QUÁ TẢI' : occupancy >= 75 ? 'SẮP ĐẦY' : 'AN TOÀN'}
              </span>
            </div>
            <div className="m5-kpi-value">{occupancy === null ? '—' : `${occupancy.toFixed(1)}%`}</div>
            <div className="m5-progress">
              <span className={`m5-progress-fill m5-progress-fill--${occTone}`} style={{ width: `${occupancy ?? 0}%` }} />
            </div>
            <div className="m5-kpi-sub">
              {totalCapacity > 0
                ? `${totalOccupied} đang đỗ / ${totalCapacity} sức chứa an toàn`
                : `${totalOccupied} đang đỗ · Chưa cấu hình sức chứa`}
            </div>
          </article>

          <article className="m5-kpi-card m5-kpi-card--emerald">
            <div className="m5-kpi-top">
              <span className="m5-kpi-title">CHỖ TRỐNG KHẢ DỤNG</span>
              <span className="m5-badge m5-badge--emerald">SẴN SÀNG</span>
            </div>
            <div className="m5-kpi-value">{available ?? '—'}</div>
            <div className="m5-kpi-sub m5-kpi-sub--breakdown">
              <span>Ô tô: <strong>{availableByType.CAR ?? '—'}</strong></span>
              <span>Xe máy: <strong>{availableByType.MOTORBIKE ?? '—'}</strong></span>
              <span>Xe đạp: <strong>{availableByType.BICYCLE ?? '—'}</strong></span>
            </div>
          </article>

          <article className="m5-kpi-card m5-kpi-card--forest">
            <div className="m5-kpi-top">
              <span className="m5-kpi-title">LÀN HOẠT ĐỘNG</span>
              <span className={`m5-badge ${summary && summary.lanes_active === summary.lanes_total && summary.lanes_total > 0 ? 'm5-badge--emerald' : 'm5-badge--amber'}`}>
                {summary && summary.lanes_total > 0 ? `${Math.round((summary.lanes_active / summary.lanes_total) * 100)}% MỞ` : 'CHỜ DỮ LIỆU'}
              </span>
            </div>
            <div className="m5-kpi-value">
              {summary ? `${summary.lanes_active}/${summary.lanes_total}` : '—'}
              <small className="m5-kpi-unit"> làn</small>
            </div>
            <div className="m5-kpi-sub">
              {summary ? `${summary.parked} lượt xe đang lưu bãi` : 'Đang đồng bộ trạng thái cổng'}
            </div>
          </article>

          <article className={`m5-kpi-card ${alerts.length > 0 ? 'm5-kpi-card--red' : 'm5-kpi-card--emerald'}`}>
            <div className="m5-kpi-top">
              <span className="m5-kpi-title">CẢNH BÁO THIẾT BỊ</span>
              <span className={`m5-badge ${alerts.length > 0 ? 'm5-badge--red' : 'm5-badge--emerald'}`}>
                {alerts.length > 0 ? 'CẦN KIỂM TRA' : 'ỔN ĐỊNH'}
              </span>
            </div>
            <div className="m5-kpi-value">
              {alerts.length}
              <small className="m5-kpi-unit"> cảnh báo</small>
            </div>
            <div className="m5-kpi-sub">
              {alerts.length > 0
                ? `${alerts.length} thiết bị OFFLINE / DEGRADED`
                : `Tất cả ${devices.length} thiết bị hoạt động ổn định`}
            </div>
          </article>
        </section>
      )}

      {/* 4. Main 7/5 Two-Column Grid */}
      <div className={mayReadOperations ? 'm5-main-grid' : 'm5-main-grid m5-main-grid--single'}>
        {mayReadOperations && (
          <section className="card card-polished m5-panel">
            <div className="card-head">
              <div>
                <span className="card-kicker">OCCUPANCY BY VEHICLE</span>
                <h2>Tổng quan bãi xe</h2>
              </div>
              {canConfigureCapacity && capacities && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setCapacityDrawerOpen(true)}
                >
                  Điều chỉnh sức chứa →
                </button>
              )}
            </div>

            {orderedAvailability.length > 0 ? (
              <div className="table-wrap m5-table-wrap">
                <table className="m5-table">
                  <thead>
                    <tr>
                      <th>Loại xe</th>
                      <th className="is-num">Đang đỗ</th>
                      <th className="is-num">Sức chứa an toàn</th>
                      <th className="is-num">Còn chỗ</th>
                      <th>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderedAvailability.map((item) => {
                      const cap = capacities?.[item.vehicle_type]
                      const safeCap = cap?.safe_capacity ?? 0
                      const remaining = cap && safeCap > 0 ? Math.max(0, safeCap - item.occupied) : null
                      const ratio = cap && safeCap > 0 ? Math.min(100, (item.occupied / safeCap) * 100) : null
                      const statusInfo =
                        !cap || ratio === null
                          ? { label: 'Chưa cấu hình', tone: 'muted' as const }
                          : ratio >= cap.full_threshold
                            ? { label: 'Hết chỗ', tone: 'red' as const }
                            : ratio >= cap.nearly_full_threshold
                              ? { label: 'Sắp đầy', tone: 'amber' as const }
                              : { label: 'Còn chỗ', tone: 'emerald' as const }
                      return (
                        <tr key={item.vehicle_type}>
                          <td className="m5-cell-strong">{formatVehicleType(item.vehicle_type)}</td>
                          <td className="is-num">{item.occupied.toLocaleString('vi-VN')}</td>
                          <td className="is-num">{safeCap > 0 ? safeCap.toLocaleString('vi-VN') : 'Chưa cấu hình'}</td>
                          <td className="is-num">{remaining !== null ? remaining.toLocaleString('vi-VN') : '—'}</td>
                          <td>
                            <div className="m5-status-cell">
                              <div className="m5-mini-bar" aria-hidden="true">
                                <span
                                  className={`m5-progress-fill m5-progress-fill--${statusInfo.tone === 'muted' ? 'emerald' : statusInfo.tone}`}
                                  style={{ width: `${ratio ?? 0}%` }}
                                />
                              </div>
                              <span className={`m5-badge m5-badge--${statusInfo.tone}`}>{statusInfo.label}</span>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="m5-empty">Chưa có dữ liệu bãi xe cho tòa nhà đang chọn.</div>
            )}
          </section>
        )}

        <section className="card card-polished m5-panel m5-cash-panel">
          <div className="card-head">
            <div>
              <span className="card-kicker">CASH RECONCILIATION</span>
              <h2>Báo cáo doanh thu tiền mặt theo ca</h2>
            </div>
          </div>
          <p className="muted m5-panel-desc">
            Chọn nhanh ca làm việc hoặc tùy chỉnh khung giờ. Tổng thu chỉ cộng các giao dịch tiền mặt đã xác nhận.
          </p>

          <div className="m5-shift-presets" role="group" aria-label="Chọn nhanh ca làm việc">
            {SHIFT_PRESETS.map((preset) => {
              const active = shiftStart === preset.start && shiftEnd === preset.end
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`m5-shift-chip${active ? ' is-active' : ''}`}
                  onClick={() => {
                    setShiftStart(preset.start)
                    setShiftEnd(preset.end)
                  }}
                >
                  <strong>{preset.label}</strong>
                  <small>{preset.rangeLabel}</small>
                </button>
              )
            })}
          </div>

          <div className="m5-shift-inputs">
            <label className="field">
              <span>Bắt đầu ca</span>
              <input type="time" value={shiftStart} onChange={(e) => setShiftStart(e.target.value)} />
            </label>
            <label className="field">
              <span>Kết thúc ca</span>
              <input type="time" value={shiftEnd} onChange={(e) => setShiftEnd(e.target.value)} />
            </label>
          </div>

          {isOvernightShift && (
            <p className="m5-overnight-note">
              Ca qua đêm: giờ kết thúc <strong>{shiftEnd}</strong> được tự động tính sang ngày hôm sau (+1 ngày).
            </p>
          )}

          <button
            type="button"
            className="btn m5-btn-emerald m5-btn-block"
            disabled={busy || !buildingId}
            onClick={() => void loadCashReport()}
          >
            Xem báo cáo ca
          </button>

          {cashReport ? (
            <div className="m5-cash-results" role="status">
              <div className="m5-cash-stat">
                <span>Lượt xe vào</span>
                <strong>{cashReport.entries.toLocaleString('vi-VN')}</strong>
              </div>
              <div className="m5-cash-stat">
                <span>Lượt xe ra</span>
                <strong>{cashReport.exits.toLocaleString('vi-VN')}</strong>
              </div>
              <div className="m5-cash-stat m5-cash-stat--highlight">
                <span>Tiền mặt đã thu</span>
                <strong>{cashReport.cash_revenue_vnd.toLocaleString('vi-VN')} ₫</strong>
              </div>
            </div>
          ) : (
            <div className="m5-cash-placeholder">
              Bấm <strong>Xem báo cáo ca</strong> để tổng hợp số liệu tiền mặt cho khung giờ đã chọn.
            </div>
          )}
        </section>
      </div>

      {/* 5. Daily Statistics Table */}
      <section className="card card-polished m5-panel">
        <div className="card-head">
          <div>
            <span className="card-kicker">DAILY METRICS</span>
            <h2>Thống kê ngày</h2>
          </div>
          <span className="m5-meta-pill">{start} → {end}</span>
        </div>

        {stats.length > 0 ? (
          <div className="table-wrap m5-table-wrap">
            <table className="m5-table">
              <thead>
                <tr>
                  <th>Ngày</th>
                  <th>Loại xe</th>
                  <th className="is-num">Vào</th>
                  <th className="is-num">Ra</th>
                  <th className="is-num">Doanh thu (VND)</th>
                  {mayReadOperations && <th className="is-num">Đỉnh xe</th>}
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => (
                  <tr key={`${s.stat_date}-${s.vehicle_type}`}>
                    <td className="data-mono">{s.stat_date}</td>
                    <td className="m5-cell-strong">{formatVehicleType(s.vehicle_type)}</td>
                    <td className="is-num">{s.entries.toLocaleString('vi-VN')}</td>
                    <td className="is-num">{s.exits.toLocaleString('vi-VN')}</td>
                    <td className="is-num m5-cell-revenue">{Number(s.revenue).toLocaleString('vi-VN')}</td>
                    {mayReadOperations && (
                      <td className="is-num">{s.occupancy_peak != null ? s.occupancy_peak.toLocaleString('vi-VN') : '—'}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="m5-empty">
            Chưa có thống kê ngày trong khoảng thời gian đã chọn ({start} đến {end}).
          </div>
        )}
      </section>

      {/* 6. Device Alerts & Monitoring */}
      {mayReadOperations && (
        <section className="card card-polished m5-panel">
          <div className="card-head">
            <div>
              <span className="card-kicker">DEVICE TELEMETRY</span>
              <h2>Cảnh báo thiết bị ({alerts.length})</h2>
            </div>
            <span className="m5-live-badge" title="Tự động đồng bộ mỗi 15 giây">
              <span className="m5-live-dot" aria-hidden="true" />
              Live · 15s
            </span>
          </div>

          {alerts.length > 0 ? (
            <ul className="m5-alert-list">
              {alerts.map((d) => (
                <li key={d.code} className="m5-alert-item">
                  <div>
                    <strong>{d.name}</strong>
                    <span className="data-mono"> ({d.code})</span>
                  </div>
                  <span className={`m5-badge ${d.status === 'OFFLINE' ? 'm5-badge--red' : 'm5-badge--amber'}`}>
                    {d.status}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="m5-alert-ok">
              <span className="m5-badge m5-badge--emerald">ỔN ĐỊNH</span>
              <span>Không có thiết bị OFFLINE hoặc DEGRADED.</span>
            </div>
          )}

          <div className="m5-subhead">
            <h3>Danh sách thiết bị ({devices.length})</h3>
            <small className="muted">Cảnh báo phản ánh trạng thái heartbeat hiện tại của thiết bị.</small>
          </div>

          {devices.length > 0 ? (
            <div className="table-wrap m5-table-wrap">
              <table className="m5-table">
                <thead>
                  <tr>
                    <th>Mã thiết bị</th>
                    <th>Tên thiết bị</th>
                    <th>Loại</th>
                    <th>Trạng thái</th>
                    <th className="is-num">Heartbeat cuối</th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => {
                    const tone = d.status === 'ONLINE' ? 'emerald' : d.status === 'DEGRADED' ? 'amber' : 'red'
                    return (
                      <tr key={d.code}>
                        <td className="data-mono">{d.code}</td>
                        <td className="m5-cell-strong">{d.name}</td>
                        <td>{d.device_type}</td>
                        <td><span className={`m5-badge m5-badge--${tone}`}>{d.status}</span></td>
                        <td className="is-num">{d.last_heartbeat_at ? new Date(d.last_heartbeat_at).toLocaleString('vi-VN') : 'Chưa có'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="m5-empty">Chưa có thiết bị nào gửi tín hiệu heartbeat cho tòa nhà này.</div>
          )}
        </section>
      )}

      {/* 7. Slide-over Drawer for Capacity Configuration */}
      {canConfigureCapacity && capacities && (
        <Drawer
          open={capacityDrawerOpen}
          onClose={() => setCapacityDrawerOpen(false)}
          title="Cấu hình sức chứa bãi xe"
        >
          <form className="m5-capacity-form" onSubmit={saveCapacity}>
            <p className="muted" style={{ marginTop: 0 }}>
              Thiết lập sức chứa vật lý và ngưỡng sức chứa an toàn cho từng loại phương tiện. Sức chứa an toàn không được vượt quá sức chứa vật lý.
            </p>

            {orderedCapacityEntries.map(([vehicle, capacity]) => {
              const exceedsPhysical = capacity.safe_capacity > capacity.physical_capacity
              return (
                <fieldset key={vehicle} className={`m5-capacity-group${exceedsPhysical ? ' has-error' : ''}`}>
                  <legend>{formatVehicleType(vehicle)}</legend>
                  <div className="m5-capacity-grid">
                    <label className="field">
                      <span>Sức chứa vật lý</span>
                      <input
                        type="number"
                        min="0"
                        value={capacity.physical_capacity}
                        onChange={(e) => {
                          const nextVal = Math.max(0, Number(e.target.value))
                          setCapacities((old) =>
                            old
                              ? { ...old, [vehicle]: { ...old[vehicle], physical_capacity: nextVal } }
                              : old,
                          )
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Sức chứa an toàn</span>
                      <input
                        type="number"
                        min="0"
                        className={exceedsPhysical ? 'is-invalid' : undefined}
                        value={capacity.safe_capacity}
                        onChange={(e) => {
                          const nextVal = Math.max(0, Number(e.target.value))
                          setCapacities((old) =>
                            old
                              ? { ...old, [vehicle]: { ...old[vehicle], safe_capacity: nextVal } }
                              : old,
                          )
                        }}
                      />
                    </label>
                  </div>
                  {exceedsPhysical && (
                    <p className="m5-field-error" role="alert">
                      Sức chứa an toàn ({capacity.safe_capacity}) không được vượt quá sức chứa vật lý ({capacity.physical_capacity}).
                    </p>
                  )}
                </fieldset>
              )
            })}

            <div className="m5-drawer-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  if (lot) setCapacities(lot.settings.capacities)
                  setCapacityDrawerOpen(false)
                }}
              >
                Hủy
              </button>
              <button
                type="submit"
                className="btn m5-btn-emerald"
                disabled={busy || hasCapacityError}
              >
                {busy ? 'Đang lưu...' : 'Lưu cấu hình'}
              </button>
            </div>
          </form>
        </Drawer>
      )}
    </div>
  )
}
