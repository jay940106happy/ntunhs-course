const demoUser = { id: 'demo', loginId: 'demo', name: '示範學生', department: '資訊管理系', grade: 3 }
const demoTerm = { code: '115-1', name: '115 學年度 第 1 學期' }
const departments = [{ id: 1, name: '健康照護系' }, { id: 2, name: '資訊管理系' }, { id: 3, name: '通識教育中心' }]
const demoOfferings = [
  { id: 'demo-1', fullCode: 'HC101', nameZh: '健康照護概論', credits: 3, category: '專業課程', departmentId: 1,
    teachers: ['林老師'], classroom: '健康大樓 302', slots: [{ weekday: 2, periods: [2, 3, 4] }], enrolled: 42, capacity: 50 },
  { id: 'demo-2', fullCode: 'IM105', nameZh: '資訊素養', credits: 2, category: '專業課程', departmentId: 2,
    teachers: ['陳老師'], classroom: '資訊大樓 401', slots: [{ weekday: 1, periods: [6, 7] }], enrolled: 48, capacity: 50 },
  { id: 'demo-3', fullCode: 'PH201', nameZh: '公共衛生概論', credits: 3, category: '通識課程', departmentId: 3,
    teachers: ['黃老師'], classroom: '教學大樓 305', slots: [{ weekday: 4, periods: [6, 7, 8] }], enrolled: 31, capacity: 45 },
  { id: 'demo-4', fullCode: 'IM301', nameZh: '資料結構', credits: 3, category: '專業課程', departmentId: 2,
    teachers: ['吳老師'], classroom: '資訊大樓 301', slots: [{ weekday: 1, periods: [5, 6, 7] }], enrolled: 41, capacity: 50 },
  { id: 'demo-5', fullCode: 'IM303', nameZh: '系統分析與設計', credits: 3, category: '專業課程', departmentId: 2,
    teachers: ['張老師'], classroom: '資訊大樓 305', slots: [{ weekday: 4, periods: [6, 7, 8] }], enrolled: 50, capacity: 50 },
  { id: 'demo-6', fullCode: 'IM306', nameZh: '嵌入式系統', credits: 2, category: '專業課程', departmentId: 2,
    teachers: ['李老師'], classroom: '資訊大樓 403', slots: [{ weekday: 5, periods: [6, 7, 8] }], enrolled: 22, capacity: 40 },
].map((course, index) => ({ ...course, term: demoTerm.code, program: '日間部四技', grade: index === 0 ? 2 : 3,
  className: ['健照二甲', '資管三甲', '通識三甲', '資管三甲', '資管三乙', '資管三甲'][index] }))

let signedIn = false
let adminSession = null
const selected = new Set(['demo-4'])
const queue = new Map()
const initialNotification = () => ({ id: 1, message: '資訊素養名額緊張，請留意剩餘名額。', courseCode: 'IM105', term: demoTerm.code, readAt: null, createdAt: new Date().toISOString() })
const notifications = [initialNotification()]
const teachers = demoOfferings.map((course, i) => ({ id: i + 1, name: course.teachers[0] }))
function notify(message) {
  notifications.unshift({ id: (notifications[0]?.id ?? 0) + 1, message, readAt: null, createdAt: new Date().toISOString() })
}

function overlaps(a, b) {
  return a.id !== b.id && a.slots.some((slot) => b.slots.some((other) =>
    slot.weekday === other.weekday && slot.periods.some((period) => other.periods.includes(period))))
}

function previewList() {
  const courses = demoOfferings.filter(({ id }) => selected.has(id))
  const items = courses.map((offering) => ({ itemId: offering.id, offering,
    conflictsWith: courses.filter((other) => overlaps(offering, other)).map(({ id }) => id) }))
  const blockReasons = []
  if (!items.length) blockReasons.push({ message: '尚未加入預選課程' })
  if (items.some((item) => item.conflictsWith.length)) blockReasons.push({ message: '預選清單中有衝堂課程' })
  return { items, credits: { total: items.reduce((sum, { offering }) => sum + offering.credits, 0), max: 25 }, blockReasons }
}

function previewError(message, suggestion) {
  return Object.assign(new Error(message), { suggestion })
}

