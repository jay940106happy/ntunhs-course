export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  if (res.status === 204) return null
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) {
    const error = new Error(data?.error?.message ?? '無法連線到伺服器')
    error.suggestion = data?.error?.suggestion ?? '請確認後端已啟動後再試一次'
    throw error
  }
  return data
}
