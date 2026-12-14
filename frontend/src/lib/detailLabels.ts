export type DetailBadgeTone = 'emerald' | 'indigo' | 'amber' | 'sky' | 'slate' | 'danger'

export type DetailStatusMeta = {
  label: string
  tone: DetailBadgeTone
}

const DETECTION_STATUS_META: Record<string, DetailStatusMeta> = {
  CONFIRMED: { label: 'Đã xác nhận', tone: 'emerald' },
  CORRECTED: { label: 'Đã sửa tay', tone: 'indigo' },
  NEEDS_CONFIRMATION: { label: 'Cần xác nhận', tone: 'amber' },
  DETECTED: { label: 'Đã nhận diện', tone: 'sky' },
  NO_PLATE: { label: 'Không có biển', tone: 'slate' },
  REJECTED: { label: 'Từ chối', tone: 'danger' },
  ERROR: { label: 'Lỗi', tone: 'danger' },
  PENDING: { label: 'Đang chờ', tone: 'amber' },
}

const PARKING_STATUS_META: Record<string, DetailStatusMeta> = {
  COMPLETED: { label: 'Hoàn tất', tone: 'emerald' },
  EXITED: { label: 'Hoàn tất', tone: 'emerald' },
  PAID: { label: 'Đã thanh toán', tone: 'emerald' },
  PARKED: { label: 'Đang đỗ', tone: 'sky' },
  ACTIVE: { label: 'Đang đỗ', tone: 'sky' },
  PAYMENT_PENDING: { label: 'Chờ thanh toán', tone: 'amber' },
  CANCELLED: { label: 'Đã hủy', tone: 'danger' },
  EXCEPTION: { label: 'Ngoại lệ', tone: 'danger' },
}

const PARKING_SOURCE_LABEL: Record<string, string> = {
  AI_ACCEPTED: 'AI tự duyệt',
  OPERATOR_CORRECTED: 'AI (đã sửa)',
  AI_CORRECTED: 'AI (đã sửa)',
  MANUAL_ENTRY: 'Nhập thủ công',
  STATION_AUTO: 'Tự động (Station)',
  OPERATOR_MANUAL: 'Thủ công (Operator)',
  CHECK_OUT_DIRECT: 'Checkout trực tiếp',
  CASH_PAYMENT: 'Thu tiền mặt',
}

const AUDIT_ACTION_LABEL: Record<string, string> = {
  CHECKOUT_COMPLETED: 'Hoàn tất checkout',
  CHECKOUT_FEE_CALCULATED: 'Tính phí xe ra',
  PAYMENT_RECEIVED: 'Đã thu tiền',
  CREATE_CHECKIN: 'Tạo check-in',
  CONFIRM_PLATE: 'Xác nhận biển số',
  LOST_TICKET_PREVIEW: 'Xem trước mất vé',
  LOST_TICKET_PROCESSED: 'Xử lý mất vé',
  BARRIER_OVERRIDE: 'Mở cổng thủ công',
  EMERGENCY_BARRIER_OPEN: 'Mở cổng khẩn cấp',
  COMPENSATE_SESSION: 'Bù trừ phiên gửi xe',
  DATA_INTEGRITY_ALERT: 'Cảnh báo toàn vẹn dữ liệu',
  PAYMENT_REFUNDED: 'Hoàn tiền',
  CREATE_PAYMENT: 'Tạo giao dịch thanh toán',
  CREATE_INVOICE: 'Tạo hóa đơn',
  PAYMENT_CALLBACK: 'Phản hồi thanh toán',
}

const VEHICLE_TYPE_LABEL: Record<string, string> = {
  CAR: 'Ô tô',
  MOTORBIKE: 'Xe máy',
  BICYCLE: 'Xe đạp',
}

export function getDetectionStatusMeta(status?: string | null): DetailStatusMeta {
  if (!status) return { label: 'Không rõ', tone: 'slate' }
  return DETECTION_STATUS_META[status] ?? { label: status, tone: 'slate' }
}

export function getParkingStatusMeta(status?: string | null): DetailStatusMeta {
  if (!status) return { label: 'Không rõ', tone: 'slate' }
  return PARKING_STATUS_META[status] ?? { label: status, tone: 'slate' }
}

export function formatParkingSource(source?: string | null): string {
  if (!source) return '—'
  return PARKING_SOURCE_LABEL[source] ?? source
}

export function formatAuditAction(action?: string | null): string {
  if (!action) return '—'
  return AUDIT_ACTION_LABEL[action] ?? action
}

export function formatVehicleType(type?: string | null): string {
  if (!type) return '—'
  return VEHICLE_TYPE_LABEL[type.toUpperCase()] ?? type
}

export function formatDirection(dir?: string | null): string {
  if (dir === 'IN') return 'Vào'
  if (dir === 'OUT') return 'Ra'
  return '—'
}

export function getConfidenceTone(confidence: number): 'emerald' | 'amber' | 'danger' {
  const pct = confidence * 100
  if (pct >= 85) return 'emerald'
  if (pct >= 60) return 'amber'
  return 'danger'
}

export function shortUuid(value?: string | null): string {
  if (!value) return '—'
  if (value.length <= 14) return value
  return `${value.slice(0, 8)}…${value.slice(-4)}`
}
