import { apiClient } from './client.ts'

export interface Building {
  id: string
  code: string
  name: string
  address: string
  timezone: string
  is_active: boolean
}

export interface BuildingProvision {
  building: Building
  admin: { id: string; username: string; display_name: string; must_change_password: boolean; building_id: string }
  temporary_password: string
}

export const buildingsApi = {
  list: () => apiClient.get<Building[]>('/api/v1/buildings'),
  create: (payload: Pick<Building, 'code' | 'name' | 'address' | 'timezone'>) =>
    apiClient.post<Building>('/api/v1/buildings', payload),
  provision: (building: Pick<Building, 'code' | 'name' | 'address' | 'timezone'>, admin: { username: string; display_name: string; email: string | null }) =>
    apiClient.post<BuildingProvision>('/api/v1/buildings/provision', { building, admin }),
  createAdmin: (buildingId: string, admin: { username: string; display_name: string; email: string | null }) =>
    apiClient.post<{ user: BuildingProvision['admin']; temporary_password: string }>(`/api/v1/buildings/${buildingId}/admins`, admin),
  setActive: (id: string, is_active: boolean) =>
    apiClient.patch<Building>(`/api/v1/buildings/${id}`, { is_active }),
}
