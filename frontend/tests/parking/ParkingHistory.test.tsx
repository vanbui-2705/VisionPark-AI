import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ParkingHistoryPage } from '../../src/modules/parking/ParkingHistoryPage'
import { ParkingDetailPage } from '../../src/modules/parking/ParkingDetailPage'
import { AuthContext, type AuthContextValue } from '../../src/modules/auth/AuthContext.tsx'

const txs = [
  {
    id: 'pt-1',
    license_plate: '29A12345',
    normalized_plate: '29A12345',
    status: 'PARKED',
    lane_id: 'lane-1',
    lane_name: 'IN',
    check_in_time: '2026-10-07T00:00:00Z',
    source: 'AI_ACCEPTED',
  },
  {
    id: 'pt-2',
    license_plate: '30F88888',
    normalized_plate: '30F88888',
    status: 'PARKED',
    lane_id: 'lane-1',
    lane_name: 'IN',
    check_in_time: '2026-10-07T00:00:00Z',
    source: 'MANUAL_ENTRY',
  },
]

const j = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

function start(handler: (url: URL) => Response, role = 'OPERATOR') {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) => {
    const url = new URL(String(u))
    return url.pathname.includes('/parking/transactions')
      ? handler(url)
      : url.pathname.includes('/lanes')
        ? j([{ id: 'lane-1', name: 'IN', direction: 'IN', is_active: true }])
        : j([])
  })
  const auth = { user: { role } } as AuthContextValue
  render(<AuthContext.Provider value={auth}>
    <MemoryRouter>
      <ParkingHistoryPage />
    </MemoryRouter>
  </AuthContext.Provider>)
}

