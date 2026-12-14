import { seedCoreDemo, type ApiRequest } from '../src/seed-core-demo.js'

if (process.env.APP_ENV !== 'development') {
  throw new Error('測試資料只允許寫入本機開發環境')
}
const token = process.env.DEV_API_TOKEN ?? ''
if (token.length < 24) throw new Error('缺少本機開發權杖')
const port = Number(process.env.PORT ?? 5187)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('本機連接埠無效')

const request: ApiRequest = async (method, path, body) => {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  })
  const result = await response.json() as { error?: string }
  if (!response.ok) throw new Error(`${method} ${path}: ${result.error ?? response.status}`)
  return result as never
}

const created = await seedCoreDemo(request)
console.log('已建立測試資料：', created)
console.log('重新執行只補缺少的測試資料，不會更新或刪除既有紀錄。')
