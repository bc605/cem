import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { seed } from '../src/mock/hr.ts'
import { approve, closeAttendance, snapshot } from '../src/api/hr/domain.ts'
const { chromium } = createRequire(import.meta.url)(process.env.HR_PLAYWRIGHT_PATH)
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  timezoneId: 'America/Los_Angeles'
})
const page = await context.newPage(),
  errors = [],
  results = []
page.on('pageerror', (e) => errors.push(e.message))
const key = 'sys-v3.0.2-hrStore'
const state = async () => {
  await page.evaluate(() => new Promise(requestAnimationFrame))
  return JSON.parse(await page.evaluate((k) => localStorage.getItem(k), key)).state
}
const record = (name) => {
  results.push({ name, result: 'PASS' })
  console.log('PASS', name)
}
const text = async (value) => page.getByText(value, { exact: false }).first().waitFor()
const navigate = async (path, title) => {
  await page.goto('http://127.0.0.1:5186/#/hr/' + path)
  await page.getByRole('heading', { name: title, exact: true }).waitFor()
}
const choose = async (label, name) => {
  const box = page.getByRole('combobox', { name: label, exact: true })
  await box.press('ArrowDown')
  const option = page.getByRole('option', { name, exact: true })
  if ((await option.getAttribute('aria-selected')) !== 'true') await option.click()
  await box.press('Escape')
}
const confirm = async (label, button) => {
  const dialog = page.getByLabel(label, { exact: true })
  await dialog.getByRole('button', { name: button, exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}
const shot = async (name) => {
  await page.locator('.el-message').last().waitFor({ state: 'hidden' })
  await page.screenshot({ path: 'outputs/iteration4-' + name + '.png' })
}
const expected = async (from, to = from) => {
  await navigate('workdays', '值班管理')
  await page.getByRole('tab', { name: '應出勤日', exact: true }).click()
  await choose('選取個別員工', '陳品妤（A0007）')
  await page.getByLabel('起始工作日期', { exact: true }).fill(from)
  await page.getByLabel('結束工作日期', { exact: true }).fill(to)
  await page.getByRole('button', { name: '預覽應出勤日', exact: true }).click()
}
const saveExpected = async () => {
  await page.getByRole('button', { name: '確認此批工作日', exact: true }).click()
  await confirm('確認產生應出勤日', '確認保存工作日')
}
async function createGroup(code, name, calendar) {
  await navigate('settings', '共用設定')
  await page.getByRole('button', { name: '建立群組草稿', exact: true }).click()
  await page.getByLabel('代碼（英數、底線、連字號）', { exact: true }).fill(code)
  await page.getByLabel('群組名稱', { exact: true }).fill(name)
  await choose('公司行事曆版本（固定工作日需指定）', calendar + ' · v1')
  await choose('主要值班版本', 'WD瀏覽器時間 · v1')
  await choose('允許辦公地點版本', '台北總公司 · v1')
  await choose('允許打卡方式版本', 'Wi-Fi 驗證 · v1')
  await choose('打卡規則版本', '舊資料打卡規則（待補齊） · v1')
  await page.getByRole('button', { name: '儲存群組草稿', exact: true }).click()
  await page.getByRole('button', { name: '檢查並發布', exact: true }).click()
  await confirm('檢查並發布群組', '確認發布')
}
async function assignGroup(code, name, from) {
  await navigate('employees', '人員管理')
  await page.getByRole('button', { name: '檢視與套用', exact: true }).first().click()
  await choose('出勤設定群組版本', `${code} · v1 · ${name} · 有效`)
  await page.getByRole('radio', { name: '接續換版', exact: true }).press('Space')
  await page.getByLabel('指派生效日', { exact: true }).fill(from)
  await page.getByLabel('換版原因（必填）', { exact: true }).fill('第四輪預覽來源換版')
  await page.getByRole('button', { name: '檢查並保存個別指派', exact: true }).click()
  await confirm('確認個別群組指派', '確認保存指派')
  await page
    .getByLabel('個人人事設定 · 陳品妤', { exact: true })
    .getByRole('button', { name: '取消', exact: true })
    .click()
  await page.getByLabel('個人人事設定 · 陳品妤', { exact: true }).waitFor({ state: 'hidden' })
}
try {
  await page.goto('http://127.0.0.1:5186/')
  await page.getByPlaceholder('请输入账号').fill('Super')
  await page.getByPlaceholder('请输入密码').fill('123456')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await page.getByRole('heading', { name: '人事儀表板', exact: true }).waitFor()
  const old = seed()
  old.schemaVersion = 3
  delete old.expectedWorkdays
  delete old.workdayRevisions
  delete old.workdayClosedPeriods
  approve(old, 'C1')
  approve(old, 'C2')
  closeAttendance(old)
  snapshot(old)
  old.schedule.push({
    employee: 'A0012',
    date: '2026-09-08',
    shift: 'S2',
    name: '既有正式班表',
    status: '已發布'
  })
  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
    key,
    value: JSON.stringify({ state: old })
  })
  await page.reload()
  await page.getByRole('combobox', { name: '模擬檢視角色', exact: true }).waitFor()
  await expected('2026-10-01')
  await text('缺結構化時間')
  assert.equal((await state()).schemaVersion, 4)
  assert.deepEqual((await state()).payroll, old.payroll)
  record('WD-06 v3→v4實際重載保存，舊摘要不猜工時、缺時間明確錯誤，既有快照保留')
  await page.getByRole('tab', { name: '值班時間', exact: true }).click()
  await page.getByRole('button', { name: '新增時間版本', exact: true }).click()
  await page.getByLabel('時間版本名稱', { exact: true }).fill('WD瀏覽器時間')
  await page.getByLabel('規則摘要', { exact: true }).fill('09至18、午休一小時；示範非政策')
  await page.getByRole('button', { name: '填入 09–18 示範時間', exact: true }).click()
  await page.getByLabel('下班時間', { exact: true }).fill('08:00')
  const invalidBefore = await state()
  await page.getByRole('button', { name: '檢查並發布時間版本', exact: true }).click()
  await text('結束瞬間必須晚於')
  assert.deepEqual(await state(), invalidBefore)
  await page.getByLabel('下班時間', { exact: true }).fill('18:00')
  await page.getByRole('tab', { name: '固定工作日規則', exact: true }).click()
  await page.getByLabel('依公司行事曆休假', { exact: true }).press('Space')
  await page.getByRole('button', { name: '檢查並發布時間版本', exact: true }).click()
  await confirm('確認發布值班時間', '確認發布時間')
  await page.getByRole('tab', { name: '公司行事曆', exact: true }).click()
  await page.getByRole('button', { name: '新增行事曆版本', exact: true }).click()
  await page.getByLabel('行事曆名稱', { exact: true }).fill('WD瀏覽器行事曆')
  await page.getByRole('button', { name: '新增日期例外', exact: true }).click()
  await page.getByLabel('例外1日期', { exact: true }).fill('2026-10-07')
  await page.getByLabel('例外1說明', { exact: true }).fill('週三示範休假')
  await page.getByRole('button', { name: '新增日期例外', exact: true }).click()
  await page.getByLabel('例外2日期', { exact: true }).fill('2026-10-10')
  await choose('例外2類型', '指定工作日')
  await page.getByLabel('例外2說明', { exact: true }).fill('週六示範工作')
  await page.getByRole('button', { name: '檢查並發布行事曆', exact: true }).click()
  await confirm('確認發布行事曆', '確認發布行事曆')
  await createGroup('WDWEB1', 'WD瀏覽器群組', 'WD瀏覽器行事曆')
  await assignGroup('WDWEB1', 'WD瀏覽器群組', '2026-09-07')
  record('WD-09 時間錯誤保留輸入且不保存；值班时间/固定星期/行事曆→完整群組→個別指派可操作')
  await expected('2026-10-05', '2026-10-11')
  await choose('選取個別員工', '王建翔（A0012）')
  await page.getByRole('button', { name: '預覽應出勤日', exact: true }).click()
  await text('行事曆放假：週三示範休假')
  await text('行事曆指定工作日：週六示範工作')
  await text('排班制不適用')
  const before = await state()
  await page.getByRole('button', { name: '取消預覽', exact: true }).click()
  assert.deepEqual(await state(), before)
  await page.getByRole('button', { name: '預覽應出勤日', exact: true }).click()
  await page.getByRole('button', { name: '確認此批工作日', exact: true }).click()
  await confirm('確認產生應出勤日', '取消')
  assert.deepEqual(await state(), before)
  await saveExpected()
  await text('已保存 5 筆')
  const once = await state()
  assert.equal(once.expectedWorkdays.length, 5)
  assert.ok(once.workdayRevisions.every((r) => r.minutes === 480))
  assert.deepEqual(once.schedule, old.schedule)
  await saveExpected()
  assert.deepEqual(await state(), once)
  await page.getByRole('button', { name: '追溯版本', exact: true }).first().click()
  await text('2026-10-05 09:00')
  await text('WD瀏覽器行事曆 · v1')
  await shot('trace')
  await page
    .getByLabel('工作日來源與不可變修訂', { exact: true })
    .getByRole('button')
    .first()
    .click()
  await page.getByLabel('工作日來源與不可變修訂', { exact: true }).waitFor({ state: 'hidden' })
  await page.getByPlaceholder('篩選來源原因').fill('指定工作日')
  assert.equal(await page.getByRole('button', { name: '追溯版本', exact: true }).count(), 1)
  await page.getByPlaceholder('篩選來源原因').fill('')
  record(
    'WD-01/02/03/04/08/10 自動推導480分鐘、週三休假/週六工作/排班跳過、取消無異動、重跑冪等、台北時間及來源篩選'
  )
  await page.getByLabel('結束工作日期', { exact: true }).fill('2026-10-12')
  await text('舊預覽已過期')
  assert.equal(await page.getByRole('button', { name: '確認此批工作日', exact: true }).count(), 0)
  await page.getByLabel('起始工作日期', { exact: true }).fill('2026-10-20')
  await page.getByRole('button', { name: '預覽應出勤日', exact: true }).click()
  await text('重查失敗，舊預覽已清除')
  assert.deepEqual(await state(), once)
  record('WD-12 日期變更使預覽失效，重查失敗清除舊結果，不可保存')
  await navigate('workdays', '值班管理')
  await page.getByRole('tab', { name: '公司行事曆', exact: true }).click()
  await page.getByRole('button', { name: '複製日曆新版本', exact: true }).click()
  await page.getByLabel('行事曆名稱', { exact: true }).fill('WD追加休假行事曆')
  await page.getByRole('button', { name: '新增日期例外', exact: true }).click()
  await page.getByLabel('例外3日期', { exact: true }).fill('2026-10-06')
  await page.getByLabel('例外3說明', { exact: true }).fill('工作日改休假示範')
  await page.getByRole('button', { name: '檢查並發布行事曆', exact: true }).click()
  await confirm('確認發布行事曆', '確認發布行事曆')
  // Copy is a second version in the same calendar family.
  await navigate('settings', '共用設定')
  await page.getByRole('button', { name: '建立群組草稿', exact: true }).click()
  await page.getByLabel('代碼（英數、底線、連字號）', { exact: true }).fill('WDWEB2')
  await page.getByLabel('群組名稱', { exact: true }).fill('WD休假群組')
  await choose('公司行事曆版本（固定工作日需指定）', 'WD追加休假行事曆 · v2')
  await choose('主要值班版本', 'WD瀏覽器時間 · v1')
  await choose('允許辦公地點版本', '台北總公司 · v1')
  await choose('允許打卡方式版本', 'Wi-Fi 驗證 · v1')
  await choose('打卡規則版本', '舊資料打卡規則（待補齊） · v1')
  await page.getByRole('button', { name: '儲存群組草稿', exact: true }).click()
  await page.getByRole('button', { name: '檢查並發布', exact: true }).click()
  await confirm('檢查並發布群組', '確認發布')
  await assignGroup('WDWEB2', 'WD休假群組', '2026-09-15')
  await expected('2026-10-06')
  await text('待取消應出勤')
  await saveExpected()
  let saved = await state()
  assert.equal(saved.expectedWorkdays.length, 5)
  assert.equal(saved.workdayRevisions.length, 6)
  assert.equal(saved.workdayRevisions.at(-1).outcome, 'rest')
  await saveExpected()
  assert.deepEqual(await state(), saved)
  await createGroup('WDWEB3', 'WD恢復工作群組', 'WD瀏覽器行事曆')
  await assignGroup('WDWEB3', 'WD恢復工作群組', '2026-09-16')
  await expected('2026-10-06')
  await text('來源已變更')
  await saveExpected()
  saved = await state()
  assert.equal(saved.expectedWorkdays.length, 5)
  assert.equal(saved.workdayRevisions.length, 7)
  assert.equal(saved.workdayRevisions.at(-1).outcome, 'work')
  record('WD-11 工作改放假追加取消修訂，再改回工作仍同人同日唯一，重跑不增修訂')
  await expected('2026-09-14', '2026-09-15')
  await page.getByRole('button', { name: '查看來源', exact: true }).first().click()
  await text('WDWEB1 · v1')
  await page
    .getByLabel('工作日來源與不可變修訂', { exact: true })
    .getByRole('button')
    .first()
    .click()
  await page.getByLabel('工作日來源與不可變修訂', { exact: true }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '查看來源', exact: true }).nth(1).click()
  await text('WDWEB2 · v1')
  await page
    .getByLabel('工作日來源與不可變修訂', { exact: true })
    .getByRole('button')
    .first()
    .click()
  await page.getByLabel('工作日來源與不可變修訂', { exact: true }).waitFor({ state: 'hidden' })
  await expected('2026-09-30', '2026-10-01')
  await text('已鎖定')
  const locked = await state()
  await saveExpected()
  await text('預覽有錯誤或已鎖定日期')
  assert.deepEqual(await state(), locked)
  assert.deepEqual(locked.payroll, old.payroll)
  assert.deepEqual(locked.attendance, old.attendance)
  await shot('locked')
  record('WD-05/07 指派生效邊界來源正確，月結/未月結混批全拒絕，舊快照不變')
  await choose('模擬檢視角色', '系統管理員')
  await page.getByRole('button', { name: '預覽應出勤日', exact: true }).click()
  await text('已鎖定')
  await choose('模擬檢視角色', '薪資人員')
  await page.getByRole('heading', { name: '無權限', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '預覽應出勤日', exact: true }).count(), 0)
  record('三角色：人資/管理員可預覽，薪資角色工作日頁直連與功能拒絕')
  const valid = await state(),
    broken = structuredClone(valid)
  broken.expectedWorkdays[0].currentRevisionId = 'missing'
  const raw = JSON.stringify({ state: broken })
  await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key, raw })
  await page.reload()
  await page.getByRole('combobox', { name: '模擬檢視角色', exact: true }).waitFor()
  await navigate('workdays', '值班管理')
  await text('資料載入受阻')
  await page.getByLabel('展示日期', { exact: true }).fill('2026-09-08')
  assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), raw)
  record('壞v4 currentRevision載入拒絕且原始字串不覆寫')
  assert.deepEqual(errors, [])
  writeFileSync(
    'outputs/browser-iteration4.json',
    JSON.stringify(
      { results, pageErrors: errors, timezone: 'America/Los_Angeles; application Asia/Taipei' },
      null,
      2
    )
  )
} catch (e) {
  console.log('FAILED URL', page.url())
  console.log(await page.locator('body').innerText())
  console.log('ERRORS', errors)
  await page.screenshot({ path: 'outputs/iteration4-browser-failure.png' })
  throw e
} finally {
  await browser.close()
}
