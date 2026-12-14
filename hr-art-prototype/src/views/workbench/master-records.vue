<script setup lang="ts">
  import AdminTablePanel from './admin-table-panel.vue'
  import AdminQuery from './admin-query.vue'
  import { computed, ref, watch } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import type { z } from 'zod'
  import { call, master, optionsSchema, pageOf } from '@/api/crm'
  const route = useRoute(),
    router = useRouter()
  const projects = computed(() => route.path.endsWith('/projects'))
  const kind = computed(() => (projects.value ? 'projects' : 'customers'))
  const title = computed(() => (projects.value ? '專案' : '客戶'))
  type Row = z.infer<typeof master>
  const options = ref<z.infer<typeof optionsSchema>>()
  const rows = ref<Row[]>([]),
    total = ref(0),
    page = ref(1),
    size = ref(25),
    search = ref('')
  const error = ref(''),
    message = ref(''),
    dialog = ref(false),
    saving = ref(false),
    loading = ref(false)
  const blank = () => ({
    id: 0,
    version: 0,
    name: '',
    companyId: 0,
    departmentId: 0,
    customerId: null as number | null,
    billingName: '',
    contact: '',
    contactInfo: '',
    customerType: '',
    notes: '',
    active: true
  })
  const form = ref(blank())
  const companies = computed(() =>
    projects.value
      ? options.value?.companies.filter((c) =>
          options.value?.manageableDepartments.some((d) => d.company_id === c.id)
        ) || []
      : options.value?.manageableCompanies || []
  )
  const departments = computed(
    () =>
      options.value?.manageableDepartments.filter((d) => d.company_id === form.value.companyId) ||
      []
  )
  const customers = computed(
    () => options.value?.customerChoices.filter((c) => c.company_id === form.value.companyId) || []
  )
  let generation = 0
  async function load() {
    const run = ++generation
    loading.value = true
    error.value = ''
    const params = new URLSearchParams({
      page: String(page.value),
      pageSize: String(size.value),
      search: search.value
    })
    if (projects.value && route.query.customerId)
      params.set('customerId', String(route.query.customerId))
    try {
      const [choices, list] = await Promise.all([
        call(optionsSchema, 'crm-options?resource='+kind.value),
        call(pageOf(master), kind.value + '?' + params)
      ])
      if (run === generation) {
        options.value = choices
        rows.value = list.items
        total.value = list.total
      }
    } catch (e) {
      if (run === generation) {
        rows.value = []
        total.value = 0
        error.value = (e as Error).message
      }
    } finally {
      if (run === generation) loading.value = false
    }
  }
  watch([page, size, () => route.fullPath], load, { immediate: true })
  function searchNow() {
    if (page.value !== 1) page.value = 1
    else void load()
  }
  function canEdit(r: Row) {
    return projects.value
      ? options.value?.manageableDepartments.some((d) => d.id === r.department_id)
      : companies.value.some((c) => c.id === r.company_id)
  }
  function changeCompany() {
    form.value.departmentId = departments.value[0]?.id || 0
    form.value.customerId = null
  }
  function open(r?: Row) {
    error.value = ''
    message.value = ''
    form.value = {
      ...blank(),
      id: r?.id || 0,
      version: r?.version || 0,
      name: r?.name || '',
      companyId: r?.company_id || companies.value[0]?.id || 0,
      departmentId: r?.department_id || 0,
      customerId: r?.customer_id || null,
      billingName: r?.billing_name || '',
      contact: r?.contact || '',
      contactInfo: r?.contact_info || '',
      customerType: r?.customer_type || '',
      notes: r?.notes || '',
      active: r?.active ?? true
    }
    if (!r) form.value.departmentId = departments.value[0]?.id || 0
    dialog.value = true
  }
  async function save() {
    if (saving.value) return
    saving.value = true
    error.value = ''
    try {
      const r = form.value
      await call(master, kind.value + (r.id ? '/' + r.id : ''), r.id ? 'PATCH' : 'POST', r)
      dialog.value = false
      message.value = title.value + '已儲存'
      await load()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      saving.value = false
    }
  }
