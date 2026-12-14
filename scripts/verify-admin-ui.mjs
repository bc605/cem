import { chooseAdminOption, fillAdminDate } from './admin-ui-controls.mjs'
import { verifyFinance } from './verify-finance-ui.mjs'
import { verifyAdminPages } from './verify-admin-pages.mjs'
import {verifyAttendanceSettings} from './verify-attendance-settings.mjs'
import { verifyPersonnelRecords } from './verify-personnel-records.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { openDatabase } from '../backend/dist/db.js'
import { migrate } from '../backend/dist/migrate.js'
import { buildApp } from '../backend/dist/app.js'
import { passwordHash } from '../backend/dist/employee-session.js'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.CRM_PLAYWRIGHT_MODULE || 'playwright')
process.env.APP_ENV = 'test'
process.env.AUTH_MODE = 'admin'
delete process.env.PGLITE_DIR
delete process.env.DATABASE_URL
const db = await openDatabase()
const app = buildApp(db)
let browser
try {
  await migrate(db)
  const pw = randomBytes(20).toString('hex')
  await db.exec(`INSERT INTO companies(id,code,name) VALUES(900,'UI','驗收公司');
    INSERT INTO departments(id,code,name,company_id,parent_department_id) VALUES(81,'P','工程部',900,null),(82,'C','測試部',900,81);
    INSERT INTO permission_groups(id,code,name) VALUES(100,'UI','帳號管理');
    INSERT INTO permission_groups(id,code,name,created_for_company_id) VALUES(101,'ASSIGN','業務查閱',900);
    INSERT INTO group_permissions VALUES(100,'organization.positions'),(100,'people.edit'),(100,'organization.view'),(100,'organization.manage'),(100,'organization.createCompany'),(100,'people.create'),(100,'people.credentials'),(100,'people.view'),(100,'system.users.assign'),(101,'people.view');
    INSERT INTO group_permissions VALUES(100,'system.users.view'),(100,'system.users.create'),(100,'system.users.status'),(100,'system.users.reset'),
      (100,'system.groups.view'),(100,'system.groups.create'),(100,'system.groups.edit')`)
  await db.query(
    'INSERT INTO admin_accounts(id,login,password_hash,company_id) VALUES(100,$1,$2,900)',
    ['ui-auditor', await passwordHash(pw)]
  )
  await db.exec(
    'INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES(100,100,900,true)'
  )
  const dist = new URL('../hr-art-prototype/dist/', import.meta.url)
  app.get('/', async (_req, reply) =>
    reply.type('text/html').send(await readFile(new URL('index.html', dist)))
  )
  app.get('/assets/:file', async (req, reply) => {
    const name = req.params.file
    if (!/^[\w.-]+$/.test(name)) return reply.code(404).send()
    const type = name.endsWith('.js')
      ? 'text/javascript'
      : name.endsWith('.css')
        ? 'text/css'
        : 'application/octet-stream'
    return reply.type(type).send(await readFile(fileURLToPath(new URL('assets/' + name, dist))))
  })
  const base = await app.listen({ host: '127.0.0.1', port: 0 })
  browser = await chromium.launch({ executablePath: process.env.CRM_CHROME_PATH, headless: true })
  await verifyAdminPages({base,db,browser})
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  await page.goto(base + '/#/administration/users/100')
  await page.getByRole('heading', { name: '和光工作台登入' }).waitFor()
  assert.equal(await page.getByRole('textbox', {name: '後台帳號'}).inputValue(), '')
  assert.equal(await page.locator('input[type=password]').inputValue(), '')
  assert.equal(await page.getByRole('navigation', { name: '後台選單' }).count(), 0)
  await page.getByRole('textbox', { name: '後台帳號' }).fill('ui-auditor')
  await page.locator('input[type=password]').fill(pw)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await page.locator('.el-descriptions').getByText('驗收公司', { exact: true }).waitFor()
  assert.ok(page.url().endsWith('#/administration/users/100'))
  await page.reload()
  await page.getByRole('heading', { name: '帳號明細' }).waitFor()
  await page.locator('.layout-search').waitFor({ state: 'attached' })
  await page.getByRole('button', { name: '搜尋頁面', exact: true }).click()
  const searchDialog = page.getByRole('dialog', { name: '搜尋頁面' })
  const searchField = searchDialog.getByRole('textbox')
  await searchField.fill('內部請款')
  assert.equal(await searchDialog.getByText('內部請款', { exact: true }).count(), 0)
  await searchField.fill('管理員帳號')
  await searchDialog.getByText('管理員帳號', { exact: true }).waitFor()
  await searchField.press('Enter')
  await page.getByRole('button', { name: '新增後台帳號' }).waitFor()
  const accountPanel = page.locator('.admin-table-panel')
  const accountRow = accountPanel.getByRole('row').filter({hasText:'ui-auditor'})
  await accountRow.waitFor()
  await accountPanel.getByRole('button', {name:'表格全螢幕'}).click()
  await page.locator('.admin-table-panel.el-full-screen').waitFor()
  await page.waitForFunction(() => {
    const row = document.querySelector('.admin-table-panel .el-table__body tr')
    const body = row?.closest('.el-table__body-wrapper')
    return row && body && body.clientHeight >= row.clientHeight && row.clientHeight > 0
  })
  await page.keyboard.press('Escape')
  await page.locator('.admin-table-panel.el-full-screen').waitFor({state:'detached'})
  await accountPanel.getByRole('button', {name:'顯示欄位'}).click()
  const companyToggle = page.locator('.column-option label').filter({hasText:'公司'})
  await companyToggle.click()
  await accountPanel.getByText('公司',{exact:true}).waitFor({state:'hidden'})
  await companyToggle.click()
  await accountPanel.getByText('公司',{exact:true}).waitFor()
  await accountPanel.getByRole('button', {name:'顯示欄位'}).click()
  await page.getByRole('button', { name: '關閉頁籤 管理員帳號', exact: true }).click()
  await page.getByRole('heading', { name: '帳號明細' }).waitFor()
  await page
    .getByRole('navigation', { name: '後台選單' })
    .getByRole('link', { name: '管理員帳號', exact: true })
    .click()
  await page.getByRole('button', { name: '新增後台帳號' }).click()
  const form = page.locator('#admin-create')
  await form.locator('input[required]').first().fill('ui-created')
  await form.locator('input[type=password]').fill(pw)
  await page.getByRole('button', { name: '建立帳號' }).click()
  await page.getByText('ui-created', { exact: true }).waitFor()
  await page.getByRole('button', { name: '新增指派' }).click()
  const assignment = page.locator('#scope-form')
  await chooseAdminOption(page, assignment, '權限群組', '業務查閱')
  await assignment.getByText('工程部', { exact: true }).click()
  assert.equal(await assignment.getByLabel('工程部', { exact: true }).isChecked(), true)
  await assignment.getByText('包含下層', { exact: true }).click()
  assert.equal(await assignment.getByLabel('包含下層', { exact: true }).isChecked(), true)
  await assignment.getByText(/生效範圍.*測試部/).waitFor()
  await assignment.getByLabel('異動原因').fill('驗收指派')
  await page.getByRole('button', { name: '儲存指派' }).click()
  const assigned = page.getByRole('row').filter({ hasText: '業務查閱' })
  await assigned.getByText('工程部（含下層）').waitFor()
  await page.reload()
  await assigned.getByRole('button', { name: '編輯' }).click()
  await assignment.getByText('包含下層', { exact: true }).click()
  assert.equal(await assignment.getByLabel('包含下層', { exact: true }).isChecked(), false)
  await assignment.getByLabel('異動原因').fill('改為只看工程')
  await page.getByRole('button', { name: '儲存指派' }).click()
  await assigned.getByText('工程部', { exact: true }).waitFor()
  await assigned.getByRole('button', { name: '撤銷' }).click()
  await assignment.getByLabel('異動原因').fill('撤銷測試')
  await page.getByRole('button', { name: '確認撤銷' }).click()
  await page.getByText('可查看的公司內尚無群組指派').waitFor()
  const subject = await browser.newContext()
  let subjectCookie = ''
  const subjectCall = (path) =>
    subject.request.get(base + '/api/v1/admin/' + path, { headers: { cookie: subjectCookie } })
  const signIn = async (password) => {
    const response = await subject.request.post(base + '/api/v1/admin/session/login', {
      headers: { 'x-hr-request': '1' },
      data: { login: 'ui-created', password }
    })
    if (response.ok()) {
      subjectCookie = response.headers()['set-cookie'].split(';')[0]
      assert.equal((await subjectCall('session')).status(), 200)
    }
    return response
  }
  const change = async (button, password) => {
    await page.getByRole('button', { name: button, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('異動原因').fill('帳號維護驗收')
    if (password) await dialog.getByLabel('新密碼').fill(password)
    await dialog.getByRole('button', { name: '確認變更' }).click()
    await dialog.waitFor({ state: 'hidden' })
  }
  assert.equal((await signIn(pw)).status(), 200)
  await change('停用帳號')
  assert.equal((await subjectCall('session')).status(), 401)
  assert.equal((await signIn(pw)).status(), 401)
  await change('重新啟用')
  assert.equal((await subjectCall('session')).status(), 401)
  assert.equal((await signIn(pw)).status(), 200)
  const replacement = randomBytes(24).toString('hex')
  await change('重設密碼', replacement)
  assert.equal((await subjectCall('session')).status(), 401)
  assert.equal((await signIn(pw)).status(), 401)
  assert.equal((await signIn(replacement)).status(), 200)
  assert.equal(
    (
      await subject.request.post(base + '/api/v1/admin/session/logout', {
        headers: { 'x-hr-request': '1', cookie: subjectCookie },
        data: {}
      })
    ).status(),
    200
  )
  await subject.close()
  assert.equal(
    (
      await db.query(
        "SELECT id FROM audit_events WHERE action IN ('disable','enable','reset_password') AND reason='帳號維護驗收'"
      )
    ).length,
    3
  )
  const nav = page.getByRole('navigation', { name: '後台選單' })
  const organization = nav.getByRole('button', { name: '組織管理' })
  await organization.click()
  assert.equal(await organization.getAttribute('aria-expanded'), 'true')
  await nav.getByRole('link', { name: '公司管理' }).click()
  await page.getByRole('heading', { name: '公司管理', exact: true }).waitFor()
  await page.reload()
  assert.equal(await nav.getByRole('link', { name: '公司管理' }).getAttribute('aria-current'), 'page')
  const menuLayout = await nav.evaluate(el => {
    const title = getComputedStyle(el.querySelector('h2'))
    const parent = el.querySelector('.ancestor')
    const child = el.querySelector('a[aria-current=page]')
    const row = getComputedStyle(child)
    return [title.fontSize, title.fontWeight, title.lineHeight, row.fontSize, row.fontWeight,
      parent.offsetHeight, child.offsetHeight, child.offsetTop - parent.offsetTop,
      parseFloat(row.paddingLeft) - parseFloat(getComputedStyle(parent).paddingLeft)]
  })
  assert.deepEqual(menuLayout, ['11px','600','11px','14px','400',42,42,46,20])
  await page.getByRole('button', {name:'切換深色模式'}).click()
  await page.waitForFunction(() => {
    const item = document.querySelector('.workspace-menu .menu-row')
    return item && parseInt(getComputedStyle(item).color.match(/\d+/)[0], 10) > 175
  })
  await page.getByRole('button', {name:'切換淺色模式'}).click()
  const normalViewport = page.viewportSize()
  await page.setViewportSize({width:390,height:844})
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '公司管理手機版溢出')
  await page.setViewportSize(normalViewport)
  await nav.getByRole('link', {name:'公司管理'}).waitFor()
  const orgQuery = page.locator('.admin-query')
  await orgQuery.getByPlaceholder('搜尋公司名稱或代碼').fill('no-results-uid-924631')
  await orgQuery.getByRole('button',{name:'查詢'}).click()
  await page.getByText('尚無符合條件的資料').waitFor()
  await orgQuery.getByRole('button',{name:'重置'}).click()
  await page.locator('.admin-table-panel .el-table__body tr').first().waitFor()
  console.log('PASS 正式登入無預填、側欄尺寸、查詢重置、表格全螢幕與欄位顯示')
  await organization.click()
  await nav.getByRole('link', { name: '公司管理' }).waitFor({state:'hidden'})
  await organization.click()
  await page.getByRole('button', { name: '新增公司' }).click()
  const unitForm = page.locator('#unit-editor')
  await unitForm.getByLabel('公司名稱').fill('流程驗收公司')
  await chooseAdminOption(page, unitForm, '指派給我的新公司權限群組', '帳號管理')
  await page.getByRole('button', { name: '儲存公司' }).click()
  await page.getByRole('row').filter({ hasText: '流程驗收公司' }).waitFor()
  await nav.getByRole('link', { name: '部門管理' }).click()
  await page.getByRole('button', { name: '新增部門' }).click()
  await unitForm.getByLabel('部門名稱').fill('產品部')
  await chooseAdminOption(page, unitForm, '公司', '流程驗收公司')
  await page.getByRole('button', { name: '儲存部門' }).click()
  await page.getByRole('row').filter({ hasText: '產品部' }).waitFor()
  await nav.getByRole('link', { name: '組別管理' }).click()
  await page.getByRole('button', { name: '新增組別' }).click()
  await unitForm.getByLabel('組別名稱').fill('產品組')
  await chooseAdminOption(page, unitForm, '公司', '流程驗收公司')
  await chooseAdminOption(page, unitForm, '所屬部門', '產品部')
  await page.getByRole('button', { name: '儲存組別' }).click()
  await page.getByRole('row').filter({ hasText: '產品組' }).waitFor()
  await nav.getByRole('link', { name: '職務管理' }).click()
  await page.getByRole('button', { name: '新增職務' }).click()
  await unitForm.getByLabel('職務名稱').fill('產品設計師')
  await page.getByRole('button', { name: '儲存職務' }).click()
  await page.getByRole('row').filter({ hasText: '產品設計師' }).waitFor()
  await nav.getByRole('link', { name: '組織架構圖' }).click()
  await page.getByRole('link', { name: '產品部' }).waitFor()
  await page.getByRole('button', { name: '全部收合' }).click()
  await page.getByRole('link', { name: '產品部' }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '全部展開' }).click()
  await page.getByRole('link', { name: '產品部' }).click()
  await page.getByRole('heading', { name: '人員列表' }).waitFor()
  await page.getByRole('button', { name: '新增員工' }).click()
  const personForm = page.locator('#employee-editor')
  await personForm.getByLabel('工號').fill('HR_E2E')
  await personForm.getByLabel('姓名').fill('人員驗收')
  await fillAdminDate(personForm, '到職日', '2025-01-01')
  await chooseAdminOption(page, personForm, '公司', '流程驗收公司')
  await chooseAdminOption(page, personForm, '部門', '產品部')
  await chooseAdminOption(page, personForm, '組別', '產品組')
  await chooseAdminOption(page, personForm, '職務', '產品設計師')
  await personForm.getByLabel('公司信箱').fill('hr.e2e@example.test')
  await personForm.getByLabel('初始密碼').fill(pw)
  await page.getByRole('button', { name: '建立員工與帳號' }).click()
  await page.getByRole('heading', { name: '員工主檔' }).waitFor()
  await page.reload()
  await page.getByText('已開通', { exact: true }).waitFor()
  await page.getByRole('button', { name: '編輯主檔' }).click()
  await personForm.getByText('是否為組長', { exact: true }).click()
  assert.equal(await personForm.getByLabel('是否為組長').isChecked(), true)
  await personForm.getByLabel('異動原因').fill('指派組長')
  await page.getByRole('button', { name: '儲存主檔' }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByText('是', { exact: true }).first().waitFor()
  const employeeLogin = await page.request.post(base + '/api/v1/session/login', {
    headers: { 'x-hr-request': '1' },
    data: { email: 'hr.e2e@example.test', password: pw }
  })
  assert.equal(employeeLogin.status(), 200)
  await verifyFinance({app,db,page,nav,employeeCookie:employeeLogin.headers()['set-cookie'].split(';')[0]})
  await verifyAttendanceSettings({db,page,nav,base})
  await verifyPersonnelRecords({db,page,nav,base,employeeCookie:employeeLogin.headers()['set-cookie'].split(';')[0]})
  const finance = nav.getByRole('heading', {name:'財務管理',exact:true})
  await finance.waitFor()
  for (const title of ['財務首頁','會計與月結','收支與報表']) {
    await nav.getByRole('link',{name:title,exact:true}).click()
    await page.getByRole('heading',{name:title,exact:true}).waitFor()
    if(title==='財務首頁') await page.getByRole('button',{name:'應付未結',exact:true}).waitFor()
    else await page.getByRole('tab',{name:title==='會計與月結'?'試結與月結':'傳票明細',exact:true}).waitFor()
  }
  await page.reload()
  await page.getByRole('heading',{name:'收支與報表',exact:true}).waitFor()
  for (const path of ['/master-data/unavailable']) {
    await page.goto(base + '/#' + path)
    await page.getByRole('heading', { name: '無法開啟此頁' }).waitFor()
  }
  await page.goto(base + '/#/administration/permission-groups')
  await page.getByRole('link', { name: '新增權限群組' }).click()
  await page.getByLabel('群組名稱').fill('帳號查閱組')
  await page.getByLabel('異動原因').fill('驗收建立')
  const feature = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: '使用者帳號' }) })
  await feature.getByText('查看', { exact: true }).click()
  assert.equal(await feature.getByLabel('查看', { exact: true }).isChecked(), true)
  assert.equal(await feature.getByLabel('全選可委派動作').evaluate((el) => el.indeterminate || el.closest('.el-checkbox')?.querySelector('[aria-checked="mixed"], .is-indeterminate') != null), true)
  await page.getByRole('button', { name: '儲存群組' }).click()
  await page.getByRole('heading', { name: '群組明細' }).waitFor()
  await page.reload()
  await feature.getByText('查看', { exact: true }).waitFor()
  assert.equal(await feature.getByLabel('查看', { exact: true }).isChecked(), true)
  await page.getByText('啟用群組', { exact: true }).click()
  assert.equal(await page.getByLabel('啟用群組', { exact: true }).isChecked(), false)
  await page.getByLabel('異動原因').fill('驗收停用')
  await page.getByRole('button', { name: '儲存群組' }).click()
  await page.getByLabel('異動原因').filter({ visible: true }).waitFor()
  await page.waitForFunction(
    () => document.querySelector('label:last-child input[maxlength="500"]')?.value === ''
  )
  await page.getByRole('button', { name: '返回列表' }).click()
  await page.getByRole('row').filter({ hasText: '帳號查閱組' }).getByText('停用').waitFor()
  await db.exec('UPDATE permission_groups SET enabled=false WHERE id=100')
  await page.reload()
  await page.getByRole('heading', { name: '無法開啟此頁' }).waitFor()
  await page.getByRole('link', { name: '返回工作台' }).click()
  await page.getByRole('button', { name: '登出' }).click()
  await page.getByRole('heading', { name: '和光工作台登入' }).waitFor()
  assert.equal((await db.query('SELECT 1 FROM admin_sessions')).length, 0)
  assert.deepEqual(pageErrors, [])
  console.log(
    'PASS 後台帳號啟停與重設、舊會話撤銷、公司與部門建檔、員工主檔與憑證同時建立、員工登入、帳號建立、部門與下層預覽、指派重載與修改撤銷、舊入口移除、權限群組建立與停用及登出'
  )
} finally {
  await browser?.close()
  await app.close()
}
