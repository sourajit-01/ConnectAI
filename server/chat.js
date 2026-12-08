import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { failure, publicUser, value } from './auth.js'
import { mediaView } from './media.js'

const literal = input => new RegExp(input.split('').map(char => '\\^$.*+?()[]{}|'.includes(char) ? '\\' + char : char).join(''), 'i')
const idShape = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
export const emojis = ['👍', '❤️', '😂', '🙌', '✨', '👀', '🎉', '🔥', '😊', '🚀', '👋', '✅']
const order = { createdAt: -1, _id: -1 }
const active = { deletedAt: { $exists: false } }
const room = id => 'user:' + id
const chatThemes = ['default', 'violet', 'ocean', 'rose', 'forest']

const inviteKey = token => 'chat-invite:' + createHash('sha256').update(token).digest('hex')
const restricted = person => person.settings?.inviteOnly || person.settings?.discoverable === false

export function configureChat(app, db, requireUser, io, online, media, upload, uploadLimit, sendLimit, safetyLimit, privateUser) {
  function toMembers(chat, event, data) {
    if (chat.members.length) io.to(chat.members.map(room)).emit(event, data)
  }
  async function requireChat(id, userId) {
    const chat = await db.chats.findOne({ _id: id, members: userId })
    if (!chat) throw failure(404, 'Conversation not found.')
    return chat
  }
  async function canDirect(chat, user) {
    if (chat.type !== 'direct') return true
    const peer = await db.users.findOne({ _id: chat.members.find(id => id !== user._id) }, { projection: { blocked: 1 } })
    return peer && !user.blocked?.includes(peer._id) && !peer.blocked?.includes(user._id)
  }
  const directChat = (id, otherId) => db.chats.findOne({ type: 'direct', members: { $all: [id, otherId] } })
  async function createDirect(user, peer, invited = false) {
    const members = [user._id, peer._id]
    const chat = { _id: 'dm:' + [...members].sort().join(':'), type: 'direct', members, admins: [], prefs: {}, reads: {}, updatedAt: new Date() }
    if (!await canDirect(chat, user)) throw failure(403, 'Messaging is unavailable with this user.')
    const existing = await directChat(user._id, peer._id)
    if (existing) return { chat: existing, created: false }
    if (restricted(peer) && !invited) throw failure(403, 'Ask this person for a chat invite.')
    try { await db.chats.insertOne(chat) } catch (error) {
      if (error.code !== 11000) throw error
      return { chat: await requireChat(chat._id, user._id), created: false }
    }
    toMembers(chat, 'chat:changed', { id: chat._id })
    return { chat, created: true }
  }
  async function canAddToGroup(user, person) {
    if (user.blocked?.includes(person._id) || person.blocked?.includes(user._id)) return false
    return !restricted(person) || Boolean(await directChat(user._id, person._id))
  }
  async function chatView(chat, userId) {
    const people = await db.users.find({ _id: { $in: chat.members } }).toArray()
    const last = await db.messages.findOne({ chatId: chat._id }, { sort: order })
    const unread = await db.messages.countDocuments({ chatId: chat._id, authorId: { $ne: userId }, createdAt: { $gt: chat.reads?.[userId] || new Date(0) }, ...active })
    const onlineIds = await online(people.map(person => person._id))
    const peer = people.find(person => person._id !== userId)
    return {
      id: chat._id, type: chat.type, name: chat.name || peer?.name || 'Direct message',
      icon: chat.icon, description: chat.description, avatar: chat.type === 'direct' ? peer?.avatar : '',
      members: people.map(person => ({ ...publicUser(person), online: onlineIds.has(person._id) })),
      adminIds: chat.admins, reads: chat.reads || {}, updatedAt: chat.updatedAt,
      prefs: chat.prefs?.[userId] || {}, unread,
      last: last && { text: last.deletedAt ? 'Message deleted' : last.text || 'Shared an attachment', authorId: last.authorId, createdAt: last.createdAt },
    }
  }
  async function messageViews(messages) {
    if (!messages.length) return []
    const referenced = messages.map(message => message.replyTo).filter(Boolean)
    const fileIds = messages.filter(message => !message.deletedAt).map(message => message.attachmentId).filter(Boolean)
    const [originals, assets] = await Promise.all([
      referenced.length ? db.messages.find({ _id: { $in: referenced }, chatId: messages[0].chatId }).toArray() : [],
      fileIds.length ? db.media.find({ _id: { $in: fileIds } }).toArray() : [],
    ])
    const replies = new Map(originals.map(item => [item._id, item]))
    const files = new Map(assets.map(item => [item._id, item]))
    return messages.map(message => {
      const original = replies.get(message.replyTo)
      const asset = files.get(message.attachmentId)
      return {
        id: message._id, chatId: message.chatId, authorId: message.authorId, createdAt: message.createdAt,
        text: message.deletedAt ? '' : message.text, edited: Boolean(message.editedAt), deleted: Boolean(message.deletedAt),
        reactions: message.deletedAt ? {} : (message.reactions || {}), attachment: asset ? mediaView(asset) : null,
        reply: original && { id: original._id, authorId: original.authorId, text: original.deletedAt ? 'Message deleted' : original.text || 'Attachment' },
      }
    })
  }
  async function send(chatId, user, body = {}) {
    const chat = await requireChat(chatId, user._id)
    if (!await canDirect(chat, user)) throw failure(403, 'Messaging is unavailable in this conversation.')
    const _id = typeof body.id === 'string' && idShape.test(body.id) ? body.id : randomUUID()
    const text = value(body.text, 4000)
    const attachmentId = value(body.attachmentId, 64)
    const replyTo = value(body.replyTo, 64)
    if (!text && !attachmentId) throw failure(400, 'Enter a message or attach a file.')
    const previous = await db.messages.findOne({ _id, chatId, authorId: user._id })
    if (previous) return (await messageViews([previous]))[0]
    if (attachmentId && !await db.media.findOne({ _id: attachmentId, ownerId: user._id, purpose: 'attachment' })) throw failure(404, 'Attachment not found.')
    if (replyTo && !await db.messages.findOne({ _id: replyTo, chatId })) throw failure(404, 'The message you’re replying to could not be found.')
    const message = { _id, chatId, authorId: user._id, text, createdAt: new Date(), reactions: {}, ...(attachmentId && { attachmentId }), ...(replyTo && { replyTo }) }
    try { await db.messages.insertOne(message) } catch (error) {
      if (error.code !== 11000) throw error
      const retry = await db.messages.findOne({ _id, chatId, authorId: user._id })
      if (!retry) throw failure(409, 'This message could not be sent. Try again.')
      return (await messageViews([retry]))[0]
    }
    await db.chats.updateOne({ _id: chatId }, { $max: { updatedAt: message.createdAt } })
    const [item] = await messageViews([message])
    const current = await db.chats.findOne({ _id: chatId })
    toMembers(current, 'message:new', item)
    return item
  }
  app.get('/api/users', requireUser, async (req, res) => {
    const query = value(req.query.q, 80)
    const criterion = { scope: req.user.scope, _id: { $nin: [req.user._id, ...(req.user.blocked || [])] }, blocked: { $ne: req.user._id }, 'settings.discoverable': { $ne: false } }
    if (query) criterion.name = literal(query)
    const people = await db.users.find(criterion).sort({ name: 1 }).limit(30).toArray()
    const onlineIds = await online(people.map(person => person._id))
    res.json(people.map(person => ({ ...publicUser(person), online: onlineIds.has(person._id), inviteOnly: Boolean(person.settings?.inviteOnly) })))
  })
  app.patch('/api/profile', requireUser, async (req, res) => {
    const update = {}
    if (req.body?.name !== undefined) {
      update.name = value(req.body.name, 60)
      if (!update.name) throw failure(400, 'A display name is required.')
    }
    if (req.body?.bio !== undefined) update.bio = value(req.body.bio, 140)
    if (['light', 'dark'].includes(req.body?.theme)) update['settings.theme'] = req.body.theme
    for (const key of ['notifications', 'discoverable', 'inviteOnly']) {
      if (typeof req.body?.[key] === 'boolean') update['settings.' + key] = req.body[key]
    }
    if (typeof req.body?.avatarId === 'string') {
      const avatar = await db.media.findOne({ _id: req.body.avatarId, ownerId: req.user._id, purpose: 'avatar' })
      if (!avatar) throw failure(404, 'Profile picture not found.')
      update.avatar = '/api/avatars/' + avatar._id
    }
    if (Object.keys(update).length) await db.users.updateOne({ _id: req.user._id }, { $set: update })
    const user = await db.users.findOne({ _id: req.user._id })
    if (update.name !== undefined || update.bio !== undefined || update.avatar !== undefined) {
      for (const chat of await db.chats.find({ members: user._id }).toArray()) toMembers(chat, 'chat:changed', { id: chat._id })
    }
    res.json(privateUser(user))
  })
  app.patch('/api/users/:id/block', requireUser, async (req, res) => {
    if (req.params.id === req.user._id) throw failure(400, 'You cannot block your own account.')
    const peer = await db.users.findOne({ _id: req.params.id, scope: req.user.scope })
    if (!peer) throw failure(404, 'User not found.')
    const operation = req.body?.blocked === true ? '$addToSet' : '$pull'
    const user = await db.users.findOneAndUpdate({ _id: req.user._id }, { [operation]: { blocked: peer._id } }, { returnDocument: 'after' })
    res.json(privateUser(user))
  })
  app.get('/api/chats', requireUser, async (req, res) => {
    const chats = await db.chats.find({ members: req.user._id }).sort({ updatedAt: -1 }).toArray()
    res.json(await Promise.all(chats.map(chat => chatView(chat, req.user._id))))
  })
  app.post('/api/invites', requireUser, safetyLimit, async (req, res) => {
    if (req.user.scope !== 'public') throw failure(403, 'Use a regular account to create a chat invite.')
    const invite = randomBytes(32).toString('base64url')
    await db.tokens.insertOne({ _id: inviteKey(invite), type: 'chat-invite', userId: req.user._id, expiresAt: new Date(Date.now() + 86_400_000) })
    res.status(201).json({ invite })
  })
  app.post('/api/invites/accept', requireUser, safetyLimit, async (req, res) => {
    const code = value(req.body?.invite, 64)
    if (!/^[a-z\d_-]{43}$/i.test(code) || req.user.scope !== 'public') throw failure(400, 'Sign in with a regular account to use this chat invite.')
    const filter = { _id: inviteKey(code), type: 'chat-invite', expiresAt: { $gt: new Date() }, $or: [{ redeemedBy: { $exists: false } }, { redeemedBy: req.user._id }] }
    const invite = await db.tokens.findOne(filter)
    if (!invite) throw failure(404, 'This invite expired or was used by someone else.')
    if (invite.userId === req.user._id) throw failure(400, 'Share this invite with another person.')
    const peer = await db.users.findOne({ _id: invite.userId, scope: 'public' })
    if (!peer || !await canDirect({ type: 'direct', members: [req.user._id, peer._id] }, req.user)) throw failure(403, 'This invite is unavailable.')
    const claimed = await db.tokens.updateOne(filter, { $set: { redeemedBy: req.user._id } })
    if (!claimed.matchedCount) throw failure(409, 'This invite was used by someone else.')
    const { chat, created } = await createDirect(req.user, peer, true)
    res.status(created ? 201 : 200).json(await chatView(chat, req.user._id))
  })
  app.post('/api/chats', requireUser, async (req, res) => {
    const group = req.body?.type === 'group'
    const members = [...new Set(Array.isArray(req.body?.members) ? req.body.members.filter(id => typeof id === 'string' && id !== req.user._id).slice(0, 39) : [])]
    const name = value(req.body?.name, 70)
    if (!members.length || (!group && members.length !== 1) || (group && !name)) throw failure(400, 'Choose participants and enter a name for a group.')
    const people = await db.users.find({ _id: { $in: members }, scope: req.user.scope }).toArray()
    if (people.length !== members.length) throw failure(404, 'A selected participant could not be found.')
    if (!group) {
      const { chat, created } = await createDirect(req.user, people[0])
      return res.status(created ? 201 : 200).json(await chatView(chat, req.user._id))
    }
    if (!(await Promise.all(people.map(person => canAddToGroup(req.user, person)))).every(Boolean)) throw failure(403, 'A selected person restricts new group conversations.')
    const chat = {
      _id: randomUUID(), type: 'group', name, description: value(req.body?.description, 180), icon: 'group',
      members: [req.user._id, ...members], admins: [req.user._id], prefs: {}, reads: {}, updatedAt: new Date(),
    }
    await db.chats.insertOne(chat)
    toMembers(chat, 'chat:changed', { id: chat._id })
    res.status(201).json(await chatView(chat, req.user._id))
  })
  app.patch('/api/chats/:id/preferences', requireUser, async (req, res) => {
    const chat = await requireChat(req.params.id, req.user._id)
    const prefs = {}
    for (const key of ['pinned', 'archived', 'muted']) if (typeof req.body?.[key] === 'boolean') prefs[key] = req.body[key]
    if (chatThemes.includes(req.body?.theme)) prefs.theme = req.body.theme
    const prefix = 'prefs.' + req.user._id + '.'
    if (Object.keys(prefs).length) await db.chats.updateOne({ _id: chat._id, members: req.user._id }, { $set: Object.fromEntries(Object.entries(prefs).map(([key, val]) => [prefix + key, val])) })
    io.to(room(req.user._id)).emit('chat:changed', { id: chat._id })
    res.json(await chatView(await requireChat(chat._id, req.user._id), req.user._id))
  })
  app.patch('/api/chats/:id/group', requireUser, async (req, res) => {
    const chat = await requireChat(req.params.id, req.user._id)
    if (chat.type !== 'group' || !chat.admins.includes(req.user._id)) throw failure(403, 'Only group admins can make these changes.')
    const set = {}
    if (req.body?.name !== undefined) {
      set.name = value(req.body.name, 70)
      if (!set.name) throw failure(400, 'The group needs a name.')
    }
    if (req.body?.description !== undefined) set.description = value(req.body.description, 180)
    const participantId = value(req.body?.participantId, 64)
    if (participantId) {
      if (req.body.action === 'add') {
        if (chat.members.length >= 40) throw failure(400, 'This group already has 40 participants.')
        const person = await db.users.findOne({ _id: participantId, scope: req.user.scope })
        if (!person) throw failure(404, 'Participant not found.')
        if (!await canAddToGroup(req.user, person)) throw failure(403, 'This person restricts new group conversations.')
        set.members = [...new Set([...chat.members, participantId])]
      } else {
        if (!chat.members.includes(participantId)) throw failure(404, 'Participant not found.')
        if (req.body.action === 'remove') set.members = chat.members.filter(id => id !== participantId)
        if (['remove', 'demote'].includes(req.body.action)) set.admins = chat.admins.filter(id => id !== participantId)
        if (req.body.action === 'promote') set.admins = [...new Set([...chat.admins, participantId])]
        if (set.admins?.length === 0) throw failure(400, 'Keep at least one group admin.')
      }
    }
    if (!Object.keys(set).length) throw failure(400, 'No group changes were provided.')
    const updated = await db.chats.findOneAndUpdate({ _id: chat._id, members: chat.members, admins: chat.admins }, { $set: set }, { returnDocument: 'after' })
    if (!updated) throw failure(409, 'The group changed. Refresh and try again.')
    toMembers({ members: [...new Set([...chat.members, ...updated.members])] }, 'chat:changed', { id: chat._id })
    res.json(updated.members.includes(req.user._id) ? await chatView(updated, req.user._id) : null)
  })
  app.get('/api/chats/:id/messages', requireUser, async (req, res) => {
    const chat = await requireChat(req.params.id, req.user._id)
    const filter = { chatId: chat._id }
    const query = value(req.query.q, 100)
    if (query) Object.assign(filter, active, { text: literal(query) })
    const before = value(req.query.before, 100)
    if (before) {
      const [date, id] = before.split('|')
      const timestamp = new Date(date)
      if (!Number.isFinite(+timestamp) || !idShape.test(id)) throw failure(400, 'Invalid message cursor.')
      filter.$or = [{ createdAt: { $lt: timestamp } }, { createdAt: timestamp, _id: { $lt: id } }]
    }
    const rows = await db.messages.find(filter).sort(order).limit(51).toArray()
    const more = rows.length > 50
    const messages = rows.slice(0, 50).reverse()
    res.json({ messages: await messageViews(messages), before: more ? messages[0].createdAt.toISOString() + '|' + messages[0]._id : null })
  })
  app.post('/api/chats/:id/messages', requireUser, sendLimit, async (req, res) => res.status(201).json(await send(req.params.id, req.user, req.body)))
  app.post('/api/chats/:id/messages/:message/report', requireUser, safetyLimit, async (req, res) => {
    const chat = await requireChat(req.params.id, req.user._id)
    const message = await db.messages.findOne({ _id: req.params.message, chatId: chat._id, ...active })
    if (!message || message.authorId === req.user._id) throw failure(404, 'This message cannot be reported.')
    const reason = value(req.body?.reason, 40)
    if (!['spam', 'harassment', 'threat', 'other'].includes(reason)) throw failure(400, 'Choose a reason for reporting this message.')
    const _id = message._id + ':' + req.user._id
    await db.reports.updateOne({ _id }, { $setOnInsert: {
      chatId: chat._id, messageId: message._id, authorId: message.authorId, reporterId: req.user._id,
      reason, notes: value(req.body?.notes, 500), text: message.text, attachmentId: message.attachmentId || null,
      scope: req.user.scope, status: 'pending', createdAt: new Date(),
    } }, { upsert: true })
    res.sendStatus(204)
  })
  app.post('/api/chats/:id/read', requireUser, async (req, res) => {
    const chat = await requireChat(req.params.id, req.user._id)
    const message = await db.messages.findOne({ _id: value(req.body?.id, 80), chatId: chat._id })
    if (!message) throw failure(404, 'Message not found.')
    const result = await db.chats.updateOne({ _id: chat._id, members: req.user._id }, { $max: { ['reads.' + req.user._id]: message.createdAt } })
    if (result.modifiedCount) toMembers(chat, 'chat:read', { id: chat._id, userId: req.user._id, at: message.createdAt })
    res.sendStatus(204)
  })
  app.patch('/api/chats/:id/messages/:message', requireUser, async (req, res) => {
    const chat = await requireChat(req.params.id, req.user._id)
    const filter = { _id: req.params.message, chatId: chat._id, ...active }
    let updated
    if (req.body?.reaction !== undefined) {
      const emoji = req.body.reaction
      if (!emojis.includes(emoji)) throw failure(400, 'Choose an available emoji.')
      const key = 'reactions.' + emoji
      const change = db.supportsArrayToggle ? { $toggleArrayMember: { [key]: req.user._id } } : [{ $set: { [key]: {
        $cond: [
          { $in: [req.user._id, { $ifNull: ['$' + key, []] }] },
          { $setDifference: ['$' + key, [req.user._id]] },
          { $concatArrays: [{ $ifNull: ['$' + key, []] }, [req.user._id]] },
        ],
      } } }]
      updated = await db.messages.findOneAndUpdate(filter, change, { returnDocument: 'after' })
    } else {
      const text = value(req.body?.text, 4000)
      if (!text && !req.body?.delete) throw failure(400, 'A message cannot be empty.')
      const set = req.body?.delete === true ? { deletedAt: new Date(), text: '', reactions: {} } : { text, editedAt: new Date() }
      updated = await db.messages.findOneAndUpdate({ ...filter, authorId: req.user._id }, { $set: set }, { returnDocument: 'after' })
    }
    if (!updated) throw failure(404, 'Message not found or you don’t have permission to change it.')
    const [item] = await messageViews([updated])
    toMembers(await db.chats.findOne({ _id: chat._id }), 'message:update', item)
    res.json(item)
  })
  app.post('/api/media', requireUser, uploadLimit, upload, async (req, res) => {
    if (req.user.template) throw failure(403, 'Uploads are unavailable for this profile.')
    res.status(201).json(mediaView(await media.store(req.user._id, req.file, req.body?.purpose === 'avatar' ? 'avatar' : 'attachment')))
  })
  async function sendAsset(res, asset, download) {
    const buffer = await media.bytes(asset)
    res.set({ 'Cache-Control': 'private, no-store', 'Content-Type': asset.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" })
    if (download || !/^(image|audio)\//.test(asset.mime)) res.attachment(asset.name).type(asset.mime)
    res.send(buffer)
  }
  app.get('/api/media/:id', requireUser, async (req, res) => {
    const asset = await db.media.findOne({ _id: req.params.id })
    if (!asset) throw failure(404, 'Attachment not found.')
    if (asset.ownerId !== req.user._id) {
      const chatIds = await db.messages.distinct('chatId', { attachmentId: asset._id, ...active })
      if (!await db.chats.findOne({ _id: { $in: chatIds }, members: req.user._id })) throw failure(404, 'Attachment not found.')
    }
    await sendAsset(res, asset, req.query.download === '1')
  })
  app.get('/api/avatars/:id', async (req, res) => {
    const asset = await db.media.findOne({ _id: req.params.id, purpose: 'avatar' })
    if (!asset || !await db.users.findOne({ _id: asset.ownerId, avatar: '/api/avatars/' + asset._id })) throw failure(404, 'Profile picture not found.')
    await sendAsset(res, asset, false)
  })
  async function publishPresence(userId, status) {
    const groups = await db.chats.find({ members: userId }, { projection: { members: 1 } }).toArray()
    const ids = [...new Set(groups.flatMap(chat => chat.members))]
    if (ids.length) io.to(ids.map(room)).emit('presence', { userId, online: status })
  }
  const typing = async (socket, user, data) => {
    const chat = await requireChat(value(data?.chatId, 120), user._id)
    if (!await canDirect(chat, user)) return
    socket.to(chat.members.map(room)).emit('chat:typing', { id: chat._id, userId: user._id, active: data.active === true })
  }
  return { requireChat, send, typing, publishPresence }
}
