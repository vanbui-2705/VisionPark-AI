import { cleanup, render, screen, within } from '@testing-library/react'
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
