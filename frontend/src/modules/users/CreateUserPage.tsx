import { t as translate } from "../../lib/i18n"
import { useEffect, useId, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ApiError } from '../../api/errors.ts'
import { usersApi } from '../../api/services.ts'
import { apiClient } from '../../api/client.ts'
import { can, managedUserRoles, PERMISSION_MATRIX, USER_ROLE_LABELS } from '../../lib/permissions.ts'
import type { UserRole } from '../../api/types.ts'
import { Alert } from '../../components/ui/Alert.tsx'
import { Button } from '../../components/ui/Button.tsx'
import { Input } from '../../components/ui/Input.tsx'
import { Select } from '../../components/ui/Select.tsx'
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard.ts'
import { useAuth } from '../auth/AuthContext.tsx'

const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,63}$/
const fieldLabels: Record<string, string> = {
  username: 'Tên đăng nhập', display_name: 'Họ và tên', email: 'Email',
  password: 'Mật khẩu', role: 'Vai trò', building_id: 'Tòa nhà', active: 'Trạng thái',
}

function validationMessage(error: ApiError): string {
  const details = error.details as { errors?: { location?: unknown; message?: unknown }[] } | undefined
  const first = details?.errors?.[0]
  if (!first) return error.message
  const location = Array.isArray(first.location) ? first.location : []
  const field = location.find((part): part is string => typeof part === 'string' && part in fieldLabels)
  const label = field ? fieldLabels[field] : 'Dữ liệu gửi lên'
  const message = typeof first.message === 'string' ? first.message : error.message
  if (field === 'username') return `${label}: dùng 3–64 ký tự a–z, 0–9, dấu chấm, gạch dưới hoặc gạch ngang; bắt đầu bằng chữ hoặc số.`
  if (field === 'password') return `${label}: cần 8–128 ký tự.`
  if (field === 'display_name') return `${label}: cần 1–120 ký tự.`
  if (field === 'email') return `${label}: địa chỉ email không hợp lệ hoặc quá 254 ký tự.`
  return `${label}: ${message}`
}

