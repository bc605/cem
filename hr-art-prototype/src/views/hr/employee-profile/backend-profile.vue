<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { ElMessage } from 'element-plus'
  import { ageAt } from '@/api/hr/employment-dates'
  import { today } from '@/api/hr/attendance-settings'
  import EmployeeSlips from './employee-slips.vue'
  import ProfileSection from './profile-section.vue'
  import { useHrStore } from '@/store/modules/hr'
  import { can } from '@/api/hr/permissions'
  import EmployeeAccess from './employee-access.vue'
  import EmploymentChangeDialog from '../employment-changes/change-dialog.vue'
  import EmploymentHistory from './employment-history.vue'
  import PersonnelRecords from '../attendance-management/personnel-records.vue'
  import BackendWorkLogs from '../attendance-management/backend-work-logs.vue'
  import EmployeeAttendanceHistory from './employee-attendance-history.vue'
  import ProfileFacts from './profile-facts.vue'
  import {
    backendCore,
    type ApiEmployee,
    type ApiPosition,
    unitKey,
    unitNumber
  } from '@/api/hr/backend-core'
  import type { OrganizationUnit } from '@/types/hr'

  const store = useHrStore()
  const mayViewPayroll = computed(() => can(store.role, 'payroll'))
  const mayViewDetails = computed(() => can(store.role, 'people'))
  const attendanceTab = ref('settings')
  const tab = ref(mayViewDetails.value ? 'details' : 'compensation')
  watch(
    () => store.role,
    () => {
      editing.value = false
      tab.value = mayViewDetails.value ? 'details' : 'compensation'
    }
  )
  const route = useRoute()
  const router = useRouter()
  const positions = ref<ApiPosition[]>([])
  const units = ref<OrganizationUnit[]>([])
  const loading = ref(false)
  const error = ref('')
  const person = ref<ApiEmployee>()
  const changing = ref(false),
    historyRevision = ref(0)
  const editing = ref(false)
  const reason = ref('')
  const draft = reactive<ApiEmployee>({
    id: '',
    name: '',
    companyId: 0,
    departmentId: 0,
    teamId: null,
    supervisorId: null,
    title: '',
    phone: '',
    email: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    hireDate: '',
    probationEndDate: null,
    employmentStage: 'probation',
    status: 'active'
  })
  function categoryOf(employee: ApiEmployee) {
    return employee.status === 'departed'
      ? '離職'
      : employee.status === 'on_leave'
        ? '留職停薪'
        : employee.employmentStage === 'probation'
          ? '試用'
          : '正職'
  }
  const category = computed({
    get: () => categoryOf(draft),
    set: (value: string) => {
      draft.status = value === '離職' ? 'departed' : value === '留職停薪' ? 'on_leave' : 'active'
      if (draft.status === 'active')
        draft.employmentStage = value === '試用' ? 'probation' : 'regular'
    }
  })
  const ageOf = (birthday: ApiEmployee['birthday']) => ageAt(birthday, today())
  function orgName(kind: OrganizationUnit['type'], id: number | null) {
    return id ? units.value.find((unit) => unit.id === unitKey(kind, id))?.name || '—' : '—'
  }
  const summary = computed(() => {
    const current = person.value
    if (!current) return []
    return [
      { label: '部門', value: orgName('department', current.departmentId) },
      { label: '組別', value: current.teamId ? orgName('team', current.teamId) : '未分組' },
      { label: '職稱', value: current.title || '—' },
      {
        label: '直屬主管',
        value:
          people.value.find((item) => item.id === current.supervisorId)?.name ||
          current.supervisorId ||
          '—'
      },
      { label: '到職日', value: current.hireDate }
    ]
  })
  function editDetails() {
    if (!person.value) return
    Object.assign(draft, { nickname: '', nationalId: '', birthday: null }, person.value)
    reason.value = ''
    editing.value = true
  }
  const companies = computed(() =>
    units.value.filter((item) => item.type === 'company' && item.status === '啟用')
  )
  const departments = computed(() =>
    units.value.filter(
      (item) =>
        item.type === 'department' &&
        item.parentId === unitKey('company', draft.companyId) &&
        item.status === '啟用'
    )
  )
  const teams = computed(() =>
    units.value.filter(
      (item) =>
        item.type === 'team' &&
        item.parentId === unitKey('department', draft.departmentId) &&
        item.status === '啟用'
    )
  )
  const people = ref<ApiEmployee[]>([])
  const supervisors = computed(() =>
    people.value.filter((item) => item.id !== person.value?.id && item.status === 'active')
  )

  async function load() {
    loading.value = true
    error.value = ''
    try {
      const [organization, employees, employee, jobs] = await Promise.all([
        backendCore.organizations(),
        backendCore.employees(),
        backendCore.employee(String(route.params.id)),
        backendCore.positions()
      ])
      positions.value = jobs
      units.value = organization
      people.value = employees
      person.value = employee
    } catch (cause) {
      const message = (cause as Error).message
      error.value =
        message === '員工不存在'
          ? '此員工目前不在後端；舊演示資料不會自動匯入，請從後端人員列表重新建立。'
          : message
    } finally {
      loading.value = false
    }
  }
  watch(
    () => route.params.id,
    () => {
      if (route.params.id) void load()
    },
    { immediate: true }
  )

  async function save() {
    if (!reason.value.trim()) {
      ElMessage.error('請填寫本次修改原因')
      return
    }
    loading.value = true
    try {
      await backendCore.updateEmployee(draft.id, {
        name: draft.name,
        nickname: draft.nickname,
        nationalId: draft.nationalId,
        messenger: draft.messenger,
        birthday: draft.birthday || null,
        companyId: draft.companyId,
        departmentId: draft.departmentId,
        teamId: draft.teamId,
        supervisorId: draft.supervisorId || null,
        ...(draft.positionId || person.value?.positionId
          ? { positionId: draft.positionId || null }
          : {}),
        isTeamLeader: !!draft.isTeamLeader,
        isDepartmentHead: !!draft.isDepartmentHead,
        phone: draft.phone,
        email: draft.email,
        emergencyContactName: draft.emergencyContactName,
        emergencyContactPhone: draft.emergencyContactPhone,
        hireDate: draft.hireDate,
        probationEndDate: draft.probationEndDate || null,
        employmentStage: draft.employmentStage,
        status: draft.status,
        reason: reason.value
      })
      reason.value = ''
      editing.value = false
      await load()
      ElMessage.success('員工資料已儲存至後端並記錄異動')
    } catch (cause) {
      ElMessage.error((cause as Error).message)
    } finally {
      loading.value = false
    }
  }

  function changeCompany(value: string) {
    draft.companyId = unitNumber(value, 'company')
    if (
      !departments.value.some((item) => unitNumber(item.id, 'department') === draft.departmentId)
    ) {
      draft.departmentId = 0
      draft.teamId = null
    }
  }
  function changeDepartment(value: string) {
    draft.departmentId = unitNumber(value, 'department')
    if (!teams.value.some((item) => unitNumber(item.id, 'team') === draft.teamId))
      draft.teamId = null
  }
  async function afterChange(){
    historyRevision.value++
    await load()
  }
