<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { ElMessage } from 'element-plus'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import HrPageHeader from '../modules/hr-page-header.vue'
  import { useHrWorkspace } from '../composables/useHrWorkspace'
  import { useHrStore } from '@/store/modules/hr'
  import { submitScheduleRequest } from '@/api/hr/proto11'
  import { restDaySummary } from '@/api/hr/attendance-contract'
  import { resolveGroup } from '@/api/hr/groups'

  defineOptions({ name: 'HrSchedule' })
  const {
    s,
    scheduleCandidates,
    view,
    person,
    scheduleOptions,
    run,
    shiftDraft,
    addShift,
    removeShift,
    publish
  } = useHrWorkspace()
  const store = useHrStore()
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  const nextMonthDate = new Date(`${today.slice(0, 7)}-01T00:00:00Z`)
  nextMonthDate.setUTCMonth(nextMonthDate.getUTCMonth() + 1)
  const request = reactive({
    employeeId: 'A0012',
    month: nextMonthDate.toISOString().slice(0, 7),
    reason: ''
  })
  const requestDates = ref<string[]>([])
  watch(
    () => [request.month, request.employeeId],
    () => {
      requestDates.value = []
    }
  )
  const monthDays = computed(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(request.month)) return []
    const [year, month] = request.month.split('-').map(Number)
    const count = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return Array.from(
      { length: count },
      (_, index) => `${request.month}-${String(index + 1).padStart(2, '0')}`
    )
  })
  const restEmployees = computed(() =>
    store.state.employees.filter((employee) => {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(request.month)) return false
      const group = resolveGroup(store.state, employee.id, `${request.month}-15`)
      return (
        employee.status === '在職' && group?.workMode === 'scheduled' && group.allowRestDaySchedule
      )
    })
  )
  const restSummary = computed(() => {
    try {
      return restDaySummary(store.state, request.employeeId, request.month)
    } catch {
      return { required: 0, approved: 0, pending: 0, remaining: 0 }
    }
  })
  function toggleRestDay(date: string) {
    requestDates.value = requestDates.value.includes(date)
      ? requestDates.value.filter((item) => item !== date)
      : [...requestDates.value, date]
  }
  function submitRequest() {
    try {
      const days = requestDates.value.map((date) => ({ date, kind: 'rest' as const }))
      submitScheduleRequest(
        store.state,
        {
          id: crypto.randomUUID(),
          employeeId: request.employeeId,
          month: request.month,
          requestType: 'rest',
          days,
          reason: request.reason,
          status: '待審核',
          opinion: '',
          decidedAt: ''
        },
        today
      )
      request.reason = ''
      requestDates.value = []
      ElMessage.success('下月排休申請已送出；不會扣除特休，審核前不會形成正式休息安排')
    } catch (error) {
      ElMessage.error((error as Error).message)
    }
  }
