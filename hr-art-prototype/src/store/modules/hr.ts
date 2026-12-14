import { groupRepository, type GroupInput } from '@/api/hr/groups'
import { accountCommand } from '@/api/hr/accounts'
import { createTimeSetting, createCalendarSetting } from '@/api/hr/time-settings'
import { previewWorkdays, saveWorkdays } from '@/api/hr/workdays'
import type { ShiftTime, CompanyCalendar, WorkdayPreview, WorkdayQuery } from '@/types/hr'
import type { PersonInput, GroupAssignment, AccountAction } from '@/types/hr'
import { requireSetting, validatePeriod } from '@/api/hr/effective-period'
import { defineStore } from 'pinia'
import { reactive, ref, computed } from 'vue'
import { seed, approve, closeAttendance, snapshot, publish } from '@/api/hr/domain'
import {
  hrRepository,
  cloneRecord,
  type SettingInput,
  type ScheduleInput
} from '@/api/hr/repository'
import { resolveEmployee } from '@/api/hr/effective-period'
import {
  can,
  assertPermission,
  exportForRole,
  isLocalPrototypeDevelopment,
  type HrRole
} from '@/api/hr/permissions'
import { hrSerializer, assertHrLoaded, hrMigrationPending, hrLoadError } from '@/api/hr/persistence'
import { organizationRepository, type OrganizationInput } from '@/api/hr/organization'
import { autoConfirmProbation } from '@/api/hr/proto11'

const taipeiToday = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })

