import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '../../src/modules/auth/AuthContext'
import { CreateUserPage } from '../../src/modules/users/CreateUserPage'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const user = { id: 'system', username: 'system', display_name: 'System', role: 'SYSTEM_ADMIN' as const, active: true }
const auth = { user, token: 'test', initialized: true, isAuthenticated: true } as AuthContextValue

function renderPage() {
  render(<MemoryRouter><AuthContext.Provider value={auth}><CreateUserPage /></AuthContext.Provider></MemoryRouter>)
}

function fillRequired(username: string) {
  fireEvent.change(screen.getByLabelText('Họ và tên *'), { target: { value: 'Nhân viên A' } })
  fireEvent.change(screen.getByLabelText('Tên đăng nhập *'), { target: { value: username } })
  fireEvent.change(screen.getByLabelText('Mật khẩu *'), { target: { value: 'password123' } })
  fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu *'), { target: { value: 'password123' } })
  fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))
}

it('explains invalid username before sending a request', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]', { status: 200 }))
  renderPage()
  fillRequired('người dùng')
  expect(await screen.findByText(/Tên đăng nhập: dùng 3–64 ký tự/)).toBeInTheDocument()
  expect(fetch.mock.calls.some(([url, options]) => String(url).endsWith('/users') && options?.method === 'POST')).toBe(false)
})

it('shows the rejected field when the API returns a validation error', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    if (String(url).endsWith('/users') && options?.method === 'POST') {
      return new Response(JSON.stringify({ code: 'VALIDATION_ERROR', message: 'Request data is invalid.', details: { errors: [{ location: ['body', 'building_id'], message: 'Invalid UUID', type: 'uuid_parsing' }] } }), { status: 422 })
    }
    return new Response('[]', { status: 200 })
  })
  renderPage()
  fillRequired('nhanvien_a')
  expect(await screen.findByText('Tòa nhà: Invalid UUID')).toBeInTheDocument()
})
