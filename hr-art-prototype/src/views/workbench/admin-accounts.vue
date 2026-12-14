<script setup lang="ts">
  import AdminTablePanel from './admin-table-panel.vue'
  import AdminQuery from './admin-query.vue'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { computed, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { z } from 'zod'
  import { admin, adminCall } from '@/api/admin'
  import { pageOf } from '@/api/crm'
  import AccountAssignments from './account-assignments.vue'
  const schema = z.object({
    id: z.number(),
    login: z.string(),
    displayName: z.string(),
    standing: z.boolean(),
    transferPending: z.boolean(),
    version: z.number(),
    companyId: z.number(),
    company: z.string(),
    enabled: z.boolean(),
    employeeId: z.string().nullable(),
    department: z.string().nullable()
  })
  type Account = z.infer<typeof schema>
  const route = useRoute(),
    router = useRouter()
  const rows = ref<Account[]>([]),
    detail = ref<Account>(),
    total = ref(0),
    page = ref(1),
    size = ref(25)
  const text = ref(String(route.query.search ?? '')),
    filterCompany = ref<number>(),
    filterStatus = ref<string>(),
    search = ref(text.value),
    loading = ref(false),
    error = ref('')
  const columns = ref<import('@/types/component').ColumnOption[]>([
    { prop: 'login', label: '後台帳號', minWidth: 180, useSlot: true, disabled: true },
    { prop: 'displayName', label: '顯示名稱', minWidth: 140 },
    { prop: 'company', label: '公司', minWidth: 160 },
    { prop: 'enabled', label: '帳號狀態', minWidth: 110, useSlot: true }
  ])
  const visibleColumns = computed(() => columns.value.filter((c) => c.visible !== false))
  const enabledCount = computed(() => rows.value.filter((row) => row.enabled).length)
  const create = ref(false),
    saving = ref(false),
    formError = ref('')
  const companies = computed(
    () =>
      admin.value?.grants.filter(
        (g) =>
          g.permission === 'system.users.create' &&
          admin.value?.grants.some(
            (v) => v.companyId === g.companyId && v.permission === 'system.users.view'
          )
      ) ?? []
  )
  const blank = () => ({
    login: '',
    displayName: '',
    password: '',
    employeeId: '',
    companyId: companies.value[0]?.companyId,
    enabled: true
  })
  const form = ref(blank())
  let generation = 0
  async function load() {
    const version = ++generation
    detail.value = undefined
    rows.value = []
    total.value = 0
    loading.value = true
    error.value = ''
    try {
      if (route.params.id) {
        const result = await adminCall(
          schema,
          'users/' + encodeURIComponent(String(route.params.id))
        )
        if (version === generation) detail.value = result
      } else {
        const query = new URLSearchParams({
          page: String(page.value),
          pageSize: String(size.value),
          search: search.value
        })
        if (route.query.companyId) query.set('companyId', String(route.query.companyId))
        if (route.query.status) query.set('status', String(route.query.status))
        const data = await adminCall(pageOf(schema), 'users?' + query)
        if (version === generation) {
          rows.value = data.items
          total.value = data.total
        }
      }
    } catch (e) {
      if (version === generation) error.value = (e as Error).message
    } finally {
      if (version === generation) loading.value = false
    }
  }
  watch(
    () => route.query,
    (q) => {
      filterCompany.value = q.companyId ? Number(q.companyId) : undefined
      filterStatus.value = q.status ? String(q.status) : undefined
      text.value = search.value = String(q.search ?? '')
      page.value = Math.max(1, Number(q.page) || 1)
      size.value = [25, 50, 100].includes(Number(q.size)) ? Number(q.size) : 25
    },
    { immediate: true }
  )
  watch(() => route.fullPath, load, { immediate: true })
  function list(p: number, s: number, term: string) {
    return router.push({
      name: 'AdminAccounts',
      query: {
        companyId: filterCompany.value,
        status: filterStatus.value || undefined,
        page: p,
        size: s,
        search: term || undefined
      }
    })
  }
  const employeeOptions = ref<{ id: string; label: string }[]>([])
  let employeeRequest = 0
  async function loadEmployees(keyword = '') {
    const company = form.value.companyId,
      request = ++employeeRequest
    if (!company) return
    try {
      const items = await adminCall(
        z.array(z.object({ id: z.string(), label: z.string() })),
        'options/employees?companyId=' + company + '&keyword=' + encodeURIComponent(keyword)
      )
      if (request === employeeRequest && company === form.value.companyId)
        employeeOptions.value = items
    } catch (e) {
      formError.value = (e as Error).message
    }
  }
  const editing = ref(false)
  function can(key: string) {
    return admin.value?.grants.some(
      (g) => g.companyId === detail.value?.companyId && g.permission === key
    )
  }
  function openEdit() {
    const d = detail.value!
    editing.value = true
    form.value = {
      ...blank(),
      login: d.login,
      companyId: d.companyId,
      displayName: d.displayName,
      employeeId: d.employeeId ?? ''
    }
    reason.value = ''
    formError.value = ''
    create.value = true
    void loadEmployees()
  }
  async function designate() {
    const d = detail.value!
    try {
      const { value } = await ElMessageBox.prompt(
        '限未連結員工、已具公司管理權的帳號。請填寫交接原因。',
        '指定常備管理帳號',
        { inputPattern: /\S/, inputErrorMessage: '請填寫原因' }
      )
      await adminCall(z.object({ id: z.number() }), 'users/' + d.id + '/standing', {
        expectedVersion: d.version,
        reason: value
      })
      await load()
    } catch (e) {
      if (e instanceof Error) error.value = e.message
    }
  }
  const maintenance = ref<'status' | 'reset'>()
  const newPassword = ref('')
  const reason = ref('')
  function allowed(action: 'status' | 'reset') {
    return (
      detail.value &&
      !(detail.value.standing && action === 'status') &&
      detail.value.id !== admin.value?.id &&
      admin.value?.grants.some(
        (g) => g.companyId === detail.value?.companyId && g.permission === 'system.users.' + action
      )
    )
  }
  function closeAccess() {
    maintenance.value = undefined
    newPassword.value = ''
  }
  function editAccess(action: 'status' | 'reset') {
    newPassword.value = ''
    reason.value = ''
    formError.value = ''
    maintenance.value = action
  }
  async function retain(){
    const d=detail.value!
    try{
      const {value}=await ElMessageBox.prompt('請填保留原有權限的原因。此操作不會授予新公司的權限。','確認轉任授權',{inputPattern:/\S/})
      await adminCall(z.object({ok:z.boolean()}),'users/'+d.id+'/retain',{expectedVersion:d.version,reason:value})
      await load()
    }catch(e){if(e instanceof Error)error.value=e.message}
  }
  async function changeAccess() {
    if (!detail.value || !maintenance.value || saving.value) return
    saving.value = true
    formError.value = ''
    try {
      const action = maintenance.value
      const d = detail.value
      if (action === 'status') {
        const impact = await adminCall(
          z.object({ before: z.array(z.unknown()), after: z.array(z.unknown()) }),
          'users/' + d.id + '/preview',
          { enabled: !d.enabled, expectedVersion: d.version }
        )
        await ElMessageBox.confirm(
          '此帳號可見範圍的授權項目將由 ' +
            impact.before.length +
            ' 項變為 ' +
            impact.after.length +
            ' 項，所有舊登入將失效。',
          '確認帳號異動'
        )
      }
      await adminCall(
        z.object({ ok: z.boolean() }),
        'users/' +
          d.id +
          '/' +
          (action === 'reset' ? 'reset-password' : d.enabled ? 'disable' : 'enable'),
        {
          expectedVersion: d.version,
          reason: reason.value,
          ...(action === 'reset' ? { initialPassword: newPassword.value } : {})
        }
      )
      maintenance.value = undefined
      newPassword.value = ''
      ElMessage.success(action === 'reset' ? '密碼已重設' : '帳號狀態已更新')
      await load()
    } catch (e) {
      if (e instanceof Error) formError.value = e.message
    } finally {
      saving.value = false
    }
  }
  function openForm() {
    editing.value = false
    form.value = blank()
    void loadEmployees()
    formError.value = ''
    create.value = true
  }
  async function save() {
    if (saving.value) return
    saving.value = true
    formError.value = ''
    try {
      if (editing.value && detail.value) {
        await adminCall(
          z.object({ id: z.number() }),
          'users/' + detail.value.id,
          {
            displayName: form.value.displayName,
            employeeId: form.value.employeeId || null,
            expectedVersion: detail.value.version,
            reason: reason.value
          },
          'PATCH'
        )
        create.value = false
        await load()
        return
      }
      const user = await adminCall(z.object({ id: z.number() }), 'users', {
        login: form.value.login,
        companyId: form.value.companyId,
        initialPassword: form.value.password,
        displayName: form.value.displayName || form.value.login,
        enabled: form.value.enabled,
        employeeId: form.value.employeeId?.trim() || null
      })
      create.value = false
      form.value = blank()
      await router.push({ name: 'AdminAccountDetail', params: { id: user.id }, query: route.query })
    } catch (e) {
      if (e instanceof Error) formError.value = e.message
    } finally {
      saving.value = false
    }
  }
</script>
<template>
  <section class="admin-stack" v-loading="loading">
    <header
      ><h1>{{ route.params.id ? '帳號明細' : '帳號管理' }}</h1>
      <el-button v-if="route.params.id" @click="list(page, size, search)">返回列表</el-button>
      <el-button v-else-if="companies.length" type="primary" @click="openForm"
        >新增後台帳號</el-button
      ></header
    >
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <el-descriptions v-else-if="detail" border :column="1">
      <el-descriptions-item label="後台帳號">{{ detail.login }}</el-descriptions-item>
      <el-descriptions-item label="顯示名稱"
        >{{ detail.displayName }}
        <el-tag v-if="detail.standing">常備帳號</el-tag></el-descriptions-item
      >
      <el-descriptions-item label="公司">{{ detail.company }}</el-descriptions-item>
      <el-descriptions-item label="員工所屬部門">{{
        detail.department || '—'
      }}</el-descriptions-item>
      <el-descriptions-item label="連結員工">{{
        detail.employeeId || '未連結'
      }}</el-descriptions-item>
      <el-descriptions-item label="帳號狀態">{{
        detail.enabled ? '已啟用' : '停用'
      }}</el-descriptions-item>
    </el-descriptions>
    <el-alert v-if="detail?.transferPending" type="warning" title="員工已跨公司轉任，目前仍保留原有權限。請核對指派後選擇保留或停用帳號。" :closable="false"/>
    <div v-if="detail" class="maintenance">
      <el-button v-if="detail.transferPending && allowed('status') && can('system.users.assign')" @click="retain">保留原有權限</el-button>
      <el-button v-if="can('system.users.edit') && detail.id !== admin?.id" @click="openEdit"
        >編輯帳號</el-button
      >
      <el-button
        v-if="
          !detail.standing &&
          !detail.employeeId &&
          detail.enabled &&
          can('system.users.assign') &&
          can('system.groups.edit')
        "
        @click="designate"
        >指定常備帳號</el-button
      >
      <el-button v-if="allowed('status')" @click="editAccess('status')">{{
        detail.enabled ? '停用帳號' : '重新啟用'
      }}</el-button>
      <el-button v-if="allowed('reset')" @click="editAccess('reset')">重設密碼</el-button>
    </div>
    <el-dialog
      :model-value="!!maintenance"
      :title="maintenance === 'reset' ? '重設密碼' : detail?.enabled ? '停用帳號' : '重新啟用'"
      width="min(440px,94vw)"
      @close="closeAccess"
    >
      <form id="account-access" @submit.prevent="changeAccess">
        <p>{{ detail?.login }}</p>
        <label v-if="maintenance === 'reset'"
          >新密碼<el-input
            v-model="newPassword"
            type="password"
            autocomplete="new-password"
            required
            minlength="12"
            maxlength="128"
        /></label>
        <label>異動原因<el-input v-model.trim="reason" required maxlength="500" /></label>
        <p v-if="formError" role="alert">{{ formError }}</p>
      </form>
      <template #footer
        ><el-button @click="maintenance = undefined">取消</el-button>
        <el-button native-type="submit" form="account-access" type="primary" :loading="saving"
          >確認變更</el-button
        ></template
      >
    </el-dialog>
    <AccountAssignments v-if="detail" :key="detail.id" :account-id="detail.id" @changed="load" />
    <template v-if="!route.params.id">
      <div v-if="!error" class="admin-stats">
        <div class="admin-surface"
          >帳號總數<strong>{{ total }}</strong
          ><small>符合目前查詢條件</small></div
        >
        <div class="admin-surface"
          >已啟用<strong>{{ enabledCount }}</strong
          ><small>本頁帳號</small></div
        >
        <div class="admin-surface"
          >已停用<strong>{{ rows.length - enabledCount }}</strong
          ><small>本頁帳號</small></div
        >
      </div>
      <AdminQuery
        @search="list(1, size, text.trim())"
        @reset="() => {
          text = ''
          filterCompany = undefined
          filterStatus = undefined
          list(1, size, '')
        }"
      >
        <el-form-item label="關鍵字">
          <el-input v-model="text" placeholder="搜尋後台帳號" aria-label="搜尋後台帳號" clearable />
        </el-form-item>
        <el-form-item label="公司"
          ><el-select v-model="filterCompany" clearable placeholder="全部公司" style="width: 180px"
            ><el-option
              v-for="g in admin?.grants.filter((g) => g.permission === 'system.users.view')"
              :key="g.companyId"
              :label="g.company"
              :value="g.companyId" /></el-select
        ></el-form-item>
        <el-form-item label="狀態"
          ><el-select v-model="filterStatus" clearable placeholder="全部狀態" style="width: 140px"
            ><el-option label="啟用" value="enabled" /><el-option
              label="停用"
              value="disabled" /></el-select
        ></el-form-item>
      </AdminQuery>
      <AdminTablePanel v-if="!error" v-model:columns="columns" :loading="loading" @refresh="load">
        <template #actions
          ><strong>管理員帳號清單</strong
          ><el-tag round effect="plain">共 {{ total }} 筆</el-tag></template
        >
        <ArtTable
          height="auto"
          :data="rows"
          :columns="visibleColumns"
          empty-text="沒有符合條件的帳號"
        >
          <template #login="{ row }">
            <RouterLink
              :to="{ name: 'AdminAccountDetail', params: { id: row.id }, query: route.query }"
              >{{ row.login }}</RouterLink
            >
          </template>
          <template #enabled="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'">{{
              row.enabled ? '已啟用' : '停用'
            }}</el-tag>
            <el-tag v-if="row.transferPending" type="warning">轉任待核對</el-tag>
          </template>
        </ArtTable>
        <el-pagination
          :total="total"
          :page-size="size"
          :current-page="page"
          :page-sizes="[25, 50, 100]"
          layout="total, sizes, prev, pager, next"
          @update:current-page="list($event, size, search)"
          @update:page-size="list(1, $event, search)"
        />
      </AdminTablePanel>
    </template>
    <el-dialog
      v-model="create"
      :title="editing ? '編輯帳號' : '新增後台帳號'"
      width="min(460px,94vw)"
      @closed="form.password = ''"
    >
      <form id="admin-create" @submit.prevent="save">
        <label
          >公司<el-select
            :disabled="editing"
            v-model="form.companyId"
            @change="() => {
              form.employeeId = ''
              employeeOptions = []
              loadEmployees()
            }"
            ><el-option
              v-for="g in companies"
              :key="g.companyId"
              :label="g.company"
              :value="g.companyId" /></el-select
        ></label>
        <label
          >顯示名稱<el-input
            v-model.trim="form.displayName"
            maxlength="120"
            placeholder="預設使用後台帳號"
        /></label>
        <label
          >後台帳號<el-input :disabled="editing" v-model="form.login" required maxlength="120"
        /></label>
        <label v-if="!editing"
          >初始密碼<el-input
            v-model="form.password"
            type="password"
            autocomplete="new-password"
            minlength="12"
            maxlength="128"
            required
            placeholder="至少 12 個字元"
        /></label>
        <label
          >連結員工（選填）<el-select
            v-model="form.employeeId"
            :disabled="editing && (detail?.standing || !can('system.users.assign'))"
            clearable
            remote
            filterable
            :remote-method="loadEmployees"
            placeholder="搜尋工號或姓名"
            ><el-option
              v-for="item in employeeOptions"
              :key="item.id"
              :label="item.label"
              :value="item.id" /></el-select
        ></label>
        <label v-if="editing"
          >異動原因<el-input v-model.trim="reason" required maxlength="500"
        /></label>
        <el-checkbox v-if="!editing" v-model="form.enabled">啟用帳號</el-checkbox
        ><p v-if="formError" role="alert">{{ formError }}</p> </form
      ><template #footer
        ><el-button @click="create = false">取消</el-button
        ><el-button native-type="submit" form="admin-create" type="primary" :loading="saving">{{
          editing ? '儲存' : '建立帳號'
        }}</el-button></template
      >
    </el-dialog></section
  >
</template>
<style scoped>
  .maintenance {
    display: flex;
    gap: 8px;
    margin: 12px 0;
  }
  #account-access label {
    margin: 12px 0;
  }
  #admin-create,
  label {
    display: grid;
    gap: 8px;
  }
  #admin-create {
    gap: 16px;
  }
  .el-pagination {
    margin-top: 14px;
    flex-wrap: wrap;
  }
  p[role='alert'] {
    color: var(--el-color-danger);
  }
</style>
