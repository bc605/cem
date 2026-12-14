import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { seed } from '../src/mock/hr'
import { cloneRecord } from '../src/api/hr/clone'
import {
  buildOrganizationTree,
  organizationHeadcount,
  organizationManagementTarget,
  organizationRepository,
  unitEmployees
} from '../src/api/hr/organization'
import { groupRepository } from '../src/api/hr/groups'
import { canVisit } from '../src/api/hr/permissions'
import { hrRoutes } from '../src/router/modules/hr'
import { filterHrMenuForRole, isHrWorkspaceTabAllowed } from '../src/utils/navigation/hr-workspace'
import { createLeaveApplication, reviewLeaveApplication } from '../src/api/hr/leave'
import { buildPeopleReport } from '../src/api/hr/reports'

test('ORG-01 公司、部門、組別維持合法父層且代碼不可重複', () => {
  const state = seed()
  assert.equal(state.schemaVersion, 7)
  assert.ok(state.organizations.filter((unit) => unit.type === 'company').length >= 2)
  assert.throws(
    () =>
      organizationRepository.save(state, {
        code: 'BAD',
        name: '錯誤組別',
        type: 'team',
        parentId: 'C-HG',
        status: '啟用',
        order: 10,
        ownerId: '',
        activeFrom: '2026-09-15',
        inactiveFrom: '',
        note: ''
      }),
    /組別必須隸屬部門/
  )
  assert.throws(
    () =>
      organizationRepository.save(state, {
        code: 'HG',
        name: '重複公司',
        type: 'company',
        parentId: '',
        status: '啟用',
        order: 30,
        ownerId: '',
        activeFrom: '2026-09-15',
        inactiveFrom: '',
        note: ''
      }),
    /代碼不可重複/
  )
})

test('ORG-02 停用有員工引用的部門只改狀態並保留員工與歷史', () => {
  const state = seed()
  const department = state.organizations.find((unit) => unit.id === 'D-CS')!
  const before = cloneRecord(state.employees)
  assert.ok(unitEmployees(state, department).length > 0)
  organizationRepository.disable(state, department.id)
  assert.equal(department.status, '停用')
  assert.deepEqual(state.employees, before)
  assert.ok(state.employmentEvents.length >= state.employees.length)
})

test('EMP-01 公司與部門必填，組別可空白且不相容階層拒絕保存', () => {
  const state = seed()
  const employee = state.employees.find((item) => item.id === 'A0018')!
  groupRepository.savePerson(state, {
    id: employee.id,
    name: employee.name,
    dept: '行政部',
    title: employee.title,
    status: employee.status,
    from: '2026-09-15',
    to: '',
    companyId: 'C-CS',
    departmentId: 'D-ADM',
    teamId: '',
    phone: employee.phone,
    email: employee.email,
    emergencyContact: employee.emergencyContact,
    hireDate: employee.hireDate,
    supervisorId: '',
    updatedAt: '2026-09-15'
  })
  assert.equal(state.employeeVersions.at(-1)?.profile.teamId, '')
  const before = state.employeeVersions.length
  const current = state.employeeVersions.at(-1)!.profile
  assert.throws(
    () =>
      groupRepository.savePerson(state, {
        id: current.id,
        name: current.name,
        dept: current.dept,
        title: current.title,
        status: current.status,
        from: '2026-09-16',
        to: '',
        companyId: current.companyId,
        departmentId: 'D-MKT',
        teamId: '',
        phone: current.phone,
        email: current.email,
        emergencyContact: current.emergencyContact,
        hireDate: current.hireDate,
        supervisorId: current.supervisorId,
        updatedAt: '2026-09-16'
      }),
    /部門與公司不相容/
  )
  assert.equal(state.employeeVersions.length, before)
})

test('EMP-03 帳號狀態與重設稽核齊全，序列化資料沒有密碼欄位', () => {
  const state = seed()
  assert.ok(state.accounts.some((account) => account.status === '停用'))
  assert.ok(state.accountAudit.some((item) => item.action === '重設' && item.outcome === '成功'))
  assert.doesNotMatch(JSON.stringify(state), /password|密碼值|明碼/i)
})