export function CreateUserPage() {
  const nav = useNavigate()
  const { user } = useAuth()
  const passwordId = useId()
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [selectedRole, setSelectedRole] = useState<UserRole>()
  const [active, setActive] = useState(true)
  const [buildingId, setBuildingId] = useState('')
  const [buildings, setBuildings] = useState<{ id: string; name: string }[]>([])
  const [show, setShow] = useState(false)
  const [touched, setTouched] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const allowedRoles = managedUserRoles(user)
  const role = selectedRole && allowedRoles.includes(selectedRole) ? selectedRole : allowedRoles[0]
  const needsBuilding = role === 'BUILDING_ADMIN'
  const dirty = !!displayName.trim() || !!username.trim() || !!email.trim() || !!password || !!confirm
  useUnsavedGuard(dirty)
  useEffect(() => {
    if (needsBuilding) {
      apiClient
        .get<{ id: string; name: string; is_active?: boolean }[]>('/api/v1/buildings')
        .then((items) => setBuildings(items.filter((item) => item.is_active !== false)))
        .catch(() => setErr('Không tải được tòa nhà.'))
    }
  }, [needsBuilding])

  const perms = PERMISSION_MATRIX.map((p) => ({
    ...p,
    granted: Boolean(role && can({ id: '', username: '', display_name: '', active, role }, p.perm)),
  }))

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!displayName.trim() || !username.trim() || !password) { setErr(translate("Vui lòng điền các trường bắt buộc.")); return }
    if (password !== confirm) { setErr(translate("Mật khẩu xác nhận không khớp.")); return }
    if (!usernamePattern.test(username.trim().toLowerCase())) { setErr('Tên đăng nhập: dùng 3–64 ký tự a–z, 0–9, dấu chấm, gạch dưới hoặc gạch ngang; bắt đầu bằng chữ hoặc số.'); return }
    if (displayName.trim().length > 120) { setErr('Họ và tên tối đa 120 ký tự.'); return }
    if (email.trim() && (email.trim().length > 254 || !/^[^@\s]+@[^@\s]+$/.test(email.trim()))) { setErr('Email không hợp lệ hoặc quá 254 ký tự.'); return }
    if (password.length < 8 || password.length > 128) { setErr('Mật khẩu cần 8–128 ký tự.'); return }
    if (!role) return
    if (needsBuilding && !buildingId) { setErr('Chọn tòa nhà cho quản trị tòa nhà.'); return }
    setLoading(true)
    setErr(null)
    try {
      await usersApi.create({ username: username.trim(), display_name: displayName.trim(), email: email.trim() || null, password, role, ...(needsBuilding ? { building_id: buildingId } : {}), active })
      nav('/admin/users')
    } catch (e2: unknown) {
      if (e2 instanceof ApiError && e2.status === 409) setErr(translate("Tên đăng nhập hoặc email đã tồn tại."))
      else if (e2 instanceof ApiError && e2.status === 422 && e2.code === 'VALIDATION_ERROR') setErr(validationMessage(e2))
      else setErr(e2 instanceof Error ? e2.message : translate("Tạo tài khoản thất bại."))
    } finally { setLoading(false) }
  }

  return (
    <div className="data-page">
      <section className="data-hero data-hero--forest">
        <div className="data-hero-copy">
          <span className="data-kicker">USER PROVISIONING · VISIONPARK</span>
          <h2>{needsBuilding ? translate("Cấp tài khoản quản trị tòa nhà") : translate("Tạo tài khoản nhân viên")}</h2>
          <p>{translate("Quản lý tài khoản và vai trò, trạng thái hoạt động và hồ sơ vận hành.")}</p>
        </div>
        <Link to="/admin/users" className="btn btn-secondary">{translate("Hủy")}</Link>
      </section>
      {err ? <Alert variant="error">{err}</Alert> : null}
      <form onSubmit={onSubmit} noValidate className="stack">
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <section className="card card-polished stack">
            <span className="card-kicker">IDENTITY</span>
            <h3 style={{ margin: '0 0 8px' }}>{translate("Thông tin cá nhân")}</h3>
            <Input label={translate("Họ và tên *")} value={displayName} onChange={(e) => setDisplayName(e.target.value)} error={touched && !displayName.trim() ? translate("Không được để trống") : undefined} />
            <Input label={translate("Tên đăng nhập *")} value={username} onChange={(e) => setUsername(e.target.value)} error={touched && !username.trim() ? translate("Không được để trống") : undefined} />
            <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </section>
          <section className="card card-polished stack">
            <span className="card-kicker">CREDENTIALS</span>
            <h3 style={{ margin: '0 0 8px' }}>{translate("Bảo mật")}</h3>
            <div className="field">
              <label htmlFor={passwordId}>{translate("Mật khẩu *")}</label>
              <div className="input-with-action">
                <input id={passwordId} name="password" autoComplete="new-password" type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShow((v) => !v)}>{show ? translate("Ẩn") : translate("Hiện")}</button>
              </div>
            </div>
            <Input label={translate("Xác nhận mật khẩu *")} type={show ? 'text' : 'password'} value={confirm} onChange={(e) => setConfirm(e.target.value)} error={touched && password !== confirm ? translate("Không khớp") : undefined} />
          </section>
        </div>
        <section className="card card-polished stack">
          <span className="card-kicker">ROLE & ACCESS</span>
          <h3 style={{ margin: '0 0 8px' }}>{translate("Vai trò")}</h3>
          <div className="form-grid">
            <Select label={translate("Vai trò *")} value={role ?? ''} disabled={allowedRoles.length < 2} onChange={(e) => setSelectedRole(e.target.value as UserRole)}>
              {allowedRoles.map(option => <option key={option} value={option}>{USER_ROLE_LABELS[option]}</option>)}
            </Select>
            {needsBuilding && (
              <Select label="Tòa nhà" value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
                <option value="">Chọn tòa nhà</option>
                {buildings.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </Select>
            )}
          </div>
          <div className="perm-list">
            {perms.map((p) => <div key={p.perm} className="perm-row"><span>{translate(p.label)}</span><span>{p.granted ? '✓' : '✗'}</span></div>)}
          </div>
          <label className="checkbox"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{translate("Kích hoạt tài khoản")}</label>
        </section>
        <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
          <Link to="/admin/users" className="btn">{translate("Hủy")}</Link>
          <Button type="submit" variant="primary" loading={loading} disabled={!role}>{translate("Tạo tài khoản")}</Button>
        </div>
      </form>
    </div>
  )
}
