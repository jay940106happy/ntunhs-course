import { CourseDetails } from '../Account'
import { useState } from 'react'
import { api } from '../api'
import { Button, Dialog, Field, Message, Panel, Pager, Table, fieldValue, numeric, optional, options, queryPath, useAction, useResource } from './ui'

const days = '一二三四五六日'
const formatSlots = (slots = []) => slots.map(({ weekday, periods }) => `${days[weekday - 1]}${periods.join(',')}`).join(';')

export function parseSlots(text) {
  const slots = new Map()
  for (const segment of text.replaceAll('；', ';').replaceAll('，', ',').split(';')) {
    const match = segment.trim().match(/^([一二三四五六日])\s*(\d+(?:-\d+)?(?:\s*,\s*\d+(?:-\d+)?)*)$/)
    if (!match) throw new Error('上課節次格式錯誤，例如「一1-3;三5,6」。')
    const weekday = days.indexOf(match[1]) + 1
    const periods = slots.get(weekday) ?? new Set()
    for (const range of match[2].split(',')) {
      const [start, end = start] = range.split('-').map(Number)
      if (start < 1 || end > 14 || start > end) throw new Error('上課節次必須介於 1 至 14。')
      for (let period = start; period <= end; period++) periods.add(period)
    }
    slots.set(weekday, periods)
  }
  return [...slots].map(([weekday, periods]) => ({ weekday, periods: [...periods].sort((a, b) => a - b) }))
}