test('ATT-02 組織不承載出勤設定，所有既有指派仍逐位員工保存', () => {
  const state = seed()
  assert.ok(state.groupAssignments.length >= 4)
  assert.ok(state.groupAssignments.every((item) => !!item.employeeId && !!item.groupId))
  assert.ok(state.organizations.every((unit) => !('groupId' in unit)))
})

test('IA-01 新路由權限只開放相符 HR 區域', () => {
  assert.equal(canVisit('hr', '/hr/organization/companies'), true)
  assert.equal(canVisit('hr', '/hr/attendance/workdays'), true)
  assert.equal(canVisit('hr', '/hr/payroll'), false)
  assert.equal(canVisit('payroll', '/hr/people/employees/A0007'), true)
  assert.equal(canVisit('payroll', '/hr/people/employees'), false)
})

test('ORG-04 組織圖預設單一公司且依公司→部門→組別連成完整樹', () => {
  const state = seed()
  const tree = buildOrganizationTree(state, { companyId: 'C-HG' })
  assert.equal(tree.length, 1)
  assert.equal(tree[0].unit.id, 'C-HG')
  assert.deepEqual(
    tree[0].children.map((node) => node.unit.id),
    ['D-MKT', 'D-CS']
  )
  assert.equal(tree[0].children[0].children[0].unit.id, 'T-SEO')
})

test('ORG-05 直屬與含下層人數分開，未分組員工只算部門直屬', () => {
  const state = seed()
  const company = state.organizations.find((unit) => unit.id === 'C-CS')!
  const department = state.organizations.find((unit) => unit.id === 'D-ADM')!
  const team = state.organizations.find((unit) => unit.id === 'T-SEO')!
  assert.deepEqual(organizationHeadcount(state, company), { directCount: 0, totalCount: 2 })
  assert.deepEqual(organizationHeadcount(state, department), { directCount: 1, totalCount: 1 })
  assert.deepEqual(organizationHeadcount(state, team), { directCount: 1, totalCount: 1 })
})

test('ORG-06 點擊不同層級節點會帶代碼前往對應管理頁', () => {
  const state = seed()
  const samples = ['C-HG', 'D-MKT', 'T-SEO'].map(
    (id) => state.organizations.find((unit) => unit.id === id)!
  )
  assert.deepEqual(samples.map(organizationManagementTarget), [
    { name: 'HrCompanies', query: { q: 'HG' } },
    { name: 'HrDepartments', query: { q: 'MKT' } },
    { name: 'HrTeams', query: { q: 'SEO' } }
  ])
})

test('ORG-07 搜尋保留完整祖先路徑，停用節點預設隱藏且可切換顯示', () => {
  const state = seed()
  assert.equal(
    buildOrganizationTree(state, { companyId: 'C-CS' })[0].children[1].children.length,
    0
  )
  const match = buildOrganizationTree(state, {
    companyId: 'C-CS',
    keyword: 'OLD',
    includeInactive: true
  })
  assert.equal(match[0].unit.id, 'C-CS')
  assert.equal(match[0].children[0].unit.id, 'D-PRD')
  assert.equal(match[0].children[0].children[0].unit.id, 'T-OLD')
})

test('SHELL-01 正式 HR 頁面不含測試角色、展示日期、原型警示與固定月份', () => {
  const viewRoot = new URL('../src/views/hr/', import.meta.url)
  const files = readdirSync(viewRoot, { recursive: true })
    .filter(
      (file) => typeof file === 'string' && file.endsWith('.vue') && !file.includes('dev-tools')
    )
    .map((file) => readFileSync(new URL(file.replaceAll('\\', '/'), viewRoot), 'utf8'))
    .join('\n')
  assert.doesNotMatch(
    files,
    /模擬檢視角色|展示日期|SEPTEMBER|2026 年 9 月|第一階段原型|本機原型|僅本機保存/
  )
  const defaults = readFileSync(new URL('../src/config/setting.ts', import.meta.url), 'utf8')
  assert.match(defaults, /systemThemeType:\s*SystemThemeEnum\.LIGHT/)
  assert.match(defaults, /systemThemeMode:\s*SystemThemeEnum\.LIGHT/)
})

