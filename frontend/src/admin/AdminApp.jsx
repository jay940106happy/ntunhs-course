import { Account } from '../Account'
import StudentHeader from '../StudentHeader'
import { useEffect, useState } from 'react'
import { api, isDemoPreview } from '../api'
import cap from '../assets/cap.svg'
import Offerings from './Offerings'
import Imports from './Imports'
import Users from './Users'
import Terms from './Terms'
import { Button, Message, useAction, useResource } from './ui'
import './admin.css'

const sections = [
  { key: 'courses', title: '課程管理', number: '01', description: '查詢與維護開課班次、教師、上課時間及名額。', Component: Offerings },
  { key: 'imports', title: '批次匯入', number: '02', description: '上傳課程資料並追蹤匯入進度、成功與失敗筆數。', Component: Imports },
  { key: 'users', title: '帳號管理', number: '03', description: '查詢學生與管理者帳號，維護角色及登入狀態。', Component: Users },
  { key: 'terms', title: '學期設定', number: '04', description: '管理學期、學分上下限與封存作業。', Component: Terms },
]

function activeSection() {
  const key = location.hash.replace('#admin/', '')
  return sections.find((section) => section.key === key) ?? sections[0]
}

export default function AdminApp({ user, onLogout }) {
  const [settings,setSettings] = useState(false)
  const [section, setSection] = useState(activeSection)
  const [revision, setRevision] = useState(0)
  const action = useAction()
  const terms = useResource('/admin/terms', revision)
  const meta = useResource('/meta', revision)
  useEffect(() => {
    const update = () => setSection(activeSection())
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  const { Component } = section
  const ready = Boolean(terms.data && meta.data)
  const fetchError = terms.error ?? meta.error
  const refresh = () => setRevision((n) => n + 1)
  return <div className="admin-shell">
    <header className="admin-top">
      <span className="logo"><img src={cap} alt="" /></span>
      <strong>北護課程查詢系統</strong><span className="admin-badge">管理者</span>
      <div className="admin-top-right"><span>{user.name}</span>
        <Button onClick={() => setSettings(true)}>個人設定</Button>
        <StudentHeader notificationsOnly/>
        {settings && <Account onClose={() => { setSettings(false); refresh() }}/>}<Button disabled={action.busy} onClick={async () => {
        if (await action.run(() => api('/auth/logout', { method: 'POST' }))) {
          history.replaceState(null, '', location.pathname + location.search)
          onLogout()
        }
      }}>登出</Button></div>
    </header>
    <div className="admin-layout">
      <aside className="admin-sidebar"><p>教務管理</p>
        <nav aria-label="管理後台導覽">{sections.map(({ key, number, title }) => <a key={key} href={`#admin/${key}`}
          aria-current={section.key === key ? 'page' : undefined}><span>{number}</span>{title}</a>)}</nav>
      </aside>
      <main className="admin-main">
        <div className="admin-heading"><p>教務管理後台 / {section.title}</p><h1>{section.title}</h1><p>{section.description}</p></div>
        {isDemoPreview && <p className="admin-demo" role="status">展示模式：變更僅保存在目前瀏覽器頁面，不寫入正式資料庫、不寄信。</p>}
        <Message notice={action.notice ?? (fetchError ? { error: true, text: fetchError.message } : null)} />
        {fetchError ? <Button onClick={refresh}>重新載入</Button>
          : ready ? <Component key={section.key} user={user} terms={terms.data.items} meta={meta.data} departments={meta.data.departments} refresh={refresh} />
            : <p role="status" className="admin-empty">載入管理資料中…</p>}
      </main>
    </div>
  </div>
}