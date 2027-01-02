import { useState } from 'react'
import { api } from './api'
import { Button, Dialog, Field, Message, useResource, errorText } from './admin/ui'

export function Account({ onClose }) {
  const { data, error } = useResource('/me')
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState(false)
  const [notice, setNotice] = useState(null)
  const [updated, setUpdated] = useState(null)
  const user = updated || data
  async function save(fields) {
    const currentPassword = fields.get('current')
    const newPassword = fields.get('new')
    if (password && newPassword !== fields.get('repeat')) {
      setNotice({ error: true, text: '兩次輸入的新密碼不同。' })
      return
    }
    setBusy(true)
    try {
      if (password) {
        await api('/me/password', { method: 'PUT', body: { currentPassword, newPassword } })
      } else {
        setUpdated(await api('/me', { method: 'PATCH', body: { currentPassword, email: fields.get('email') } }))
      }
      setNotice({ text: password ? '已更新密碼，其他裝置已登出。' : '電子郵件已更新。' })
    } catch (e) { setNotice({ error: true, text: errorText(e) }) }
    finally { setBusy(false) }
  }
  return <Dialog title="個人設定" busy={busy} onClose={onClose} onSubmit={save} disabled={!user}
    submit={password ? '更新密碼' : '更新信箱'}>
    {error && <p role="alert">{errorText(error)}</p>}
    {user && <>
      <p>{user.name}（{user.loginId}）　{user.role === 'ADMIN' ? '管理員' : user.department + ' ' + user.grade + ' 年級'}</p>
      <Button disabled={busy} onClick={() => { setPassword(!password); setNotice(null) }}>{password ? '修改電子郵件' : '變更密碼'}</Button>
      <div className="setting-fields" key={String(password) + String(notice?.text)}>
        {!password && <Field label="電子郵件" name="email" type="email" required defaultValue={user.email} maxLength={255}/>}
        <Field label="目前密碼" type="password" name="current" required autoComplete="current-password"/>
        {password && <>
          <Field label="新密碼（至少 8 碼，包含英文字母和數字）" type="password" name="new" minLength={8} required autoComplete="new-password"/>
          <Field label="再次輸入新密碼" type="password" name="repeat" required autoComplete="new-password"/>
        </>}
      </div>
    </>}
    <Message notice={notice}/>
  </Dialog>
}

export function CourseDetails({ course, onClose }) {
  const { data, error } = useResource('/offerings/' + course.id)
  return <Dialog title={course.nameZh} onClose={onClose} onSubmit={onClose} submit="返回查詢">
    {error ? <p role="alert">{errorText(error)}</p> : !data ? <p>載入中…</p> : <>
      <p>{data.nameEn}　{data.fullCode}</p>
      <p>{data.department}　{data.className}　{data.category}　{data.credits} 學分</p>
      <p>{data.weekText}　{data.slots.map(s => '週' + '一二三四五六日'[s.weekday-1] + ' 第' + s.periods.join('、') + '節').join(' / ')}　{data.classroom || '教室未定'}</p>
      <h3>授課教師</h3>
      {data.teacherDetails.map(t => <p key={t.id}>{[t.name,t.title,t.email].filter(Boolean).join('　')}</p>)}
      {!data.teacherDetails.length && <p>尚未公布</p>}
      <h3>課程摘要</h3><p>{data.summary || '尚未提供'}</p>
      <h3>修課備註</h3><p>{data.remark || '無'}</p>
      <p>已選 {data.enrolled ?? '未知'} 人，容量 {data.capacity} 人（{capacitySource(data)}）</p>
      <p>資料時間　{data.seatsAsOf}</p>
    </>}
  </Dialog>
}

export function capacitySource(o) {
  return { ASSUMED: '推估', ADMIN: '管理員設定', REMARK: '課表資料' }[o.capacitySource] || '來源未提供'
}
