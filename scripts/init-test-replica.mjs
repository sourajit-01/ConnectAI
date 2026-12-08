import { MongoClient } from 'mongodb'
const address = process.argv[2]
if (!/^127\.0\.0\.1:\d+$/.test(address || '')) throw new Error('Local replica address required')
const client = new MongoClient('mongodb://' + address + '/?directConnection=true')
await client.connect()
try {
  const admin = client.db('admin')
  try {
    await admin.command({ replSetInitiate: { _id: 'connectai-test', members: [{ _id: 0, host: address }] } })
  } catch (error) { if (error.codeName !== 'AlreadyInitialized') throw error }
  for (let i = 0; i < 50; i++) {
    if ((await admin.command({ hello: 1 })).isWritablePrimary) break
    await new Promise(resolve => setTimeout(resolve, 200))
    if (i === 49) throw new Error('Test replica did not become primary')
  }
} finally { await client.close() }