export const useHrStore = defineStore(
  'hrStore',
  () => {
    const state = reactive(seed())
    autoConfirmProbation(state, taipeiToday())
    const role = ref<HrRole>(isLocalPrototypeDevelopment ? 'admin' : 'hr')
    const displayDate = ref(taipeiToday())
    const canPayroll = computed(() => can(role.value, 'payroll'))
    function setRole(value: HrRole) {
      role.value = value
    }
    function saveEmployee(e: PersonInput) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      groupRepository.savePerson(state, e)
    }
    function saveOrganization(input: OrganizationInput) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      organizationRepository.save(state, input)
      addLog(
        `${input.id ? '編輯' : '新增'}${input.type === 'company' ? '公司' : input.type === 'department' ? '部門' : '組別'} ${input.name}`
      )
    }
    function disableOrganization(id: string) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      organizationRepository.disable(state, id)
      addLog('停用組織單位 ' + id)
    }
    function addEmploymentEvent(
      input: Omit<(typeof state.employmentEvents)[number], 'id' | 'recordedAt' | 'actor'>
    ) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      if (!input.reason.trim() || !input.effectiveDate) throw Error('生效日與原因必填')
      state.employmentEvents.push({
        ...input,
        id: crypto.randomUUID(),
        actor: '目前使用者',
        recordedAt: new Date().toISOString()
      })
      addLog(`${input.employeeId} ${input.type}異動`)
    }
    function createGroup(input: GroupInput) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      return groupRepository.createDraft(state, input)
    }
    function publishGroup(id: string) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      groupRepository.publish(state, id)
      addLog('發布出勤群組版本')
    }
    function disableGroup(id: string) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      groupRepository.disable(state, id, displayDate.value)
      addLog('停用出勤群組版本')
    }
    function assignGroup(input: Omit<GroupAssignment, 'id' | 'at'>) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      groupRepository.assign(state, input)
      addLog('新增個別群組指派 ' + input.employeeId)
    }
    function replaceGroup(input: Omit<GroupAssignment, 'id' | 'at'>, reason: string) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      groupRepository.replaceAssignment(state, input, reason)
      addLog('個別群組換版 ' + input.employeeId)
    }
    function endGroupAssignment(id: string, to: string, reason: string) {
      assertHrLoaded()
      assertPermission(role.value, 'people')
      groupRepository.endAssignment(state, id, to, reason)
      addLog('結束個別群組指派')
    }
    function manageAccount(id: string, action: AccountAction, reason = '', confirmed = false) {
      assertHrLoaded()
      accountCommand(state, role.value, id, action, reason, confirmed)
    }
    function createSetting(input: SettingInput) {
      assertHrLoaded()
      assertPermission(role.value, 'settings')
      if (role.value === 'payroll' && input.kind !== '薪資項目')
        throw Error('無權限：薪資人員僅能維護薪資項目')
      if (input.kind === '薪資項目') assertPermission(role.value, 'payroll')
      hrRepository.createSetting(state, input)
    }
    function publishTime(input: SettingInput, time: ShiftTime) {
      assertHrLoaded()
      assertPermission(role.value, 'attendance')
      createTimeSetting(state, input, time)
      addLog('建立值班時間版本 ' + input.name)
    }
    function publishCalendar(input: SettingInput, calendar: CompanyCalendar) {
      assertHrLoaded()
      assertPermission(role.value, 'attendance')
      createCalendarSetting(state, input, calendar)
      addLog('建立公司行事曆版本 ' + input.name)
    }
    function previewExpected(query: WorkdayQuery) {
      assertHrLoaded()
      assertPermission(role.value, 'attendance')
      return previewWorkdays(state, query)
    }
    function saveExpected(preview: WorkdayPreview, query: WorkdayQuery) {
      assertHrLoaded()
      assertPermission(role.value, 'attendance')
      return saveWorkdays(state, preview, query, role.value)
    }
    function disableSetting(id: string) {
      assertHrLoaded()
      assertPermission(role.value, 'settings')
      if (role.value === 'payroll' && state.settings.find((x) => x.id === id)?.kind !== '薪資項目')
        throw Error('無權限：薪資人員僅能維護薪資項目')
      if (state.settings.find((x) => x.id === id)?.kind === '薪資項目') {
        assertPermission(role.value, 'payroll')
      }
      hrRepository.disableSetting(state, id)
    }
    function addShift(input: ScheduleInput) {
      assertHrLoaded()
      assertPermission(role.value, 'attendance')
      hrRepository.addShift(state, input)
    }
    function removeShift(index: number) {
      assertHrLoaded()
      assertPermission(role.value, 'attendance')
      hrRepository.removeShift(state, index)
    }
    function approveAttendance(id: string) {
      assertHrLoaded()
      assertPermission(role.value, 'attendance')
      approve(state, id)
    }
    function closeMonth() {
      assertHrLoaded()
      assertPermission(role.value, 'attendance')
      closeAttendance(state)
    }
    function settlePayroll() {
      assertHrLoaded()
      assertPermission(role.value, 'payroll')
      snapshot(state)
    }
    function publishSchedule() {
      assertHrLoaded()
      assertPermission(role.value, 'attendance')
      publish(state)
    }
    function reset() {
      assertHrLoaded()
      assertPermission(role.value, 'reset')
      Object.assign(state, seed())
    }
    function addLog(action: string) {
      state.logs.unshift({ at: new Date().toLocaleString('zh-TW'), action })
    }
    function exportData() {
      return exportForRole(state, role.value)
    }
    function saveSalary(id: string, salary: number, from: string, pay?: string) {
      assertHrLoaded()
      assertPermission(role.value, 'payroll')
      const person = resolveEmployee(state, id, from)
      if (!person) throw Error('此日無適用人員版本')
      if (!(pay ?? person.pay)) throw Error('請由薪資人員逐人選擇薪資項目')
      validatePeriod(from, person.to)
      if (!Number.isFinite(salary) || salary < 0) throw Error('薪資必須為非負數；未保存，請修正')
      requireSetting(state, pay ?? person.pay, from, '薪資項目')
      const prior = state.employeeVersions
        .filter((v) => v.employeeId === id && v.profile.from <= from)
        .reduce((a, b) => (a.profile.from > b.profile.from ? a : b))
      const profile = { ...cloneRecord(prior.profile), salary, from, pay: pay ?? person.pay }
      state.employeeVersions.push({
        id: crypto.randomUUID(),
        employeeId: id,
        recordedAt: new Date().toISOString(),
        profile
      })
      const latest = state.employees.find((e) => e.id === id)
      if (latest) {
        latest.salary = salary
        latest.pay = profile.pay
      }
      addLog('保存個人薪資版本 ' + id)
    }
    function setAdjustment(id: string, value: number | undefined) {
      assertHrLoaded()
      assertPermission(role.value, 'payroll')
      state.adjustments[id] = value || 0
    }
    return {
      state,
      role,
      displayDate,
      canPayroll,
      setRole,
      saveEmployee,
      saveOrganization,
      disableOrganization,
      addEmploymentEvent,
      publishTime,
      publishCalendar,
      previewExpected,
      saveExpected,
      replaceGroup,
      createGroup,
      publishGroup,
      disableGroup,
      assignGroup,
      endGroupAssignment,
      manageAccount,
      createSetting,
      disableSetting,
      addShift,
      removeShift,
      approveAttendance,
      closeMonth,
      settlePayroll,
      publishSchedule,
      reset,
      addLog,
      exportData,
      saveSalary,
      setAdjustment
    }
  },
  {
    persist: {
      pick: ['state'],
      serializer: hrSerializer,
      afterHydrate: ({ store }) => {
        const converted = autoConfirmProbation(store.state, taipeiToday())
        if ((hrMigrationPending.value || converted.length) && !hrLoadError.value) {
          store.$persist()
          hrMigrationPending.value = false
        }
      }
    }
  }
)
