import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../../src/api/client'
import { setLanguage, t } from '../../src/lib/i18n'
import { loadPreferences } from '../../src/lib/preferences'

afterEach(() => {
  vi.restoreAllMocks()
  setLanguage('vi')
  localStorage.clear()
})

it('restores language from server while forcing light mode even if server saved dark', async () => {
  localStorage.clear()
  vi.spyOn(apiClient, 'get').mockResolvedValue({ theme: 'dark', language: 'en' })
  await loadPreferences()
  expect(document.documentElement.dataset.theme).toBe('light')
  expect(document.documentElement.lang).toBe('en')
  expect(t('Lịch sử nhận diện')).toBe('Recognition history')
  expect(JSON.parse(localStorage.getItem('vp.preferences')!)).toEqual({ theme: 'light', language: 'en' })
})
