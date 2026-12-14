<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { ElMessage } from 'element-plus'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import HrPersonAssignment from '../modules/hr-person-assignment.vue'
  import HrPersonAccount from '../modules/hr-person-account.vue'
  import { useHrStore } from '@/store/modules/hr'
  import { resolveGroup } from '@/api/hr/groups'
  import { accountStatus } from '@/api/hr/accounts'
  import BackendProfile from './backend-profile.vue'
  import { backendCoreEnabled } from '@/api/hr/backend-core'

  defineOptions({ name: 'HrEmployeeProfile' })
  const store = useHrStore(),
    route = useRoute(),
    router = useRouter()
  const id = computed(() => String(route.params.id)),
    employee = computed(() => store.state.employees.find((item) => item.id === id.value))
  const requestedTab = String(route.query.tab || '')
  const tab = ref(
    requestedTab === 'account'
      ? 'basic'
      : requestedTab || (store.role === 'payroll' ? 'salary' : 'basic')
  )
  const nameOf = (unitId: string) =>
    store.state.organizations.find((unit) => unit.id === unitId)?.name || '—'
  const draft = reactive({
    ...(employee.value || {
      id: '',
      name: '',
      dept: '',
      title: '',
      status: '在職',
      from: '2026-09-15',
      to: '',
      companyId: '',
      departmentId: '',
      teamId: '',
      phone: '',
      email: '',
      emergencyContact: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      hireDate: '',
      employmentStage: '正式' as '試用' | '正式' | '',
      probationEndDate: '',
      supervisorId: '',
      updatedAt: ''
    })
  })
  const originalEmployment = reactive({
    stage: (employee.value?.employmentStage || '正式') as '試用' | '正式' | '',
    probationEndDate: employee.value?.probationEndDate || ''
  })
  const employmentChangeReason = ref('')
  const employmentChanged = computed(
    () =>
      draft.employmentStage !== originalEmployment.stage ||
      (draft.probationEndDate || '') !== originalEmployment.probationEndDate
  )
  const companies = computed(() =>
    store.state.organizations.filter((unit) => unit.type === 'company' && unit.status === '啟用')
  )
  const departments = computed(() =>
    store.state.organizations.filter(
      (unit) =>
        unit.type === 'department' && unit.parentId === draft.companyId && unit.status === '啟用'
    )
  )
  const teams = computed(() =>
    store.state.organizations.filter(
      (unit) =>
        unit.type === 'team' && unit.parentId === draft.departmentId && unit.status === '啟用'
    )
  )
  watch(
    () => draft.companyId,
    (value, old) => {
      if (
        old &&
        value !== old &&
        !departments.value.some((unit) => unit.id === draft.departmentId)
      ) {
        draft.departmentId = ''
        draft.teamId = ''
        ElMessage.info('公司已變更，請重新選擇部門；其他內容已保留')
      }
    }
  )
  watch(
    () => draft.departmentId,
    () => {
      if (!teams.value.some((unit) => unit.id === draft.teamId)) draft.teamId = ''
    }
  )
  function saveBasic() {
    try {
      if (employmentChanged.value && !employmentChangeReason.value.trim())
        throw Error('手動變更任職階段或試用轉正日時，異動原因必填')
      draft.dept = nameOf(draft.departmentId)
      draft.updatedAt = new Date().toISOString().slice(0, 10)
      store.saveEmployee({
        id: draft.id,
        name: draft.name,
        dept: draft.dept,
        title: draft.title,
        status: draft.status,
        from: draft.from,
        to: draft.to,
        companyId: draft.companyId,
        departmentId: draft.departmentId,
        teamId: draft.teamId,
        phone: draft.phone,
        email: draft.email,
        emergencyContact: draft.emergencyContact,
        emergencyContactName: draft.emergencyContactName,
        emergencyContactPhone: draft.emergencyContactPhone,
        hireDate: draft.hireDate,
        employmentStage: draft.employmentStage,
        probationEndDate: draft.employmentStage === '試用' ? draft.probationEndDate : '',
        supervisorId: draft.supervisorId,
        updatedAt: draft.updatedAt
      })
      if (employmentChanged.value) {
        store.addEmploymentEvent({
          employeeId: draft.id,
          type: draft.employmentStage === '正式' ? '轉正' : '調動',
          effectiveDate: draft.probationEndDate || store.displayDate,
          reason: employmentChangeReason.value,
          companyId: draft.companyId,
          departmentId: draft.departmentId,
          teamId: draft.teamId
        })
        originalEmployment.stage = draft.employmentStage || ''
        originalEmployment.probationEndDate = draft.probationEndDate || ''
        employmentChangeReason.value = ''
      }
      ElMessage.success('基本資料已保存，歷史版本仍保留')
    } catch (error) {
      ElMessage.error((error as Error).message)
    }
  }
  const eventDialog = ref(false)
  const event = reactive({
    type: '調動' as '到職' | '轉正' | '調動' | '留停' | '復職' | '離職',
    effectiveDate: '2026-09-15',
    reason: '',
    companyId: draft.companyId,
    departmentId: draft.departmentId,
    teamId: draft.teamId
  })
  function saveEvent() {
    try {
      store.addEmploymentEvent({ employeeId: id.value, ...event })
      eventDialog.value = false
      ElMessage.success('任職異動已保存')
    } catch (error) {
      ElMessage.error((error as Error).message)
    }
  }
  const currentGroup = computed(() => resolveGroup(store.state, id.value, store.displayDate))
  const recordMonth = ref('2026-09')
  const recordType = ref('全部')
  const personalRecords = computed(() => {
    const rows = [
      ...store.state.schedule
        .filter((item) => item.employee === id.value)
        .map((item) => ({ date: item.date, type: '班表', detail: item.name, status: item.status })),
      ...store.state.attendance
        .filter((item) => item.employee === id.value)
        .map((item) => ({ date: item.date, type: '打卡', detail: item.raw, status: item.status })),
      ...store.state.leaveRequests
        .filter((item) => item.employeeId === id.value)
        .map((item) => ({
          date: item.from,
          type: '請假',
          detail: `${item.from}～${item.to} · ${item.reason}`,
          status: item.status
        })),
      ...store.state.workLogs
        .filter((item) => item.employeeId === id.value)
        .map((item) => ({
          date: item.date,
          type: '工作日誌',
          detail: item.content,
          status: item.status
        }))
    ]
    return rows.filter(
      (item) =>
        item.date.startsWith(recordMonth.value) &&
        (recordType.value === '全部' || item.type === recordType.value)
    )
  })
  const salary = reactive({
    amount: employee.value?.salary || 0,
    pay: employee.value?.pay || '',
    from: '2026-09-15'
  })
  function saveSalary() {
    try {
      store.saveSalary(id.value, salary.amount, salary.from, salary.pay)
      ElMessage.success('薪資版本已保存')
    } catch (error) {
      ElMessage.error((error as Error).message)
    }
  }
