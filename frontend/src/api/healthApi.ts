import { apiClient } from './client.ts'
import { ApiError } from './errors.ts'
import type { HealthStatus } from './types.ts'

export const healthApi = {
  live(): Promise<unknown> {
    return apiClient.get('/health/live')
  },
  async ready(): Promise<HealthStatus> {
    const raw = await apiClient.get<HealthStatus>('/health/ready', { acceptStatus: 503 })
    if (raw?.status !== 'ready' && raw?.status !== 'not_ready') {
      throw new ApiError('Không đọc được trạng thái hệ thống.', { status: 503, code: 'INVALID_READINESS_RESPONSE' })
    }
    return { ...raw,
      database: raw.database ? { ...raw.database, ready: raw.database.status === 'ready' } : undefined,
      alpr: raw.alpr ? { ...raw.alpr, ready: raw.alpr.status === 'ready', model_version: raw.alpr.version } : undefined,
    }
  },
}
