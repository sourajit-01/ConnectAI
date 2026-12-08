import pg from 'pg'

export async function temporaryPostgres(base, dbName) {
  const admin = new URL(base)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(admin.hostname) || !/^connectai_(runtime_)?test_[a-f0-9]{32}$/.test(dbName)) {
    throw new Error('PostgreSQL integration tests require a local disposable server.')
  }
  const connection = new pg.Client({ connectionString: admin.href })
  await connection.connect()
  await connection.query('CREATE DATABASE ' + dbName + " TEMPLATE template0 ENCODING 'UTF8'")
  const app = new URL(admin)
  app.pathname = '/' + dbName
  return {
    uri: app.href,
    async drop() {
      try { await connection.query('DROP DATABASE ' + dbName + ' WITH (FORCE)') }
      finally { await connection.end() }
    },
  }
}
