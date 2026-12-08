import { createHash, randomBytes, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { seedDemo } from './demo.js'
import { failure, value } from './validation.js'

export { failure, value } from './validation.js'
export const defaultSettings = { theme: 'dark', notifications: true, discoverable: true, inviteOnly: false }
export const publicUser = user => ({ id: user._id, name: user.name, avatar: user.avatar || '', bio: user.bio || '' })
const ticket = () => randomBytes(32).toString('base64url')
const digest = token => createHash('sha256').update(token).digest('base64url')
const week = 7 * 24 * 60 * 60 * 1000

export function configureAuth(app, db, env, authLimit, onLogout) {
  const privateUser = user => ({ ...publicUser(user), email: user.email, demo: user.scope !== 'public', pairedDemo: Boolean(user.pairedDemo), settings: { ...defaultSettings, ...user.settings }, blocked: user.blocked || [] })
  async function session(user) {
    const sid = randomUUID()
    await db.tokens.insertOne({ _id: sid, type: 'session', userId: user._id, expiresAt: new Date(Date.now() + week) })
    const token = jwt.sign({ sub: user._id, jti: sid }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '7d', issuer: 'ConnectAI', audience: 'connectai-app' })
    return { token, user: privateUser(user) }
  }
  async function verify(token) {
    let claims
    try {
      claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], issuer: 'ConnectAI', audience: 'connectai-app' })
    } catch { throw failure(401, 'Sign in to continue.') }
    const registered = await db.tokens.findOne({ _id: claims.jti, userId: claims.sub, type: 'session', expiresAt: { $gt: new Date() } })
    const user = registered && await db.users.findOne({ _id: claims.sub })
    if (!user) throw failure(401, 'Your session has ended. Sign in to continue.')
    if (!env.DEMO_MODE && user.scope !== 'public') throw failure(401, 'The demo workspace is disabled. Sign in to continue.')
    return { user, sid: claims.jti, expires: claims.exp }
  }
  async function requireUser(req, res, next) {
    const { user, sid } = await verify(req.get('authorization')?.match(/^Bearer (.+)$/i)?.[1])
    req.user = user
    req.sid = sid
    next()
  }
  function newAccount(name, email) {
    return { _id: randomUUID(), name, email, scope: 'public', blocked: [], settings: defaultSettings }
  }
  app.get('/api/config', (_req, res) => res.json({ demo: env.DEMO_MODE, ai: Boolean(env.GEMINI_API_KEY) }))
  app.post('/api/auth/demo', authLimit, async (_req, res) => {
    if (!env.DEMO_MODE) throw failure(404, 'The demo workspace is disabled.')
    res.status(201).json(await session(await seedDemo(db)))
  })
  app.post('/api/auth/demo/pair', requireUser, authLimit, async (_req, res) => {
    if (!env.DEMO_MODE) throw failure(404, 'The demo workspace is disabled.')
    const [first, second] = await seedDemo(db, true)
    const join = ticket()
    await db.tokens.insertOne({ _id: digest(join), type: 'demo-pair', userId: second._id, expiresAt: new Date(Date.now() + 300_000) })
    res.status(201).json({ first: await session(first), join })
  })
  app.post('/api/auth/demo/join', authLimit, async (req, res) => {
    if (!env.DEMO_MODE) throw failure(404, 'The demo workspace is disabled.')
    const join = value(req.body?.join, 64)
    const claim = join && await db.tokens.findOneAndDelete({ _id: digest(join), type: 'demo-pair', expiresAt: { $gt: new Date() } })
    const user = claim && await db.users.findOne({ _id: claim.userId, pairedDemo: true })
    if (!user) throw failure(401, 'This demo link expired or was already used.')
    res.json(await session(user))
  })
  app.post('/api/auth/register', authLimit, async (req, res) => {
    const name = value(req.body?.name, 60)
    const email = value(req.body?.email, 254).toLowerCase()
    const password = req.body?.password
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 10 || Buffer.byteLength(password) > 72) {
      throw failure(400, 'Provide a name, valid email, and password of at least 10 characters and at most 72 bytes.')
    }
    const user = { ...newAccount(name, email), passwordHash: await bcrypt.hash(password, 12) }
    try { await db.users.insertOne(user) } catch (error) {
      if (error.code === 11000) throw failure(409, 'An account already uses that email.')
      throw error
    }
    res.status(201).json(await session(user))
  })
  app.post('/api/auth/login', authLimit, async (req, res) => {
    const password = req.body?.password
    const email = value(req.body?.email, 254).toLowerCase()
    const user = await db.users.findOne({ email })
    const canCompare = typeof password === 'string' && Buffer.byteLength(password) <= 72
    const invalidAccountHash = '$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW'
    const valid = canCompare && await bcrypt.compare(password, user?.passwordHash || invalidAccountHash)
    if (!valid || !user?.passwordHash) throw failure(401, 'Email or password is incorrect.')
    res.json(await session(user))
  })
  app.get('/api/auth/me', requireUser, (req, res) => res.json(privateUser(req.user)))
  app.post('/api/auth/logout', requireUser, async (req, res) => {
    await db.tokens.deleteOne({ _id: req.sid })
    onLogout(req.sid)
    res.sendStatus(204)
  })
  return { verify, requireUser, privateUser }
}
