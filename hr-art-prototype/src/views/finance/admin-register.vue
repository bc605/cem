<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { z } from 'zod'
  import { adminCall } from '@/api/admin'
  import AdminQuery from '@/views/workbench/admin-query.vue'
  import AdminTablePanel from '@/views/workbench/admin-table-panel.vue'
  const props = defineProps<{ kind: string }>()
  const subjects = computed(() => props.kind === 'subjects')
  const schema = z.object({
    items: z.array(
      z.object({
        company: z.string(),
        title: z.string(),
        code: z.string(),
        category: z.string(),
        active: z.boolean().optional(),
        date: z.string().optional(),
        amount: z.string().optional(),
        currency: z.string().optional()
      })
    ),
    total: z.number()
  })
  const categories: Record<string, string> = {
    asset: '資產',
    liability: '負債',
    equity: '權益',
    revenue: '收入',
    expense: '費用'
  }
  const data = ref<z.infer<typeof schema>>(),
    keyword = ref(''),
    page = ref(1),
    pageSize = ref(25),
    error = ref(''),
    busy = ref(false)
  let serial = 0
  async function load(p = 1) {
    const current = ++serial
    page.value = p
    busy.value = true
    error.value = ''
    data.value = undefined
    try {
      const query = new URLSearchParams({
        page: String(p),
        pageSize: String(pageSize.value),
        keyword: keyword.value
      })
      const result = await adminCall(schema, 'finance/register/' + props.kind + '?' + query)
      if (current === serial) data.value = result
    } catch (e) {
      if (current === serial) error.value = (e as Error).message
    } finally {
      if (current === serial) busy.value = false
    }
  }
  watch(
    () => props.kind,
    () => {
      keyword.value = ''
      void load()
    },
    { immediate: true }
  )
</script>
<template>
  <section class="admin-stack">
    <header
      ><h1>{{ subjects ? '科目管理' : '收支管理' }}</h1
      ><el-tag type="info">現有帳務唯讀</el-tag></header
    >
    <AdminQuery
      @search="load()"
      @reset="() => {
        keyword = ''
        load()
      }"
    >
      <el-form-item label="關鍵字"
        ><el-input
          v-model="keyword"
          clearable
          :placeholder="subjects ? '公司、科目名稱或代碼' : '公司、部門或紀錄編號'"
      /></el-form-item>
    </AdminQuery>
    <el-alert v-if="error" type="error" :title="error" />
    <AdminTablePanel :loading="busy" @refresh="load(page)">
      <template #actions>共 {{ data?.total ?? 0 }} 筆</template>
      <ArtTable height="auto" :data="data?.items ?? []">
        <el-table-column prop="company" label="公司" />
        <el-table-column v-if="!subjects" prop="date" label="日期" />
        <el-table-column prop="code" :label="subjects ? '科目代碼' : '紀錄編號'" />
        <el-table-column prop="title" :label="subjects ? '名稱' : '部門'" />
        <el-table-column label="類別"
          ><template #default="{ row }">{{
            categories[row.category] ?? row.category
          }}</template></el-table-column
        >
        <el-table-column v-if="subjects" label="狀態"
          ><template #default="{ row }">{{
            row.active ? '啟用' : '停用'
          }}</template></el-table-column
        >
        <el-table-column v-else label="原幣金額"
          ><template #default="{ row }"
            >{{ row.currency }} {{ row.amount }}</template
          ></el-table-column
        >
      </ArtTable>
      <el-pagination
        :total="data?.total ?? 0"
        :current-page="page"
        :page-size="pageSize"
        :page-sizes="[25, 50, 100]"
        layout="total, sizes, prev, pager, next"
        @update:current-page="load"
        @update:page-size="($event: number) => {
          pageSize = $event
          load()
        }"
      />
    </AdminTablePanel>
  </section>
</template>
