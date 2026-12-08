import pg from 'pg'
import { isDeepStrictEqual } from 'node:util'

const kinds = ['users', 'chats', 'messages', 'media', 'tokens', 'assistant', 'reports', 'socketPresence']
const tables = Object.fromEntries(kinds.map(k => [k, 'connectai_' + k.toLowerCase()]))
const dateKeys = new Set(['createdAt', 'updatedAt', 'deletedAt', 'editedAt', 'expiresAt'])
const revive = (value, key) => {
  if (value == null || typeof value !== 'object') {
    if (typeof value === 'string' && dateKeys.has(key)) return new Date(value)
    return value
  }
  if (Array.isArray(value)) return value.map(x => revive(x))
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, key === 'reads' && typeof v === 'string' ? new Date(v) : revive(v, k)]))
}
const parts = key => key.split('.')
function field(key, text = false) {
  if (key === '_id' && text) return 'id'
  const path = parts(key).map(p => "'" + p.replaceAll("'", "''") + "'").join(',')
  return '(doc ' + (text ? '#>>' : '#>') + ' ARRAY[' + path + '])'
}

function statement(filter) {
  const args = []
  const param = value => { args.push(value); return '$' + args.length }
  const json = value => param(JSON.stringify(value)) + '::jsonb'
  const same = (key, value) => {
    if (key === '_id' && typeof value === 'string') return 'id = ' + param(value)
    const f = field(key)
    const p = json(value)
    return '(COALESCE(' + f + ' = ' + p + ', FALSE)' +
      (!Array.isArray(value) && value !== null
        ? ' OR COALESCE(jsonb_typeof(' + f + ") = 'array' AND " + f + ' @> jsonb_build_array(' + p + '), FALSE)' : '') + ')'
  }
  function where(conditions) {
    return Object.entries(conditions).map(([key, value]) => {
      if (key === '$or') return '(' + (value.map(where).map(s => '(' + s + ')').join(' OR ') || 'FALSE') + ')'
      if (value instanceof RegExp) return field(key, true) + (value.ignoreCase ? ' ~* ' : ' ~ ') + param(value.source)
      if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
        return Object.entries(value).map(([op, v]) => {
          const f = field(key)
          switch (op) {
            case '$exists': return f + (v ? ' IS NOT NULL' : ' IS NULL')
            case '$ne': return 'NOT (' + same(key, v) + ')'
            case '$in': case '$nin': return (op === '$nin' ? 'NOT ' : '') + '(' + (v.map(x => same(key, x)).join(' OR ') || 'FALSE') + ')'
            case '$all': return 'COALESCE(' + f + ' @> ' + json(v) + ', FALSE)'
            case '$gt': return field(key, true) + ' > ' + param(v instanceof Date ? v.toISOString() : v)
            case '$lt': return field(key, true) + ' < ' + param(v instanceof Date ? v.toISOString() : v)
            default: throw new Error('Unsupported document filter')
          }
        }).join(' AND ') || 'TRUE'
      }
      return same(key, value)
    }).join(' AND ') || 'TRUE'
  }
  return { clause: where(filter), args, param }
}

const get = (doc, path) => parts(path).reduce((o, k) => o?.[k], doc)
function set(doc, path, value) {
  const keys = parts(path)
  const last = keys.pop()
  for (const key of keys) {
    if (!Object.hasOwn(doc, key)) Object.defineProperty(doc, key, { value: {}, writable: true, enumerable: true, configurable: true })
    doc = doc[key]
  }
  Object.defineProperty(doc, last, { value, writable: true, enumerable: true, configurable: true })
}
function edit(doc, update) {
  const next = structuredClone(doc)
  for (const [op, patch] of Object.entries(update)) for (const [key, value] of Object.entries(patch)) {
    const current = get(next, key)
    switch (op) {
      case '$setOnInsert': break
      case '$set': set(next, key, value); break
      case '$max': if (current === undefined || current < value) set(next, key, value); break
      case '$addToSet': set(next, key, current?.includes(value) ? current : [...(current || []), value]); break
      case '$pull': set(next, key, (current || []).filter(item => item !== value)); break
      case '$toggleArrayMember': set(next, key, current?.includes(value) ? current.filter(item => item !== value) : [...(current || []), value]); break
      default: throw new Error('Unsupported document update')
    }
  }
  return next
}
function duplicate(error) {
  if (error.code === '23505') return Object.assign(new Error('A record with this key already exists.'), { code: 11000, cause: error })
  return error
}

