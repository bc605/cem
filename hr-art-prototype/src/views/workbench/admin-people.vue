<script setup lang="ts">
  import EmployeePicker from './employee-picker.vue'
  import { today } from '@/api/hr/attendance-settings'
  import AdminTablePanel from './admin-table-panel.vue'
  import AdminQuery from './admin-query.vue'
  import ProfileSection from '@/views/hr/employee-profile/profile-section.vue'
  import EmployeeSlips from '@/views/hr/employee-profile/employee-slips.vue'
  import PeopleRecords from './admin-people-records.vue'
  import EmployeeAttendance from './admin-employee-attendance.vue'
  import { computed, onMounted, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { useElementSize } from '@vueuse/core'
  import { z } from 'zod'
  import { adminCall, adminScope } from '@/api/admin'
  import { employeeSchema, getOrg, orgSchema, statusText } from '@/api/admin-hr'
  import { pageOf } from '@/api/crm'
  const route = useRoute(),
    router = useRouter()
  type Employee = z.infer<typeof employeeSchema>
  const activeCount = ref(0),
    probationCount = ref(0)
  function elapsed(start: string | null, age = false) {
    if (!start) return '—'
    const now = today()
    if (start > now) return age ? '—' : '未到職'
    const [y, m, d] = start.split('-').map(Number),
      [year, month, day] = now.split('-').map(Number)
    const months = Math.max(0, (year - y) * 12 + month - m - Number(day < d))
    return age
      ? Math.floor(months / 12) + ' 歲'
      : Math.floor(months / 12) + ' 年 ' + (months % 12) + ' 月'
  }
  const category = (p: Employee) => (p.employmentStage === 'regular' ? '正職' : '試用')
  const profileEdit = ref(false)
  const person = ref<Employee>(),
    rows = ref<Employee[]>([]),
    total = ref(0),
    search = ref(''),
    term = ref(''),
    page = ref(1),
    size = ref(25)
  const data = ref<z.infer<typeof orgSchema>>({
    companies: [],
    departments: [],
    teams: [],
    initialGroups: [],
    positions: [],
    canEditPositions: false,
  })
  const permits = (permission: string) =>
    !!person.value && adminScope(permission, person.value.companyId, person.value.departmentId)
  const recordTabs = computed(() => [
    ...(permits('attendance.view')
      ? [
          { kind: 'clock', title: '打卡紀錄' },
          { kind: 'leave-records', title: '請假紀錄' },
          { kind: 'worklogs', title: '工作日誌' },
        ]
      : []),
    { kind: 'changes', title: '任職異動' },
  ])
  const error = ref(''),
    formError = ref(''),
    dialog = ref(false),
    saving = ref(false)
  const container = ref<HTMLElement>()
  const { width } = useElementSize(container)
  const wide = computed(() => width.value >= 760)
  const summary = computed(() => {
    const p = person.value
    return p
      ? [
          ['部門', p.department],
          ['組別', p.team || '未分組'],
          ['職務', p.title || '—'],
          ['直屬主管', p.supervisor || '—'],
          ['到職日', p.hireDate],
        ]
      : []
  })
  const blank = () => ({
    id: '',
    phone: '',
    messenger: '',
    note: '',
    nationalId: '',
    birthday: null as string | null,
    emergencyContactName: '',
    emergencyContactPhone: '',
    probationEndDate: null as string | null,
    employmentStage: 'regular',
    supervisorId: null as string | null,
    name: '',
    nickname: '',
    email: '',
    password: '',
    hireDate: '',
    companyId: 0,
    departmentId: 0,
    teamId: 0,
    positionId: 0,
    isTeamLeader: false,
    isDepartmentHead: false,
    reason: '',
  })
  const form = ref(blank())
  const sensitive = computed(() =>
    adminScope('people.sensitive', form.value.companyId, form.value.departmentId),
  )
  const permitted = computed(() =>
    data.value.departments.filter(
      (d) => d.status === 'active' && adminScope('people.create', d.companyId, d.id),
    ),
  )
  const companies = computed(() =>
    data.value.companies.filter(
      (c) => c.status === 'active' && permitted.value.some((d) => d.companyId === c.id),
    ),
  )
  const departments = computed(() =>
    permitted.value.filter((d) => d.companyId === form.value.companyId),
  )
  const teams = computed(() =>
    data.value.teams.filter(
      (t) => t.status === 'active' && t.departmentId === form.value.departmentId,
    ),
  )
  watch(
    () => form.value.companyId,
    () => {
      if (profileEdit.value) return
      form.value.supervisorId = null
      form.value.departmentId = departments.value[0]?.id ?? 0
    },
  )
  watch(
    () => form.value.departmentId,
    () => {
      if (profileEdit.value) return
      form.value.isTeamLeader = false
      form.value.teamId = 0
    },
  )
  let generation = 0
  const filters = ref({
    company: Number(route.query.company) || undefined,
    department: Number(route.query.department) || undefined,
    team: Number(route.query.team) || undefined,
    status: '',
  })
  const selected = ref({ ...filters.value })
  const filterDepartments = computed(() =>
    data.value.departments.filter(
      (d) => !filters.value.company || d.companyId === filters.value.company,
    ),
  )
  const filterTeams = computed(() =>
    data.value.teams.filter((t) =>
      filters.value.department
        ? t.departmentId === filters.value.department
        : filterDepartments.value.some((d) => d.id === t.departmentId),
    ),
  )
  function clearDepartment() {
    filters.value.department = filters.value.team = undefined
  }
  function resetFilters() {
    filters.value = { company: undefined, department: undefined, team: undefined, status: '' }
    search.value = ''
    searchPeople()
    if (Object.keys(route.query).length) void router.replace({ name: 'AdminPeople' })
  }
  function searchPeople() {
    selected.value = { ...filters.value }
    page.value = 1
    term.value = search.value.trim()
  }
  async function load() {
    const token = ++generation
    error.value = ''
    try {
      if (route.params.id) {
        const result = await adminCall(
          employeeSchema,
          'hr/employees/' + encodeURIComponent(String(route.params.id)),
        )
        if (token === generation) person.value = result
      } else {
        const result = await adminCall(
          pageOf(employeeSchema).extend({ active: z.number(), probation: z.number() }),
          'hr/employees?' +
            new URLSearchParams({
              search: term.value,
              page: String(page.value),
              pageSize: String(size.value),
              ...(selected.value.company ? { companyId: String(selected.value.company) } : {}),
              ...(selected.value.department
                ? { departmentId: String(selected.value.department) }
                : {}),
              ...(selected.value.team ? { teamId: String(selected.value.team) } : {}),
              ...(selected.value.status ? { status: selected.value.status } : {}),
            }),
        )
        if (token === generation) {
          rows.value = result.items
          activeCount.value = result.active
          probationCount.value = result.probation
          total.value = result.total
        }
      }
    } catch (e) {
      if (token === generation) {
        rows.value = []
        person.value = undefined
        error.value = (e as Error).message
      }
    }
  }
  watch(
    () => route.params.id,
    () => {
      person.value = undefined
      dialog.value = false
      void load()
    },
  )
  watch([page, size, term, selected], load)
  watch(
    () => route.query,
    (q) => {
      if (route.name !== 'AdminPeople') return
      filters.value = {
        company: Number(q.company) || undefined,
        department: Number(q.department) || undefined,
        team: Number(q.team) || undefined,
        status: '',
      }
      search.value = ''
      searchPeople()
    },
  )
  onMounted(async () => {
    await load()
    try {
      data.value = await getOrg('people')
    } catch (e) {
      error.value = (e as Error).message
    }
  })
  function open(edit = false) {
    profileEdit.value = edit
    form.value = {
      ...blank(),
      email: person.value?.email ?? '',
      companyId: companies.value[0]?.id ?? 0,
      departmentId: permitted.value.find((d) => d.companyId === companies.value[0]?.id)?.id ?? 0,
    }
    if (edit && person.value)
      Object.assign(form.value, {
        ...person.value,
        teamId: person.value.teamId ?? 0,
        positionId: person.value.positionId ?? 0,
      })
    formError.value = ''
    dialog.value = true
  }
  async function toggleAccount() {
    const p = person.value
    if (!p || saving.value) return
    const enable = p.accountStatus === '停用'
    const answer = await ElMessageBox.prompt(
      '請填寫異動原因',
      (enable ? '啟用' : '停用') + '員工帳號 · ' + p.name,
      {
        inputPattern: /\S/,
        inputErrorMessage: '原因不可空白',
        confirmButtonText: '確認',
        cancelButtonText: '取消',
      },
    ).catch(() => null)
    if (!answer) return
    saving.value = true
    try {
      await adminCall(
        z.object({ ok: z.boolean() }),
        'hr/employees/' +
          encodeURIComponent(p.id) +
          '/credentials/' +
          (enable ? 'enable' : 'disable'),
        { reason: answer.value, expectedVersion: p.version },
      )
      await load()
      ElMessage.success('帳號狀態已更新')
    } catch (e) {
      ElMessage.error((e as Error).message)
    } finally {
      saving.value = false
    }
  }
  async function save() {
    if (saving.value) return
    saving.value = true
    formError.value = ''
    try {
      const f = form.value
      const basics = {
        name: f.name,
        nickname: f.nickname,
        phone: f.phone,
        messenger: f.messenger,
        note: f.note,
        probationEndDate: f.probationEndDate || null,
        ...(sensitive.value
          ? {
              nationalId: f.nationalId || '',
              birthday: f.birthday || null,
              emergencyContactName: f.emergencyContactName || '',
              emergencyContactPhone: f.emergencyContactPhone || '',
            }
          : {}),
      }
      if (person.value) {
        const p = person.value,
          path = 'hr/employees/' + encodeURIComponent(p.id)
        const common = { expectedVersion: p.version, reason: f.reason }
        const ok = z.object({ ok: z.boolean() })
        if (profileEdit.value) {
          await adminCall(
            ok,
            path,
            { ...basics, ...common, ...(p.email !== f.email ? { loginEmail: f.email } : {}) },
            'PATCH',
          )
          dialog.value = false
          await load()
          ElMessage.success('主檔已更新')
          return
        }
        const provision = p.accountStatus === '未開通'
        await adminCall(ok, path + '/credentials/' + (provision ? 'provision' : 'reset-password'), {
          ...common,
          initialPassword: f.password,
          ...(provision ? { email: f.email } : {}),
        })
        dialog.value = false
        f.password = ''
        await load()
        ElMessage.success('帳號已更新')
      } else {
        if (!f.hireDate || !f.companyId || !f.departmentId) throw Error('請選擇到職日、公司與部門')

        const created = await adminCall(z.object({ id: z.string() }), 'hr/employees', {
          ...basics,
          employeeNo: f.id,
          ...(f.email ? { loginEmail: f.email } : {}),
          hireDate: f.hireDate,
          companyId: f.companyId,
          departmentId: f.departmentId,
          employmentStage: f.employmentStage,
          managerId: f.supervisorId || null,
          isTeamLeader: f.isTeamLeader,
          isDepartmentHead: f.isDepartmentHead,
          teamId: f.teamId || null,
          positionId: f.positionId || null,
        })
        dialog.value = false
        f.password = ''
        await router.push({ name: 'AdminPerson', params: { id: created.id } })
        ElMessage.success('員工主檔已建立，帳號尚未開通')
      }
    } catch (e) {
      formError.value = (e as Error).message
    } finally {
      saving.value = false
    }
  }
</script>
<template>
  <section ref="container" class="hr-admin">
    <header>
      <div>
        <h1>{{ route.params.id ? '員工主檔' : '人員列表' }}</h1>
        <div v-if="person" class="employee-context">
          <strong>{{ person.name }}</strong>
          <el-tag :type="person.status === 'active' ? 'success' : 'info'" size="small">
            {{ statusText(person.status) }}
          </el-tag>
          <span>{{ person.employeeNo }} · {{ person.company }}</span>
        </div>
      </div>
      <div v-if="route.params.id" class="employee-actions">
        <el-button @click="router.push({ name: 'AdminPeople' })">返回人員列表</el-button>
        <el-button v-if="person && permits('people.edit')" type="primary" plain @click="open(true)"
          >編輯主檔</el-button
        >
      </div>
    </header>
    <el-alert v-if="error" :title="error" type="error" />
    <template v-else-if="!route.params.id">
      <AdminQuery @search="searchPeople" @reset="resetFilters">
        <el-form-item label="關鍵字">
          <el-input v-model="search" placeholder="搜尋工號、姓名或暱稱" clearable />
        </el-form-item>
        <el-form-item label="公司"
          ><el-select
            v-model="filters.company"
            filterable
            clearable
            placeholder="全部公司"
            @change="clearDepartment"
          >
            <el-option
              v-for="c in data.companies"
              :key="c.id"
              :label="c.name"
              :value="c.id"
            /> </el-select
        ></el-form-item>
        <el-form-item label="部門"
          ><el-select
            v-model="filters.department"
            filterable
            clearable
            placeholder="全部部門"
            @change="filters.team = undefined"
          >
            <el-option
              v-for="d in filterDepartments"
              :key="d.id"
              :label="d.name"
              :value="d.id"
            /> </el-select
        ></el-form-item>
        <el-form-item label="組別"
          ><el-select v-model="filters.team" filterable clearable placeholder="全部組別">
            <el-option
              v-for="t in filterTeams"
              :key="t.id"
              :label="t.name"
              :value="t.id"
            /> </el-select
        ></el-form-item>
        <el-form-item label="在職狀態"
          ><el-select v-model="filters.status" clearable value-on-clear="" placeholder="全部狀態">
            <el-option
              v-for="v in ['active', 'on_leave', 'departed']"
              :key="v"
              :label="statusText(v)"
              :value="v"
            /> </el-select
        ></el-form-item>
      </AdminQuery>
      <AdminTablePanel @refresh="load">
        <template #actions
          ><el-button v-if="companies.length" type="primary" @click="open()">新增員工</el-button>
          <el-tag round type="success" effect="plain">在職 {{ activeCount }} 人</el-tag>
          <el-tag round effect="plain">其中試用 {{ probationCount }} 人</el-tag></template
        >
        <ArtTable
          height="auto"
          :data="rows"
          empty-text="沒有符合條件的員工"
          show-overflow-tooltip
          scrollbar-always-on
          ><el-table-column
            prop="employeeNo"
            label="工號"
            min-width="148"
            :fixed="wide"
          /><el-table-column label="姓名" min-width="116" :fixed="wide"
            ><template #default="{ row }"
              ><RouterLink :to="{ name: 'AdminPerson', params: { id: row.id } }">{{
                row.name
              }}</RouterLink></template
            ></el-table-column
          ><el-table-column
            prop="nickname"
            label="暱稱"
            min-width="100"
            :fixed="wide"
          /><el-table-column prop="company" min-width="162" label="公司" /><el-table-column
            prop="department"
            label="部門"
            min-width="135"
          /><el-table-column prop="team" min-width="120" label="組別" /><el-table-column
            prop="title"
            label="職務"
            min-width="132"
          /><el-table-column prop="supervisor" label="直屬主管" min-width="125" />
          <el-table-column label="類別" width="88"
            ><template #default="{ row }">{{ category(row) }}</template></el-table-column
          >
          <el-table-column label="工作模式" width="105"
            ><template #default="{ row }">{{
              row.remote ? '遠端' : '實體'
            }}</template></el-table-column
          >
          <el-table-column prop="hireDate" label="實際入職日期" min-width="140" />
          <el-table-column label="服務時間" min-width="124"
            ><template #default="{ row }">{{ elapsed(row.hireDate) }}</template></el-table-column
          >
          <el-table-column prop="probationEndDate" label="試用期滿日" min-width="132" />
          <el-table-column prop="birthday" label="生日" width="132">
            <template #default="{ row }">
              <span
                v-if="!adminScope('people.sensitive', row.companyId, row.departmentId)"
                class="restricted-field"
                title="需要此部門的敏感資料權限"
                >未授權</span
              >
              <template v-else>{{ row.birthday || '未填寫' }}</template>
            </template>
          </el-table-column>
          <el-table-column label="年齡" width="92"
            ><template #default="{ row }">{{
              elapsed(row.birthday, true)
            }}</template></el-table-column
          >
          <el-table-column prop="email" label="Mail" min-width="224" />
          <el-table-column prop="phone" label="電話" min-width="145" />
          <el-table-column prop="messenger" label="通訊軟體" min-width="145" />
          <el-table-column label="在職狀態" min-width="108"
            ><template #default="{ row }">{{ statusText(row.status) }}</template></el-table-column
          >
          <el-table-column prop="accountStatus" min-width="110" label="帳號狀態" />
          <el-table-column label="操作" :fixed="width >= 480 ? 'right' : false" width="100">
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                @click="router.push({ name: 'AdminPerson', params: { id: row.id } })"
                >進入主檔</el-button
              >
            </template>
          </el-table-column>
        </ArtTable>
        <el-pagination
          v-model:current-page="page"
          v-model:page-size="size"
          :total="total"
          :page-sizes="[25, 50, 100]"
          layout="total, sizes, prev, pager, next"
          @size-change="page = 1"
        />
      </AdminTablePanel>
    </template>
    <template v-else-if="person">
      <dl class="employment-summary" aria-label="任職摘要">
        <div v-for="[label, value] in summary" :key="label" class="admin-surface">
          <dt>{{ label }}</dt>
          <dd :title="value">{{ value }}</dd>
        </div>
      </dl>
      <el-tabs :key="person.id" model-value="details" class="employee-tabs">
        <el-tab-pane label="員工資料" name="details">
          <el-descriptions
            border
            :column="width >= 650 ? 2 : 1"
            :label-width="width >= 650 ? 138 : 120"
          >
            <el-descriptions-item label="工號">{{ person.employeeNo }}</el-descriptions-item>
            <el-descriptions-item label="姓名">{{ person.name }}</el-descriptions-item>
            <el-descriptions-item label="暱稱">{{ person.nickname || '—' }}</el-descriptions-item>
            <el-descriptions-item label="公司">{{ person.company }}</el-descriptions-item>
            <el-descriptions-item label="是否為組長">{{
              person.isTeamLeader ? '是' : '否'
            }}</el-descriptions-item>
            <el-descriptions-item label="是否為部門主管">{{
              person.isDepartmentHead ? '是' : '否'
            }}</el-descriptions-item>
            <el-descriptions-item label="類別">{{ category(person) }}</el-descriptions-item>
            <el-descriptions-item label="試用期滿日">{{
              person.probationEndDate || '—'
            }}</el-descriptions-item>
            <el-descriptions-item label="服務時間">{{
              elapsed(person.hireDate)
            }}</el-descriptions-item>
            <el-descriptions-item label="工作模式">{{
              person.remote ? '遠端' : '實體'
            }}</el-descriptions-item>
            <el-descriptions-item label="生日">
              <template v-if="permits('people.sensitive')">{{
                person.birthday || '未填寫'
              }}</template>
              <span v-else class="restricted-field">需敏感資料權限</span>
            </el-descriptions-item>
            <el-descriptions-item label="年齡">{{
              permits('people.sensitive') ? elapsed(person.birthday, true) : '—'
            }}</el-descriptions-item>
            <template v-if="permits('people.sensitive')">
              <el-descriptions-item label="身分證號碼">{{
                person.nationalId || '—'
              }}</el-descriptions-item>
              <el-descriptions-item label="緊急聯絡人">{{
                person.emergencyContactName || '—'
              }}</el-descriptions-item>
              <el-descriptions-item label="緊急聯絡電話">{{
                person.emergencyContactPhone || '—'
              }}</el-descriptions-item>
            </template>
            <el-descriptions-item label="電話">{{ person.phone || '—' }}</el-descriptions-item>
            <el-descriptions-item label="通訊軟體">{{
              person.messenger || '—'
            }}</el-descriptions-item>
            <el-descriptions-item label="Mail">{{ person.email || '—' }}</el-descriptions-item>
            <el-descriptions-item label="員工帳號">
              <span>{{ person.accountStatus }}</span>
              <el-button
                v-if="
                  person.status !== 'departed' &&
                  person.accountStatus !== '停用' &&
                  permits(person.accountStatus === '未開通' ? 'people.activate' : 'people.reset')
                "
                type="primary"
                link
                @click="open()"
                >{{
                  person.accountStatus === '未開通' ? '開通員工帳號' : '重設員工密碼'
                }}</el-button
              >
              <el-button
                link
                :loading="saving"
                v-if="
                  permits('people.status') &&
                  person.accountStatus !== '未開通' &&
                  person.status !== 'departed'
                "
                :type="person.accountStatus === '停用' ? 'primary' : 'danger'"
                @click="toggleAccount"
                >{{ person.accountStatus === '停用' ? '啟用員工帳號' : '停用員工帳號' }}</el-button
              >
            </el-descriptions-item>
            <el-descriptions-item label="備註" :span="2">{{
              person.note || '—'
            }}</el-descriptions-item>
          </el-descriptions>
        </el-tab-pane>
        <el-tab-pane v-if="permits('compensation.view')" label="薪資投保" name="compensation" lazy>
          <ProfileSection
            :employee-id="person.id"
            section="compensation"
            :can-edit="permits('compensation.edit')"
          />
        </el-tab-pane>
        <el-tab-pane v-if="permits('payroll.view')" label="薪資單" name="slips" lazy>
          <EmployeeSlips :employee-id="person.id" />
        </el-tab-pane>
        <el-tab-pane v-if="permits('attendance.view')" label="出勤設定" name="attendance" lazy>
          <EmployeeAttendance @changed="load" :person="person" />
        </el-tab-pane>
        <el-tab-pane
          v-for="tab in recordTabs"
          :key="tab.kind"
          :name="tab.kind"
          :label="tab.title"
          lazy
        >
          <PeopleRecords @changed="load" :kind="tab.kind" :title="tab.title" :employee="person" />
        </el-tab-pane>
        <el-tab-pane v-if="permits('attachments.read')" label="附件" name="attachments" lazy>
          <ProfileSection
            :employee-id="person.id"
            section="attachments"
            :can-edit="permits('attachments.upload')"
          />
        </el-tab-pane>
      </el-tabs>
    </template>
    <el-dialog
      v-model="dialog"
      :title="
        profileEdit
          ? '編輯員工主檔'
          : !person
            ? '新增員工'
            : person.accountStatus === '未開通'
              ? '開通員工帳號'
              : '重設員工密碼'
      "
      :width="!person || profileEdit ? 'min(820px,94vw)' : 'min(520px,94vw)'"
      destroy-on-close
      @closed="form.password = ''"
    >
      <form id="employee-editor" @submit.prevent="save"
        ><template v-if="!person">
          <label
            >工號<el-input
              v-model.trim="form.id"
              maxlength="32"
              required
              pattern="[A-Za-z0-9_\-]+" /></label
          ><label>姓名<el-input v-model.trim="form.name" maxlength="120" required /></label
          ><label>暱稱<el-input v-model.trim="form.nickname" maxlength="80" /></label
          ><label
            >到職日<el-date-picker
              v-model="form.hireDate"
              type="date"
              required
              value-format="YYYY-MM-DD"
              format="YYYY-MM-DD"
              :clearable="false"
              aria-label="到職日"
              style="width: 100%"
          /></label>
          <label
            >公司<el-select aria-label="公司" v-model="form.companyId">
              <el-option
                v-for="c in companies"
                :key="c.id"
                :value="c.id"
                :label="c.name"
              /> </el-select
          ></label>
          <label
            >部門<el-select aria-label="部門" v-model="form.departmentId">
              <el-option
                v-for="d in departments"
                :key="d.id"
                :value="d.id"
                :label="d.name"
              /> </el-select
          ></label>
          <label
            >組別<el-select
              aria-label="組別"
              v-model="form.teamId"
              @change="form.isTeamLeader = false"
            >
              <el-option :value="0" label="未分組" />
              <el-option
                v-for="t in teams"
                :key="t.id"
                :value="t.id"
                :label="t.name"
              /> </el-select></label
        ></template>
        <template v-if="profileEdit"
          ><label>姓名<el-input v-model.trim="form.name" required maxlength="120" /></label
          ><label>暱稱<el-input v-model.trim="form.nickname" maxlength="80" /></label>
        </template>
        <template v-if="!person">
          <label
            >直屬主管<EmployeePicker v-model="form.supervisorId" manager :company="form.companyId"
          /></label>
          <label
            >類別<el-select v-model="form.employmentStage" aria-label="類別"
              ><el-option label="正職" value="regular" /><el-option
                label="試用"
                value="probation" /></el-select
          ></label>
          <label
            >職務<el-select aria-label="職務" v-model="form.positionId">
              <el-option :value="0" label="未指定" />
              <el-option
                v-for="p in data.positions.filter(
                  (p) => p.status === 'active' || p.id === person?.positionId,
                )"
                :key="p.id"
                :value="p.id"
                :label="p.name"
              /> </el-select></label
          ><el-checkbox :disabled="!form.teamId" v-model="form.isTeamLeader">是否為組長</el-checkbox
          ><el-checkbox v-model="form.isDepartmentHead">是否為部門主管</el-checkbox></template
        >
        <template v-if="!person || profileEdit">
          <label
            >試用期滿日<el-date-picker
              v-model="form.probationEndDate"
              value-format="YYYY-MM-DD"
              placeholder="依實際日期"
              style="width: 100%"
          /></label>
          <label>電話<el-input v-model.trim="form.phone" maxlength="40" /></label>
          <label>通訊軟體<el-input v-model.trim="form.messenger" maxlength="120" /></label>
          <label
            >生日
            <el-date-picker
              v-if="sensitive"
              v-model="form.birthday"
              aria-label="生日"
              placeholder="選擇生日"
              type="date"
              value-format="YYYY-MM-DD"
              style="width: 100%"
            />
            <el-input
              v-else
              disabled
              aria-label="生日"
              :placeholder="form.departmentId ? '需敏感資料權限' : '請先選擇部門'"
            />
          </label>
          <template v-if="sensitive">
            <label>身分證號碼<el-input v-model.trim="form.nationalId" maxlength="32" /></label>
            <label
              >緊急聯絡人<el-input
                v-model.trim="form.emergencyContactName"
                :required="!!form.emergencyContactPhone"
                maxlength="120"
            /></label>
            <label
              >緊急聯絡電話<el-input
                v-model.trim="form.emergencyContactPhone"
                :required="!!form.emergencyContactName"
                maxlength="40"
            /></label>
          </template>
          <label>備註<el-input v-model.trim="form.note" maxlength="1000" /></label>
        </template>
        <label
          v-if="
            (!profileEdit && (!person || person.accountStatus === '未開通')) ||
            (profileEdit && permits('people.activate') && person?.accountStatus !== '未開通')
          "
          >{{ person ? 'Mail（登入信箱）' : 'Mail（選填，開通時必填）' }}<el-input v-model.trim="form.email" type="email" :required="!!person"
        /></label>
        <label v-if="person && !profileEdit"
          >{{ person?.accountStatus === '已開通' ? '新密碼' : '初始密碼'
          }}<el-input
            v-model="form.password"
            type="password"
            autocomplete="new-password"
            placeholder="至少 12 個字元"
            minlength="12"
            maxlength="128"
            required
        /></label>
        <label v-if="person"
          >異動原因<el-input v-model.trim="form.reason" maxlength="500" required
        /></label>
        <p v-if="formError" role="alert">{{ formError }}</p></form
      ><template #footer
        ><el-button @click="dialog = false">取消</el-button
        ><el-button native-type="submit" form="employee-editor" type="primary" :loading="saving">{{
          profileEdit ? '儲存主檔' : person ? '儲存帳號' : '建立員工主檔'
        }}</el-button></template
      ></el-dialog
    >
  </section>
