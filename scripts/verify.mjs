import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const root = new URL('../', import.meta.url)
const { engines } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const pnpm = process.env.npm_execpath
if (!pnpm || process.versions.node !== engines.node ||
    spawnSync(process.execPath, [pnpm, '--version'], { encoding: 'utf8' }).stdout?.trim() !== engines.pnpm) {
  throw new Error(`請使用 Node ${engines.node} 與 pnpm ${engines.pnpm} 執行 pnpm verify`)
}
for (const [dir, tasks] of [
  ['backend', ['typecheck', 'test', 'build']],
  ['hr-art-prototype', ['typecheck', 'test:hr', 'test:contract', 'build']]
]) {
  for (const task of tasks) {
    const result = spawnSync(process.execPath, [pnpm, 'run', task], {
      cwd: new URL(dir + '/', root), stdio: 'inherit'
    })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
}
