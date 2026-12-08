import { MongoClient } from 'mongodb'

export async function openDatabase(uri, name) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 })
  try {
    await client.connect()
    const db = client.db(name)
    const users = db.collection('users')
    const chats = db.collection('chats')
    const messages = db.collection('messages')
    const media = db.collection('media')
    const tokens = db.collection('tokens')
    const assistant = db.collection('assistant')
    const reports = db.collection('messageReports')
    await Promise.all([
      users.createIndex({ email: 1 }, { unique: true, sparse: true }),
      users.createIndex({ scope: 1, name: 1 }),
      chats.createIndex({ members: 1, updatedAt: -1 }),
      messages.createIndex({ chatId: 1, createdAt: -1, _id: -1 }),
      messages.createIndex({ attachmentId: 1 }, { sparse: true }),
      tokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      assistant.createIndex({ userId: 1, createdAt: -1 }),
      reports.createIndex({ status: 1, createdAt: 1 }),
    ])
    return {
      users, chats, messages, media, tokens, assistant, reports,
      socketEvents: db.collection('socketEvents'), socketPresence: db.collection('socketPresence'),
      hello: () => db.command({ hello: 1 }),
      ping: () => db.command({ ping: 1, maxTimeMS: 1000 }),
      close: () => client.close(),
    }
  } catch (error) {
    await client.close()
    throw error
  }
}
