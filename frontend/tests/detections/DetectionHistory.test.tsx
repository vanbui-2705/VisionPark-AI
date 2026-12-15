import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { DetectionHistoryPage } from '../../src/modules/detections/DetectionHistoryPage'
import { AuthContext, type AuthContextValue } from '../../src/modules/auth/AuthContext'

const rawDetections = [
  {
    id: 'det-1',
    lane_id: 'lane-in',
    lane_name: 'Cổng vào 1',
    direction: 'IN',
    input_kind: 'IMAGE_UPLOAD',
    image_key: 'img-1.jpg',
    raw_plate: '29A12345',
    normalized_plate: '29A12345',
    confirmed_plate: '29A12345',
    confidence: 0.96,
    requires_confirmation: false,
    is_confirmed: true,
    created_at: '2026-10-08T08:30:00Z',
    confirmed_at: '2026-10-08T08:30:05Z',
    confirmed_by_id: 'op-1',
    processing_time_ms: 42,
    model_version: 'v1',
    bbox_x1: 10,
    bbox_y1: 20,
    bbox_x2: 110,
    bbox_y2: 60,
  },
  {
    id: 'det-2',
    lane_id: 'lane-out',
    lane_name: 'Cổng ra 1',
    direction: 'OUT',
    input_kind: 'VIDEO_FRAME',
    image_key: 'img-2.jpg',
    raw_plate: '30F88880',
    normalized_plate: '30F88880',
    confirmed_plate: '30F88888',
    confidence: 0.81,
    requires_confirmation: false,
    is_confirmed: true,
    created_at: '2026-10-08T09:15:00Z',
    confirmed_at: '2026-10-08T09:15:10Z',
    confirmed_by_id: 'op-1',
    processing_time_ms: 55,
    model_version: 'v1',
    bbox_x1: null,
    bbox_y1: null,
    bbox_x2: null,
    bbox_y2: null,
  },
  {
    id: 'det-3',
    lane_id: 'lane-in',
    lane_name: 'Cổng vào 1',
    direction: 'IN',
    input_kind: 'RTSP',
    image_key: 'img-3.jpg',
    raw_plate: '51G11111',
    normalized_plate: '51G11111',
    confirmed_plate: null,
    confidence: 0.62,
    requires_confirmation: true,
    is_confirmed: false,
    created_at: '2026-10-08T09:20:00Z',
    confirmed_at: null,
    confirmed_by_id: null,
    processing_time_ms: 60,
    model_version: 'v1',
    bbox_x1: null,
    bbox_y1: null,
    bbox_x2: null,
    bbox_y2: null,
  },
]

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

describe('Detection history explorer', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('renders Vietnamese labels, keeps advanced filters collapsed by default, and sends advanced params when applied', async () => {
    const queries: URLSearchParams[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input))
      if (url.pathname.includes('/alpr/detections')) {
        queries.push(url.searchParams)
        return json({ items: rawDetections, total: 21 })
      }
      if (url.pathname.includes('/lanes')) {
        return json([{ id: 'lane-in', name: 'Cổng vào 1', direction: 'IN', is_active: true }])
      }
      return json([])
    })

    const auth = { user: { role: 'OPERATOR' } } as AuthContextValue
    render(
      <AuthContext.Provider value={auth}>
        <MemoryRouter>
          <DetectionHistoryPage />
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    expect(await screen.findByText('29A12345')).toBeInTheDocument()
    expect(screen.getByText('21')).toBeInTheDocument()
    expect(screen.getByText('bản ghi')).toBeInTheDocument()
    expect(screen.queryByText(/kết quả từ database/i)).not.toBeInTheDocument()

    // Vietnamese status & input kind mappings
    expect(screen.getAllByText('Đã xác nhận').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Đã sửa tay').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Cần xác nhận').length).toBeGreaterThan(0)
    expect(screen.getByText('Tải ảnh lên')).toBeInTheDocument()
    expect(screen.getByText('Video MP4')).toBeInTheDocument()
    expect(screen.getByText('Luồng RTSP')).toBeInTheDocument()

    // Advanced filters collapsed by default
    expect(screen.queryByLabelText('Hướng')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Độ tin cậy từ (%)')).not.toBeInTheDocument()

    // Toggle advanced filters open
    const toggleBtn = screen.getByRole('button', { name: /Bộ lọc nâng cao/ })
    await userEvent.click(toggleBtn)

    expect(screen.getByLabelText('Hướng')).toBeInTheDocument()
    expect(screen.getByLabelText('Đầu vào')).toBeInTheDocument()
    expect(screen.getByLabelText('Độ tin cậy từ (%)')).toBeInTheDocument()
    expect(screen.getByLabelText('Độ tin cậy đến (%)')).toBeInTheDocument()

    await userEvent.selectOptions(screen.getByLabelText('Hướng'), 'IN')
    await userEvent.selectOptions(screen.getByLabelText('Đầu vào'), 'IMAGE_UPLOAD')
    await userEvent.type(screen.getByLabelText('Độ tin cậy từ (%)'), '80')

    // Active advanced filter count badge shows 3
    expect(screen.getByLabelText('3 bộ lọc nâng cao đang áp dụng')).toHaveTextContent('3')

    await waitFor(() =>
      expect(
        queries.some(
          (p) =>
            p.get('direction') === 'IN' &&
            p.get('input_kind') === 'IMAGE_UPLOAD' &&
            p.get('min_confidence') === '0.8',
        ),
      ).toBe(true),
    )

    // Clear all filters
    await userEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }))
    expect(screen.queryByLabelText(/bộ lọc nâng cao đang áp dụng/)).not.toBeInTheDocument()
  })
})
