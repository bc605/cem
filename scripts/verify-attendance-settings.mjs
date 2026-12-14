import { chooseAdminOption } from './admin-ui-controls.mjs'
import assert from 'node:assert/strict'
import { annualRemaining, resolveDuty } from '../backend/dist/attendance-work.js'
import { standardAnnual } from '../backend/dist/annual-entitlement.js'

export async function verifyAttendanceSettings({ db, page, nav, base }) {
  await db.exec(`INSERT INTO group_permissions VALUES(100,'attendance.view'),(100,'attendance.review'),(100,'attendance.create'),(100,'attendance.edit'),(100,'attendance.publish'),(100,'schedule.publish') ON CONFLICT DO NOTHING;
    INSERT INTO employees(id,company_id,department_id,name,hire_date) VALUES('SETUP_E2E',900,81,'出勤驗收員','2020-01-01')`)
  await page.reload()
  const cookie = (await page.context().cookies())
    .filter((c) => c.name === '__Host-crm_admin')
    .map((c) => c.name + '=' + c.value)
    .join('; ')
  const reason = '出勤設定驗收',
    starts = '2025-01-01',
    owner = { companyId: 900, departmentId: null }
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  const employeeId = 'SETUP_E2E'
  async function api(path, data, expected = 200) {
    const res = await page.request[data ? 'post' : 'get'](
      base + '/api/v1/admin/hr/attendance/' + path,
      { headers: { cookie, 'x-hr-request': '1' }, data }
    )
    assert.equal(res.status(), expected, path + ' ' + (await res.text()))
    return res.json()
  }
  const save = (name, config, extra = {}) =>
    api('settings', { ...owner, name, starts, ends: null, config, reason, ...extra })
  const publish = (row) =>
    api('settings/' + row.id + '/status', { status: 'published', revision: row.revision, reason })
  async function screen(name) {
    const link = nav.getByRole('link', { name, exact: true })
    if (!(await link.isVisible())) await nav.getByRole('button', { name: '出勤設定' }).click()
    await link.click()
    await page.getByRole('heading', { name, exact: true }).waitFor()
    if (name !== '排班管理')
      await chooseAdminOption(page, page, '設定範圍', '驗收公司／公司共用')
    const viewport = page.viewportSize()
    await page.setViewportSize({width:390,height:844})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' 手機版寬度溢出')
    await page.setViewportSize(viewport)
  }
  async function reloadScope() {
    await page.reload()
    await chooseAdminOption(page, page, '設定範圍', '驗收公司／公司共用')
  }
  async function confirmReason() {
    const box = page.locator('.el-message-box')
    await box.getByRole('textbox').fill(reason)
    await box.getByRole('button', { name: '確認儲存' }).click()
    await box.waitFor({ state: 'hidden' })
  }
  const dialog = page.getByRole('dialog')
  await screen('打卡點設定')
  await page.getByRole('button', { name: /新增打卡點/ }).click()
  await dialog.getByLabel('打卡點名稱').fill('出勤驗收打卡點')
  await dialog.getByLabel('緯度', { exact: true }).fill('25.01')
  await dialog.getByLabel('經度', { exact: true }).fill('121.51')
  await dialog.getByRole('button', { name: '儲存草稿' }).click()
  await confirmReason()
  await dialog.waitFor({ state: 'hidden' })
  const pointRow = page.getByRole('row').filter({ hasText: '出勤驗收打卡點' })
  await pointRow.getByRole('button', { name: '發布' }).click()
  await confirmReason()
  await pointRow.getByText('已發布', { exact: true }).waitFor()
  const point = (await api('settings')).find((x) => x.name === '出勤驗收打卡點')
  for (const [lat, passed] of [
    [25.01, true],
    [26, false]
  ])
    assert.equal(
      (await api('test-point', { id: point.id, method: 'gps', lat, lon: 121.51 })).passed,
      passed
    )
  await api('settings/' + point.id + '/status', { status: 'published', revision: 1, reason }, 422)
  const alternate = await save('網路打卡點', {
    ...point.config,
    methods: ['ip', 'wifi'],
    networks: ['192.0.2.0/24'],
    ssids: ['HR-QA']
  })
  for (const [method, sample, passed] of [
    ['ip', { ip: '192.0.2.7' }, true],
    ['ip', { ip: '198.51.100.8' }, false],
    ['wifi', { ssid: 'HR-QA' }, true],
    ['wifi', { ssid: '其他網路' }, false]
  ]) {
    assert.equal((await api('test-point', { id: alternate.id, method, ...sample })).passed, passed)
  }
  console.log('PASS 打卡點設定：建立、發布、範圍內外比對、過期版本攔截')
  await screen('假別管理')
  const leaveConfig = {
    kind: 'leave',
    category: 'sick',
    unit: 'hour',
    limitDays: 30,
    bonus: 'protect',
    bands: [{ upTo: null, paid: 50 }],
    quotaPeriod: 'year',
    notice: '',
    proof: '',
    requiresProof: true
  }
  const leave = await publish(await save('驗收病假', leaveConfig))
  const annualLeave = await publish(
    await save('驗收特休日', {
      ...leaveConfig,
      category: 'annual',
      requiresProof: false,
      limitDays: null,
      bands: [{ upTo: null, paid: 100 }]
    })
  )
  const groupConfig = {
    kind: 'leaveGroup',
    members: [
      { definitionId: leave.id, key: leave.code, name: leave.name, rule: leaveConfig },
      {
        definitionId: annualLeave.id,
        key: annualLeave.code,
        name: annualLeave.name,
        rule: annualLeave.config
      }
    ]
  }
  const group = await publish(await save('驗收群組', groupConfig))
  await reloadScope()
  await page.getByRole('button', { name: '驗收病假', exact: true }).click()
  assert.equal((await dialog.locator('input[type=checkbox]:checked').count()) > 0, true)
  await dialog.getByRole('button', { name: '關閉', exact: true }).last().click()
  await page.getByRole('tab', { name: '假別群組' }).click()
  await page.getByRole('button', { name: '驗收群組', exact: true }).click()
  await dialog.getByRole('tab', { name: leave.name }).waitFor()
  await dialog.getByRole('button', { name: '關閉', exact: true }).last().click()
  await api(
    'settings/' + leave.id + '/status',
    { status: 'retired', revision: leave.revision, reason },
    422
  )
  console.log('PASS 假別管理：證明必填、已發布群組、引用保護')
  await screen('特休管理')
  await page.getByRole('button', { name: '新增特休規則' }).click()
  await dialog.getByLabel('規則名稱').fill('驗收特休')
  await dialog.getByText('曆年制（每年一月起）', { exact: true }).click()
  await dialog.getByRole('button', { name: '儲存', exact: true }).click()
  await confirmReason()
  await dialog.waitFor({ state: 'hidden' })
  const annual = (await api('annual-policies')).rules.find((x) => x.name === '驗收特休')
  assert.equal(annual.config.mode, 'calendar')
  await api(
    'annual-policies',
    { ...owner, name: '驗收特休', starts: date, config: standardAnnual, reason },
    422
  )
  console.log('PASS 特休管理：建立曆年制、核對額度及重複生效日')
  await screen('值班管理')
  const dutyConfig = {
    kind: 'duty',
    mode: 'scheduled',
    start: '22:00',
    end: '07:00',
    breakStart: '02:00',
    breakMinutes: 60,
    week: Array(7).fill('work'),
    dates: [],
    points: [],
    leaves: []
  }
  const shift = await publish(await save('驗收跨日輪班', dutyConfig))
  await reloadScope()
  await page.getByRole('button', { name: '驗收跨日輪班' }).click()
  await dialog.locator('input').filter({ visible: true }).first().waitFor()
  assert.ok(
    await dialog.locator('input').evaluateAll((inputs) => inputs.some((el) => el.value === '22:00'))
  )
  await dialog.getByRole('button', { name: '關閉', exact: true }).last().click()
  const access = {
    employeeId,
    date,
    points: [point.id],
    leaves: [group.id],
    annualId: annual.id,
    dutyId: shift.id,
    dutyEnds: null,
    previousStart: null,
    previousDuty: null,
    revision: 0,
    reason
  }
  await api('employee-access', access)
  const active = await api('employee-access?employeeId=' + employeeId + '&date=' + date)
  assert.equal(active.duty.dutyId, shift.id)
  assert.deepEqual(active.leaves, [group.id])
  assert.equal(
    (await api('employee-access?employeeId=' + employeeId + '&date=2024-01-01')).duty,
    null
  )
  assert.ok((await api('employee-access/history?employeeId=' + employeeId)).length)
  await api('employee-access', access, 422)
  await api(
    'settings/' + point.id + '/status',
    { status: 'retired', revision: point.revision, reason },
    422
  )
  await api(
    'annual-policies',
    {
      id: annual.id,
      name: annual.name,
      starts: annual.starts,
      revision: annual.revision,
      config: standardAnnual,
      reason
    },
    422
  )
  console.log('PASS 值班管理：跨日輪班、四項同日指派、生效前後、歷程及引用保護')
  await screen('排班管理')
  await page.getByRole('button', { name: '新增排班' }).click()
  await dialog.getByRole('combobox').first().click()
  await page.getByRole('option').filter({ hasText: employeeId }).click()
  await dialog.getByRole('button', { name: '取消' }).click()
  const day = new Date(date + 'T00:00:00Z')
  day.setUTCMonth(day.getUTCMonth() + 1, 15)
  const future = day.toISOString().slice(0, 10),
    month = future.slice(0, 7)
  const plan = { employeeId, dates: [future], kind: 'work', reason }
  assert.equal((await resolveDuty(db, employeeId, future)).day, 'unplanned')
  await api('schedule-days', plan)
  assert.equal((await resolveDuty(db, employeeId, future)).day, 'unplanned')
  await api('schedule-days', plan, 422)
  const list = async () =>
    (await api('schedule-days?month=' + month)).filter((r) => r.employeeId === employeeId)
  const [draft] = await list()
  assert.equal(draft.status, 'draft')
  await api('schedule-days/decision', { ids: [draft.id], action: 'publish', opinion: reason })
  assert.equal((await list())[0].status, 'published')
  await api('schedule-days', plan, 422)
  await api('schedule-days', { ...plan, kind: 'rest' })
  const pending = (await list()).find((r) => r.status === 'pending')
  await api(
    'schedule-days/decision',
    { ids: [pending.id], action: 'publish', opinion: reason },
    422
  )
  async function review(kind, id, action) {
    const res = await page.request.post(
      base + '/api/v1/admin/hr/records/' + kind + '/' + id + '/decision',
      { headers: { cookie, 'x-hr-request': '1' }, data: { action, reason } }
    )
    assert.equal(res.status(), 200, await res.text())
  }
  await review('schedule-review', pending.id, 'approve')
  assert.equal((await resolveDuty(db, employeeId, future)).day, 'work')
  await api('schedule-days/decision', { ids: [pending.id], action: 'publish', opinion: reason })
  assert.equal((await resolveDuty(db, employeeId, future)).day, 'rest')
  assert.equal((await list()).find((r) => r.id === draft.id).status, 'superseded')
  const leaveDay = month + '-16'
  await api('schedule-days', { ...plan, dates: [leaveDay] })
  await api('schedule-days/decision', {
    ids: [(await list()).find((r) => r.date === leaveDay).id],
    action: 'publish',
    opinion: reason
  })
  const balance = () => annualRemaining(db, employeeId, leaveDay)
  const before = await balance()
  const [entry] = await db.query(
    `INSERT INTO attendance_leave_entries(employee_id,duty_id,leave_id,member_key,member_rule,member_name,work_date,start_min,end_min,minutes,reason) VALUES($1,$2,$3,$4,$5,$6,$7,1320,1380,60,$8) RETURNING id`,
    [
      employeeId,
      shift.id,
      group.id,
      annualLeave.code,
      JSON.stringify(annualLeave.config),
      annualLeave.name,
      leaveDay,
      reason
    ]
  )
  assert.ok(Math.abs(before - (await balance()) - 0.125) < 1e-8)
  await review('leave-records', entry.id, 'approve')
  assert.ok(Math.abs(before - (await balance()) - 0.125) < 1e-8)
  await review('leave-records', entry.id, 'withdraw')
  assert.equal(await balance(), before)
  console.log('PASS 跨模組：核准後發布、取代舊班次、特休預扣與核准扣一次、撤銷返還')
  await page.goto(base + '/#/hr/attendance-settings/schedule?month=' + month)
  await page
    .getByRole('row')
    .filter({ hasText: employeeId })
    .filter({ hasText: '已發布' })
    .first()
    .waitFor()
  await page.goto(base + '/#/hr/people/employees/' + employeeId)
  await page.getByRole('tab', { name: '出勤設定', exact: true }).click()
  await page.getByText('驗收跨日輪班', { exact: false }).first().waitFor()
  await page.getByRole('tab', { name: '紀錄', exact: true }).click()
  await page.getByRole('row').filter({ hasText: '驗收跨日輪班' }).waitFor()
  const expired = await publish(
    await save('歷史打卡點', point.config, { starts: '2023-01-01', ends: '2023-12-31' })
  )
  await db.query(
    "INSERT INTO employee_attendance_access(employee_id,starts,points,leaves) VALUES($1,'2023-01-01',$2,'{}')",
    [employeeId, [expired.id]]
  )
  const retired = await api('settings/' + expired.id + '/status', {
    status: 'retired',
    revision: expired.revision,
    reason
  })
  assert.equal(retired.status, 'retired')
  assert.equal(
    (await api('employee-access?employeeId=' + employeeId + '&date=2023-06-15')).points[0],
    expired.id
  )
  const deptOnly = await save('部門限定點', point.config, { departmentId: 82 })
  await api('employee-access', { ...access, points: [deptOnly.id] }, 422)
  const [assignment] = await db.query(
    'UPDATE admin_group_assignments SET company_wide=false WHERE account_id=100 AND company_id=900 RETURNING id'
  )
  await db.query(
    'INSERT INTO admin_assignment_departments(assignment_id,company_id,department_id) VALUES($1,900,81)',
    [assignment.id]
  )
  assert.equal(
    (await api('settings')).some((s) => s.id === deptOnly.id),
    false
  )
  await api(
    'settings',
    { ...owner, name: '無公司維護權', starts, ends: null, config: point.config, reason },
    403
  )
  await db.query('DELETE FROM admin_assignment_departments WHERE assignment_id=$1', [assignment.id])
  await db.query('UPDATE admin_group_assignments SET company_wide=true WHERE id=$1', [
    assignment.id
  ])
  await page.goto(base + '/#/hr/people/employees/HR_E2E')
  console.log('PASS 排班管理：範圍內人選、草稿、獨立發布、日期衝突、待審禁止發布及主檔歷程')
}
