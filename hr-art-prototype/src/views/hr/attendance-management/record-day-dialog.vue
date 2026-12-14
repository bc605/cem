<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import {
    attendanceApi as api,
    type DayRecord,
    type Entry,
    methodNames
  } from '@/api/hr/attendance-settings'
  import JournalPaper from './journal-paper.vue'
  const props = defineProps<{
    employeeId: string
    name: string
    date: string
    holiday?: string
    leaves?: Entry[]
    issues?: string[]
  }>()
  const shown = defineModel<boolean>({ required: true })
  const info = ref<DayRecord>(),
    error = ref(''),
    busy = ref(false),
    retry = ref(0)
  const cards = computed(() =>
    (['in', 'out'] as const).map((action) => {
      const p = info.value?.punches.find((p) => p.action === action)
      return { action, at: p?.at, point: p?.point, method: p?.method, note: p?.note }
    })
  )
  const methods: Record<string, string> = { ...methodNames, manual: '人工補登', correction:'核定補卡' }
  const states = { approved: '已核准', pending: '待審核', rejected: '已駁回', withdrawn: '已撤銷' }
  watch(
    () => [shown.value, props.employeeId, props.date, retry.value],
    async (_, __, cleanup) => {
      let active = true
      cleanup(() => {
        active = false
      })
      info.value = undefined
      error.value = ''
      if (!shown.value) return
      busy.value = true
      try {
        const r = await api.day(props.employeeId, props.date)
        if (active) info.value = r
      } catch (e) {
        if (active) error.value = (e as Error).message
      } finally {
        if (active) busy.value = false
      }
    },
    { immediate: true }
  )
</script>
<template>
  <el-dialog v-model="shown" title="當日出勤明細" width="min(700px,94vw)" destroy-on-close
    ><div v-loading="busy" class="day"
      ><header
        ><strong>{{ name }}</strong> · {{ employeeId }} · {{ date }}</header
      >
      <el-tag v-if="holiday" type="warning">當日休假 · {{ holiday }}</el-tag>
      <el-alert
        v-if="issues?.length"
        title="打卡異常"
        type="error"
        :description="issues.join('、')"
        :closable="false"
        show-icon
      />
      <section v-if="leaves?.length"
        ><h3>當日請假</h3
        ><div v-for="r in leaves" :key="r.id" class="leave-record">
          <strong>{{ r.leaveName }}</strong
          ><span>{{ states[r.status] }}</span>
          <p>{{ r.minutes }} 分鐘 · {{ r.reason || '未填事由' }}</p>
        </div></section
      >
      <el-alert v-if="error" type="error" :title="error" :closable="false"
        ><el-button link @click="retry++">重試</el-button></el-alert
      >
      <template v-if="info"
        ><section
          ><h3>當日打卡</h3
          ><el-table :data="cards" border
            ><el-table-column label="打卡時間" min-width="140"
              ><template #default="{ row }">{{
                row.at
                  ? new Date(row.at).toLocaleString('zh-TW', {
                      timeZone: 'Asia/Taipei',
                      hour12: false
                    })
                  : '—'
              }}</template></el-table-column
            ><el-table-column label="打卡類型" width="90"
              ><template #default="{ row }">{{
                row.action === 'in' ? '上班打卡' : '下班打卡'
              }}</template></el-table-column
            ><el-table-column label="打卡地點" min-width="110"
              ><template #default="{ row }">{{ row.point || '—' }}</template></el-table-column
            ><el-table-column label="打卡來源" width="85"
              ><template #default="{ row }">{{
                methods[row.method] || '—'
              }}</template></el-table-column
            ><el-table-column label="備註" min-width="100"
              ><template #default="{ row }">{{ row.note || '—' }}</template></el-table-column
            ></el-table
          ></section
        >
        <template v-if="info.punches.some((p) => p.action === 'out')"
          ><JournalPaper v-if="info.journal" v-bind="info.journal" :name="name" /><p v-else
            >已打下班卡，當日工作日誌尚未提交。</p
          ></template
        ></template
      ></div
    ><template #footer><el-button @click="shown = false">關閉</el-button></template></el-dialog
  >
</template>
<style scoped>
  .day {
    min-height: 120px;
  }
  .leave-record {
    border-left: 3px solid var(--el-color-primary-light-5);
    background: var(--el-fill-color-lighter);
    padding: 8px 12px;
    margin-block: 6px;
    overflow-wrap: anywhere;
  }
  .leave-record span {
    margin-left: 12px;
    color: var(--el-text-color-secondary);
  }
  .day header {
    color: var(--el-text-color-secondary);
  }
  .day header strong {
    color: var(--el-text-color-primary);
  }
  .day section {
    margin: 20px 0;
  }
  .day h3 {
    font-size: 15px;
    margin: 0 0 10px;
  }
  .day p {
    margin: 6px 0;
  }
</style>
