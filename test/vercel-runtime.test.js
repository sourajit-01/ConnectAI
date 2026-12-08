import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { MongoClient } from 'mongodb'
import { io } from 'socket.io-client'
import { createService } from '../server/index.js'
import { temporaryPostgres } from '../scripts/local-postgres.mjs'
import { routeVercelRequest } from '../server/vercel-routing.js'

const uri = process.env.TEST_MONGODB_RS_URI
const pgUri = process.env.TEST_POSTGRES_URL

test('Vercel-compatible entry routes and sends between two separate Socket.IO instances', { skip: !pgUri && !uri && 'set TEST_POSTGRES_URL or TEST_MONGODB_RS_URI to a local test server', timeout: 15000 }, async t => {
  const dbName = 'connectai_runtime_test_' + randomUUID().replaceAll('-', '')
  const pgTest = pgUri && await temporaryPostgres(pgUri, dbName)
  const path = '/api/connectai/socket.io'
  const services = []
  const clients = []
  t.after(async () => {
    clients.forEach(socket => socket.disconnect())
    await Promise.all(services.map(service => service.close()))
    if (pgTest) { await pgTest.drop(); return }
    const connection = new MongoClient(uri)
    try { await connection.db(dbName).dropDatabase() } finally { await connection.close() }
  })
  async function start() {
    const service = await createService({
      NODE_ENV: 'test', DATABASE_URL: pgTest?.uri || '', DATABASE_URL_UNPOOLED: pgTest?.uri || '', MONGODB_URI: uri, MONGODB_DB: dbName, DEMO_MODE: 'false',
      CONNECTAI_DISTRIBUTED: 'true', CONNECTAI_SOCKET_PATH: path, JWT_SECRET: 'local-test-shared-signing-secret',
      CLOUDINARY_URL: '', GEMINI_API_KEY: '',
    }, { routeRequest: routeVercelRequest })
    services.push(service)
    service.http.listen(0, '127.0.0.1')
    await once(service.http, 'listening')
    return 'http://127.0.0.1:' + service.http.address().port
  }
  const baseA = await start(), baseB = await start()
  const call = async (base, route, { method = 'GET', token, body, status = 200 } = {}) => {
    const headers = {}
    if (token) headers.authorization = 'Bearer ' + token
    if (body) headers['content-type'] = 'application/json'
    const response = await fetch(base + '/api/connectai?__connectaiRoute=' + encodeURIComponent(route), { method, headers, body: body && JSON.stringify(body) })
    assert.equal(response.status, status, await response.clone().text())
    return response.json()
  }
  assert.deepEqual(await call(baseA, 'config'), { demo: false, ai: false })
  await call(baseA, 'auth/demo', { method: 'POST', status: 404 })
  const register = (base, name) => call(base, 'auth/register', { method: 'POST', status: 201, body: { name, email: name + '@example.test', password: 'integration-test-only' } })
  const [alice, ben] = await Promise.all([register(baseA, 'alice'), register(baseB, 'ben')])
  const connect = async (base, token) => {
    const client = io(base, { path, transports: ['websocket'], auth: { token }, autoConnect: false, reconnection: false, timeout: 3000 })
    clients.push(client)
    const ready = new Promise((resolve, reject) => {
      client.once('connect', resolve)
      client.once('connect_error', reject)
    })
    client.connect()
    await ready
    return client
  }
  const [a, b] = await Promise.all([connect(baseA, alice.token), connect(baseB, ben.token)])
  const chat = await call(baseA, 'chats', { method: 'POST', token: alice.token, status: 201, body: { members: [ben.user.id] } })
  const received = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Cross-instance WebSocket event was not received')), 5000)
    b.once('message:new', item => { clearTimeout(timer); resolve(item) })
  })
  const data = { chatId: chat.id, id: randomUUID(), text: 'Verified across separate instances' }
  assert.equal((await a.timeout(4000).emitWithAck('message:send', data)).item.id, data.id)
  assert.equal((await received).id, data.id)
  assert.equal((await call(baseB, 'chats/' + chat.id + '/messages', { token: ben.token })).messages.at(-1).text, data.text)
})
