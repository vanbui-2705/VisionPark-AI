import type { ManagedUser } from '../../api/domain.ts'

type EditableUser = Pick<ManagedUser, 'display_name' | 'email' | 'role' | 'active'>
type UserRole = ManagedUser['role']

export const userRoleLabels: Record<UserRole, string> = {
  SYSTEM_ADMIN: 'Quản trị hệ thống',
  BUILDING_ADMIN: 'Quản trị tòa nhà',
  OPERATOR: 'Vận hành',
  ACCOUNTANT: 'Kế toán',
}

export function editableUserRoles(isSystemAdmin: boolean, currentRole: UserRole): UserRole[] {
  if (isSystemAdmin) return ['BUILDING_ADMIN']
  if (currentRole === 'OPERATOR' || currentRole === 'ACCOUNTANT') return ['OPERATOR', 'ACCOUNTANT']
  return [currentRole]
}

export function buildUserUpdate(user: ManagedUser, edited: EditableUser, password = '') {
  const patch: Partial<EditableUser & { password: string }> = {}
  const name = edited.display_name.trim()
  const email = edited.email?.trim().toLowerCase() || null
  if (name !== user.display_name) patch.display_name = name
  if (email !== (user.email ?? null)) patch.email = email
  if (edited.role !== user.role) patch.role = edited.role
  if (edited.active !== user.active) patch.active = edited.active
  if (password) patch.password = password
  return patch
}
