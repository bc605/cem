<script setup lang="ts">
  import AdminTablePanel from './admin-table-panel.vue'
  import AdminQuery from './admin-query.vue'
  import { computed, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { z } from 'zod'
  import { admin, adminCall, refreshAdmin } from '@/api/admin'
  import { pageOf } from '@/api/crm'
  import { ElMessage, ElMessageBox } from 'element-plus'

  const groupSchema = z.object({
    id: z.number(),
    code: z.string(),
    name: z.string(),
    description: z.string(),
    enabled: z.boolean(),
    version: z.number(),
    permissions: z.array(z.string()),
    allowed: z.array(z.string()),
    assignments: z.number(),
    editable: z.boolean()
  })
  type Group = z.infer<typeof groupSchema>
  const catalogSchema = z.array(
    z.object({
      feature: z.string(),
      actions: z.array(z.object({ key: z.string(), label: z.string() }))
    })
  )
  const route = useRoute(),
    router = useRouter()
  const creating = computed(() => route.params.id === 'new')
  const companies = computed(() =>
    (admin.value?.grants ?? []).filter(
      (g) =>
        g.permission === 'system.groups.create' &&
        admin.value?.grants.some(
          (p) => p.companyId === g.companyId && p.permission === 'system.groups.view'
        )
    )
  )
  const companyId = ref<number>()
  const group = ref<Group>(),
    rows = ref<Group[]>([]),
    catalog = ref<z.infer<typeof catalogSchema>>([])
  const blank = () => ({
    name: '',
    description: '',
    enabled: true,
    permissions: [] as string[],
    reason: ''
  })
  const form = ref(blank()),
    error = ref(''),
    busy = ref(false),
    loading = ref(false),
    ready = ref(false),
    total = ref(0),
    search = ref('')
  const filterCompany = ref<number>(),
    filterStatus = ref<string>()
  const page = computed(() => Math.max(1, Number(route.query.page) || 1)),
    size = computed(() =>
      [25, 50, 100].includes(Number(route.query.size)) ? Number(route.query.size) : 25
    )
  const editable = computed(() =>
    creating.value ? companies.value.length > 0 : !!group.value?.editable
  )
  const allowed = computed(() =>
    creating.value
      ? (admin.value?.grants ?? [])
          .filter((g) => g.companyId === companyId.value)
          .map((g) => g.permission)
      : (group.value?.allowed ?? [])
  )
  const existingOther = computed(() =>
    form.value.permissions.filter(
      (p) => !catalog.value.some((f) => f.actions.some((a) => a.key === p))
    )
  )
  let generation = 0
  async function load() {
    const run = ++generation
    ready.value = false
    loading.value = true
    error.value = ''
    filterCompany.value = route.query.companyId ? Number(route.query.companyId) : undefined
    filterStatus.value = route.query.status ? String(route.query.status) : undefined
    search.value = String(route.query.search ?? '')
    try {
      if (route.params.id) {
        if (creating.value && !companies.value.length) {
          await router.replace('/403')
          return
        }
        const [matrix, current] = await Promise.all([
          adminCall(catalogSchema, 'permissions/catalog'),
          creating.value
            ? Promise.resolve(undefined)
            : adminCall(
                groupSchema,
                'permission-groups/' + encodeURIComponent(String(route.params.id))
              )
        ])
        if (run !== generation) return
        catalog.value = matrix
        group.value = current
        companyId.value = companies.value[0]?.companyId
        form.value = current
          ? {
              name: current.name,
              description: current.description,
              enabled: current.enabled,
              permissions: [...current.permissions],
              reason: ''
            }
          : blank()
      } else {
        const q = new URLSearchParams({
          page: String(page.value),
          pageSize: String(size.value),
          search: search.value
        })
        if (filterCompany.value) q.set('companyId', String(filterCompany.value))
        if (filterStatus.value) q.set('status', filterStatus.value)
        const data = await adminCall(pageOf(groupSchema), 'permission-groups?' + q)
        if (run !== generation) return
        rows.value = data.items
        total.value = data.total
      }
      ready.value = true
    } catch (e) {
      if (run === generation) error.value = (e as Error).message
    } finally {
      if (run === generation) loading.value = false
    }
  }
  watch(() => route.fullPath, load, { immediate: true })
  const detail = (id: number | string) => ({
    name: 'AdminGroupDetail',
    params: { id },
    query: route.query
  })
  const list = () => router.push({ name: 'AdminGroups', query: route.query })
  function filter(p: number, s: number, term: string) {
    return router.push({
      name: 'AdminGroups',
      query: {
        companyId: filterCompany.value,
        status: filterStatus.value || undefined,
        page: p,
        size: s,
        search: term.trim() || undefined
      }
    })
  }
  function changeCompany() {
    form.value.permissions = form.value.permissions.filter((p) => allowed.value.includes(p))
  }
  function selectable(actions: { key: string }[]) {
    return actions.map((a) => a.key).filter((p) => allowed.value.includes(p))
  }
  function selected(keys: string[]) {
    return keys.filter((p) => form.value.permissions.includes(p)).length
  }
  function toggle(keys: string[], checked: boolean) {
    form.value.permissions = [
      ...form.value.permissions.filter((p) => !keys.includes(p)),
      ...(checked ? keys : [])
    ]
  }
  async function copyGroup() {
    const source = group.value!
    try {
      const { value } = await ElMessageBox.prompt(
        '請輸入新角色名稱。只複製權限，不會指派帳號。',
        '複製角色',
        { inputValue: source.name + ' 副本', inputPattern: /\S/ }
      )
      const result = await adminCall(
        z.object({ id: z.number() }),
        'permission-groups/' + source.id + '/copy',
        {
          name: value,
          companyId: companyId.value,
          expectedVersion: source.version,
          reason: '複製角色 ' + source.name
        }
      )
      await router.push(detail(result.id))
    } catch (e) {
      if (e instanceof Error) error.value = e.message
    }
  }
  async function save() {
    if (busy.value || !editable.value) return
    busy.value = true
    error.value = ''
    try {
      if (!creating.value && group.value) {
        const g = group.value
        const preview = await adminCall(
          z.object({
            accounts: z.array(z.object({ login: z.string() })),
            assignments: z.number(),
            before: z.string().array(),
            after: z.string().array()
          }),
          'permission-groups/' + g.id + '/preview',
          {
            expectedVersion: g.version,
            enabled: form.value.enabled,
            actionCodes: form.value.permissions
          }
        )
        const added = preview.after.filter((p) => !preview.before.includes(p)),
          removed = preview.before.filter((p) => !preview.after.includes(p))
        await ElMessageBox.confirm(
          '影響 ' +
            preview.assignments +
            ' 筆指派。可見帳號 ' +
            (preview.accounts.map((a) => a.login).join('、') || '無') +
            '。新增 ' +
            added.length +
            ' 項，移除 ' +
            removed.length +
            ' 項。',
          '確認角色異動'
        )
      }
      const result = await adminCall(
        z.object({ id: z.number() }),
        creating.value ? 'permission-groups' : 'permission-groups/' + group.value!.id,
        {
          name: form.value.name,
          description: form.value.description,
          enabled: form.value.enabled,
          reason: form.value.reason,
          actionCodes: form.value.permissions,
          ...(creating.value
            ? { companyId: companyId.value }
            : { expectedVersion: group.value!.version })
        },
        creating.value ? 'POST' : 'PATCH'
      )
      ElMessage.success('已儲存權限群組')
      await refreshAdmin()
      if (!admin.value?.grants.some((g) => g.permission === 'system.groups.view'))
        await router.replace('/workspace')
      else if (creating.value) await router.replace(detail(result.id))
      else await load()
    } catch (e) {
      if (e instanceof Error) error.value = e.message
    } finally {
      busy.value = false
    }
  }
</script>
<template>
  <section class="admin-stack" v-loading="loading">
    <header
      ><h1>{{ !route.params.id ? '角色管理' : creating ? '新增權限群組' : '群組明細' }}</h1>
      <el-button v-if="route.params.id" @click="list">返回列表</el-button>
    </header>
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <el-button v-if="error" @click="load">重新載入</el-button>
    <template v-if="!route.params.id && ready">
      <AdminQuery
        @search="filter(1, size, search)"
        @reset="() => {
          search = ''
          filterCompany = undefined
          filterStatus = undefined
          filter(1, size, '')
        }"
      >
        <el-form-item label="關鍵字">
          <el-input v-model="search" aria-label="搜尋群組" placeholder="群組名稱或代碼" clearable />
        </el-form-item>
        <el-form-item label="公司"
          ><el-select v-model="filterCompany" clearable style="width: 190px" placeholder="全部公司"
            ><el-option
              v-for="g in admin?.grants.filter((g) => g.permission === 'system.groups.view')"
              :key="g.companyId"
              :value="g.companyId"
              :label="g.company" /></el-select
        ></el-form-item>
        <el-form-item label="狀態"
          ><el-select v-model="filterStatus" clearable style="width: 140px" placeholder="全部狀態"
            ><el-option label="啟用" value="enabled" /><el-option
              label="停用"
              value="disabled" /></el-select
        ></el-form-item>
      </AdminQuery>
      <AdminTablePanel @refresh="load">
        <template #actions
          ><RouterLink
            v-if="companies.length"
            class="el-button el-button--primary"
            :to="detail('new')"
            >新增權限群組</RouterLink
          ></template
        >
        <ArtTable height="auto" :data="rows" empty-text="沒有符合條件的權限群組">
          <el-table-column label="群組名稱" min-width="160"
            ><template #default="{ row }"
              ><RouterLink :to="detail(row.id)">{{ row.name }}</RouterLink></template
            ></el-table-column
          >
          <el-table-column prop="code" label="群組代碼" min-width="200" show-overflow-tooltip />
          <el-table-column label="授權動作" width="100"
            ><template #default="{ row }">{{ row.permissions.length }}</template></el-table-column
          >
          <el-table-column prop="assignments" label="範圍內指派" width="120" />
          <el-table-column label="狀態" width="90"
            ><template #default="{ row }"
              ><el-tag :type="row.enabled ? 'success' : 'info'">{{
                row.enabled ? '啟用' : '停用'
              }}</el-tag></template
            ></el-table-column
          >
        </ArtTable>
        <el-pagination
          :current-page="page"
          :page-size="size"
          :total="total"
          :page-sizes="[25, 50, 100]"
          layout="total, sizes, prev, pager, next"
          @update:current-page="filter($event, size, String(route.query.search ?? ''))"
          @update:page-size="filter(1, $event, String(route.query.search ?? ''))"
        />
      </AdminTablePanel>
    </template>
    <form v-else-if="route.params.id && ready" class="editor" @submit.prevent="save">
      <div v-if="group && companies.length" class="actions"
        ><el-select v-model="companyId" style="width: 200px" aria-label="複製目標公司"
          ><el-option
            v-for="c in companies"
            :key="c.companyId"
            :label="c.company"
            :value="c.companyId" /></el-select
        ><el-button @click="copyGroup">複製角色</el-button></div
      >
      <fieldset :disabled="!editable || busy">
        <label v-if="creating"
          >管理公司<el-select
            aria-label="管理公司"
            :disabled="!editable || busy"
            v-model="companyId"
            @change="changeCompany"
          >
            <el-option
              v-for="c in companies"
              :key="c.companyId"
              :value="c.companyId"
              :label="c.company"
            /> </el-select
        ></label>
        <p v-else>群組代碼　{{ group?.code }}　 ·　範圍內指派 {{ group?.assignments }} 筆</p>
        <label
          >群組名稱<el-input
            :disabled="!editable || busy"
            v-model.trim="form.name"
            required
            maxlength="120"
        /></label>
        <label
          >說明<el-input
            :disabled="!editable || busy"
            v-model.trim="form.description"
            maxlength="1000"
        /></label>
        <el-checkbox v-model="form.enabled" :disabled="!editable || busy">啟用群組</el-checkbox>
        <h2>功能權限</h2>
        <details v-for="f in catalog" :key="f.feature" open>
          <summary
            >{{ f.feature }}（{{ selected(f.actions.map((a) => a.key)) }} /
            {{ f.actions.length }}）</summary
          >
          <div class="actions">
            <el-checkbox
              :disabled="!editable || busy || !selectable(f.actions).length"
              :model-value="
                !!selectable(f.actions).length &&
                selected(selectable(f.actions)) === selectable(f.actions).length
              "
              :indeterminate="
                selected(selectable(f.actions)) > 0 &&
                selected(selectable(f.actions)) < selectable(f.actions).length
              "
              @change="toggle(selectable(f.actions), !!$event)"
              >全選可委派動作</el-checkbox
            >
            <el-checkbox-group
              v-model="form.permissions"
              :disabled="!editable || busy"
              :aria-label="f.feature"
            >
              <el-checkbox
                v-for="a in f.actions"
                :key="a.key"
                :value="a.key"
                :disabled="!allowed.includes(a.key)"
              >
                {{ a.label }}
              </el-checkbox>
            </el-checkbox-group>
          </div>
        </details>
        <p v-if="existingOther.length">既有授權　{{ existingOther.join('、') }}</p>
        <label v-if="editable"
          >異動原因<el-input
            :disabled="!editable || busy"
            v-model.trim="form.reason"
            required
            maxlength="500"
        /></label>
      </fieldset>
      <footer v-if="editable"
        ><el-button native-type="submit" type="primary" :loading="busy">儲存群組</el-button></footer
      >
    </form>
  </section>
</template>
<style scoped>
  header,
  .actions,
  footer {
    display: flex;
    gap: 12px;
    align-items: center;
    flex-wrap: wrap;
  }
  header {
    justify-content: space-between;
    margin-bottom: 16px;
  }
  h1 {
    margin: 0;
    font-size: 1.4rem;
  }
  h2 {
    font-size: 1.05rem;
    margin: 4px 0;
  }
  .el-pagination {
    flex-wrap: wrap;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 14px;
  }
  .editor {
    max-width: 760px;
  }
  .editor fieldset > label:not(.el-checkbox) {
    display: grid;
    gap: 4px;
  }
  details {
    border: 1px solid var(--el-border-color);
    border-radius: 6px;
    padding: 12px;
  }
  summary {
    cursor: pointer;
  }
  .actions {
    padding-top: 12px;
  }
  footer {
    justify-content: flex-end;
    margin-top: 14px;
  }
</style>
