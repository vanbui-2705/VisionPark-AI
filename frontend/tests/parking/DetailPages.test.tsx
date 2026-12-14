import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { DetectionDetailPage } from '../../src/modules/detections/DetectionDetailPage'
import { ParkingDetailPage } from '../../src/modules/parking/ParkingDetailPage'
import { AppShell } from '../../src/layouts/AppShell'
import { AuthContext, type AuthContextValue } from '../../src/modules/auth/AuthContext'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

describe('Detail pages (DetectionDetailPage & ParkingDetailPage)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('renders Vietnamese tabs, confidence bar, copyable UUID, media zoom and audit table on /detections/:id', async () => {
    const detId = '11111111-2222-3333-4444-555555555555'
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith(`/alpr/detections/${detId}`)) {
        return json({
          id: detId,
          lane_id: 'lane-in-1',
          lane_name: 'Cổng vào A',
          direction: 'IN',
          input_kind: 'IMAGE_UPLOAD',
          image_key: 'frame-1.jpg',
          raw_plate: '29A-123.45',
          normalized_plate: '29A12345',
          confirmed_plate: '29A12345',
          confidence: 0.94,
          requires_confirmation: false,
          is_confirmed: true,
          created_at: '2026-10-08T08:00:00Z',
          confirmed_at: '2026-10-08T08:00:10Z',
          confirmed_by_id: 'operator-1',
          processing_time_ms: 35,
          model_version: 'yolov8-alpr',
          bbox_x1: 10,
          bbox_y1: 20,
          bbox_x2: 120,
          bbox_y2: 70,
        })
      }
      if (url.pathname.includes('/audit-logs')) {
        return json([
          {
            id: 'aud-det-1',
            time: '2026-10-08T08:00:10Z',
            actor: 'operator1',
            action: 'CONFIRM_PLATE',
            resource: 'AlprDetection',
            resource_id: detId,
          },
        ])
      }
      return json([])
    })

    const auth = { user: { role: 'BUILDING_ADMIN', username: 'admin', display_name: 'Admin' } } as AuthContextValue
    render(
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={[`/detections/${detId}`]}>
          <Routes>
            <Route path="/detections/:id" element={<DetectionDetailPage />} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    expect(await screen.findByRole('heading', { name: '29A12345' })).toBeInTheDocument()
    expect(screen.getAllByText('Đã xác nhận').length).toBeGreaterThan(0)
    expect(screen.getByText('94%')).toBeInTheDocument()
    expect(screen.getByText('11111111…5555')).toBeInTheDocument()

    // Copy UUID feedback
    await userEvent.click(screen.getByRole('button', { name: 'Sao chép' }))
    expect(screen.getByRole('button', { name: 'Đã sao chép' })).toBeInTheDocument()

    // Switch to Nhật ký tab
    await userEvent.click(screen.getByRole('button', { name: 'Nhật ký' }))
    expect(screen.getByText('Xác nhận biển số')).toBeInTheDocument()
  })

  it('renders compact /parking/:id with fee, Vietnamese labels, collapsed audit JSON toggle, and clean breadcrumb', async () => {
    const txId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
    const laneId = '99999999-8888-7777-6666-555555555555'
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith(`/parking/transactions/${txId}`)) {
        return json({
          id: txId,
          license_plate: '98A62686',
          normalized_plate: '98A62686',
          original_ai_plate: '98A-626.86',
          vehicle_type: 'MOTORBIKE',
          status: 'COMPLETED',
          lane_id: laneId,
          lane_name: 'Cổng vào 1',
          detection_id: 'det-abc-1234567890',
          confidence: 0.91,
          check_in_time: '2026-10-08T08:00:00Z',
          exit_time: '2026-10-08T10:00:00Z',
          check_in_operator_name: 'Nguyễn Văn A',
          source: 'AI_ACCEPTED',
          is_manual_override: false,
          notes: 'Ghi chú kiểm tra xe máy',
          fee: 65000,
          created_at: '2026-10-08T08:00:00Z',
        })
      }
      if (url.pathname.includes('/audit-logs')) {
        return json([
          {
            id: 'aud-tx-1',
            time: '2026-10-08T10:00:00Z',
            actor: 'operator1',
            action: 'CHECKOUT_COMPLETED',
            resource: 'ParkingTransaction',
            resource_id: txId,
            source: 'CHECK_OUT_DIRECT',
            before: { status: 'PARKED' },
            after: { status: 'COMPLETED', fee: 65000, token: 'secret-val' },
            correlation_id: 'corr-1234567890abcdef',
          },
        ])
      }
      if (url.pathname.includes('/health/ready')) {
        return json({ status: 'ready', alpr: { ready: true } })
      }
      return json([])
    })

    const auth = {
      user: { role: 'BUILDING_ADMIN', username: 'badmin', display_name: 'Building Admin' },
      logout: vi.fn(),
    } as unknown as AuthContextValue
    render(
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={[`/parking/${txId}`]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/parking/:id" element={<ParkingDetailPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    expect(await screen.findByRole('heading', { name: '98A62686' })).toBeInTheDocument()
    // Top bar breadcrumb shows "Chi tiết" instead of long UUID
    expect(screen.queryByText(txId)).not.toBeInTheDocument()
    expect(screen.getAllByText('Chi tiết').length).toBeGreaterThan(0)

    // Vietnamese labels & fee
    expect(screen.getAllByText('65.000 ₫').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Hoàn tất').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Xe máy').length).toBeGreaterThan(0)
    expect(screen.getByText('Hoàn tất checkout')).toBeInTheDocument()
    expect(screen.getByText('Checkout trực tiếp')).toBeInTheDocument()

    // Audit JSON before/after is collapsed by default
    expect(screen.queryByText('Trước (Before)')).not.toBeInTheDocument()
    expect(screen.queryByText('Sau (After)')).not.toBeInTheDocument()

    // Clicking "Xem dữ liệu ▾" expands before/after JSON with sensitive fields redacted
    await userEvent.click(screen.getByRole('button', { name: /Xem dữ liệu/ }))
    expect(screen.getByText('Trước (Before)')).toBeInTheDocument()
    expect(screen.getByText('Sau (After)')).toBeInTheDocument()
    expect(screen.getByText(/\[REDACTED\]/)).toBeInTheDocument()

    // Clicking "Thu gọn ▴" collapses it again
    await userEvent.click(screen.getByRole('button', { name: 'Thu gọn ▴' }))
    expect(screen.queryByText('Trước (Before)')).not.toBeInTheDocument()
  })
})
