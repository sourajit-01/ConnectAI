import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { MongoClient } from 'mongodb'
import { io } from 'socket.io-client'
import { createService } from '../server/index.js'
import { temporaryPostgres } from '../scripts/local-postgres.mjs'

test('ConnectAI messaging, access controls and persistence', { timeout: 30_000 }, async t => {
  const dbName = 'connectai_test_' + randomUUID().replaceAll('-', '')
  const mongoUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017'
  const pgTest = process.env.TEST_POSTGRES_URL && await temporaryPostgres(process.env.TEST_POSTGRES_URL, dbName)
  const dataDirectory = await mkdtemp(join(tmpdir(), 'connectai-test-'))
  const env = {
    NODE_ENV: 'test', DATABASE_URL: pgTest?.uri || '', MONGODB_URI: mongoUri, MONGODB_DB: dbName, MEDIA_DIR: dataDirectory,
    DEMO_MODE: 'true', GEMINI_API_KEY: '', CLOUDINARY_URL: '', JWT_SECRET: randomUUID(),
  }
  let service
  let base
  const sockets = []
  async function start() {
    service = await createService(env)
    service.http.listen(0, '127.0.0.1')
    await once(service.http, 'listening')
    base = 'http://127.0.0.1:' + service.http.address().port
  }
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect())
    await service?.close()
    if (pgTest) { await pgTest.drop(); await rm(dataDirectory, { recursive: true }); return }
    const connection = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 2500 })
    try { await connection.db(dbName).dropDatabase() } finally { await connection.close(); await rm(dataDirectory, { recursive: true }) }
  })
  await start()
  async function call(path, { token, method = 'GET', body, status = 200, raw = false } = {}) {
    const headers = token ? { authorization: 'Bearer ' + token } : {}
    if (body && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; body = JSON.stringify(body) }
    const response = await fetch(base + '/api' + path, { method, headers, body })
    assert.equal(response.status, status, method + ' ' + path + ' ' + await response.clone().text())
    if (status === 204) return null
    return raw ? response : response.json()
  }
  function receive(socket, event, match = () => true) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.off(event, handler); reject(new Error('Socket event not received: ' + event)) }, 4000)
      function handler(item) {
        if (!match(item)) return
        clearTimeout(timer)
        socket.off(event, handler)
        resolve(item)
      }
      socket.on(event, handler)
    })
  }
  async function connect(token) {
    const socket = io(base, { transports: ['websocket'], auth: { token }, autoConnect: false, reconnection: false })
    sockets.push(socket)
    const connected = receive(socket, 'connect')
    socket.connect()
    await connected
    return socket
  }
  const password = 'local-test-only-password'
  const makeAccount = name => call('/auth/register', { method: 'POST', status: 201, body: { name, password, email: name.toLowerCase() + '@example.test' } })
  const [a, b, c] = await Promise.all(['Alice', 'Ben', 'Charlie'].map(makeAccount))
  const login = await call('/auth/login', { method: 'POST', body: { email: 'alice@example.test', password } })
  assert.equal(login.user.id, a.user.id)
  await call('/auth/login', { method: 'POST', body: { email: 'alice@example.test', password: 'wrongPassword' }, status: 401 })
  await call('/chats', { status: 401 })
  assert.equal((await call('/users?q=ben', { token: a.token }))[0].id, b.user.id)
  await call('/auth/phone/start', { method: 'POST', status: 404 })
  await call('/auth/phone/check', { method: 'POST', status: 404 })
  await call('/auth/google', { status: 404 })

  const alice = await connect(a.token)
  const newChat = await call('/chats', { method: 'POST', token: a.token, body: { members: [b.user.id] }, status: 201 })
  const path = '/chats/' + encodeURIComponent(newChat.id)
  const online = receive(alice, 'presence', item => item.userId === b.user.id && item.online)
  const ben = await connect(b.token)
  await online
  const duplicate = await call('/chats', { method: 'POST', token: b.token, body: { members: [a.user.id] } })
  assert.equal(duplicate.id, newChat.id)
  await call(path + '/messages', { token: c.token, status: 404 })
  const typing = receive(ben, 'chat:typing')
  alice.emit('chat:typing', { chatId: newChat.id, active: true })
  assert.equal((await typing).userId, a.user.id)
  const event = receive(ben, 'message:new')
  const id = randomUUID()
  const sent = await alice.timeout(4000).emitWithAck('message:send', { chatId: newChat.id, id, text: 'Launch planning' })
  assert.equal(sent.item.id, id)
  assert.equal((await event).text, 'Launch planning')
  await call(path + '/messages/' + id + '/report', { method: 'POST', token: c.token, body: { reason: 'spam' }, status: 404 })
  await call(path + '/messages/' + id + '/report', { method: 'POST', token: b.token, body: { reason: 'spam', notes: 'Test report' }, status: 204 })
  await call(path + '/messages/' + id + '/report', { method: 'POST', token: b.token, body: { reason: 'other' }, status: 204 })
  assert.equal(await service.db.reports.countDocuments({ messageId: id, reporterId: b.user.id, status: 'pending' }), 1)
  await call(path + '/messages', { method: 'POST', token: a.token, body: { id, text: 'This retry is ignored' }, status: 201 })
  assert.equal((await call(path + '/messages', { token: a.token })).messages.length, 1)
  assert.equal((await call('/chats', { token: b.token }))[0].unread, 1)
  const read = receive(alice, 'chat:read')
  await call(path + '/read', { method: 'POST', token: b.token, body: { id }, status: 204 })
  assert.equal((await read).userId, b.user.id)
  assert.equal((await call('/chats', { token: b.token }))[0].unread, 0)
  const reply = await call(path + '/messages', { method: 'POST', token: b.token, body: { text: 'Let’s do it.', replyTo: id }, status: 201 })
  assert.equal(reply.reply.text, 'Launch planning')
  await call(path + '/messages/' + id, { method: 'PATCH', token: b.token, body: { text: 'Unauthorized edit' }, status: 404 })
  const edit = receive(ben, 'message:update', message => message.edited)
  await call(path + '/messages/' + id, { method: 'PATCH', token: a.token, body: { text: 'New launch plan' } })
  assert.equal((await edit).text, 'New launch plan')
  assert.equal((await call(path + '/messages?q=launch', { token: b.token })).messages[0].id, id)
  const reaction = await call(path + '/messages/' + id, { method: 'PATCH', token: b.token, body: { reaction: '✨' } })
  assert.deepEqual(reaction.reactions['✨'], [b.user.id])
  const toggle = await call(path + '/messages/' + id, { method: 'PATCH', token: b.token, body: { reaction: '✨' } })
  assert.deepEqual(toggle.reactions['✨'], [])

  const form = new FormData()
  form.append('file', new Blob(['A local test attachment.']), 'notes.txt')
  const file = await call('/media', { method: 'POST', token: a.token, body: form, status: 201 })
  await call('/media/' + file.id, { token: b.token, status: 404 })
  const attachment = await call(path + '/messages', { method: 'POST', token: a.token, body: { attachmentId: file.id }, status: 201 })
  assert.equal(attachment.attachment.name, 'notes.txt')
  const download = await call('/media/' + file.id, { token: b.token, raw: true })
  assert.equal(await download.text(), 'A local test attachment.')
  assert.match(download.headers.get('content-disposition'), /attachment/)
  await call('/media/' + file.id, { token: c.token, status: 404 })
  const unsupported = new FormData()
  unsupported.append('file', new Blob(['Unsupported content.'], { type: 'application/octet-stream' }), 'binary.exe')
  await call('/media', { method: 'POST', token: a.token, body: unsupported, status: 415 })
  await call(path + '/messages/' + attachment.id, { method: 'PATCH', token: a.token, body: { delete: true } })
  await call('/media/' + file.id, { token: b.token, status: 404 })

  const prefs = await call(path + '/preferences', { method: 'PATCH', token: a.token, body: { pinned: true, archived: true, muted: true, theme: 'ocean' } })
  assert.deepEqual(prefs.prefs, { pinned: true, archived: true, muted: true, theme: 'ocean' })
  assert.deepEqual((await call('/chats', { token: b.token }))[0].prefs, {})
  await call('/users/' + a.user.id + '/block', { method: 'PATCH', token: b.token, body: { blocked: true } })
  await call(path + '/messages', { method: 'POST', token: a.token, body: { text: 'Blocked' }, status: 403 })
  await call('/users/' + a.user.id + '/block', { method: 'PATCH', token: b.token, body: { blocked: false } })

  const group = await call('/chats', { method: 'POST', token: a.token, body: { type: 'group', name: 'Launch Team', members: [b.user.id] }, status: 201 })
  const team = '/chats/' + group.id
  const groupEvent = receive(ben, 'message:new', item => item.chatId === group.id)
  await call(team + '/messages', { method: 'POST', token: a.token, body: { text: 'Group launch date review.' }, status: 201 })
  assert.equal((await groupEvent).text, 'Group launch date review.')
  await call(team + '/group', { method: 'PATCH', token: b.token, body: { name: 'No access' }, status: 403 })
  await call(team + '/group', { method: 'PATCH', token: a.token, body: { participantId: c.user.id, action: 'add' } })
  await call(team + '/messages', { token: c.token })
  await call(team + '/group', { method: 'PATCH', token: a.token, body: { participantId: b.user.id, action: 'promote' } })
  await call(team + '/group', { method: 'PATCH', token: b.token, body: { participantId: c.user.id, action: 'remove' } })
  await call(team + '/messages', { token: c.token, status: 404 })
  await call('/assistant', { method: 'POST', token: c.token, body: { action: 'summary', chatId: group.id }, status: 404 })
  await call('/profile', { method: 'PATCH', token: c.token, body: { discoverable: false, inviteOnly: true, theme: 'light' } })
  assert.deepEqual(await call('/users?q=Charlie', { token: a.token }), [])
  await call('/chats', { method: 'POST', token: a.token, body: { members: [c.user.id] }, status: 403 })
  const { invite } = await call('/invites', { method: 'POST', token: c.token, status: 201 })
  const accepted = await call('/invites/accept', { method: 'POST', token: a.token, body: { invite }, status: 201 })
  assert.equal(accepted.name, 'Charlie')
  await call('/invites/accept', { method: 'POST', token: b.token, body: { invite }, status: 404 })
  assert.equal((await call('/auth/me', { token: c.token })).settings.theme, 'light')

  const demo = await call('/auth/demo', { method: 'POST', status: 201 })
  assert.equal((await call('/users?q=alice', { token: demo.token })).length, 0)
  const seeded = (await call('/chats', { token: demo.token })).find(chat => chat.name === 'Design Team')
  const pair = await call('/auth/demo/pair', { method: 'POST', token: demo.token, status: 201 })
  const companion = await call('/auth/demo/join', { method: 'POST', body: { join: pair.join } })
  assert.notEqual(pair.first.user.id, companion.user.id)
  assert.equal(companion.user.pairedDemo, true)
  await call('/auth/demo/join', { method: 'POST', body: { join: pair.join }, status: 401 })
  const pairChat = (await call('/chats', { token: pair.first.token })).find(item => item.name === 'Design Team')
  assert.notEqual(pairChat.id, seeded.id)
  assert.ok((await call('/chats', { token: companion.token })).some(item => item.id === pairChat.id))
  const pairSocket = await connect(companion.token)
  const pairedEvent = receive(pairSocket, 'message:new', item => item.chatId === pairChat.id)
  await call('/chats/' + pairChat.id + '/messages', { method: 'POST', token: pair.first.token, body: { text: 'Hello from the first demo tab.' }, status: 201 })
  assert.equal((await pairedEvent).authorId, pair.first.user.id)
  assert.equal((await call('/chats/' + pairChat.id + '/messages', { token: companion.token })).messages.at(-1).text, 'Hello from the first demo tab.')
  const sampleDocument = (await call('/chats/' + seeded.id + '/messages', { token: demo.token })).messages.find(message => message.attachment)
  const sampleDownload = await call('/media/' + sampleDocument.attachment.id, { token: demo.token, raw: true })
  assert.equal(Buffer.from(await sampleDownload.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
  const summaryTarget = { action: 'summary', chatId: seeded.id }
  const preview = await call('/assistant/preview', { method: 'POST', token: demo.token, body: summaryTarget })
  assert.equal(preview.conversation, 'Design Team')
  assert.equal(preview.messageCount, 5)
  const summary = await call('/assistant', { method: 'POST', token: demo.token, body: { ...summaryTarget, approvalId: preview.approvalId }, status: 201 })
  assert.match(summary.answer, /Brand|brand/)
  assert.equal((await call('/assistant', { token: demo.token }))[0].id, summary.id)

  const closed = receive(alice, 'disconnect')
  await call('/auth/logout', { method: 'POST', token: a.token, status: 204 })
  await closed
  await call('/auth/me', { token: a.token, status: 401 })
  sockets.forEach(socket => socket.disconnect())
  await service.close()
  service = null
  await start()
  const persisted = await call(path + '/messages', { token: login.token })
  assert.equal(persisted.messages.length, 3)
  assert.equal(persisted.messages[0].text, 'New launch plan')
  assert.equal((await call('/assistant', { token: demo.token })).length, 1)

  await service.close()
  service = null
  env.GEMINI_API_KEY = 'local-fake-provider-key'
  await start()
  const originalFetch = globalThis.fetch
  const calls = []
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return originalFetch(url, options)
    calls.push(JSON.parse(options.body))
    assert.equal(options.headers['x-goog-api-key'], env.GEMINI_API_KEY)
    return Promise.resolve(Response.json({ candidates: [{ content: { parts: [{ text: 'Use the new violet palette.' }] } }] }))
  })
  const documentTarget = { action: 'document', chatId: seeded.id, messageId: sampleDocument.id }
  await call('/assistant', { method: 'POST', token: demo.token, body: documentTarget, status: 409 })
  const documentPreview = await call('/assistant/preview', { method: 'POST', token: demo.token, body: documentTarget })
  assert.equal(documentPreview.file.name, sampleDocument.attachment.name)
  const explanation = await call('/assistant', { method: 'POST', token: demo.token, body: { ...documentTarget, approvalId: documentPreview.approvalId }, status: 201 })
  await call('/assistant', { method: 'POST', token: demo.token, body: { ...documentTarget, approvalId: documentPreview.approvalId }, status: 409 })
  assert.equal(explanation.source, 'Gemini')
  const providerParts = calls[0].contents.at(-1).parts
  assert.match(providerParts[0].text, /Design Team/)
  assert.equal(providerParts[1].inlineData.mimeType, 'application/pdf')
  assert.equal(calls[0].contents.at(-2).role, 'model')
  await service.close()
  service = null
  env.DEMO_MODE = 'false'
  env.GEMINI_API_KEY = ''
  await start()
  assert.deepEqual(await call('/config'), { demo: false, ai: false })
  await call('/auth/demo', { method: 'POST', status: 404 })
  await call('/auth/demo/join', { method: 'POST', body: { join: pair.join }, status: 404 })
  await call('/auth/me', { token: demo.token, status: 401 })
  const [liveSender, liveReceiver] = await Promise.all(['LiveSender', 'LiveReceiver'].map(makeAccount))
  assert.deepEqual(await call('/chats', { token: liveSender.token }), [])
  assert.deepEqual(await call('/chats', { token: liveReceiver.token }), [])
  const from = await connect(liveSender.token), to = await connect(liveReceiver.token)
  const liveChat = await call('/chats', { method: 'POST', token: liveSender.token, body: { members: [liveReceiver.user.id] }, status: 201 })
  const delivery = receive(to, 'message:new', item => item.chatId === liveChat.id)
  const liveText = 'Real-time delivery with demo disabled'
  const ack = await from.timeout(4000).emitWithAck('message:send', { chatId: liveChat.id, id: randomUUID(), text: liveText })
  assert.equal(ack.item.text, liveText)
  assert.equal((await delivery).text, liveText)
  const loaded = await call('/chats/' + liveChat.id + '/messages', { token: liveReceiver.token })
  assert.equal(loaded.messages.at(-1).text, liveText)

  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX3sAAAAASUVORK5CYII=', 'base64')
  const avatarForm = new FormData()
  avatarForm.set('file', new Blob([photo], { type: 'image/png' }), 'avatar.png')
  avatarForm.set('purpose', 'avatar')
  const avatar = await call('/media', { token: liveSender.token, method: 'POST', body: avatarForm, status: 201 })
  await call('/profile', { token: liveSender.token, method: 'PATCH', body: { avatarId: avatar.id } })
  assert.equal((await call('/auth/me', { token: liveSender.token })).avatar, '/api/avatars/' + avatar.id)
  const downloaded = await call('/avatars/' + avatar.id, { raw: true })
  assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), photo)

})