test('P10-UI-01 HR 使用繁中元件語系且主管空值提示為請選擇', () => {
  const app = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8')
  const profile = readFileSync(
    new URL('../src/views/hr/employee-profile/index.vue', import.meta.url),
    'utf8'
  )
  assert.match(app, /element-plus\/es\/locale\/lang\/zh-tw/)
  assert.match(profile, /v-model="draft\.supervisorId" clearable placeholder="請選擇"/)
})

test('P10-UI-02 HR 業務畫面不顯示內部規格代號', () => {
  const viewRoot = new URL('../src/views/hr/', import.meta.url)
  const files = readdirSync(viewRoot, { recursive: true })
    .filter((file) => typeof file === 'string' && file.endsWith('.vue'))
    .map((file) => readFileSync(new URL(file.replaceAll('\\', '/'), viewRoot), 'utf8'))
    .join('\n')
  const workdayApi = readFileSync(new URL('../src/api/hr/workdays.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(`${files}\n${workdayApi}`, /TBD-\d+|PROTO-\d+|P10-[A-Z]+-\d+/)
})

test('P10-UI-03 一般人資選單與工作頁籤不保留未授權入口', () => {
  const filtered = filterHrMenuForRole([hrRoutes], 'hr')
  const paths: string[] = []
  const collect = (items: typeof filtered, parent = '') => {
    items.forEach((item) => {
      const path = item.path.startsWith('/')
        ? item.path
        : `${parent}/${item.path}`.replace(/\/{2,}/g, '/')
      paths.push(path)
      if (item.children) collect(item.children, path)
    })
  }
  collect(filtered)
  assert.ok(paths.includes('/hr/organization/companies'))
  assert.ok(paths.includes('/hr/attendance/workdays'))
  assert.ok(!paths.includes('/hr/payroll'))
  assert.ok(!paths.includes('/hr/system'))
  assert.equal(isHrWorkspaceTabAllowed('hr', '/hr/dev-tools'), false)
  assert.equal(isHrWorkspaceTabAllowed('hr', '/hr/access-denied'), false)
  assert.equal(isHrWorkspaceTabAllowed('hr', '/hr/system'), false)
  assert.equal(isHrWorkspaceTabAllowed('hr', '/hr/dashboard'), true)
})

test('P10-FUNC-01 假勤與系統頁提供可核對資料且沒有假完成按鈕', () => {
  const source = readFileSync(new URL('../src/views/hr/scope/index.vue', import.meta.url), 'utf8')
  assert.match(source, /送出申請/)
  assert.match(source, /reviewLeave/)
  assert.match(source, /額度流水/)
  assert.match(source, /角色權限/)
  assert.match(source, /最近操作紀錄/)
  assert.doesNotMatch(source, /完成流程檢查|完成權限盤點/)

  const applications: Parameters<typeof createLeaveApplication>[0] = []
  const ledger: Parameters<typeof reviewLeaveApplication>[1] = []
  const application = createLeaveApplication(
    applications,
    {
      employee: 'A0012 王建翔',
      leaveType: '特別休假',
      from: '2026-09-15',
      to: '2026-09-15',
      hours: 8,
      reason: '家庭行程'
    },
    'L-TEST-001'
  )
  assert.equal(application.status, '待審核')
  reviewLeaveApplication(application, ledger, true, '2026-09-15')
  assert.equal(application.status, '已核准')
  assert.deepEqual(ledger[0], {
    at: '2026-09-15',
    employee: 'A0012 王建翔',
    leaveType: '特別休假',
    change: -8,
    note: 'L-TEST-001'
  })
  assert.throws(() => reviewLeaveApplication(application, ledger, false), /已完成審核/)
})

test('P10-FUNC-02 人事報表含核心摘要、部門人數與異動並保留通知', () => {
  const source = readFileSync(
    new URL('../src/views/hr/notifications/index.vue', import.meta.url),
    'utf8'
  )
  assert.match(source, /在職人數/)
  assert.match(source, /各部門人數/)
  assert.match(source, /最近人員異動/)
  assert.match(source, /班表發布通知/)
  assert.doesNotMatch(source, /salary|payroll/)
  const report = buildPeopleReport(seed())
  assert.equal(report.summary.active, 4)
  assert.ok(report.departments.some((row) => row.department === '客服部' && row.active > 0))
  assert.ok(report.recentChanges.length > 0)
  assert.doesNotMatch(JSON.stringify(report), /salary|payroll|adjustment|固定金額|本薪/i)
})
