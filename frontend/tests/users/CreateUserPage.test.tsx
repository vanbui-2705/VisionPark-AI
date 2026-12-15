import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { CreateUserPage } from '../../src/modules/users/CreateUserPage.tsx'

const auth = vi.hoisted(() => ({ role: 'SYSTEM_ADMIN' }))

vi.mock('../../src/modules/auth/AuthContext.tsx', () => ({
  useAuth: () => ({ user: { role: auth.role } }),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function fillRequired(username: string) {
  fireEvent.change(screen.getByLabelText('Họ và tên *'), { target: { value: 'Nhân viên A' } })
  fireEvent.change(screen.getByLabelText('Tên đăng nhập *'), { target: { value: username } })
  fireEvent.change(screen.getByLabelText('Mật khẩu *'), { target: { value: 'password123' } })
  fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu *'), { target: { value: 'password123' } })
  fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))
}

it('explains invalid username before sending a request', async () => {
  auth.role = 'BUILDING_ADMIN'
  const fetchMock = vi.spyOn(globalThis, 'fetch')
  render(<MemoryRouter><CreateUserPage /></MemoryRouter>)
  fillRequired('người dùng')
  expect(await screen.findByText(/Tên đăng nhập: dùng 3–64 ký tự/)).toBeInTheDocument()
  expect(fetchMock).not.toHaveBeenCalled()
})

it('shows the rejected field when the API returns a validation error', async () => {
  auth.role = 'BUILDING_ADMIN'
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    if (String(url).endsWith('/users') && options?.method === 'POST') {
      return new Response(JSON.stringify({ code: 'VALIDATION_ERROR', message: 'Request data is invalid.', details: { errors: [{ location: ['body', 'building_id'], message: 'Invalid UUID', type: 'uuid_parsing' }] } }), { status: 422 })
    }
    return new Response('[]', { status: 200 })
  })
  render(<MemoryRouter><CreateUserPage /></MemoryRouter>)
  fillRequired('nhanvien_a')
  expect(await screen.findByText('Tòa nhà: Invalid UUID')).toBeInTheDocument()
})

it.each([
  { actor: 'SYSTEM_ADMIN', roles: ['BUILDING_ADMIN'], needsBuilding: true },
  { actor: 'BUILDING_ADMIN', roles: ['OPERATOR', 'ACCOUNTANT'], needsBuilding: false },
])('offers the account types managed by $actor', async ({ actor, roles, needsBuilding }) => {
  auth.role = actor
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify([
        { id: 'building-1', name: 'Building One', is_active: true },
        { id: 'building-locked', name: 'Locked Building', is_active: false },
      ]),
    ),
  )

  render(<MemoryRouter><CreateUserPage /></MemoryRouter>)

  const role = screen.getByLabelText('Vai trò *')
  expect(role).toHaveValue(roles[0])
  expect(within(role).getAllByRole<HTMLOptionElement>('option').map(option => option.value)).toEqual(roles)
  if (needsBuilding) {
    expect(await screen.findByRole('option', { name: 'Building One' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Locked Building' })).not.toBeInTheDocument()
  } else {
    expect(screen.queryByLabelText('Tòa nhà')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  }
})
