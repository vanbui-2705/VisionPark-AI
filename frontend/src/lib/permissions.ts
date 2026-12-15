import type { CurrentUser, UserRole } from '../api/types.ts'

export type Permission =
  | 'dashboard.read'
  | 'buildings.manage'
  | 'operations.report.read'
  | 'finance.report.read'
  | 'station.use'
  | 'station.history.read'
  | 'detections.read'
  | 'detections.confirm'
  | 'checkin.create'
  | 'checkout.create'
  | 'transactions.read'
  | 'transactions.operations.read'
  | 'lanes.read'
  | 'lanes.create'
  | 'lanes.update'
  | 'lanes.manage'
  | 'users.read'
  | 'users.manage'
  | 'lot-settings.manage'
  | 'roles.read'
  | 'permissions.read'
  | 'alpr.read'
  | 'alpr.test'
  | 'audit.read'
  | 'audit.operations.read'
  | 'errors.read'
  | 'system.read'
  | 'profile.read'
  | 'profile.update'
  | 'settings.update'
  | 'notifications.read'
  | 'help.read'
  | 'docs.read'
  | 'ui-kit.read'

export interface PermissionEntry {
  perm: Permission
  label: string
  admin: boolean
  buildingAdmin: boolean
  operator: boolean
  accountant: boolean
}

export const PERMISSION_MATRIX: PermissionEntry[] = [
  { perm: 'dashboard.read', label: 'Dashboard', admin: true, buildingAdmin: true, operator: false, accountant: true },
  { perm: 'buildings.manage', label: 'Quản lý tòa nhà', admin: true, buildingAdmin: false, operator: false, accountant: false },
  { perm: 'operations.report.read', label: 'Báo cáo vận hành tòa nhà', admin: false, buildingAdmin: true, operator: false, accountant: false },
  { perm: 'finance.report.read', label: 'Báo cáo doanh thu', admin: false, buildingAdmin: true, operator: false, accountant: true },
  { perm: 'station.use', label: 'Quét biển số', admin: false, buildingAdmin: false, operator: true, accountant: false },
  { perm: 'station.history.read', label: 'Lịch sử station', admin: false, buildingAdmin: true, operator: true, accountant: false },
  { perm: 'detections.read', label: 'Xem detection', admin: false, buildingAdmin: true, operator: true, accountant: false },
  { perm: 'detections.confirm', label: 'Xác nhận / sửa biển số', admin: false, buildingAdmin: false, operator: true, accountant: false },
  { perm: 'checkin.create', label: 'Check-in / đăng ký vào bãi', admin: false, buildingAdmin: false, operator: true, accountant: false },
  { perm: 'checkout.create', label: 'Thu tiền / cho xe ra', admin: false, buildingAdmin: false, operator: true, accountant: false },
  { perm: 'transactions.read', label: 'Lịch sử đỗ xe', admin: false, buildingAdmin: true, operator: true, accountant: true },
  { perm: 'transactions.operations.read', label: 'Chi tiết vận hành lượt xe', admin: false, buildingAdmin: true, operator: true, accountant: false },
  { perm: 'lanes.read', label: 'Xem làn xe', admin: false, buildingAdmin: true, operator: true, accountant: false },
  { perm: 'lanes.create', label: 'Tạo làn xe', admin: false, buildingAdmin: true, operator: false, accountant: false },
  { perm: 'lanes.update', label: 'Cập nhật làn xe', admin: false, buildingAdmin: true, operator: false, accountant: false },
  { perm: 'lanes.manage', label: 'Quản lý làn xe', admin: false, buildingAdmin: true, operator: false, accountant: false },
  { perm: 'users.read', label: 'Xem người dùng', admin: true, buildingAdmin: true, operator: false, accountant: false },
  { perm: 'users.manage', label: 'Quản lý người dùng', admin: true, buildingAdmin: true, operator: false, accountant: false },
  { perm: 'lot-settings.manage', label: 'Cấu hình bãi xe và biểu phí', admin: false, buildingAdmin: true, operator: false, accountant: false },
  { perm: 'roles.read', label: 'Xem vai trò', admin: true, buildingAdmin: false, operator: false, accountant: false },
  { perm: 'permissions.read', label: 'Xem ma trận phân quyền', admin: true, buildingAdmin: false, operator: false, accountant: false },
  { perm: 'alpr.read', label: 'ALPR', admin: true, buildingAdmin: false, operator: false, accountant: false },
  { perm: 'alpr.test', label: 'ALPR Test Lab (dev)', admin: false, buildingAdmin: false, operator: true, accountant: false },
  { perm: 'audit.read', label: 'Audit Logs', admin: true, buildingAdmin: true, operator: false, accountant: true },
  { perm: 'audit.operations.read', label: 'Nhật ký vận hành', admin: true, buildingAdmin: true, operator: false, accountant: false },
  { perm: 'errors.read', label: 'Error Center', admin: true, buildingAdmin: true, operator: false, accountant: false },
  { perm: 'system.read', label: 'System Health', admin: true, buildingAdmin: false, operator: false, accountant: false },
  { perm: 'profile.read', label: 'Hồ sơ cá nhân', admin: true, buildingAdmin: true, operator: true, accountant: true },
  { perm: 'profile.update', label: 'Cập nhật hồ sơ', admin: true, buildingAdmin: true, operator: true, accountant: true },
  { perm: 'settings.update', label: 'Cài đặt', admin: true, buildingAdmin: true, operator: true, accountant: true },
  { perm: 'notifications.read', label: 'Thông báo', admin: true, buildingAdmin: true, operator: true, accountant: true },
  { perm: 'help.read', label: 'Trợ giúp', admin: true, buildingAdmin: true, operator: true, accountant: true },
  { perm: 'docs.read', label: 'Docs Center', admin: true, buildingAdmin: false, operator: false, accountant: false },
  { perm: 'ui-kit.read', label: 'UI Kit (dev)', admin: true, buildingAdmin: false, operator: false, accountant: false },
]

const ROLE_COLUMN: Record<CurrentUser['role'], keyof Pick<PermissionEntry, 'admin' | 'buildingAdmin' | 'operator' | 'accountant'>> = {
  SYSTEM_ADMIN: 'admin',
  BUILDING_ADMIN: 'buildingAdmin',
  OPERATOR: 'operator',
  ACCOUNTANT: 'accountant',
}

export function can(user: CurrentUser | null | undefined, perm: Permission): boolean {
  if (!user) return false
  const entry = PERMISSION_MATRIX.find((candidate) => candidate.perm === perm)
  return entry?.[ROLE_COLUMN[user.role]] ?? false
}

const MANAGED_USER_ROLES: Record<UserRole, readonly UserRole[]> = {
  SYSTEM_ADMIN: ['BUILDING_ADMIN'],
  BUILDING_ADMIN: ['OPERATOR', 'ACCOUNTANT'],
  OPERATOR: [],
  ACCOUNTANT: [],
}

export const USER_ROLE_LABELS: Record<UserRole, string> = {
  SYSTEM_ADMIN: 'SYSTEM_ADMIN — Quản trị hệ thống',
  BUILDING_ADMIN: 'BUILDING_ADMIN — Quản trị tòa nhà',
  OPERATOR: 'OPERATOR — Vận hành',
  ACCOUNTANT: 'ACCOUNTANT — Kế toán',
}

export function managedUserRoles(user: CurrentUser | null | undefined): readonly UserRole[] {
  return user ? MANAGED_USER_ROLES[user.role] : []
}
