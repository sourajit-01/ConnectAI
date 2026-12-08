import 'dotenv/config'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import cors from 'cors'
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import helmet from 'helmet'
import { Server } from 'socket.io'
import { createAdapter } from '@socket.io/mongo-adapter'
import { createAdapter as createPostgresAdapter } from '@socket.io/postgres-adapter'
import pg from 'pg'
import { configureAuth, failure, value } from './auth.js'
import { configureChat } from './chat.js'
import { configureAssistant } from './assistant.js'
import { openDatabase } from './db.js'
import { openPostgres } from './postgres.js'
import { createMediaService, upload } from './media.js'

export async function createService(overrides = {}, { routeRequest } = {}) {
  const configured = { ...process.env, ...overrides }
  const production = configured.NODE_ENV === 'production'
  const distributed = configured.CONNECTAI_DISTRIBUTED === 'true'
  const postgres = Boolean(configured.DATABASE_URL)
  const directDatabase = configured.DATABASE_URL_UNPOOLED || configured.POSTGRES_URL_NON_POOLING
  const env = {
    FRONTEND_ORIGIN: 'http://127.0.0.1:5173', API_ORIGIN: 'http://127.0.0.1:3107',
    MONGODB_URI: 'mongodb://127.0.0.1:27017', MONGODB_DB: 'connectai',
    MEDIA_DIR: '.data/media', GEMINI_MODEL: 'gemini-3.5-flash-lite', ...configured,
    DEMO_MODE: configured.DEMO_MODE === 'true',
  }
  env.FRONTEND_ORIGIN = new URL(env.FRONTEND_ORIGIN).origin
  env.API_ORIGIN = new URL(env.API_ORIGIN).origin
  if (production && (!postgres || (distributed && !directDatabase) || !configured.CLOUDINARY_URL || (env.JWT_SECRET || '').length < 32 || !env.API_ORIGIN.startsWith('https:') || !env.FRONTEND_ORIGIN.startsWith('https:'))) {
    throw new Error('Production requires DATABASE_URL, a direct DATABASE_URL_UNPOOLED for distributed chat, CLOUDINARY_URL, a JWT_SECRET of at least 32 characters, and HTTPS origins.')
  }
  env.JWT_SECRET ||= randomBytes(48).toString('base64url')
  const previewOrigin = configured.VERCEL_URL && new URL('https://' + configured.VERCEL_URL).origin
  const allowed = new Set([env.FRONTEND_ORIGIN, env.API_ORIGIN, ...(previewOrigin ? [previewOrigin] : []), ...(!production ? ['http://localhost:5173', 'http://localhost:3107'] : [])])
  const db = postgres ? await openPostgres(configured.DATABASE_URL) : await openDatabase(env.MONGODB_URI, env.MONGODB_DB)
  const app = express()
  const http = createServer(routeRequest ? (req, res) => routeRequest(req, res, app) : app)
  const corsOptions = { origin: (origin, callback) => callback(null, !origin || allowed.has(origin)) }
  const io = new Server(http, { path: configured.CONNECTAI_SOCKET_PATH || '/socket.io', ...(distributed ? { transports: ['websocket'] } : {}), cors: corsOptions, maxHttpBufferSize: 16_384, allowRequest: (req, callback) => callback(null, !req.headers.origin || allowed.has(req.headers.origin)) })
  const localOnline = new Map()
  let closing = false
  let socketPool
  if (distributed && postgres) {
    socketPool = new pg.Pool({ connectionString: directDatabase, max: 3, connectionTimeoutMillis: 8_000, idleTimeoutMillis: 20_000, allowExitOnIdle: true })
    socketPool.on('error', error => console.error('ConnectAI chat connection closed:', error.code || error.name))
    io.adapter(createPostgresAdapter(socketPool, { tableName: 'connectai_socket_packets', channelPrefix: 'connectai', cleanupInterval: 120_000 }))
  } else if (distributed) {
    try {
      const hello = await db.hello()
      if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('Distributed sockets require a MongoDB replica set or sharded cluster.')
      await Promise.all([
        db.socketEvents.createIndex({ createdAt: 1 }, { expireAfterSeconds: 300 }),
        db.socketPresence.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
        db.socketPresence.createIndex({ userId: 1, expiresAt: 1 }),
      ])
      io.adapter(createAdapter(db.socketEvents, { addCreatedAtField: true }))
    } catch (error) {
      await db.close()
      throw error
    }
  }
  async function online(ids) {
    if (!distributed) return new Set(ids.filter(id => localOnline.has(id)))
    if (!ids.length) return new Set()
    return new Set(await db.socketPresence.distinct('userId', { userId: { $in: ids }, expiresAt: { $gt: new Date() } }))
  }
  const media = createMediaService(db, resolve(env.MEDIA_DIR), env.CLOUDINARY_URL)
  const limiter = (limit, windowMs, keyed = false) => rateLimit({
    windowMs, limit, standardHeaders: 'draft-8', legacyHeaders: false,
    ...(keyed && { keyGenerator: req => req.user._id }),
    message: { error: 'Too many requests. Please try again in a moment.' },
  })
  if (production) app.set('trust proxy', 1)
  app.disable('x-powered-by')
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: { directives: { 'img-src': ["'self'", 'blob:', 'data:', 'https://lh3.googleusercontent.com'], 'style-src': ["'self'", "'unsafe-inline'"], 'font-src': ["'self'", 'data:'], 'media-src': ["'self'", 'blob:'] } } }))
  app.use(cors(corsOptions))
  app.use(express.json({ limit: '40kb' }))
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
  app.get('/api/health', async (_req, res) => {
    try { await db.ping(); res.json({ ok: true }) }
    catch { res.status(503).json({ ok: false }) }
  })
  const auth = configureAuth(app, db, env, limiter(35, 15 * 60_000), sid => io.in('session:' + sid).disconnectSockets(true))
  const chat = configureChat(app, db, auth.requireUser, io, online, media, upload, limiter(25, 60_000, true), limiter(120, 60_000, true), limiter(15, 60_000, true), auth.privateUser)
  configureAssistant(app, db, env, auth.requireUser, chat.requireChat, media, limiter(12, 60_000, true))
  app.use('/api', (_req, _res, next) => next(failure(404, 'This endpoint does not exist.')))
  app.use(express.static(fileURLToPath(new URL('../dist', import.meta.url))))
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error)
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : (error.status || 500)
    if (status >= 500 && !error.status) console.error(error)
    res.status(status).json({ error: status === 413 ? 'Files must be 10 MB or smaller.' : status === 500 ? 'Something went wrong. Please try again.' : error.message })
  })

  io.use(async (socket, next) => {
    try {
      const { user, sid, expires } = await auth.verify(socket.handshake.auth?.token)
      socket.data.userId = user._id
      socket.data.sid = sid
      socket.data.expires = expires
      next()
    } catch (error) { next(new Error(error.status === 401 ? error.message : 'Connection unavailable.')) }
  })
  io.on('connection', socket => {
    const { userId, sid, expires } = socket.data
    socket.join(['user:' + userId, 'session:' + sid])
    const connections = (localOnline.get(userId) || 0) + 1
    localOnline.set(userId, connections)
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, expires * 1000 - Date.now()))
    const renew = () => db.socketPresence.updateOne({ _id: socket.id }, { $set: { userId, expiresAt: new Date(Date.now() + 75_000) } }, { upsert: true })
    let presenceWrite = Promise.resolve()
    let leaseTimer
    if (distributed) {
      presenceWrite = renew().then(() => socket.connected && chat.publishPresence(userId, true)).catch(console.error)
      leaseTimer = setInterval(() => {
        presenceWrite = presenceWrite.then(() => socket.connected && renew()).catch(console.error)
      }, 30_000)
    } else if (connections === 1) chat.publishPresence(userId, true).catch(console.error)
    const times = { send: [], typing: [] }
    function checkLimit(event, max) {
      const now = Date.now()
      times[event] = times[event].filter(time => now - time < 10_000)
      if (times[event].length >= max) throw failure(429, 'Too many updates. Try again shortly.')
      times[event].push(now)
    }
    socket.on('message:send', async (data, acknowledge) => {
      if (typeof acknowledge !== 'function') return
      try {
        checkLimit('send', 18)
        const { user } = await auth.verify(socket.handshake.auth.token)
        const item = await chat.send(value(data?.chatId, 120), user, data)
        acknowledge({ item })
      } catch (error) {
        acknowledge({ error: error.status ? error.message : 'The message could not be sent.' })
      }
    })
    socket.on('chat:typing', async data => {
      try {
        checkLimit('typing', 45)
        const user = await db.users.findOne({ _id: userId })
        if (user) await chat.typing(socket, user, data)
      } catch { /* Typing is ephemeral. */ }
    })
    socket.on('disconnect', () => {
      clearTimeout(expiry)
      clearInterval(leaseTimer)
      const remaining = (localOnline.get(userId) || 1) - 1
      if (remaining) localOnline.set(userId, remaining)
      else localOnline.delete(userId)
      if (closing) return
      if (distributed) {
        presenceWrite.then(async () => {
          await db.socketPresence.deleteOne({ _id: socket.id })
          if (!(await online([userId])).has(userId)) await chat.publishPresence(userId, false)
        }).catch(console.error)
      } else if (!remaining) chat.publishPresence(userId, false).catch(console.error)
    })
  })
  return { app, http, db, close: async () => { closing = true; await io.close(); if (socketPool) await socketPool.end(); await db.close() } }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3107)
  createService().then(service => {
    service.http.once('error', error => {
      console.error('ConnectAI could not listen:', error.message)
      process.exitCode = 1
      service.close().catch(console.error)
    })
    service.http.listen(port, process.env.BIND_HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'), () => console.log('ConnectAI API listening on port ' + port))
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => service.close().finally(() => process.exit()))
  }).catch(error => { console.error('ConnectAI could not start:', error.message); process.exitCode = 1 })
}
