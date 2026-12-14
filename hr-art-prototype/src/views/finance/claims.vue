<script setup lang="ts">
  import AdminTablePanel from '../workbench/admin-table-panel.vue'
  import { computed, ref, watch, onMounted } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import type { z } from 'zod'
  import { call, optionsSchema, listRow, pageOf, claimStatus, statusNames } from '@/api/crm'
  const route = useRoute(),
    router = useRouter()
  const review = computed(() => route.path.startsWith('/finance/'))
  const page = computed(() => Math.max(1, Number(route.query.page) || 1))
  const size = computed(() =>
    [25, 50, 100].includes(Number(route.query.pageSize)) ? Number(route.query.pageSize) : 25
  )
  const status = computed(() => String(route.query.status ?? ''))
  const rows = ref<z.infer<typeof listRow>[]>([]),
    total = ref(0),
    error = ref(''),
    loading = ref(false)
  const options = ref<z.infer<typeof optionsSchema>>()
  onMounted(async () => {
    if (review.value)
      try {
        options.value = await call(optionsSchema, 'crm-options')
      } catch (e) {
        error.value = (e as Error).message
      }
  })
  const filters = ref<Record<string, string>>({})
  watch(
    () => route.query,
    (q) => {
      filters.value = Object.fromEntries(
        ['status', 'companyId', 'departmentId', 'from', 'to']
          .filter((k) => q[k])
          .map((k) => [k, String(q[k])])
      )
    },
    { immediate: true }
  )
  watch(
    () => filters.value.companyId,
    (value) => {
      if (String(value ?? '') !== String(route.query.companyId ?? ''))
        delete filters.value.departmentId
    }
  )
  function applyFilters(reset = false) {
    router.replace({ query: { ...(reset ? {} : filters.value), page: 1, pageSize: size.value } })
  }
  const searchItems = computed(() => [
    {
      key: 'status',
      label: '審核狀態',
      type: 'select',
      props: {
        clearable: true,
        placeholder: '全部狀態',
        options: Object.entries(statusNames)
          .filter(([k]) => !review.value || k !== 'draft')
          .map(([value, label]) => ({ value, label: value === 'approved' ? '已核准' : label }))
      }
    },
    ...(review.value
      ? [
          {
            key: 'companyId',
            label: '公司',
            type: 'select',
            props: {
              clearable: true,
              placeholder: '全部公司',
              options: options.value?.reviewCompanies.map((c) => ({
                value: String(c.id),
                label: c.name
              }))
            }
          },
          {
            key: 'departmentId',
            label: '申請部門',
            type: 'select',
            props: {
              clearable: true,
              placeholder: '全部部門',
              options: options.value?.reviewDepartments
                .filter(
                  (d) =>
                    !filters.value.companyId || d.company_id === Number(filters.value.companyId)
                )
                .map((d) => ({ value: String(d.id), label: d.name }))
            }
          }
        ]
      : []),
    ...[
      ['from', '費用起日'],
      ['to', '費用迄日']
    ].map(([key, label]) => ({
      key: key!,
      label: label!,
      type: 'date',
      props: { valueFormat: 'YYYY-MM-DD', type: 'date', placeholder: '選擇日期' }
    }))
  ])
  let generation = 0
  function filter(key: string, value: string | number) {
    router.replace({
      query: {
        ...route.query,
        page: 1,
        ...(key === 'companyId' ? { departmentId: undefined } : {}),
        [key]: value || undefined
      }
    })
  }
  function open(id: string | number) {
    router.push({ path: route.path + '/' + id, query: route.query })
  }
  async function load() {
      const run = ++generation
      loading.value = true
      error.value = ''
      const params = new URLSearchParams({
        view: review.value ? 'finance' : 'mine',
        page: String(page.value),
        pageSize: String(size.value)
      })
      if (status.value) params.set('status', status.value)
      for (const key of ['from', 'to', 'companyId', 'departmentId'])
        if (route.query[key]) params.set(key, String(route.query[key]))
      try {
        const data = await call(pageOf(listRow), 'expense-claims?' + params)
        if (run === generation) {
          rows.value = data.items
          total.value = data.total
        }
      } catch (e) {
        if (run === generation) {
          error.value = (e as Error).message
          rows.value = []
          total.value = 0
        }
      } finally {
        if (run === generation) loading.value = false
      }
  }
  watch(() => route.fullPath, load, { immediate: true })
</script>
<template>
  <section class="finance-page">
    <header class="bar">
      <h1>{{ review ? '請款管理' : '我的報銷' }}</h1>
      <el-button v-if="!review" type="primary" @click="open('new')">新增報銷</el-button>
    </header>
    <ArtSearchBar
      v-model="filters"
      :items="searchItems"
      label-position="top"
      :span="4"
      :show-expand="false"
      @search="applyFilters()"
      @reset="applyFilters(true)"
    />
    <p v-if="error" role="alert">{{ error }}</p>
    <AdminTablePanel @refresh="load" :loading="loading" :plain="!review">
      <template #actions><strong>請款清單</strong><el-tag round effect="plain">共 {{ total }} 筆</el-tag></template>
      <ArtTable height="auto" :loading="loading" :data="rows" empty-text="目前沒有符合條件的請款單">
      <el-table-column label="單號" width="110"
        ><template #default="{ row }"
          ><el-button link type="primary" @click="open(row.id)">#{{ row.id }}</el-button></template
        ></el-table-column
      >
      <el-table-column prop="date" label="費用發生日" min-width="130" /><el-table-column
        prop="name"
        label="申請人"
      /><el-table-column label="請款金額" align="right"
        ><template #default="{ row }"
          >{{ row.currency }} {{ row.amount }}</template
        ></el-table-column
      >
      <el-table-column label="狀態" align="center"
        ><template #default="{ row }"
          ><el-tag
            :type="
              row.status === 'approved'
                ? 'success'
                : row.status === 'returned'
                  ? 'warning'
                  : row.status === 'submitted'
                    ? 'primary'
                    : 'info'
            "
            >{{ claimStatus(row) }}</el-tag
          ></template
        ></el-table-column
      >
      <el-table-column label="操作" fixed="right" width="90"
        ><template #default="{ row }"
          ><el-button link @click="open(row.id)">查看</el-button></template
        ></el-table-column
      >
    </ArtTable>
    <el-pagination
      :current-page="page"
      :page-size="size"
      :page-sizes="[25, 50, 100]"
      :total="total"
      layout="total, sizes, prev, pager, next"
      @current-change="filter('page', $event)"
      @size-change="filter('pageSize', $event)"
    />
    </AdminTablePanel>
  </section>
</template>
<style scoped src="./expenses.css"></style>
