import { useState } from 'react'
import { api } from '../api'
import { Button, Dialog, Field, Message, Panel, Table, dateText, fieldValue, options, useAction } from './ui'

function taipeiInput(value) {
  if (!value) return ''
  return new Date(new Date(value).getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16)
}

export default function Terms({ terms, departments, refresh }) {
  const [dialog, setDialog] = useState(null)
  const [rules, setRules] = useState([])
  const [nextKey, setNextKey] = useState(0)
  const action = useAction()
  function open(kind, term) {
    setDialog({ kind, term }); action.setNotice(null)
    if (kind === 'rules') {
      setRules(term.creditRules.map((rule, index) => ({ ...rule, key: index })))
      setNextKey(term.creditRules.length)
    }
  }
  async function save(form) {
    const success = await action.run(async () => {
      const item = dialog.term
      if (dialog.kind === 'archive') return api(`/admin/terms/${item.code}/archive`, { method: 'POST' })
      if (dialog.kind === 'rules') {
        if (rules.some(({ min, max }) => min === '' || max === '' || Number(max) < Number(min))) throw new Error('每條規則都需要填寫學分上下限，且上限不能小於下限。')
        const body = rules.map(({ departmentId, grade, min, max }) => ({
          departmentId: departmentId ? Number(departmentId) : null, grade: grade ? Number(grade) : null, min: Number(min), max: Number(max),
        }))
        const keys = body.map(({ departmentId, grade }) => `${departmentId}:${grade}`)
        if (new Set(keys).size !== keys.length) throw new Error('同一系所與年級只能有一條規則。')
        return api(`/admin/terms/${item.code}/credit-rules`, { method: 'PUT', body })
      }
      const archiveAt = fieldValue(form, 'archiveAt')
      return api(`/admin/terms/${item?.code ?? fieldValue(form, 'code')}`, { method: 'PUT',
        body: { name: fieldValue(form, 'name'), archiveAt: archiveAt ? `${archiveAt}:00+08:00` : null } })
    }, dialog.kind === 'archive' ? '學期已封存。' : '學期設定已儲存。')
    if (success) { setDialog(null); refresh() }
  }
  function change(key, name, value) { setRules((previous) => previous.map((rule) => rule.key === key ? { ...rule, [name]: value } : rule)) }
  const item = dialog?.term
  return <Panel title="學期與學分規則" subtitle="設定學期、台北時間封存日期與各系所、年級的學分限制。"
    action={<Button primary onClick={() => open('edit')}>＋ 新增學期</Button>}>
    {!dialog && <Message notice={action.notice} />}
    <Table label="學期清單" columns={['學期', '預定封存', '狀態', '學分規則', '操作']}
      rows={terms.map((term) => {
        const due = term.archiveAt && new Date(term.archiveAt).getTime() <= Date.now()
        return { id: term.code, cells: [
          <>{term.name}<small>{term.code}</small></>, dateText(term.archiveAt),
          <span className={`course-tag ${term.archivedAt ? 'course-tag--unknown' : 'course-tag--open'}`}>{term.archivedAt ? '已封存' : '開放中'}</span>,
          `${term.creditRules.length} 條`,
          <div className="course-buttons">
            <Button disabled={!!term.archivedAt} onClick={() => open('edit', term)}>編輯</Button>
            <Button onClick={() => open('rules', term)}>學分規則</Button>
            <Button disabled={!!term.archivedAt || !due} onClick={() => open('archive', term)}>執行封存</Button>
          </div>,
        ] }
      })} />
    {dialog && <Dialog title={dialog.kind === 'archive' ? '封存學期' : dialog.kind === 'rules' ? '學分規則' : item ? '編輯學期' : '新增學期'}
      onClose={() => setDialog(null)} onSubmit={save} busy={action.busy} disabled={!!item?.archivedAt}
      submit={dialog.kind === 'archive' ? '確認封存' : '儲存設定'}>
      {dialog.kind === 'archive' ? <p>「{item.name}」封存後，課程與預選將成為唯讀。要繼續嗎？</p>
        : dialog.kind === 'rules' ? <>
          <p className="muted">系所或年級留空表示不限；儲存後將取代此學期原有規則。</p>
          {!rules.length && <p>目前未設定學分規則。</p>}
          {rules.map((rule, index) => <fieldset key={rule.key} className="admin-rule">
            <legend>規則 {index + 1}</legend>
            <div className="admin-fields">
              <Field label="系所" value={rule.departmentId ?? ''} choices={[[ '', '不限系所'], ...options(departments)]}
                onChange={(event) => change(rule.key, 'departmentId', event.target.value)} disabled={!!item.archivedAt} />
              <Field label="年級" type="number" min="1" max="7" value={rule.grade ?? ''}
                onChange={(event) => change(rule.key, 'grade', event.target.value)} disabled={!!item.archivedAt} />
              {['min', 'max'].map((name) => <Field key={name} label={name === 'min' ? '最低學分' : '最高學分'} type="number" min="0" max="100" required
                value={rule[name]} onChange={(event) => change(rule.key, name, event.target.value)} disabled={!!item.archivedAt} />)}
            </div>
            {!item.archivedAt && <Button onClick={() => setRules(rules.filter(({ key }) => key !== rule.key))}>移除此規則</Button>}
          </fieldset>)}
          {!item.archivedAt && <Button onClick={() => { setRules([...rules, { key: nextKey, min: 0, max: 25 }]); setNextKey(nextKey + 1) }}>＋ 新增規則</Button>}
        </> : <div className="admin-fields">
          <Field label="學期代碼" name="code" pattern="[0-9]{3}[12]" defaultValue={item?.code} readOnly={!!item} required placeholder="例如 1152" />
          <Field label="學期名稱" name="name" defaultValue={item?.name} required maxLength={50} />
          <Field label="預定封存時間（台北）" name="archiveAt" type="datetime-local" defaultValue={taipeiInput(item?.archiveAt)} />
        </div>}
      <Message notice={action.notice} />
    </Dialog>}
  </Panel>
}