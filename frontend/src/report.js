const labels = { ADMITTED: '中選', WAITLISTED: '備取', REJECTED: '落選' }
const days = '一二三四五六日'

function reportPages(result) {
  const pages = []
  let ctx, y
  function start() {
    const canvas = document.createElement('canvas')
    canvas.width = 1240
    canvas.height = 1754
    pages.push(canvas)
    ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 1240, 1754)
    ctx.fillStyle = '#156557'
    ctx.font = 'bold 38px sans-serif'
    ctx.fillText('北護選課模擬結果　' + result.term + ' 學期', 72, 98)
    ctx.font = '24px sans-serif'
    ctx.fillText('模擬 #' + result.id + '　種子 ' + result.seed + '　' + new Date(result.createdAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) + '（台北）', 72, 150)
    ctx.fillText('第 ' + pages.length + ' 頁　' + result.notice, 72, 1698, 1090)
    y = 215
  }
  function line(text, title = false) {
    const font = title ? 'bold 31px sans-serif' : '27px sans-serif'
    const flush = text => {
      if (y > 1620) start()
      ctx.font = font
      ctx.fillStyle = title ? '#146759' : '#233949'
      ctx.fillText(text, 72, y)
      y += 44
    }
    ctx.font = font
    let buffer = ''
    for (const char of text) {
      if (ctx.measureText(buffer + char).width > 1090) { flush(buffer); buffer = '' }
      buffer += char
    }
    flush(buffer)
  }
  start()
  const s = result.summary
  line('中選 ' + s.admitted + ' 門　備取 ' + s.waitlisted + ' 門　落選 ' + s.rejected + ' 門', true)
  for (const item of result.items) {
    if (y > 1430) start()
    const o = item.offering
    y += 18
    line(`志願 ${item.priority}　${o.nameZh}（${labels[item.result]}）　${o.credits} 學分`, true)
    line([o.fullCode, o.className, o.teachers?.join('、'), o.classroom, o.weekText].filter(Boolean).join('　'))
    line(`正取名額 ${item.seats}　申請 ${item.applicants} 人　備取名額 ${item.waitlistSeats}　預估中選率 ${(100 * item.probability).toFixed(1)}%`)
    line(item.reason)
  }
  for (const suggestion of result.suggestions || []) line(suggestion)
  y += 32
  if (y > 1420) start()
  line('中選課表', true)
  const admitted = result.items.filter(i => i.result === 'ADMITTED')
  if (!admitted.length) line('此次沒有中選課程。')
  for (let day = 1; day <= 7; day++) {
    const entries = admitted.flatMap(({ offering }) => offering.slots.filter(s => s.weekday === day)
      .map(s => ({ periods: s.periods, offering })))
    entries.sort((a,b) => a.periods[0] - b.periods[0])
    for (const { periods, offering } of entries) {
      line(`週${days[day-1]}　第 ${periods.join('、')} 節　${offering.nameZh}　${offering.classroom || '教室未定'}`)
    }
  }
  for (const { offering } of admitted) if (!offering.slots.length) line('時間未定　' + offering.nameZh)
  return pages
}

export async function downloadReport(result, format) {
  const pages = reportPages(result)
  let blob
  if (format === 'pdf') {
    const { PDFDocument } = await import('pdf-lib')
    const pdf = await PDFDocument.create()
    for (const canvas of pages) {
      const image = await pdf.embedPng(canvas.toDataURL())
      pdf.addPage([595,842]).drawImage(image, { width: 595, height: 842 })
    }
    blob = new Blob([await pdf.save()], { type: 'application/pdf' })
  } else {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 15000 / (pages.length * 1754))
    canvas.width = Math.floor(1240 * scale)
    const height = Math.floor(1754 * scale)
    canvas.height = pages.length * height
    const ctx = canvas.getContext('2d')
    pages.forEach((page, i) => ctx.drawImage(page, 0, i * height, canvas.width, height))
    blob = await new Promise(resolve => canvas.toBlob(resolve))
    if (!blob) throw new Error('圖片過大，請使用 PDF。')
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `模擬結果-${result.term}-${result.id}.${format}`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}
