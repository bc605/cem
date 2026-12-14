<script setup lang="ts">
  import DutyOptions from './duty-options.vue'
  import { ref, computed, watch } from 'vue'
  import {useAttendanceApi} from '@/api/admin-attendance'
  const attendanceApi=useAttendanceApi()
  import { dayNames, today, type Duty } from '@/api/hr/attendance-settings'
  const props = defineProps<{ draft: Duty; readonly: boolean }>()
  const lunchEnd = computed({
    get: () => {
      if (!props.draft.breakStart) return ''
      const [h, m] = props.draft.breakStart.split(':').map(Number)
      const end = (h * 60 + m + props.draft.breakMinutes) % 1440
      return String(Math.floor(end / 60)).padStart(2, '0') + ':' + String(end % 60).padStart(2, '0')
    },
    set: (end: string) => {
      if (!end || !props.draft.breakStart) return
      const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
      props.draft.breakMinutes = (minutes(end) - minutes(props.draft.breakStart) + 1440) % 1440
    }
  })
  const calendarDate = ref(new Date())
  const holidays = ref<Record<string, string>>({})
  const calendarError = ref('')
  function useOfficial(enabled: boolean | string | number) {
    const options = props.draft.options
    if (enabled && options) {
      options.calendarSource = 'TW'
      options.holidays = []
    }
  }
  watch(
    () =>
      [
        props.draft.options?.holidayRest,
        props.draft.options?.calendarSource,
        calendarDate.value.getFullYear()
      ] as const,
    async ([enabled, source, year], _, onCleanup) => {
      let current = true
      onCleanup(() => {
        current = false
      })
      holidays.value = {}
      calendarError.value = ''
      if (!enabled || source !== 'TW') return
      try {
        const result = await attendanceApi.holidays(year)
        if (current) holidays.value = result.holidays
      } catch (e) {
        if (current) calendarError.value = (e as Error).message
      }
    },
    { immediate: true }
  )
  function isHoliday(date: string) {
    const o = props.draft.options
    return (
      o?.holidayRest &&
      (o.calendarSource === 'TW' ? !!holidays.value[date] : o.holidays.includes(date))
    )
  }
  function calendarDay(date: string) {
    const row = props.draft.dates.find((r) => r.date === date)
    if (isHoliday(date) && props.draft.options?.calendarSource === 'TW' && !row?.overrideHoliday)
      return 'holiday'
    return row?.type ?? (isHoliday(date) ? 'holiday' : 'unplanned')
  }
  function clearTime(row: Duty['dates'][number]) {
    delete row.start
    delete row.end
  }
  function editDate(date: string) {
    const existing = props.draft.dates.find((row) => row.date === date)
    if (!existing) props.draft.dates.push({ date, type: 'work' })
  }

  const weekdays = ['日', '一', '二', '三', '四', '五', '六']
  const days = ['work', 'rest', 'regularOff', 'holiday'] as const