export default function Offerings({ meta, terms, departments, refresh }) {
  const [details,setDetails] = useState(null)
  const [filters, setFilters] = useState({ term: terms.find((term) => !term.archivedAt)?.code ?? terms[0]?.code ?? '', keyword: '', page: 1 })
  const [revision, setRevision] = useState(0)
  const [dialog, setDialog] = useState(null)
  const action = useAction()
  const { term } = filters
  const search = useResource(term && queryPath('/offerings', { ...filters, pageSize: 15 }), revision)
  const detail = useResource(dialog?.kind === 'edit' ? `/offerings/${dialog.item.id}` : null)
  const archived = Boolean(terms.find(({ code }) => code === term)?.archivedAt)
  const allowed = Boolean(term && !archived && departments.length)
  function open(kind, item) { action.setNotice(null); setDialog({ kind, item }) }
  async function save(fields) {
    const item = dialog.kind === 'edit' ? detail.data : null
    const success = await action.run(async () => {
      if (dialog.kind === 'delete') return api(`/admin/offerings/${dialog.item.id}`, { method: 'DELETE' })
      const body = {
        term: item?.term ?? term, fullCode: item?.fullCode ?? fieldValue(fields, 'fullCode'), nameZh: fieldValue(fields, 'nameZh'),
        nameEn: optional(fields, 'nameEn'), credits: numeric(fields, 'credits'), category: fieldValue(fields, 'category'),
        departmentId: numeric(fields, 'departmentId'), program: fieldValue(fields, 'program'), grade: numeric(fields, 'grade'),
        className: fieldValue(fields, 'className'), teacherNames: fieldValue(fields, 'teachers').split(/[,，、]/).map((name) => name.trim()).filter(Boolean),
        slots: parseSlots(fieldValue(fields, 'slots')), weekText: fieldValue(fields, 'weekText'),
        classroom: optional(fields, 'classroom'), capacity: numeric(fields, 'capacity'), enrolled: numeric(fields, 'enrolled'),
        remark: optional(fields, 'remark'), summary: optional(fields, 'summary'),
      }
      return api(item ? `/admin/offerings/${item.id}` : '/admin/offerings', { method: item ? 'PUT' : 'POST', body })
    }, dialog.kind === 'delete' ? (info) => `已移除課程；影響 ${info.affectedStudents} 份預選清單。` : '課程已儲存。')
    if (success) { setDialog(null); setFilters((previous) => ({ ...previous, page: 1 })); setRevision((n) => n + 1); refresh() }
  }
  const item = detail.data
  return <Panel title="課程班次" subtitle="維護學生查得到的開課資料與即時名額。"
    action={<Button primary disabled={!allowed} onClick={() => open('new')}>＋ 新增班次</Button>}>
    <form className="admin-filters" onSubmit={(event) => {
      event.preventDefault(); const data = new FormData(event.currentTarget)
      setFilters({ ...Object.fromEntries(data), page: 1 })
    }}>
      <Field label="學期" name="term" defaultValue={term} choices={options(terms, 'code')} required />
      <Field label="系所" name="departmentId" choices={[[ '', '全部系所'], ...options(departments)]}/>
      <Field label="星期" name="weekday" choices={[[ '', '全部星期'], ...Array.from('一二三四五六日', (s,i) => [i+1,'週'+s])]}/>
      <Field label="節次" name="period" choices={[[ '', '全部節次'], ...meta.periods.map(p => [p.period,'第 '+p.period+' 節'])]}/>
      <Field label="課別" name="category" choices={[[ '', '全部課別'], ...meta.categories.map(c=>[c,c])]}/>
      <Field label="關鍵字" name="keyword" type="search" maxLength={100} placeholder="課名、課號或教師" />
      <Button primary type="submit">查詢</Button>
    </form>
    {!allowed && <p className="admin-note">{archived ? '此學期已封存，僅可查看。' : '新增班次前，請先建立學期並匯入含系所的課程資料。'}</p>}
    {!dialog && <Message notice={action.notice} />}
    {search.error && <Message notice={{ error: true, text: search.error.message }} />}
    <Table label="開課班次" columns={['課程名稱／課號', '系所／班級', '學分', '教師', '已選／名額', '操作']}
      empty={search.loading ? '正在查詢課程…' : '沒有符合條件的課程。'}
      rows={(search.data?.items ?? []).map((course) => ({ id: course.id, cells: [
        <><button className="text-link" onClick={() => setDetails(course)}>{course.nameZh}</button><small>{course.fullCode}</small></>, <>{course.department}<small>{course.className}</small></>,
        course.credits, course.teachers.join('、') || '—', `${course.enrolled ?? '—'}／${course.capacity ?? '—'}`,
        <div className="course-buttons"><Button disabled={archived} onClick={() => open('edit', course)}>編輯</Button><Button disabled={archived} onClick={() => open('delete', course)}>移除</Button></div>,
      ] }))} />
    <Pager result={search.data} onPage={(page) => setFilters({ ...filters, page })} />
    {details && <CourseDetails course={details} onClose={() => setDetails(null)}/>}
    {dialog && <Dialog title={dialog.kind === 'new' ? '新增班次' : dialog.kind === 'edit' ? '編輯班次' : '移除班次'}
      onClose={() => setDialog(null)} onSubmit={save} busy={action.busy} disabled={dialog.kind === 'edit' && !item}
      submit={dialog.kind === 'delete' ? '確認移除' : '儲存班次'}>
      {dialog.kind === 'delete' ? <p>確定移除「{dialog.item.nameZh}」？課程會從受影響學生的預選清單中移除。</p>
        : dialog.kind === 'edit' && !item ? <p role="status">{detail.error?.message ?? '載入班次資料…'}</p> : <div className="admin-fields">
          <Field label="課程全碼（14 碼）" name="fullCode" defaultValue={item?.fullCode} pattern="[0-9A-Z]{14}" readOnly={!!item} required />
          <Field label="課程名稱" name="nameZh" defaultValue={item?.nameZh} maxLength={200} required />
          <Field label="英文名稱" name="nameEn" defaultValue={item?.nameEn ?? ''} maxLength={300} />
          <Field label="學分" name="credits" type="number" min="0" max="30" defaultValue={item?.credits ?? 3} required />
          <Field label="系所" name="departmentId" choices={options(departments)} defaultValue={item?.departmentId} required />
          <Field label="學制" name="program" defaultValue={item?.program} maxLength={50} placeholder="例如日間部四技" required />
          <Field label="課別" name="category" defaultValue={item?.category} maxLength={30} required />
          <Field label="年級" name="grade" type="number" min="1" max="7" defaultValue={item?.grade ?? 1} required />
          <Field label="班級" name="className" defaultValue={item?.className} maxLength={50} required />
          <Field label="授課教師（以逗號分隔）" name="teachers" defaultValue={item?.teachers.join(', ')} />
          <Field label="上課時間" name="slots" defaultValue={formatSlots(item?.slots)} placeholder="一1-3;三5,6" required />
          <Field label="上課週次" name="weekText" defaultValue={item?.weekText ?? '全18週'} maxLength={100} required />
          <Field label="教室" name="classroom" defaultValue={item?.classroom ?? ''} maxLength={100} />
          <Field label="名額上限" name="capacity" type="number" min="0" max="100000" defaultValue={item?.capacity ?? ''} />
          <Field label="已選人數" name="enrolled" type="number" min="0" max="100000" defaultValue={item?.enrolled ?? ''} />
          <Field label="備註" name="remark" type="textarea" defaultValue={item?.remark ?? ''} maxLength={2000} />
          <Field label="課程摘要" name="summary" type="textarea" defaultValue={item?.summary ?? ''} maxLength={10000} />
        </div>}
      <Message notice={action.notice} />
    </Dialog>}
  </Panel>
}