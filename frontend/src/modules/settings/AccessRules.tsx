import { useEffect, useState } from 'react'
import { apiClient } from '../../api/client.ts'
import { Alert } from '../../components/ui/Alert.tsx'
import { EmptyState } from '../../components/ui/EmptyState.tsx'

type AccessRule = {
  id: string
  normalized_plate: string | null
  ticket_code: string | null
  decision: 'ALLOW' | 'DENY'
  reason: string
  active: boolean
}

export function AccessRules() {
  const [rules, setRules] = useState<AccessRule[]>([])
  const [identifierType, setIdentifierType] = useState<'plate' | 'ticket'>('plate')
  const [identifier, setIdentifier] = useState('')
  const [decision, setDecision] = useState<'ALLOW' | 'DENY'>('DENY')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function refresh() {
    setRules(await apiClient.get<AccessRule[]>('/api/v1/tickets/access-rules'))
  }

  useEffect(() => {
    void refresh().catch((value) =>
      setError(value instanceof Error ? value.message : 'Không tải được quy tắc truy cập.'),
    )
  }, [])

  async function createRule() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await apiClient.post('/api/v1/tickets/access-rules', {
        normalized_plate: identifierType === 'plate' ? identifier : null,
        ticket_code: identifierType === 'ticket' ? identifier : null,
        decision,
        reason,
      })
      setIdentifier('')
      setReason('')
      await refresh()
      setNotice('Đã thêm quy tắc truy cập.')
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Không lưu được quy tắc.')
    } finally {
      setBusy(false)
    }
  }

  async function toggle(rule: AccessRule) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await apiClient.patch(`/api/v1/tickets/access-rules/${rule.id}`, { active: !rule.active })
      await refresh()
      setNotice(rule.active ? 'Đã ngừng áp dụng quy tắc.' : 'Đã kích hoạt quy tắc.')
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Không cập nhật được quy tắc.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card card-polished stack settings-section-card">
      <div className="card-head">
        <div>
          <span className="card-kicker">VEHICLE ACCESS CONTROL</span>
          <h2>Danh sách cho phép / từ chối</h2>
        </div>
      </div>
      <p className="muted settings-card-desc">
        Quy tắc được lưu riêng theo tòa nhà. Quy tắc từ chối sẽ chặn check-in trước khi mở barrier.
      </p>

      {error ? <Alert variant="error">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      <form
        className="settings-form-box stack"
        onSubmit={(event) => {
          event.preventDefault()
          void createRule()
        }}
      >
        <div className="settings-form-grid settings-form-grid--3">
          <label className="field">
            <span>Loại định danh</span>
            <select
              value={identifierType}
              onChange={(event) => setIdentifierType(event.target.value as 'plate' | 'ticket')}
            >
              <option value="plate">Biển số</option>
              <option value="ticket">Mã vé/thẻ</option>
            </select>
          </label>
          <label className="field">
            <span>{identifierType === 'plate' ? 'Biển số' : 'Mã vé/thẻ'}</span>
            <input
              required
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder={identifierType === 'plate' ? 'VD: 30A-999.99' : 'VD: CARD-001'}
            />
          </label>
          <label className="field">
            <span>Quyết định</span>
            <select
              value={decision}
              onChange={(event) => setDecision(event.target.value as 'ALLOW' | 'DENY')}
            >
              <option value="DENY">Từ chối</option>
              <option value="ALLOW">Cho phép</option>
            </select>
          </label>
        </div>

        <div className="settings-access-row2">
          <label className="field">
            <span>Lý do</span>
            <input
              required
              minLength={3}
              maxLength={255}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Nhập lý do áp dụng quy tắc (tối thiểu 3 ký tự)"
            />
          </label>
          <button
            className="btn m5-btn-emerald settings-aligned-btn"
            disabled={busy || !identifier.trim() || reason.trim().length < 3}
          >
            Thêm quy tắc
          </button>
        </div>
      </form>

      {rules.length > 0 ? (
        <div className="table-wrap settings-table-wrap">
          <table className="m5-table settings-table">
            <thead>
              <tr>
                <th>Định danh</th>
                <th>Quyết định</th>
                <th>Lý do</th>
                <th>Trạng thái</th>
                <th className="is-num">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.id}>
                  <td className="data-mono m5-cell-strong">
                    {rule.normalized_plate ?? rule.ticket_code}
                  </td>
                  <td>
                    <span className={`m5-badge ${rule.decision === 'DENY' ? 'm5-badge--red' : 'm5-badge--emerald'}`}>
                      {rule.decision === 'DENY' ? 'Từ chối' : 'Cho phép'}
                    </span>
                  </td>
                  <td>{rule.reason}</td>
                  <td>
                    <span className={`m5-badge ${rule.active ? 'm5-badge--emerald' : 'm5-badge--muted'}`}>
                      {rule.active ? 'Đang áp dụng' : 'Đã tắt'}
                    </span>
                  </td>
                  <td className="is-num">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() => void toggle(rule)}
                    >
                      {rule.active ? 'Tắt' : 'Bật'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          title="Chưa có quy tắc truy cập"
          description="Thêm biển số hoặc mã thẻ vào danh sách cho phép hoặc từ chối riêng cho tòa nhà này."
        />
      )}
    </section>
  )
}
