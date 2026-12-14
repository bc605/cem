import { chooseAdminOption, fillAdminDate } from './admin-ui-controls.mjs'
import assert from 'node:assert/strict'
import { newDutyOptions } from '../backend/dist/duty-options.js'
import { applyDueEmployment } from '../backend/dist/employees.js'

export async function verifyPersonnelRecords({ db, page, nav, base, employeeCookie }) {
  const past = '2025-10-06',
    month = past.slice(0, 7)
  const future = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10)
  const duty = {
    kind: 'duty',
    mode: 'fixed',
    start: '09:00',
    end: '18:00',
    breakStart: '12:00',
    breakMinutes: 60,
    week: Array(7).fill('work'),
    dates: [],
    points: [801],
    leaves: [802],
    options: newDutyOptions()
  }
  duty.options.correction.enabled = true
  await db.exec(
    "INSERT INTO group_permissions VALUES(100,'attendance.view'),(100,'attendance.review'),(100,'attachments.read'),(100,'schedule.publish') ON CONFLICT DO NOTHING"
  )
  for (const [id, name, config] of [
    [801, '測試點', { kind: 'point' }],
    [
      802,
      '測試假別',
      {
        kind: 'leave',
        unit: 'hour',
        category: 'sick',
        quotaPeriod: 'year',
        limitDays: 1,
        bands: [{ upTo: null, paid: 50 }]
      }
    ],
    [803, '固定日班', duty],
    [804, '測試輪班', { ...duty, mode: 'scheduled' }]
  ]) {
    await db.query(
      "INSERT INTO attendance_settings(id,name,code,kind,starts,status,config) VALUES($1,$2,$3,$4,'2025-01-01','published',$5)",
      [id, name, 'FIX_' + id, config.kind, JSON.stringify(config)]
    )
  }
  await db.exec(`INSERT INTO attendance_assignments(employee_id,duty_id,starts,ends) VALUES('HR_E2E',803,'2025-10-06','2025-10-09');
    INSERT INTO employee_attendance_access(employee_id,starts,points,leaves) VALUES('HR_E2E','2025-01-01','{801}','{802}');
    INSERT INTO attendance_punches(id,employee_id,work_date,action,duty_id,point_id,method,occurred_at) VALUES(801,'HR_E2E','2025-10-06','out',803,801,'ip','2025-10-06T18:00:00+08:00');
    INSERT INTO employee_punch_requests(id,employee_id,work_date,action,requested_at,reason) VALUES(801,'HR_E2E','2025-10-06','in','2025-10-06T09:10:00+08:00','漏打上班卡');
    INSERT INTO leave_proofs(id,filename,media_type,content) VALUES(801,'證明.pdf','application/pdf','test');
    INSERT INTO attendance_leave_entries(id,employee_id,duty_id,leave_id,work_date,start_min,end_min,minutes,reason,proof_id) VALUES(801,'HR_E2E',803,802,'2025-10-07',540,600,60,'預約看診',801);
    INSERT INTO attendance_work_logs(id,employee_id,work_date,completed,issues,next_step,attachments,actor,proxy_reason) VALUES(801,'HR_E2E','2025-10-06','完成交接','尚待確認','明日追蹤','[]','人員驗收','');
    INSERT INTO work_log_files(id,employee_id,work_date,name,content) VALUES(801,'HR_E2E','2025-10-06','附件.txt','notes');`)
  await db.query(
    "INSERT INTO attendance_assignments(employee_id,duty_id,starts) VALUES('HR_E2E',804,$1)",
    [future]
  )
  await db.query(
    "INSERT INTO employee_schedule_days(id,employee_id,duty_id,work_date,kind,status,reason) VALUES(801,'HR_E2E',804,$1,'rest','pending','申請排休')",
    [future]
  )
  await page.reload()
  const cookie = (await page.context().cookies())
    .filter((c) => c.name === '__Host-crm_admin')
    .map((c) => c.name + '=' + c.value)
    .join('; ')
  const api = (path, data) =>
    page.request[data ? 'post' : 'get'](base + '/api/v1/admin/hr/' + path, {
      headers: { 'x-hr-request': '1', cookie },
      data
    })
  async function list(kind, m) {
    const res = await api('records/' + kind + '?month=' + m)
    assert.equal(res.status(), 200, await res.text())
    return (await res.json()).items
  }
  async function screen(name, m) {
    await nav.getByRole('link', { name, exact: true }).click()
    await page.getByRole('heading', { name, exact: true }).waitFor()
    const monthPicker = page.getByLabel('月份', { exact: true })
    await monthPicker.fill(m)
    await monthPicker.press('Enter')
    assert.equal(await monthPicker.inputValue(), m)
  }
  // 月份選擇器的浮層也有 dialog 角色，僅操作人員明細與異動視窗。
  const drawer = page.getByRole('dialog', { name: /明細$|^新增任職異動$/ })
  const openRow = async (text) =>
    page
      .getByRole('row')
      .filter({ hasText: text })
      .first()
      .getByRole('button', { name: '查看' })
      .click()
  const act = async (label, why) => {
    await drawer.getByRole('textbox', { name: '處理理由' }).fill(why)
    await drawer.getByRole('button', { name: label, exact: true }).click()
    await drawer.waitFor({ state: 'hidden' })
  }
  const decide = (kind, action) =>
    api('records/' + kind + '/801/decision', { action, reason: '驗收' })
  const raw = async () => (await db.query('SELECT * FROM attendance_punches WHERE id=801'))[0]
  const original = await raw()
  for (const kind of ['clock','leave-records','worklogs']) {
    const record = async id => {
      const res = await api('records/' + kind + '?month=' + month + '&employeeId=' + encodeURIComponent(id))
      assert.equal(res.status(), 200, await res.text())
      return (await res.json()).items
    }
    const own = await record('HR_E2E')
    assert.ok(own.length && own.every(row => row.employeeId === 'HR_E2E'))
    assert.deepEqual(await record('HR_E2'), [])
  }
  await screen('打卡紀錄', month)
  const tab = name => page.getByRole('tab',{name,exact:true}).click()
  const cell = day => page.getByRole('button',{name:'人員驗收 2025-10-' + day + ' 明細',exact:true})
  const dayDialog = page.getByRole('dialog',{name:/人員驗收 · 2025-10/})
  await cell('06').getByText('異常').waitFor()
  await cell('06').click()
  await dayDialog.getByText('上班打卡').waitFor()
  await dayDialog.getByText('2025-10-06 18:00').waitFor()
  await dayDialog.getByRole('button',{name:'關閉',exact:true}).click()
  await tab('打卡明細')
  await openRow('補卡申請')
  await act('核准', '已核對到班時間')
  assert.deepEqual(await raw(), original)
  const clock = await list('clock', month)
  assert.ok(
    clock.some((r) => r.status === 'correction' && r.detail['出勤異常'].includes('遲到 10 分鐘'))
  )
  assert.equal((await decide('clock', 'approve')).status(), 409)
  await tab('打卡概況')
  await cell('06').getByText('異常').waitFor()
  await page.getByText('10 分',{exact:true}).first().waitFor()
  console.log('PASS 打卡紀錄：保留原始下班卡、補卡核定、遲到重算與重複核定防護')
  await screen('請假紀錄', month)
  await cell('07').getByText('測試假別').waitFor()
  await cell('07').click()
  await dayDialog.getByText(/09:00–10:00/).waitFor()
  await dayDialog.getByRole('button',{name:'關閉',exact:true}).click()
  await tab('假別時數')
  await page.getByText('待審核 1 小時',{exact:true}).first().waitFor()
  await tab('請假明細')
  await page.getByText('包含已審核紀錄', { exact: true }).click()
  assert.equal(await page.getByRole('checkbox', { name: '包含已審核紀錄' }).isChecked(), false)
  await openRow('測試假別')
  await drawer.getByRole('button', { name: '證明.pdf' }).waitFor()
  const file = await api('record-files/leave-records/801')
  assert.equal((await file.json()).data, 'dGVzdA==')
  await db.exec(
    "INSERT INTO attendance_leave_entries(id,employee_id,duty_id,leave_id,work_date,start_min,end_min,minutes,reason) VALUES(802,'HR_E2E',803,802,'2025-10-07',550,600,50,'時段衝突')"
  )
  assert.equal((await decide('leave-records', 'approve')).status(), 422)
  assert.equal(
    (
      await api('records/leave-records/802/decision', {
        action: 'reject',
        reason: '時段重疊，請重送'
      })
    ).status(),
    200
  )
  await db.exec(
    "UPDATE attendance_settings SET config=jsonb_set(config,'{limitDays}','0') WHERE id=802"
  )
  assert.equal((await decide('leave-records', 'approve')).status(), 422)
  await db.exec(
    "UPDATE attendance_settings SET config=jsonb_set(config,'{limitDays}','1') WHERE id=802"
  )
  await act('核准', '已核對額度')
  await page.getByText('包含已審核紀錄', { exact: true }).click()
  assert.equal(await page.getByRole('checkbox', { name: '包含已審核紀錄' }).isChecked(), true)
  await openRow('已核准')
  await act('撤銷', '員工取消申請')
  assert.equal((await list('leave-records', month)).find((r) => r.id === '801').status, 'withdrawn')
  console.log('PASS 請假紀錄：證明讀取、重疊及額度攔截、核准與撤銷')
  await screen('工作日誌', month)
  await openRow('人員驗收')
  await drawer.getByText('完成交接', { exact: true }).waitFor()
  await drawer.getByRole('button', { name: '附件.txt' }).waitFor()
  await db.exec(
    "DELETE FROM group_permissions WHERE group_id=100 AND permission='attachments.read'"
  )
  assert.equal((await api('record-files/worklogs/801')).status(), 404)
  assert.equal((await api('record-attachments/worklogs/801')).status(), 404)
  await db.exec("INSERT INTO group_permissions VALUES(100,'attachments.read')")
  await act('退回補寫', '請補充交接對象')
  assert.equal((await decide('worklogs', 'return')).status(), 409)
  const revised = await page.request.post(base + '/api/v1/attendance/work-logs', {
    headers: { 'x-hr-request': '1', cookie: employeeCookie },
    data: {
      employeeId: 'HR_E2E',
      date: past,
      completed: '已交接給同組同仁',
      issues: '',
      nextStep: '',
      attachments: [],
      files: []
    }
  })
  assert.equal(revised.status(), 200, await revised.text())
  assert.equal((await list('worklogs', month))[0].status, 'submitted')
  assert.equal((await (await api('record-files/worklogs/801')).json()).data, 'bm90ZXM=')
  console.log('PASS 工作日誌：閱讀、附件、退回、員工重送及附件保留')
  await screen('任職異動', future.slice(0, 7))
  await page.getByRole('button', { name: '新增異動' }).click()
  await drawer.getByLabel('員工工號').fill('HR_E2E')
  await chooseAdminOption(page, drawer, '異動類型', '留停')
  await fillAdminDate(drawer, '生效日期', future)
  await drawer.getByLabel('異動原因').fill('測試預定留停')
  await drawer.getByRole('button', { name: '儲存異動' }).click()
  await drawer.waitFor({ state: 'hidden' })
  assert.ok(
    (await list('changes', future.slice(0, 7))).some(
      (r) => r.status === 'scheduled' && r.subject === '留停'
    )
  )
  assert.equal(
    (await db.query("SELECT status FROM employees WHERE id='HR_E2E'"))[0].status,
    'active'
  )
  const change = (who, type, other = {}) =>
    api('employment-changes', {
      employeeId: who,
      type,
      effectiveDate: future,
      reason: '測試任職歷程',
      ...other
    })
  assert.equal((await change('HR_E2E', 'leave')).status(), 409)
  const [source] = await db.query(
    "SELECT department_id,company_id FROM employees WHERE id='HR_E2E'"
  )
  await db.query(
    "INSERT INTO employees(id,name,company_id,department_id,hire_date) VALUES('HR_HIST','異動案例',$1,$2,'2025-01-01')",
    [source.company_id, source.department_id]
  )
  await db.exec(
    "INSERT INTO employee_credentials(employee_id,password_hash) SELECT 'HR_HIST',password_hash FROM employee_credentials WHERE employee_id='HR_E2E'"
  )
  const time = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(new Date())
  assert.equal((await change('HR_HIST', 'regular', { effectiveDate: time })).status(), 200)
  assert.equal(
    (await change('HR_HIST', 'transfer', { effectiveDate: time, departmentId: 81 })).status(),
    200
  )
  assert.equal((await change('HR_HIST', 'departed', { effectiveDate: time })).status(), 200)
  assert.equal(
    (await db.query("SELECT enabled FROM employee_credentials WHERE employee_id='HR_HIST'"))[0]
      .enabled,
    false
  )
  const history = (await list('changes', time.slice(0, 7))).filter(
    (r) => r.employeeId === 'HR_HIST'
  )
  assert.ok(['轉正', '轉調', '離職'].every((label) => history.some((h) => h.subject === label)))
  assert.equal(history.find((h) => h.subject === '轉調').detail['異動後部門／組別'], '工程部')
  console.log('PASS 任職異動：依生效日預約，生效前主檔維持在職')
  await screen('排班審核', future.slice(0, 7))
  assert.equal((await decide('schedule-review', 'publish')).status(), 422)
  await openRow('測試輪班')
  await act('核准', '同意本日排休')
  assert.equal((await list('schedule-review', future.slice(0, 7))).find(r=>r.employeeId==='HR_E2E').status, 'approved')
  await db.exec(
    "DELETE FROM group_permissions WHERE group_id=100 AND permission='schedule.publish'"
  )
  assert.equal((await decide('schedule-review', 'publish')).status(), 403)
  await db.exec("INSERT INTO group_permissions VALUES(100,'schedule.publish')")
  await openRow('已核准')
  await act('發布班表', '確認發布')
  assert.equal((await list('schedule-review', future.slice(0, 7))).find(r=>r.employeeId==='HR_E2E').status, 'published')
  await applyDueEmployment(db, future)
  assert.equal(
    (await db.query("SELECT status FROM employees WHERE id='HR_E2E'"))[0].status,
    'on_leave'
  )
  assert.ok(
    (await list('changes', future.slice(0, 7))).some(
      (r) => r.status === 'effective' && r.reason === '測試預定留停'
    )
  )
  console.log('PASS 排班審核：阻擋提前發布、核准及獨立發布，並回查留停生效歷史')
  // Restrict this company assignment to a sibling department.
  const [emp] = await db.query("SELECT company_id FROM employees WHERE id='HR_E2E'")
  const [other] = await db.query(
    "INSERT INTO departments(code,name,company_id) VALUES('SIB','平行部門',$1) RETURNING id",
    [emp.company_id]
  )
  const [assignment] = await db.query(
    'UPDATE admin_group_assignments SET company_wide=false WHERE company_id=$1 AND account_id=100 RETURNING id',
    [emp.company_id]
  )
  await db.query(
    'INSERT INTO admin_assignment_departments(assignment_id,department_id,company_id) VALUES($1,$2,$3)',
    [assignment.id, other.id, emp.company_id]
  )
  for (const k of ['clock', 'leave-records', 'worklogs', 'changes', 'schedule-review']) {
    assert.equal(
      (
        await list(k, k === 'schedule-review' || k === 'changes' ? future.slice(0, 7) : month)
      ).filter((r) => r.employeeId === 'HR_E2E').length,
      0
    )
  }
  assert.equal((await decide('clock', 'approve')).status(), 404)
  for (const k of ['clock','leave-records']) {
    const res = await api('records/'+k+'?view=month&employeeId=HR_E2E&month='+month)
    assert.equal(res.status(),200)
    assert.deepEqual(await res.json(), {items:[],total:0})
  }
  assert.equal((await api('record-files/worklogs/801')).status(), 404)
}
