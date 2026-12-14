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
  await db.exec(
    "INSERT INTO group_permissions SELECT 100,unnest(ARRAY['system.users.edit','people.activate','people.reset','people.status','people.transfer','people.sensitive','compensation.view','compensation.edit','attachments.read','attachments.upload','attendance.assign','activity.view','activity.export','attendance.view','payroll.view','bank.view','expense.view','books.view','reports.view','master.view','content.view','feedback.view','notices.view','calendar.view'])"
  )
  const dist = new URL('../outputs/v04-admin-check/', import.meta.url)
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
  browser = await chromium.launch({
    executablePath: process.env.CRM_CHROME_PATH,
    headless: true,
  })

  const page = await browser.newPage({
    viewport: { width: 1440, height: 950 },
  })
  const errors = []
  page.setDefaultTimeout(6500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('/api/') && r.status() !== 401)
      errors.push(r.status() + ' ' + r.url())
  })
  try {
    await page.goto(base + '/#/')
    await page.getByRole('textbox', { name: '後台帳號' }).fill('ui-auditor')
    await page.locator('input[type=password]').fill(pw)
    await page.getByRole('button', { name: '登入', exact: true }).click()
    const menu = page.locator('nav.workspace-menu').first()
    await menu.waitFor()
    assert.deepEqual(await menu.locator('h2').allTextContents(), [
      '首頁',
      '人事管理',
      '財務管理',
      '業務管理',
      '系統管理',
      '管理員管理',
    ])
    const links = await menu.locator('a').allTextContents()
    const spec = await readFile(
      new URL('../docs/spec/INTERNAL_CRM_PAGE_MATRIX_v0.4.md', import.meta.url),
      'utf8'
    )
    const names = new Map()
    for (const [, id, title] of spec.matchAll(/^\| ([DHFBSA]\d\d) ([^ |]+) \|/gm))
      if (!names.has(id)) names.set(id, title)
    assert.equal(names.size, 36)
    assert.deepEqual(
      links.map((x) => x.trim()),
      [...names.values()]
    )
    await page.getByRole('heading', { name: '儀表板', exact: true }).waitFor()
    await menu.getByRole('button', { name: '薪資管理' }).click()
    for (const [title, slug] of [['薪資作業', 'monthly'], ['薪資紀錄', 'records']]) {
      await menu.getByRole('link', { name: title }).click()
      await page.waitForURL('**/#/hr/payroll/' + slug)
      await page.getByRole('heading', { name: title, exact: true }).waitFor()
      await page.locator('.el-table:visible').first().waitFor()
      assert.equal(await page.locator('.el-alert--error:visible').count(), 0)
    }
    for (const title of ['科目管理', '收支管理', '操作日誌', '角色管理', '帳號管理']) {
      await menu.getByText(title, { exact: true }).click()
      await page.getByRole('heading', { name: title, exact: true }).waitFor()
      await page.locator('.art-table,.el-table').first().waitFor()
    }
    await page.getByRole('button', { name: '新增後台帳號' }).click()
    const form = page.locator('#admin-create')
    await form.getByLabel('後台帳號').fill('ui-second')
    await form.getByLabel('顯示名稱').fill('新帳號')
    await form.locator('input[type=password]').fill(randomBytes(20).toString('hex'))
    await page.getByRole('button', { name: '建立帳號', exact: true }).click()
    await page.locator('.el-descriptions').getByText('新帳號', { exact: true }).waitFor()
    await page.reload()
    await page.locator('.el-descriptions').getByText('新帳號', { exact: true }).waitFor()
    for (const [action, label] of [
      ['停用帳號', '停用'],
      ['重新啟用', '已啟用'],
      ['重設密碼', '已啟用'],
    ]) {
      await page.getByRole('button', { name: action, exact: true }).click()
      const access = page.locator('#account-access')
      if (action === '重設密碼')
        await access.locator('input[type=password]').fill(randomBytes(18).toString('hex'))
      await access.getByLabel('異動原因').fill('隔離驗證')
      await page.getByRole('button', { name: '確認變更' }).click()
      if (action !== '重設密碼') await page.locator('.el-message-box .el-button--primary').click()
      await access.waitFor({ state: 'hidden' })
      await page.locator('.el-descriptions').getByText(label, { exact: true }).waitFor()
    }
    await menu.getByText('角色管理', { exact: true }).click()
    await page.getByRole('link', { name: '業務查閱' }).first().click()
    await page.getByRole('button', { name: '複製角色' }).click()
    const copy = page.locator('.el-message-box')
    await copy.locator('input').fill('測試副本')
    await copy.locator('.el-button--primary').click()
    await page.waitForFunction(
      () =>
        !document.querySelector('.el-message-box input') &&
        Array.from(document.querySelectorAll('input')).some((i) => i.value === '測試副本'),
      null,
      { timeout: 6500 }
    )
    const orgPage = async (kind, label) => {
      await page.goto(base + '/#/hr/organization/' + kind)
      await page.getByRole('heading', { name: label, exact: true }).waitFor()
    }
    const byButton = (text) => page.getByRole('button', { name: text, exact: true }).first()
    const saveUnit = async (name, kind) => {
      await page.locator('#unit-editor input').first().fill(name)
      await byButton('儲存' + kind).click()
      await page.locator('#unit-editor').waitFor({ state: 'hidden' })
    }
    await orgPage('companies', '公司管理')
    await page.getByText('25項/頁', { exact: true }).first().waitFor()
    await byButton('新增公司').click()
    await page.locator('#unit-editor .el-select').last().click()
    await page.locator('.el-select-dropdown:visible').getByText('帳號管理', { exact: true }).click()
    await saveUnit('新設驗收公司', '公司')
    await page.locator('tr.el-table__row').filter({ hasText: '新設驗收公司' }).first().waitFor()
    await page
      .locator('tr.el-table__row')
      .filter({ has: page.getByText('驗收公司', { exact: true }) })
      .first()
      .getByText('增設部門')
      .click()
    await saveUnit('驗收部', '部門')
    await orgPage('departments', '部門管理')
    const rowFor = (text) => page.locator('tr.el-table__row').filter({ hasText: text }).first()
    const unitRow = page
      .locator('tr.el-table__row')
      .filter({
        has: page.locator('td:nth-child(2)').getByText('驗收部', { exact: true }),
      })
      .first()
    await unitRow.getByText('增設子部門').click()
    await saveUnit('驗收下層', '部門')
    await rowFor('驗收下層').getByText('驗收部', { exact: true }).waitFor()
    await unitRow.getByText('增設組別').click()
    await saveUnit('測試組', '組別')
    await rowFor('驗收下層').getByText('編輯').click()
    await page.locator('#unit-editor .el-select').first().click()
    await page.locator('.el-select-dropdown:visible').getByText('工程部', { exact: true }).click()
    await page.locator('#unit-editor input').last().fill('移動情境')
    await byButton('儲存部門').click()
    await byButton('確認移動').click()
    await rowFor('驗收下層').getByText('工程部', { exact: true }).waitFor()
    await page.locator('#unit-editor').waitFor({ state: 'hidden' })
    await page.locator('.el-message').first().waitFor({ state: 'hidden' })
    assert.ok(
      await page
        .locator('.hr-admin .el-table__body-wrapper .el-scrollbar__wrap')
        .first()
        .evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
      '桌機部門表格應顯示完整狀態欄'
    )
    await page.screenshot({ animations: 'disabled', path: 'outputs/org-desktop.png' })
    await orgPage('teams', '組別管理')
    await rowFor('測試組').getByText('驗收部', { exact: true }).waitFor()
    await page.getByPlaceholder('搜尋組別名稱或代碼').fill('無此組別')
    await byButton('查詢').click()
    await page.getByText('尚無符合條件的資料').first().waitFor()
    await byButton('重置').click()
    await rowFor('測試組').waitFor()
    await orgPage('positions', '職務管理')
    await byButton('新增職務').click()
    await saveUnit('測試職務', '職務')
    await rowFor('測試職務').waitFor()
    await db.exec(`INSERT INTO employees (id,name,company_id,department_id,team_id,hire_date,is_team_leader)
      SELECT 'A','指定成員',900,department_id,id,'2025-01-01',true FROM teams WHERE name='測試組';
      INSERT INTO employees(id,name,company_id,department_id,hire_date) VALUES('B','其他成員',900,81,'2025-01-01')`)
    await orgPage('chart', '組織架構圖')
    await page.getByText('1 位成員 · 組長 指定成員').waitFor()
    await byButton('全部收合').click()
    await page.getByRole('link', { name: '測試組', exact: true }).waitFor({ state: 'hidden' })
    await byButton('全部展開').click()
    await page.getByRole('link', { name: '測試組', exact: true }).click()
    await rowFor('指定成員').waitFor()
    assert.equal(await rowFor('其他成員').count(), 0)
    await byButton('重置').click()
    await rowFor('其他成員').waitFor()
    const tab = (title) => page.getByRole('tab', { name: title, exact: true }).last()
    const editor = page.locator('#employee-editor')
    const field = (label) =>
      editor.locator('label').filter({ hasText: label }).first().locator('input').first()
    await byButton('新增員工').click()
    await field('工號').fill('00121')
    await field('姓名').fill('九頁驗收')
    await field('暱稱').fill('Demo')
    await field('到職日').fill('2025-01-01')
    await field('到職日').press('Enter')
    await field('生日').fill('1996-10-12')
    await field('生日').press('Enter')
    await field('電話').fill('0900123456')
    await field('Mail').fill('example121@example.test')
    await byButton('建立員工主檔').click()
    await page.locator('.employee-context').getByText('九頁驗收').waitFor()
    await page.getByText('未開通', { exact: true }).waitFor()
    await byButton('開通員工帳號').click()
    await field('初始密碼').fill(pw)
    await field('異動原因').fill('驗收員工開通')
    await byButton('儲存帳號').click()
    await page.getByText('已開通', { exact: true }).waitFor()
    await byButton('編輯主檔').click()
    assert.equal(await field('生日').inputValue(), '1996-10-12')
    await field('生日').fill('1996-10-13')
    await field('生日').press('Enter')
    await field('通訊軟體').fill('驗收通訊')
    await field('異動原因').fill('測試修改')
    await byButton('儲存主檔').click()
    await page.getByText('驗收通訊', { exact: true }).waitFor()
    await page.locator('.employee-tabs').getByText('1996-10-13', { exact: true }).waitFor()
    const prompt = async (label) => {
      await page.locator('.el-message-box input').fill('測試原因')
      await byButton(label).click()
    }
    for (const action of ['停用員工帳號', '啟用員工帳號']) {
      await byButton(action).click()
      await prompt('確認')
    }
    await byButton('重設員工密碼').click()
    await field('新密碼').fill(pw + '2')
    await field('異動原因').fill('測試重設')
    await byButton('儲存帳號').click()
    await editor.waitFor({ state: 'hidden' })
    for (const [title, match] of [
      ['薪資投保', '編輯薪資投保'],
      ['薪資單', '當期薪資單'],
      ['出勤設定', '編輯出勤設定'],
      ['打卡紀錄', '打卡概況'],
      ['請假紀錄', '請假月曆'],
      ['工作日誌', '工作日'],
      ['任職異動', '新增異動'],
      ['附件', '上傳附件'],
    ]) {
      await tab(title).click()
      await page.getByText(match, { exact: true }).filter({ visible: true }).first().waitFor()
      if (title === '薪資投保') {
        await byButton('編輯薪資投保').click()
        const modal = page.getByRole('dialog', { name: '編輯薪資投保' })
        await modal.getByPlaceholder('請填寫異動原因').fill('測試核定')
        await modal
          .locator('.el-form-item')
          .filter({ hasText: '正式薪資' })
          .locator('input')
          .fill('51000')
        await modal.getByRole('tab', { name: '投保', exact: true }).click()
        await modal.getByText('使用核定金額', { exact: true }).click()
        await byButton('儲存薪資投保').click()
        await modal.waitFor({ state: 'hidden' })
        const profile = page.locator('.employee-tabs')
        await profile.getByText('51,000', { exact: true }).first().waitFor()
        await tab('投保').click()
        await profile.getByText('投保級距', { exact: true }).first().waitFor()
        await byButton('編輯薪資投保').click()
        await modal.getByText('投保級距名稱', { exact: true }).waitFor()
        await modal.getByRole('button', { name:'取消', exact:true }).click()
        await modal.waitFor({state:'hidden'})
        await tab('異動紀錄').click()
        await rowFor('51,000').waitFor()
      }
      if(title==='打卡紀錄'||title==='請假紀錄'){
        const days = page.locator('.calendar:visible .day-cell')
        await days.first().waitFor()
        assert.ok((await days.count()) >= 28)
        await page.setViewportSize({width:390,height:844})
        await page.waitForTimeout(350)
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth+1),title+' 月曆窄螢幕')
        await page.setViewportSize({width:1440,height:950})
        await days.first().click()
        const daily=page.locator('.el-dialog:visible,.el-drawer:visible').last()
        await daily.waitFor()
        await page.keyboard.press('Escape')
        await daily.waitFor({state:'hidden'})
        await tab(title==='打卡紀錄'?'打卡明細':'請假明細').click()
        if(title==='請假紀錄')await tab('假別時數').click()
      }
      if (title === '薪資單') await tab('過往薪資單').click()
      if (title === '出勤設定') {
        await byButton('編輯出勤設定').click()
        await page.locator('.employee-tabs .el-switch').first().click()
        await byButton('儲存指派').click()
        await prompt('確認儲存')
        await page.getByText('員工出勤設定已儲存').waitFor()
        await tab('紀錄').click()
        await page.getByText('遠端人員', { exact: true }).waitFor()
      }
      if (title === '附件') {
        await page
          .locator('.employee-tabs input[type=file]')
          .last()
          .setInputFiles({
            name: 'sample.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 test'),
          })
        await rowFor('sample.pdf').waitFor()
        const file = page.waitForEvent('download')
        await rowFor('sample.pdf').getByText('下載').click()
        assert.equal((await file).suggestedFilename(), 'sample.pdf')
      }
      await page.waitForTimeout(200)
      assert.deepEqual(errors, [])
      assert.equal(await page.locator('.employee-tabs .el-alert--error:visible').count(), 0, title)
    }
    await tab('任職異動').click()
    await byButton('新增異動').click()
    const job = page.locator('#change-form')
    await job.locator('.el-select').first().click()
    await page
      .locator('.el-select-dropdown__item:visible')
      .filter({ hasText: '留停' })
      .first()
      .click()
    await job.locator('label').filter({ hasText: '異動原因' }).locator('input').fill('驗收留停')
    await byButton('儲存異動').click()
    await byButton('確認異動').click()
    await page.locator('.employee-context').getByText('留停').waitFor()
    await rowFor('驗收留停').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await tab('員工資料').click()
    await page.waitForTimeout(400)
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      '主檔窄螢幕'
    )
    await page.setViewportSize({ width: 1440, height: 950 })
    await byButton('返回人員列表').click()
    await rowFor('00121').getByText('1996-10-13', { exact:true }).waitFor()
    assert.equal(await page.locator('tr.el-table__row').filter({ hasText: '51,000' }).count(), 0)
    await page.screenshot({ path: 'outputs/people-check.png', animations: 'disabled' })
    console.log(
      'PASS H07 nine tabs, create, edit, employee accounts, remote, attachments, H11 leave'
    )

    await byButton('切換深色模式').click()
    await byButton('切換淺色模式').waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    for (const [key, title] of [
      ['companies', '公司管理'],
      ['departments', '部門管理'],
      ['teams', '組別管理'],
      ['positions', '職務管理'],
      ['chart', '組織架構圖'],
    ]) {
      await orgPage(key, title)
      await page.locator('.hr-admin .el-table,.hr-admin .org-node').first().waitFor()
      if (key === 'chart')
        assert.ok(
          await page
            .locator('.company-tree')
            .first()
            .evaluate((e) => e.scrollWidth <= e.clientWidth + 1)
        )
      if (key === 'departments' || key === 'chart')
        await page.screenshot({
          animations: 'disabled',
          path: 'outputs/org-' + key + '-narrow.png',
        })
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        title + ' 窄螢幕溢位'
      )
    }
    await page.setViewportSize({ width: 1440, height: 950 })
    await byButton('切換淺色模式').click()
    await page.goto(base + '/#/workspace')
    await page.reload()
    await menu.waitFor()
    console.log('PASS H02–H06 organization, move preview, team drilldown, reset, narrow viewport')
    await menu.getByText('操作日誌', { exact: true }).click()
    await page.getByRole('button', { name: '詳情' }).first().click()
    await page.getByRole('dialog', { name: '操作詳情' }).waitFor()
    await page.keyboard.press('Escape')
    await menu.getByText('角色管理', { exact: true }).click()
    await page.getByRole('link', { name: '業務查閱' }).first().click()
    await page.getByRole('button', { name: '複製角色' }).waitFor()
    await db.exec(
      "DELETE FROM group_permissions WHERE group_id=100 AND permission='system.groups.view'"
    )
    await page.reload()
    await page.waitForURL('**/#/403')
    await page.goto(base + '/#/workspace')
    await menu.waitFor()
    assert.equal(await menu.getByText('角色管理', { exact: true }).count(), 0)
    assert.equal(await menu.getByText('帳號管理', { exact: true }).count(), 1)
    // Drop all but roster access in this in-memory fixture, then reload the same profile.
    await db.exec("DELETE FROM group_permissions WHERE group_id=100 AND permission <> 'people.view'")
    await page.goto(base + '/#/hr/people/employees')
    await page.reload()
    await rowFor('00121').getByText('進入主檔').click()
    await page.locator('.employee-tabs').getByText('需敏感資料權限', { exact:true }).waitFor()
    assert.equal(await page.getByText('1996-10-13', {exact:true}).count(), 0)
    assert.equal(await menu.getByText('薪資管理', { exact: true }).count(), 0)
    assert.deepEqual(await page.locator('.employee-tabs').getByRole('tab').allTextContents(), [
      '員工資料',
      '任職異動',
    ])
    for (const name of ['編輯主檔', '重設員工密碼', '停用員工帳號', '啟用員工帳號']) {
      assert.equal(await byButton(name).count(), 0, name)
    }
    await tab('任職異動').click()
    await rowFor('驗收留停').waitFor()
    assert.equal(await byButton('新增異動').count(), 0)
    console.log('PASS H07 and H11 read-only profile tabs, history and controls')
    assert.deepEqual(errors, [])
    console.log('PASS v0.4 sidebar 36, finance lists, audit, users, role, refresh & revoked URL')
  } catch (e) {
    console.log(
      errors,
      await page
        .locator('body')
        .innerText()
        .then((t) => t.slice(-550))
    )
    throw e
  }
} finally {
  await browser?.close()
  await app.close()
}
