import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { BuildingsPage } from '../../src/modules/buildings/BuildingsPage'
import { DashboardPage } from '../../src/modules/dashboard/DashboardPage'
import { AuthContext, type AuthContextValue } from '../../src/modules/auth/AuthContext'

const building = { id: 'a', code: 'DEMO_A', name: 'Demo building A', address: 'Quận 1', timezone: 'Asia/Ho_Chi_Minh', is_active: true }
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('shows existing buildings and provisions a building with its admin in one request', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    const path = String(url)
    if (path.endsWith('/buildings/provision') && options?.method === 'POST') {
      return response({ building: { id: 'b', code: 'TOWER_B', name: 'Tháp B', address: 'Quận 2', timezone: 'Asia/Ho_Chi_Minh', is_active: true }, admin: { id: 'u', username: 'tower_b_admin', display_name: 'Admin B', building_id: 'b', must_change_password: true }, temporary_password: 'temporary-secret' }, 201)
    }
    if (path.endsWith('/buildings')) return response([building])
    return response({})
  })
  render(<MemoryRouter><BuildingsPage /></MemoryRouter>)
  expect(await screen.findByText('Demo building A')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '+ Tạo tòa nhà' }))
  fireEvent.change(screen.getByLabelText('Mã tòa nhà'), { target: { value: 'tower_b' } })
  fireEvent.change(screen.getByLabelText('Tên tòa nhà'), { target: { value: 'Tháp B' } })
  fireEvent.change(screen.getByLabelText('Địa chỉ'), { target: { value: 'Quận 2' } })
  fireEvent.change(screen.getByLabelText('Tên đăng nhập admin'), { target: { value: 'tower_b_admin' } })
  fireEvent.change(screen.getByLabelText('Họ tên admin'), { target: { value: 'Admin B' } })
  fireEvent.click(screen.getByRole('button', { name: 'Tạo tòa nhà và admin' }))
  expect(await screen.findByText('Tháp B')).toBeInTheDocument()
  expect(screen.getByText('temporary-secret')).toBeInTheDocument()
  const request = fetch.mock.calls.find(([url, options]) => String(url).endsWith('/buildings/provision') && options?.method === 'POST')
  expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({ building: { code: 'TOWER_B', name: 'Tháp B' }, admin: { username: 'tower_b_admin', display_name: 'Admin B' } })
  expect(fetch.mock.calls.filter(([url, options]) => String(url).endsWith('/buildings') && options?.method === 'POST')).toHaveLength(0)
})

it('adds an admin to an existing building without creating another building', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    const path = String(url)
    if (path.endsWith('/buildings/a/admins') && options?.method === 'POST') {
      return response({ user: { id: 'u', username: 'demo_a_admin', display_name: 'Admin A', building_id: 'a', must_change_password: true }, temporary_password: 'one-time-secret' }, 201)
    }
    if (path.endsWith('/buildings')) return response([building])
    if (path.endsWith('/users')) return response([])
    return response({})
  })
  render(<MemoryRouter><BuildingsPage /></MemoryRouter>)
  expect(await screen.findByText('Chưa có admin')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Thêm admin' }))
  fireEvent.change(screen.getByLabelText('Tên đăng nhập admin'), { target: { value: 'demo_a_admin' } })
  fireEvent.change(screen.getByLabelText('Họ tên admin'), { target: { value: 'Admin A' } })
  fireEvent.click(screen.getByRole('button', { name: 'Tạo admin cho tòa nhà' }))
  expect(await screen.findByText('one-time-secret')).toBeInTheDocument()
  expect(fetch.mock.calls.some(([url, options]) => String(url).endsWith('/buildings') && options?.method === 'POST')).toBe(false)
})

it('shows the building admin login name and links to the account', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const path = String(url)
    if (path.endsWith('/buildings')) return response([building])
    if (path.endsWith('/users')) return response([{ id: 'u', username: 'demo_a_building_admin', display_name: 'Admin A', role: 'BUILDING_ADMIN', building_id: 'a', is_active: true, last_login_at: null }])
    return response({})
  })
  render(<MemoryRouter><BuildingsPage /></MemoryRouter>)
  const account = await screen.findByRole('link', { name: 'demo_a_building_admin' })
  expect(account).toHaveAttribute('href', '/admin/users/u')
})

it('renders a system dashboard from system data without requesting building operations', async () => {
  const calls: string[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const path = String(url)
    calls.push(path)
    if (path.endsWith('/buildings')) return response([building])
    if (path.endsWith('/users')) return response([{ id: 'u', username: 'admin-a', display_name: 'Admin A', role: 'BUILDING_ADMIN', is_active: true, last_login_at: null }])
    if (path.includes('/health/ready')) return response({ status: 'ready', database: { ready: true }, alpr: { ready: true } })
    return response({})
  })
  const user = { id: 'system', username: 'system', display_name: 'System', role: 'SYSTEM_ADMIN' as const, active: true }
  const auth = { user, token: 'test', initialized: true, isAuthenticated: true } as AuthContextValue
  render(<MemoryRouter><AuthContext.Provider value={auth}><DashboardPage /></AuthContext.Provider></MemoryRouter>)
  expect(await screen.findByText('Tổng quan hệ thống')).toBeInTheDocument()
  expect(screen.getByText('Demo building A')).toBeInTheDocument()
  expect(screen.getByText('Admin tòa nhà')).toBeInTheDocument()
  await waitFor(() => expect(calls).toHaveLength(3))
  expect(calls.some((path) => path.includes('/parking/') || path.includes('/lanes') || path.includes('/detections'))).toBe(false)
})