function collection(pool, table) {
  function find(filter, options = {}) {
    let sort = options.sort || {}, max = options.limit
    return {
      sort(value) { sort = value; return this },
      limit(value) { max = value; return this },
      async toArray() {
        const { clause, args, param } = statement(filter)
        const order = Object.entries(sort).map(([k, v]) => field(k, true) + ' COLLATE "C" ' + (v === -1 ? 'DESC NULLS LAST' : 'ASC NULLS FIRST')).join(', ')
        const rows = (await pool.query('SELECT doc FROM ' + table + ' WHERE ' + clause + (order ? ' ORDER BY ' + order : '') + (max ? ' LIMIT ' + param(max) : ''), args)).rows
        return rows.map(({ doc }) => {
          if (options.projection) return revive(Object.fromEntries(Object.entries(doc).filter(([k]) => k === '_id' || options.projection[k])))
          return revive(doc)
        })
      },
    }
  }
  async function insertMany(docs) {
    if (!docs.length) return
    const args = docs.flatMap(d => [d._id, JSON.stringify(d)])
    const values = docs.map((_, i) => '($' + (i * 2 + 1) + ', $' + (i * 2 + 2) + '::jsonb)').join(', ')
    try { await pool.query('INSERT INTO ' + table + ' (id, doc) VALUES ' + values, args) }
    catch (error) { throw duplicate(error) }
  }
  async function change(filter, update, { upsert = false } = {}) {
    for (let tries = 0; tries < 8; tries++) {
      const { clause, args } = statement(filter)
      const row = (await pool.query('SELECT id, doc FROM ' + table + ' WHERE ' + clause + ' LIMIT 1', args)).rows[0]
      if (!row) {
        if (!upsert || typeof filter._id !== 'string') return { doc: null, matchedCount: 0, modifiedCount: 0 }
        const input = Object.fromEntries(Object.entries(filter).filter(([k, v]) => !k.startsWith('$') && (typeof v !== 'object' || v instanceof Date)))
        const doc = edit({ ...input, ...update.$setOnInsert }, update)
        const inserted = await pool.query('INSERT INTO ' + table + ' (id, doc) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO NOTHING', [doc._id, JSON.stringify(doc)])
        if (inserted.rowCount) return { doc, matchedCount: 0, modifiedCount: 0, upsertedCount: 1 }
        continue
      }
      const orig = revive(row.doc)
      const doc = edit(orig, update)
      if (isDeepStrictEqual(orig, doc)) return { doc: orig, matchedCount: 1, modifiedCount: 0 }
      try {
        const changed = await pool.query('UPDATE ' + table + ' SET doc = $1::jsonb WHERE id = $2 AND doc = $3::jsonb', [JSON.stringify(doc), row.id, JSON.stringify(row.doc)])
        if (changed.rowCount) return { doc, matchedCount: 1, modifiedCount: 1 }
      } catch (error) { throw duplicate(error) }
    }
    throw Object.assign(new Error('This record changed. Please retry.'), { status: 409 })
  }
  async function remove(filter, many) {
    const { clause, args } = statement(filter)
    const target = many ? clause : 'id IN (SELECT id FROM ' + table + ' WHERE ' + clause + ' LIMIT 1)'
    // Recheck the filter to prevent removing a row changed while the subselect waited.
    const result = await pool.query('DELETE FROM ' + table + ' WHERE (' + target + ') AND (' + clause + ') RETURNING doc', args)
    return { deletedCount: result.rowCount, doc: revive(result.rows[0]?.doc) }
  }
  return {
    find, insertMany, async insertOne(doc) { await insertMany([doc]); return { insertedId: doc._id } },
    async findOne(filter, options) { return (await find(filter, options).limit(1).toArray())[0] ?? null },
    async countDocuments(filter) {
      const { clause, args } = statement(filter)
      return Number((await pool.query('SELECT count(*) FROM ' + table + ' WHERE ' + clause, args)).rows[0].count)
    },
    async distinct(key, filter) {
      const { clause, args } = statement(filter)
      const f = field(key)
      return (await pool.query('SELECT DISTINCT ' + f + ' AS value FROM ' + table + ' WHERE (' + clause + ') AND ' + f + ' IS NOT NULL', args)).rows.map(row => row.value)
    },
    updateOne: change,
    async findOneAndUpdate(filter, update, options) { return (await change(filter, update, options)).doc },
    async findOneAndDelete(filter) { return (await remove(filter, false)).doc ?? null },
    deleteOne: filter => remove(filter, false),
    deleteMany: filter => remove(filter, true),
  }
}

export async function openPostgres(connectionString) {
  const pool = new pg.Pool({ connectionString, max: 3, connectionTimeoutMillis: 8_000, idleTimeoutMillis: 20_000, allowExitOnIdle: true })
  pool.on('error', error => console.error('ConnectAI database connection closed:', error.code || error.name))
  const client = await pool.connect().catch(async error => { await pool.end(); throw error })
  try {
    await client.query('BEGIN')
    await client.query("SELECT pg_advisory_xact_lock(hashtext('connectai/schema/v1'))")
    for (const name of Object.values(tables)) await client.query('CREATE TABLE IF NOT EXISTS ' + name + ' (id text PRIMARY KEY, doc jsonb NOT NULL)')
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS connectai_user_email ON connectai_users ((doc->>'email')) WHERE doc ? 'email';
      CREATE INDEX IF NOT EXISTS connectai_chat_members ON connectai_chats USING gin ((doc->'members'));
      CREATE INDEX IF NOT EXISTS connectai_message_history ON connectai_messages ((doc->>'chatId'), (doc->>'createdAt') DESC, id DESC);
      CREATE INDEX IF NOT EXISTS connectai_message_attachment ON connectai_messages ((doc->>'attachmentId'));
      CREATE INDEX IF NOT EXISTS connectai_presence_expiry ON connectai_socketpresence ((doc->>'expiresAt'));
      CREATE INDEX IF NOT EXISTS connectai_tokens_expiry ON connectai_tokens ((doc->>'expiresAt'));
      CREATE TABLE IF NOT EXISTS connectai_socket_packets (id bigserial PRIMARY KEY, created_at timestamptz DEFAULT NOW(), payload bytea);
    `)
    for (const k of ['tokens', 'socketPresence']) await client.query('DELETE FROM ' + tables[k] + " WHERE doc->>'expiresAt' < $1", [new Date().toISOString()])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    client.release()
    await pool.end()
    throw error
  }
  client.release()
  return {
    ...Object.fromEntries(kinds.map(k => [k, collection(pool, tables[k])])),
    supportsArrayToggle: true,
    ping: () => pool.query('SELECT 1'),
    close: () => pool.end(),
  }
}
