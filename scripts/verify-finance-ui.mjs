import assert from 'node:assert/strict'

export async function verifyFinance({ app, db, page, nav, employeeCookie }) {
  await db.exec(
    "INSERT INTO group_permissions SELECT 100,unnest(ARRAY['master.view','master.manage','expense.view','expense.return','expense.approve','attachments.read','finance.post','finance.pay','bank.view','bank.manage','bank.reconcile','invoice.view','invoice.edit','invoice.post','invoice.receive','reports.view','books.view','books.manage','books.close','bank.transfer','assets.view','assets.manage','content.view','content.manage','calendar.view','calendar.manage','notices.view','notices.manage','feedback.view','feedback.manage','activity.view','activity.export','payroll.view','payroll.calculate']) ON CONFLICT DO NOTHING"
  )
  const [who] = await db.query("SELECT company_id, department_id FROM employees WHERE id='HR_E2E'")
  const [other] = await db.query(
    "INSERT INTO departments(company_id,code,name) VALUES($1,'FINQA','財務驗收部') RETURNING id",
    [who.company_id]
  )
  await db.query(
    "INSERT INTO employee_access_grants(employee_id,permission,company_id,department_id) VALUES('HR_E2E','expense.allocate',$1,$2)",
    [who.company_id, other.id]
  )
  await page.reload()
  const go = async (title) => {
    const link = nav.getByRole('link', { name: title, exact: true })
    const path = (await link.getAttribute('href')).split('#').at(-1).split('?')[0]
    await link.click()
    await page.locator(`.admin-page[data-page="${path}"]`).waitFor()
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  const form = page.locator('#master-form')
  const choose = async (field, label) => {
    await field.locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")][1]').click()
    await page.getByRole('option', { name: label, exact: typeof label === 'string' }).click()
  }
  await go('客戶建檔')
  await button('新增客戶').click()
  await choose(form.getByRole('combobox', { name: '公司', exact: true }), '流程驗收公司')
  await form.getByLabel('客戶名稱').fill('測試客戶')
  await form.getByLabel('帳單抬頭').fill('驗收股份有限公司')
  await button('儲存').click()
  await page.getByRole('cell', { name: '驗收股份有限公司' }).waitFor()
  await go('專案建檔')
  await button('新增專案').click()
  await choose(form.getByRole('combobox', { name: '公司', exact: true }), '流程驗收公司')
  await choose(form.getByRole('combobox', { name: '部門', exact: true }), '財務驗收部')
  await form.getByLabel('專案名稱').fill('跨部門測試專案')
  await choose(form.getByRole('combobox', { name: '關聯客戶', exact: true }), '測試客戶')
  await button('儲存').click()
  await page.getByRole('cell', { name: '跨部門測試專案' }).waitFor()
  await go('客戶建檔')
  await button('關聯專案').click()
  await page.getByRole('cell', { name: '跨部門測試專案' }).waitFor()
  const employee = async (path, method = 'GET', payload, key) => {
    const r = await app.inject({
      method,
      url: '/api/v1/' + path,
      headers: {
        cookie: employeeCookie,
        'x-hr-request': '1',
        ...(key ? { 'idempotency-key': key } : {})
      },
      payload
    })
    assert.ok(r.statusCode < 300, r.body)
    return r.json()
  }
  const options = await employee('crm-options')
  const project = options.projects.find((p) => p.name === '跨部門測試專案')
  assert.equal(project.billing_name, '驗收股份有限公司')
  const draft = await employee('expense-claims', 'POST', {
    expenseDate: '2026-12-01',
    paymentType: 'company',
    payee: project.billing_name,
    currency: 'TWD',
    evidenceIds: [],
    lines: [
      {
        category: '外勤',
        summary: '驗收差旅',
        amount: '10000.01',
        allocations: [
          { departmentId: who.department_id, projectId: null, amount: '7000.00' },
          { departmentId: other.id, projectId: project.id, amount: '3000.01' }
        ]
      }
    ]
  })
  const path = 'expense-claims/' + draft.id
  const upload = (version, name) =>
    employee(path + '/evidence', 'POST', {
      version,
      name,
      data: Buffer.from('%PDF-1.4 fixture').toString('base64')
    })
  const submit = (v, key) => employee(path + '/actions/submit', 'POST', { version: v }, key)
  await submit((await upload(draft.version, '去程.pdf')).version, 'outbound')
  await go('內部請款')
  await page.getByRole('cell', { name: 'TWD 10000.01' }).waitFor()
  const searchBar = page.locator('.art-search-bar')
  assert.equal(await searchBar.locator('select,input[type=date]').count(), 0)
  // 本測試只建立待審請款，切到已撤回以驗證非同步查詢後的空表格。
  await choose(searchBar.getByRole('combobox').first(), '已撤回')
  await searchBar.locator('.search-button').click()
  await page.waitForURL(/status=withdrawn/)
  const empty = page.locator('.art-table .el-empty').filter({ hasText: '目前沒有符合條件的請款單' })
  await empty.waitFor()
  const fits = await empty.evaluate((element) => {
    const viewport = element.closest('.el-table__body-wrapper').getBoundingClientRect()
    const content = element.getBoundingClientRect()
    return content.height > 0 && content.top >= viewport.top - 1 && content.bottom <= viewport.bottom + 1
  })
  assert.ok(fits, '請款空表格必須完整顯示圖示與文字')
  await choose(searchBar.getByRole('combobox').first(), '待審核')
  await searchBar.locator('.search-button').click()
  await page.waitForURL(/status=submitted/)
  await searchBar.locator('.reset-button').click()
  await page.waitForURL((url) => !url.hash.includes('status='))
  await searchBar.locator('.el-date-editor').first().click()
  await page.locator('.el-picker-panel:visible').waitFor()
  await page.keyboard.press('Escape')
  await button('查看').click()
  await page.getByLabel('審核意見').fill('請補回程憑證')
  await button('退回補件').click()
  await page.locator('.el-tag').getByText('待補件', { exact: true }).waitFor()
  const returned = await employee(path)
  assert.equal(returned.history[0].reason, '請補回程憑證')
  await submit((await upload(returned.version, '回程.pdf')).version, 'return-trip')
  await page.reload()
  await page.getByRole('link', { name: '回程.pdf' }).first().waitFor()
  await button('核准待過帳').click()
  await page.locator('.el-tag').getByText('核准待過帳', { exact: true }).waitFor()
  await page.reload()
  await page.locator('.el-tag').getByText('核准待過帳', { exact: true }).waitFor()
  const final = await employee(path)
  assert.deepEqual(
    [final.status, final.postingStatus, final.settlementStatus],
    ['approved', 'unposted', 'unpaid']
  )
  assert.equal(final.content.evidenceIds.length, 2)
  assert.deepEqual(
    final.content.lines[0].allocations.map((a) => a.amount),
    ['7000.00', '3000.01']
  )
  await go('帳戶與收付款')
  await button('新增帳戶').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('帳戶名稱').fill('流程驗收銀行')
  await dialog.getByLabel('期初餘額').fill('50000.00')
  await button('儲存帳戶').click()
  await dialog.waitFor({ state: 'hidden' })
  await go('內部請款')
  await button('查看').click()
  await button('確認過帳').click()
  await page.getByText('應付餘額 TWD 10000.01').waitFor()
  const account = page.getByRole('combobox', { name: '付款帳戶' })
  await choose(account, '流程驗收銀行')
  await page.getByLabel('本次付款金額').fill('4000.00')
  await button('登記付款').click()
  await page.getByText('應付餘額 TWD 6000.01').waitFor()
  if (!(await button('登記付款').isEnabled())) await choose(account, '流程驗收銀行')
  await page.getByLabel('本次付款金額').fill('6000.01')
  await button('登記付款').click()
  await page.getByText('應付餘額 TWD 0.00').waitFor()
  await go('帳戶與收付款')
  await page.getByText('39,999.99', { exact: true }).waitFor()
  await page.getByRole('tab', { name: '銀行對帳' }).click()
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  await page
    .getByPlaceholder('2026-12-09,TX001,4000.00')
    .fill(day + ',QA01,4000.00\n' + day + ',QA02,6000.01')
  await button('預覽匯入').click()
  await button('確認匯入').click()
  for (const [ref, amount] of [
    ['QA01', '4000.00'],
    ['QA02', '6000.01']
  ]) {
    const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: ref, exact: true }) })
    await choose(row.getByRole('combobox'), new RegExp(' · ' + amount.replace('.', '[.]') + '$'))
    await row.getByRole('button', { name: '配對', exact: true }).click()
    await row.getByText(/已配對 #/).waitFor()
  }
  await page.getByRole('tab', { name: '對帳歷程' }).click()
  await page.getByRole('cell', { name: 'QA02', exact: true }).waitFor()
  await go('對客請款單')
  await button('新增請款單').click()
  const drawer = page.getByRole('dialog', { name: '新增對客請款單' })
  await choose(drawer.getByRole('combobox', { name: '開單部門' }), /流程驗收公司.*財務驗收部/)
  await choose(drawer.getByRole('combobox', { name: '客戶', exact: true }), '測試客戶')
  assert.equal(await drawer.getByLabel('客戶抬頭').inputValue(), '驗收股份有限公司')
  await drawer.getByLabel('品項', { exact: true }).fill('系統建置費')
  await drawer.getByLabel('數量').fill('1.5')
  await drawer.getByLabel('單價').fill('20000')
  await choose(drawer.getByRole('combobox', { name: '預定收款帳戶' }), '流程驗收銀行')
  await drawer.getByLabel('收款資料').fill('流程驗收銀行 ／ 驗收公司')
  await button('儲存草稿').click()
  await button('預覽請款單').click()
  const preview = page.getByRole('dialog', { name: '請款單預覽' })
  await preview.getByRole('img', { name: '請款單第 1 頁', exact: true }).waitFor()
  assert.match(await preview.getByRole('link').getAttribute('href'), /^data:image\/png;base64,/)
  await preview.getByRole('button').first().click()
  await button('建立應收').click()
  await choose(page.getByRole('combobox', { name: '入帳帳戶' }), '流程驗收銀行')
  await page.getByLabel('本次收款金額').fill('12000')
  await button('登記收款').click()
  await page.locator('.el-drawer').getByText('部分收款', { exact: true }).waitFor()
  await page.locator('.el-drawer').getByText('18000.00', { exact: true }).waitFor()
  const nextMonth = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 5))
    .toISOString()
    .slice(0, 10)
  const collectionDate = page.locator('.el-drawer .el-date-editor input').first()
  await collectionDate.fill(nextMonth)
  await collectionDate.press('Enter')
  await choose(page.getByRole('combobox', { name: '入帳帳戶' }), '流程驗收銀行')
  await button('登記收款').click()
  await page.locator('.el-drawer').getByText('已結清', { exact: true }).waitFor()
  await page.locator('.el-drawer').getByRole('cell', { name: nextMonth, exact: true }).waitFor()
  await page.locator('.el-drawer__footer').getByRole('button', { name: '關閉', exact: true }).click()
  await go('帳戶與收付款')
  await page.getByText('69,999.99', { exact: true }).waitFor()
  await page.getByRole('tab', { name: '銀行對帳' }).click()
  await page.getByText('收入', { exact: true }).first().click()
  await page
    .getByPlaceholder('2026-12-09,TX001,4000.00')
    .fill(day + ',REV01,12000.00\n' + nextMonth + ',REV02,18000.00')
  await button('預覽匯入').click()
  await button('確認匯入').click()
  for (const [reference, amt] of [
    ['REV01', '12000'],
    ['REV02', '18000']
  ]) {
    const row = page
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name: reference, exact: true }) })
    await choose(row.getByRole('combobox'), new RegExp(' · ' + amt + '[.]00'))
    await row.getByRole('button', { name: '配對', exact: true }).click()
    await row.getByText(/已配對 #/).waitFor()
  }
  await page.getByText('69,999.99', { exact: true }).waitFor()
  await go('財務首頁')
  await button('帳戶餘額').click()
  await page.getByRole('cell', { name: '69999.99', exact: true }).waitFor()
  await button('查看明細').first().click()
  await page.getByText('69,999.99', { exact: true }).waitFor()
  await go('會計與月結')
  await page.getByRole('tab', { name: '會計科目' }).click()
  await button('新增科目').click()
  const subject = page.getByRole('dialog', { name: '新增科目' })
  await subject.getByLabel('代碼').fill('qaoffice')
  await subject.getByLabel('名稱').fill('驗收辦公費')
  await subject.getByRole('button', { name: '確認', exact: true }).click()
  await page.getByRole('cell', { name: '驗收辦公費' }).waitFor()
  await go('收支與報表')
  const tabs = page.getByRole('tablist')
  await tabs.getByRole('tab', { name: '損益表', exact: true }).click()
  await page
    .getByRole('tabpanel', { name: '損益表' })
    .getByRole('cell', { name: '19999.99', exact: true })
    .waitFor()
  await tabs.getByRole('tab', { name: '資產負債表', exact: true }).click()
  const balanceSheet = page.getByRole('tabpanel', { name: '資產負債表' })
  const totals = balanceSheet.getByRole('row').filter({ hasText: 'TWD' }).first()
  assert.deepEqual(await totals.getByRole('cell').allTextContents(), [
    'TWD',
    '69999.99',
    '0.00',
    '69999.99',
    '69999.99',
    '19999.99'
  ])
  await tabs.getByRole('tab', { name: '收支與現金流量' }).click()
  await page
    .getByRole('tabpanel', { name: '收支與現金流量' })
    .getByRole('cell', { name: '1999.99', exact: true })
    .waitFor()
  await page.getByRole('tab', { name: '帳戶結餘' }).click()
  await page.getByRole('cell', { name: '流程驗收銀行' }).waitFor()
  await go('網域清單')
  await button('新增網域').click()
  const asset = page.getByRole('dialog', { name: '新增', exact: true })
  await asset.getByLabel('名稱', { exact: true }).fill('qa.example.test')
  await asset.getByLabel('供應商／註冊商').fill('驗收供應商')
  const department = await db.query('SELECT name FROM departments WHERE id=$1', [who.department_id])
  await choose(asset.getByRole('combobox', { name: '歸屬部門' }), department[0].name)
  const emp = await db.query("SELECT name FROM employees WHERE id='HR_E2E'")
  await choose(asset.getByRole('combobox', { name: '負責人' }), emp[0].name)
  await asset.getByRole('button', { name: '儲存' }).click()
  await page.getByRole('cell', { name: 'qa.example.test', exact: true }).waitFor()
  await go('續約提醒')
  await page.getByRole('cell', { name: 'qa.example.test', exact: true }).waitFor()
  await page
    .getByRole('row')
    .filter({ hasText: 'qa.example.test' })
    .getByRole('button', { name: '歷程' })
    .click()
  await page
    .getByRole('dialog', { name: '歷程' })
    .getByRole('cell', { name: '建立', exact: true })
    .waitFor()
  await page
    .getByRole('dialog', { name: '歷程' })
    .getByRole('button', { name: '關閉', exact: true })
    .click()
  await go('服務帳號與訂閱')
  await button('新增訂閱').click()
  const subscription = page.getByRole('dialog', { name: '新增', exact: true })
  await subscription.getByLabel('名稱', { exact: true }).fill('驗收雲端訂閱')
  await subscription.getByLabel('供應商／註冊商').fill('測試服務商')
  await choose(subscription.getByRole('combobox', { name: '歸屬部門' }), department[0].name)
  await choose(subscription.getByRole('combobox', { name: '負責人' }), emp[0].name)
  await subscription.getByLabel('帳號識別').fill('subscription-qa')
  await subscription.getByRole('button', { name: '儲存' }).click()
  const service = page.getByRole('row').filter({ hasText: '驗收雲端訂閱' })
  await service.getByRole('button', { name: '續約' }).click()
  const renewal = page.getByRole('dialog', { name: '登記續約' })
  await renewal.getByLabel('到期日').fill(nextMonth)
  await renewal.getByLabel('到期日').press('Enter')
  await renewal.getByRole('button', { name: '儲存' }).click()
  await service.getByRole('cell', { name: nextMonth, exact: true }).waitFor()
  await go('公告與簽收')
  await button('新增草稿').click()
  const message = page.getByRole('dialog', { name: '新增', exact: true })
  await message.getByLabel('標題').fill('測試公告')
  await message.getByLabel('內容').fill('公告發布驗證')
  await message.getByRole('button', { name: '儲存' }).click()
  const row = page.getByRole('row').filter({ hasText: '測試公告' })
  await row.getByRole('button', { name: '發布', exact: true }).click()
  await page
    .getByRole('dialog', { name: '發布', exact: true })
    .getByRole('button', { name: '確認' })
    .click()
  await row.getByText('已發布', { exact: true }).waitFor()
  await go('操作紀錄')
  await page.getByRole('cell', { name: '測試公告', exact: true }).first().waitFor()
  const [csv] = await Promise.all([page.waitForEvent('download'), button('匯出紀錄').click()])
  assert.equal(csv.suggestedFilename(), '操作紀錄.csv')
  for (const [title, label] of [
    ['行事曆活動', '新增活動'],
    ['通知設定', '新增規則']
  ]) {
    await go(title)
    await button(label).waitFor()
    if (title === '行事曆活動') {
      await button('收合側欄').click()
      await nav.waitFor({ state: 'hidden' })
      await button('展開側欄').click()
      await nav.waitFor({ state: 'visible' })
    }
  }
  await go('員工守則')
  await button('新增草稿').click()
  const formDialog = page.getByRole('dialog', { name: '新增', exact: true })
  await formDialog.getByLabel('標題').fill('驗收守則')
  await formDialog.getByLabel('內容').fill('測試內容')
  await formDialog.getByRole('button', { name: '儲存' }).click()
  const handbook = page.getByRole('row').filter({ hasText: '驗收守則' })
  for (const action of ['發布', '下架']) {
    await handbook.getByRole('button', { name: action, exact: true }).click()
    await page
      .getByRole('dialog', { name: action, exact: true })
      .getByRole('button', { name: '確認' })
      .click()
  }
  await handbook.getByText('已下架', { exact: true }).waitFor()
  await go('行事曆活動')
  await button('新增活動').click()
  await formDialog.getByLabel('標題').fill('驗收行程')
  await formDialog.getByLabel('內容').fill('測試行事曆')
  await formDialog.getByRole('button', { name: '儲存' }).click()
  const eventRow = page.getByRole('row').filter({ hasText: '驗收行程' })
  await eventRow.getByRole('button', { name: '取消活動' }).click()
  await page.getByRole('dialog', { name: '取消活動' }).getByRole('button', { name: '確認' }).click()
  await eventRow.getByText('已取消', { exact: true }).waitFor()
  await go('通知設定')
  await button('新增規則').click()
  const rule = page.getByRole('dialog', { name: '通知規則' })
  await choose(rule.getByRole('combobox', { name: '公司', exact: true }), '流程驗收公司')
  await choose(rule.getByRole('combobox', { name: '部門', exact: true }), department[0].name)
  await rule.getByRole('button', { name: '儲存' }).click()
  await page.getByRole('cell', { name: '啟用', exact: true }).first().waitFor()
  await db.query('INSERT INTO employee_feedback(employee_id,body) VALUES($1,$2)', [
    'HR_E2E',
    '流程驗收意見'
  ])
  await go('意見箱管理')
  const feedback = page.getByRole('row').filter({ hasText: '流程驗收意見' })
  await feedback.getByRole('button', { name: '查看案件' }).click()
  const reply = page.getByRole('dialog', { name: '意見案件' })
  await reply.getByLabel('回覆內容').fill('已受理並完成')
  await reply.getByText('回覆後結案', { exact: true }).click()
  await reply.getByRole('button', { name: '儲存' }).click()
  await feedback.getByText('已結案', { exact: true }).waitFor()
  await go('人事儀表板')
  await page.getByRole('heading', { name: '人事概況' }).waitFor()
  const payrollMenu = nav.getByRole('button', { name: '薪資管理', exact: true })
  if ((await payrollMenu.getAttribute('aria-expanded')) !== 'true') await payrollMenu.click()
  await go('薪資作業')
  await button('試算本期').waitFor()
  await go('薪資紀錄')
  await page.getByRole('heading', { name: '薪資紀錄', exact: true }).waitFor()
  console.log('網域建檔、續約提醒與歷程通過')
  console.log('財務首頁、帳戶明細、會計科目建檔及截止日報表已驗證')
  console.log('對客請款單通過草稿、PNG 預覽、應收、分兩次收款與銀行配對')
  console.log('財務元件驗收通過，請款分次付款至結清，兩筆銀行明細配對完成')
}
