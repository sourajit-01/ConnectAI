export const API = (import.meta.env.VITE_API_ORIGIN || '').replace(/\/$/, '')

export async function request(path, { token, body, method = 'GET', signal, raw = false } = {}) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {}
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(body)
  }
  const result = await fetch(API + '/api' + path, { method, headers, body, signal })
  if (!result.ok) {
    const error = await result.json().catch(() => ({}))
    throw Object.assign(new Error(error.error || 'The request failed. Try again.'), { status: result.status })
  }
  if (result.status === 204) return null
  return raw ? result.blob() : result.json()
}

async function reduceLargeAvatar(file) {
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const converted = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!converted) throw new Error('Photo conversion failed')
    return new File([converted], 'profile-photo.jpg', { type: 'image/jpeg' })
  } catch {
    throw new Error('Choose a JPEG, PNG, WebP, or GIF profile photo under 4 MB.')
  } finally { bitmap?.close() }
}

export async function uploadFile(file, token, purpose = 'attachment') {
  const body = new FormData()
  if (import.meta.env.VITE_CONNECTAI_VERCEL === 'true' && file.size > 4 * 1024 * 1024 && purpose === 'avatar') file = await reduceLargeAvatar(file)
  if (import.meta.env.VITE_CONNECTAI_VERCEL === 'true' && file.size > 4 * 1024 * 1024) {
    throw new Error('Choose a file of 4 MB or less for this hosted version.')
  }
  body.append('file', file)
  body.append('purpose', purpose)
  return request('/media', { token, method: 'POST', body })
}

export const sortable = (a, b) => +new Date(a.createdAt) - +new Date(b.createdAt) || a.id.localeCompare(b.id)
export const clock = date => new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export function shortDate(date) {
  if (!date) return ''
  if (new Date(date).toDateString() === new Date().toDateString()) return clock(date)
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  if (new Date(date).toDateString() === yesterday.toDateString()) return 'Yesterday'
  return new Date(date).toLocaleDateString([], { month: 'short', day: 'numeric' })
}
export function dayLabel(date) {
  const day = shortDate(date)
  return day.includes(':') ? 'Today' : day
}
export const prettySize = count => count < 1024 ? count + ' B' : count < 1024 ** 2 ? (count / 1024).toFixed(1) + ' KB' : (count / 1024 ** 2).toFixed(1) + ' MB'