</script>

<template>
  <main v-loading="loading" class="hr-page employee-record">
    <header class="record-header">
      <div>
        <div class="record-label">員工主檔</div>
        <div class="record-title">
          <h1>{{ person?.name || '員工資料' }}</h1>
          <el-tag
            v-if="person"
            :type="person.status === 'active' ? 'success' : 'info'"
            size="small"
            >{{ categoryOf(person) }}</el-tag
          >
        </div>
        <p v-if="person">工號 {{ person.id }} · {{ orgName('company', person.companyId) }}</p>
      </div>
      <div class="actions">
        <el-button plain @click="router.push('/hr/people/employees')">返回人員列表</el-button>
        <el-button v-if="person && mayViewDetails" type="primary" plain @click="editDetails"
          >編輯基本資料</el-button
        >
      </div>
    </header>
    <el-alert v-if="error" :title="error" type="error" :closable="false">
      <el-button @click="load">重試連線</el-button>
    </el-alert>
    <template v-if="person">
      <dl class="record-summary" aria-label="任職摘要">
        <div v-for="field in summary" :key="field.label"
          ><dt>{{ field.label }}</dt
          ><dd>{{ field.value }}</dd></div
        >
      </dl>
      <section class="record-panel">
        <el-tabs v-model="tab">
          <el-tab-pane v-if="mayViewDetails" label="詳細資料" name="details">
            <ProfileFacts
              :rows="[
                { label: '工號', value: person.id },
                { label: '姓名', value: person.name },
                { label: '暱稱', value: person.nickname },
                { label: '身分證號碼', value: person.nationalId },
                { label: '生日', value: person.birthday },
                { label: '年齡', value: ageOf(person.birthday) },
                { label: '類別', value: categoryOf(person) },
                { label: '是否為組長', value: person.isTeamLeader ? '是' : '否' },
                { label: '是否為部門主管', value: person.isDepartmentHead ? '是' : '否' },
                { label: '試用期滿日', value: person.probationEndDate }
              ]"
            />
            <h2 class="subheading">聯絡資料</h2>
            <ProfileFacts
              :rows="[
                { label: '電子信箱（登入帳號）', value: person.email },
                { label: '通訊軟體', value: person.messenger },
                { label: '電話', value: person.phone },
                { label: '緊急聯絡人', value: person.emergencyContactName },
                { label: '緊急聯絡人電話', value: person.emergencyContactPhone }
              ]"
            />
          </el-tab-pane>
          <el-tab-pane v-if="mayViewPayroll" label="薪資投保" name="compensation">
            <ProfileSection
              v-if="tab === 'compensation'"
              :employee-id="person.id"
              section="compensation"
            />
          </el-tab-pane>
          <el-tab-pane v-if="mayViewPayroll" label="薪資單" name="payslips">
            <EmployeeSlips v-if="tab==='payslips'" :key="person.id" :employee-id="person.id"/>
          </el-tab-pane>
          <el-tab-pane
            v-if="mayViewDetails && can(store.role, 'attendance')"
            label="出勤設定"
            name="access"
            lazy
          >
            <el-tabs v-if="tab === 'access'" v-model="attendanceTab">
              <el-tab-pane label="設定" name="settings">
                <EmployeeAccess v-if="attendanceTab === 'settings'" :key="person.id" :employee-id="person.id" :active="person.status === 'active'" />
              </el-tab-pane>
              <el-tab-pane label="紀錄" name="records">
                <EmployeeAttendanceHistory v-if="attendanceTab === 'records'" :key="person.id" :employee-id="person.id" />
              </el-tab-pane>
            </el-tabs>
          </el-tab-pane>
          <el-tab-pane
            v-for="k in mayViewDetails && can(store.role, 'attendance')
              ? ['punch', 'leave', 'logs']
              : []"
            :key="k"
            :name="k"
            :label="k === 'punch' ? '打卡紀錄' : k === 'leave' ? '請假紀錄' : '工作日誌'"
          >
            <template v-if="tab === k"
              ><BackendWorkLogs
                v-if="k === 'logs'"
                :key="person.id"
                :employee-id="person.id" /><PersonnelRecords
                v-else
                :key="person.id + k"
                :mode="k === 'punch' ? 'punch' : 'leave'"
                :employee-id="person.id" /></template
          ></el-tab-pane>
          <el-tab-pane v-if="mayViewDetails" label="任職異動" name="changes"
            ><EmploymentHistory
              v-if="tab === 'changes'"
              :key="person.id + String(editing)"
              :employee-id="person.id"
              :org-name="orgName"
              v-model:revision="historyRevision"
              @edit="changing = true"
          /></el-tab-pane>
          <el-tab-pane v-if="mayViewDetails" label="附件" name="attachments">
            <ProfileSection
              v-if="tab === 'attachments'"
              :employee-id="person.id"
              section="attachments"
            />
          </el-tab-pane>
        </el-tabs>
      </section>
    </template>
    <EmploymentChangeDialog
      v-if="changing && person"
      :employee-id="person.id"
      @close="changing = false"
      @saved="afterChange"
    />
    <el-dialog
      v-if="mayViewDetails"
      v-model="editing"
      title="編輯基本資料"
      class="hr-long-dialog"
      width="min(800px, 94vw)"
      destroy-on-close
    >
      <el-form label-position="top">
        <h3 class="hr-form-stage">個人資料</h3>
        <div class="form-grid">
          <el-form-item label="工號"><el-input :model-value="draft.id" disabled /></el-form-item>
          <el-form-item label="姓名（必填）"><el-input v-model="draft.name" /></el-form-item>
          <el-form-item label="暱稱"
            ><el-input v-model="draft.nickname" maxlength="80"
          /></el-form-item>
          <el-form-item label="身分證號碼"
            ><el-input v-model="draft.nationalId" maxlength="32"
          /></el-form-item>
          <el-form-item label="生日"
            ><el-date-picker
              v-model="draft.birthday"
              type="date"
              value-format="YYYY-MM-DD"
              :disabled-date="(d: Date) => d > new Date()"
          /></el-form-item>
          <el-form-item label="年齡"
            ><span>{{ ageOf(draft.birthday) }}</span></el-form-item
          > </div
        ><h3 class="hr-form-stage">組織與任職</h3
        ><div class="form-grid"
          ><el-form-item label="公司（必填）">
            <el-select
              :model-value="unitKey('company', draft.companyId)"
              @update:model-value="changeCompany"
            >
              <el-option
                v-for="item in companies"
                :key="item.id"
                :label="item.name"
                :value="item.id"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="部門（必填）">
            <el-select
              :model-value="draft.departmentId ? unitKey('department', draft.departmentId) : ''"
              @update:model-value="changeDepartment"
            >
              <el-option
                v-for="item in departments"
                :key="item.id"
                :label="item.name"
                :value="item.id"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="組別（選填）">
            <el-select
              :model-value="draft.teamId ? unitKey('team', draft.teamId) : ''"
              clearable
              @update:model-value="
                (value) => (draft.teamId = value ? unitNumber(value, 'team') : null)
              "
            >
              <el-option v-for="item in teams" :key="item.id" :label="item.name" :value="item.id" />
            </el-select>
          </el-form-item>
          <el-form-item label="直屬主管（選填）">
            <el-select v-model="draft.supervisorId" clearable>
              <el-option
                v-for="person in supervisors"
                :key="person.id"
                :label="`${person.name}（${person.id}）`"
                :value="person.id"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="職務名稱"
            ><el-select
              v-model="draft.positionId"
              clearable
              filterable
              :placeholder="person?.title || '選擇職務'"
              :value-on-clear="null"
            >
              <el-option
                v-for="job in positions.filter(
                  (j) => j.status === 'active' || j.id === person?.positionId
                )"
                :key="job.id"
                :value="job.id"
                :label="job.name"
                :disabled="job.status !== 'active'"
              /> </el-select
          ></el-form-item>
          <el-form-item
            v-for="field in [
              ['isTeamLeader', '是否為組長'],
              ['isDepartmentHead', '是否為部門主管']
            ] as const"
            :key="field[0]"
            :label="field[1]"
          >
            <el-select v-model="draft[field[0]]"
              ><el-option label="是" :value="true" /><el-option label="否" :value="false"
            /></el-select>
          </el-form-item>
          <el-form-item label="到職日"
            ><el-date-picker
              v-model="draft.hireDate"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%"
          /></el-form-item>
          <el-form-item label="類別"
            ><el-select v-model="category"
              ><el-option
                v-for="item in ['正職', '試用', '離職', '留職停薪']"
                :key="item"
                :value="item" /></el-select
          ></el-form-item>
          <el-form-item label="試用期滿日"
            ><el-date-picker
              v-model="draft.probationEndDate"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              clearable
              style="width: 100%"
          /></el-form-item> </div
        ><h3 class="hr-form-stage">聯絡資料與修改原因</h3
        ><div class="form-grid"
          ><el-form-item label="電話"><el-input v-model="draft.phone" /></el-form-item>
          <el-form-item label="電子信箱（登入帳號）"
            ><el-input v-model="draft.email"
          /></el-form-item>
          <el-form-item label="通訊軟體"
            ><el-input v-model.trim="draft.messenger" maxlength="120"
          /></el-form-item>
          <el-form-item label="緊急聯絡人"
            ><el-input v-model="draft.emergencyContactName"
          /></el-form-item>
          <el-form-item label="緊急聯絡人電話"
            ><el-input v-model="draft.emergencyContactPhone"
          /></el-form-item>
          <el-form-item label="修改原因（必填）"><el-input v-model="reason" /></el-form-item>
        </div>
      </el-form>
      <template #footer>
        <el-button :disabled="loading" @click="editing = false">取消</el-button>
        <el-button type="primary" :loading="loading" @click="save">儲存基本資料</el-button>
      </template>
    </el-dialog>
  </main>
