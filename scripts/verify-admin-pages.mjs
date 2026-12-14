import { checkAdminControls } from './admin-ui-controls.mjs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { passwordHash } from '../backend/dist/employee-session.js'

// Title, menu path, business API, permission.
const pages = [
  ['人事儀表板', 'hr/dashboard', 'dashboard/people', 'people'],
  ...['公司管理', '部門管理', '組別管理', '職務管理', '組織架構圖'].map((t, i) => [
    t,
    'hr/organization/' + ['companies', 'departments', 'teams', 'positions', 'chart'][i],
    'hr/organization',
    'organization'
  ]),
  ['人員列表', 'hr/people/employees', 'hr/employees', 'people'],
  ...['打卡紀錄', '請假紀錄', '工作日誌', '任職異動', '排班審核'].map((t, i) => {
    const k = ['clock', 'leave-records', 'worklogs', 'changes', 'schedule-review'][i]
    return [t, 'hr/people/' + k, 'hr/records/' + k, k === 'changes' ? 'people' : 'attendance']
  }),
  ...['打卡點設定', '假別管理', '特休管理', '值班管理', '排班管理'].map((t, i) => [
    t,
    'hr/attendance-settings/' + ['clock-points', 'leave-types', 'annual-leave', 'shifts', 'schedule'][i],
    'hr/attendance/' + ['settings', 'settings', 'annual-policies', 'settings', 'schedule-days'][i],
    'attendance'
  ]),
  ['薪資作業', 'hr/payroll/monthly', 'payroll/month', 'payroll'],
  ['薪資紀錄', 'hr/payroll/records', 'payroll/month', 'payroll'],
  ...['財務首頁', '內部請款', '對客請款單', '帳戶與收付款', '會計與月結', '收支與報表'].map((t, i) => [
    t,
    'finance/' +
      ['dashboard', 'expense-claims', 'billing-forms', 'cash-management', 'accounting', 'reports'][i],
    [
      'finance-dashboard',
      'expense-claims',
      'billing-forms',
      'bank-accounts',
      'book-options',
      'finance-reports'
    ][i],
    ['expense', 'expense', 'invoice', 'bank', 'books', 'reports'][i]
  ]),
  ...['專案建檔', '客戶建檔'].map((t, i) => [
    t,
    'master-data/' + ['projects', 'customers'][i],
    ['projects', 'customers'][i],
    'master'
  ]),
  ...['網域清單', '服務帳號與訂閱', '續約提醒'].map((t, i) => [
    t,
    'service-assets/' + ['domains', 'subscriptions', 'renewals'][i],
    'service-assets',
    'assets'
  ]),
  ['管理員帳號', 'administration/users', 'users', 'system.users'],
  ['管理員權限群組', 'administration/permission-groups', 'permission-groups', 'system.groups'],
  ...['公告與簽收', '員工守則', '行事曆活動', '通知設定', '意見箱管理', '操作紀錄'].map((t, i) => [
    t,
    'administration/' +
      ['announcements', 'handbooks', 'calendar', 'notifications', 'feedback', 'audit'][i],
    [
      'office-documents',
      'office-documents',
      'office-calendar',
      'office-notices',
      'office-feedback',
      'office-activity'
    ][i],
    ['content', 'content', 'calendar', 'notices', 'feedback', 'activity'][i]
  ])
]
const companyOnly = new Set(['會計與月結', '管理員帳號', '管理員權限群組'])
const paired = new Set([
  '人員列表',
  '專案建檔',
  '網域清單',
  '服務帳號與訂閱',
  '續約提醒',
  '公告與簽收',
  '員工守則',
  '行事曆活動',
  '意見箱管理',
  '操作紀錄'
])
async function fixtures(db) {
  for (const [dept, name] of [
    [81, 'QA本部'],
    [82, 'QA隔部']
  ]) {
    await db.query(
      "INSERT INTO employees(id,company_id,department_id,name,email,hire_date) VALUES($1,900,$2,$1,$3,'2020-01-01')",
      [name, dept, 'audit' + dept + '@example.test']
    )
    await db.query('INSERT INTO crm_projects(company_id,department_id,name) VALUES(900,$1,$2)', [
      dept,
      name + '專案'
    ])
    await db.query('INSERT INTO employee_feedback(employee_id,body) VALUES($1,$2)', [
      name,
      name + '意見'
    ])
    await db.query(
      "INSERT INTO office_calendar(company_id,department_id,title,body,starts,ends) VALUES(900,$1,$2,'行程',now(),now()+interval '1 hour')",
      [dept, name + '活動']
    )
    await db.query(
      "INSERT INTO office_events(company_id,department_id,actor,module,action,record_id,summary) VALUES(900,$1,'qa','calendar','create',$2,$2)",
      [dept, name + '活動']
    )
    await db.query(
      "INSERT INTO employee_publications(company_id,department_id,kind,title,body) SELECT 900,$1,kind,$2||kind,'測試' FROM unnest(ARRAY['announcement','handbook']) kind",
      [dept, name]
    )
    for (const kind of ['domain', 'subscription']) {
      const content = {
        currency: 'TWD',
        cost: '120.00',
        autoRenew: false,
        identifier: 'qa',
        cycle: '年',
        url: '',
        vault: '',
        customerId: null,
        projectId: null
      }
      await db.query(
        'INSERT INTO service_assets(kind,department_id,name,provider,owner_id,due,remind_days,content) VALUES($1,$2,$3,$4,$4,current_date,30,$5)',
        [kind, dept, name + kind, name, content]
      )
    }
  }
}
export async function verifyAdminPages({ base, db, browser }) {
  assert.equal(new Set(pages.map(([, path]) => path)).size, 38)
  await fixtures(db)
  const pw = randomBytes(24).toString('hex')
  const [account] = await db.query(
    "INSERT INTO admin_accounts(login,password_hash,company_id) VALUES('v03-pages',$1,900) RETURNING id",
    [await passwordHash(pw)]
  )
  const [group] = await db.query(
    "INSERT INTO permission_groups(code,name,created_for_company_id) VALUES('V03-QA','頁面查閱',900) RETURNING id"
  )
  const permissions = [...new Set(pages.map((p) => p[3] + '.view'))]
  permissions.push('attachments.read')
  await db.query('INSERT INTO group_permissions SELECT $1,unnest($2::text[])', [group.id, permissions])
  const [assignment] = await db.query(
    'INSERT INTO admin_group_assignments(account_id,group_id,company_id,company_wide) VALUES($1,$2,900,true) RETURNING id',
    [account.id, group.id]
  )
  const context = await browser.newContext()
  try {
    const login = await context.request.post(base + '/api/v1/admin/session/login', {
      headers: { 'x-hr-request': '1' },
      data: { login: 'v03-pages', password: pw }
    })
    assert.equal(login.status(), 200)
    const get = (url) =>
      context.request.get(url, { headers: { cookie: login.headers()['set-cookie'].split(';')[0] } })
    const page = await context.newPage()
    page.setDefaultTimeout(5500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const observed = new Map()
    for (const level of ['公司', '部門', '撤權']) {
      if (level === '部門') {
        await db.query('UPDATE admin_group_assignments SET company_wide=false WHERE id=$1', [
          assignment.id
        ])
        await db.query(
          'INSERT INTO admin_assignment_departments(assignment_id,company_id,department_id) VALUES($1,900,81)',
          [assignment.id]
        )
      }
      if (level === '撤權') {
        // A department that has no employees still has a valid, empty payroll list.
        await db.query(
          "INSERT INTO departments(id,company_id,code,name) VALUES(83,900,'QAE','待招募部門')"
        )
        await db.query(
          'UPDATE admin_assignment_departments SET department_id=83 WHERE assignment_id=$1',
          [assignment.id]
        )
        for (const resource of ['month', 'batches']) {
          const response = await get(base + '/api/v1/admin/payroll/' + resource + '?month=2026-11')
          assert.equal(response.status(), 200, await response.text())
          assert.deepEqual(await response.json(), [])
        }
        const person = await get(
          base + '/api/v1/admin/payroll/employees/' + encodeURIComponent('QA本部') + '/slips'
        )
        assert.equal(person.status(), 403)
        const denial = await person.json()
        assert.equal(denial.code, 'ADMIN_403')
        assert.ok(denial.requestId)
        await db.query('UPDATE permission_groups SET enabled=false WHERE id=$1', [group.id])
      }
      for (const [title, path, api] of pages) {
        try {
          if (level === '撤權' || (level === '部門' && companyOnly.has(title))) {
            await page.goto(base + '/#/' + path)
            await page.getByRole('heading', { name: '無法開啟此頁' }).waitFor()
            assert.equal(
              await page.getByRole('navigation').getByRole('link', { name: title, exact: true }).count(),
              0
            )
            const response = await get(observed.get(path))
            if (response.ok()) {
              const data = await response.json()
              assert.deepEqual(Array.isArray(data) ? data : (data.items ?? data.rules), [])
            } else assert.ok([403, 404].includes(response.status()), title + ' ' + response.status())
            continue
          }
          const [response] = await Promise.all([
            page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/admin/' + api),
            page.goto(base + '/#/' + path)
          ])
          assert.equal(response.status(), 200, await response.text())
          const data = await response.json()
          observed.set(path, response.url())
          await page.getByRole('navigation').getByRole('link', { name: title, exact: true }).waitFor()
          await checkAdminControls(page, title)
          if (level === '部門') assert.ok(!JSON.stringify(data).includes('QA隔部'), '包含其他部門資料')
          if (paired.has(title)) {
            assert.ok(JSON.stringify(data).includes('QA本部'), '缺少本部門測試資料')
            const rows = page.getByRole('row')
            await rows.filter({ hasText: 'QA本部' }).first().waitFor()
            if (level === '公司')
              await rows.filter({ hasText: 'QA隔部' }).first().waitFor()
            else assert.equal(await rows.filter({ hasText: 'QA隔部' }).count(), 0)
            assert.equal(
              await page.getByRole('button', {name: /^(新增網域|新增訂閱|新增草稿|新增活動|續約|下架)$/}).count(), 0,
              '唯讀帳號出現編輯操作'
            )
          }
          if (title === '人事儀表板' && level === '部門') {
            const options = await get(base + '/api/v1/admin/dashboard/options')
            assert.equal(options.status(), 200, await options.text())
            assert.deepEqual(
              (await options.json()).departments.map((d) => d.id),
              [81]
            )
            const outside = await get(
              base + '/api/v1/admin/dashboard/people?month=2026-12&departmentId=82'
            )
            assert.equal((await outside.json()).active, 0)
            await page.getByRole('combobox', { name: '統計部門' }).press('ArrowDown')
            await page.getByRole('option', { name: '工程部', exact: true }).click()
            await page.getByRole('link', { name: '假單待審' }).click()
            await page.waitForURL(
              (u) => u.hash.includes('departmentId=81') && u.hash.includes('status=pending')
            )
            assert.equal(await page.getByRole('checkbox', { name: '包含已審核紀錄' }).isChecked(), false)
            const [priorMonth] = await Promise.all([
              page.waitForResponse(r => r.url().includes('/hr/records/leave-records?') &&
                new URL(r.url()).searchParams.get('month') === '2024-02'),
              page.goto(base + '/#/hr/people/leave-records?month=2024-02&status=pending&departmentId=81')
            ])
            assert.equal(priorMonth.status(), 200)
            assert.equal(new URL(priorMonth.url()).searchParams.get('departmentId'), '81')
            assert.equal(await page.getByLabel('月份', { exact: true }).inputValue(), '2024-02')
            await page.goto(base + '/#/hr/people/schedule-review?month=2024-02&status=pending&departmentId=81')
            const [schedule] = await Promise.all([
              page.waitForResponse(r => r.url().includes('/hr/records/schedule-review?')),
              page.reload()
            ])
            const filters = new URL(schedule.url()).searchParams
            assert.deepEqual(['month','status','departmentId'].map(key=>filters.get(key)), ['2024-02','pending','81'])
            const status = page.getByRole('combobox', {name: '狀態', exact: true})
            await status.press('ArrowDown')
            const pending = page.getByRole('option', { name: '待審核', exact: true })
            await pending.waitFor()
            assert.equal(await pending.getAttribute('aria-selected'), 'true')
            await status.press('Escape')
          }
        } catch (e) {
          throw Error(level + '／' + title + '：' + e.message, { cause: e })
        }
      }
      const staff = encodeURIComponent('QA本部')
      const profileApi = base + '/api/v1/admin/hr/employees/'
      for (const resource of ['/compensation','/compensation/history','/attachments']) {
        const own = await get(profileApi + staff + resource)
        assert.equal(own.status(), level === '撤權' ? 403 : 200, await own.text())
        const other = await get(profileApi + encodeURIComponent('QA隔部') + resource)
        assert.equal(other.status(), level === '公司' ? 200 : 403, await other.text())
      }
      if (level !== '撤權') {
        await page.goto(base + '/#/hr/people/employees/' + staff)
        const tab = name => page.getByRole('tab', { name, exact: true })
        await tab('員工資料').waitFor()
        await page.getByText('員工帳號', { exact: true }).waitFor()
        const originalViewport = page.viewportSize()
        if (level === '公司') await page.setViewportSize({width:974,height:910})
        await page.locator('.employment-summary').waitFor()
        for (const name of ['員工資料','出勤設定','薪資投保','薪資單','打卡紀錄','請假紀錄','工作日誌','任職異動','附件'])
          await tab(name).waitFor()
        await tab('薪資投保').click()
        await page.getByText('薪資投保異動紀錄', {exact:true}).waitFor()
        assert.equal(await page.getByRole('button',{name:'編輯薪資投保'}).count(),0)
        await tab('薪資單').click()
        await page.getByText(/尚無已公開的薪資單/).waitFor()
        await tab('過往薪資單').click()
        await page.getByText('尚無過往薪資單').waitFor()
        for (const [name, kind] of [['打卡紀錄','clock'],['請假紀錄','leave-records'],['工作日誌','worklogs'],['任職異動','changes']]) {
          const [response] = await Promise.all([
            page.waitForResponse(r=>r.url().includes('/hr/records/'+kind+'?')),
            tab(name).click()
          ])
          assert.equal(new URL(response.url()).searchParams.get('employeeId'),'QA本部')
          assert.equal(response.status(), 200, await response.text())
          assert.ok((await response.json()).items.every(row=>row.employeeId==='QA本部'))
          if (kind === 'leave-records') {
            const pane = page.getByRole('tabpanel', {name, exact:true})
            await pane.getByRole('button', {name:'表格全螢幕'}).click()
            await pane.locator('.admin-table-panel.el-full-screen').waitFor()
            await page.keyboard.press('Escape')
            await page.locator('.admin-table-panel.el-full-screen').waitFor({state:'detached'})
          }
        }
        await tab('附件').click()
        await page.getByText('尚無附件').waitFor()
        assert.equal(await page.locator('input[type=file]').count(),0)
        if (level === '公司') {
          await page.setViewportSize({width:390,height:844})
          await tab('員工資料').click()
          await page.getByText('員工帳號', {exact:true}).waitFor()
          assert.ok(await page.evaluate(()=> document.documentElement.scrollWidth <= innerWidth+1))
          await page.setViewportSize(originalViewport)
        }
        console.log('PASS ' + level + '員工主檔 9 分頁、薪資單發布、個人工號與唯讀限制')
      }
      console.log('PASS v0.3 ' + level + '範圍 ' + pages.length + ' 頁')
    }
    assert.deepEqual(errors, [])
    const logout = await context.request.post(base + '/api/v1/admin/session/logout', {
      headers: { 'x-hr-request': '1', cookie: login.headers()['set-cookie'].split(';')[0] },
      data: {}
    })
    assert.equal(logout.status(), 200, await logout.text())
  } finally {
    await context.close()
  }
}
