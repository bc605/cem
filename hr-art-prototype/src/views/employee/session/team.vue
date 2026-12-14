<script setup lang="ts">
  import { ref, onMounted } from 'vue'
  import { fetchTeam } from '@/api/hr/session'
  import { today } from '@/api/hr/attendance-settings'
  import RecordDayDialog from '@/views/hr/attendance-management/record-day-dialog.vue'
  const team = ref<{ id: string; name: string }[]>([]),
    date = ref(today()),
    id = ref(''),
    opened = ref(false),
    error = ref('')
  onMounted(async () => {
    try {
      team.value = await fetchTeam()
      id.value = team.value[0]?.id ?? ''
    } catch (e) {
      error.value = (e as Error).message
    }
  })
</script>
<template>
  <h2>組員出勤與工作日誌</h2><p v-if="error" role="alert">{{ error }}</p>
  <el-form inline
    ><el-form-item label="員工"
      ><el-select v-model="id" filterable style="width: 240px"
        ><el-option
          v-for="p in team"
          :key="p.id"
          :value="p.id"
          :label="p.name + ' · ' + p.id" /></el-select
    ></el-form-item>
    <el-form-item label="日期"
      ><el-date-picker v-model="date" value-format="YYYY-MM-DD" :clearable="false"
    /></el-form-item>
    <el-button :disabled="!id" @click="opened = true">查看當日紀錄</el-button></el-form
  >
  <RecordDayDialog
    v-model="opened"
    :employee-id="id"
    :name="team.find((p) => p.id === id)?.name ?? ''"
    :date="date"
  />
</template>
