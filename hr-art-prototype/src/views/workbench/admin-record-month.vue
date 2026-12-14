<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useMediaQuery } from '@vueuse/core'
  import { categories, methodNames, today } from '@/api/hr/attendance-settings'
  import type { MonthPerson } from './admin-record-month'

  const props = defineProps<{
    month: string
    punch: boolean
    individual: boolean
    summary: boolean
    rows: MonthPerson[]
    busy: boolean
  }>()
  const compact = useMediaQuery('(max-width: 1440px)')
  const small = useMediaQuery('(max-width: 760px)')
  const states = { pending: '待審核', approved: '通過', rejected: '不通過', withdrawn: '已撤銷' }
  const methods: Record<string, string> = {
    ...methodNames,
    manual: '人工補登',
    correction: '核定補卡'
  }
  const weekdays = [...'日一二三四五六']
  const currentDate = today()
  const firstWeekday = computed(() => new Date(props.month + '-01T00:00:00').getDay())
  const days = computed(() => {
    const [year, month] = props.month.split('-').map(Number)
    return Array.from({ length: new Date(year, month, 0).getDate() }, (_, i) => ({
      date: props.month + '-' + String(i + 1).padStart(2, '0'),
      label: i + 1 + ' 週' + weekdays[(firstWeekday.value + i) % 7],
      weekend: [0, 6].includes((firstWeekday.value + i) % 7)
    }))
  })
  function duration(minutes: number) {
    const h = Math.floor(minutes / 60),
      m = minutes % 60
    return [h ? h + ' 小時' : '', m ? m + ' 分' : ''].filter(Boolean).join(' ') || '0 小時'
  }
  const time = (n: number) =>
    (n >= 1440 ? '次日 ' : '') +
    String(Math.floor(n / 60) % 24).padStart(2, '0') +
    ':' +
    String(n % 60).padStart(2, '0')
  const rows = computed(() =>
    props.rows.map((person) => {
      const totals = new Map<string, { approved: number; pending: number }>()
      let annual = 0
      for (const l of person.leaves) {
        if (l.status !== 'approved' && l.status !== 'pending') continue
        if (l.status === 'approved' && l.category === 'annual') annual += l.minutes
        const key =
          l.category && l.category !== 'custom' && Object.hasOwn(categories, l.category)
            ? categories[l.category as keyof typeof categories]
            : l.name
        const value = totals.get(key) ?? { approved: 0, pending: 0 }
        value[l.status] += l.minutes
        totals.set(key, value)
      }
      const cells = Object.fromEntries(
        days.value.map(({ date }) => {
          const holiday = person.holidays[date]
          const leave = person.leaves.filter((l) => l.date === date)
          const issues = person.punchDays[date]
          let text = '',
            status = '',
            extra = 0
          if (props.punch) {
            if (issues?.length) {
              text = '異常'
              status = 'anomaly'
            } else if (issues) {
              text = '正常'
              status = 'normal'
            } else if (person.punches.some((p) => p.date === date)) {
              text = '待核對'
              status = 'holiday'
            } else if (leave.some((l) => l.status === 'approved')) {
              text = '請假'
              status = 'approved'
            }
          } else if (leave.length) {
            const first =
              leave.find((l) => l.status === 'pending') ??
              leave.find((l) => l.status === 'approved') ??
              leave[0]
            text = first.name.replace(/^【[^】]+】\s*/, '') || first.name
            status = first.status
            extra = leave.length - 1
          }
          const description = [
            date,
            holiday,
            props.punch ? text : '',
            ...leave.map((l) => l.name + '（' + states[l.status] + '）')
          ]
            .filter(Boolean)
            .join(' · ')
          return [date, { text, status, extra, holiday, description }]
        })
      )
      return {
        ...person,
        totals,
        cells,
        annual,
        manual: person.punches.filter((p) => p.method === 'manual' || p.method === 'correction')
          .length
      }
    })
  )
  const single = computed(() => (props.individual ? rows.value[0] : undefined))
  const kinds = computed(() =>
    Array.from(
      new Set([
        '普通事假',
        '普通病假',
        '特休',
        ...rows.value.flatMap((p) => Array.from(p.totals.keys()))
      ])
    )
  )
  const selected = ref<{ person: MonthPerson; date: string }>()
  const open = ref(false)
  function showDay(person: MonthPerson, date: string) {
    selected.value = { person, date }
    open.value = true
  }
  watch(
    () => props.rows,
    () => {
      open.value = false
      selected.value = undefined
    }
  )
  const dayLeaves = computed(
    () => selected.value?.person.leaves.filter((l) => l.date === selected.value?.date) ?? []
  )
  const cards = computed(() =>
    ['in', 'out'].flatMap((action) => {
      const matches =
        selected.value?.person.punches.filter(
          (p) => p.date === selected.value?.date && p.action === action
        ) ?? []
      const label = action === 'in' ? '上班打卡' : '下班打卡'
      return matches.length
        ? matches.map((p) => ({
            label,
            at: p.at,
            point: p.point,
            method: methods[p.method] ?? p.method,
            note: p.note
          }))
        : [{ label, at: '—', point: null, method: '—', note: null }]
    })
  )
