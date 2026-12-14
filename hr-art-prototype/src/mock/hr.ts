import type { Setting, Employee, HrState } from '@/types/hr'
import { migrateHrState } from '@/api/hr/migration'
export function seed(): HrState {
  return migrateHrState(seedLegacy())
}
export function seedLegacy(): HrState {
  const state: HrState = {
    schemaVersion: 2,
    organizations: [],
    employmentEvents: [],
    expectedWorkdays: [],
    workdayRevisions: [],
    workdayClosedPeriods: [],
    groups: [],
    groupAssignments: [],
    assignmentEnds: [],
    accounts: [],
    accountAudit: [],
    employeeVersions: [],
    settings: [
      {
        id: 'S1',
        familyId: 'S1',
        version: 1,
        to: '',
        kind: '班別範本',
        name: '固定日班 v1',
        detail: '09:00–18:00 · 休息 1 小時 · 週一至週五',
        from: '2026-09-01',
        active: true
      },
      {
        id: 'S2',
        familyId: 'S2',
        version: 1,
        to: '',
        kind: '班別範本',
        name: '客服晚班 v1',
        detail: '14:00–23:00 · 休息 1 小時 · 排班制',
        from: '2026-09-01',
        active: true
      },
      {
        id: 'L1',
        familyId: 'L1',
        version: 1,
        to: '',
        kind: '打卡地點',
        name: '台北總公司',
        detail: '台北辦公室 · 示範地點',
        from: '2026-09-01',
        active: true
      },
      {
        id: 'L2',
        familyId: 'L2',
        version: 1,
        to: '',
        kind: '打卡地點',
        name: '核准遠端',
        detail: '依個人核准的遠端地點',
        from: '2026-09-01',
        active: true
      },
      {
        id: 'M1',
        familyId: 'M1',
        version: 1,
        to: '',
        kind: '打卡方式',
        name: 'Wi-Fi 驗證',
        detail: '辦公室網路 · 僅模擬',
        from: '2026-09-01',
        active: true
      },
      {
        id: 'M2',
        familyId: 'M2',
        version: 1,
        to: '',
        kind: '打卡方式',
        name: '遠端 IP 驗證',
        detail: '核准 IP · 僅模擬',
        from: '2026-09-01',
        active: true
      },
      {
        id: 'V1',
        familyId: 'V1',
        version: 1,
        to: '',
        kind: '假別規則',
        name: '特休 v1',
        detail: '時數流水帳 · 待正式規則覆核',
        from: '2026-09-01',
        active: true
      },
      {
        id: 'P1',
        familyId: 'P1',
        version: 1,
        to: '',
        kind: '薪資項目',
        name: '月薪 v1',
        detail: '固定本薪 · 本階段不計稅費與法定扣款',
        from: '2026-09-01',
        active: true
      }
    ] as Setting[],
    employees: [
      {
        id: 'A0007',
        workMode: 'fixed',
        to: '',
        name: '陳品妤',
        dept: '行銷部',
        title: 'SEO 專員',
        status: '在職',
        shift: 'S1',
        location: 'L2',
        method: 'M2',
        leave: 'V1',
        pay: 'P1',
        eligible: [],
        from: '2026-09-01',
        salary: 42000
      },
      {
        id: 'A0012',
        workMode: 'scheduled',
        to: '',
        name: '王建翔',
        dept: '客服部',
        title: '客服專員',
        status: '在職',
        shift: 'S2',
        location: 'L1',
        method: 'M1',
        leave: 'V1',
        pay: 'P1',
        eligible: ['S1', 'S2'],
        from: '2026-09-01',
        salary: 38000
      },
      {
        id: 'A0018',
        workMode: 'fixed',
        to: '',
        name: '林書妍',
        dept: '行政部',
        title: '行政專員',
        status: '在職',
        shift: 'S1',
        location: 'L1',
        method: 'M1',
        leave: 'V1',
        pay: 'P1',
        eligible: [],
        from: '2026-09-01',
        salary: 40000
      },
      {
        id: 'A0021',
        workMode: 'scheduled',
        to: '',
        name: '周宇恩',
        dept: '客服部',
        title: '客服專員',
        status: '留停',
        shift: 'S2',
        location: 'L1',
        method: 'M1',
        leave: 'V1',
        pay: 'P1',
        eligible: ['S2'],
        from: '2026-09-01',
        salary: 0
      },
      {
        id: 'A0024',
        workMode: 'fixed',
        to: '',
        name: '高以安',
        dept: '產品部',
        title: '產品設計師',
        status: '在職',
        shift: 'S1',
        location: 'L2',
        method: 'M2',
        leave: 'V1',
        pay: 'P1',
        eligible: [],
        from: '2026-09-01',
        salary: 50000
      }
    ] as Employee[],
    assignments: [] as { at: string; employee: string; before: Employee; after: Employee }[],
    attendance: [
      {
        id: 'C1',
        employee: 'A0012',
        date: '2026-09-04',
        raw: '09:02 上班；缺下班卡',
        request: '18:05 下班（忘記打卡）',
        status: '待審核',
        decision: ''
      },
      {
        id: 'C2',
        employee: 'A0018',
        date: '2026-09-04',
        raw: '缺上班卡；18:01 下班',
        request: '09:00 上班（設備故障）',
        status: '待審核',
        decision: ''
      }
    ],
    schedule: [] as {
      employee: string
      date: string
      shift: string
      name: string
      status: string
    }[],
    closed: false,
    payroll: [] as {
      id: string
      at: string
      rows: { id: string; name: string; base: number; adjustment: number; total: number }[]
      total: number
    }[],
    adjustments: {} as Record<string, number>,
    logs: [] as { at: string; action: string }[],
    notices: [] as { at: string; text: string; recipients: string[] }[],
    clockPoints: [],
    leaveTypes: [],
    leaveRequests: [],
    scheduleRequests: [],
    workLogs: [],
    changeRecords: [],
    clockEvents: [],
    clockCorrections: [],
    leaveLedger: []
  }
  state.employeeVersions = state.employees.map((e) => ({
    id: 'initial-' + e.id,
    employeeId: e.id,
    recordedAt: '2026-09-01T00:00:00Z',
    profile: JSON.parse(JSON.stringify(e)) as Employee
  }))
  return state
}
