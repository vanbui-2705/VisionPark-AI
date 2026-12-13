import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AuthContext,
  type AuthContextValue,
} from '../../src/modules/auth/AuthContext.tsx'
import { SettingsPage } from '../../src/modules/settings/SettingsPage.tsx'

const response = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  })

function renderFor(
  role: 'SYSTEM_ADMIN' | 'BUILDING_ADMIN' | 'OPERATOR' | 'ACCOUNTANT',
  buildingId: string | null,
  initialEntry = '/settings',
) {
  const user = {
    id: 'user',
    username: 'user',
    display_name: 'User',
    active: true,
    role,
    building_id: buildingId,
  }
  const auth = {
    user,
    initialized: true,
    isAuthenticated: true,
    loading: false,
  } as AuthContextValue
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthContext.Provider value={auth}>
        <SettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Settings building context and tab navigation', () => {
  it('does not call building-scoped APIs for a system administrator and hides dark mode', async () => {
    const calls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      calls.push(String(url))
      return response({ theme: 'dark', language: 'vi' })
    })
    renderFor('SYSTEM_ADMIN', null)
    expect(screen.getByText('Giá vé và vé tháng')).toBeInTheDocument()
    expect(screen.getByText(/chỉ cho phép tài khoản/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Ngôn ngữ' }))
    await waitFor(() => expect(calls.some((url) => url.includes('/preferences'))).toBe(true))
    expect(screen.queryByLabelText('Giao diện')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Ngôn ngữ')).toBeInTheDocument()
    expect(
      calls.some((url) => url.includes('/pricing/') || url.includes('/tickets/')),
    ).toBe(false)
  })

  it('shows an assignment empty state without firing scoped requests', async () => {
    const calls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      calls.push(String(url))
      return response({ theme: 'light', language: 'vi' })
    })
    renderFor('BUILDING_ADMIN', null)
    expect(screen.getByText('Chưa thể tải cấu hình vận hành')).toBeInTheDocument()
    await waitFor(() => expect(calls.some((url) => url.includes('/preferences'))).toBe(true))
    expect(
      calls.some((url) => url.includes('/pricing/') || url.includes('/tickets/')),
    ).toBe(false)
  })

  it('renders 4 tabs for assigned BUILDING_ADMIN and supports ?tab= deep link with safe fallback', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/preferences')) return response({ theme: 'light', language: 'vi' })
      return response([])
    })

    const view = renderFor('BUILDING_ADMIN', 'site-a', '/settings?tab=access')
    expect(screen.getByRole('tab', { name: 'Vé & Bảng giá' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Xe vé tháng' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Cho phép / Từ chối' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Ngôn ngữ' })).toBeInTheDocument()
    expect(await screen.findByText('Chưa có quy tắc truy cập')).toBeInTheDocument()
    view.unmount()

    // Invalid or unauthorized tab falls back safely to the first allowed tab for OPERATOR
    renderFor('OPERATOR', 'site-a', '/settings?tab=tariffs')
    expect(screen.queryByRole('tab', { name: 'Vé & Bảng giá' })).not.toBeInTheDocument()
    expect(await screen.findByLabelText('Ngôn ngữ')).toBeInTheDocument()
    expect(screen.queryByLabelText('Giao diện')).not.toBeInTheDocument()
  })
})