</template>

<style lang="scss" scoped>
  @use '../style';
  .employee-record {
    display: grid;
    align-content: start;
    grid-template-rows: auto auto auto;
    gap: 16px;
    min-width: 0;
  }
  .record-header,
  .record-summary > div,
  .record-panel {
    border: 1px solid var(--el-border-color-light);
    border-radius: 5px;
    background: var(--el-bg-color);
  }
  .record-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: 18px;
    padding: 24px;
    overflow-wrap: anywhere;
  }
  .record-label {
    color: var(--el-color-primary);
    font-size: 12px;
    font-weight: 600;
  }
  .record-title,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
  }
  .actions .el-button {
    margin: 0;
  }
  .record-title h1 {
    font-size: 24px;
    line-height: 1.4;
    font-weight: 600;
  }
  .record-header p {
    margin: 0;
  }
  .record-summary {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 12px;
    margin: 0;
  }
  .record-summary > div {
    padding: 16px 18px;
    min-width: 0;
  }
  .record-summary dt {
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }
  .record-summary dd {
    margin: 8px 0 0;
    font-size: 18px;
    font-weight: 550;
    overflow-wrap: anywhere;
  }
  .record-summary {
    grid-auto-rows: 88px;
  }
  .record-summary dd {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .record-panel > :deep(.el-tabs) {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
  }
  .record-panel > :deep(.el-tabs > .el-tabs__header) {
    flex: none;
  }
  .record-panel > :deep(.el-tabs > .el-tabs__content) {
    min-height: 0;
    flex: 1;
    overflow: auto;
    scrollbar-gutter: stable;
    overscroll-behavior: contain;
  }
  .record-panel {
    height: clamp(340px, 55dvh, 760px);
    box-sizing: border-box;
    min-width: 0;
    padding: 14px 20px 24px;
  }
  .record-panel :deep(.el-tabs__header) {
    margin-bottom: 20px;
  }
  .record-panel .subheading {
    margin: 20px 0 10px;
    font-size: 15px;
    font-weight: 600;
  }
  @media (max-width: 1000px) {
    .record-summary {
      grid-template-columns: repeat(auto-fit, minmax(135px, 1fr));
    }
  }
  @media (max-width: 600px) {
    .record-header,
    .record-panel {
      padding: 16px;
    }
    .record-summary {
      gap: 8px;
    }
    .record-summary > div {
      padding: 12px;
    }
    .form-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
