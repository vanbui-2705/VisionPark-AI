import { createRef } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import StationPage from '../../src/modules/station/StationPage'
import ExitSummary from '../../src/modules/station/components/ExitSummary'
import ImageComparison from '../../src/modules/station/components/ImageComparison'
import RecentHistory from '../../src/modules/station/components/RecentHistory'
import { useStationShortcuts } from '../../src/modules/station/hooks/useStationShortcuts'
import { AuthContext, type AuthContextValue } from '../../src/modules/auth/AuthContext'
import { can } from '../../src/lib/permissions'
import type { ExitSession } from '../../src/modules/station/api'

const session = {
  session_id: 'parked', license_plate: '29A12345', ticket_code: null,
  check_in_time: '2026-11-01T00:00:00Z', check_in_image_url: 'data:image/png;base64,AA==',
  laneId: 'out', exit_time: '2026-11-02T01:30:45Z', exit_image_url: 'data:image/png;base64,AQ==',
  duration_minutes: 1530, fee: 17000, status: 'PARKED', vehicle_type_mismatch: false, message: '',
} as ExitSession
const response = (body: unknown) => new Response(JSON.stringify(body))
const completed = { transaction: { id: 'parked', exit_lane_id: 'out', exit_time: '2026-11-02T01:31:00Z' }, fee: 17000, status: 'COMPLETED', barrier_opened: true, message: 'Done' }
const user = { id: 'operator', username: 'operator', display_name: 'Operator', active: true, building_id: 'building', role: 'OPERATOR' as const }
const auth = { user, initialized: true, isAuthenticated: true, loading: false } as AuthContextValue
const summaryProps = { laneName: 'Exit', onBusyChange: vi.fn(), onCompleted: vi.fn(), onNext: vi.fn(), onBack: vi.fn(), onRequireExitImage: vi.fn() }

function confirmCheckout() {
  fireEvent.click(screen.getByRole('button', { name: /Xác nhận thu tiền/ }))
  fireEvent.click(screen.getByRole('button', { name: /Xác nhận đã thu/ }))
}

