<script setup lang="ts">
  import AdminTablePanel from './admin-table-panel.vue'
  import AdminQuery from './admin-query.vue'
  import { computed, onMounted, ref, watch } from 'vue'
  import { useMediaQuery } from '@vueuse/core'
  import { useRoute } from 'vue-router'
  import { z } from 'zod'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { adminCall, adminScope, refreshAdmin } from '@/api/admin'
  import { orgSchema, getOrg } from '@/api/admin-hr'
  import HrPagedList from '@/views/hr/modules/hr-paged-list.vue'
  import OrganizationBranch from '@/views/hr/organization/organization-branch.vue'
  import type { ScopedBranch } from '@/views/hr/organization/scoped-branch'
  const route = useRoute()
  const kind = computed(
    () =>
      String(route.path.split('/').pop()) as
        | 'companies'
        | 'departments'
        | 'teams'
        | 'positions'
        | 'chart'
  )
  const title = computed(() => String(route.meta.title))
  const editKind = ref(kind.value)
  const editorName = computed(
    () =>
      ({ companies: '公司', departments: '部門', teams: '組別', positions: '職務', chart: '架構' })[
        editKind.value
      ]
  )
  const unitName = computed(
    () =>
      ({ companies: '公司', departments: '部門', teams: '組別', positions: '職務', chart: '架構' })[
        kind.value
      ]
  )
  const data = ref<z.infer<typeof orgSchema>>({
    companies: [],
    departments: [],
    teams: [],
    initialGroups: [],
    positions: [],
    canEditPositions: false
  })
  const keyword = ref('')
  const state = ref('')
  const status = ref('')
  function query(reset = false) {
    if (reset) {
      keyword.value = state.value = ''
      companyFilter.value = departmentFilter.value = undefined
    }
    appliedCompany.value = companyFilter.value
    appliedDepartment.value = departmentFilter.value
    if (kind.value === 'chart') expandAll()
    search.value = keyword.value
    status.value = state.value
  }
  function defaultColumns(): import('@/types/component').ColumnOption[] {
    return [
      { prop: 'code', label: '代碼', minWidth: 112 },
      { prop: 'name', label: unitName.value + '名稱', minWidth: 126, disabled: true },
      ...(['teams', 'departments'].includes(kind.value)
        ? [
            { prop: 'companyId', label: '公司', minWidth: 132, useSlot: true },
            {
              prop: 'parent',
              label: kind.value === 'teams' ? '所屬部門' : '上層部門',
              minWidth: 112
            }
          ]
        : []),
      ...(['companies', 'departments'].includes(kind.value)
        ? [
            { prop: 'directCount', label: '直屬人數', minWidth: 94 },
            { prop: 'totalCount', label: '含下層人數', minWidth: 109 }
          ]
        : []),
      ...(kind.value === 'departments'
        ? [{ prop: 'heads', label: '部門主管', minWidth: 104 }]
        : []),
      ...(kind.value === 'teams'
        ? [
            { prop: 'memberCount', label: '成員人數', minWidth: 104, useSlot: true },
            { prop: 'leaders', label: '組長', minWidth: 110 }
          ]
        : []),
      ...(kind.value === 'positions'
        ? [{ prop: 'employeeCount', label: '引用人數', minWidth: 100 }]
        : []),
      { prop: 'status', label: '狀態', minWidth: 82, useSlot: true },
      {
        prop: 'actions',
        label: '操作',
        width: kind.value === 'departments' ? 224 : kind.value === 'companies' ? 158 : 96,
        fixed: 'right',
        disabled: true,
        useSlot: true
      }
    ]
  }
  const columns = ref(defaultColumns())
  const narrow = useMediaQuery('(max-width: 700px)')
  const visibleColumns = computed(() =>
    columns.value
      .filter((c) => c.visible !== false)
      .map((c) => (narrow.value && c.prop === 'actions' ? { ...c, fixed: false } : c))
  )
  const search = ref(''),
    error = ref(''),
    formError = ref(''),
    saving = ref(false),
    dialog = ref(false)
  const form = ref({
    id: 0,
    version: 0,
    originalParent: 0,
    name: '',
    companyId: 0,
    departmentId: 0,
    parentId: 0,
    initialGroupId: 0,
    status: 'active',
    reason: ''
  })
  const companies = computed(() => data.value.companies)
  const depts = computed(() => data.value.departments)
  const teams = computed(() => data.value.teams)
  const groups = computed(() =>
    data.value.initialGroups.filter((g) => g.companyId === form.value.companyId)
  )
  const deptById = computed(() => new Map(depts.value.map((d) => [d.id, d])))
  const companyById = computed(() => new Map(companies.value.map((c) => [c.id, c.name])))
  const eligibleCompanies = computed(() =>
    companies.value.filter(
      (c) =>
        c.status === 'active' &&
        ((dialog.value ? editKind.value : kind.value) === 'companies'
          ? adminScope('organization.createCompany', c.id) &&
            adminScope('system.users.assign', c.id) &&
            adminScope('organization.manage', c.id) &&
            data.value.initialGroups.some((g) => g.companyId === c.id)
          : (dialog.value ? editKind.value : kind.value) === 'teams'
            ? depts.value.some(
                (d) =>
                  d.companyId === c.id &&
                  d.status === 'active' &&
                  adminScope('organization.manage', c.id, d.id)
              )
            : adminScope('organization.manage', c.id))
    )
  )
  const deptsForForm = computed(() =>
    depts.value.filter(
      (d) =>
        d.companyId === form.value.companyId &&
        d.status === 'active' &&
        !(editKind.value === 'departments' && form.value.id && inBranch(d.id, form.value.id)) &&
        (editKind.value !== 'teams' || adminScope('organization.manage', d.companyId, d.id))
    )
  )
  function inBranch(id: number, root: number) {
    const seen = new Set<number>()
    while (id && !seen.has(id)) {
      if (id === root) return true
      seen.add(id)
      id = deptById.value.get(id)?.parentId ?? 0
    }
    return false
  }
  const companyFilter = ref<number>(),
    departmentFilter = ref<number>(),
    appliedCompany = ref<number>(),
    appliedDepartment = ref<number>()
  const departmentOptions = computed(() =>
    depts.value.filter((d) => !companyFilter.value || d.companyId === companyFilter.value)
  )
  const rows = computed(() => {
    const all =
      kind.value === 'positions'
        ? data.value.positions.map((p) => ({
            ...p,
            companyId: 0,
            departmentId: 0,
            parentId: 0,
            parent: ''
          }))
        : kind.value === 'teams'
          ? teams.value.map((t) => ({
              ...t,
              companyId: deptById.value.get(t.departmentId)!.companyId,
              departmentId: t.departmentId,
              leaders: t.leaders || '—',
              parentId: 0,
              parent: deptById.value.get(t.departmentId)?.name
            }))
          : kind.value === 'departments'
            ? depts.value.map((d) => ({
                ...d,
                departmentId: d.id,
                heads: d.heads || '—',
                parentId: d.parentId ?? 0,
                parent: deptById.value.get(d.parentId ?? 0)?.name ?? '—'
              }))
            : companies.value.map((c) => ({
                ...c,
                companyId: c.id,
                departmentId: 0,
                parentId: 0,
                parent: ''
              }))
    return all.filter(
      (r) =>
        (!appliedCompany.value || r.companyId === appliedCompany.value) &&
        (!appliedDepartment.value ||
          (kind.value === 'teams' ? r.departmentId : r.parentId) === appliedDepartment.value) &&
        (!status.value || r.status === status.value) &&
        (r.name + ' ' + r.code).toLowerCase().includes(search.value.trim().toLowerCase())
    )
  })
  type UnitRow = (typeof rows.value)[number]
  const expanded = ref<string[]>([])
  function branch(
    type: ScopedBranch['unit']['type'],
    row: (typeof companies.value)[number]
  ): ScopedBranch {
    return {
      unit: {
        type,
        id: type + row.id,
        code: row.code,
        name: row.name,
        status: row.status === 'active' ? '啟用' : '停用'
      },
      caption:
        type === 'team'
          ? ''
          : '直屬 ' +
            row.directCount +
            ' 人 · 含下層 ' +
            row.totalCount +
            ' 人' +
            (row.heads ? ' · 主管 ' + row.heads : ''),
      children: []
    }
  }
  const tree = computed(() => {
    const roots = new Map(companies.value.map((c) => [c.id, branch('company', c)]))
    const selected = depts.value.filter(
      (d) => !appliedDepartment.value || inBranch(d.id, appliedDepartment.value)
    )
    const nodes = new Map(selected.map((d) => [d.id, branch('department', d)]))
    for (const c of companies.value)
      if (depts.value.some((d) => d.companyId === c.id && adminScope('people.view', c.id, d.id)))
        roots.get(c.id)!.to = { name: 'AdminPeople', query: { company: c.id } }
    for (const d of selected) {
      const node = nodes.get(d.id)!
      if (adminScope('people.view', d.companyId, d.id))
        node.to = { name: 'AdminPeople', query: { company: d.companyId, department: d.id } }
      const parent = nodes.get(d.parentId ?? 0) ?? roots.get(d.companyId)
      parent?.children.push(node)
    }
    for (const team of teams.value) {
      const dept = nodes.get(team.departmentId)
      if (!dept) continue
      const node = branch('team', team)
      node.caption = team.memberCount + ' 位成員' + (team.leaders ? ' · 組長 ' + team.leaders : '')
      if (dept.to)
        node.to = {
          name: 'AdminPeople',
          query: {
            company: deptById.value.get(team.departmentId)?.companyId,
            department: team.departmentId,
            team: team.id
          }
        }
      dept.children.push(node)
    }
    function keep(n: ScopedBranch): boolean {
      n.children = n.children.filter(keep)
      return (
        n.children.length > 0 ||
        !status.value ||
        n.unit.status === (status.value === 'active' ? '啟用' : '停用')
      )
    }
    return [...roots]
      .filter(
        ([id, node]) =>
          (!appliedCompany.value || id === appliedCompany.value) &&
          (!appliedDepartment.value || node.children.length > 0) &&
          keep(node)
      )
      .map(([, node]) => node)
      .sort((a, b) => Number(!!b.children.length) - Number(!!a.children.length))
  })
  function expandAll() {
    expanded.value = [
      ...companies.value.map((c) => 'company' + c.id),
      ...depts.value.map((d) => 'department' + d.id)
    ]
  }
  function toggle(id: string) {
    expanded.value = expanded.value.includes(id)
      ? expanded.value.filter((k) => k !== id)
      : [...expanded.value, id]
  }
  async function load() {
    try {
      data.value = await getOrg('organization')
      expandAll()
      error.value = ''
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  onMounted(load)
  watch(kind, () => {
    columns.value = defaultColumns()
    dialog.value = false
    editKind.value = kind.value
    query(true)
  })
  function open(row?: UnitRow, target = kind.value, parent?: UnitRow) {
    editKind.value = target
    dialog.value = true
    form.value = {
      id: row?.id ?? 0,
      version: row?.version ?? 0,
      originalParent: row?.parentId ?? 0,
      name: row?.name ?? '',
      companyId: row?.companyId ?? parent?.companyId ?? eligibleCompanies.value[0]?.id ?? 0,
      departmentId: row?.departmentId ?? (target === 'teams' ? parent?.id : 0) ?? 0,
      parentId: row?.parentId ?? (target === 'departments' ? parent?.departmentId : 0) ?? 0,
      initialGroupId: 0,
      status: row?.status ?? 'active',
      reason: ''
    }
    formError.value = ''
  }
  function clearParents() {
    form.value.departmentId = form.value.parentId = form.value.initialGroupId = 0
  }
  async function save() {
    if (saving.value) return
    saving.value = true
    formError.value = ''
    const f = form.value
    const path = 'hr/' + editKind.value
    try {
      if (!f.id && editKind.value === 'companies' && !f.initialGroupId)
        throw Error('請選擇初始權限群組')
      if (!f.id && editKind.value === 'teams' && !f.departmentId) throw Error('請選擇所屬部門')
      if (f.id) {
        const moving = editKind.value === 'departments' && f.parentId !== f.originalParent
        const payload = {
          name: f.name,
          status: f.status,
          reason: f.reason,
          expectedVersion: f.version
        }
        const url = path + '/' + f.id
        if (moving) {
          const move = { ...payload, parentId: f.parentId || null }
          const preview = await adminCall(
            z.object({
              departments: z.number(),
              childNames: z.array(z.string()),
              visibleClaims: z.number().nullable(),
              gained: z.number(),
              lost: z.number(),
              previewToken: z.string()
            }),
            url + '/move/preview',
            move
          )
          await ElMessageBox.confirm(
            '移至「' +
              (deptById.value.get(f.parentId)?.name ?? '公司直屬') +
              '」後，共涉及 ' +
              preview.departments +
              ' 個部門。' +
              (preview.childNames.length ? '下層包含' + preview.childNames.join('、') + '。' : '') +
              (preview.visibleClaims === null
                ? '歷史單據歸屬不變。'
                : '可查閱的原主辦請款共 ' + preview.visibleClaims + ' 筆，歸屬不變。') +
              preview.gained +
              ' 個帳號將取得權限，' +
              preview.lost +
              ' 個帳號將失去部分或全部權限。',
            '確認移動部門',
            { confirmButtonText: '確認移動', cancelButtonText: '取消', type: 'warning' }
          )
          await adminCall(z.object({ ok: z.boolean() }), url + '/move', {
            ...move,
            previewToken: preview.previewToken
          })
          await refreshAdmin()
        } else await adminCall(z.object({ ok: z.boolean() }), url, payload, 'PATCH')
      } else
        await adminCall(
          z.object({ id: z.number() }),
          path,
          editKind.value === 'positions'
            ? { name: f.name }
            : {
                name: f.name,
                companyId: f.companyId,
                ...(editKind.value === 'teams'
                  ? { departmentId: f.departmentId }
                  : editKind.value === 'departments'
                    ? { parentId: f.parentId || null }
                    : { initialGroupId: f.initialGroupId })
              }
        )
      if (editKind.value === 'companies' && !f.id) await refreshAdmin()
      dialog.value = false
      await load()
      ElMessage.success('已儲存')
    } catch (e) {
      if (e !== 'cancel' && e !== 'close') formError.value = (e as Error).message
    } finally {
      saving.value = false
    }
  }
</script>
<template>
  <section class="hr-admin">
    <header>
      <h1>{{ title }}</h1>
      <el-tag v-if="kind !== 'chart' && !error" round effect="plain"
        >共 {{ rows.length }} 筆</el-tag
      >
    </header>
    <el-alert v-if="error" type="error" :title="error" />
    <template v-else>
      <AdminQuery @search="query()" @reset="query(true)">
        <el-form-item v-if="kind !== 'chart'" label="關鍵字">
          <el-input
            v-model="keyword"
            :placeholder="'搜尋' + unitName + '名稱或代碼'"
            clearable
            @clear="query()"
          />
        </el-form-item>
        <el-form-item v-if="['departments', 'teams', 'chart'].includes(kind)" label="公司">
          <el-select
            v-model="companyFilter"
            clearable
            filterable
            aria-label="篩選公司"
            placeholder="全部公司"
            @change="departmentFilter = undefined"
          >
            <el-option v-for="c in companies" :key="c.id" :label="c.name" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item
          v-if="['departments', 'teams', 'chart'].includes(kind)"
          :label="kind === 'departments' ? '上層部門' : '部門'"
        >
          <el-select
            v-model="departmentFilter"
            clearable
            filterable
            aria-label="篩選部門"
            placeholder="全部部門"
          >
            <el-option
              v-for="d in departmentOptions"
              :key="d.id"
              :label="d.name + ' · ' + companyById.get(d.companyId)"
              :value="d.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="狀態">
          <el-select v-model="state" clearable value-on-clear="" placeholder="全部狀態">
            <el-option label="啟用" value="active" />
            <el-option label="停用" value="inactive" />
          </el-select>
        </el-form-item>
      </AdminQuery>
      <template v-if="kind === 'chart'">
        <header class="chart-header"
          ><span>人數含在職及留停員工，僅統計授權範圍。點選節點可查看所屬人員。</span>
          <el-button-group>
            <el-button @click="expandAll">全部展開</el-button>
            <el-button @click="expanded = []">全部收合</el-button>
          </el-button-group>
        </header>
        <el-empty v-if="!tree.length" description="尚無可查看的組織" />
        <el-scrollbar v-else always>
          <div v-for="root in tree" :key="root.unit.id" class="company-tree">
            <OrganizationBranch :node="root" :expanded="expanded" @toggle="toggle" />
          </div>
        </el-scrollbar>
      </template>
      <template v-else>
        <AdminTablePanel v-model:columns="columns" @refresh="load">
          <template #actions>
            <el-button
              v-if="kind === 'positions' ? data.canEditPositions : eligibleCompanies.length"
              type="primary"
              @click="open()"
              >新增{{ unitName }}</el-button
            >
          </template>
          <HrPagedList :rows="rows" v-slot="{ pageRows }">
            <ArtTable
              height="auto"
              :columns="visibleColumns"
              show-overflow-tooltip
              :data="pageRows"
              empty-text="尚無符合條件的資料"
            >
              <template #companyId="{ row }">{{ companyById.get(row.companyId) }}</template>
              <template #memberCount="{ row }">
                {{ row.memberCount }}
              </template>
              <template #status="{ row }">
                <el-tag :type="row.status === 'active' ? 'success' : 'info'">{{
                  row.status === 'active' ? '啟用' : '停用'
                }}</el-tag>
              </template>
              <template #actions="{ row }">
                <el-button
                  v-if="
                    kind === 'positions'
                      ? data.canEditPositions
                      : adminScope('organization.manage', row.companyId, row.departmentId || null)
                  "
                  link
                  type="primary"
                  @click="open(row)"
                  >編輯</el-button
                >
                <el-button
                  v-if="
                    kind === 'companies' &&
                    row.status === 'active' &&
                    adminScope('organization.manage', row.id)
                  "
                  link
                  type="primary"
                  @click="open(undefined, 'departments', row)"
                  >增設部門</el-button
                >
                <el-button
                  v-if="
                    kind === 'departments' &&
                    row.status === 'active' &&
                    adminScope('organization.manage', row.companyId)
                  "
                  link
                  type="primary"
                  @click="open(undefined, 'departments', row)"
                  >增設子部門</el-button
                >
                <el-button
                  v-if="
                    kind === 'departments' &&
                    row.status === 'active' &&
                    adminScope('organization.manage', row.companyId, row.id)
                  "
                  link
                  type="primary"
                  @click="open(undefined, 'teams', row)"
                  >增設組別</el-button
                >
              </template>
            </ArtTable>
          </HrPagedList>
        </AdminTablePanel>
      </template>
    </template>
    <el-dialog
      v-model="dialog"
      :title="(form.id ? '編輯' : '新增') + editorName"
      width="min(480px,94vw)"
      destroy-on-close
    >
      <form id="unit-editor" @submit.prevent="save"
        ><label
          >{{ editorName }}名稱<el-input v-model.trim="form.name" required maxlength="120"
        /></label>
        <label v-if="!form.id && editKind !== 'positions'"
          >{{ editKind === 'companies' ? '初始授權來源公司' : '公司'
          }}<el-select
            :aria-label="editKind === 'companies' ? '初始授權來源公司' : '公司'"
            v-model="form.companyId"
            @change="clearParents"
          >
            <el-option
              v-for="c in eligibleCompanies"
              :key="c.id"
              :value="c.id"
              :label="c.name"
            /> </el-select
        ></label>
        <label v-if="!form.id && editKind === 'companies'"
          >指派給我的新公司權限群組<el-select
            aria-label="指派給我的新公司權限群組"
            v-model="form.initialGroupId"
          >
            <el-option :value="0" disabled label="選擇群組" />
            <el-option v-for="g in groups" :key="g.id" :value="g.id" :label="g.name" /> </el-select
        ></label>
        <label v-if="!form.id && editKind === 'teams'"
          >所屬部門<el-select aria-label="所屬部門" v-model="form.departmentId">
            <el-option disabled :value="0" label="選擇部門" />
            <el-option
              v-for="d in deptsForForm"
              :key="d.id"
              :value="d.id"
              :label="d.name"
            /> </el-select
        ></label>
        <label
          v-if="
            editKind === 'departments' &&
            adminScope('organization.manage', form.companyId) &&
            adminScope('organization.view', form.companyId)
          "
          >上層部門<el-select aria-label="上層部門" v-model="form.parentId">
            <el-option :value="0" label="無" />
            <el-option
              v-for="d in deptsForForm.filter((d) => d.id !== form.id)"
              :key="d.id"
              :value="d.id"
              :label="d.name"
            /> </el-select
        ></label>
        <template v-if="form.id"
          ><label
            >狀態<el-select aria-label="狀態" v-model="form.status">
              <el-option value="active" label="啟用" />
              <el-option value="inactive" label="停用" /> </el-select></label
          ><label>異動原因<el-input v-model.trim="form.reason" maxlength="500" required /></label
        ></template>
        <p v-if="formError" role="alert">{{ formError }}</p></form
      ><template #footer
        ><el-button @click="dialog = false">取消</el-button
        ><el-button type="primary" form="unit-editor" native-type="submit" :loading="saving"
          >儲存{{ editorName }}</el-button
        ></template
      >
    </el-dialog></section
  >
</template>
<style scoped src="./admin-hr.css"></style>
<style scoped>
  .hr-admin {
    min-width: 0;
    container-type: inline-size;
  }
  .chart-header {
    color: var(--el-text-color-secondary);
    font-size: 14px;
  }
  .company-tree {
    --node-width: clamp(200px, calc(50cqw - 84px), 280px);
    width: max-content;
    min-width: 100%;
    padding: 20px 20px 32px;
  }
  @container (min-width: 1020px) and (max-width: 1240px) {
    .hr-admin :deep(form.admin-query:has(> :nth-child(5)) .el-form-item .el-select) {
      width: 152px;
    }
    .hr-admin :deep(form.admin-query:has(> :nth-child(5)) .el-form-item .el-input) {
      width: 190px;
    }
  }
  @container (max-width: 680px) {
    .company-tree {
      --node-width: 100%;
      width: 100%;
      padding: 14px 12px 14px 24px;
    }
    .company-tree :deep(.department-level),
    .company-tree :deep(.team-level) {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 12px;
      margin-top: 12px;
      padding-left: 14px;
      border-left: 1px solid var(--el-border-color);
    }
    .company-tree :deep(.department-branch) {
      min-width: 0;
      padding: 0;
    }
    .company-tree :deep(.org-node) {
      min-height: 0;
      padding: 12px 18px;
      gap: 4px;
    }
    .company-tree :deep(.toggle) {
      left: -14px;
    }
    .company-tree :deep(.department-branch)::before,
    .company-tree :deep(.department-branch > .node-wrap)::before,
    .company-tree :deep(.department-level)::before,
    .company-tree :deep(.team-branch)::before,
    .company-tree :deep(.team-level)::before {
      display: none;
    }
  }
  .company-tree + .company-tree {
    border-top: 1px solid var(--el-border-color-lighter);
  }
</style>
