import { createService } from '../server/index.js'
import { routeVercelRequest } from '../server/vercel-routing.js'

const origin = process.env.FRONTEND_ORIGIN
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL && 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL)
  || (process.env.VERCEL_URL && 'https://' + process.env.VERCEL_URL)
const { http } = await createService({
  NODE_ENV: 'production',
  FRONTEND_ORIGIN: origin,
  API_ORIGIN: origin,
  DEMO_MODE: 'false',
  CONNECTAI_DISTRIBUTED: 'true',
  CONNECTAI_SOCKET_PATH: '/api/connectai/socket.io',
}, { routeRequest: routeVercelRequest })

// Vercel handles the HTTP server and its WebSocket upgrade listener.
export default http
