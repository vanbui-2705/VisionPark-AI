import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UserDetailPage } from '../../src/modules/users/UserDetailPage.tsx'

vi.mock('../../src/modules/auth/AuthContext.tsx', () => ({
  useAuth: () => ({ user: { role: 'BUILDING_ADMIN', building_id: 'building-1' } }),
}))

function json(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}


afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})


describe('UserDetailPage building assignment', () => {
  it('shows the building, limits staff roles and updates only changed fields', async () => {
    const operator = {
      id: 'user-1',
      username: 'operator-1',
      display_name: 'Operator One',
      email: null,
      role: 'OPERATOR',
      building_id: 'building-1',
      is_active: true,
      last_login_at: null,
      created_at: '2026-11-13T00:00:00Z',
    }
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (request, init) => {
      const url = String(request)
      if (url.includes('/api/v1/buildings')) {
        return json([{ id: 'building-1', name: 'Assigned building' }])
      }
      if (url.includes('/api/v1/users/user-1')) {
        return json(init?.method === 'PATCH' ? { ...operator, display_name: 'Operator Revised' } : operator)
      }
      return json({})
    })

    render(
      <MemoryRouter initialEntries={['/admin/users/user-1']}>
        <Routes>
          <Route path="/admin/users/:id" element={<UserDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByDisplayValue('Assigned building')).toBeInTheDocument()
    const role = screen.getByRole('combobox', { name: 'Role' })
    expect(within(role).getAllByRole('option').map(option => option.textContent)).toEqual(['OPERATOR', 'ACCOUNTANT'])
    fireEvent.change(screen.getByLabelText('Display Name'), { target: { value: 'Operator Revised' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    expect(await screen.findByRole('heading', { name: /Operator Revised/ })).toBeInTheDocument()
    const update = fetch.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(JSON.parse(String(update?.[1]?.body))).toEqual({ display_name: 'Operator Revised' })
  })
})
