import { useState } from 'react'
import { api } from '../api'
import { Button, Dialog, Field, Message, Panel, Pager, Table, fieldValue, numeric, options, queryPath, useAction, useResource } from './ui'

const roles = [['STUDENT', '學生'], ['ADMIN', '管理者']]
const statuses = [['ACTIVE', '啟用'], ['LOCKED', '鎖定'], ['DISABLED', '停用']]
const show = (values, value) => values.find(([key]) => key === value)?.[1] ?? value

export default function Users({ user, departments }) {
  const [filters, setFilters] = useState({ page: 1 })
  const [revision, setRevision] = useState(0)
  const [dialog, setDialog] = useState(null)
  const [role, setRole] = useState('STUDENT')
  const action = useAction()
  const search = useResource(queryPath('/admin/users', { ...filters, pageSize: 15 }), revision)
  function open(kind, row) { action.setNotice(null); setRole(row?.role ?? 'STUDENT'); setDialog({ kind, row }) }
  const row = dialog?.row
  const self = row?.id === user.id
  async function save(form) {
    if (row && row.status !== 'DISABLED' && form.get('status') === 'DISABLED' && !window.confirm('確認停用「' + row.name + '」並結束登入？')) return
    const success = await action.run(async () => {
      if (dialog.kind === 'reset') return api(`/admin/users/${row.id}/password-reset`, { method: 'POST' })
      const fields = { name: fieldValue(form, 'name'), email: fieldValue(form, 'email'),
        departmentId: numeric(form, 'departmentId'), grade: numeric(form, 'grade') }
      if (row) return api(`/admin/users/${row.id}`, { method: 'PATCH', body: { ...fields,
        ...(!self && role !== row.role ? { role } : {}),
        ...(!self && fieldValue(form, 'status') ? { status: fieldValue(form, 'status') } : {}),
      } })
      return api('/admin/users', { method: 'POST', body: { ...fields, role, loginId: fieldValue(form, 'loginId') } })
    }, dialog.kind === 'reset' ? '已提出密碼重設請求。實際寄送結果由伺服器郵件服務處理。'
      : row ? '帳號資料已更新。' : '帳號已建立，系統將處理設定密碼通知。')
    if (success) { setDialog(null); setRevision((n) => n + 1) }
  }
  return <Panel title="使用者帳號" subtitle="管理帳號角色、啟停狀態及密碼重設請求。"
    action={<Button primary onClick={() => open('new')}>＋ 新增帳號</Button>}>
    <form className="admin-filters" onSubmit={(event) => {
      event.preventDefault(); setFilters({ ...Object.fromEntries(new FormData(event.currentTarget)), page: 1 })
    }}>
      <Field label="帳號或姓名" name="keyword" type="search" maxLength={100} placeholder="輸入關鍵字" />
      <Field label="角色" name="role" choices={[[ '', '全部角色'], ...roles]} />
      <Field label="狀態" name="status" choices={[[ '', '全部狀態'], ...statuses]} />
      <Button primary type="submit">查詢</Button>
    </form>
    {!dialog && <Message notice={action.notice} />}
    {search.error && <Message notice={{ error: true, text: search.error.message }} />}
    <Table label="帳號清單" columns={['使用者', '電子郵件', '角色', '系所／年級', '狀態', '操作']}
      empty={search.loading ? '載入帳號中…' : '沒有符合條件的帳號。'}
      rows={(search.data?.items ?? []).map((account) => ({ id: account.id, cells: [
        <>{account.name}<small>{account.loginId}</small></>, account.email, show(roles, account.role),
        [account.department, account.grade && `${account.grade} 年級`].filter(Boolean).join('／') || '—',
        <span className={`course-tag ${account.status === 'ACTIVE' ? 'course-tag--open' : 'course-tag--tight'}`}>{show(statuses, account.status)}</span>,
        <div className="course-buttons"><Button onClick={() => open('edit', account)}>編輯</Button>
          <Button disabled={account.status === 'DISABLED'} onClick={() => open('reset', account)}>重設密碼</Button></div>,
      ] }))} />
    <Pager result={search.data} onPage={(page) => setFilters({ ...filters, page })} />
    {dialog && <Dialog title={dialog.kind === 'reset' ? '重設密碼' : row ? '編輯帳號' : '新增帳號'}
      busy={action.busy} onClose={() => setDialog(null)} onSubmit={save}
      submit={dialog.kind === 'reset' ? '送出重設請求' : '儲存帳號'}>
      {dialog.kind === 'reset' ? <p>確認為「{row.name}」發出設定密碼的請求？連結將送至 {row.email}。</p>
        : <div className="admin-fields">
          <Field label="登入帳號" name="loginId" defaultValue={row?.loginId} readOnly={!!row} required pattern="[A-Za-z0-9_-]{1,30}" />
          <Field label="姓名" name="name" defaultValue={row?.name} maxLength={50} required />
          <Field label="電子郵件" name="email" defaultValue={row?.email} type="email" maxLength={255} required />
          <Field label="角色" name="role" choices={roles} value={role} onChange={(event) => setRole(event.target.value)} disabled={self} />
          <Field label="系所" name="departmentId" choices={[[ '', '請選擇系所'], ...options(departments)]}
            defaultValue={row?.departmentId ?? ''} required={role === 'STUDENT'} />
          <Field label="年級" name="grade" type="number" min="1" max="7" defaultValue={row?.grade ?? ''} required={role === 'STUDENT'} />
          {row && !self && <Field label="帳號狀態" name="status" choices={[[ '', `維持${show(statuses, row.status)}`], statuses[0], statuses[2]]} />}
        </div>}
      <Message notice={action.notice} />
    </Dialog>}
  </Panel>
}