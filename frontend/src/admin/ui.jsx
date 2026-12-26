import { useEffect, useRef, useState } from 'react'
import { api } from '../api'

export const errorText = (error) => [error.message, error.suggestion].filter(Boolean).join('。')
export const options = (items, key = 'id') => items.map((item) => [item[key], item.name])
export const fieldValue = (fields, name) => String(fields.get(name) ?? '').trim()
export const optional = (fields, name) => fieldValue(fields, name) || null
export const numeric = (fields, name) => optional(fields, name) == null ? null : Number(fields.get(name))
export const dateText = (value) => value ? new Intl.DateTimeFormat('zh-TW', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Taipei' }).format(new Date(value)) : '—'

export function Button({ children, primary, ...props }) {
  return <button type="button" className={`course-button${primary ? ' primary' : ''}`} {...props}>{children}</button>
}

export function Field({ label, choices, ...props }) {
  return <label>{label}{choices ? <select {...props}>{choices.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select>
    : props.type === 'textarea' ? <textarea {...{ ...props, type: undefined }} rows={3} /> : <input {...props} />}</label>
}

export function Panel({ title, subtitle, action, children }) {
  return <section className="course-panel admin-panel">
    <div className="course-panel-heading"><div><h2>{title}</h2>{subtitle && <p className="muted">{subtitle}</p>}</div>{action}</div>
    {children}
  </section>
}

export function Table({ columns, rows, empty = '沒有符合條件的資料。', label }) {
  if (!rows.length) return <p className="admin-empty" role="status">{empty}</p>
  return <div className="course-table-wrap" role="region" tabIndex={0} aria-label={label}>
    <table className="admin-table">
      <thead><tr>{columns.map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
      <tbody>{rows.map(({ id, cells }) => <tr key={id}>{cells.map((cell, index) => index === 0
        ? <th scope="row" key={index}>{cell}</th> : <td key={index}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div>
}

export function Pager({ result, onPage }) {
  if (!result || result.total <= result.pageSize) return null
  const pages = Math.ceil(result.total / result.pageSize)
  return <div className="admin-pager">
    <span>第 {result.page}／{pages} 頁，共 {result.total} 筆</span>
    <Button disabled={result.page <= 1} onClick={() => onPage(result.page - 1)}>上一頁</Button>
    <Button disabled={result.page >= pages} onClick={() => onPage(result.page + 1)}>下一頁</Button>
  </div>
}

export function Dialog({ title, children, busy, onClose, onSubmit, submit = '儲存', disabled }) {
  const ref = useRef()
  useEffect(() => {
    const dialog = ref.current
    const previous = document.activeElement
    dialog.showModal()
    if (!dialog.contains(document.activeElement)) dialog.focus()
    return () => {
      dialog.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [])
  return <dialog ref={ref} className="wait-dialog admin-dialog" aria-labelledby="admin-dialog-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={(event) => { event.preventDefault(); onSubmit(new FormData(event.currentTarget)) }}>
      <div className="course-panel-heading"><h2 id="admin-dialog-title">{title}</h2>
        <Button onClick={onClose} disabled={busy} aria-label="關閉視窗">×</Button></div>
      {children}
      <div className="course-buttons"><Button onClick={onClose} disabled={busy}>取消</Button>
        <Button primary type="submit" disabled={busy || disabled}>{busy ? '處理中…' : submit}</Button></div>
    </form>
  </dialog>
}

export function Message({ notice }) {
  return notice && <p className={`course-feedback${notice.error ? ' course-feedback--error' : ''}`}
    role={notice.error ? 'alert' : 'status'}>{notice.text}</p>
}

export function useResource(path, revision = 0) {
  const [state, setState] = useState({ path: null, revision: -1 })
  useEffect(() => {
    if (!path) return
    let active = true
    api(path).then((data) => { if (active) setState({ path, revision, data }) })
      .catch((error) => { if (active) setState({ path, revision, error }) })
    return () => { active = false }
  }, [path, revision])
  return path && state.path === path ? { ...state, loading: state.revision !== revision } : { loading: Boolean(path) }
}

export function queryPath(path, values) {
  const params = new URLSearchParams(Object.entries(values).filter(([, value]) => value !== '' && value != null))
  return `${path}?${params}`
}

export function useAction() {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  async function run(action, text) {
    setBusy(true)
    setNotice(null)
    try {
      const data = await action()
      if (text) setNotice({ text: typeof text === 'function' ? text(data) : text })
      return true
    } catch (error) { setNotice({ error: true, text: errorText(error) }); return false }
    finally { setBusy(false) }
  }
  return { busy, notice, setNotice, run }
}