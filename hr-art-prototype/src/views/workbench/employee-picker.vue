<script setup lang="ts">
  import { ref, watch } from 'vue'
  import { adminCall } from '@/api/admin'
  import { employeeSchema } from '@/api/admin-hr'
  import { pageOf } from '@/api/crm'
  import type { z } from 'zod'
  const value = defineModel<string | null>()
  const props = defineProps<{
    company?: number
    manager?: boolean
    exclude?: string
    currentName?: string
  }>()
  const rows = ref<z.infer<typeof employeeSchema>[]>([])
  const error = ref('')
  let sequence = 0
  async function search(text = '') {
    const ticket = ++sequence
    error.value = ''
    try {
      const q = new URLSearchParams({
        search: text,
        ...(props.company ? { companyId: String(props.company) } : {}),
        ...(props.manager ? { status: 'active' } : {}),
      })
      const items = (await adminCall(pageOf(employeeSchema), 'hr/employees?' + q)).items
      if (ticket === sequence)
        rows.value = items.filter((x) => x.id !== props.exclude && x.status !== 'departed')
    } catch (e) {
      if (ticket === sequence) error.value = (e as Error).message
    }
  }
  watch(
    () => props.company,
    () => {
      sequence++
      rows.value = []
    }
  )
</script>
<template>
  <el-select
    v-model="value"
    :aria-label="manager ? '直屬主管' : '員工'"
    filterable
    remote
    clearable
    :value-on-clear="null"
    :remote-method="search"
    @visible-change="(open) => open && search()"
    placeholder="搜尋姓名、工號或暱稱"
  >
    <el-option
      v-if="value && currentName && !rows.some((r) => r.id === value)"
      :label="currentName"
      :value="value"
    />
    <el-option
      v-for="r in rows"
      :key="r.id"
      :label="[r.company, r.employeeNo, r.name].join(' ／ ')"
      :value="r.id"
    />
  </el-select>
  <small v-if="error" role="alert">{{ error }}</small>
</template>
