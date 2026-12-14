<script setup lang="ts">
  import AdminQuery from './admin-query.vue'
  import AdminTablePanel from './admin-table-panel.vue'
  import { computed, ref, watch } from 'vue'
  import { useRoute } from 'vue-router'
  import { z } from 'zod'
  import { call, taipeiDate } from '@/api/crm'
  import { settlementWriter } from '@/api/settlement'
  import HrPagedList from '@/views/hr/modules/hr-paged-list.vue'
  const named = z.object({ id: z.number(), name: z.string() })
  const content = z.object({
    currency: z.string(),
    cost: z.string(),
    autoRenew: z.boolean(),
    identifier: z.string(),
    cycle: z.string(),
    url: z.string(),
    vault: z.string(),
    customerId: z.number().nullable(),
    projectId: z.number().nullable()
  })
  const asset = z.object({
    id: z.number(),
    kind: z.enum(['domain', 'subscription']),
    departmentId: z.number(),
    name: z.string(),
    provider: z.string(),
    owner: z.string(),
    ownerName: z.string(),
    department: z.string(),
    due: z.string(),
    remindDays: z.number(),
    active: z.boolean(),
    version: z.number(),
    content
  })
  const schema = z.object({
    items: asset.array(),
    total: z.number(),
    departments: named.extend({ company_id: z.number(), editable: z.boolean() }).array(),
    owners: z.object({ id: z.string(), name: z.string(), department_id: z.number() }).array(),
    customers: named.extend({ company_id: z.number() }).array(),
    projects: named.extend({ department_id: z.number() }).array()
  })
  const history = z.object({
    items: z
      .object({
        version: z.number(),
        actor: z.string(),
        action: z.string(),
        at: z.string(),
        snapshot: z.object({ name: z.string(), due: z.string(), owner: z.string() })
      })
      .array()
  })
  const route = useRoute(),
    kind = computed(() =>
      route.path.endsWith('domains')
        ? 'domain'
        : route.path.endsWith('subscriptions')
          ? 'subscription'
          : 'renewals'
    )
  const title = computed(
    () => ({ domain: '網域清單', subscription: '服務帳號與訂閱', renewals: '續約提醒' })[kind.value]
  )
  const opts = ref<z.infer<typeof schema>>(),
    record = ref<z.infer<typeof asset>>(),
    hist = ref<z.infer<typeof history>>(),
    dialog = ref(''),
    page = ref(1),
    size = ref(25),
    search = ref(''),
    owner = ref(''),
    active = ref('true'),
    until = ref(''),
    error = ref(''),
    busy = ref(false)
  const newForm = () => ({
    kind: kind.value === 'domain' ? 'domain' : 'subscription',
    departmentId: undefined as number | undefined,
    name: '',
    provider: '',
    owner: '',
    due: taipeiDate(),
    remindDays: 30,
    active: true,
    currency: 'TWD',
    cost: '0',
    autoRenew: false,
    identifier: '',
    cycle: '',
    url: '',
    vault: '',
    projectId: null as number | null,
    customerId: null as number | null
  })
  const form = ref(newForm()),
    write = settlementWriter(),
    scope = computed(() => opts.value?.departments.find((d) => d.id === form.value.departmentId))
  let gen = 0
  async function load() {
    const g = ++gen
    error.value = ''
    const q = new URLSearchParams({
      page: String(page.value),
      pageSize: String(size.value),
      search: search.value
    })
    if (kind.value !== 'renewals') q.set('kind', kind.value)
    else q.set('reminders', '1')
    if (owner.value) q.set('owner', owner.value)
    if (active.value) q.set('active', active.value)
    if (until.value) q.set('until', until.value)
    try {
      const r = await call(schema, 'service-assets?' + q)
      if (g === gen) opts.value = r
    } catch (e) {
      if (g === gen) {
        opts.value = undefined
        error.value = (e as Error).message
      }
    }
  }
  watch([kind, size, owner, until, search, active], () => (page.value = 1))
  watch([kind, size, owner, until, search, active, page], load, { immediate: true })
  function open(mode: string, r?: z.infer<typeof asset>) {
    record.value = r
    form.value = r
      ? { ...newForm(), ...r, ...r.content }
      : { ...newForm(), departmentId: opts.value?.departments.find((d) => d.editable)?.id }
    dialog.value = mode
    error.value = ''
    hist.value = undefined
    if (mode === '歷程' && r)
      void call(history, 'service-assets/' + r.id + '/history')
        .then((h) => (hist.value = h))
        .catch((e) => (error.value = e.message))
  }
  async function save() {
    if (busy.value) return
    busy.value = true
    try {
      await write(z.object({ id: z.number() }), 'service-assets', {
        ...form.value,
        id: record.value?.id,
        version: record.value?.version,
        renew: dialog.value === '登記續約'
      })
      dialog.value = ''
      await load()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  function resetDepartmentFields() {
    form.value.owner = ''
    form.value.projectId = null
    form.value.customerId = null
  }
</script>
<template>
  <section class="finance-page"
    ><header class="bar"><h1>{{ title }}</h1></header>
    <el-alert v-if="error && !dialog" :title="error" type="error" />
    <AdminQuery @search="load" @reset="search = owner = until = ''; active = 'true'; page = 1"
      ><el-form-item label="搜尋"
        ><el-input v-model="search" clearable placeholder="名稱或供應商" /></el-form-item
      ><el-form-item label="負責人"
        ><el-select v-model="owner" clearable style="width: 160px"
          ><el-option
            v-for="p in opts?.owners"
            :key="p.id"
            :value="p.id"
            :label="p.name" /></el-select></el-form-item
      ><el-form-item label="到期日以前"
        ><el-date-picker v-model="until" value-format="YYYY-MM-DD" /></el-form-item
      ><el-form-item v-if="kind !== 'renewals'" label="狀態"
        ><el-select clearable v-model="active" style="width: 130px"
          ><el-option value="true" label="啟用" /><el-option
            value="false"
            label="停用" /></el-select></el-form-item
    >
    </AdminQuery>
    <AdminTablePanel @refresh="load" >
      <template #actions><el-button v-if="kind !== 'renewals' && opts?.departments.some((d) => d.editable)" type="primary" @click="open('新增')">新增{{ kind === 'domain' ? '網域' : '訂閱' }}</el-button></template>
      <ArtTable height="auto" :data="opts?.items || []"
      ><el-table-column prop="name" label="名稱" /><el-table-column
        prop="provider"
        label="供應商"
      /><el-table-column prop="department" label="部門" /><el-table-column
        prop="ownerName"
        label="負責人"
      /><el-table-column prop="due" label="到期日" /><el-table-column label="費用"
        ><template #default="{ row }"
          >{{ row.content.currency }} {{ row.content.cost }}</template
        ></el-table-column
      >
      <el-table-column label="操作" width="215" fixed="right"
        ><template #default="{ row }"
          ><el-button link @click="open('歷程', row)">歷程</el-button
          ><template v-if="opts?.departments.some((d) => d.id === row.departmentId && d.editable)"
            ><el-button link type="primary" @click="open('編輯', row)">編輯</el-button
            ><el-button link @click="open('登記續約', row)">續約</el-button></template
          ></template
        ></el-table-column
      ></ArtTable
    >
    <el-pagination
      v-model:current-page="page"
      v-model:page-size="size"
      :page-sizes="[25, 50, 100]"
      :total="opts?.total || 0"
      layout="total, sizes, prev, pager, next"
    />
    </AdminTablePanel>
    <el-dialog :model-value="!!dialog" :title="dialog" width="min(760px,96vw)" @close="dialog = ''"
      ><el-alert v-if="error" type="error" :title="error" />
      <HrPagedList v-if="dialog === '歷程'" :rows="hist?.items || []"
        ><template #default="{ pageRows }"
          ><ArtTable height="auto" :data="pageRows"
            ><el-table-column prop="version" label="版本" /><el-table-column
              prop="action"
              label="修改" /><el-table-column prop="snapshot.due" label="到期日" /><el-table-column
              prop="snapshot.owner"
              label="負責人" /><el-table-column prop="actor" label="操作者" /><el-table-column
              prop="at"
              label="時間" /></ArtTable></template
      ></HrPagedList>
      <el-form v-else label-position="top" class="grid"
        ><template v-if="dialog !== '登記續約'">
          <el-form-item label="名稱"><el-input v-model="form.name" /></el-form-item
          ><el-form-item label="供應商／註冊商"><el-input v-model="form.provider" /></el-form-item
          ><el-form-item label="歸屬部門"
            ><el-select
              v-model="form.departmentId"
              @change="resetDepartmentFields"
              ><el-option
                v-for="d in opts?.departments.filter((d) => d.editable)"
                :key="d.id"
                :value="d.id"
                :label="d.name" /></el-select
          ></el-form-item>
          <el-form-item label="負責人"
            ><el-select v-model="form.owner"
              ><el-option
                v-for="p in opts?.owners.filter((p) => p.department_id === form.departmentId)"
                :key="p.id"
                :value="p.id"
                :label="p.name" /></el-select></el-form-item
          ><el-form-item label="幣別"><el-input v-model="form.currency" maxlength="3" /></el-form-item
          ><el-form-item label="費用"><el-input v-model="form.cost" /></el-form-item>
          <el-form-item label="客戶"
            ><el-select clearable v-model="form.customerId" :value-on-clear="null"
              ><el-option
                v-for="c in opts?.customers.filter((c) => c.company_id === scope?.company_id)"
                :key="c.id"
                :value="c.id"
                :label="c.name" /></el-select></el-form-item
          ><el-form-item label="專案"
            ><el-select clearable v-model="form.projectId" :value-on-clear="null"
              ><el-option
                v-for="p in opts?.projects.filter((p) => p.department_id === form.departmentId)"
                :key="p.id"
                :value="p.id"
                :label="p.name" /></el-select
          ></el-form-item>
          <template v-if="form.kind === 'subscription'"
            ><el-form-item label="帳號識別"><el-input v-model="form.identifier" /></el-form-item
            ><el-form-item label="登入網址"><el-input v-model="form.url" /></el-form-item
            ><el-form-item label="憑證保管位置"><el-input v-model="form.vault" /></el-form-item
            ><el-form-item label="訂閱週期"><el-input v-model="form.cycle" /></el-form-item
          ></template>
          <el-form-item label="啟用"><el-switch v-model="form.active" /></el-form-item
          ><el-form-item label="自動續約"><el-switch v-model="form.autoRenew" /></el-form-item
        ></template>
        <el-form-item label="到期日"
          ><el-date-picker v-model="form.due" value-format="YYYY-MM-DD" /></el-form-item
        ><el-form-item label="提前提醒天數"
          ><el-input-number v-model="form.remindDays" :min="0" :max="365" /></el-form-item
      >
        <el-form-item class="query-buttons">
          <el-button @click="search = owner = until = ''; active = 'true'; page = 1">重置</el-button>
          <el-button type="primary" native-type="submit">查詢</el-button>
        </el-form-item>
      </el-form>
      <template #footer
        ><el-button @click="dialog = ''">關閉</el-button
        ><el-button v-if="dialog !== '歷程'" :loading="busy" type="primary" @click="save"
          >儲存</el-button
        ></template
      ></el-dialog
    ></section
  >
</template>
<style scoped src="../finance/expenses.css"></style>