</script>
<template>
  <section class="finance-page">
    <div class="bar">
      <h1>{{ title }}管理</h1>
    </div>
    <AdminQuery @search="searchNow" @reset="search = ''; searchNow()">
      <el-form-item :label="'搜尋' + title">
        <el-input v-model="search" placeholder="名稱或識別碼" clearable />
      </el-form-item>
      <template #extra>
        <el-button v-if="projects && route.query.customerId" @click="router.replace({ query: {} })">清除關聯客戶篩選</el-button>
      </template>
    </AdminQuery>
    <p v-if="error && !dialog" role="alert">{{ error }}</p>
    <p v-if="message" role="status">{{ message }}</p>
    <AdminTablePanel @refresh="load" :loading="loading">
      <template #actions><el-button v-if="companies.length" type="primary" @click="open()">新增{{ title }}</el-button></template>
      <ArtTable height="auto" :data="rows" :loading="loading" empty-text="沒有符合條件的資料">
      <el-table-column prop="id" label="識別碼" width="85" /><el-table-column
        prop="name"
        :label="title + '名稱'"
        min-width="150"
      />
      <el-table-column label="公司"
        ><template #default="{ row }">{{
          options?.companies.find((c) => c.id === row.company_id)?.name
        }}</template></el-table-column
      >
      <el-table-column v-if="projects" label="部門"
        ><template #default="{ row }">{{
          options?.departments.find((d) => d.id === row.department_id)?.name || row.department_id
        }}</template></el-table-column
      >
      <el-table-column v-if="projects" prop="customer_name" label="關聯客戶" /><template v-else
        ><el-table-column prop="billing_name" label="帳單抬頭" /><el-table-column
          prop="contact"
          label="聯絡人" /><el-table-column prop="contact_info" label="聯絡方式" /><el-table-column
          prop="customer_type"
          label="客戶類型"
      /></template>
      <el-table-column prop="notes" label="備註" show-overflow-tooltip /><el-table-column
        label="狀態"
        width="75"
        ><template #default="{ row }"><el-tag :type="row.active ? 'success' : 'info'">{{ row.active ? '啟用' : '停用' }}</el-tag></template></el-table-column
      >
      <el-table-column label="操作" fixed="right" width="145"
        ><template #default="{ row }">
          <el-button v-if="canEdit(row)" link @click="open(row)">編輯</el-button>
          <el-button
            v-if="!projects"
            link
            @click="router.push({ path: '/master-data/projects', query: { customerId: row.id } })"
            >關聯專案</el-button
          >
        </template></el-table-column
      >
    </ArtTable>
    <el-pagination
      v-model:current-page="page"
      v-model:page-size="size"
      :page-sizes="[25, 50, 100]"
      :total="total"
      layout="total, sizes, prev, pager, next"
    />
    </AdminTablePanel>
    <el-dialog
      v-model="dialog"
      :title="(form.id ? '編輯' : '新增') + title"
      width="min(650px, 96vw)"
      destroy-on-close
    >
      <el-form id="master-form" label-position="top" @submit.prevent="save" class="grid">
        <el-form-item label="公司"
          ><el-select
            v-model="form.companyId"
            aria-label="公司"
            :disabled="!!form.id"
            @change="changeCompany"
            ><el-option
              v-for="c in companies"
              :key="c.id"
              :value="c.id"
              :label="c.name" /></el-select
        ></el-form-item>
        <el-form-item :label="title + '名稱'" required
          ><el-input v-model="form.name" :aria-label="title + '名稱'" required maxlength="120"
        /></el-form-item>
        <template v-if="projects">
          <el-form-item label="部門"
            ><el-select v-model="form.departmentId" aria-label="部門"
              ><el-option
                v-for="d in departments"
                :key="d.id"
                :value="d.id"
                :label="d.name" /></el-select
          ></el-form-item>
          <el-form-item label="關聯客戶"
            ><el-select
              v-model="form.customerId"
              clearable
              :value-on-clear="null"
              aria-label="關聯客戶"
              placeholder="未指定"
              ><el-option
                v-if="form.customerId && !customers.some((c) => c.id === form.customerId)"
                :value="form.customerId"
                :label="rows.find((r) => r.id === form.id)?.customer_name + '（停用）'" /><el-option
                v-for="c in customers"
                :key="c.id"
                :value="c.id"
                :label="c.name" /></el-select
          ></el-form-item>
        </template>
        <template v-else
          ><el-form-item label="帳單抬頭"
            ><el-input v-model="form.billingName" aria-label="帳單抬頭" maxlength="500"
          /></el-form-item>
          <el-form-item label="聯絡人"
            ><el-input v-model="form.contact" aria-label="聯絡人" maxlength="500"
          /></el-form-item>
          <el-form-item label="聯絡方式"
            ><el-input v-model="form.contactInfo" aria-label="聯絡方式" maxlength="500"
          /></el-form-item>
          <el-form-item label="客戶類型"
            ><el-input
              v-model="form.customerType"
              aria-label="客戶類型"
              maxlength="500" /></el-form-item
        ></template>
        <el-form-item label="啟用狀態"
          ><el-switch v-model="form.active" active-text="啟用" inactive-text="停用"
        /></el-form-item>
        <el-form-item label="備註"
          ><el-input v-model="form.notes" type="textarea" maxlength="500"
        /></el-form-item>
      </el-form>
      <p v-if="error" role="alert">{{ error }}</p>
      <template #footer
        ><el-button @click="dialog = false">取消</el-button
        ><el-button form="master-form" native-type="submit" :loading="saving" type="primary"
          >儲存</el-button
        ></template
      >
    </el-dialog>
  </section>
</template>
<style scoped src="../finance/expenses.css"></style>