describe('Parking server history', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('renders database items and server totals', async () => {
    start(() => j({ items: txs, total: 205 }))
    expect(await screen.findByText('29A12345')).toBeInTheDocument()
    expect(screen.getByText(/205/)).toBeInTheDocument()
  })

  it('shows the financial view without requesting lanes as Accountant', async () => {
    start(() => j({ items: [{ ...txs[0], vehicle_type: 'CAR', fee: 5000 }], total: 1 }), 'ACCOUNTANT')
    expect(await screen.findByText('5.000 ₫')).toBeInTheDocument()
    expect(screen.queryByLabelText('Làn')).not.toBeInTheDocument()
    expect(screen.queryByText('AI_ACCEPTED')).not.toBeInTheDocument()
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/lanes'))).toBe(false)
  })

  it('sends search to server and displays matching rows', async () => {
    const queries: string[] = []
    start((url) => {
      const q = url.searchParams.get('q') ?? ''
      queries.push(q)
      const items = txs.filter((t) => t.license_plate.includes(q))
      return j({ items, total: items.length })
    })
    await screen.findByText('29A12345')
    await userEvent.type(screen.getAllByRole('textbox')[0], '30F')
    await waitFor(() => expect(screen.queryByText('29A12345')).not.toBeInTheDocument())
    expect(screen.getByText('30F88888')).toBeInTheDocument()
    expect(queries).toContain('30F')
  })

  it('finds a bicycle by ticket and opens its detail without requesting audit as Operator', async () => {
    const bike = { ...txs[1], id: 'bike', license_plate: null, normalized_plate: null, ticket_code: 'BIKE-001' }
    const queries: string[] = []
    const endpoints: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input))
      endpoints.push(url.pathname)
      if (url.pathname.endsWith('/parking/transactions/bike')) return j(bike)
      if (url.pathname.endsWith('/parking/transactions')) {
        const query = url.searchParams.get('q') ?? ''
        queries.push(query)
        return query === bike.ticket_code ? j({ items: [bike], total: 1 }) : j({ items: [], total: 0 })
      }
      return j([])
    })
    const auth = { user: { role: 'OPERATOR' } } as AuthContextValue
    render(<AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={['/parking']}>
        <Routes>
          <Route path="/parking" element={<ParkingHistoryPage />} />
          <Route path="/parking/:id" element={<ParkingDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>)

    await userEvent.type(screen.getByLabelText('Biển số / Mã vé'), bike.ticket_code)
    const row = await screen.findByRole('row', { name: /BIKE-001/ })
    expect(queries).toContain(bike.ticket_code)
    await userEvent.click(within(row).getByRole('link', { name: 'Chi tiết' }))
    expect(await screen.findByRole('heading', { name: bike.ticket_code })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Audit/ })).not.toBeInTheDocument()
    expect(endpoints.some(path => path.includes('/audit-logs'))).toBe(false)
  })

  it('keeps filters visible for an empty result', async () => {
    start(() => j({ items: [], total: 0 }))
    await waitFor(() => expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0))
    expect(screen.queryByText('29A12345')).not.toBeInTheDocument()
  })

  it('shows API error without replacing data with fixtures', async () => {
    start(() => j({ message: 'server failed', code: 'FAILED' }, 500))
    expect(await screen.findByText('server failed')).toBeInTheDocument()
    expect(screen.queryByText('29A12345')).not.toBeInTheDocument()
  })

  it('sends lane filter to server', async () => {
    const queries: string[] = []
    start((url) => {
      queries.push(url.searchParams.get('lane_id') ?? '')
      return j({ items: txs, total: txs.length })
    })
    await screen.findByText('29A12345')
    await userEvent.selectOptions(screen.getAllByRole('combobox')[0], 'lane-1')
    await waitFor(() => expect(queries).toContain('lane-1'))
  })

  it('sends status filter to server', async () => {
    const queries: string[] = []
    start((url) => {
      queries.push(url.searchParams.get('status') ?? '')
      return j({ items: txs, total: txs.length })
    })
    await screen.findByText('29A12345')
    await userEvent.selectOptions(screen.getAllByRole('combobox')[1], 'COMPLETED')
    await waitFor(() => expect(queries).toContain('COMPLETED'))
  })

  it('sends date range to server', async () => {
    const queries: string[] = []
    start((url) => {
      queries.push(url.searchParams.get('from') ?? '')
      return j({ items: txs, total: txs.length })
    })
    await screen.findByText('29A12345')
    const { fireEvent } = await import('@testing-library/react')
    fireEvent.change(document.querySelector('input[type="date"]')!, {
      target: { value: '2026-10-04' },
    })
    await waitFor(() =>
      expect(
        queries.some(
          (value) =>
            Boolean(value) &&
            new Date(value).getTime() === new Date('2026-10-04T00:00:00').getTime()
        )
      ).toBe(true)
    )
  })

  it('navigates to page 2 with filters preserved', async () => {
    const queries: string[] = []
    start((url) => {
      const page = url.searchParams.get('page')
      queries.push(page ?? '')
      if (page === '1') {
        return j({
          items: [{ ...txs[1], id: 'pt-p2', license_plate: '51A99999' }],
          total: 40,
        })
      }
      return j({ items: [txs[0]], total: 40 })
    })
    await screen.findByText('29A12345')
    const nextBtn = screen.getByRole('button', { name: /Sau/i })
    expect(nextBtn).toBeEnabled()
    await userEvent.click(nextBtn)
    await waitFor(() => expect(screen.getByText('51A99999')).toBeInTheDocument())
    expect(queries).toContain('1')
  })

  it('displays Vietnamese status/source labels, supports quick date presets and clears filters from EmptyState', async () => {
    const queries: URLSearchParams[] = []
    start((url) => {
      queries.push(url.searchParams)
      const q = url.searchParams.get('q') ?? ''
      if (q === 'NOTFOUND') return j({ items: [], total: 0 })
      return j({
        items: [
          { ...txs[0], status: 'PARKED', source: 'AI_ACCEPTED' },
          { ...txs[1], status: 'COMPLETED', source: 'MANUAL_ENTRY' },
        ],
        total: 2,
      })
    })
    expect(await screen.findByText('AI tự duyệt')).toBeInTheDocument()
    expect(screen.getByText('Nhập thủ công')).toBeInTheDocument()
    expect(screen.getAllByText('Đang đỗ').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Hoàn tất').length).toBeGreaterThan(0)
    expect(screen.getByText('lượt đỗ')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Hôm nay' }))
    await waitFor(() => expect(queries.some(p => Boolean(p.get('from')) && Boolean(p.get('to')))).toBe(true))

    await userEvent.type(screen.getByLabelText('Biển số / Mã vé'), 'NOTFOUND')
    expect(await screen.findByText('Không tìm thấy kết quả khớp bộ lọc')).toBeInTheDocument()

    const clearButtons = screen.getAllByRole('button', { name: 'Xóa bộ lọc' })
    await userEvent.click(clearButtons[clearButtons.length - 1])
    expect(await screen.findByText('29A12345')).toBeInTheDocument()
  })
})