export function previewRequest(path, { method = 'GET', body } = {}) {
  const url = new URL(path, 'http://preview.invalid')
  if (import.meta.env?.DEV && import.meta.env.MODE === 'figma-preview') {
    if (method === 'POST' && url.pathname === '/auth/login' && body?.loginId === 'admin-demo') {
      if (body.password !== 'preview') throw previewError('示範帳號或密碼錯誤', '請使用 admin-demo / preview')
      signedIn = false
      return import('./admin/admin-preview.js').then(({ createAdminPreview }) => {
        adminSession = createAdminPreview()
        return { user: adminSession.user }
      })
    }
    if (adminSession) {
      if (method === 'POST' && url.pathname === '/auth/logout') { adminSession = null; return null }
      return adminSession.request(url, method, body)
    }
  }
  if (signedIn) {
    const wait = url.pathname.match(/^\/offerings\/([^/]+)\/waitlist$/)
    if (wait) {
      const id = wait[1]
      const course = demoOfferings.find((item) => item.id === id)
      if (!course || course.enrolled < course.capacity) throw previewError('課程尚有名額', '請直接加入預選')
      if (method === 'POST' && !queue.has(id)) {
        queue.set(id, body)
        if (body.inApp) notify(`已加入候補：${course.nameZh}，目前順位第 9 位。`)
      }
      if (method === 'DELETE') queue.delete(id)
      return { count: queue.has(id) ? 9 : 8, position: queue.has(id) ? 9 : null }
    }
    const remove = url.pathname.match(/^\/preselections\/115-1\/items\/([^/]+)$/)
    if (remove && method === 'DELETE') { selected.delete(remove[1]); return previewList() }
    const read = url.pathname.match(/^\/me\/notifications\/(\d+)\/read$/)
    if (read && method === 'POST') {
      const item = notifications.find(({ id }) => id === Number(read[1]))
      if (item) item.readAt = new Date().toISOString()
      return null
    }
  }
  switch (`${method} ${url.pathname}`) {
    case 'GET /me':
      if (signedIn) return { ...demoUser, unreadNotifications: notifications.filter((item) => !item.readAt).length }
      throw previewError('尚未登入', '請使用示範帳號')
    case 'POST /auth/login':
      if (body?.loginId !== 'demo' || body?.password !== 'preview') {
        throw previewError('示範帳號或密碼錯誤', '請使用 demo / preview，勿輸入真實帳密')
      }
      signedIn = true
      return { user: demoUser }
    case 'GET /meta':
      if (signedIn) return { terms: [demoTerm], departments, grades: [2, 3],
        categories: [...new Set(demoOfferings.map(({ category }) => category))],
        classes: [...new Set(demoOfferings.map(({ className }) => className))],
        classrooms: demoOfferings.map(({ classroom }) => classroom) }
      break
    case 'GET /teachers':
      if (signedIn) return { items: teachers }
      break
    case 'GET /me/notifications':
      if (signedIn) return { items: notifications.map((item) => ({ ...item })), total: notifications.length }
      break
    case 'POST /me/notifications/read-all':
      if (signedIn) { for (const item of notifications) item.readAt = new Date().toISOString(); return null }
      break
    case 'POST /auth/logout':
      signedIn = false
      selected.clear()
      selected.add('demo-4')
      queue.clear()
      notifications.splice(0, notifications.length, initialNotification())
      return null
    case 'GET /offerings':
      if (signedIn) {
        const pageSize = Math.max(1, Number(url.searchParams.get('pageSize')) || 20)
        const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
        const { searchParams } = url
        const department = searchParams.get('departmentId')
        const weekday = searchParams.get('weekday')
        const keyword = searchParams.get('keyword')?.trim().toLowerCase()
        const items = demoOfferings.filter((course, index) => course.term === searchParams.get('term')
          && (!department || String(course.departmentId) === department)
          && (!weekday || course.slots.some((slot) => String(slot.weekday) === weekday))
          && (!keyword || `${course.nameZh} ${course.fullCode}`.toLowerCase().includes(keyword))
          && ['grade', 'category', 'className', 'classroom'].every((key) => !searchParams.has(key) || String(course[key]) === searchParams.get(key))
          && ['division', 'degree'].every((key) => !searchParams.has(key) || course.program.includes(searchParams.get(key)))
          && (!searchParams.has('teacherId') || String(index + 1) === searchParams.get('teacherId'))
          && (!searchParams.has('seats') || (searchParams.get('seats') === 'full') === (course.enrolled >= course.capacity)))
          .sort((a, b) => a.fullCode.localeCompare(b.fullCode))
        return { items: items.slice((page - 1) * pageSize, page * pageSize).map((course) => ({ ...course, isWaitlisted: queue.has(course.id) })), total: items.length, page, pageSize }
      }
      break
    case `GET /preselections/${demoTerm.code}`:
      if (signedIn) return previewList()
      break
    case `POST /preselections/${demoTerm.code}/items`:
      if (signedIn && demoOfferings.some(({ id }) => id === body?.offeringId)) {
        const course = demoOfferings.find(({ id }) => id === body.offeringId)
        if (!body.confirmConflict && demoOfferings.some((other) => selected.has(other.id) && overlaps(course, other))) {
          throw previewError('課程時段衝堂', '請先確認衝堂提醒')
        }
        selected.add(body.offeringId)
        return previewList()
      }
      break
  }
  throw previewError('此功能未在示範模式中提供', '請使用正式環境')
}