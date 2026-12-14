<script setup lang="ts">
  import OrganizationBranch from './organization-branch.vue'
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { Plus, Search } from '@element-plus/icons-vue'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useHrStore } from '@/store/modules/hr'
  import {
    buildOrganizationTree,
    organizationHeadcount,
    organizationManagementTarget,
    unitEmployees
  } from '@/api/hr/organization'
  import type { OrganizationType, OrganizationUnit } from '@/types/hr'
  import { backendCore, backendCoreEnabled, mapEmployee } from '@/api/hr/backend-core'

  defineOptions({ name: 'HrOrganization' })
  const route = useRoute(),
    router = useRouter(),
    store = useHrStore()
  const title = computed(() => String(route.meta.title || '組織管理'))
  const isChart = computed(() => route.name === 'HrOrganizationChart')
  const type = computed<OrganizationType>(() =>
    route.name === 'HrCompanies'
      ? 'company'
      : route.name === 'HrDepartments'
        ? 'department'
        : 'team'
  )
  const query = ref(String(route.query.q || sessionStorage.getItem('hr-org-query') || ''))
  const status = ref('全部')
  const remoteOrganizations = ref<OrganizationUnit[]>([])
  const remoteEmployees = ref<import('@/types/hr').Employee[]>([])
  const loading = ref(false)
  const loadError = ref('')
  const organizations = computed(() =>
    backendCoreEnabled ? remoteOrganizations.value : store.state.organizations
  )
  const employees = computed(() =>
    backendCoreEnabled ? remoteEmployees.value : store.state.employees
  )
  const organizationState = computed(() =>
    backendCoreEnabled
      ? {
          ...store.state,
          organizations: remoteOrganizations.value,
          employees: remoteEmployees.value
        }
      : store.state
  )
  async function loadRemote() {
    loading.value = true
    loadError.value = ''
    try {
      const [units, people] = await Promise.all([
        backendCore.organizations(),
        backendCore.employees()
      ])
      remoteOrganizations.value = units
      remoteEmployees.value = people.map((person) => mapEmployee(person, units))
      if (!selectedCompanyId.value)
        selectedCompanyId.value =
          units.find((item) => item.type === 'company' && item.status === '啟用')?.id || ''
      expandedIds.value = units.filter((item) => item.status === '啟用').map((item) => item.id)
    } catch (error) {
      loadError.value = (error as Error).message
    } finally {
      loading.value = false
    }
  }
  onMounted(() => {
    if (backendCoreEnabled) void loadRemote()
  })
  watch(query, (value) => sessionStorage.setItem('hr-org-query', value))
  const label = (value: OrganizationType) =>
    value === 'company' ? '公司' : value === 'department' ? '部門' : '組別'
  const unit = (id: string) => organizations.value.find((item) => item.id === id)
  const rows = computed(() =>
    organizations.value.filter(
      (item) =>
        item.type === type.value &&
        (status.value === '全部' || item.status === status.value) &&
        `${item.code}${item.name}`.includes(query.value)
    )
  )
  const companies = computed(() =>
    organizations.value.filter((item) => item.type === 'company').sort((a, b) => a.order - b.order)
  )
  const defaultCompanyId = computed(
    () => companies.value.find((item) => item.status === '啟用')?.id || ''
  )
  const selectedCompanyId = ref(defaultCompanyId.value)
  const chartKeyword = ref('')
  const includeInactive = ref(false)
  const expandedIds = ref(
    organizations.value.filter((item) => item.status === '啟用').map((item) => item.id)
  )
  const chartRoot = ref<HTMLElement>()
  const tree = computed(() =>
    buildOrganizationTree(organizationState.value, {
      companyId: selectedCompanyId.value,
      keyword: chartKeyword.value,
      includeInactive: includeInactive.value
    })
  )
  function toggleExpanded(id: string) {
    expandedIds.value = expandedIds.value.includes(id)
      ? expandedIds.value.filter((item) => item !== id)
      : [...expandedIds.value, id]
  }
  function expandAll() {
    expandedIds.value = organizations.value.map((item) => item.id)
  }
  function collapseAll() {
    expandedIds.value = []
  }
  async function backToRoot() {
    selectedCompanyId.value = defaultCompanyId.value
    chartKeyword.value = ''
    includeInactive.value = false
    expandAll()
    await nextTick()
    chartRoot.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  watch(chartKeyword, (value) => {
    if (value.trim()) expandAll()
  })

  const count = (item: OrganizationUnit) => unitEmployees(organizationState.value, item).length
  const headcount = (item: OrganizationUnit) => organizationHeadcount(organizationState.value, item)
  const dialog = ref(false)
  const draft = reactive({
    id: '',
    code: '',
    name: '',
    type: 'company' as OrganizationType,
    parentDepartmentId: '',
    parentId: '',
    status: '啟用' as const,
    order: 10,
    ownerId: '',
    activeFrom: '2026-09-15',
    inactiveFrom: '',
    note: ''
  })
  function edit(item?: OrganizationUnit, parentId = '', childType?: OrganizationType) {
    Object.assign(
      draft,
      {parentDepartmentId:''},
      item
        ? { ...item }
        : {
            id: '',
            code: '',
            name: '',
            type: childType || type.value,
            parentId,
            status: '啟用',
            order: 10,
            ownerId: '',
            activeFrom: '2026-09-15',
            inactiveFrom: '',
            note: ''
          }
    )
    dialog.value = true
  }
  async function save() {
    try {
      if (backendCoreEnabled) {
        await backendCore.saveUnit({ ...draft }, '由組織管理頁修改')
        await loadRemote()
      } else {
        let code = draft.code
        if (!draft.id) {
          const codes = new Set(organizations.value.map((item) => item.code))
          do {
            const letters = Array.from({ length: 4 }, () =>
              String.fromCharCode(65 + Math.floor(Math.random() * 26))
            ).join('')
            code = `${letters}_${String(Math.floor(Math.random() * 10_000)).padStart(4, '0')}`
          } while (codes.has(code))
        }
        store.saveOrganization({ ...draft, code, id: draft.id || undefined })
      }
      dialog.value = false
      ElMessage.success(`已保存${label(draft.type)}`)
    } catch (error) {
      ElMessage.error((error as Error).message)
    }
  }
  async function disable(item: OrganizationUnit) {
    try {
      await ElMessageBox.confirm(
        `此單位有 ${organizations.value.filter((u) => u.parentId === item.id && u.status === '啟用').length} 個啟用中的直屬單位、${count(item)} 位有效任職員工。`,
        `停用${item.name}`,
        { type: 'warning', confirmButtonText: '確認停用', cancelButtonText: '取消' }
      )
      if (backendCoreEnabled) {
        await backendCore.disableUnit(item)
        await loadRemote()
      } else store.disableOrganization(item.id)
      ElMessage.success('已停用並保留歷史資料')
    } catch (error) {
      if (error instanceof Error) ElMessage.error(error.message)
    }
  }
  function open(item: OrganizationUnit) {
    void router.push(organizationManagementTarget(item))
  }
</script>

<template>
  <div class="hr-page">
    <HrPageHeader :title="title" description="公司、部門與組別的階層及有效狀態。">
      <el-button v-if="!isChart" type="primary" :icon="Plus" @click="edit()"
        >新增{{ label(type) }}</el-button
      >
    </HrPageHeader>
    <HrAccessBoundary>
      <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" class="mb-4"
        ><el-button @click="loadRemote">重試連線</el-button></el-alert
      >
      <template v-if="!isChart"
        ><el-card class="panel search-panel" shadow="never"
          ><div class="toolbar">
            <el-input
              v-model="query"
              :prefix-icon="Search"
              placeholder="搜尋名稱或代碼"
              clearable
            />
            <el-select v-model="status" aria-label="狀態篩選"
              ><el-option v-for="value in ['全部', '啟用', '停用']" :key="value" :value="value"
            /></el-select>
            <span class="muted">共 {{ rows.length }} 筆</span>
          </div></el-card
        >
        <ElCard class="panel"
          ><HrPagedList :rows="rows" v-slot="{ pageRows }"><ArtTable
            height="auto"
            :show-table-header="false"
            :data="pageRows"
            v-loading="loading"
            stripe
            empty-text="沒有符合條件的組織單位"
          >
            <el-table-column prop="code" label="代碼" width="120" />
            <el-table-column
              prop="name"
              :label="type === 'company' ? '公司名稱' : '名稱'"
              min-width="180"
            />
            <el-table-column v-if="type !== 'company'" label="上層" min-width="190"
              ><template #default="{ row }">{{
                unit(row.parentDepartmentId || row.parentId)?.name || '—'
              }}</template></el-table-column
            >
            <el-table-column label="直屬人數" width="110"
              ><template #default="{ row }"
                >{{ headcount(row).directCount }} 人</template
              ></el-table-column
            >
            <el-table-column label="含下層人數" width="120"
              ><template #default="{ row }"
                >{{ headcount(row).totalCount }} 人</template
              ></el-table-column
            >
            <el-table-column prop="status" label="狀態" width="90"
              ><template #default="{ row }"
                ><el-tag :type="row.status === '啟用' ? 'success' : 'info'">{{
                  row.status
                }}</el-tag></template
              ></el-table-column
            >
            <el-table-column label="操作" fixed="right" width="210"
              ><template #default="{ row }">
                <el-button link type="primary" @click="edit(row)">編輯</el-button>
                <el-button
                  v-if="row.type !== 'team'"
                  :disabled="row.status === '停用'"
                  link
                  @click="edit(undefined, row.id, row.type === 'company' ? 'department' : 'team')"
                  >新增下層</el-button
                >
                <el-dropdown
                  trigger="click"
                  :disabled="row.status === '停用'"
                  @command="disable(row)"
                >
                  <el-button link aria-label="更多操作">更多 ▾</el-button>
                  <template #dropdown
                    ><el-dropdown-menu
                      ><el-dropdown-item command="disable">停用</el-dropdown-item></el-dropdown-menu
                    ></template
                  >
                </el-dropdown>
              </template></el-table-column
            >
          </ArtTable></HrPagedList>
        </ElCard></template
      >

      <section v-else ref="chartRoot" aria-label="組織架構圖">
        <el-card class="panel search-panel" shadow="never"
          ><div class="chart-toolbar">
            <el-select v-model="selectedCompanyId" aria-label="公司篩選">
              <el-option
                v-for="company in companies"
                :key="company.id"
                :label="company.name"
                :value="company.id"
              />
            </el-select>
            <el-input
              v-model="chartKeyword"
              :prefix-icon="Search"
              placeholder="搜尋組織名稱或代碼"
              clearable
            />
            <el-switch v-model="includeInactive" active-text="含停用" />
            <div class="chart-actions">
              <el-button @click="expandAll">全部展開</el-button>
              <el-button @click="collapseAll">全部收合</el-button>
              <el-button type="primary" plain @click="backToRoot">回到根節點</el-button>
            </div>
          </div></el-card
        >
        <ElCard v-loading="loading" class="panel org-chart"
          ><p class="chart-note">人數為目前有效任職員工；未分組人員計入部門直屬人數。</p>
          <el-empty v-if="tree.length === 0" description="沒有符合條件的組織單位" />

          <HrPagedList :rows="tree" v-slot="{pageRows}"><div v-for="company in pageRows" :key="company.unit.id" class="company-tree">
            <OrganizationBranch :node="company" :expanded="expandedIds" @toggle="toggleExpanded" @open="open" />
          </div></HrPagedList></ElCard
        >
      </section>

      <el-dialog
        v-model="dialog"
        :title="`${draft.id ? '編輯' : '新增'}${label(draft.type)}`"
        width="560px"
        destroy-on-close
      >
        <el-form label-position="top">
          <div class="form-grid"
            ><el-form-item v-if="draft.id" label="代碼"
              ><el-input :model-value="draft.code" disabled /></el-form-item
            ><el-form-item label="名稱（必填）"><el-input v-model="draft.name" /></el-form-item
          ></div>
          <el-form-item
            v-if="draft.type !== 'company'"
            :label="draft.type === 'department' ? '所屬公司（必填）' : '所屬部門（必填）'"
          >
            <el-select v-model="draft.parentId" @change="draft.parentDepartmentId=''" :disabled="backendCoreEnabled && !!draft.id"
              ><el-option
                v-for="item in organizations.filter(
                  (organization) =>
                    organization.type ===
                      (draft.type === 'department' ? 'company' : 'department') &&
                    organization.status === '啟用'
                )"
                :key="item.id"
                :label="item.name"
                :value="item.id"
            /></el-select>
          </el-form-item>
          <el-form-item v-if="backendCoreEnabled && draft.type==='department'" label="上層部門">
            <el-select v-model="draft.parentDepartmentId" clearable placeholder="直屬公司">
              <el-option v-for="d in organizations.filter(x=>x.type==='department' && x.parentId===draft.parentId && x.status==='啟用' && x.id!==draft.id)" :key="d.id" :value="d.id" :label="d.name"/>
            </el-select>
          </el-form-item>
          <div v-if="!backendCoreEnabled" class="form-grid"
            ><el-form-item label="排序"
              ><el-input-number v-model="draft.order" :min="0" /></el-form-item
            ><el-form-item label="啟用日"
              ><el-date-picker
                v-model="draft.activeFrom"
                type="date"
                format="YYYY/MM/DD"
                value-format="YYYY-MM-DD"
                style="width: 100%" /></el-form-item
          ></div>
          <el-form-item v-if="!backendCoreEnabled" label="組織負責人（選填）">
            <el-select v-model="draft.ownerId" clearable>
              <el-option
                v-for="employee in employees"
                :key="employee.id"
                :label="employee.name"
                :value="employee.id"
              />
            </el-select>
            <p class="field-help">僅作為組織聯絡人，不會自動變更員工直屬主管。</p>
          </el-form-item>
          <el-form-item v-if="!backendCoreEnabled" label="備註"
            ><el-input v-model="draft.note" type="textarea"
          /></el-form-item>
        </el-form>
        <template #footer
          ><el-button @click="dialog = false">取消</el-button
          ><el-button type="primary" @click="save">保存</el-button></template
        >
      </el-dialog>
    </HrAccessBoundary>
  </div>
</template>

<style lang="scss" scoped>
  @use '../style';
  .org-chart {
    overflow-x: auto;
  }
  .chart-toolbar {
    display: grid;
    grid-template-columns: minmax(220px, 0.8fr) minmax(260px, 1fr) auto auto;
    gap: 12px;
    align-items: center;
  }
  .chart-actions {
    display: flex;
    gap: 8px;
  }
  .chart-note {
    margin: 14px 0 28px;
    color: var(--art-gray-500);
    font-size: 13px;
  }
  .company-tree {
    min-width: 720px;
    padding: 2px 20px 36px;
  }
  .field-help {
    width: 100%;
    margin-top: 6px;
    color: var(--art-gray-500);
    font-size: 12px;
  }
  @media (max-width: 1100px) {
    .chart-toolbar {
      grid-template-columns: 1fr 1fr;
    }
    .chart-actions {
      grid-column: 1 / -1;
      flex-wrap: wrap;
    }
  }
</style>
