<script setup lang="ts">
  import { ref, watch, computed } from 'vue'
  import { attendanceApi, today, type Entry } from '@/api/hr/attendance-settings'
  import Review from '@/views/hr/attendance-management/backend-review.vue'
  import HrPagedList from '@/views/hr/modules/hr-paged-list.vue'
  const month = ref(today().slice(0, 7)),
    reviewed = ref(false),
    rows = ref<Entry[]>([]),
    busy = ref(false),
    error = ref('')
  const visible = computed(() => rows.value.filter((r) => reviewed.value || r.status === 'pending'))
  let sequence = 0
  async function load() {
    const n = ++sequence
    busy.value = true
    error.value = ''
    rows.value = []
    try {
      const data = await attendanceApi.monthlyEntries(month.value)
      if (n === sequence) rows.value = data
    } catch (e) {
      if (n === sequence) error.value = (e as Error).message
    } finally {
      if (n === sequence) busy.value = false
    }
  }
  watch(month, load, { immediate: true })
  const labels = { pending: '待審核', approved: '已核准', rejected: '已駁回', withdrawn: '已撤回' }
</script>
<template>
  <h2>請假紀錄</h2
  ><el-form inline
    ><el-form-item label="月份"
      ><el-date-picker
        v-model="month"
        type="month"
        value-format="YYYY-MM"
        :clearable="false" /></el-form-item
    ><el-checkbox v-model="reviewed">包含已審核紀錄</el-checkbox></el-form
  >
  <el-alert v-if="error" :title="error" type="error" /><HrPagedList
    :rows="visible"
    v-slot="{ pageRows }"
    ><el-table v-loading="busy" :data="pageRows" empty-text="本月沒有符合條件的假單"
      ><el-table-column prop="employeeName" label="員工" /><el-table-column
        prop="date"
        label="日期" /><el-table-column prop="leaveName" label="假別" /><el-table-column
        prop="minutes"
        label="分鐘" /><el-table-column prop="reason" label="事由" /><el-table-column label="狀態"
        ><template #default="{ row }">{{
          labels[row.status as keyof typeof labels]
        }}</template></el-table-column
      ><el-table-column label="操作" min-width="180"
        ><template #default="{ row }"
          ><Review :row="row" @changed="load" /></template></el-table-column></el-table
  ></HrPagedList>
</template>
