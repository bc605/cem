<script setup lang="ts">
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { onMounted, ref, watch } from 'vue'
  import { backendCore, type ApiEmployee } from '@/api/hr/backend-core'
  import { attendanceApi, today, type Preview } from '@/api/hr/attendance-settings'
  const people = ref<ApiEmployee[]>([]),
    employee = ref(''),
    month = ref(today().slice(0, 7)),
    data = ref<Preview>(),
    error = ref(''),
    busy = ref(false)
  let sequence = 0
  async function load() {
    try {
      people.value = await backendCore.employees()
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  onMounted(load)
  watch([employee, month], () => {
    sequence++
    data.value = undefined
    error.value = ''
    busy.value = false
  })
  async function calculate() {
    const token = ++sequence
    busy.value = true
    data.value = undefined
    error.value = ''
    try {
      const result = await attendanceApi.payroll(employee.value, month.value)
      if (token === sequence) data.value = result
    } catch (e) {
      if (token === sequence) error.value = (e as Error).message
    } finally {
      if (token === sequence) busy.value = false
    }
  }
  const money = (v: number) => v.toLocaleString('zh-TW', { maximumFractionDigits: 2 })
</script>
<template>
  <el-card class="panel mb-4 search-panel" shadow="never"
    ><h2>假勤薪資試算</h2
    ><el-form inline class="mt-4"
      ><el-form-item label="員工"
        ><el-select v-model="employee" filterable style="width: 220px"
          ><el-option
            v-for="p in people"
            :key="p.id"
            :value="p.id"
            :label="p.name + ' · ' + p.id" /></el-select></el-form-item
      ><el-form-item label="薪期"
        ><el-date-picker
          v-model="month"
          type="month"
          value-format="YYYY-MM"
          :clearable="false" /></el-form-item
      ><el-button type="primary" :disabled="!employee" :loading="busy" @click="calculate"
        >試算</el-button
      ></el-form
    ></el-card
  >
  <el-card class="mb-5"
    ><el-alert v-if="error" type="error" :title="error" :closable="false" />
    <template v-if="data"
      ><el-descriptions border :column="2"
        ><el-descriptions-item label="月薪基礎">{{ money(data.base) }}</el-descriptions-item
        ><el-descriptions-item label="全勤實發">{{ money(data.issued) }}</el-descriptions-item
        ><el-descriptions-item label="全勤減額">{{ money(data.bonusLoss) }}</el-descriptions-item
        ><el-descriptions-item label="請假減額">{{ money(data.deduction) }}</el-descriptions-item
        ><el-descriptions-item label="本薪與全勤試算小計">{{
          data.total === null ? '待核對' : money(data.total)
        }}</el-descriptions-item></el-descriptions
      >
      <el-alert
        v-for="issue in data.issues"
        :title="issue"
        :key="issue"
        type="warning"
        :closable="false"
      />
      <HrPagedList :rows="data.rows" v-slot="{ pageRows }"><el-table :data="pageRows" empty-text="本期沒有已核准的假單"
        ><el-table-column prop="date" label="工作日" /><el-table-column
          prop="name"
          label="假別"
        /><el-table-column prop="minutes" label="分鐘" /><el-table-column label="請假減額"
          ><template #default="{ row }">{{ money(row.deduction) }}</template></el-table-column
        ></el-table
      ></HrPagedList></template
    ></el-card
  >
</template>
