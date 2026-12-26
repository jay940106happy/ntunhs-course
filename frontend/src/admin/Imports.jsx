import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { Button, Field, Message, Panel, Table, dateText, errorText, fieldValue, options } from './ui'

const statusLabel = { RUNNING: '匯入中', DONE: '已完成', FAILED: '匯入中斷' }

export default function Imports({ terms, refresh }) {
  const [id, setId] = useState('')
  const [job, setJob] = useState(null)
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const refreshed = useRef(refresh)
  refreshed.current = refresh
  useEffect(() => {
    if (!id) return
    let active = true
    let timer
    async function load() {
      try {
        const next = await api(`/admin/imports/${id}`)
        if (!active) return
        setJob(next)
        if (next.status === 'RUNNING') timer = setTimeout(load, 1800)
        else refreshed.current()
      } catch (error) { if (active) setNotice({ error: true, text: errorText(error) }) }
    }
    load()
    return () => { active = false; clearTimeout(timer) }
  }, [id])

  async function upload(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setNotice(null)
    const file = form.get('file')
    if (!file?.size || file.size > 20 * 1024 * 1024 || !/\.(csv|xlsx)$/i.test(file.name)) {
      setNotice({ error: true, text: '請選擇不超過 20 MB 的 CSV 或 XLSX 檔案。' }); return
    }
    setBusy(true)
    try {
      const result = await api('/admin/imports', { method: 'POST', body: form })
      setJob(null)
      setId(String(result.jobId))
      setNotice({ text: result.previewOnly ? `展示工作 #${result.jobId}：CSV 欄名已驗證，未寫入課程。` : `已送出匯入工作 #${result.jobId}。` })
    } catch (error) { setNotice({ error: true, text: errorText(error) }) }
    finally { setBusy(false) }
  }
  return <div className="course-stack">
    <Panel title="課程批次匯入" subtitle="依選定學期將 CSV 或 Excel 班次寫入課程資料庫。">
      <form className="admin-filters" onSubmit={upload}>
        <Field label="學期代碼" name="term" pattern="[0-9]{3}[12]" placeholder="例如 1152" list="import-term-options" required />
        <datalist id="import-term-options">{options(terms.filter((term) => !term.archivedAt), 'code').map(([code, name]) => <option key={code} value={code}>{name}</option>)}</datalist>
        <Field label="課程檔案" name="file" type="file" accept=".csv,.xlsx" required />
        <Button primary type="submit" disabled={busy || job?.status === 'RUNNING'}>{busy ? '上傳中…' : '開始匯入'}</Button>
      </form>
      <p className="admin-note">檔案最大 20 MB。使用原始課程 CSV 的欄名；同一學期的相同課號會更新原有班次。</p>
      <Message notice={notice} />
    </Panel>
    <Panel title="匯入進度" subtitle="以工作編號查詢處理結果與逐筆錯誤。">
      <form className="admin-filters" onSubmit={(event) => {
        event.preventDefault(); const next = fieldValue(new FormData(event.currentTarget), 'jobId')
        if (next !== id) { setJob(null); setNotice(null); setId(next) }
      }}>
        <Field label="工作編號" type="number" min="1" step="1" name="jobId" required />
        <Button type="submit">查詢進度</Button>
      </form>
      {job ? <>
        <p className="admin-note" role="status">#{job.id}｜{job.fileName}｜{job.term}｜{job.previewOnly ? '僅驗證欄名，未匯入' : statusLabel[job.status]}｜{dateText(job.finishedAt ?? job.createdAt)}</p>
        <div className="admin-metrics">{[['新增', job.created], ['更新', job.updated], ['失敗', job.failed]].map(([label, value]) =>
          <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
        {!!job.errors?.length && <Table label="匯入錯誤" columns={['列號', '原因']}
          rows={job.errors.map(({ row, reason }, index) => ({ id: index, cells: [row ?? '—', reason] }))} />}
      </> : <p className="admin-empty">{id && !notice?.error ? '取得匯入進度中…' : '尚無可顯示的匯入結果。'}</p>}
    </Panel>
  </div>
}