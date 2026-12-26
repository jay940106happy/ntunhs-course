import { Account } from './Account'
import { useEffect, useRef, useState } from 'react'
import { api } from './api'

export default function StudentHeader({ onLogout, notificationsOnly = false }) {
  const [settings,setSettings] = useState(false)
  const [user, setUser] = useState(null)
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const bell = useRef(null)
  const panel = useRef(null)
  const refresh = () => api('/me').then(setUser).catch(() => {})
  useEffect(() => {
    refresh()
    window.addEventListener('student-notifications', refresh)
    return () => window.removeEventListener('student-notifications', refresh)
  }, [])
  useEffect(() => {
    if (!open) return
    let active = true
    api('/me/notifications?pageSize=20').then((data) => { if (active) setItems(data.items) })
      .catch((error) => { if (active) setMessage(error.message) })
    panel.current?.focus()
    function outside(event) {
      if (!panel.current?.contains(event.target) && !bell.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => { active = false; document.removeEventListener('pointerdown', outside) }
  }, [open])
  async function action(path, isLogout = false) {
    setMessage('')
    setBusy(true)
    try {
      await api(path, { method: 'POST' })
      if (isLogout) onLogout()
      else {
        await refresh()
        setItems((await api('/me/notifications?pageSize=20')).items)
      }
    } catch (error) { setMessage(error.message); setOpen(true) }
    finally { setBusy(false) }
  }
  return <div className="student-header">
    {!notificationsOnly && <>
    {user && <span className="student-name">{[user.name, user.department, user.grade && `${user.grade} 年級`].filter(Boolean).join(' ｜ ')}</span>}
    {settings && <Account onClose={() => { setSettings(false); refresh() }}/>}
    <button className="header-button" onClick={() => setSettings(true)}>個人設定</button>
    <button className="header-button" disabled={busy} onClick={() => action('/auth/logout', true)}>登出</button></>}
    <button ref={bell} className="header-button bell" aria-expanded={open} aria-controls="notification-panel"
      aria-label={`通知${user?.unreadNotifications ? `，${user.unreadNotifications} 則未讀` : ''}`}
      onClick={() => { setMessage(''); setOpen(!open) }}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0" /></svg>
      {!!user?.unreadNotifications && <span aria-hidden="true">{user.unreadNotifications}</span>}
    </button>
    {open && <section ref={panel} tabIndex={-1} id="notification-panel" aria-labelledby="notification-title" className="notification-panel"
      onKeyDown={(event) => { if (event.key === 'Escape') { setOpen(false); bell.current?.focus() } }}>
      <div className="course-panel-heading"><h2 id="notification-title">通知</h2>
        <button className="course-button" disabled={busy || !user?.unreadNotifications} onClick={() => action('/me/notifications/read-all')}>全部標示為已讀</button></div>
      {message && <p role="alert" className="course-feedback--error">{message}</p>}
      {!items ? <p>載入通知中…</p> : !items.length ? <p>目前沒有通知。</p> : <ul>{items.map((item) => <li key={item.id} className={item.readAt ? '' : 'unread'}>
        <div>{item.message}<time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('zh-TW')}</time></div>
        {item.courseCode && item.term ? <button className="course-button primary" disabled={busy} onClick={async () => {
          if (!item.readAt) await action(`/me/notifications/${item.id}/read`)
          window.dispatchEvent(new CustomEvent('show-notified-course', { detail: item }))
          setOpen(false)
        }}>立即前往</button> : !item.readAt && <button className="course-button" disabled={busy} onClick={() => action(`/me/notifications/${item.id}/read`)}>標為已讀</button>}
      </li>)}</ul>}
    </section>}
  </div>
}