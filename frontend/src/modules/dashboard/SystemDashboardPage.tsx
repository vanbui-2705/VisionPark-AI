import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { buildingsApi, type Building } from '../../api/buildingsApi.ts'
import { usersApi } from '../../api/services.ts'
import type { ManagedUser } from '../../api/domain.ts'
import { healthApi } from '../../api/healthApi.ts'
import type { HealthStatus } from '../../api/types.ts'
import { Alert } from '../../components/ui/Alert.tsx'
import { Spinner } from '../../components/ui/Spinner.tsx'

export function SystemDashboardPage() {
  const [buildings, setBuildings] = useState<Building[] | null>(null)
  const [users, setUsers] = useState<ManagedUser[] | null>(null)
  const [health, setHealth] = useState<HealthStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void Promise.allSettled([buildingsApi.list(), usersApi.list(), healthApi.ready()]).then(([buildingResult, userResult, healthResult]) => {
      if (!active) return
      if (buildingResult.status === 'fulfilled') setBuildings(buildingResult.value)
      if (userResult.status === 'fulfilled') setUsers(userResult.value)
      if (healthResult.status === 'fulfilled') setHealth(healthResult.value)
      if ([buildingResult, userResult, healthResult].some((result) => result.status === 'rejected')) {
        setError('Một số dữ liệu hệ thống chưa tải được. Hãy tải lại trang để thử lại.')
      }
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  if (loading) return <Spinner />

  const activeBuildings = buildings?.filter((item) => item.is_active).length
  const buildingAdmins = users?.filter((item) => item.role === 'BUILDING_ADMIN').length
  const activeUsers = users?.filter((item) => item.active).length
  const databaseReady = health?.database?.ready
  const alprReady = health?.alpr?.ready

  return <div className="data-page system-dashboard">
    <section className="data-hero data-hero--forest system-dashboard-hero">
      <div className="data-hero-copy">
        <span className="data-kicker">VISIONPARK · SYSTEM ADMIN</span>
        <h2>Tổng quan hệ thống</h2>
        <p>Quản lý danh mục tòa nhà, tài khoản và tình trạng dịch vụ trên toàn hệ thống.</p>
      </div>
      <Link to="/admin/buildings" className="btn btn-secondary">Quản lý tòa nhà</Link>
    </section>

    {error && <Alert variant="warning">{error}</Alert>}

    <section className="system-dashboard-metrics" aria-label="Số liệu hệ thống">
      <div className="system-dashboard-metric"><span>Tòa nhà</span><strong>{buildings?.length ?? '—'}</strong><small>{activeBuildings == null ? 'Chưa tải được' : `${activeBuildings} đang hoạt động`}</small></div>
      <div className="system-dashboard-metric"><span>Tài khoản</span><strong>{users?.length ?? '—'}</strong><small>{activeUsers == null ? 'Chưa tải được' : `${activeUsers} đang hoạt động`}</small></div>
      <div className="system-dashboard-metric"><span>Admin tòa nhà</span><strong>{buildingAdmins ?? '—'}</strong><small>Quản trị theo tòa nhà</small></div>
      <div className="system-dashboard-metric"><span>Dịch vụ</span><strong className="system-dashboard-service">{databaseReady === undefined ? 'Chưa rõ' : databaseReady ? 'DB sẵn sàng' : 'DB lỗi'}</strong><small>{alprReady === undefined ? 'ALPR chưa rõ' : alprReady ? 'ALPR sẵn sàng' : 'ALPR chưa sẵn sàng'}</small></div>
    </section>

    <div className="system-dashboard-columns">
      <section className="card card-polished system-dashboard-panel">
        <div className="system-dashboard-panel-head"><div><span className="card-kicker">DANH MỤC</span><h3>Tòa nhà đã tạo</h3></div><Link to="/admin/buildings">Xem tất cả</Link></div>
        {buildings === null ? <p className="muted">Không tải được danh sách tòa nhà.</p> : buildings.length === 0 ? <p className="muted">Chưa có tòa nhà. Hãy tạo tòa nhà đầu tiên.</p> : <ul className="system-dashboard-building-list">
          {buildings.slice(0, 6).map((building) => <li key={building.id}>
            <div><strong>{building.name}</strong><small>{building.code} · {building.address || 'Chưa có địa chỉ'}</small></div>
            <span className={`badge ${building.is_active ? 'badge-success' : 'badge-muted'}`}>{building.is_active ? 'Hoạt động' : 'Đã khóa'}</span>
          </li>)}
        </ul>}
      </section>
      <section className="card card-polished system-dashboard-panel">
        <span className="card-kicker">QUẢN TRỊ HỆ THỐNG</span>
        <h3>Công việc chính</h3>
        <div className="system-dashboard-actions">
          <Link to="/admin/buildings">Tạo và quản lý tòa nhà <span>→</span></Link>
          <Link to="/admin/users">Quản lý tài khoản <span>→</span></Link>
          <Link to="/admin/roles">Vai trò và phân quyền <span>→</span></Link>
          <Link to="/admin/system">Tình trạng hệ thống <span>→</span></Link>
          <Link to="/admin/audit-logs">Nhật ký quản trị <span>→</span></Link>
        </div>
      </section>
    </div>
  </div>
}
