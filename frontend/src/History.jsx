import { useState } from 'react'
import { Button, Pager, dateText, useResource } from './admin/ui'
import { downloadReport } from './report'

export function Exports({ result }) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  async function save(format) {
    setWorking(true)
    setError('')
    try { await downloadReport(result, format) }
    catch (e) { setError('匯出失敗。' + e.message) }
    finally { setWorking(false) }
  }
  return <div className="course-buttons">
    <Button disabled={working} onClick={() => save('pdf')}>下載 PDF</Button>
    <Button disabled={working} onClick={() => save('png')}>下載 PNG</Button>
    {error && <p role="alert">{error}</p>}
  </div>
}

export function History({ term, revision, onRepeat, children }) {
  const [page,setPage] = useState(1)
  const [selected,setSelected] = useState(null)
  const history = useResource('/simulations?term=' + encodeURIComponent(term) + '&page=' + page + '&pageSize=5', revision)
  const detail = useResource(selected ? '/simulations/' + selected : null)
  return <section className="history">
    <h3>歷史模擬紀錄</h3>
    {history.error && <p role="alert">{history.error.message}</p>}
    {history.data && <>
      {!history.data.total && <p>此學期尚無模擬紀錄。</p>}
      {history.data.items.map(item => <div key={item.id} className="plan-item">
        <p>#{item.id}　{dateText(item.createdAt)}　中選 {item.admitted} / {item.courses} 門</p>
        <Button onClick={() => setSelected(selected === item.id ? null : item.id)}>{selected === item.id ? '收合' : '查看結果'}</Button>
      </div>)}
      <Pager result={history.data} onPage={n => { setPage(n); setSelected(null) }}/>
    </>}
    {detail.error && <p role="alert">{detail.error.message}</p>}
    {detail.data && <>
      {children(detail.data)}
      {onRepeat && <Button onClick={() => onRepeat(detail.data)}>套用參數與種子</Button>}
    </>}
  </section>
}
