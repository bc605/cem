<script setup lang="ts">
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, ref, watch } from 'vue'
  import {
    attendanceApi as api,
    today,
    type RosterPerson,
    type LogHeader
  } from '@/api/hr/attendance-settings'
  import RecordToolbar from '../modules/record-toolbar.vue'
  import JournalEditor from './journal-editor.vue'
  import RecordDayDialog from './record-day-dialog.vue'
  const props = defineProps<{ employeeId?: string }>()
  const month = ref(today().slice(0, 7)),
    keyword = ref(''),
    logs = ref<LogHeader[]>([]),
    people = ref<RosterPerson[]>([]),
    opened = ref(false),
    view = ref(false),
    selected = ref<LogHeader>(),
    busy = ref(false),
    error = ref('')
  let token = 0
  async function load() {
    const seq = ++token
    busy.value = true
    error.value = ''
    logs.value = []
    people.value = []
    try {
      const [rows, staff] = await Promise.all([
        api.logs(month.value, props.employeeId),
        api.roster(month.value, props.employeeId)
      ])
      if (seq === token) {
        logs.value = rows
        people.value = staff
      }
    } catch (e) {
      if (seq === token) error.value = (e as Error).message
    } finally {
      if (seq === token) busy.value = false
    }
  }
  watch(month, load, { immediate: true })
  const rows = computed(() => {
    const k = keyword.value.trim().toLowerCase()
    return logs.value.filter((l) =>
      [
        l.employeeId,
        l.employeeName,
        people.value.find((p) => p.id === l.employeeId)?.nickname
      ].some((v) => v?.toLowerCase().includes(k))
    )
  })
  function show(row: LogHeader) {
    selected.value = row
    view.value = true
  }
  function saved(date: string) {
    if (date.startsWith(month.value)) load()
    else month.value = date.slice(0, 7)
  }
</script>
<template>
  <RecordToolbar title="工作日誌" :embedded="!!employeeId">
    <el-input v-if="!employeeId" v-model="keyword" clearable placeholder="姓名、暱稱或工號" />
    <el-date-picker
      v-model="month"
      type="month"
      value-format="YYYY-MM"
      format="YYYY 年 MM 月"
      aria-label="查詢月份"
      :clearable="false"
    />
    <template #actions
      >
      <el-button type="primary" @click="opened = true">代填工作日誌</el-button></template
    >
  </RecordToolbar>
  <el-card shadow="never" v-loading="busy"
    ><el-alert v-if="error" type="error" :title="error"
      ><el-button link @click="load">重試</el-button></el-alert
    ><HrPagedList :rows="rows" v-slot="{ pageRows }"><el-table :data="pageRows" empty-text="本月尚無符合條件的工作日誌" @row-click="show"
      ><el-table-column prop="date" label="日期" /><el-table-column
        prop="employeeName"
        label="員工"
        v-if="!employeeId"
      /><el-table-column prop="actor" label="實際操作者" /><el-table-column
        label="提交時間"
        min-width="150"
        ><template #default="{ row }">{{
          new Date(row.submittedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })
        }}</template></el-table-column
      ><el-table-column prop="supervisor" label="可見主管" /><el-table-column label="操作"
        ><template #default="{ row }"
          ><el-button link type="primary" @click.stop="show(row)">閱讀日誌</el-button></template
        ></el-table-column
      ></el-table
    ></HrPagedList></el-card
  >
  <JournalEditor
    :fixed-employee="employeeId"
    v-model="opened"
    :people="people"
    @saved="saved"
  /><RecordDayDialog
    v-if="selected"
    v-model="view"
    :employee-id="selected.employeeId"
    :name="selected.employeeName"
    :date="selected.date"
  />
</template>
<style scoped>
  .filters,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    align-items: center;
  }
  .actions {
    justify-content: flex-end;
    margin: 0 0 16px;
  }
  .filters :deep(.el-input) {
    max-width: 260px;
  }
  .actions a {
    color: var(--el-text-color-secondary);
  }
</style>
