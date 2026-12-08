const allowedRoots = new Set(['assistant', 'auth', 'avatars', 'chats', 'config', 'health', 'invites', 'media', 'profile', 'users'])

export function routeVercelRequest(req, res, app) {
  const url = new URL(req.url, 'https://connectai.invalid')
  const routed = url.searchParams.get('__connectaiRoute')
  const incoming = url.pathname.startsWith('/api/') && allowedRoots.has(url.pathname.split('/')[2])
  if (!incoming) {
    const parts = routed?.split('/') || []
    if (!allowedRoots.has(parts[0]) || parts.some(segment => !segment || segment === '..' || segment === '.')) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'This endpoint does not exist.' }))
      return
    }
    url.pathname = '/api/' + routed
  }
  url.searchParams.delete('__connectaiRoute')
  req.url = url.pathname + url.search
  app(req, res)
}
