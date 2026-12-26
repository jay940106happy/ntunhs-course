import { Exports, History } from './History'
import { dateText } from './admin/ui'
import { capacitySource } from './Account'
import { useEffect, useRef, useState } from 'react'
import { api } from './api'

export const weekdays = ['週一', '週二', '週三', '週四', '週五', '週六', '週日']
export const slotText = (course) => course.slots?.map(({ weekday, periods }) => `${weekdays[weekday - 1]} ${periods.join('、')} 節`).join('／') || '時段未公布'

export function clashes(course, items) {
  return items.flatMap(({ offering }) => {
    if (course.id === offering.id || (course.weekMask != null && offering.weekMask != null && !(course.weekMask & offering.weekMask))) return []
    return (course.slots ?? []).flatMap(({ weekday, periods }) => {
      const hits = periods.filter((period) => offering.slots?.some((slot) => slot.weekday === weekday && slot.periods.includes(period)))
      return hits.length ? [{ name: offering.nameZh, weekday, periods: hits }] : []
    })
  })
}

export function exportCourses(courses, term) {
  const rows = [['課號', '課程名稱', '班級', '學分', '授課教師', '上課時間', '教室', '已選人數', '人數上限'],
    ...courses.map((course) => [course.fullCode, course.nameZh, course.className, course.credits, course.teachers?.join('、'),
      slotText(course), course.classroom, course.enrolled, course.capacity])]
  const cell = (value) => {
    const text = String(value ?? '')
    return `"${(/^[\s]*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`
  }
  const url = URL.createObjectURL(new Blob(['\ufeff', rows.map((row) => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `課程查詢-${term}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Schedule({ list, term, periods, preview, link, result }) {
  const items = list?.items ?? []
  const courses = items.map(({ offering }) => offering)
  const shown = preview ? [...courses, preview] : courses
  const days = weekdays.slice(0, Math.max(5, ...shown.flatMap((course) => (course.slots ?? []).map(({ weekday }) => weekday))))
  const last = Math.max(10, ...shown.flatMap((course) => (course.slots ?? []).flatMap((slot) => slot.periods)))
  const hours = ['08:10', '09:10', '10:10', '11:10', '13:10', '14:10', '15:10', '16:10', '17:10', '18:10']
  return <aside className="course-panel schedule">
    <div className="course-panel-heading"><h2>{link ? <a href="#schedule">我的預排課表 ↗</a> : result ? '中選課表' : '我的預排課表'}</h2><span className="muted">{term}</span></div>
    <div className="schedule-summary"><span>{result ? '已中選' : '已預排'} <strong>{items.length}</strong> 門課程</span><span>共 <strong>{list?.credits.total ?? 0}</strong> 學分</span></div>
    <table className="schedule-grid" aria-label="每週預排課表">
      <thead><tr><th scope="col">節</th>{days.map((day) => <th key={day} scope="col">{day}</th>)}</tr></thead>
      <tbody>{Array.from({ length: last }, (_, i) => i + 1).map((period) => <tr key={period}>
        <th scope="row">{period}<small>{periods?.find((item) => item.period === period)?.start?.slice(0, 5) ?? hours[period - 1]}</small></th>
        {days.map((day, index) => {
          const entries = shown.filter((course) => course.slots?.some((slot) => slot.weekday === index + 1 && slot.periods.includes(period)))
          return <td key={day} className={entries.length > 1 ? 'schedule-overlap' : undefined}>{entries.map((course) => <span
            key={course.id} className={course === preview ? 'schedule-event schedule-preview' : 'schedule-event'} title={`${course.nameZh}｜${course.classroom ?? ''}`}>
            {course.nameZh}{course === preview ? '（預覽）' : ''}
          </span>)}</td>
        })}
      </tr>)}</tbody>
    </table>
    <p className="schedule-legend muted">{result ? (items.length ? "依此筆模擬的班次快照顯示。" : "此次沒有中選課程。") : preview ? '橘色區域為衝堂預覽，尚未加入預排。' : '從查詢結果加入課程，即可在此預覽每週課表。'}</p>
  </aside>
}

export function Plan({ list, busy, onRemove, onCheck, term, onUpdate, periods }) {
  const credits = list?.credits ?? { total: 0 }
  const hasLimit = credits.max != null
  const items = list?.items ?? []
  const itemKey = items.map(i => i.itemId + ':' + i.needsConfirm).sort().join(',')
  const [seed,setSeed] = useState('')
  const [simBusy, setSimBusy] = useState(false)
  const locked = busy || simBusy || list?.readOnly
  function move(index, delta) {
    const order = items.map(i => i.itemId)
    const target = index + delta
    order.splice(target, 0, order.splice(index, 1)[0])
    onUpdate(order)
  }
  const [parameters, setParameters] = useState({})
  const [simulation, setSimulation] = useState(null)
  const [simError, setSimError] = useState('')

  useEffect(() => {
    const initial = Object.fromEntries((list?.items ?? []).map(({ itemId, offering }) => [
      itemId,
      {
        seats: String(offering.capacity ?? 0),
        applicants: offering.enrolled == null ? '' : String(Math.max(1, offering.enrolled)),
        waitlistSeats: '0',
      },
    ]))
    setParameters(initial)
    setSimulation(null)
    setSimError('')
  }, [list?.term, itemKey])

  function updateParameter(itemId, field, value) {
    setParameters((previous) => ({
      ...previous,
      [itemId]: { ...previous[itemId], [field]: value },
    }))
  }

  async function runSimulation(event) {
    event.preventDefault()
    setSimBusy(true)
    setSimError('')
    try {
      const items = (list?.items ?? []).map(({ itemId }) => {
        const values = parameters[itemId] ?? {}
        return {
          itemId,
          seats: Number(values.seats),
          applicants: Number(values.applicants),
          waitlistSeats: Number(values.waitlistSeats),
        }
      })
      if (items.some((item) => !Number.isInteger(item.seats) || item.seats < 0
        || !Number.isInteger(item.applicants) || item.applicants < 1
        || !Number.isInteger(item.waitlistSeats) || item.waitlistSeats < 0)) {
        setSimError('請確認名額、申請人數及備取名額都是有效的非負整數（申請人數至少 1）。')
        return
      }
      const body = { term, items }
      if (seed !== '') {
        if (!Number.isSafeInteger(Number(seed)) || Number(seed) < 0) {
          setSimError('種子需為 0 至 9007199254740991 的整數。')
          return
        }
        body.seed = Number(seed)
      }
      const result = await api('/simulations', { method: 'POST', body })
      setSimulation(result)
    } catch (error) {
      setSimError(error.suggestion ? `${error.message}。${error.suggestion}` : error.message)
    } finally {
      setSimBusy(false)
    }
  }

  function repeat(record) {
    const byId = new Map(record.items.map(i => [i.offeringId, i]))
    if (record.items.length !== items.length || items.some(i => !byId.has(i.offering.id))) {
      setSimError('歷史班次與目前清單不同，請先調整清單。')
      return
    }
    setParameters(Object.fromEntries(items.map(i => {
      const v = byId.get(i.offering.id)
      return [i.itemId, { seats: String(v.seats), applicants: String(v.applicants), waitlistSeats: String(v.waitlistSeats) }]
    })))
    setSeed(String(record.seed))
    setSimError('')
    document.querySelector('.seed-field')?.focus()
  }



  return <section className="course-panel plan">
    <div className="course-panel-heading"><h2>我的預選清單</h2><a href="#courses">返回查詢</a></div>
    <p>已加入 {list?.items.length ?? 0} 門課程</p>
    <div className="credit-box"><strong>本學期學分進度</strong>
      <div>{[['學分上限', credits.max ?? '未設定'], ['已選學分', credits.total], ['尚可選學分', hasLimit ? Math.max(0, credits.max - credits.total) : '—']].map(([label, value]) =>
        <span key={label}>{label}<strong>{value}{typeof value === 'number' ? ' 學分' : ''}</strong></span>)}</div>
      {hasLimit && <progress value={Math.min(credits.total, credits.max)} max={credits.max || 1} aria-label="學分進度" />}
    </div>
    {list?.readOnly && <p role="status">學期已封存，可查看與匯出歷史結果。</p>}
    {credits.min != null && <p role="status">最低學分 {credits.min}　{credits.status === 'BELOW_MIN' ? '尚差 ' + (credits.min - credits.total) + ' 學分，仍可儲存與模擬。' : '已達下限'}</p>}
    {credits.status === 'NO_RULE' && <p>本學期尚未設定適用的學分上下限。</p>}
    {items.map(({ itemId, offering, conflictsWith, needsConfirm },index) => <article className="plan-item" key={itemId}>
      <div><strong>第 {index + 1} 志願　{offering.nameZh}</strong><p className="muted">{slotText(offering)}｜{offering.classroom}</p>
        <p>{offering.weekText}　{offering.teachers?.join('、')}</p>
        <span>{offering.credits} 學分{conflictsWith?.length ? ' · 衝堂' : ''}</span></div>
      <div className="course-buttons">
      {needsConfirm && <button className="course-button" disabled={locked} onClick={() => {
        if (confirm('確認已檢視「' + offering.nameZh + '」最新時段、教師和教室？')) onUpdate(null, itemId)
      }}>確認異動</button>}
      <button className="course-button" disabled={locked || index === 0} onClick={() => move(index,-1)}>上移</button>
      <button className="course-button" disabled={locked || index === items.length-1} onClick={() => move(index,1)}>下移</button>
      <button className="course-button" disabled={locked} onClick={() => onRemove(itemId)} aria-label={`移除：${offering.nameZh}`}>移除</button></div>
    </article>)}
    <div className="course-buttons">
      <button className="course-button primary" disabled={locked || !items.length} onClick={() => onUpdate(items.map(i => i.itemId))}>儲存清單</button>
      <button className="course-button" disabled={busy || !list} onClick={onCheck}>檢查衝堂與學分</button>
    </div>

    <div className="simulation-panel">
      <h3>預選結果模擬</h3>
      <p className="muted">設定各課程名額與申請人數，模擬隨機排序結果。這不是正式選課或校方抽籤結果。</p>
      {list?.blockReasons?.length > 0 && <p role="alert" className="course-feedback--error">
        目前無法開始模擬：{list.blockReasons.map(({ message }) => message).join('；')}
      </p>}
      {list?.readOnly ? null : !list?.items?.length ? <p className="muted">請先從課程查詢加入課程。</p> : <form onSubmit={runSimulation}>
        <label>亂數種子（留空自動產生）<input className="seed-field" type="number" min="0" max="9007199254740991" step="1" value={seed} onChange={e => setSeed(e.target.value)}/></label>
        {(list.items ?? []).map(({ itemId, offering }) => <fieldset className="simulation-course" key={itemId}>
          <legend>{offering.nameZh}（{offering.credits} 學分）</legend>
          <p className="seat-info">預填正取名額採總容量（{capacitySource(offering)}），非剩餘名額。資料時間　{offering.seatsAsOf}。請依預估調整申請人數。</p>
          <label>正取名額
            <input type="number" min="0" max="100000" step="1" required
              value={parameters[itemId]?.seats ?? ''} onChange={(event) => updateParameter(itemId, 'seats', event.target.value)} />
          </label>
          <label>申請人數（含自己）
            <input type="number" min="1" max="100000" step="1" required
              value={parameters[itemId]?.applicants ?? ''} onChange={(event) => updateParameter(itemId, 'applicants', event.target.value)} />
          </label>
          <label>備取名額
            <input type="number" min="0" max="100000" step="1" required
              value={parameters[itemId]?.waitlistSeats ?? ''} onChange={(event) => updateParameter(itemId, 'waitlistSeats', event.target.value)} />
          </label>
        </fieldset>)}
        <button className="course-button primary" disabled={simBusy || locked || !list.canSimulate}>
          {simBusy ? '模擬中…' : '開始模擬抽籤'}
        </button>
      </form>}
      {simError && <p role="alert" className="course-feedback--error">{simError}</p>}
      {simulation && <Result simulation={simulation} periods={periods}/>}
      {term && <History term={term} revision={simulation?.id} onRepeat={!list?.readOnly && items.length ? repeat : null}>
        {record => <Result simulation={record} periods={periods}/>}
      </History>}
    </div>
  </section>
}
export function WaitlistDialog({ course, info, busy, onClose, onConfirm }) {
  const dialog = useRef(null)
  const [validation, setValidation] = useState('')
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => { if (node.open) node.close() }
  }, [])
  return <dialog ref={dialog} className="wait-dialog" aria-labelledby="wait-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form onSubmit={(event) => {
      event.preventDefault()
      const fields = new FormData(event.currentTarget)
      const preferences = { inApp: fields.has('inApp'), email: fields.has('email') }
      if (preferences.inApp || preferences.email) onConfirm(preferences)
      else setValidation('請選擇至少一種通知方式。')
    }}>
      <div className="course-panel-heading"><h2 id="wait-title">加入候補</h2><button type="button" className="course-button" onClick={onClose} disabled={busy} aria-label="關閉">×</button></div>
      <div className="wait-course"><strong>{course.nameZh}</strong><p>{slotText(course)}｜{course.classroom}</p><p>{course.teachers?.join('、')} · {course.credits} 學分</p></div>
      <p>目前候補人數：{info.count} 人</p>
      <p className="schedule-summary">你的預計順位：第 {info.count + 1} 位</p>
      <fieldset><legend>通知偏好</legend><label><input name="inApp" type="checkbox" defaultChecked /> 站內通知</label><label><input name="email" type="checkbox" /> Email</label></fieldset>
      {validation && <p role="alert">{validation}</p>}
      <p className="muted">有名額時按順位通知；Email 需由系統管理員啟用郵件服務。候補不會保留正式選課名額。</p>
      <div className="course-buttons"><button type="button" className="course-button" disabled={busy} onClick={onClose}>取消</button>
        <button className="course-button primary" disabled={busy}>確認加入候補</button></div>
    </form>
  </dialog>
}
function Result({ simulation, periods }) {
  const resultLabels = { ADMITTED: '模擬中選', WAITLISTED: '模擬備取', REJECTED: '模擬未中選' }
  const admitted = simulation.items.filter(item => item.result === 'ADMITTED')
  const total = admitted.reduce((sum,item) => sum + item.offering.credits, 0)
  return <section className="simulation-results" aria-live="polite">
        <h4>模擬結果 #{simulation.id}　{dateText(simulation.createdAt)}</h4>
        <p>中選 {simulation.summary.admitted} 門・備取 {simulation.summary.waitlisted} 門・未中選 {simulation.summary.rejected} 門</p>
        {simulation.items.map((item) => <article className="plan-item" key={item.offeringId}>
          <div><strong>第 {item.priority} 志願　{item.offering.nameZh}｜{resultLabels[item.result]}</strong>
            <p>名額 {item.seats}　申請 {item.applicants}　備取名額 {item.waitlistSeats}</p>
            <p className="muted">{item.reason}</p>
            <span>估計中選機率：{(item.probability * 100).toFixed(1)}%{item.waitlistPosition ? `・備取第 ${item.waitlistPosition} 位` : ''}</span>
          </div>
        </article>)}
        {simulation.suggestions?.map((tip) => <p className="muted" key={tip}>{tip}</p>)}
        <p className="muted">模擬編號：{simulation.id}｜隨機種子：{simulation.seed}</p>
        <p className="muted">{simulation.notice}</p>
        <Schedule list={{ items: admitted, credits: { total } }} term={simulation.term} periods={periods} result/>
        <Exports result={simulation}/>
      </section>
}
