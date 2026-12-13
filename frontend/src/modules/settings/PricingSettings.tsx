import { useEffect, useState } from 'react'
import { apiClient } from '../../api/client.ts'
import { Alert } from '../../components/ui/Alert.tsx'

type CustomerClass = { id: string; code: string; name: string; discount_percent: number; active: boolean }
type Product = { id: string; code: string; name: string; kind: string; vehicle_type: string; active: boolean }
type Quota = { id: string; customer_class_id: string; vehicle_type: string; max_active: number }
type PriceRule = { vehicle_type: string; ticket_kind: string; customer_class: string; free_minutes: number; initial_minutes: number; initial_fee: number; block_minutes: number; block_fee: number; daily_cap: number | null; overnight_fee: number; lost_ticket_fee: number; overtime_fee: number; day_pass_fee: number; month_pass_fee: number; windows: { start_minute: number; end_minute: number }[] }
type Version = { id: string; version_number: number; active_from: string; rules: PriceRule[] }
type FeePreview = { total: number; currency: string; lines: { code: string; amount: number; quantity: number }[] }
type Tab = 'products' | 'pricing' | 'classes'
type IntegerDraft = number | ''

function integerDraft(value: string): IntegerDraft {
  return value === '' ? '' : Number(value)
}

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
    setClasses(nextClasses); setProducts(nextProducts); setVersions(nextVersions)
    setQuotas(nextQuotas)
    if (!classId && nextClasses.length) setClassId(nextClasses[0].id)
  }
  useEffect(() => { void refresh().catch(e => setError(e instanceof Error ? e.message : 'Không tải được dữ liệu.')) }, [])

  async function save(action: () => Promise<unknown>) {
    setBusy(true); setError(''); setMessage('')
    try { await action(); await refresh(); setMessage('Đã lưu.') }
    catch (e) { setError(e instanceof Error ? e.message : 'Lưu thất bại.') }
    finally { setBusy(false) }
  }

  function saveVersion() {
    const selected = classes.find(item => item.id === classId)
    const previous = versions[0]?.rules.flatMap(rule => {
      const previousClass = classes.find(item => item.code === rule.customer_class)
      if (!previousClass || (rule.vehicle_type === vehicleType && rule.ticket_kind === kind && previousClass.id === classId)) return []
      return [{ ...rule, customer_class_id: previousClass.id }]
    }) ?? []
    if (!selected) { setError('Chọn hạng khách trước khi lưu.'); return }
    const rule = { vehicle_type: vehicleType, ticket_kind: kind, customer_class_id: classId, free_minutes: Number(freeMinutes), initial_minutes: Number(initialMinutes), initial_fee: Number(initialFee), block_minutes: Number(blockMinutes), block_fee: Number(blockFee), daily_cap: dailyCap === '' ? null : Number(dailyCap), overnight_fee: Number(overnightFee), lost_ticket_fee: Number(lostTicketFee), overtime_fee: Number(overtimeFee), day_pass_fee: Number(dayPassFee), month_pass_fee: Number(monthPassFee) }
    void save(() => apiClient.post('/api/v1/pricing/versions', { active_from: new Date().toISOString(), rules: [...previous, rule] }))
  }

  return <section className="card card-polished">
    <div className="card-head">
      <div>
        <span className="card-kicker">TARIFFS & QUOTAS</span>
        <h2>Cấu hình vé và giá</h2>
      </div>
    </div>
    <div role="tablist" className="tabs">
      <button type="button" role="tab" aria-selected={tab === 'products'} className={tab === 'products' ? 'active' : ''} onClick={() => setTab('products')}>Loại vé</button>
      <button type="button" role="tab" aria-selected={tab === 'pricing'} className={tab === 'pricing' ? 'active' : ''} onClick={() => setTab('pricing')}>Bảng giá</button>
      <button type="button" role="tab" aria-selected={tab === 'classes'} className={tab === 'classes' ? 'active' : ''} onClick={() => setTab('classes')}>Hạng khách</button>
    </div>
    {error && <Alert variant="error">{error}</Alert>}{message && <Alert variant="success">{message}</Alert>}
    {tab === 'classes' && <div className="stack">
      <form className="stack" onSubmit={e => { e.preventDefault(); void save(() => apiClient.post('/api/v1/pricing/customer-classes', { code: classCode, name: className, discount_percent: Number(discount) })) }}>
        <div className="form-grid">
          <label className="field"><span>Mã hạng</span><input required maxLength={40} value={classCode} onChange={e => setClassCode(e.target.value)} /></label>
          <label className="field"><span>Tên hạng</span><input required maxLength={120} value={className} onChange={e => setClassName(e.target.value)} /></label>
          <label className="field"><span>Giảm giá (%)</span><input required type="number" min="0" max="100" value={discount} onChange={e => setDiscount(integerDraft(e.target.value))} /></label>
        </div>
        <div><button className="btn btn-primary" disabled={busy}>Tạo hạng khách</button></div>
      </form>
      <ul className="rich-list">{classes.map(item => <li key={item.id} className="rich-row">{item.code} — {item.name} — {item.discount_percent}%</li>)}</ul>
      <form className="stack" style={{ marginTop: 12, paddingTop: 16, borderTop: '1px solid var(--border)' }} onSubmit={e => { e.preventDefault(); void save(() => apiClient.put('/api/v1/tickets/quotas', { customer_class_id: classId, vehicle_type: vehicleType, max_active: Number(maxActive) })) }}>
        <h3>Hạn mức hạng khách</h3>
        <div className="form-grid">
          <label className="field"><span>Hạng khách</span><select value={classId} onChange={e => setClassId(e.target.value)}>{classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="field"><span>Loại xe</span><select value={vehicleType} onChange={e => setVehicleType(e.target.value)}><option value="CAR">Ô tô</option><option value="MOTORBIKE">Xe máy</option><option value="BICYCLE">Xe đạp</option></select></label>
          <label className="field"><span>Số xe tối đa</span><input required type="number" step="1" min="0" value={maxActive} onChange={e => setMaxActive(integerDraft(e.target.value))} /></label>
        </div>
        <div><button className="btn btn-primary" disabled={busy || !classId}>Lưu hạn mức</button></div>
      </form>
      <ul className="rich-list">{quotas.map(item => <li key={item.id} className="rich-row">{classes.find(c => c.id === item.customer_class_id)?.name ?? item.customer_class_id} / {item.vehicle_type}: {item.max_active}</li>)}</ul>
    </div>}
    {tab === 'products' && <div className="stack">
      <form className="stack" onSubmit={e => { e.preventDefault(); void save(() => apiClient.post('/api/v1/pricing/ticket-products', { code: productCode, name: productName, kind, vehicle_type: vehicleType })) }}>
        <div className="form-grid">
          <label className="field"><span>Mã vé</span><input required maxLength={40} value={productCode} onChange={e => setProductCode(e.target.value)} /></label>
          <label className="field"><span>Tên vé</span><input required maxLength={120} value={productName} onChange={e => setProductName(e.target.value)} /></label>
          <label className="field"><span>Loại</span><select value={kind} onChange={e => setKind(e.target.value)}><option value="HOURLY">Theo giờ</option><option value="DAILY">Ngày</option><option value="MONTHLY">Tháng</option><option value="NIGHT">Đêm</option></select></label>
          <label className="field"><span>Loại xe</span><select value={vehicleType} onChange={e => setVehicleType(e.target.value)}><option value="CAR">Ô tô</option><option value="MOTORBIKE">Xe máy</option><option value="BICYCLE">Xe đạp</option></select></label>
        </div>
        <div><button className="btn btn-primary" disabled={busy}>Tạo loại vé</button></div>
      </form>
      <ul className="rich-list">{products.map(item => <li key={item.id} className="rich-row">{item.code} — {item.name} — {item.kind} / {item.vehicle_type}</li>)}</ul>
    </div>}
    {tab === 'pricing' && <div className="stack">
      <p className="muted">Mỗi lần lưu tạo một phiên bản giá mới. Phiên bản đã có không bị sửa.</p>
      <form className="stack" onSubmit={e => { e.preventDefault(); saveVersion() }}>
        <div className="form-grid">
          <label className="field"><span>Loại xe</span><select value={vehicleType} onChange={e => setVehicleType(e.target.value)}><option value="CAR">Ô tô</option><option value="MOTORBIKE">Xe máy</option><option value="BICYCLE">Xe đạp</option></select></label>
          <label className="field"><span>Loại vé</span><select value={kind} onChange={e => setKind(e.target.value)}><option value="HOURLY">Theo giờ</option><option value="DAILY">Ngày</option><option value="MONTHLY">Tháng</option><option value="NIGHT">Đêm</option></select></label>
          <label className="field"><span>Hạng khách</span><select required value={classId} onChange={e => setClassId(e.target.value)}>{classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="field"><span>Miễn phí (phút)</span><input required type="number" step="1" min="0" value={freeMinutes} onChange={e => setFreeMinutes(integerDraft(e.target.value))} /></label>
          <label className="field"><span>Khối đầu (phút)</span><input required type="number" step="1" min="1" value={initialMinutes} onChange={e => setInitialMinutes(integerDraft(e.target.value))} /></label>
          <label className="field"><span>Giá khối đầu (VND)</span><input required type="number" step="1" min="0" value={initialFee} onChange={e => setInitialFee(integerDraft(e.target.value))} /></label>
          <label className="field"><span>Khối tiếp theo (phút)</span><input required type="number" step="1" min="1" value={blockMinutes} onChange={e => setBlockMinutes(integerDraft(e.target.value))} /></label>
          <label className="field"><span>Giá khối tiếp theo (VND)</span><input required type="number" step="1" min="0" value={blockFee} onChange={e => setBlockFee(integerDraft(e.target.value))} /></label>
          <label className="field"><span>Trần ngày (VND)</span><input type="number" min="0" value={dailyCap} onChange={e => setDailyCap(e.target.value)} /></label>
          <label className="field"><span>Phí qua đêm (VND)</span><input required type="number" step="1" min="0" value={overnightFee} onChange={e => setOvernightFee(integerDraft(e.target.value))} /></label>
          <label className="field"><span>Phí mất vé (VND)</span><input required type="number" step="1" min="0" value={lostTicketFee} onChange={e => setLostTicketFee(integerDraft(e.target.value))} /></label>
          <label className="field"><span>Phí quá giờ (VND)</span><input required type="number" step="1" min="0" value={overtimeFee} onChange={e => setOvertimeFee(integerDraft(e.target.value))} /></label>
          <label className="field"><span>Giá vé ngày (VND)</span><input required type="number" step="1" min="0" value={dayPassFee} onChange={e => setDayPassFee(integerDraft(e.target.value))} /></label>
          <label className="field"><span>Giá vé tháng (VND)</span><input required type="number" step="1" min="0" value={monthPassFee} onChange={e => setMonthPassFee(integerDraft(e.target.value))} /></label>
        </div>
        <div><button className="btn btn-primary" disabled={busy || !classId}>Tạo phiên bản giá</button></div>
      </form>
      <ul className="rich-list">{versions.map(item => <li key={item.id} className="rich-row">Phiên bản {item.version_number} — {new Date(item.active_from).toLocaleString()} — {item.rules.length} quy tắc</li>)}</ul>
      <div className="stack" style={{ marginTop: 12, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
        <h3>Xem trước phí theo bảng giá đang hiệu lực</h3>
        <div className="form-grid" style={{ maxWidth: 640 }}>
          <label className="field"><span>Giờ vào</span><input type="datetime-local" value={previewStart} onChange={e => setPreviewStart(e.target.value)} /></label>
          <label className="field"><span>Giờ ra</span><input type="datetime-local" value={previewEnd} onChange={e => setPreviewEnd(e.target.value)} /></label>
        </div>
        <div>
          <button type="button" className="btn" disabled={busy || !classId || !previewStart || !previewEnd} onClick={() => {
            setError(''); setFeePreview(null)
            void apiClient.post<FeePreview>('/api/v1/pricing/preview', { vehicle_type: vehicleType, ticket_kind: kind, customer_class_id: classId, check_in: new Date(previewStart).toISOString(), check_out: new Date(previewEnd).toISOString() })
              .then(setFeePreview).catch(e => setError(e instanceof Error ? e.message : 'Không tính được phí.'))
          }}>Tính thử</button>
        </div>
        {feePreview && <div role="status" className="alert alert-info"><div><strong>Tổng: {feePreview.total.toLocaleString('vi-VN')} {feePreview.currency}</strong><ul>{feePreview.lines.map((line, index) => <li key={`${line.code}-${index}`}>{line.code}: {line.amount.toLocaleString('vi-VN')}</li>)}</ul></div></div>}
      </div>
    </div>}
  </section>
}
