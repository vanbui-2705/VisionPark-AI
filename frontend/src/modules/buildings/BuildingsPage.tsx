import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { buildingsApi, type Building } from '../../api/buildingsApi.ts'
import { usersApi } from '../../api/services.ts'
import type { ManagedUser } from '../../api/domain.ts'
import { Alert } from '../../components/ui/Alert.tsx'
import { EmptyState } from '../../components/ui/EmptyState.tsx'
import { Spinner } from '../../components/ui/Spinner.tsx'
import { Table } from '../../components/ui/Table.tsx'

export function BuildingsPage() {
  const [buildings, setBuildings] = useState<Building[] | null>(null)
  const [users, setUsers] = useState<ManagedUser[] | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [timezone, setTimezone] = useState('Asia/Ho_Chi_Minh')
  const [adminUsername, setAdminUsername] = useState('')
  const [adminName, setAdminName] = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [temporaryCredentials, setTemporaryCredentials] = useState<{ username: string; password: string } | null>(null)
  const [adminTarget, setAdminTarget] = useState<Building | null>(null)

  const load = async () => {
    setError('')
    try {
      const [nextBuildings, nextUsers] = await Promise.allSettled([buildingsApi.list(), usersApi.list()])
      if (nextBuildings.status === 'rejected') throw nextBuildings.reason
      setBuildings(nextBuildings.value)
      setUsers(nextUsers.status === 'fulfilled' ? nextUsers.value : null)
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tải được danh sách tòa nhà.') }
  }
  useEffect(() => { void load() }, [])

  const visible = useMemo(() => (buildings ?? []).filter((building) =>
    `${building.code} ${building.name} ${building.address}`.toLocaleLowerCase('vi-VN').includes(query.trim().toLocaleLowerCase('vi-VN')),
  ), [buildings, query])

  const create = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError(''); setMessage(''); setTemporaryCredentials(null)
    try {
      const result = await buildingsApi.provision(
        { code: code.trim().toUpperCase(), name: name.trim(), address: address.trim(), timezone: timezone.trim() },
        { username: adminUsername.trim().toLowerCase(), display_name: adminName.trim(), email: adminEmail.trim() || null },
      )
      setBuildings((current) => [...(current ?? []), result.building].sort((a, b) => a.code.localeCompare(b.code)))
      setUsers(null)
      void usersApi.list().then(setUsers).catch(() => setUsers(null))
      setTemporaryCredentials({ username: result.admin.username, password: result.temporary_password })
      setCode(''); setName(''); setAddress(''); setAdminUsername(''); setAdminName(''); setAdminEmail(''); setShowCreate(false)
      setMessage(`Đã tạo tòa nhà ${result.building.name} và tài khoản quản trị tòa nhà. Cấu hình bãi, làn xe và bảng giá trước khi vận hành.`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tạo được tòa nhà.') }
    finally { setBusy(false) }
  }

  const createAdmin = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || !adminTarget) return
    setBusy(true); setError(''); setMessage(''); setTemporaryCredentials(null)
    try {
      const result = await buildingsApi.createAdmin(adminTarget.id, {
        username: adminUsername.trim().toLowerCase(), display_name: adminName.trim(), email: adminEmail.trim() || null,
      })
      setUsers(null)
      void usersApi.list().then(setUsers).catch(() => setUsers(null))
      setTemporaryCredentials({ username: result.user.username, password: result.temporary_password })
      setMessage(`Đã tạo quản trị viên cho tòa nhà ${adminTarget.name}.`)
      setAdminTarget(null); setAdminUsername(''); setAdminName(''); setAdminEmail('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tạo được quản trị viên tòa nhà.') }
    finally { setBusy(false) }
  }

  const toggle = async (building: Building) => {
    const action = building.is_active ? 'khóa' : 'mở khóa'
    if (!window.confirm(`Xác nhận ${action} tòa nhà ${building.name}?`)) return
    setBusy(true); setError(''); setMessage('')
    try {
      const updated = await buildingsApi.setActive(building.id, !building.is_active)
      setBuildings((current) => current?.map((item) => item.id === updated.id ? updated : item) ?? [])
      setMessage(`Đã ${action} tòa nhà ${building.name}.`)
    } catch (reason) { setError(reason instanceof Error ? reason.message : `Không thể ${action} tòa nhà.`) }
    finally { setBusy(false) }
  }

  return <div className="data-page buildings-page">
    <section className="data-hero data-hero--forest">
      <div className="data-hero-copy">
        <span className="data-kicker">SYSTEM ADMIN · DANH MỤC HỆ THỐNG</span>
        <h2>Quản lý tòa nhà</h2>
        <p>Tạo và theo dõi các tòa nhà thuộc hệ thống. Mỗi tòa nhà có cấu hình bãi, làn xe và tài khoản riêng.</p>
      </div>
      <button type="button" className="btn btn-secondary" onClick={() => { setAdminTarget(null); setShowCreate((value) => !value) }}>{showCreate ? 'Đóng biểu mẫu' : '+ Tạo tòa nhà'}</button>
    </section>

    {error && <Alert variant="error">{error}</Alert>}
    {message && <Alert variant="success">{message}</Alert>}
    {temporaryCredentials && <div className="alert alert-info" role="status">
      <strong>Thông tin đăng nhập quản trị tòa nhà (chỉ hiển thị lần này)</strong>
      <p>Tên đăng nhập: <code>{temporaryCredentials.username}</code></p>
      <p>Mật khẩu tạm: <code>{temporaryCredentials.password}</code></p>
      <p>Hãy lưu và gửi an toàn cho quản trị viên. Tài khoản phải đổi mật khẩu ở lần đăng nhập đầu.</p>
    </div>}

    {showCreate && <form className="card card-polished stack" onSubmit={(event) => void create(event)}>
      <span className="card-kicker">TẠO TÒA NHÀ VÀ QUẢN TRỊ VIÊN</span>
      <h3>Thông tin tòa nhà</h3>
      <div className="form-grid">
        <label className="field"><span>Mã tòa nhà</span><input required maxLength={64} pattern="[A-Za-z0-9_-]+" value={code} onChange={(event) => setCode(event.target.value)} placeholder="VD: TOWER_A" /></label>
        <label className="field"><span>Tên tòa nhà</span><input required maxLength={255} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label className="field"><span>Địa chỉ</span><input maxLength={512} value={address} onChange={(event) => setAddress(event.target.value)} /></label>
        <label className="field"><span>Múi giờ IANA</span><input required value={timezone} onChange={(event) => setTimezone(event.target.value)} /></label>
      </div>
      <h3>Quản trị viên tòa nhà</h3>
      <div className="form-grid">
        <label className="field"><span>Tên đăng nhập admin</span><input required minLength={3} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,63}" autoComplete="off" value={adminUsername} onChange={(event) => setAdminUsername(event.target.value)} /></label>
        <label className="field"><span>Họ tên admin</span><input required maxLength={120} value={adminName} onChange={(event) => setAdminName(event.target.value)} /></label>
        <label className="field"><span>Email admin</span><input type="email" maxLength={254} value={adminEmail} onChange={(event) => setAdminEmail(event.target.value)} /></label>
      </div>
      <p className="muted">Hệ thống tạo mật khẩu tạm sau khi lưu. Admin tòa nhà phải đổi mật khẩu ở lần đăng nhập đầu.</p>
      <div><button className="btn btn-primary" disabled={busy}>Tạo tòa nhà và admin</button></div>
    </form>}

    {adminTarget && <form className="card card-polished stack" onSubmit={(event) => void createAdmin(event)}>
      <span className="card-kicker">TÒA NHÀ {adminTarget.code}</span>
      <h3>Tạo quản trị viên cho {adminTarget.name}</h3>
      <div className="form-grid">
        <label className="field"><span>Tên đăng nhập admin</span><input required minLength={3} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,63}" autoComplete="off" value={adminUsername} onChange={(event) => setAdminUsername(event.target.value)} /></label>
        <label className="field"><span>Họ tên admin</span><input required maxLength={120} value={adminName} onChange={(event) => setAdminName(event.target.value)} /></label>
        <label className="field"><span>Email admin</span><input type="email" maxLength={254} value={adminEmail} onChange={(event) => setAdminEmail(event.target.value)} /></label>
      </div>
      <div className="row-actions"><button type="submit" className="btn btn-primary" disabled={busy}>Tạo admin cho tòa nhà</button><button type="button" className="btn" onClick={() => setAdminTarget(null)}>Hủy</button></div>
    </form>}

    <section className="data-filter-card data-filter-card--compact">
      <span className="data-section-kicker">DANH SÁCH TÒA NHÀ</span>
      <label className="field"><span>Tìm theo mã, tên hoặc địa chỉ</span><input value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    </section>
    {buildings === null ? error ? <button type="button" className="btn" onClick={() => void load()}>Tải lại danh sách</button> : <Spinner /> : visible.length === 0 ? <EmptyState title={query ? 'Không tìm thấy tòa nhà phù hợp' : 'Chưa có tòa nhà'} /> : <section className="data-table-card">
      <div className="data-table-head"><div><span className="data-section-kicker">BUILDINGS</span><h3>{visible.length} tòa nhà</h3></div></div>
      <Table>
        <thead><tr><th>Mã</th><th>Tòa nhà</th><th>Địa chỉ</th><th>Admin tòa nhà</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
        <tbody>{visible.map((building) => {
          const admins = users?.filter((user) => user.role === 'BUILDING_ADMIN' && user.building_id === building.id)
          return <tr key={building.id}>
          <td className="data-mono"><strong>{building.code}</strong></td>
          <td>{building.name}</td>
          <td>{building.address || '—'}</td>
          <td>{admins === undefined ? '—' : admins.length === 0 ? 'Chưa có admin' : <div className="stack" style={{ gap: 4 }}>{admins.map((admin) => <Link key={admin.id} to={`/admin/users/${admin.id}`} className="data-inline-action">{admin.username}</Link>)}</div>}</td>
          <td><span className={`badge ${building.is_active ? 'badge-success' : 'badge-muted'}`}>{building.is_active ? 'Hoạt động' : 'Đã khóa'}</span></td>
          <td><div className="row-actions"><button type="button" className="data-inline-action" disabled={busy || !building.is_active} onClick={() => { setShowCreate(false); setAdminTarget(building); setAdminUsername(''); setAdminName(''); setAdminEmail('') }}>Thêm admin</button><button type="button" className="data-inline-action" disabled={busy} onClick={() => void toggle(building)}>{building.is_active ? 'Khóa' : 'Mở khóa'}</button></div></td>
        </tr>})}</tbody>
      </Table>
    </section>}
    <p className="muted">Quản trị viên được tạo cùng tòa nhà. Quản lý các tài khoản khác tại <Link to="/admin/users">Người dùng</Link>.</p>
  </div>
}
