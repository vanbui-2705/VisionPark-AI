import { useEffect, useState } from 'react'
import { apiClient } from '../../api/client'
import { Alert } from '../../components/ui/Alert'
import { t as translate } from '../../lib/i18n'
import { applyPreferences, loadPreferences, type Preferences } from '../../lib/preferences'

export function PreferencesEditor() {
  const [language, setLanguage] = useState<Preferences['language']>('vi')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    loadPreferences()
      .then((pref) => setLanguage(pref.language))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  const save = async () => {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const payload: Preferences = { theme: 'light', language }
      const saved = await apiClient.put<Preferences>('/api/v1/auth/preferences', payload)
      applyPreferences({ theme: 'light', language: saved.language ?? language })
      setMessage(translate('Đã lưu cài đặt.'))
    } catch (e) {
      setError(e instanceof Error ? e.message : translate('Lưu thất bại.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card card-polished settings-prefs-card stack">
      <div className="card-head">
        <div>
          <span className="card-kicker">WORKSPACE PREFERENCES</span>
          <h2>{translate('Ngôn ngữ')}</h2>
        </div>
      </div>
      <p className="muted settings-card-desc">
        Chọn ngôn ngữ hiển thị cho toàn bộ giao diện làm việc. Cài đặt được đồng bộ theo tài khoản của bạn.
      </p>
      {error && <Alert variant="error">{error}</Alert>}
      {message && <Alert variant="success">{message}</Alert>}

      <div className="settings-prefs-body">
        <label className="field">
          <span>{translate('Ngôn ngữ')}</span>
          <select
            value={language}
            disabled={busy}
            onChange={(e) => setLanguage(e.target.value as Preferences['language'])}
          >
            <option value="vi">{translate('Tiếng Việt')}</option>
            <option value="en">English</option>
          </select>
        </label>
      </div>

      <div className="row-actions">
        <button type="button" className="btn m5-btn-emerald" disabled={busy} onClick={() => void save()}>
          {busy ? 'Đang lưu...' : translate('Lưu')}
        </button>
      </div>
    </section>
  )
}