</script>

<template>
  <el-alert
    v-if="rows.some((p) => p.calendarUnavailable)"
    type="warning"
    :closable="false"
    title="部分值班制度缺少行事曆，假日與異常判定可能不完整"
  />
  <div v-if="!summary && (single || !punch)" class="month-summary">
    <div v-if="single && punch" class="totals">
      <span
        >遲到 <strong>{{ duration(single.lateMinutes) }}</strong></span
      >
      <span
        >補卡 <strong>{{ single.manual }} 次</strong></span
      >
      <span
        >特休 <strong>{{ duration(single.annual) }}</strong></span
      >
    </div>
    <div v-if="!punch" class="legend" aria-label="請假審核狀態">
      <span v-for="(text, key) in states" :key="key" :class="key">{{ text }}</span>
    </div>
  </div>
  <div
    v-if="single && !summary"
    class="calendar"
    v-loading="busy"
    :aria-label="punch ? '個人打卡月曆' : '個人請假月曆'"
  >
    <span v-for="w in weekdays" :key="w" class="weekday">{{ w }}</span>
    <button
      v-for="(day, index) in days"
      :key="day.date"
      type="button"
      :class="['day-cell', { weekend: day.weekend, today: day.date === currentDate }]"
      :style="index === 0 ? { gridColumnStart: firstWeekday + 1 } : undefined"
      :aria-label="single.cells[day.date].description + ' 明細'"
      :title="single.cells[day.date].description"
      @click="showDay(single, day.date)"
    >
      <span class="day-number"
        >{{ index + 1
        }}<small v-if="single.cells[day.date].holiday" class="holiday">假</small></span
      >
      <span
        v-if="single.cells[day.date].text"
        class="status-label"
        :class="single.cells[day.date].status"
      >
        <span>{{ single.cells[day.date].text }}</span>
        <b v-if="single.cells[day.date].extra">+{{ single.cells[day.date].extra }}</b>
      </span>
    </button>
  </div>
  <ArtTable
    v-else
    :key="summary ? 'hours' : month"
    height="auto"
    :data="rows"
    :loading="busy"
    row-key="employeeId"
    border
    scrollbar-always-on
    empty-text="本月沒有符合條件的人員"
  >
    <template v-if="!individual">
      <el-table-column
        fixed
        label="姓名"
        prop="employeeName"
        :width="compact ? 132 : 110"
        show-overflow-tooltip
      >
        <template #default="{ row }"
          >{{ row.employeeName }}
          <small
            v-if="compact"
            class="meta"
            :title="[row.nickname, row.department].filter(Boolean).join(' ／ ')"
            >{{ row.employeeNo }}</small
          >
        </template>
      </el-table-column>
      <el-table-column
        v-if="!compact"
        label="暱稱"
        prop="nickname"
        width="100"
        show-overflow-tooltip
      />
      <el-table-column
        v-if="!compact"
        label="工號"
        prop="employeeNo"
        width="142"
        show-overflow-tooltip
      />
      <el-table-column
        v-if="!compact"
        label="部門"
        prop="department"
        width="136"
        show-overflow-tooltip
      />
    </template>
    <template v-if="summary">
      <el-table-column v-for="k in kinds" :key="k" :label="k" min-width="158" show-overflow-tooltip>
        <template #default="{ row }">
          <span v-if="!row.totals.has(k)">—</span>
          <div v-if="row.totals.get(k)?.pending" class="pending"
            >待審核 {{ duration(row.totals.get(k).pending) }}</div
          >
          <div v-if="row.totals.get(k)?.approved" class="approved"
            >通過 {{ duration(row.totals.get(k).approved) }}</div
          >
        </template>
      </el-table-column>
    </template>
    <template v-else>
      <el-table-column v-if="punch && small" label="本月出勤" width="150">
        <template #default="{ row }">
          <div>遲到 {{ duration(row.lateMinutes) }}</div>
          <div>補卡 {{ row.manual }} 次</div>
          <div>年假 {{ duration(row.annual) }}</div>
        </template>
      </el-table-column>
      <template v-else-if="punch">
        <el-table-column label="遲到時數" width="120"
          ><template #default="{ row }">{{ duration(row.lateMinutes) }}</template></el-table-column
        >
        <el-table-column label="補卡次數" prop="manual" width="92" />
        <el-table-column label="年假時數" width="110"
          ><template #default="{ row }">{{ duration(row.annual) }}</template></el-table-column
        >
      </template>
      <el-table-column v-else label="本月假別時數" :width="small ? 150 : 210">
        <template #default="{ row }">
          <span v-if="!row.totals.size">—</span>
          <div v-for="[name, value] in row.totals" :key="name">
            {{ name }}
            <span v-if="value.pending" class="pending">待審 {{ duration(value.pending) }}</span>
            <span v-if="value.approved" class="approved">通過 {{ duration(value.approved) }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column
        v-for="day in days"
        :key="day.date"
        :label="day.label"
        :width="punch ? 92 : 126"
        align="center"
      >
        <template #default="{ row }">
          <button
            type="button"
            class="day-cell"
            :aria-label="row.employeeName + ' ' + row.cells[day.date].description + ' 明細'"
            :title="row.cells[day.date].description"
            @click="showDay(row, day.date)"
          >
            <span v-if="row.cells[day.date].holiday" class="holiday">假</span>
            <span
              v-if="row.cells[day.date].text"
              class="status-label"
              :class="row.cells[day.date].status"
            >
              <span>{{ row.cells[day.date].text }}</span
              ><b v-if="row.cells[day.date].extra">+{{ row.cells[day.date].extra }}</b>
            </span>
            <span v-else-if="!row.cells[day.date].holiday">—</span>
          </button>
        </template>
      </el-table-column>
    </template>
  </ArtTable>
  <el-dialog
    v-if="selected"
    v-model="open"
    width="min(740px,94vw)"
    append-to-body
    :title="selected.person.employeeName + ' · ' + selected.date"
    destroy-on-close
  >
    <div class="day-detail">
      <strong v-if="selected.person.holidays[selected.date]">{{
        selected.person.holidays[selected.date]
      }}</strong>
      <el-alert
        v-if="selected.person.punchDays[selected.date]?.length"
        type="error"
        :closable="false"
        :title="selected.person.punchDays[selected.date]?.join('、')"
      />
      <ArtTable v-if="punch" height="auto" :data="cards" border scrollbar-always-on>
        <el-table-column label="打卡類型" prop="label" width="100" />
        <el-table-column label="打卡時間" min-width="166"
          ><template #default="{ row }">{{ row.at || '—' }}</template></el-table-column
        >
        <el-table-column
          v-for="col in [
            { key: 'point', name: '打卡地點' },
            { key: 'method', name: '打卡來源' },
            { key: 'note', name: '備註' }
          ]"
          :key="col.key"
          :label="col.name"
          min-width="110"
          ><template #default="{ row }">{{ row[col.key] || '—' }}</template></el-table-column
        >
      </ArtTable>
      <p v-if="!punch && !dayLeaves.length">當日沒有符合條件的請假紀錄</p>
      <div v-for="(item, i) in dayLeaves" :key="i">
        <strong>{{ item.name }}</strong
        >　{{ time(item.startMin) }}–{{ time(item.endMin) }}　{{ duration(item.minutes) }}　
        <span :class="item.status">{{ states[item.status] }}</span>
      </div>
    </div>
    <template #footer><el-button @click="open = false">關閉</el-button></template>
  </el-dialog>
