import { useEffect, useState } from 'react'
import { apiClient } from '../../api/client.ts'
import { Alert } from '../../components/ui/Alert.tsx'
import { EmptyState } from '../../components/ui/EmptyState.tsx'

type CustomerClass = { id: string; code: string; name: string; discount_percent: number; active: boolean }
type Product = { id: string; code: string; name: string; kind: string; vehicle_type: string; active: boolean }
type Quota = { id: string; customer_class_id: string; vehicle_type: string; max_active: number }
type PriceRule = {
  vehicle_type: string
  ticket_kind: string
  customer_class: string
  free_minutes: number
  initial_minutes: number
  initial_fee: number
  block_minutes: number
  block_fee: number
  daily_cap: number | null
  overnight_fee: number
  lost_ticket_fee: number
  overtime_fee: number
  day_pass_fee: number
  month_pass_fee: number
  windows: { start_minute: number; end_minute: number }[]
}
type Version = { id: string; version_number: number; active_from: string; rules: PriceRule[] }
type FeePreview = { total: number; currency: string; lines: { code: string; amount: number; quantity: number }[] }
type Tab = 'products' | 'pricing' | 'classes'
type IntegerDraft = number | ''

function integerDraft(value: string): IntegerDraft {
  return value === '' ? '' : Number(value)
}

const VEHICLE_LABELS: Record<string, string> = {
  CAR: 'Ô tô',
  MOTORBIKE: 'Xe máy',
  BICYCLE: 'Xe đạp',
}

const KIND_META: Record<string, { label: string; tone: 'emerald' | 'amber' | 'muted' }> = {
  HOURLY: { label: 'Theo giờ', tone: 'muted' },
  DAILY: { label: 'Vé ngày', tone: 'amber' },
  MONTHLY: { label: 'Vé tháng', tone: 'emerald' },
  NIGHT: { label: 'Vé đêm', tone: 'amber' },
}

const formatVehicle = (value: string) => VEHICLE_LABELS[value] ?? value
const formatMoney = (value: number | null | undefined) =>
  value == null ? '—' : value.toLocaleString('vi-VN')

