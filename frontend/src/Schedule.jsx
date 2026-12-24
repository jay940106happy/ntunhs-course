import { useEffect, useRef, useState } from 'react'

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

export function Schedule({ list, term, periods, preview, link }) {
  const items = list?.items ?? []
  const courses = items.map(({ offering }) => offering)
  const shown = preview ? [...courses, preview] : courses
  const days = weekdays.slice(0, Math.max(5, ...shown.flatMap((course) => (course.slots ?? []).map(({ weekday }) => weekday))))
  const last = Math.max(10, ...shown.flatMap((course) => (course.slots ?? []).flatMap((slot) => slot.periods)))
  const hours = ['08:10', '09:10', '10:10', '11:10', '13:10', '14:10', '15:10', '16:10', '17:10', '18:10']
  return <aside className="course-panel schedule">
    <div className="course-panel-heading"><h2>{link ? <a href="#schedule">我的預排課表 ↗</a> : '我的預排課表'}</h2><span className="muted">{term}</span></div>
    <div className="schedule-summary"><span>已預排 <strong>{items.length}</strong> 門課程</span><span>共 <strong>{list?.credits.total ?? 0}</strong> 學分</span></div>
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
    <p className="schedule-legend muted">{preview ? '橘色區域為衝堂預覽，尚未加入預排。' : '從查詢結果加入課程，即可在此預覽每週課表。'}</p>
  </aside>
}

export function Plan({ list, busy, onRemove, onCheck }) {
  const credits = list?.credits ?? { total: 0 }
  const hasLimit = credits.max != null
  return <section className="course-panel plan">
    <div className="course-panel-heading"><h2>我的預選清單</h2><a href="#courses">返回查詢</a></div>
    <p>已加入 {list?.items.length ?? 0} 門課程</p>
    <div className="credit-box"><strong>本學期學分進度</strong>
      <div>{[['學分上限', credits.max ?? '未設定'], ['已選學分', credits.total], ['尚可選學分', hasLimit ? Math.max(0, credits.max - credits.total) : '—']].map(([label, value]) =>
        <span key={label}>{label}<strong>{value}{typeof value === 'number' ? ' 學分' : ''}</strong></span>)}</div>
      {hasLimit && <progress value={Math.min(credits.total, credits.max)} max={credits.max || 1} aria-label="學分進度" />}
    </div>
    {(list?.items ?? []).map(({ itemId, offering, conflictsWith }) => <article className="plan-item" key={itemId}>
      <div><strong>{offering.nameZh}</strong><p className="muted">{slotText(offering)}｜{offering.classroom}</p>
        <span>{offering.credits} 學分{conflictsWith?.length ? ' · 衝堂' : ''}</span></div>
      <button className="course-button" disabled={busy || list.readOnly} onClick={() => onRemove(itemId)} aria-label={`移除：${offering.nameZh}`}>移除</button>
    </article>)}
    <button className="course-button primary" disabled={busy || !list} onClick={onCheck}>檢查衝堂與學分</button>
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