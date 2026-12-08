import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
const child = spawnSync(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'build'], {
  stdio: 'inherit',
  env: { ...process.env, VITE_CONNECTAI_VERCEL: 'true', VITE_API_ORIGIN: '' },
})
if (child.error) throw child.error
process.exitCode = child.status ?? 1
