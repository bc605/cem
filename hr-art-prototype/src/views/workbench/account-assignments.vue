<script setup lang="ts">
  import { computed, ref, onMounted } from 'vue'
  import { z } from 'zod'
  import { ElMessage } from 'element-plus'
  import { admin, adminCall, refreshAdmin } from '@/api/admin'
  import HrPagedList from '@/views/hr/modules/hr-paged-list.vue'
  const props = defineProps<{ accountId: number }>()
  const emit = defineEmits<{ changed: [] }>()
  const root = 'users/' + props.accountId + '/group-assignments'
  const selection = z.object({ id: z.number(), includeDescendants: z.boolean() })
  const row = z.object({
    id: z.number(),
    version: z.number(),
    groupId: z.number(),
    groupName: z.string(),
    companyId: z.number(),
    company: z.string(),
    companyWide: z.boolean(),
    departments: z.array(selection),
    editable: z.boolean(),
    groupEnabled: z.boolean()
  })
  const option = z.object({ id: z.number(), name: z.string() })
  const schema = z.object({
    items: z.array(row),
    companies: z.array(option),
    groups: z.array(option.extend({ permissions: z.array(z.string()) })),
    departments: z.array(
      option.extend({ companyId: z.number(), parentId: z.number().nullable(), active: z.boolean() })
    )
  })
  type Assignment = z.infer<typeof row>
  const data = ref<z.infer<typeof schema>>(),
    error = ref(''),
    formError = ref(''),
    loading = ref(false),
    saving = ref(false),
    dialog = ref(false)
  const current = ref<Assignment>(),
    revoke = ref(false),
    company = ref<number>(),
    group = ref<number>(),
    wide = ref(false),
    roots = ref<number[]>([]),
    branches = ref<number[]>([]),
    reason = ref('')
  const permissions = computed(
    () => data.value?.groups.find((x) => x.id === group.value)?.permissions ?? []
  )
  const has = (p: string) =>
    admin.value?.grants.some((g) => g.companyId === company.value && g.permission === p)
  const allowWide = computed(() => permissions.value.every(has))
  function allowed(id: number, tree: boolean) {
    return permissions.value.every(
      (p) =>
        has(p) ||
        admin.value?.departmentGrants.some(
          (g) =>
            g.permission === p &&
            g.companyId === company.value &&
            g.departmentId === id &&
            (!tree || g.inheritable)
        )
    )
  }
  const units = computed(() =>
    (data.value?.departments ?? []).filter((d) => d.companyId === company.value)
  )
  const choices = computed(() => units.value.filter((d) => d.active && allowed(d.id, false)))
  const preview = computed(() => {
    const seen = new Set(roots.value),
      pending = branches.value.filter((id) => roots.value.includes(id)),
      visited = new Set<number>()
    while (pending.length) {
      const parent = pending.pop()!
      if (visited.has(parent)) continue
      visited.add(parent)
      for (const d of units.value)
        if (d.parentId === parent) {
          seen.add(d.id)
          pending.push(d.id)
        }
    }
    return units.value
      .filter((d) => seen.has(d.id))
      .map((d) => d.name)
      .join('、')
  })
  function resetScope() {
    wide.value = false
    roots.value = []
    branches.value = []
  }
  function toggleDepartment(id: number, checked: boolean) {
    roots.value = checked ? [...roots.value, id] : roots.value.filter(key => key !== id)
    if (!checked) branches.value = branches.value.filter(key => key !== id)
  }
  function open(item?: Assignment, remove = false) {
    current.value = item
    revoke.value = remove
    company.value = item?.companyId ?? data.value?.companies[0]?.id
    group.value = item?.groupId
    wide.value = item?.companyWide ?? false
    roots.value = item?.departments.map((d) => d.id) ?? []
    branches.value = item?.departments.filter((d) => d.includeDescendants).map((d) => d.id) ?? []
    reason.value = ''
    formError.value = ''
    dialog.value = true
  }
  async function load() {
    loading.value = true
    error.value = ''
    try {
      data.value = await adminCall(schema, root)
    } catch (e) {
      data.value = undefined
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }
  onMounted(load)
  function summary(a: Assignment) {
    return a.companyWide
      ? '全公司'
      : a.departments
          .map(
            (d) =>
              (data.value?.departments.find((x) => x.id === d.id)?.name ?? d.id) +
              (d.includeDescendants ? '（含下層）' : '')
          )
          .join('、') || '未指定部門'
  }
  async function save() {
    if (saving.value) return
    if (!revoke.value && (!group.value || !company.value || (!wide.value && !roots.value.length))) {
      formError.value = '請選群組、公司與部門範圍'
      return
    }
    saving.value = true
    formError.value = ''
    try {
      const existing = current.value
      const fields = revoke.value
        ? { revoke: true }
        : {
            companyId: company.value,
            groupId: group.value,
            companyWide: wide.value,
            departments: wide.value
              ? []
              : roots.value.map((id) => ({ id, includeDescendants: branches.value.includes(id) }))
          }
      await adminCall(
        z.object({ id: z.number() }),
        existing ? root + '/' + existing.id : root,
        { ...fields, reason: reason.value, ...(existing ? { version: existing.version } : {}) },
        existing ? 'PATCH' : 'POST'
      )
      dialog.value = false
      ElMessage.success(revoke.value ? '已撤銷指派' : '已儲存指派')
      await refreshAdmin()
      if (admin.value?.id === props.accountId) emit('changed')
      else await load()
    } catch (e) {
      formError.value = (e as Error).message
    } finally {
      saving.value = false
    }
  }
</script>
<template>
  <section v-loading="loading" class="assignments">
    <header
      ><h2>群組與部門指派</h2
      ><el-button v-if="data?.companies.length" @click="open()">新增指派</el-button></header
    >
    <p v-if="error" role="alert">{{ error }} <el-button link @click="load">重新載入</el-button></p>
    <HrPagedList v-if="data" :rows="data.items" v-slot="{ pageRows }">
      <ArtTable height="auto" :data="pageRows" empty-text="可查看的公司內尚無群組指派"
        ><el-table-column label="權限群組"
          ><template #default="{ row }"
            >{{ row.groupName }}{{ row.groupEnabled ? '' : '（已停用）' }}</template
          ></el-table-column
        >
        <el-table-column prop="company" label="公司" /><el-table-column
          label="適用範圍"
          min-width="180"
          ><template #default="{ row }">{{ summary(row) }}</template></el-table-column
        >
        <el-table-column label="操作" width="135"
          ><template #default="{ row }"
            ><template v-if="row.editable"
              ><el-button link type="primary" @click="open(row)">編輯</el-button
              ><el-button link type="danger" @click="open(row, true)">撤銷</el-button></template
            ></template
          ></el-table-column
        ></ArtTable
      ></HrPagedList
    >
    <el-dialog
      v-model="dialog"
      :title="revoke ? '撤銷指派' : current ? '編輯指派' : '新增指派'"
      width="min(540px,94vw)"
      destroy-on-close
    >
      <form id="scope-form" @submit.prevent="save">
        <p v-if="revoke && current"
          >{{ current.groupName }} · {{ current.company }} · {{ summary(current) }}</p
        >
        <template v-else>
          <label
            >公司<el-select aria-label="公司" v-model="company" @change="resetScope">
              <el-option v-for="c in data?.companies" :key="c.id" :value="c.id" :label="c.name" />
            </el-select></label
          >
          <label
            >權限群組<el-select aria-label="權限群組" placeholder="請選擇群組" v-model="group" @change="resetScope">
              <el-option v-for="g in data?.groups" :key="g.id" :value="g.id" :label="g.name" />
            </el-select></label
          >
          <template v-if="group"
            ><el-checkbox v-model="wide" :disabled="!allowWide">全公司</el-checkbox>
            <fieldset v-if="!wide">
              <legend>部門範圍</legend>
              <p v-if="!choices.length">沒有可委派的部門</p>
              <div v-for="d in choices" :key="d.id" class="dept">
                <el-checkbox :model-value="roots.includes(d.id)" @change="toggleDepartment(d.id, !!$event)">
                  {{ d.name }}
                </el-checkbox>
                <el-checkbox
                  v-if="roots.includes(d.id)"
                  :model-value="branches.includes(d.id)"
                  :disabled="!allowed(d.id, true)"
                  @change="branches = $event ? [...branches, d.id] : branches.filter(id => id !== d.id)"
                >包含下層</el-checkbox>
              </div>
            </fieldset>
            <p v-if="wide || preview">生效範圍　{{ wide ? '全公司' : preview }}</p></template
          > </template
        ><label>異動原因<el-input v-model.trim="reason" required maxlength="500" /></label>
        <p v-if="formError" role="alert">{{ formError }}</p></form
      >
      <template #footer
        ><el-button @click="dialog = false">取消</el-button
        ><el-button type="primary" native-type="submit" form="scope-form" :loading="saving">{{
          revoke ? '確認撤銷' : '儲存指派'
        }}</el-button></template
      ></el-dialog
    >
  </section>
</template>
<style scoped>
  .assignments {
    margin-top: 20px;
  }
  header,
  .dept {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  header,
  .dept {
    justify-content: space-between;
  }
  h2 {
    font-size: 1.05rem;
  }
  form,
  form label:not(.el-checkbox) {
    display: grid;
    gap: 6px;
  }
  form {
    gap: 14px;
    max-height: 60dvh;
    overflow: auto;
  }
  fieldset {
    padding: 8px 12px;
    border-radius: var(--el-border-radius-base);
    border: 1px solid var(--el-border-color);
  }
  .dept {
    padding: 4px;
  }
  p[role='alert'] {
    color: var(--el-color-danger);
  }
</style>