</script>

<template>
  <BackendProfile v-if="backendCoreEnabled" :key="id" />
  <div v-else-if="employee" class="hr-page employee-profile">
    <HrPageHeader
      title="員工主檔"
      description="個人資料、任職、出勤紀錄、登入帳號與薪資版本集中於此。"
      ><el-button @click="router.push('/hr/people/employees')"
        >返回人員列表</el-button
      ></HrPageHeader
    >
    <ElCard class="panel"
      ><div class="identity"
        ><div class="avatar">{{ employee.name.slice(0, 1) }}</div
        ><div
          ><h2>{{ employee.name }}</h2
          ><p
            >{{ employee.id }} · {{ employee.title }} · {{ nameOf(employee.companyId) }}／{{
              nameOf(employee.departmentId)
            }}／{{ employee.teamId ? nameOf(employee.teamId) : '未分組' }}</p
          ></div
        ><el-tag :type="employee.status === '在職' ? 'success' : 'warning'">{{
          employee.status
        }}</el-tag
        ><el-tag>{{ accountStatus(store.state, employee.id) }}</el-tag></div
      ></ElCard
    >
    <ElCard class="panel">
      <el-tabs v-model="tab">
        <el-tab-pane v-if="store.role !== 'payroll'" label="基本資料" name="basic">
          <el-form label-position="top"
            ><div class="form-grid"
              ><el-form-item label="姓名"><el-input v-model="draft.name" /></el-form-item
              ><el-form-item label="員工編號"
                ><el-input :model-value="draft.id" disabled /></el-form-item
              ><el-form-item label="電話"><el-input v-model="draft.phone" /></el-form-item
              ><el-form-item label="Email"><el-input v-model="draft.email" /></el-form-item
              ><el-form-item label="緊急聯絡人"
                ><el-input v-model="draft.emergencyContactName" /></el-form-item
              ><el-form-item label="緊急聯絡人電話"
                ><el-input v-model="draft.emergencyContactPhone" /></el-form-item
              ><el-form-item label="到職日"
                ><el-date-picker
                  v-model="draft.hireDate"
                  type="date"
                  format="YYYY/MM/DD"
                  value-format="YYYY-MM-DD"
                  style="width: 100%" /></el-form-item
              ><el-form-item label="公司（必填）"
                ><el-select v-model="draft.companyId"
                  ><el-option
                    v-for="item in companies"
                    :key="item.id"
                    :label="item.name"
                    :value="item.id" /></el-select></el-form-item
              ><el-form-item label="部門（必填）"
                ><el-select v-model="draft.departmentId"
                  ><el-option
                    v-for="item in departments"
                    :key="item.id"
                    :label="item.name"
                    :value="item.id" /></el-select></el-form-item
              ><el-form-item label="組別（選填）"
                ><el-select v-model="draft.teamId" clearable
                  ><el-option
                    v-for="item in teams"
                    :key="item.id"
                    :label="item.name"
                    :value="item.id" /></el-select></el-form-item
              ><el-form-item label="直屬主管（獨立任職關係）"
                ><el-select v-model="draft.supervisorId" clearable placeholder="請選擇"
                  ><el-option
                    v-for="item in store.state.employees.filter((item) => item.id !== draft.id)"
                    :key="item.id"
                    :label="item.name"
                    :value="item.id" /></el-select></el-form-item
              ><el-form-item label="職稱"><el-input v-model="draft.title" /></el-form-item
              ><el-form-item label="在職狀態"
                ><el-select v-model="draft.status"
                  ><el-option
                    v-for="value in ['在職', '留停', '離職']"
                    :key="value"
                    :value="value" /></el-select></el-form-item></div
            ><el-form-item label="任職階段"
              ><el-radio-group v-model="draft.employmentStage"
                ><el-radio value="試用">試用</el-radio
                ><el-radio value="正式">正式</el-radio></el-radio-group
              ></el-form-item
            ><el-form-item v-if="draft.employmentStage === '試用'" label="試用轉正日"
              ><el-date-picker
                v-model="draft.probationEndDate"
                type="date"
                format="YYYY/MM/DD"
                value-format="YYYY-MM-DD"
                style="width: 100%" /></el-form-item
            ><el-form-item v-if="employmentChanged" label="手動異動原因（必填）"
              ><el-input v-model="employmentChangeReason" type="textarea" /></el-form-item
            ><el-button type="primary" @click="saveBasic">保存基本資料</el-button></el-form
          >
          <HrPersonAccount :employee-id="id" />
        </el-tab-pane>
        <el-tab-pane v-if="store.role !== 'payroll'" label="任職與異動" name="employment"
          ><div class="panel-title"
            ><div><h3>任職歷史</h3><p>每筆保留生效日、原因、操作者與記錄時間。</p></div
            ><el-button type="primary" @click="eventDialog = true">新增任職異動</el-button></div
          ><el-timeline
            ><el-timeline-item
              v-for="item in [
                ...store.state.employmentEvents.filter((row) => row.employeeId === id)
              ].reverse()"
              :key="item.id"
              :timestamp="`${item.effectiveDate} · ${item.actor}`"
              ><b>{{ item.type }}</b> · {{ nameOf(item.companyId) }}／{{
                nameOf(item.departmentId)
              }}／{{ item.teamId ? nameOf(item.teamId) : '未分組'
              }}<p>{{ item.reason }}</p></el-timeline-item
            ></el-timeline
          ></el-tab-pane
        >
        <el-tab-pane v-if="store.role !== 'payroll'" label="出勤設定" name="attendance"
          ><el-alert
            :title="
              currentGroup
                ? `目前有效：${currentGroup.name} v${currentGroup.version}`
                : '目前沒有有效出勤設定群組'
            "
            :type="currentGroup ? 'success' : 'warning'"
            :closable="false" /><HrPersonAssignment :employee-id="id"
        /></el-tab-pane>
        <el-tab-pane v-if="store.role !== 'payroll'" label="出勤與請假紀錄" name="records">
          <el-alert
            title="個人歷程僅供檢視；核定紀錄請至出勤管理處理。"
            type="info"
            :closable="false"
            class="mb-5"
          />
          <el-card shadow="never" class="mb-4 search-panel"
            ><div class="flex gap-3 mb-5"
              ><el-date-picker
                v-model="recordMonth"
                type="month"
                format="YYYY年MM月"
                value-format="YYYY-MM"
                style="width: 180px"
              /><el-select v-model="recordType" style="width: 180px"
                ><el-option
                  v-for="value in ['全部', '班表', '打卡', '請假', '工作日誌']"
                  :key="value"
                  :value="value" /></el-select
              ><el-radio-group model-value="列表" disabled
                ><el-radio-button value="月曆">月曆</el-radio-button
                ><el-radio-button value="列表">列表</el-radio-button></el-radio-group
              ></div
            ></el-card
          >
          <ArtTable
            height="auto"
            :show-table-header="false"
            :data="personalRecords"
            empty-text="本月沒有符合類型的紀錄"
            ><el-table-column prop="date" label="日期" /><el-table-column
              prop="type"
              label="類型" /><el-table-column
              prop="detail"
              label="內容／異常"
              min-width="300" /><el-table-column prop="status" label="審核狀態"
          /></ArtTable>
        </el-tab-pane>
        <el-tab-pane label="薪資結構" name="salary">
          <template v-if="store.canPayroll"
            ><el-alert
              title="此區只載入薪資必要資料；聯絡方式與緊急聯絡人不會渲染。"
              type="info"
              :closable="false" /><el-form label-position="top" class="salary-form"
              ><el-form-item label="薪資項目"
                ><el-select v-model="salary.pay"
                  ><el-option
                    v-for="item in store.state.settings.filter((item) => item.kind === '薪資項目')"
                    :key="item.id"
                    :label="`${item.name} v${item.version}`"
                    :value="item.id" /></el-select></el-form-item
              ><el-form-item label="固定金額"
                ><el-input-number v-model="salary.amount" :min="0" :precision="0" /></el-form-item
              ><el-form-item label="生效日"
                ><el-date-picker
                  v-model="salary.from"
                  type="date"
                  format="YYYY/MM/DD"
                  value-format="YYYY-MM-DD"
                  style="width: 100%" /></el-form-item
              ><el-button type="primary" @click="saveSalary">新增薪資版本</el-button></el-form
            ><ArtTable
              height="auto"
              :show-table-header="false"
              :data="
                store.state.employeeVersions.filter(
                  (item) => item.employeeId === id && item.profile.pay
                )
              "
              ><el-table-column prop="profile.from" label="生效日" /><el-table-column
                prop="profile.pay"
                label="薪資項目" /><el-table-column
                prop="profile.salary"
                label="固定金額" /><el-table-column prop="recordedAt" label="記錄時間" /></ArtTable
          ></template>
          <el-result
            v-else
            icon="warning"
            title="薪資內容未載入"
            sub-title="目前角色沒有薪資權限；此內容不會出現在頁面 DOM。"
          />
        </el-tab-pane>
      </el-tabs>
    </ElCard>
    <el-dialog v-model="eventDialog" title="新增任職異動" width="520px"
      ><el-form label-position="top"
        ><el-form-item label="異動類型"
          ><el-select v-model="event.type"
            ><el-option
              v-for="value in ['到職', '轉正', '調動', '留停', '復職', '離職']"
              :key="value"
              :value="value" /></el-select></el-form-item
        ><el-form-item label="生效日"
          ><el-date-picker
            v-model="event.effectiveDate"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            style="width: 100%" /></el-form-item
        ><el-form-item label="原因（必填）"
          ><el-input v-model="event.reason" type="textarea" /></el-form-item></el-form
      ><template #footer
        ><el-button @click="eventDialog = false">取消</el-button
        ><el-button type="primary" @click="saveEvent">保存異動</el-button></template
      ></el-dialog
    >
  </div>
  <el-result v-else icon="error" title="找不到員工主檔"
    ><el-button type="primary" @click="router.push('/hr/people/employees')"
      >返回人員列表</el-button
    ></el-result
  >
</template>
<style lang="scss" scoped>
  @use '../style';
  .identity {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  .identity > div:nth-child(2) {
    flex: 1;
  }
  .avatar {
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    border-radius: 12px;
    background: var(--el-color-primary-light-9);
    color: var(--el-color-primary);
    font-size: 20px;
    font-weight: 700;
  }
  .salary-form {
    max-width: 520px;
    margin: 20px 0;
  }
</style>
