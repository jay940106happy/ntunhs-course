const sampleRows = [
  { id: 1, nameZh: '健康資訊管理', fullCode: '43160000101110', teachers: ['林老師'], departmentId: 1, credits: 3, enrolled: 38, capacity: 45, classroom: '資訊大樓 301' },
  { id: 2, nameZh: '高齡照護概論', fullCode: '24150000101110', teachers: ['陳老師'], departmentId: 2, credits: 2, enrolled: 45, capacity: 45, classroom: '健康大樓 302' },
  { id: 3, nameZh: '資料庫實務', fullCode: '43160000201110', teachers: ['王老師'], departmentId: 1, credits: 3, enrolled: 26, capacity: 40, classroom: '資訊大樓 402' },
]
const departments = [{ id: 1, name: '資訊管理系' }, { id: 2, name: '長期照護系' }]
const isCsv = (file) => /\.csv$/i.test(file.name)
const pageResult = (items, search) => {
  const page = Number(search.get('page')) || 1
  const pageSize = Number(search.get('pageSize')) || 15
  return { items: items.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: items.length }
}

export function createAdminPreview() {
  const user = { id: 1, name: '示範管理者', email: 'admin@example.test', loginId: 'admin-demo', role: 'ADMIN', status: 'ACTIVE' }
  let identity = 10
  const term = { code: '1151', name: '115 學年度第 1 學期', archiveAt: null, archivedAt: null, creditRules: [{ departmentId: null, grade: null, min: 9, max: 25 }] }
  const terms = [term, { ...term, code: '1152', name: '115 學年度第 2 學期', creditRules: [] }]
  let offerings = sampleRows.map((row, i) => ({ term: i === 2 ? '1152' : '1151', program: '日間部四技', grade: 3,
    className: '三年甲班', category: '專業選修', weekText: '全18週', slots: [{ weekday: i + 1, periods: [2, 3] }],
    department: departments.find(({ id }) => row.departmentId === id).name, ...row }))
  const users = [user, { id: 2, name: '示範學生', loginId: 'student-a', email: 'student@example.test', role: 'STUDENT',
    status: 'ACTIVE', departmentId: 1, department: departments[0].name, grade: 3 },
  { id: 3, name: '選課測試帳號', loginId: 'student-b', email: 'student-b@example.test', role: 'STUDENT',
    status: 'LOCKED', departmentId: 2, department: departments[1].name, grade: 1 }]
  const find = (items, key, value) => {
    const item = items.find((entry) => String(entry[key]) === String(value))
    if (!item) throw new Error('找不到指定資料。')
    return item
  }
  const jobs = new Map()
  const matchText = (text, input) => !input || text.toLowerCase().includes(input.trim().toLowerCase())
  async function request({ pathname, searchParams }, method, body) {
    const route = `${method} ${pathname}`
    if (route === 'GET /me') return user
    if (route === 'GET /meta') return { departments, terms }
    if (route === 'GET /admin/terms') return { items: [...terms].sort((a, b) => b.code.localeCompare(a.code)) }
    if (route === 'GET /offerings') return pageResult(offerings.filter((item) => item.term === searchParams.get('term')
      && matchText(`${item.nameZh} ${item.fullCode} ${item.teachers.join(' ')}`, searchParams.get('keyword'))), searchParams)
    if (route === 'GET /admin/users') return pageResult(users.filter((item) => matchText(`${item.name} ${item.loginId}`, searchParams.get('keyword'))
      && (!searchParams.get('role') || item.role === searchParams.get('role'))
      && (!searchParams.get('status') || item.status === searchParams.get('status'))), searchParams)
    if (route === 'POST /admin/users') {
      if (users.some((item) => item.loginId === body.loginId)) throw new Error('登入帳號已存在。')
      const created = { ...body, id: ++identity, status: 'ACTIVE', department: departments.find(({ id }) => id === body.departmentId)?.name }
      users.push(created)
      return created
    }
    const account = pathname.match(/^\/admin\/users\/(\d+)(\/password-reset)?$/)
    if (account) {
      const target = find(users, 'id', account[1])
      if (account[2] && method === 'POST') return null
      if (!account[2] && method === 'PATCH') {
        Object.assign(target, body, { department: departments.find(({ id }) => id === body.departmentId)?.name })
        return target
      }
    }
    const offering = pathname.match(/^\/(admin\/)?offerings\/(\d+)$/)
    if (offering) {
      const target = find(offerings, 'id', offering[2])
      if (!offering[1] && method === 'GET') return target
      if (offering[1] && method === 'PUT') {
        Object.assign(target, body, { teachers: body.teacherNames, department: find(departments, 'id', body.departmentId).name,
          capacity: body.capacity ?? target.capacity, enrolled: body.enrolled ?? target.enrolled })
        return target
      }
      if (offering[1] && method === 'DELETE') {
        offerings = offerings.filter((item) => item !== target)
        return { affectedStudents: 0 }
      }
    }
    if (route === 'POST /admin/offerings') {
      if (offerings.some((item) => item.term === body.term && item.fullCode === body.fullCode)) throw new Error('此學期已有同一課號。')
      const row = { ...body, id: ++identity, teachers: body.teacherNames, department: find(departments, 'id', body.departmentId).name }
      offerings.push(row)
      return row
    }
    const semester = pathname.match(/^\/admin\/terms\/(\d{4})(?:\/(credit-rules|archive))?$/)
    if (semester) {
      const [, code, task] = semester
      if (!task && method === 'PUT') {
        const existing = terms.find((entry) => entry.code === code)
        if (existing) { Object.assign(existing, body); return existing }
        const created = { code, ...body, archivedAt: null, creditRules: [] }
        terms.push(created)
        return created
      }
      const target = find(terms, 'code', code)
      if (task === 'credit-rules' && method === 'PUT') { target.creditRules = body; return target }
      if (task === 'archive' && method === 'POST') { target.archivedAt = new Date().toISOString(); return target }
    }
    if (route === 'POST /admin/imports') {
      const file = body.get('file')
      if (!isCsv(file)) throw new Error('展示模式只預覽 CSV 上傳；XLSX 匯入請在正式環境測試。')
      const header = (await file.text()).replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0]
      const required = ['課程全碼', '課程名稱', '學分', '課別', '系所', '學制', '年級', '班級', '上課時間', '上課週次']
      const actual = new Set(header.split(',').map((cell) => cell.replace(/^"|"$/g, '').trim()))
      const missing = required.filter((field) => !actual.has(field))
      if (missing.length) throw new Error(`CSV 缺少欄位：${missing.join('、')}`)
      const id = ++identity
      jobs.set(id, { id, term: body.get('term'), fileName: file.name, status: 'DONE', created: 0, updated: 0, failed: 0,
        errors: [], previewOnly: true, createdAt: new Date().toISOString() })
      return { jobId: id, previewOnly: true }
    }
    const job = pathname.match(/^\/admin\/imports\/(\d+)$/)
    if (job && method === 'GET' && jobs.has(Number(job[1]))) return jobs.get(Number(job[1]))
    throw new Error('此操作不在管理者展示模式中提供。')
  }
  return { user, request }
}