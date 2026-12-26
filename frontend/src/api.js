export const isDemoPreview = import.meta.env.MODE === 'github-pages'
  || (import.meta.env.DEV && import.meta.env.MODE === 'figma-preview')
export const isAdminPreview = import.meta.env.DEV && import.meta.env.MODE === 'figma-preview'

export async function api(path, { method = 'GET', body } = {}) {
  if (isDemoPreview) {
    const { previewRequest } = await import('./preview-api.js')
    return previewRequest(path, { method, body })
  }

  const multipart = body instanceof FormData
  const res = await fetch(`/api${path}`, {
    method,
    headers: body != null && !multipart ? { 'Content-Type': 'application/json' } : undefined,
    body: multipart ? body : body == null ? undefined : JSON.stringify(body),
  })
  if (res.status === 204) return null
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) {
    const error = new Error(data?.error?.message ?? '無法連線到伺服器')
    error.code = data?.error?.code
    error.details = data?.error?.details
    error.suggestion = data?.error?.suggestion ?? '請確認後端已啟動後再試一次'
    throw error
  }
  return data
}