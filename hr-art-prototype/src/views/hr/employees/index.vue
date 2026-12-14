<script setup lang="ts">
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { ElMessage } from 'element-plus'
  import { Plus, Search, Upload, Download } from '@element-plus/icons-vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import { useHrStore } from '@/store/modules/hr'
  import { backendCore, backendCoreEnabled, mapEmployee, unitNumber } from '@/api/hr/backend-core'
  import type { Employee, OrganizationUnit } from '@/types/hr'

  import { ageAt, serviceTime } from '@/api/hr/employment-dates'
  import { today } from '@/api/hr/attendance-settings'

  defineOptions({ name: 'HrEmployees' })
  const store = useHrStore(),
    route = useRoute(),
    router = useRouter()
  const isAssignmentEntry = computed(() => route.name === 'HrAttendanceAssignments')
  const remoteOrganizations = ref<OrganizationUnit[]>([])
  const remoteEmployees = ref<Employee[]>([])
  const loading = ref(false)
  const loadError = ref('')
  const organizations = computed(() =>
    backendCoreEnabled ? remoteOrganizations.value : store.state.organizations
  )
  const employees = computed(() =>
    backendCoreEnabled ? remoteEmployees.value : store.state.employees
  )
  async function loadRemote() {
    loading.value = true
    loadError.value = ''
    try {
      const [units, people] = await Promise.all([
        backendCore.organizations(),
        backendCore.directory()
      ])
      remoteOrganizations.value = units
      remoteEmployees.value = people.map((person) => mapEmployee(person, units))
    } catch (error) {
      loadError.value = (error as Error).message
    } finally {
      loading.value = false
    }
  }
  onMounted(() => {
    if (backendCoreEnabled) void loadRemote()
  })
  let activatedOnce = false
  onActivated(() => {
    if (activatedOnce && backendCoreEnabled) void loadRemote()
    activatedOnce = true
  })
  const saved = JSON.parse(sessionStorage.getItem('hr-employee-filters') || '{}')
  const filter = reactive({
    keyword: saved.keyword || '',
    companyId: saved.companyId || '',
    departmentId: saved.departmentId || '',
    teamId: saved.teamId || '',
    status: saved.status || '全部'
  })
  watch(filter, (value) => sessionStorage.setItem('hr-employee-filters', JSON.stringify(value)))
  const companies = computed(() =>
    organizations.value.filter((unit) => unit.type === 'company' && unit.status === '啟用')
  )
  const departments = computed(() =>
    organizations.value.filter(
      (unit) =>
        unit.type === 'department' && (!filter.companyId || unit.parentId === filter.companyId)
    )
  )
  const teams = computed(() =>
    organizations.value.filter(
      (unit) =>
        unit.type === 'team' && (!filter.departmentId || unit.parentId === filter.departmentId)
    )
  )
  const nameOf = (id: string) => organizations.value.find((unit) => unit.id === id)?.name || '—'
  const rows = computed(() =>
    employees.value.filter(
      (employee) =>
        (!filter.keyword ||
          `${employee.id}${employee.name}${employee.nickname || ''}`.includes(filter.keyword)) &&
        (!filter.companyId || employee.companyId === filter.companyId) &&
        (!filter.departmentId || employee.departmentId === filter.departmentId) &&
        (!filter.teamId || employee.teamId === filter.teamId) &&
        (filter.status === '全部' || employee.status === filter.status)
    )
  )
  watch(
    () => filter.companyId,
    () => {
      if (!departments.value.some((unit) => unit.id === filter.departmentId)) {
        filter.departmentId = ''
        filter.teamId = ''
      }
    }
  )
  watch(
    () => filter.departmentId,
    () => {
      if (!teams.value.some((unit) => unit.id === filter.teamId)) filter.teamId = ''
    }
  )
  const drawer = ref(false)
  const category = ref('正職')
  const saving = ref(false)
  const draft = reactive({
    id: '',
    name: '',
    nickname: '',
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
    hireDate: '2026-09-15',
    employmentStage: '正式' as '試用' | '正式',
    probationEndDate: '',
    supervisorId: '',
    updatedAt: '2026-09-15'
  })
  function add() {
    if (
      backendCoreEnabled &&
      (!companies.value.length ||
        !organizations.value.some((unit) => unit.type === 'department' && unit.status === '啟用'))
    ) {
      ElMessage.warning('請先在組織管理建立啟用中的公司與部門')
      return
    }
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
    Object.assign(draft, {
      id: '',
      name: '',
      nickname: '',
      dept: '',
      title: '',
      status: '在職',
      from: backendCoreEnabled ? today : '2026-09-15',
      to: '',
      companyId: '',
      departmentId: '',
      teamId: '',
      phone: '',
      email: '',
      emergencyContact: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      hireDate: backendCoreEnabled ? today : '2026-09-15',
      employmentStage: '正式',
      probationEndDate: '',
      supervisorId: '',
      updatedAt: backendCoreEnabled ? today : '2026-09-15'
    })
    category.value = '正職'
    drawer.value = true
  }
  const draftDepartments = computed(() =>
    organizations.value.filter(
      (unit) =>
        unit.type === 'department' &&
        companies.value.some((c) => c.id === unit.parentId) &&
        unit.status === '啟用'
    )
  )
  const draftTeams = computed(() =>
    organizations.value.filter(
      (unit) =>
        unit.type === 'team' && unit.parentId === draft.departmentId && unit.status === '啟用'
    )
  )
  watch(
    () => draft.departmentId,
    () => {
      if (!draftTeams.value.some((unit) => unit.id === draft.teamId)) draft.teamId = ''
    }
  )
  const directoryRows = computed(() => {
    const asOf = today()
    return rows.value.map((p) => ({
      ...p,
      department: nameOf(p.departmentId),
      team: p.teamId ? nameOf(p.teamId) : '未分組',
      category:
        p.status === '離職'
          ? '離職'
          : p.status === '留停'
            ? '留職停薪'
            : p.employmentStage === '試用'
              ? '試用'
              : '正職',
      service: serviceTime(p.hireDate, p.status === '離職' ? p.to : asOf),
      age: ageAt(p.birthday, asOf)
    }))
  })
  const columns = [
    ['department', '部門', 145],
    ['team', '組別', 125],
    ['title', '職務名稱', 140],
    ['category', '類別', 95],
    ['hireDate', '實際入職日期', 135],
    ['service', '服務時間', 145],
    ['probationEndDate', '試用期滿日', 180],
    ['nationalId', '身分證號碼', 125],
    ['birthday', '生日', 120],
    ['age', '年齡', 75],
    ['email', 'Mail', 210],
    ['phone', '電話', 145],
    ['messenger', '通訊軟體', 155]
  ] as const
  async function save() {
    if (saving.value) return
    if (
      !draft.id.trim() ||
      !draft.name.trim() ||
      !draft.departmentId ||
      !draft.hireDate ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())
    ) {
      ElMessage.error('請填寫工號、姓名、部門、有效電子信箱與到職日')
      return
    }
    saving.value = true
    try {
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(draft.id)) {
        ElMessage.error('工號限 32 字以內的英數字、底線或連字號')
        return
      }
      if (employees.value.some((p) => p.id === draft.id)) {
        ElMessage.error('此工號已使用')
        return
      }
      draft.email = draft.email.trim().toLowerCase()
      draft.companyId =
        organizations.value.find((unit) => unit.id === draft.departmentId)?.parentId || ''
      draft.status =
        category.value === '離職' ? '離職' : category.value === '留職停薪' ? '留停' : '在職'
      draft.employmentStage = category.value === '試用' ? '試用' : '正式'
      if (category.value !== '試用') draft.probationEndDate = ''
      draft.dept = nameOf(draft.departmentId)
      if (backendCoreEnabled) {
        await backendCore.createEmployee({
          id: draft.id,
          name: draft.name,
          nickname: draft.nickname,
          companyId: unitNumber(draft.companyId, 'company'),
          departmentId: unitNumber(draft.departmentId, 'department'),
          teamId: draft.teamId ? unitNumber(draft.teamId, 'team') : null,
          supervisorId: draft.supervisorId || null,
          title: draft.title,
          phone: draft.phone,
          email: draft.email,
          emergencyContactName: draft.emergencyContactName,
          emergencyContactPhone: draft.emergencyContactPhone,
          hireDate: draft.hireDate,
          probationEndDate: draft.probationEndDate || null,
          employmentStage: draft.employmentStage === '試用' ? 'probation' : 'regular',
          status:
            category.value === '離職'
              ? 'departed'
              : category.value === '留職停薪'
                ? 'on_leave'
                : 'active'
        })
        await loadRemote()
        drawer.value = false
        ElMessage.success('員工主檔已儲存至後端')
        return
      }
      store.saveEmployee({ ...draft })
      store.state.employmentEvents.push({
        id: crypto.randomUUID(),
        employeeId: draft.id,
        type: '到職',
        effectiveDate: draft.hireDate,
        reason: '建立員工主檔',
        actor: '目前使用者',
        companyId: draft.companyId,
        departmentId: draft.departmentId,
        teamId: draft.teamId,
        recordedAt: new Date().toISOString()
      })
      drawer.value = false
      ElMessage.success('員工主檔已建立')
    } catch (error) {
      ElMessage.error((error as Error).message)
    } finally {
      saving.value = false
    }
  }
  function open(id: string, tab = '') {
    if (backendCoreEnabled && isAssignmentEntry.value) {
      ElMessage.warning('出勤指派尚未接入後端，不能對正式人員資料執行演示指派')
      return
    }
    void router.push({ name: 'HrEmployeeProfile', params: { id }, query: tab ? { tab } : {} })
  }
  function simulate(action: string) {
    ElMessage.success(`${action}已完成模擬；未連接外部檔案服務`)
  }
