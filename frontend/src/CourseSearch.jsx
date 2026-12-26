import { CourseDetails } from './Account'
import { Fragment, useEffect, useState } from 'react'
import { api, isDemoPreview } from './api'
import { clashes, exportCourses, Plan, Schedule, WaitlistDialog, weekdays } from './Schedule'

const pageSize = 20
const defaults = (term = '') => ({ term, departmentId: '', weekday: '', keyword: '' })
const preselection = (term) => `/preselections/${encodeURIComponent(term)}`

function SelectField({ label, options, value, onChange }) {
  return (
    <label>{label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
  )
}

function CourseRow({ course, added, pending, disabled, queued, warning, onDetails, onFull, onAdd, onConfirm, onCancel }) {
  const { nameZh, fullCode, category, credits, teachers, slots, classroom, enrolled, capacity } = course
  const remaining = enrolled == null || capacity == null ? null : capacity - enrolled
  const state = warning ? ['tight', '衝堂'] : queued ? ['queue', '候補中'] : remaining == null ? ['unknown', '未公布'] : remaining <= 0 ? ['full', '額滿'] : remaining <= 5 ? ['tight', '名額緊張'] : ['open', '可加選']
  const full = remaining !== null && remaining <= 0
  const action = full && queued ? '取消候補' : added ? '已加入預選' : queued && full ? '取消候補' : full ? '加入候補' : '＋ 加入預選'
  return (
    <Fragment><tr className={warning ? 'course-warning' : undefined}>
      <th scope="row"><button className="text-link" onClick={() => onDetails(course)}>{nameZh}</button><span className="course-secondary">{fullCode}{category && ` · ${category}`}</span></th>
      <td>{course.className || '—'}</td>
      <td>{credits ?? '—'}</td>
      <td>{teachers?.join('、') || '未公布'}</td>
      <td>{slots?.length ? slots.map(({ weekday, periods }) => (
        <span key={weekday} className="course-slot">{weekdays[weekday - 1]} {periods.join('、')} 節</span>
      )) : '未公布'}<span className="course-secondary">{classroom || '教室未公布'}</span></td>
      <td className="course-count">{enrolled ?? '—'} / {capacity ?? '—'}</td>
      <td><span className={`course-tag course-tag--${state[0]}`}>{state[1]}</span></td>
      <td className="course-action">
        <button type="button" className={action.startsWith('＋') ? 'course-button primary' : 'course-button'} disabled={disabled || (added && !queued) || !!warning}
          aria-label={`${action}：${nameZh}`} onClick={() => onAdd(course, remaining, queued && full)}>
          {pending ? '處理中…' : action}
        </button>
        {full && !added && <button type="button" className="course-button" disabled={disabled} onClick={() => onFull(course)}>額滿仍預選</button>}
      </td>
    </tr>{warning && <tr className="course-warning"><td colSpan={8}><div className="course-buttons">
      <span role="alert">與{warning.map((hit) => `「${hit.name}」${weekdays[hit.weekday - 1]} ${hit.periods.join('、')} 節`).join('、')}衝堂</span>
      <button className="course-button primary" disabled={disabled} onClick={onConfirm} >知道了</button>
      <button className="course-button" onClick={onCancel}>取消</button>
    </div></td></tr>}</Fragment>
  )
}

export default function CourseSearch() {
  const [details, setDetails] = useState(null)
  const [meta, setMeta] = useState(null)
  const [metaError, setMetaError] = useState('')
  const [draft, setDraft] = useState(() => defaults())
  const [query, setQuery] = useState(null)
  const [results, setResults] = useState(null)
  const [searchError, setSearchError] = useState('')
  const [lists, setLists] = useState({})
  const [pending, setPending] = useState(null)
  const [notice, setNotice] = useState(null)
  const [warning, setWarning] = useState(null)
  const [wait, setWait] = useState(null)
  const [queue, setQueue] = useState({})
  const [teachers, setTeachers] = useState([])
  const [exporting, setExporting] = useState(false)
  const [schedulePage, setSchedulePage] = useState(() => location.hash === '#schedule')

  useEffect(() => {
    const onHash = () => setSchedulePage(location.hash === '#schedule')
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    function showCourse(event) {
      if (!meta?.terms.some(({ code }) => code === event.detail.term)) return
      location.hash = 'courses'
      const next = { ...defaults(event.detail.term), keyword: event.detail.courseCode }
      setDraft(next)
      runSearch(next)
    }
    window.addEventListener('show-notified-course', showCourse)
    return () => window.removeEventListener('show-notified-course', showCourse)
  }, [meta])

  useEffect(() => {
    let active = true
    setTeachers([])
    if (draft.term) api(`/teachers?term=${encodeURIComponent(draft.term)}`).then((data) => {
      if (active) setTeachers(data.items)
    }).catch(() => {})
    return () => { active = false }
  }, [draft.term])

  function searchUrl(filters, page) {
    const params = new URLSearchParams({ pageSize: String(pageSize), page: String(page) })
    for (const [key, value] of Object.entries(filters)) if (key !== 'page' && value) params.set(key, value)
    return `/offerings?${params}`
  }

  useEffect(() => {
    let active = true
    api('/meta').then((data) => {
      if (!active) return
      const initial = defaults((data.terms.find((term) => !term.archived) || data.terms[0])?.code)
      setMeta(data)
      setDraft(initial)
      if (initial.term) setQuery({ ...initial, page: 1 })
    }).catch((error) => { if (active) setMetaError(error.message) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!query) return
    let active = true
    api(searchUrl(query, query.page)).then((data) => {
      if (active) setResults(data)
    }).catch((error) => { if (active) setSearchError(error.message) })
    return () => { active = false }
  }, [query])

  useEffect(() => {
    let active = true
    if (results) Promise.all(results.items.filter((course) => course.enrolled != null && course.enrolled >= course.capacity)
      .map(async ({ id }) => [id, await api(`/offerings/${id}/waitlist`).catch(() => null)])).then((entries) => {
      if (active) setQueue((previous) => ({ ...Object.fromEntries(entries), ...previous }))
    })
    return () => { active = false }
  }, [results])

  const term = query?.term
  useEffect(() => {
    if (!term) return
    let active = true
    const cached = lists[term]
    api(preselection(term)).then((data) => {
      if (active) setLists(previous => previous[term] === cached ? { ...previous, [term]: data } : previous)
    }).catch(error => { if (active) setNotice({ error: true, text: error.message }) })
    return () => { active = false }
  }, [term, schedulePage])

  function runSearch(filters, page = 1) {
    setSearchError('')
    setResults(null)
    setWarning(null)
    setQuery({ ...filters, keyword: filters.keyword.trim(), page })
  }

  function clear() {
    const reset = defaults((meta.terms.find((item) => !item.archived) || meta.terms[0])?.code)
    setDraft(reset)
    runSearch(reset)
  }

  async function download() {
    setExporting(true)
    try {
      const firstPage = await api(searchUrl(query, 1))
      const items = [...firstPage.items]
      for (let page = 2; page <= Math.ceil(firstPage.total / pageSize); page++) items.push(...(await api(searchUrl(query, page))).items)
      exportCourses(items, term)
      setNotice({ text: `已輸出 ${items.length} 門課程。` })
    } catch (error) {
      setNotice({ error: true, text: error.message })
    } finally { setExporting(false) }
  }

  async function add(course, confirmFull = false) {
    if (confirmFull && !window.confirm('「' + course.nameZh + '」已額滿。仍加入清單供模擬？')) return
    const hits = clashes(course, list?.items ?? [])
    if (hits.length) { setWarning({ course, hits }); return }
    setPending(course.id)
    setNotice(null)
    try {
      const list = await api(`${preselection(course.term)}/items`, {
        method: 'POST', body: { offeringId: course.id, confirmFull },
      })
      setLists((previous) => ({ ...previous, [course.term]: list }))

      setWarning(null)
      const reminder = list.credits.status === 'BELOW_MIN' ? ' 尚差 ' + (list.credits.min - list.credits.total) + ' 學分達下限。' : ''
      setNotice({ text: '已將「' + course.nameZh + '」加入預選。' + reminder })
    } catch (error) {
      if (error.code === 'TIME_CONFLICT' && error.details?.conflicts) setWarning({ course, hits: error.details.conflicts })
      else setNotice({ error: true, text: error.suggestion ? `${error.message}。${error.suggestion}` : error.message })
    } finally {
      setPending(null)
    }
  }

  async function waitlist(course, method, body) {
    setPending(course.id)
    try {
      const info = await api(`/offerings/${course.id}/waitlist`, { method, body })
      setQueue((previous) => ({ ...previous, [course.id]: info }))
      if (method === 'GET') setWait({ course, info })
      else {
        setWait(null)
        window.dispatchEvent(new Event('student-notifications'))
        setNotice({ text: method === 'POST' ? `已加入「${course.nameZh}」候補，目前第 ${info.position} 位。` : `已取消「${course.nameZh}」候補。` })
      }
    } catch (error) { setNotice({ error: true, text: error.message }); setWait(null) }
    finally { setPending(null) }
  }

  async function remove(itemId) {
    if (!window.confirm('確定從預選清單移除此班次？')) return
    setPending(itemId)
    try {
      const next = await api(`${preselection(term)}/items/${itemId}`, { method: 'DELETE' })
      setLists((previous) => ({ ...previous, [term]: next }))
      setNotice({ text: '已從預選清單移除課程。' })
    } catch (error) { setNotice({ error: true, text: error.message }) }
    finally { setPending(null) }
  }

  async function updatePlan(ids, confirmId) {
    setPending('saving')
    try {
      const next = confirmId
        ? await api(preselection(term) + '/items/' + confirmId + '/confirm', { method: 'POST' })
        : await api(preselection(term) + '/order', { method: 'PUT', body: { itemIds: ids } })
      setLists(previous => ({ ...previous, [term]: next }))
      setNotice({ text: confirmId ? '已確認課程異動。' : '已儲存清單與志願序。' })
    } catch (error) {
      setNotice({ error: true, text: error.message + ' ' + (error.suggestion || '') })
    } finally { setPending(null) }
  }

  async function checkPlan() {
    setPending('check')
    try {
      const latest = await api(preselection(term))
      setLists((previous) => ({ ...previous, [term]: latest }))
      const issues = latest.blockReasons?.map(({ message }) => message) ?? []
      setNotice({ error: Boolean(issues.length), text: issues.join('；') || `未發現衝堂或學分超限。目前共 ${latest.credits.total} 學分。` })
    } catch (error) { setNotice({ error: true, text: error.message }) }
    finally { setPending(null) }
  }

  const list = lists[term]
  const added = new Set(list?.items.map(({ offering }) => offering.id))
  const currentTerm = meta?.terms.find((item) => item.code === term)
  const ready = Boolean(meta?.terms.length)
  const first = results?.total ? (results.page - 1) * results.pageSize + 1 : 0
  const option = (value, label = value) => ({ value, label })
  const choices = (label, values = []) => [option('', label), ...values.map((value) => option(value))]
  const filters = [
    { key: 'term', label: '學期', options: (meta?.terms ?? []).map((item) => ({ value: item.code, label: item.code })) },
    { key: 'departmentId', label: '開課單位', options: [{ value: '', label: '全部開課單位' }, ...(meta?.departments ?? []).map((item) => ({ value: item.id, label: item.name }))] },
    { key: 'weekday', label: '上課時間', options: [{ value: '', label: '不限星期' }, ...weekdays.map((day, index) => ({ value: index + 1, label: day }))] },
    { key: 'period', label: '節次', options: [option('', '不限節次'), ...(meta?.periods ?? []).map(p => option(p.period, '第 ' + p.period + ' 節　' + p.start))] },
    { key: 'division', label: '部別', options: choices('全部部別', ['日間部', '進修部']) },
    { key: 'degree', label: '學制', options: choices('全部學制', ['四技', '二技', '五專', '碩士', '博士']) },
    { key: 'grade', label: '年級', options: [option('', '全部年級'), ...(meta?.grades ?? []).map((grade) => option(grade, `${grade} 年級`))] },
    { key: 'category', label: '課別／分類', options: choices('全部課別', meta?.categories) },
    { key: 'teacherId', label: '教師', options: [option('', '全部教師'), ...teachers.map(({ id, name }) => option(id, name))] },
    { key: 'className', label: '班級', options: choices('全部班級', meta?.classes) },
    { key: 'classroom', label: '教室', options: choices('全部教室', meta?.classrooms) },
    { key: 'seats', label: '人數', options: [option('', '不限'), option('available', '有空位'), option('full', '已額滿')] },
  ]
  const feedback = notice && <p className={`course-feedback${notice.error ? ' course-feedback--error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>
  return (
    <div className="course-page">
      {details && <CourseDetails course={details} onClose={() => setDetails(null)}/>}
      <div className="course-heading">
        <div><h1>{schedulePage ? '預選清單／模擬課表' : '課程查詢'}</h1><p className="muted">找到適合的課程，規劃你的新學期。</p></div>
        {!schedulePage && <a className="course-button nav-link" href="#schedule">預選清單與模擬</a>}
        {currentTerm && <span className="course-term">{currentTerm.name}</span>}
      </div>

      {schedulePage ? <>
        {feedback}
        {ready && <label className="term-picker">查看學期<select value={term || ''} disabled={pending !== null} onChange={e => {
          const next = defaults(e.target.value)
          setDraft(next)
          setNotice(null)
          runSearch(next)
        }}>{meta.terms.map(t => <option key={t.code} value={t.code}>{t.name}{t.archived ? '（已封存）' : ''}</option>)}</select></label>}
        <div className="course-layout plan-layout"><Plan key={term} periods={meta?.periods} onUpdate={updatePlan} list={list} busy={pending !== null} onRemove={remove} onCheck={checkPlan} term={term} />
          <Schedule list={list} term={term} periods={meta?.periods} /></div>
      </> : <div className="course-layout"><div className="course-stack">
      <section className="course-panel" aria-labelledby="course-filters">
        <div className="course-panel-heading">
          <h2 id="course-filters">篩選條件</h2><p className="muted">可組合多個條件縮小查詢範圍</p>
        </div>
        <form className="course-form" onSubmit={(event) => { event.preventDefault(); runSearch(draft) }}>
          <fieldset disabled={!ready}>
            <div className="course-fields">
              {filters.map(({ key, ...field }) => <SelectField key={key} {...field} value={draft[key] ?? ''}
                onChange={(value) => setDraft((previous) => ({ ...previous, ...(key === 'term' ? { teacherId: '' } : {}), [key]: value }))} />)}
              <label>課程名稱<input type="search" value={draft.keyword} maxLength={100} placeholder="輸入課程名稱"
                onChange={(event) => setDraft({ ...draft, keyword: event.target.value })} /></label>
            </div>
            <div className="course-buttons">
              <button className="course-button primary" type="submit">查詢</button>
              <button className="course-button" type="button" onClick={clear}>清除</button>
              <span className="muted">依查詢條件顯示所選學期的課程</span>
            </div>
          </fieldset>
        </form>
      </section>

      <section className="course-panel" aria-labelledby="course-results">
        <div className="course-panel-heading course-result-heading">
          <div><h2 id="course-results">查詢結果</h2><span className="muted" role="status">{results ? `共 ${results.total} 門課程` : ''}</span></div>
          <button className="course-button export-button" type="button" disabled={!results?.total || exporting} onClick={download}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4" /></svg>
            {exporting ? '輸出中…' : '輸出 CSV'}
          </button>
        </div>
        {feedback}
        <div className="course-table-wrap" tabIndex={0} role="region" aria-label="課程查詢結果表格，可水平捲動">
          <table className="course-table">
            <thead><tr>{['課程名稱／課號', '班級', '學分', '教師', '時間／教室', '名額', '狀態', '操作'].map((heading) => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
            <tbody>
              {results?.items.length ? results.items.map((course) => <CourseRow key={course.id} course={course} added={added.has(course.id)}
                pending={pending === course.id} disabled={pending !== null || currentTerm?.archived} queued={queue[course.id] ? !!queue[course.id].position : course.isWaitlisted}
                warning={warning?.course.id === course.id ? warning.hits : null} onConfirm={() => setWarning(null)} onCancel={() => setWarning(null)}
                onDetails={setDetails} onFull={item => add(item, true)} onAdd={(item, remaining, queued) => queued ? waitlist(item, 'DELETE') : remaining !== null && remaining <= 0 ? waitlist(item, 'GET') : add(item)} />)
                : <tr><td colSpan={8} className="course-empty" role={metaError || searchError ? 'alert' : 'status'}>
                  {metaError || searchError || (results ? '沒有符合條件的課程，請放寬查詢條件。' : meta && !ready ? '目前沒有可查詢的學期。' : '載入課程中…')}
                </td></tr>}
            </tbody>
          </table>
        </div>
        <div className="course-table-footer muted">
          <span>{results ? `顯示 ${first ? `${first}–${first + results.items.length - 1}` : '0'} 門，共 ${results.total} 門` : '名額：已選人數／人數上限'}</span>
          {isDemoPreview && <span>示範資料 · 重新整理後清除預選</span>}
          {results?.total > pageSize && <div className="course-buttons">
            <button className="course-button" disabled={results.page === 1} onClick={() => runSearch(query, results.page - 1)}>上一頁</button>
            <button className="course-button" disabled={results.page * pageSize >= results.total} onClick={() => runSearch(query, results.page + 1)}>下一頁</button>
          </div>}
        </div>
      </section>
      </div><Schedule list={list} term={term} periods={meta?.periods} preview={warning?.course} link /></div>}
      {wait && <WaitlistDialog {...wait} busy={pending !== null} onClose={() => setWait(null)}
        onConfirm={(preferences) => waitlist(wait.course, 'POST', preferences)} />}
    </div>
  )
}