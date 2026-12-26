import { useState } from 'react'
import { api } from '../api'

export default function ResetPassword() {
  const [token] = useState(() => location.hash.slice(1))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  async function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (form.get('password') !== form.get('again')) { setError('兩次輸入的密碼不同。'); return }
    setBusy(true)
    setError('')
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, newPassword: form.get('password') } })
      history.replaceState(null, '', location.pathname)
      setDone(true)
    } catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }
  return <main className="course-main"><form className="card" onSubmit={submit}>
    <h1>設定帳號密碼</h1>
    {done ? <p role="status">密碼已設定。請使用新密碼登入。</p> : !token ? <p role="alert">缺少設定連結，請向管理者索取新連結。</p> : <>
      <p className="muted">請使用至少 8 碼，並包含英文字母和數字。</p>
      <label>新密碼<span className="input"><input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={200} /></span></label>
      <label>再次輸入<span className="input"><input name="again" type="password" autoComplete="new-password" required minLength={8} maxLength={200} /></span></label>
      {error && <p role="alert" className="course-feedback--error">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? '處理中…' : '設定密碼'}</button>
    </>}
    <a href="./">返回登入</a>
  </form></main>
}