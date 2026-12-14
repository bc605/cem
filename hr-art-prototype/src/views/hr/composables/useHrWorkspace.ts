import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useHrStore } from '@/store/modules/hr'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { Employee, Setting } from '@/api/hr/domain'
import { resolveEmployee, assignmentStatus, settingStatus } from '@/api/hr/effective-period'
import { can, canVisit } from '@/api/hr/permissions'
import type { PersonInput } from '@/types/hr'
import { accountStatus } from '@/api/hr/accounts'
import { groupStatus, resolveGroup } from '@/api/hr/groups'

export function useHrWorkspace() {
  const store = useHrStore()
  const s = store.state
  const route = useRoute(),
    router = useRouter()
  const routeByLabel: Record<string, string> = {
    人事儀表板: '/hr/dashboard',
    組織管理: '/hr/organization/companies',
    共用設定: '/hr/attendance-settings/shifts',
    人員管理: '/hr/people/employees',
    出勤審核: '/hr/people/clock',
    排班管理: '/hr/attendance-settings/schedule',
    規格與稽核: '/hr/audit'
  }
  const view = computed(() => String(route.meta.title || '人事儀表板'))
  const accountFilter = ref('全部')
  const query = ref(''),
    status = ref(String(route.query.status || '全部')),
    kind = ref('班別範本')
  const kinds = computed(() =>
    store.role === 'payroll'
      ? ['薪資項目']
      : [
          '班別範本',
          '打卡地點',
          '打卡方式',
          '打卡規則',
          '假別規則',
          ...(store.canPayroll ? ['薪資項目'] : [])
        ]
  )
  watch(
    kinds,
    () => {
      kind.value = kinds.value[0]
    },
    { immediate: true }
  )
  const canPayroll = computed(() => store.canPayroll)
  const canExport = computed(() => can(store.role, 'export'))
  const canReset = computed(() => can(store.role, 'reset'))
  const canPeople = computed(() => can(store.role, 'people'))
  const canAttendance = computed(() => can(store.role, 'attendance'))
  const resolvedEmployees = computed(() =>
    s.employees
      .map((e) => resolveEmployee(s, e.id, store.displayDate))
      .filter((e): e is Employee => !!e)
  )
  const payrollEmployees = computed(() =>
    s.employees
      .map((e) => resolveEmployee(s, e.id, '2026-09-30'))
      .filter((e): e is Employee => !!e && e.status === '在職')
  )
  const employeeStatus = (e: Employee) => assignmentStatus(s, e, store.displayDate)
  const statusForSetting = (x: Setting, date = store.displayDate) => settingStatus(x, date)
  const pending = computed(() => s.attendance.filter((x) => x.status === '待審核').length)
  const employees = computed(() =>
    resolvedEmployees.value.filter(
      (e) =>
        (status.value === '全部' || e.status === status.value) &&
        (accountFilter.value === '全部' || accountStatus(s, e.id) === accountFilter.value) &&
        `${e.id}${e.name}${e.dept}`.includes(query.value)
    )
  )
  const name = (id: string) => {
    const x = s.settings.find((x) => x.id === id)
    return x ? `${x.name} · v${x.version}` : '尚未套用'
  }
  const person = (id: string) => s.employees.find((x) => x.id === id)?.name || id
  const options = (k: string) => s.settings.filter((x) => x.kind === k)
  const money = (n: number) => new Intl.NumberFormat('zh-TW').format(n)
  const log = store.addLog
  function run(action: () => void, message: string) {
    try {
      action()
      log(message)
      ElMessage.success(message)
    } catch (e) {
      ElMessage.error((e as Error).message)
    }
  }
  function go(v: string, filter?: string) {
    void router.push({
      path: routeByLabel[v] || '/hr/dashboard',
      query: filter ? { status: filter } : {}
    })
    query.value = ''
    status.value = '全部'
  }
  const editor = ref(false),
    isNew = ref(false)
  const draft = ref<PersonInput>({
    id: '',
    name: '',
    dept: '',
    title: '',
    status: '在職',
    from: store.displayDate,
    to: '',
    companyId: '',
    departmentId: '',
    teamId: '',
    phone: '',
    email: '',
    emergencyContact: '',
    hireDate: store.displayDate,
    supervisorId: '',
    updatedAt: store.displayDate
  })
  watch(
    () => store.role,
    () => {
      editor.value = false
      settingDialog.value = false
      salaryDialog.value = false
    }
  )
  function edit(e?: Employee) {
    isNew.value = !e
    draft.value = e
      ? {
          id: e.id,
          name: e.name,
          dept: e.dept,
          title: e.title,
          status: e.status,
          from: e.from,
          to: e.to,
          companyId: e.companyId,
          departmentId: e.departmentId,
          teamId: e.teamId,
          phone: e.phone,
          email: e.email,
          emergencyContact: e.emergencyContact,
          hireDate: e.hireDate,
          supervisorId: e.supervisorId,
          updatedAt: store.displayDate
        }
      : {
          id: 'A' + String(Date.now()).slice(-7),
          name: '',
          dept: '',
          title: '',
          status: '在職',
          from: store.displayDate,
          to: '',
          companyId: '',
          departmentId: '',
          teamId: '',
          phone: '',
          email: '',
          emergencyContact: '',
          hireDate: store.displayDate,
          supervisorId: '',
          updatedAt: store.displayDate
        }
    editor.value = true
  }
  function saveEmployee() {
    run(() => {
      store.saveEmployee(draft.value)
      editor.value = false
    }, '已保存個人人事設定與異動紀錄')
  }
  const settingDialog = ref(false)
  const settingDraft = reactive({ name: '', detail: '', from: '2026-09-01', to: '', familyId: '' })
  function newSetting(copy?: Setting) {
    Object.assign(
      settingDraft,
      copy
        ? {
            name: copy.name + '（新版本）',
            detail: copy.detail,
            from: store.displayDate,
            to: '',
            familyId: copy.familyId
          }
        : { name: '', detail: '', from: store.displayDate, to: '', familyId: '' }
    )
    settingDialog.value = true
  }
  function saveSetting() {
    run(() => {
      store.createSetting({ ...settingDraft, kind: kind.value })
      settingDialog.value = false
    }, '已建立共用設定；請至人員管理逐人套用')
  }
  function disable(id: string) {
    run(() => store.disableSetting(id), '已停用共用設定，保留歷史紀錄')
  }
  const shiftDraft = reactive({ employee: 'A0012', date: '2026-09-08', shift: 'S2' })
  const scheduleCandidates = computed(() =>
    s.employees
      .map((e) => resolveEmployee(s, e.id, shiftDraft.date))
      .filter(
        (e): e is Employee =>
          !!e &&
          e.status === '在職' &&
          resolveGroup(s, e.id, shiftDraft.date)?.workMode === 'scheduled' &&
          (resolveGroup(s, e.id, shiftDraft.date)?.eligible.length || 0) > 0 &&
          groupStatus(s, resolveGroup(s, e.id, shiftDraft.date), shiftDraft.date) === '有效'
      )
  )
  const scheduleOptions = computed(() => {
    const group = resolveGroup(s, shiftDraft.employee, shiftDraft.date)
    return s.settings.filter(
      (x) => group?.eligible.includes(x.id) && settingStatus(x, shiftDraft.date) === '有效'
    )
  })
  const settingKindLabel = (value: string) => (value === '班別範本' ? '值班' : value)
  function addShift() {
    run(() => store.addShift(shiftDraft), '已新增班表草稿')
  }
  const total = computed(() =>
    payrollEmployees.value.reduce((a, e) => a + e.salary + (s.adjustments[e.id] || 0), 0)
  )
  async function reset() {
    try {
      await ElMessageBox.confirm(
        '將清除目前工作區的操作並恢復初始資料，是否繼續？',
        '重設示範資料',
        { confirmButtonText: '重設', cancelButtonText: '取消', type: 'warning' }
      )
      store.reset()
      ElMessage.success('已重設示範資料')
    } catch {
      /* User cancelled the reset. */
    }
  }
  function exportData() {
    try {
      const blob = new Blob([JSON.stringify(store.exportData(), null, 2)], {
        type: 'application/json'
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = '和光人事-匯出資料.json'
      a.click()
      URL.revokeObjectURL(url)
      log('匯出模擬資料')
    } catch (e) {
      ElMessage.error((e as Error).message)
    }
  }
  const assignmentFields = computed(
    () =>
      [
        { key: 'shift', label: '主要值班', kind: '班別範本' },
        { key: 'location', label: '打卡地點', kind: '打卡地點' },
        { key: 'method', label: '打卡方式', kind: '打卡方式' },
        { key: 'leave', label: '假別規則', kind: '假別規則' }
      ] as const
  )
  const salaryDialog = ref(false)
  const salaryDraft = reactive({ id: '', salary: 0, from: '2026-09-01', pay: '' })
  function editSalary(e: Employee) {
    salaryDraft.id = e.id
    salaryDraft.salary = e.salary
    salaryDraft.pay = e.pay
    salaryDraft.from = store.displayDate
    salaryDialog.value = true
  }
  function saveSalary() {
    run(() => {
      store.saveSalary(salaryDraft.id, salaryDraft.salary, salaryDraft.from, salaryDraft.pay)
      salaryDialog.value = false
    }, '已保存薪資版本；歷史快照不回寫')
  }

  return {
    store,
    accountFilter,
    accountStatus,
    canPayroll,
    canExport,
    canReset,
    canPeople,
    canAttendance,
    canVisit,
    resolvedEmployees,
    payrollEmployees,
    employeeStatus,
    statusForSetting,
    assignmentFields,
    salaryDialog,
    salaryDraft,
    editSalary,
    saveSalary,
    s,
    view,
    query,
    status,
    kind,
    kinds,
    pending,
    employees,
    name,
    person,
    options,
    money,
    log,
    run,
    go,
    editor,
    isNew,
    draft,
    edit,
    saveEmployee,
    settingDialog,
    settingDraft,
    newSetting,
    saveSetting,
    disable,
    shiftDraft,
    scheduleCandidates,
    scheduleOptions,
    settingKindLabel,
    addShift,
    total,
    reset,
    exportData,
    approve: (_state: unknown, id: string) => store.approveAttendance(id),
    closeAttendance: store.closeMonth,
    snapshot: store.settlePayroll,
    publish: store.publishSchedule,
    removeShift: store.removeShift
  }
}
