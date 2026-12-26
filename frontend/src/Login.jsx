import { useState } from 'react'
import { api, isAdminPreview, isDemoPreview } from './api'
import eye from './assets/eye.svg'
import alertIcon from './assets/alert.svg'

export default function Login({ onSuccess }) {
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    try {
      const { user } = await api('/auth/login', { method: 'POST', body: { loginId, password } })
      onSuccess(user)
    } catch (err) {
      setError(err)
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <div>
        <h1>{isDemoPreview ? '課程系統展示' : '校務帳號登入'}</h1>
        <p className="muted">{isDemoPreview
          ? '示範模式：帳號 demo，密碼 preview。請勿輸入真實帳密。'
          : '請使用校務帳號登入，查詢課程並規劃課表。'}</p>
      </div>
      {isDemoPreview && <button className="course-button" type="button" onClick={() => {
        setLoginId('demo')
        setPassword('preview')
        setError(null)
      }}>填入示範帳密</button>}
      {isAdminPreview && <button className="course-button" type="button" onClick={() => {
        setLoginId('admin-demo')
        setPassword('preview')
        setError(null)
      }}>填入管理者展示帳密</button>}
      <label>校務帳號
        <span className="input">
          <input value={loginId} onChange={(e) => setLoginId(e.target.value)} autoComplete="username" maxLength={30} required />
        </span>
      </label>
      <label>密碼
        <span className="input">
          <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder={error ? '請重新輸入密碼' : ''} autoComplete="current-password" maxLength={200} required />
          <button type="button" className="eye" aria-label={show ? '隱藏密碼' : '顯示密碼'} onClick={() => setShow(!show)}>
            <img src={eye} alt="" />
          </button>
        </span>
      </label>
      {error && (
        <div className="error" role="alert">
          <img src={alertIcon} alt="" />
          <div><strong>登入失敗</strong>{error.message}，{error.suggestion}。</div>
        </div>
      )}
      <button className="primary" disabled={busy}>{busy ? '登入中…' : error ? '重新登入' : '登入'}</button>
    </form>
  )
}