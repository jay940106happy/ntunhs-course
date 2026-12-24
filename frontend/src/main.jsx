import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api } from './api'
import Login from './Login'
import cap from './assets/cap.svg'
import check from './assets/check.svg'
import './styles.css'

function App() {
  const [view, setView] = useState('loading') // loading | login | success | courses
  const [total, setTotal] = useState(null)

  useEffect(() => {
    api('/me').then(() => setView('courses')).catch(() => setView('login'))
  }, [])

  // 暫時的課程頁：先確認前後端與資料庫有接通
  useEffect(() => {
    if (view !== 'courses') return
    api('/meta')
      .then(({ terms }) => api(`/offerings?term=${terms[0].code}&pageSize=1`))
      .then((r) => setTotal(`目前學期共 ${r.total} 個班次`))
      .catch((e) => setTotal(e.message))
  }, [view])

  return (
    <>
      <header><span className="logo"><img src={cap} alt="" /></span>北護課程查詢系統</header>
      <main>
        {view === 'login' && <Login onSuccess={() => setView('success')} />}
        {view === 'success' && (
          <section className="card center">
            <span className="badge"><img src={check} alt="" /></span>
            <div>
              <h1>登入成功</h1>
              <p className="muted">你已登入北護課程查詢系統。<br />現在可以查詢課程、規劃課表或加入候補。</p>
            </div>
            <button className="primary" onClick={() => setView('courses')}>前往課程查詢</button>
          </section>
        )}
        {view === 'courses' && <section className="card"><h1>課程查詢</h1><p>{total ?? '載入中…'}</p></section>}
      </main>
      <footer>
        <span>預排僅供課表規劃，正式選課結果請以選課系統為準。</span>
        <span>北護教務服務　｜　選課操作說明</span>
      </footer>
    </>
  )
}

createRoot(document.getElementById('root')).render(<App />)