</template>
<style scoped src="./admin-hr.css"></style>
<style scoped>
  .employee-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .employee-actions :deep(.el-button) {
    margin: 0;
  }
  .employee-context {
    margin-top: 6px;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 14px;

    color: var(--el-text-color-secondary);
    overflow-wrap: anywhere;
  }
  .employee-context strong {
    color: var(--el-text-color-primary);
    font-size: 18px;
  }
  .employment-summary {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 12px;
    margin: 0;
  }
  .employment-summary .admin-surface {
    padding: 14px 16px;
    min-width: 0;
  }
  .employment-summary dt {
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }
  .employment-summary dd {
    margin: 5px 0 0;
    font-size: 17px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .employee-tabs :deep(.el-descriptions__content) {
    overflow-wrap: anywhere;
  }
  .employee-tabs :deep(.el-descriptions__content .el-button) {
    margin-left: 4px;
  }
  @media (max-width: 1200px) {
    .employee-tabs :deep(.el-tabs__item:not(:first-child)) {
      padding-left: 8px;
    }
    .employee-tabs :deep(.el-tabs__item:not(:last-child)) {
      padding-right: 8px;
    }
    .employment-summary .admin-surface {
      padding: 12px;
    }
    .employment-summary dd {
      font-size: 15px;
    }
  }
  @media (max-width: 900px) {
    .employment-summary {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
  }
  #employee-editor {
    grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
    max-height: 62dvh;
    overflow: auto;
  }
  #employee-editor p {
    grid-column: 1/-1;
  }
  .restricted-field {
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }
</style>