</script>
<template>
  <h3 class="section-title">班制與工時</h3>
  <el-form-item label="排班方式"
    ><el-radio-group v-model="draft.mode"
      ><el-radio-button value="fixed">固定班</el-radio-button
      ><el-radio-button value="scheduled">逐日排班</el-radio-button></el-radio-group
    ></el-form-item
  >
  <div class="fields"
    ><el-form-item label="上班時間"
      ><el-time-picker
        v-model="draft.start"
        format="HH:mm"
        value-format="HH:mm"
        :clearable="false" /></el-form-item
    ><el-form-item label="下班時間"
      ><el-time-picker v-model="draft.end" format="HH:mm" value-format="HH:mm" :clearable="false"
    /></el-form-item>
    <el-form-item label="午休開始"
      ><el-time-picker
        :model-value="draft.breakStart"
        @update:model-value="draft.breakStart = $event || ''"
        format="HH:mm"
        value-format="HH:mm"
    /></el-form-item>
    <el-form-item v-if="draft.breakStart" label="午休結束"
      ><el-time-picker v-model="lunchEnd" format="HH:mm" value-format="HH:mm" :clearable="false"
    /></el-form-item>
    <el-form-item v-else label="彈性休息分鐘"
      ><el-input-number v-model="draft.breakMinutes" :min="0" :max="720" /></el-form-item
  ></div>
  <el-form-item v-if="draft.options" label="彈性上下班（可提早或延後的分鐘數）">
    <el-input-number v-model="draft.options.flexMinutes" :min="0" :max="240" />
    <span class="ml-2">0 表示固定時間</span>
  </el-form-item>
  <h3 class="section-title">工作日與休假</h3>
  <template v-if="draft.options">
    <el-form-item label="國定假日放假"
      ><el-switch v-model="draft.options.holidayRest" @change="useOfficial"
    /></el-form-item>
    <template v-if="draft.options.holidayRest">
      <p v-if="draft.options.calendarSource !== 'TW'"
        >此版本沿用原先指定的休假日期。<el-button
          v-if="!readonly"
          link
          type="primary"
          @click="useOfficial(true)"
          >改用台灣官方行事曆</el-button
        ></p
      >
      <el-alert v-if="calendarError" type="warning" :closable="false" :title="calendarError" />
    </template>
  </template>
  <el-form-item v-if="draft.mode === 'fixed'" label="每週工作與休假日"
    ><div class="week"
      ><label v-for="(name, i) in weekdays" :key="name"
        >週{{ name
        }}<el-select v-model="draft.week[i]"
          ><el-option
            v-for="key in days"
            :key="key"
            :label="dayNames[key]"
            :value="key" /></el-select></label></div
  ></el-form-item>
  <div class="heading-row"
    ><h3>{{ draft.mode === 'scheduled' ? '逐日班表' : '特殊日期與調移' }}</h3
    ><el-button
      @click="
        draft.dates.push({ date: today(), type: draft.mode === 'fixed' ? 'holiday' : 'work' })
      "
      >＋ 新增日期</el-button
    ></div
  >
  <el-calendar v-if="draft.mode === 'scheduled'" v-model="calendarDate"
    ><template #date-cell="{ data }"
      ><button
        type="button"
        class="day"
        :disabled="readonly || data.type !== 'current-month'"
        @click="editDate(data.day)"
        ><strong>{{ Number(data.day.slice(-2)) }}</strong
        ><small>{{ dayNames[calendarDay(data.day)] }}</small></button
      ></template
    ></el-calendar
  >
  <div v-for="(row, i) in draft.dates" :key="i" class="line"
    ><el-date-picker
      v-model="row.date"
      type="date"
      value-format="YYYY-MM-DD"
      :clearable="false"
    /><el-select v-model="row.type"
      ><el-option v-for="key in days" :key="key" :value="key" :label="dayNames[key]" /></el-select
    ><el-checkbox
      v-if="
        draft.options?.holidayRest &&
        draft.options.calendarSource === 'TW' &&
        row.type !== 'holiday'
      "
      v-model="row.overrideHoliday"
      >已約定調移，此日採用指定日別</el-checkbox
    ><template v-if="row.type === 'work'"
      ><el-time-picker
        v-model="row.start"
        format="HH:mm"
        value-format="HH:mm"
        :placeholder="draft.start"
        @clear="clearTime(row)" /><el-time-picker
        v-model="row.end"
        format="HH:mm"
        value-format="HH:mm"
        :placeholder="draft.end"
        @clear="clearTime(row)" /></template
    ><el-button type="danger" link @click="draft.dates.splice(i, 1)">移除</el-button></div
  >
  <DutyOptions v-if="draft.options" :options="draft.options" />
</template>
<style scoped>
  .fields,
  .week {
    display: grid;
    width: 100%;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 0 12px;
  }
  .week {
    grid-template-columns: repeat(auto-fit, minmax(85px, 1fr));
    gap: 6px;
  }
  .heading-row,
  .line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 10px 0 16px;
  }
  .line {
    flex-wrap: wrap;
  }
  .line :deep(.el-date-editor) {
    max-width: 150px;
  }
  .day {
    background: transparent;
    border: 0;
    display: grid;
    text-align: left;
    width: 100%;
    cursor: pointer;
  }
  .day small {
    font-size: 11px;
    color: var(--el-text-color-secondary);
  }
  :deep(.el-calendar-day) {
    height: 54px;
    padding: 4px;
  }
  .line .el-select {
    max-width: 220px;
  }
  .fields :deep(.el-date-editor) {
    width: 100%;
  }
</style>