</script>
<template>
  <div class="hr-page">
    <HrPageHeader :title="view"></HrPageHeader>
    <HrAccessBoundary>
      <ElCard class="panel"
        ><div class="panel-title"
          ><div><h2>排班草稿</h2><p>只允許安排個人設定中的可選值班；同人同日限一班。</p></div
          ><el-button type="primary" @click="run(() => publish(), '班表已發布並建立通知紀錄')"
            >發布班表</el-button
          ></div
        ><el-form class="schedule-form" label-position="top"
          ><el-form-item label="人員"
            ><el-select v-model="shiftDraft.employee" style="width: 170px"
              ><el-option
                :key="e.id"
                v-for="e in scheduleCandidates"
                :value="e.id"
                :label="e.name" /></el-select></el-form-item
          ><el-form-item label="日期"
            ><el-date-picker
              v-model="shiftDraft.date"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              aria-label="班表草稿日期" /></el-form-item
          ><el-form-item label="值班"
            ><el-select v-model="shiftDraft.shift" style="width: 190px"
              ><el-option
                :key="x.id"
                v-for="x in scheduleOptions"
                :value="x.id"
                :label="x.name" /></el-select></el-form-item
          ><el-form-item label=" "
            ><el-button @click="addShift">加入草稿</el-button></el-form-item
          ></el-form
        ><ArtTable
          height="auto"
          :show-table-header="false"
          :data="s.schedule"
          empty-text="尚未排班，請選擇具資格的人員並加入草稿"
          ><el-table-column label="人員"
            ><template #default="{ row }">{{ person(row.employee) }}</template></el-table-column
          ><el-table-column prop="date" label="工作日" /><el-table-column
            prop="name"
            label="值班快照"
          /><el-table-column prop="status" label="狀態" /><el-table-column label="操作"
            ><template #default="{ row, $index }"
              ><el-button
                link
                :disabled="row.status === '已發布'"
                @click="run(() => removeShift($index), '移除班表草稿')"
                >移除草稿</el-button
              ></template
            ></el-table-column
          ></ArtTable
        ></ElCard
      >
      <ElCard class="panel mt-5">
        <div class="panel-title"
          ><div
            ><h2>員工下月逐日排休</h2><p>排休是安排休息日，不是選上班班別，也不扣除特休。</p></div
          ></div
        >
        <el-form class="schedule-form rest-request-form" label-position="top"
          ><el-form-item label="員工"
            ><el-select v-model="request.employeeId" style="width: 160px"
              ><el-option
                v-for="employee in restEmployees"
                :key="employee.id"
                :label="employee.name"
                :value="employee.id" /></el-select></el-form-item
          ><el-form-item label="申請月份"
            ><el-date-picker
              v-model="request.month"
              type="month"
              format="YYYY年MM月"
              value-format="YYYY-MM"
              :clearable="false"
              aria-label="排休申請月份" /></el-form-item
          ><el-form-item label="申請原因"><el-input v-model="request.reason" /></el-form-item
          ><el-form-item label=" "
            ><el-button type="primary" @click="submitRequest">送出申請</el-button></el-form-item
          ></el-form
        >
        <el-alert
          :title="`本月應休 ${restSummary.required} 日／已核准 ${restSummary.approved} 日／待審 ${restSummary.pending} 日／尚缺 ${restSummary.remaining} 日；國定假日計數方式為待確認草案。`"
          type="info"
          :closable="false"
          class="mb-4"
        />
        <div class="rest-calendar" role="group" aria-label="逐日選擇排休日期">
          <button
            v-for="date in monthDays"
            :key="date"
            type="button"
            :class="{ selected: requestDates.includes(date) }"
            @click="toggleRestDay(date)"
            ><small>{{ date.slice(5, 7) }}月</small><b>{{ Number(date.slice(8)) }}</b
            ><span>{{ requestDates.includes(date) ? '已選排休' : '可選' }}</span></button
          >
        </div>
      </ElCard>
    </HrAccessBoundary>
  </div>
</template>
<style lang="scss" scoped>
  @use '../style';
  .schedule-form {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0 16px;
    align-items: end;
  }
  .schedule-form :deep(.el-form-item) {
    min-width: 0;
    margin-right: 0;
  }
  .schedule-form :deep(.el-form-item__content),
  .schedule-form :deep(.el-select),
  .schedule-form :deep(.el-input),
  .schedule-form :deep(.el-date-editor) {
    min-width: 0;
    width: 100% !important;
  }
  .schedule-form :deep(.el-button) {
    width: 100%;
  }
  .rest-calendar {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 8px;
  }
  .rest-calendar button {
    min-height: 84px;
    padding: 10px;
    border: 1px solid #dfe5ef;
    border-radius: 10px;
    background: var(--art-main-bg-color);
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .rest-calendar button.selected {
    border-color: var(--el-color-primary);
    background: var(--el-color-primary-light-9);
  }
  .rest-calendar b,
  .rest-calendar span {
    display: block;
    margin-top: 4px;
  }
  @media (max-width: 1100px) {
    .schedule-form {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (max-width: 680px) {
    .schedule-form {
      grid-template-columns: 1fr;
    }
    .rest-calendar {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  }
  @media (max-width: 420px) {
    .rest-calendar {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
</style>
