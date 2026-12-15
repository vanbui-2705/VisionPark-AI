import { apiClient } from '../api/client'
import { setLanguage } from './i18n'

export type Preferences = { theme: 'light'; language: 'vi' | 'en' }
type ServerPreferences = { theme?: 'light' | 'dark' | string; language: 'vi' | 'en' }

export function applyPreferences(pref: Pick<ServerPreferences, 'language'> & { theme?: string }) {
  const normalized: Preferences = {
    theme: 'light',
    language: pref.language === 'en' ? 'en' : 'vi',
  }
  document.documentElement.dataset.theme = 'light'
  document.documentElement.lang = normalized.language
  setLanguage(normalized.language)
  localStorage.setItem('vp.preferences', JSON.stringify(normalized))
  window.dispatchEvent(new CustomEvent('vp-preferences', { detail: normalized }))
  return normalized
}

export function initLightMode() {
  document.documentElement.dataset.theme = 'light'
  try {
    const raw = localStorage.getItem('vp.preferences')
    if (!raw) return
    const parsed = JSON.parse(raw) as Partial<ServerPreferences>
    const language: 'vi' | 'en' = parsed.language === 'en' ? 'en' : 'vi'
    applyPreferences({ theme: 'light', language })
  } catch {
    localStorage.removeItem('vp.preferences')
  }
}

export async function loadPreferences(): Promise<Preferences> {
  const pref = await apiClient.get<ServerPreferences>('/api/v1/auth/preferences')
  if (
    (pref.theme !== undefined && !['light', 'dark'].includes(pref.theme)) ||
    !['vi', 'en'].includes(pref.language)
  ) {
    throw new Error('Invalid preferences response')
  }
  return applyPreferences({ theme: 'light', language: pref.language })
}