export function PricingSettings() {
  const [tab, setTab] = useState<Tab>('products')
  const [classes, setClasses] = useState<CustomerClass[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [versions, setVersions] = useState<Version[]>([])
  const [quotas, setQuotas] = useState<Quota[]>([])
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [classCode, setClassCode] = useState('')
  const [className, setClassName] = useState('')
  const [discount, setDiscount] = useState<IntegerDraft>(0)
  const [maxActive, setMaxActive] = useState<IntegerDraft>(0)
  const [productCode, setProductCode] = useState('')
  const [productName, setProductName] = useState('')
  const [kind, setKind] = useState('HOURLY')
  const [vehicleType, setVehicleType] = useState('CAR')
  const [classId, setClassId] = useState('')
  const [initialFee, setInitialFee] = useState<IntegerDraft>(0)
  const [blockFee, setBlockFee] = useState<IntegerDraft>(0)
  const [dailyCap, setDailyCap] = useState('')
  const [overnightFee, setOvernightFee] = useState<IntegerDraft>(0)
  const [lostTicketFee, setLostTicketFee] = useState<IntegerDraft>(0)
  const [overtimeFee, setOvertimeFee] = useState<IntegerDraft>(0)
  const [dayPassFee, setDayPassFee] = useState<IntegerDraft>(0)
  const [monthPassFee, setMonthPassFee] = useState<IntegerDraft>(0)
  const [previewStart, setPreviewStart] = useState('')
  const [previewEnd, setPreviewEnd] = useState('')
  const [feePreview, setFeePreview] = useState<FeePreview | null>(null)
  const [freeMinutes, setFreeMinutes] = useState<IntegerDraft>(0)
  const [initialMinutes, setInitialMinutes] = useState<IntegerDraft>(60)
  const [blockMinutes, setBlockMinutes] = useState<IntegerDraft>(60)

  async function refresh() {
    const [nextClasses, nextProducts, nextVersions, nextQuotas] = await Promise.all([
      apiClient.get<CustomerClass[]>('/api/v1/pricing/customer-classes'),
      apiClient.get<Product[]>('/api/v1/pricing/ticket-products'),
      apiClient.get<Version[]>('/api/v1/pricing/versions'),
      apiClient.get<Quota[]>('/api/v1/tickets/quotas'),
    ])
    setClasses(nextClasses)
    setProducts(nextProducts)
    setVersions(nextVersions)
    setQuotas(nextQuotas)
    setClassId((current) => current || nextClasses[0]?.id || '')
  }

  useEffect(() => {
    void refresh().catch((e) => setError(e instanceof Error ? e.message : 'Không tải được dữ liệu.'))
  }, [])

  async function save(action: () => Promise<unknown>, onSuccess?: () => void) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      await refresh()
      onSuccess?.()
      setMessage('Đã lưu.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lưu thất bại.')
    } finally {
      setBusy(false)
    }
  }

  function saveVersion() {
    const selected = classes.find((item) => item.id === classId)
    const previous =
      versions[0]?.rules.flatMap((rule) => {
        const previousClass = classes.find((item) => item.code === rule.customer_class)
        if (
          !previousClass ||
          (rule.vehicle_type === vehicleType &&
            rule.ticket_kind === kind &&
            previousClass.id === classId)
        ) {
          return []
        }
        return [{ ...rule, customer_class_id: previousClass.id }]
      }) ?? []
    if (!selected) {
      setError('Chọn hạng khách trước khi lưu.')
      return
    }
    const rule = {
      vehicle_type: vehicleType,
      ticket_kind: kind,
      customer_class_id: classId,
      free_minutes: Number(freeMinutes),
      initial_minutes: Number(initialMinutes),
      initial_fee: Number(initialFee),
      block_minutes: Number(blockMinutes),
      block_fee: Number(blockFee),
      daily_cap: dailyCap === '' ? null : Number(dailyCap),
      overnight_fee: Number(overnightFee),
      lost_ticket_fee: Number(lostTicketFee),
      overtime_fee: Number(overtimeFee),
      day_pass_fee: Number(dayPassFee),
      month_pass_fee: Number(monthPassFee),
    }
    void save(() =>
      apiClient.post('/api/v1/pricing/versions', {
        active_from: new Date().toISOString(),
        rules: [...previous, rule],
      }),
    )
  }

  const latestVersion = versions[0] ?? null

  return (
    <section className="card card-polished stack settings-section-card">
      <div className="card-head settings-card-head-wrap">
        <div>
          <span className="card-kicker">TARIFFS &amp; QUOTAS</span>
          <h2>Cấu hình vé và giá</h2>
        </div>

        <div role="tablist" className="settings-subtabs" aria-label="Phân mục vé và bảng giá">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'products'}
            className={`settings-subtab-btn${tab === 'products' ? ' is-active' : ''}`}
            onClick={() => setTab('products')}
          >
            Loại vé
            <span className="settings-count-pill">{products.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pricing'}
            className={`settings-subtab-btn${tab === 'pricing' ? ' is-active' : ''}`}
            onClick={() => setTab('pricing')}
          >
            Bảng giá
            <span className="settings-count-pill">{versions.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'classes'}
            className={`settings-subtab-btn${tab === 'classes' ? ' is-active' : ''}`}
            onClick={() => setTab('classes')}
          >
            Hạng khách
            <span className="settings-count-pill">{classes.length}</span>
          </button>
        </div>
      </div>

      {error && <Alert variant="error">{error}</Alert>}
      {message && <Alert variant="success">{message}</Alert>}

      {/* Sub-tab 1: Loại vé */}
      {tab === 'products' && (
        <div className="stack">
          <form
            className="settings-form-box stack"
            onSubmit={(e) => {
              e.preventDefault()
              void save(
                () =>
                  apiClient.post('/api/v1/pricing/ticket-products', {
                    code: productCode,
                    name: productName,
                    kind,
                    vehicle_type: vehicleType,
                  }),
                () => {
                  setProductCode('')
                  setProductName('')
                },
              )
            }}
          >
            <div className="settings-form-grid settings-form-grid--2">
              <label className="field">
                <span>Mã vé</span>
                <input
                  required
                  maxLength={40}
                  value={productCode}
                  onChange={(e) => setProductCode(e.target.value)}
                  placeholder="VD: CAR_HOUR"
                />
              </label>
              <label className="field">
                <span>Tên vé</span>
                <input
                  required
                  maxLength={120}
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="VD: Vé lượt ô tô theo giờ"
                />
              </label>
              <label className="field">
                <span>Loại hình</span>
                <select value={kind} onChange={(e) => setKind(e.target.value)}>
                  <option value="HOURLY">Theo giờ</option>
                  <option value="DAILY">Vé ngày</option>
                  <option value="MONTHLY">Vé tháng</option>
                  <option value="NIGHT">Vé đêm</option>
                </select>
              </label>
              <label className="field">
                <span>Loại xe</span>
                <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)}>
                  <option value="CAR">Ô tô</option>
                  <option value="MOTORBIKE">Xe máy</option>
                  <option value="BICYCLE">Xe đạp</option>
                </select>
              </label>
            </div>
            <div className="row-actions">
              <button className="btn m5-btn-emerald" disabled={busy}>
                Tạo loại vé
              </button>
            </div>
          </form>

          {products.length > 0 ? (
            <div className="table-wrap settings-table-wrap">
              <table className="m5-table settings-table">
                <thead>
                  <tr>
                    <th>Mã vé</th>
                    <th>Tên vé</th>
                    <th>Loại hình</th>
                    <th>Loại xe</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((item) => {
                    const kindInfo = KIND_META[item.kind] ?? { label: item.kind, tone: 'muted' as const }
                    return (
                      <tr key={item.id}>
                        <td className="data-mono">{item.code}</td>
                        <td className="m5-cell-strong">{item.name}</td>
                        <td>
                          <span className={`m5-badge m5-badge--${kindInfo.tone}`}>{kindInfo.label}</span>
                        </td>
                        <td>{formatVehicle(item.vehicle_type)}</td>
                        <td>
                          <span className={`m5-badge ${item.active ? 'm5-badge--emerald' : 'm5-badge--muted'}`}>
                            {item.active ? 'Đang áp dụng' : 'Tạm ngưng'}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="Chưa có loại vé nào"
              description="Tạo các loại vé theo giờ, vé ngày hoặc vé tháng để áp dụng cho tòa nhà."
            />
          )}
        </div>
      )}

      {/* Sub-tab 2: Bảng giá */}
      {tab === 'pricing' && (
        <div className="stack">
          <p className="muted settings-card-desc">
            Mỗi lần lưu sẽ tạo một phiên bản bảng giá mới có hiệu lực ngay; các phiên bản lịch sử được giữ nguyên để đối soát hóa đơn.
          </p>

          <form
            className="settings-form-box stack"
            onSubmit={(e) => {
              e.preventDefault()
              saveVersion()
            }}
          >
            <div className="settings-fieldset-block">
              <span className="settings-group-label">1. Đối tượng áp dụng</span>
              <div className="settings-form-grid settings-form-grid--3">
                <label className="field">
                  <span>Loại xe</span>
                  <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)}>
                    <option value="CAR">Ô tô</option>
                    <option value="MOTORBIKE">Xe máy</option>
                    <option value="BICYCLE">Xe đạp</option>
                  </select>
                </label>
                <label className="field">
                  <span>Loại vé</span>
                  <select value={kind} onChange={(e) => setKind(e.target.value)}>
                    <option value="HOURLY">Theo giờ</option>
                    <option value="DAILY">Vé ngày</option>
                    <option value="MONTHLY">Vé tháng</option>
                    <option value="NIGHT">Vé đêm</option>
                  </select>
                </label>
                <label className="field">
                  <span>Hạng khách</span>
                  <select required value={classId} onChange={(e) => setClassId(e.target.value)}>
                    {classes.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            <div className="settings-fieldset-block">
              <span className="settings-group-label">2. Khối thời gian &amp; đơn giá</span>
              <div className="settings-form-grid settings-form-grid--3">
                <label className="field">
                  <span>Miễn phí (phút)</span>
                  <input type="number" min="0" value={freeMinutes} onChange={(e) => setFreeMinutes(integerDraft(e.target.value))} />
                </label>
                <label className="field">
                  <span>Khối đầu (phút)</span>
                  <input type="number" min="1" value={initialMinutes} onChange={(e) => setInitialMinutes(integerDraft(e.target.value))} />
                </label>
                <label className="field">
                  <span>Giá khối đầu (VND)</span>
                  <input type="number" min="0" value={initialFee} onChange={(e) => setInitialFee(integerDraft(e.target.value))} />
                </label>
                <label className="field">
                  <span>Khối tiếp theo (phút)</span>
                  <input type="number" min="1" value={blockMinutes} onChange={(e) => setBlockMinutes(integerDraft(e.target.value))} />
                </label>
                <label className="field">
                  <span>Giá khối tiếp theo (VND)</span>
                  <input type="number" min="0" value={blockFee} onChange={(e) => setBlockFee(integerDraft(e.target.value))} />
                </label>
                <label className="field">
                  <span>Trần ngày (VND)</span>
                  <input type="number" min="0" placeholder="Không giới hạn" value={dailyCap} onChange={(e) => setDailyCap(e.target.value)} />
                </label>
              </div>
            </div>

            <div className="settings-fieldset-block">
              <span className="settings-group-label">3. Phụ phí &amp; gói cố định</span>
              <div className="settings-form-grid settings-form-grid--3">
                <label className="field">
                  <span>Phí qua đêm (VND)</span>
                  <input type="number" min="0" value={overnightFee} onChange={(e) => setOvernightFee(integerDraft(e.target.value))} />
                </label>
                <label className="field">
                  <span>Phí mất vé (VND)</span>
                  <input type="number" min="0" value={lostTicketFee} onChange={(e) => setLostTicketFee(integerDraft(e.target.value))} />
                </label>
                <label className="field">
                  <span>Phí quá giờ (VND)</span>
                  <input type="number" min="0" value={overtimeFee} onChange={(e) => setOvertimeFee(integerDraft(e.target.value))} />
                </label>
                <label className="field">
                  <span>Giá vé ngày (VND)</span>
                  <input type="number" min="0" value={dayPassFee} onChange={(e) => setDayPassFee(integerDraft(e.target.value))} />
                </label>
                <label className="field">
                  <span>Giá vé tháng (VND)</span>
                  <input type="number" min="0" value={monthPassFee} onChange={(e) => setMonthPassFee(integerDraft(e.target.value))} />
                </label>
              </div>
            </div>

            <div className="row-actions">
              <button className="btn m5-btn-emerald" disabled={busy || !classId}>
                Tạo phiên bản giá
              </button>
            </div>
          </form>

          {latestVersion && latestVersion.rules.length > 0 && (
            <div className="stack">
              <div className="m5-subhead">
                <h3>Quy tắc đang hiệu lực (Phiên bản v{latestVersion.version_number})</h3>
                <small className="muted">
                  Áp dụng từ: {new Date(latestVersion.active_from).toLocaleString('vi-VN')}
                </small>
              </div>
              <div className="table-wrap settings-table-wrap">
                <table className="m5-table settings-table">
                  <thead>
                    <tr>
                      <th>Loại xe</th>
                      <th>Loại vé</th>
                      <th>Hạng khách</th>
                      <th className="is-num">Khối đầu (VND)</th>
                      <th className="is-num">Khối tiếp (VND)</th>
                      <th className="is-num">Trần ngày (VND)</th>
                      <th className="is-num">Vé tháng (VND)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {latestVersion.rules.map((rule, idx) => {
                      const kindInfo = KIND_META[rule.ticket_kind] ?? { label: rule.ticket_kind, tone: 'muted' as const }
                      return (
                        <tr key={`${rule.vehicle_type}-${rule.ticket_kind}-${rule.customer_class}-${idx}`}>
                          <td className="m5-cell-strong">{formatVehicle(rule.vehicle_type)}</td>
                          <td>
                            <span className={`m5-badge m5-badge--${kindInfo.tone}`}>{kindInfo.label}</span>
                          </td>
                          <td className="data-mono">{rule.customer_class}</td>
                          <td className="is-num m5-cell-revenue">{formatMoney(rule.initial_fee)}</td>
                          <td className="is-num">{formatMoney(rule.block_fee)}</td>
                          <td className="is-num">{formatMoney(rule.daily_cap)}</td>
                          <td className="is-num">{formatMoney(rule.month_pass_fee)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="stack">
            <h3 style={{ margin: 0 }}>Lịch sử phiên bản giá ({versions.length})</h3>
            {versions.length > 0 ? (
              <div className="table-wrap settings-table-wrap">
                <table className="m5-table settings-table">
                  <thead>
                    <tr>
                      <th>Phiên bản</th>
                      <th>Hiệu lực từ</th>
                      <th className="is-num">Số quy tắc</th>
                      <th>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {versions.map((item, idx) => (
                      <tr key={item.id}>
                        <td className="data-mono m5-cell-strong">Phiên bản v{item.version_number}</td>
                        <td>{new Date(item.active_from).toLocaleString('vi-VN')}</td>
                        <td className="is-num">{item.rules.length}</td>
                        <td>
                          <span className={`m5-badge ${idx === 0 ? 'm5-badge--emerald' : 'm5-badge--muted'}`}>
                            {idx === 0 ? 'Đang hiệu lực' : 'Lịch sử'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="Chưa có phiên bản bảng giá" description="Điền biểu mẫu phía trên và lưu phiên bản giá đầu tiên." />
            )}
          </div>

          <div className="settings-form-box stack">
            <h3 style={{ margin: 0 }}>Xem trước phí theo bảng giá đang hiệu lực</h3>
            <div className="settings-inline-row">
              <label className="field">
                <span>Giờ vào</span>
                <input type="datetime-local" value={previewStart} onChange={(e) => setPreviewStart(e.target.value)} />
              </label>
              <label className="field">
                <span>Giờ ra</span>
                <input type="datetime-local" value={previewEnd} onChange={(e) => setPreviewEnd(e.target.value)} />
              </label>
              <button
                type="button"
                className="btn m5-btn-emerald settings-aligned-btn"
                disabled={busy || !classId || !previewStart || !previewEnd}
                onClick={() => {
                  setError('')
                  setFeePreview(null)
                  void apiClient
                    .post<FeePreview>('/api/v1/pricing/preview', {
                      vehicle_type: vehicleType,
                      ticket_kind: kind,
                      customer_class_id: classId,
                      check_in: new Date(previewStart).toISOString(),
                      check_out: new Date(previewEnd).toISOString(),
                    })
                    .then(setFeePreview)
                    .catch((e) => setError(e instanceof Error ? e.message : 'Không tính được phí.'))
                }}
              >
                Tính thử
              </button>
            </div>
            {feePreview && (
              <div role="status" className="settings-preview-result">
                <div className="settings-preview-total">
                  <span>Tổng phí dự kiến</span>
                  <strong>
                    {feePreview.total.toLocaleString('vi-VN')} {feePreview.currency}
                  </strong>
                </div>
                {feePreview.lines.length > 0 && (
                  <ul className="settings-preview-lines">
                    {feePreview.lines.map((line, index) => (
                      <li key={`${line.code}-${index}`}>
                        <span>{line.code}</span>
                        <strong>{line.amount.toLocaleString('vi-VN')} ₫</strong>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-tab 3: Hạng khách & Hạn mức */}
      {tab === 'classes' && (
        <div className="stack">
          <form
            className="settings-form-box stack"
            onSubmit={(e) => {
              e.preventDefault()
              void save(
                () =>
                  apiClient.post('/api/v1/pricing/customer-classes', {
                    code: classCode,
                    name: className,
                    discount_percent: Number(discount),
                  }),
                () => {
                  setClassCode('')
                  setClassName('')
                  setDiscount(0)
                },
              )
            }}
          >
            <div className="settings-form-grid settings-form-grid--3">
              <label className="field">
                <span>Mã hạng</span>
                <input required maxLength={40} value={classCode} onChange={(e) => setClassCode(e.target.value)} placeholder="VD: RESIDENT" />
              </label>
              <label className="field">
                <span>Tên hạng</span>
                <input required maxLength={120} value={className} onChange={(e) => setClassName(e.target.value)} placeholder="VD: Cư dân" />
              </label>
              <label className="field">
                <span>Giảm giá (%)</span>
                <input required type="number" min="0" max="100" value={discount} onChange={(e) => setDiscount(integerDraft(e.target.value))} />
              </label>
            </div>
            <div className="row-actions">
              <button className="btn m5-btn-emerald" disabled={busy}>
                Tạo hạng khách
              </button>
            </div>
          </form>

          {classes.length > 0 ? (
            <div className="table-wrap settings-table-wrap">
              <table className="m5-table settings-table">
                <thead>
                  <tr>
                    <th>Mã hạng</th>
                    <th>Tên hạng</th>
                    <th className="is-num">Giảm giá (%)</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {classes.map((item) => (
                    <tr key={item.id}>
                      <td className="data-mono">{item.code}</td>
                      <td className="m5-cell-strong">{item.name}</td>
                      <td className="is-num">{item.discount_percent}%</td>
                      <td>
                        <span className={`m5-badge ${item.active ? 'm5-badge--emerald' : 'm5-badge--muted'}`}>
                          {item.active ? 'Đang áp dụng' : 'Tạm ngưng'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="Chưa có hạng khách hàng" description="Tạo các hạng như Cư dân, Nhân viên hoặc Khách vãng lai để gán bảng giá." />
          )}

          <div className="settings-divider" />

          <form
            className="settings-form-box stack"
            onSubmit={(e) => {
              e.preventDefault()
              void save(() =>
                apiClient.put('/api/v1/tickets/quotas', {
                  customer_class_id: classId,
                  vehicle_type: vehicleType,
                  max_active: Number(maxActive),
                }),
              )
            }}
          >
            <h3 style={{ margin: 0 }}>Hạn mức hạng khách</h3>
            <div className="settings-form-grid settings-form-grid--3">
              <label className="field">
                <span>Hạng khách</span>
                <select value={classId} onChange={(e) => setClassId(e.target.value)}>
                  {classes.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Loại xe</span>
                <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)}>
                  <option value="CAR">Ô tô</option>
                  <option value="MOTORBIKE">Xe máy</option>
                  <option value="BICYCLE">Xe đạp</option>
                </select>
              </label>
              <label className="field">
                <span>Số xe tối đa</span>
                <input type="number" min="0" value={maxActive} onChange={(e) => setMaxActive(integerDraft(e.target.value))} />
              </label>
            </div>
            <div className="row-actions">
              <button className="btn m5-btn-emerald" disabled={busy || !classId}>
                Lưu hạn mức
              </button>
            </div>
          </form>

          {quotas.length > 0 ? (
            <div className="table-wrap settings-table-wrap">
              <table className="m5-table settings-table">
                <thead>
                  <tr>
                    <th>Hạng khách</th>
                    <th>Loại xe</th>
                    <th className="is-num">Số xe tối đa</th>
                  </tr>
                </thead>
                <tbody>
                  {quotas.map((item) => (
                    <tr key={item.id}>
                      <td className="m5-cell-strong">
                        {classes.find((c) => c.id === item.customer_class_id)?.name ?? item.customer_class_id}
                      </td>
                      <td>{formatVehicle(item.vehicle_type)}</td>
                      <td className="is-num m5-cell-revenue">{item.max_active.toLocaleString('vi-VN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="Chưa thiết lập hạn mức" description="Đặt số lượng xe tối đa cho từng hạng khách hàng theo loại phương tiện." />
          )}
        </div>
      )}
    </section>
  )
}