</script>

<template>
  <div class="hr-page">
    <HrPageHeader
      :title="isAssignmentEntry ? '個別值班指派' : '人員列表'"
      :description="
        isAssignmentEntry
          ? '組織範圍只用來篩選；仍逐位員工建立獨立指派。'
          : backendCoreEnabled
            ? undefined
            : '從名單進入員工主檔，集中管理任職、出勤紀錄、登入帳號與薪資結構。'
      "
    >
      <div class="flex items-center gap-2"
        ><span class="muted">共 {{ rows.length }} 位員工</span
        ><el-button v-if="!backendCoreEnabled" :icon="Upload" @click="simulate('匯入檢查')"
          >匯入（模擬）</el-button
        ><el-button v-if="!backendCoreEnabled" :icon="Download" @click="simulate('匯出')"
          >匯出（模擬）</el-button
        ><el-button type="primary" :icon="Plus" @click="add">新增員工</el-button></div
      >
    </HrPageHeader>
    <HrAccessBoundary>
      <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" class="mb-4"
        ><el-button @click="loadRemote">重試連線</el-button></el-alert
      >
      <el-alert
        v-if="isAssignmentEntry"
        title="目前選取只會縮小員工名單。點選「設定出勤」後，系統會在該員工名下新增一筆個別指派與有效期間。"
        type="info"
        :closable="false"
        class="mb-5"
      />
      <el-card class="panel search-panel" shadow="never"
        ><div class="employee-filters">
          <el-input
            v-model="filter.keyword"
            :prefix-icon="Search"
            placeholder="工號、姓名或暱稱"
            clearable
          />
          <el-select v-model="filter.companyId" clearable placeholder="全部公司"
            ><el-option
              v-for="item in companies"
              :key="item.id"
              :label="item.name"
              :value="item.id"
          /></el-select>
          <el-select v-model="filter.departmentId" clearable placeholder="全部部門"
            ><el-option
              v-for="item in departments"
              :key="item.id"
              :label="item.name"
              :value="item.id"
          /></el-select>
          <el-select v-model="filter.teamId" clearable placeholder="全部組別"
            ><el-option v-for="item in teams" :key="item.id" :label="item.name" :value="item.id"
          /></el-select>
          <el-select v-model="filter.status"
            ><el-option
              v-for="value in ['全部', '在職', '留停', '離職']"
              :key="value"
              :value="value"
              :label="value === '全部' ? '全部在職狀態' : value"
          /></el-select> </div
      ></el-card>
      <ElCard class="panel">
        <HrPagedList :rows="directoryRows" v-slot="{ pageRows }"><ArtTable
          height="auto"
          max-height="min(64vh, 700px)"
          :show-table-header="false"
          :data="pageRows"
          v-loading="loading"
          stripe
          empty-text="沒有符合篩選條件的員工"
        >
          <el-table-column fixed="left" prop="id" label="工號" width="132" show-overflow-tooltip />
          <el-table-column fixed="left" prop="name" label="姓名" width="108" show-overflow-tooltip>
            <template #default="{ row }"
              ><el-button link type="primary" @click="open(row.id)">{{
                row.name
              }}</el-button></template
            >
          </el-table-column>
          <el-table-column
            fixed="left"
            prop="nickname"
            label="暱稱"
            width="90"
            show-overflow-tooltip
          >
            <template #default="{ row }">{{ row.nickname || '—' }}</template>
          </el-table-column>
          <el-table-column
            v-for="[key, label, width] in columns"
            :key="key"
            :label="label"
            :width="width"
            show-overflow-tooltip
          >
            <template #default="{ row }">{{ row[key] === 0 ? 0 : row[key] || '—' }}</template>
          </el-table-column>
          <el-table-column fixed="right" label="操作" width="100"
            ><template #default="{ row }"
              ><el-button
                link
                type="primary"
                @click="open(row.id, isAssignmentEntry ? 'attendance' : '')"
                >{{ isAssignmentEntry ? '設定出勤' : '進入主檔' }}</el-button
              ></template
            ></el-table-column
          >
        </ArtTable></HrPagedList>
      </ElCard>
      <el-drawer v-model="drawer" title="新增員工主檔" size="min(680px, 100vw)" destroy-on-close>
        <el-form label-position="top" class="form-grid" @submit.prevent="save">
          <h3 class="hr-form-stage" style="grid-column: 1/-1">人員識別</h3
          ><el-form-item label="工號" required
            ><el-input v-model.trim="draft.id" maxlength="32" placeholder="輸入公司員工編號"
          /></el-form-item>
          <el-form-item label="姓名" required
            ><el-input v-model.trim="draft.name" maxlength="120"
          /></el-form-item>
          <el-form-item label="暱稱"
            ><el-input v-model.trim="draft.nickname" maxlength="80"
          /></el-form-item>
          <h3 class="hr-form-stage" style="grid-column: 1/-1">任職與帳號</h3
          ><el-form-item label="部門" required
            ><el-select v-model="draft.departmentId" filterable>
              <el-option
                v-for="unit in draftDepartments"
                :key="unit.id"
                :value="unit.id"
                :label="nameOf(unit.parentId) + '／' + unit.name"
              /> </el-select
          ></el-form-item>
          <el-form-item label="組別"
            ><el-select v-model="draft.teamId" clearable>
              <el-option
                v-for="unit in draftTeams"
                :key="unit.id"
                :value="unit.id"
                :label="unit.name"
              /> </el-select
          ></el-form-item>
          <el-form-item label="電子信箱（登入帳號）" required
            ><el-input v-model.trim="draft.email" type="email"
          /></el-form-item>
          <el-form-item label="到職日" required
            ><el-date-picker v-model="draft.hireDate" type="date" value-format="YYYY-MM-DD"
          /></el-form-item>
          <el-form-item label="類別"
            ><el-select v-model="category"
              ><el-option
                v-for="value in ['正職', '試用', '離職', '留職停薪']"
                :key="value"
                :value="value" /></el-select
          ></el-form-item>
          <el-form-item v-if="category === '試用'" label="試用期滿日"
            ><el-date-picker v-model="draft.probationEndDate" type="date" value-format="YYYY-MM-DD"
          /></el-form-item>
        </el-form>
        <template #footer
          ><el-button @click="drawer = false">取消</el-button
          ><el-button type="primary" :loading="saving" @click="save"
            >建立員工主檔</el-button
          ></template
        >
      </el-drawer>
    </HrAccessBoundary>
  </div>
</template>
<style lang="scss" scoped>
  @use '../style';
  .employee-filters {
    display: grid;
    grid-template-columns: 1.4fr repeat(4, 1fr);
    gap: 12px;
    min-width: 0;
  }
  @media (max-width: 1200px) {
    .employee-filters {
      grid-template-columns: repeat(3, 1fr);
    }
  }
  @media (max-width: 700px) {
    .employee-filters {
      grid-template-columns: 1fr;
    }
  }
</style>