beforeEach(() => { localStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('Station OUT flow', () => {
  it('explains missing customer class configuration before manual check-in', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const path = String(url)
      if (path.includes('/lanes/active')) return response([
        { id: 'in', name: 'Entry', direction: 'IN', is_active: true, building_id: 'building' },
      ])
      if (path.includes('/customer-classes')) return response([])
      return response([])
    })
    render(<AuthContext.Provider value={auth}><StationPage /></AuthContext.Provider>)
    await screen.findByRole('option', { name: 'Entry - IN' })
    fireEvent.change(screen.getByLabelText('Làn xe'), { target: { value: 'in' } })
    await screen.findByText(/Tòa nhà chưa có hạng khách/)
    fireEvent.change(document.getElementById('manual-plate')!, { target: { value: '30A11111' } })
    fireEvent.click(screen.getByRole('button', { name: /check-in/i }))
    expect(screen.getByText('CUSTOMER_CLASS_NOT_CONFIGURED (409)')).toBeInTheDocument()
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/check-in'))).toBe(false)
  })

  it('previews a selected JPEG even when the browser omits its MIME type', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const path = String(url)
      if (path.includes('/lanes/active')) return response([
        { id: 'in', name: 'Entry', direction: 'IN', is_active: true, building_id: 'building', camera_id: 'entry-camera' },
      ])
      if (path.includes('/customer-classes')) return response([{ id: 'class', name: 'Visitor' }])
      if (path.endsWith('/alpr/fire-detection')) return response([{
        building_id: 'building', camera_id: 'entry-camera', zone_code: null,
        event_type: 'FIRE', confidence: 0.92, confirmed_frame_count: 1,
        bbox: [5, 6, 70, 80], timestamp: '2026-11-13T10:00:00Z', status: 'VERIFYING',
      }])
      if (path.endsWith('/alpr/detections')) return response({
        detection_id: null, raw_plate_number: '59X12345', normalized_plate_number: '59X12345',
        bbox: [1, 2, 30, 40], confidence: 0.94, processing_time_ms: 25,
        model_version: 'test', requires_confirmation: false,
        vehicle_type: 'MOTORBIKE', vehicle_confidence: 0.91,
      })
      return response([])
    })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:selected-vehicle')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)

    render(<AuthContext.Provider value={auth}><StationPage /></AuthContext.Provider>)
    await screen.findByRole('option', { name: 'Entry - IN' })
    fireEvent.change(screen.getByLabelText('Làn xe'), { target: { value: 'in' } })
    fireEvent.change(screen.getByLabelText('Chế độ nhận diện'), { target: { value: 'image' } })
    const file = new File(['jpeg'], 'vehicle.JPG', { type: '' })
    fireEvent.change(screen.getByLabelText('Ảnh đầu vào'), { target: { files: [file] } })

    expect(screen.getByRole('img', { name: 'Khung hình nhận diện' })).toHaveAttribute('src', 'blob:selected-vehicle')
    const recognizeBtn = screen.getByRole('button', { name: 'Nhận diện ảnh' })
    expect(recognizeBtn).toBeEnabled()
    expect(recognizeBtn.closest('.scan-card-head')).not.toBeNull()
    expect(screen.getByLabelText('Loại xe').closest('.scan-toolbar.has-pricing')).not.toBeNull()
    fireEvent.click(recognizeBtn)
    expect((await screen.findAllByText('59X12345')).length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Loại xe')).toHaveValue('MOTORBIKE')
    expect(screen.getByText(/Độ tin cậy 94\.0%/)).toBeInTheDocument()
    expect(screen.getByText('25ms')).toBeInTheDocument()
    const confirmBtn = screen.getByRole('button', { name: /Biển số đúng/ })
    const aiDetails = screen.getByText('Chi tiết kỹ thuật AI').closest('details')!
    expect(aiDetails).not.toHaveAttribute('open')
    expect(confirmBtn.compareDocumentPosition(aiDetails) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(aiDetails).toHaveTextContent('RAW OCR')
    expect(aiDetails).toHaveTextContent('DETECTOR / OCR')
    expect(aiDetails).toHaveTextContent('COMBINED / QUALITY')
    expect(aiDetails).toHaveTextContent('MODEL / PROVIDER')
    const request = fetch.mock.calls.find(([url]) => String(url).endsWith('/alpr/detections'))!
    const form = request[1]?.body as FormData
    expect(form.get('input_kind')).toBe('IMAGE_UPLOAD')
    expect(form.get('image')).toMatchObject({ type: 'image/jpeg', name: 'station-image.jpg' })
    const fireDialog = await screen.findByRole('alertdialog', { name: 'CẢNH BÁO CHÁY' })
    expect(fireDialog).toHaveTextContent('Phát hiện lửa tại Entry')
    expect(fireDialog).toHaveTextContent('92%')
    const fireRequest = fetch.mock.calls.find(([url]) => String(url).endsWith('/alpr/fire-detection'))!
    const fireForm = fireRequest[1]?.body as FormData
    expect(fireForm.get('camera_id')).toBe('entry-camera')
    expect(fireForm.get('demo_mode')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'ĐÃ NHẬN CẢNH BÁO – TẮT' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
  })

  it('runs OUT preview, cash, gate and next vehicle, then preserves manual IN', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const path = String(url)
      if (path.includes('/lanes/active')) return response([
        { id: 'in', name: 'Entry', direction: 'IN', is_active: true, building_id: 'building' },
        { id: 'out', name: 'Exit', direction: 'OUT', is_active: true, building_id: 'building' },
      ])
      if (path.includes('/customer-classes')) return response([{ id: 'class', name: 'Visitor' }])
      if (path.endsWith('/check-out/preview')) return response(session)
      if (path.endsWith('/check-out')) return response(completed)
      if (path.endsWith('/check-in')) return response({ transaction: { id: 'new-entry' } })
      return response([])
    })
    const { container } = render(<AuthContext.Provider value={auth}><StationPage /></AuthContext.Provider>)
    await screen.findByRole('option', { name: 'Exit - OUT' })
    fireEvent.change(screen.getByLabelText('Làn xe'), { target: { value: 'out' } })
    fireEvent.change(screen.getByLabelText('Biển số nhập tay'), { target: { value: '29A12345' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tra xe và tính phí' }))
    await screen.findByRole('region', { name: 'Thông tin xe ra' })
    expect(screen.getByText(/Chờ đối chiếu và xác nhận checkout/)).toBeInTheDocument()
    expect(screen.queryByText(/OUT · SUCCESS/)).not.toBeInTheDocument()
    expect(screen.getByText('1 ngày 1 giờ 30 phút')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mở cổng (F10)' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('img')).toHaveLength(2)
    const [exitPhoto] = Array.from(container.querySelectorAll<HTMLInputElement>('input[type=file]')).slice(1)
    fireEvent.change(exitPhoto, { target: { files: [new File(['text'], 'bad.txt', { type: 'text/plain' })] } })
    expect(screen.getByRole('alert')).toHaveTextContent('Chỉ chọn ảnh JPEG/PNG')
    fireEvent.click(screen.getByRole('button', { name: 'Quay lại tra xe' }))
    expect(screen.getByLabelText('Biển số nhập tay')).toHaveValue('29A12345')
    expect(screen.getByLabelText('Làn xe')).toHaveValue('out')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tra xe và tính phí' }))
    await screen.findByRole('region', { name: 'Thông tin xe ra' })
    fireEvent.keyDown(window, { key: 'F8' })
    expect(screen.getByRole('dialog', { name: 'Thu tiền và mở cổng' })).toHaveTextContent('Làn raExit')
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đã thu/ }))
    await screen.findByText('Backend đã xác nhận checkout và ghi nhận mở barrier mô phỏng.')
    fireEvent.keyDown(window, { key: 'F9' })
    expect(screen.queryByRole('region', { name: 'Thông tin xe ra' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Làn xe'), { target: { value: 'in' } })
    await screen.findByRole('option', { name: 'Visitor' })
    fireEvent.change(screen.getByLabelText('Biển số nhập tay'), { target: { value: '30A11111' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo check-in' }))
    await screen.findByText('new-entry')
    const request = fetch.mock.calls.find(([url]) => String(url).endsWith('/check-in'))!
    expect(JSON.parse(String(request[1]?.body))).toMatchObject({ lane_id: 'in', license_plate: '30A11111', customer_class_id: 'class' })
  })

  it('blocks duplicate cash requests and retries the same checkout after an unacknowledged response', async () => {
    let finish!: (value: Response) => void
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce(response(completed))
    const done = vi.fn()
    const busy = vi.fn()
    render(<ExitSummary session={session} {...summaryProps} onBusyChange={busy} onCompleted={done} />)
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận thu tiền/ }))
    const confirm = screen.getByRole('button', { name: /Xác nhận đã thu/ })
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    expect(fetch).toHaveBeenCalledTimes(1)
    await act(async () => finish(response({ ...completed, barrier_opened: false })))
    await screen.findByRole('alert')
    expect(done).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đã thu/ }))
    await waitFor(() => expect(done).toHaveBeenCalledOnce())
    expect(fetch.mock.calls[0][1]?.headers).toEqual(fetch.mock.calls[1][1]?.headers)
    expect(busy).toHaveBeenLastCalledWith(false)
  })

  it('rejects mismatched fees and resumes a paid session without sending CASH', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ ...completed, fee: 1 }))
    const { rerender } = render(<ExitSummary session={session} {...summaryProps} />)
    confirmCheckout()
    await screen.findByRole('alert')
    expect(screen.queryByText(/Backend đã xác nhận checkout/)).not.toBeInTheDocument()
    rerender(<ExitSummary key="paid" session={{ ...session, status: 'PAID' }} {...summaryProps} />)
    expect(screen.getByRole('button', { name: /Mở cổng/ })).toBeEnabled()
    fetch.mockResolvedValueOnce(response(completed))
    fireEvent.click(screen.getByRole('button', { name: /Mở cổng/ }))
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận mở cổng/ }))
    await screen.findByText(/Backend đã xác nhận checkout/)
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).not.toHaveProperty('payment_method')
  })

  it('requires reviewing the refreshed fee after a tariff boundary and handles network failure', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'FEE_CHANGED', message: 'Phí đã thay đổi' }), { status: 409 }))
      .mockResolvedValueOnce(response({ ...session, fee: 18000 }))
      .mockResolvedValueOnce(response({ ...completed, fee: 18000 }))
    render(<ExitSummary session={session} {...summaryProps} />)
    confirmCheckout()
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận đã thu/ }))
    await screen.findByRole('button', { name: 'Cập nhật phí' })
    expect(screen.getByRole('button', { name: /Xác nhận thu tiền/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Cập nhật phí' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Xác nhận thu tiền/ })).toBeEnabled())
    expect(fetch).toHaveBeenCalledTimes(3)
    confirmCheckout()
    await screen.findByText(/Backend đã xác nhận checkout/)
    expect(JSON.parse(String(fetch.mock.calls[3][1]?.body)).expected_fee).toBe(18000)
  })

  it('shows missing photos explicitly and restricts checkout permission', () => {
    render(<ImageComparison plate="29A12345" />)
    expect(screen.getByText(/Không có ảnh lúc vào/)).toBeInTheDocument()
    expect(screen.getByText(/Chưa có ảnh lúc ra/)).toBeInTheDocument()
    expect(can({ ...user, role: 'ACCOUNTANT' }, 'checkout.create')).toBe(false)
    expect(can(user, 'checkout.create')).toBe(true)
    expect(can({ ...user, role: 'BUILDING_ADMIN' }, 'checkout.create')).toBe(false)
    expect(can({ ...user, role: 'SYSTEM_ADMIN' }, 'checkout.create')).toBe(false)
  })

  it('blocks checkout without an exit image and explains how to continue', () => {
    const requireImage = vi.fn()
    render(<ExitSummary session={{ ...session, exit_image_url: null }} {...summaryProps} onRequireExitImage={requireImage} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Chưa có ảnh xe ra')
    expect(screen.getByRole('button', { name: /Xác nhận thu tiền/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Chụp hoặc chọn ảnh xe ra' }))
    expect(requireImage).toHaveBeenCalledOnce()
  })

  it('allows attaching an exit image directly inside ExitSummary to unlock manual checkout', async () => {
    const updatedSession: ExitSession = {
      ...session,
      license_plate: null,
      ticket_code: 'BIKE-001',
      is_lost_ticket: true,
      exit_image_url: '/api/v1/alpr/media/manual-exit.jpg',
    }
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(updatedSession))
    const onAttach = vi.fn().mockResolvedValue('/api/v1/alpr/media/manual-exit.jpg')
    const onUpdated = vi.fn()
    render(
      <ExitSummary
        session={{ ...updatedSession, exit_image_url: null }}
        {...summaryProps}
        onAttachExitImage={onAttach}
        onSessionUpdated={onUpdated}
      />,
    )
    expect(screen.getByRole('button', { name: /Xác nhận thu tiền/ })).toBeDisabled()
    const file = new File(['jpeg'], 'exit-bike.jpg', { type: 'image/jpeg' })
    fireEvent.change(screen.getByLabelText('Tải ảnh xe ra trực tiếp'), { target: { files: [file] } })
    await waitFor(() => expect(onAttach).toHaveBeenCalledWith(file))
    await waitFor(() => expect(screen.getByRole('button', { name: /Xác nhận thu tiền/ })).toBeEnabled())
    expect(onUpdated).toHaveBeenCalledWith(expect.objectContaining({ exit_image_url: '/api/v1/alpr/media/manual-exit.jpg' }))
    const previewBody = JSON.parse(String(fetch.mock.calls[0][1]?.body))
    expect(previewBody).toMatchObject({
      exit_lane_id: 'out',
      session_id: 'parked',
      exit_image_url: '/api/v1/alpr/media/manual-exit.jpg',
      is_lost_ticket: true,
    })
  })

  it('requires an audited reason when the detected vehicle type does not match', () => {
    render(<ExitSummary session={{ ...session, vehicle_type_mismatch: true }} {...summaryProps} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Loại xe không khớp')
    expect(screen.getByRole('button', { name: /Xác nhận thu tiền/ })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Lý do xác nhận lệch loại xe'), { target: { value: 'Đã kiểm tra ảnh và biển số khớp.' } })
    expect(screen.getByRole('button', { name: /Xác nhận thu tiền/ })).toBeEnabled()
  })

  it('displays Vietnamese status badges for check-in history', () => {
    render(<RecentHistory items={[
      { id: '1', plateNumber: '29A12345', accepted: true, confirmedAt: '2026-11-01T08:00:00Z' },
      { id: '2', plateNumber: '30F99999', accepted: false, confirmedAt: '2026-11-01T08:05:00Z' },
    ]} />)
    expect(screen.getByText('Đã duyệt')).toBeInTheDocument()
    expect(screen.getByText('Đã sửa tay')).toBeInTheDocument()
  })
})

describe('Station shortcuts', () => {
  it('uses active buttons and ignores text editing, dialogs, repeats, modifiers and unmount', () => {
    const click = vi.fn()
    const root = createRef<HTMLElement>()
    function Controls() {
      useStationShortcuts(root)
      return <section ref={root}><input aria-label="plate" /><div contentEditable data-testid="editor" />
        <button data-station-shortcut="capture" onClick={click}>Capture</button>
        <button data-station-shortcut="cash" disabled onClick={click}>Cash</button>
      </section>
    }
    const { unmount } = render(<Controls />)
    fireEvent.keyDown(window, { key: 'F2' })
    expect(click).toHaveBeenCalledOnce()
    fireEvent.keyDown(screen.getByLabelText('plate'), { key: 'F2' })
    fireEvent.keyDown(screen.getByTestId('editor'), { key: 'F2' })
    fireEvent.keyDown(window, { key: 'F2', repeat: true })
    fireEvent.keyDown(window, { key: 'F2', ctrlKey: true })
    fireEvent.keyDown(window, { key: 'F8' })
    const dialog = document.createElement('dialog'); dialog.open = true; document.body.append(dialog)
    fireEvent.keyDown(window, { key: 'F2' }); dialog.remove()
    const alertDialog = document.createElement('div'); alertDialog.setAttribute('role', 'alertdialog'); alertDialog.setAttribute('aria-modal', 'true'); document.body.append(alertDialog)
    fireEvent.keyDown(window, { key: 'F2' }); alertDialog.remove()
    expect(click).toHaveBeenCalledOnce()
    unmount()
    fireEvent.keyDown(window, { key: 'F2' })
    expect(click).toHaveBeenCalledOnce()
  })
})