</template>

<style scoped>
  .meta {
    display: block;
    color: var(--el-text-color-secondary);
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .month-summary,
  .totals,
  .status-label {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 20px;
  }
  .month-summary {
    margin-bottom: 12px;
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }
  .totals strong {
    font-weight: 500;
    color: var(--el-text-color-primary);
    margin-left: 4px;
  }
  .calendar {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 1px;
    padding: 1px;
    border-radius: 8px;
    overflow: hidden;
    background: var(--el-border-color-lighter);
  }
  .weekday {
    background: var(--el-fill-color-light);
    color: var(--el-text-color-regular);
    text-align: center;
    font-size: 13px;
    padding: 8px 0;
  }
  .calendar .day-cell {
    flex-direction: column;
    padding: 6px 10px;
    height: 66px;
    align-items: flex-start;
    justify-content: flex-start;
    gap: 3px;
    background: var(--el-bg-color);
  }
  .calendar .weekend {
    background: var(--el-fill-color-lighter);
  }
  .day-number {
    display: flex;
    justify-content: space-between;
    align-items: center;
    width: 100%;
    color: var(--el-text-color-regular);
    font-size: 13px;
    line-height: 21px;
  }
  .calendar .today {
    box-shadow: inset 0 0 0 1px var(--el-color-primary);
  }
  .today .day-number {
    color: var(--el-color-primary);
    font-weight: 600;
  }
  .day-cell .status-label {
    max-width: 100%;
    flex-wrap: nowrap;
    gap: 3px;
    font-size: 13px;
    line-height: 21px;
    font-weight: 500;
  }
  .status-label b {
    font-size: 11px;
    font-weight: 500;
  }
  .day-cell .anomaly {
    padding: 0 6px;
    background: var(--el-color-danger-light-9);
    border-radius: 4px;
  }
  .day-cell:focus-visible {
    outline: 2px solid var(--el-color-primary);
    outline-offset: -2px;
  }
  .calendar .day-cell:hover {
    background: var(--el-color-primary-light-9);
  }
  @media (max-width: 650px) {
    .calendar .day-cell {
      padding: 5px 2px;
      height: 59px;
      align-items: center;
    }
    .day-number {
      justify-content: center;
    }
    .day-cell .status-label {
      font-size: 12px;
      gap: 0;
    }
    .day-cell .anomaly {
      padding: 0 2px;
    }
    .totals {
      gap: 5px 12px;
    }
  }
  .legend {
    margin-left: auto;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 14px;
    font-size: 13px;
  }
  .legend span::before {
    content: '';
    display: inline-block;
    width: 7px;
    height: 7px;
    margin-right: 5px;
    border-radius: 50%;
    background: currentColor;
  }
  .day-cell {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    min-height: 32px;
    cursor: pointer;
    color: var(--el-text-color-placeholder);
  }
  .day-cell span {
    white-space: nowrap;
    text-overflow: ellipsis;
    overflow: hidden;
  }
  .day-cell:hover {
    background: var(--el-fill-color-light);
  }
  .day-cell .anomaly {
    flex-shrink: 0;
    font-weight: 600;
  }
  .day-detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
  .anomaly,
  .rejected {
    color: var(--el-color-danger);
  }
  .pending {
    color: var(--el-color-primary);
  }
  .normal,
  .approved {
    color: var(--el-color-success);
  }
  .withdrawn {
    color: var(--el-text-color-secondary);
  }
  .holiday {
    color: var(--el-color-warning);
  }
</style>
