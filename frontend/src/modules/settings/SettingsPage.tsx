import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { apiClient } from '../../api/client.ts'
import { Alert } from '../../components/ui/Alert.tsx'
import { can } from '../../lib/permissions.ts'
import { useAuth } from '../auth/AuthContext.tsx'
import { AccessRules } from './AccessRules.tsx'
import { MonthlyTickets } from './MonthlyTickets.tsx'
import { PreferencesEditor } from './PreferencesEditor.tsx'
import { PricingSettings } from './PricingSettings.tsx'

type SettingsTabId = 'tariffs' | 'passes' | 'access' | 'buildings' | 'preferences'

interface SettingsTabItem {
  id: SettingsTabId
  label: string
  kicker: string
}

export function SettingsPage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [notice, setNotice] = useState('')
  const [noticeError, setNoticeError] = useState('')
  const [busy, setBusy] = useState(false)

  const mayManageBuildings = can(user, 'buildings.manage')
  const mayManageLot = can(user, 'lot-settings.manage')
  const hasBuildingContext = mayManageLot && Boolean(user?.building_id)

  const tabs = useMemo<SettingsTabItem[]>(() => {
    const items: SettingsTabItem[] = []
    if (hasBuildingContext) {
      items.push(
        { id: 'tariffs', label: 'Vé & Bảng giá', kicker: 'TARIFFS & QUOTAS' },
        { id: 'passes', label: 'Xe vé tháng', kicker: 'RESIDENT MONTHLY PASSES' },
        { id: 'access', label: 'Cho phép / Từ chối', kicker: 'VEHICLE ACCESS CONTROL' },
      )
    }
    if (mayManageBuildings) {
      items.push({ id: 'buildings', label: 'Quản lý tòa nhà', kicker: 'HẠ TẦNG TÒA NHÀ' })
    }
    items.push({ id: 'preferences', label: 'Ngôn ngữ', kicker: 'WORKSPACE PREFERENCES' })
    return items
  }, [hasBuildingContext, mayManageBuildings])

  const requestedTab = searchParams.get('tab')
  const activeTab: SettingsTabId = tabs.some((item) => item.id === requestedTab)
    ? (requestedTab as SettingsTabId)
    : tabs[0].id

  const selectTab = (tabId: SettingsTabId) => {
    setSearchParams({ tab: tabId }, { replace: true })
  }

  return (
    <div className="data-page settings-page">
      <header className="settings-hero">
        <div className="settings-hero-copy">
          <span className="settings-hero-kicker">SYSTEM SETTINGS · VISIONPARK</span>
          <h1>Cài đặt hệ thống</h1>
          <p>
            {hasBuildingContext
              ? 'Quản lý loại vé, bảng giá, xe vé tháng, danh sách cho phép/từ chối và tùy chọn ngôn ngữ cho tòa nhà.'
              : mayManageBuildings
                ? 'Khởi tạo tòa nhà, điều phối quản trị viên tòa nhà và tùy chỉnh ngôn ngữ hiển thị.'
                : 'Tùy chỉnh ngôn ngữ hiển thị cho không gian làm việc của bạn.'}
          </p>
        </div>
      </header>

      {mayManageLot && !hasBuildingContext && (
        <section className="card card-polished settings-context-empty" role="status">
          <span className="card-kicker">CHƯA CÓ PHẠM VI TÒA NHÀ</span>
          <h2>Chưa thể tải cấu hình vận hành</h2>
          <p>
            Tài khoản này chưa được gán tòa nhà. Liên hệ SYSTEM_ADMIN để hoàn tất phân công trước
            khi cấu hình giá và vé tháng.
          </p>
        </section>
      )}

      {tabs.length > 1 && (
        <nav className="settings-nav-tabs" role="tablist" aria-label="Danh mục cài đặt">
          {tabs.map((tab) => {
            const selected = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`settings-tab-btn${selected ? ' is-active' : ''}`}
                onClick={() => selectTab(tab.id)}
              >
                <span className="settings-tab-label">{tab.label}</span>
              </button>
            )
          })}
        </nav>
      )}

      <div className="settings-tab-panel" role="tabpanel">
        {activeTab === 'tariffs' && hasBuildingContext && <PricingSettings />}
        {activeTab === 'passes' && hasBuildingContext && <MonthlyTickets />}
        {activeTab === 'access' && hasBuildingContext && <AccessRules />}

        {activeTab === 'buildings' && mayManageBuildings && (
          <div className="stack">
            <section className="card card-polished stack">
              <div className="card-head">
                <div>
                  <span className="card-kicker">HẠ TẦNG TÒA NHÀ</span>
                  <h2>Tòa nhà</h2>
                </div>
              </div>
              {noticeError && <Alert variant="error">{noticeError}</Alert>}
              {notice && <Alert variant="success">{notice}</Alert>}
              <form
                className="settings-inline-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  setBusy(true)
                  setNotice('')
                  setNoticeError('')
                  void apiClient
                    .post('/api/v1/buildings', { code, name })
                    .then(() => {
                      setCode('')
                      setName('')
                      setNotice('Đã tạo tòa nhà.')
                    })
                    .catch((err) =>
                      setNoticeError(err instanceof Error ? err.message : 'Tạo tòa nhà thất bại.'),
                    )
                    .finally(() => setBusy(false))
                }}
              >
                <div className="settings-form-grid settings-form-grid--2">
                  <label className="field">
                    <span>Mã tòa nhà</span>
                    <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="VD: TOWER_A" />
                  </label>
                  <label className="field">
                    <span>Tên tòa nhà</span>
                    <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="VD: Tòa nhà A" />
                  </label>
                </div>
                <div>
                  <button className="btn m5-btn-emerald" disabled={busy}>
                    Tạo tòa nhà
                  </button>
                </div>
              </form>
            </section>

            <section className="card card-polished settings-context-empty" aria-labelledby="building-settings-title">
              <span className="card-kicker">CẤU HÌNH THEO TÒA NHÀ</span>
              <h2 id="building-settings-title">Giá vé và vé tháng</h2>
              <p>
                API cấu hình giá hiện chỉ cho phép tài khoản <strong>BUILDING_ADMIN</strong> thao tác
                trong tòa nhà được gán. Hãy tạo tòa nhà và gán tài khoản quản lý tòa nhà trước khi cấu
                hình.
              </p>
              <div>
                <Link className="btn m5-btn-emerald" to="/admin/users">
                  Quản lý tài khoản và phân công tòa nhà →
                </Link>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'preferences' && <PreferencesEditor />}
      </div>
    </div>
  )
}
