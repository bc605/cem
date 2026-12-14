<script setup lang="ts">
  import { useRoute } from 'vue-router'
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, ref, watch } from 'vue'
  import {
    attendanceApi as api,
    today,
    methodNames,
    categories,
    type Entry,
    type PunchRow,
    type RosterPerson
  } from '@/api/hr/attendance-settings'
  import RecordToolbar from '../modules/record-toolbar.vue'
  import ReviewActions from './backend-review.vue'
  import RecordEntryDialog from './record-entry-dialog.vue'
  import RecordDayDialog from './record-day-dialog.vue'
  const viewed = ref(false),
    selected = ref<{ id: string; name: string; date: string }>()
  function showDay(id: string, name: string, date: string) {
    selected.value = { id, name, date }
    viewed.value = true
  }
  function selectRow(row: Entry | PunchRow) {
    showDay(row.employeeId, row.employeeName, row.date)
  }
  const props = defineProps<{ mode: 'punch' | 'leave'; employeeId?: string }>()
  const punch = props.mode === 'punch'
  const month = ref(today().slice(0, 7)),
    keyword = ref(''),
    reviewed = ref(false),
    tab = ref(punch ? 'overview' : 'detail'),
    opened = ref(false),
    busy = ref(false),
    error = ref('')
  const people = ref<RosterPerson[]>([]),
    entries = ref<Entry[]>([]),
    punches = ref<PunchRow[]>([])
  const route=useRoute()
  watch(()=>route.query.month,m=>{ if(!props.employeeId && typeof m==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)) month.value=m },{immediate:true})
  let sequence = 0
  async function load() {
    const current = ++sequence
    busy.value = true
    error.value = ''
    try {
      const [persons, leave, clocks] = await Promise.all([
        api.roster(month.value, props.employeeId),
        api.monthlyEntries(month.value, props.employeeId),
        punch ? api.punches(month.value, props.employeeId) : Promise.resolve([])
      ])
      if (current === sequence) {
        people.value = persons
        entries.value = leave
        punches.value = clocks
      }
    } catch (e) {
      if (current === sequence) {
        error.value = (e as Error).message
        people.value = []
        entries.value = []
        punches.value = []
      }
    } finally {
      if (current === sequence) busy.value = false
    }
  }
  watch([month, () => props.employeeId], load, { immediate: true })
  function saved(value: string) {
    if (month.value === value) load()
    else month.value = value
  }
  const states = { approved: '已核准', rejected: '已駁回', pending: '待審核', withdrawn: '已撤銷' }
  const methods = { ...methodNames, manual: '人工補登', correction:'核定補卡' }
  const names = computed(() => new Map(people.value.map((p) => [p.id, p])))
  function matches(id: string, name: string) {
    const k = keyword.value.trim().toLocaleLowerCase()
    return [id, name, names.value.get(id)?.nickname ?? ''].some((s) =>
      s.toLocaleLowerCase().includes(k)
    )
  }
  const leaveRows = computed(() =>
    entries.value.filter(
      (r) => matches(r.employeeId, r.employeeName) && (reviewed.value || r.status === 'pending')
    )
  )
  const clockRows = computed(() =>
    punches.value.filter((r) => matches(r.employeeId, r.employeeName))
  )
  function bucket(r: Entry) {
    return r.leaveCategory === 'custom'
      ? r.leaveName
      : (categories[r.leaveCategory as keyof typeof categories] ?? r.leaveName)
  }
  function duration(minutes: number) {
    const hours = Math.floor(minutes / 60),
      rest = minutes % 60
    return (
      [hours ? hours + ' 小時' : '', rest ? rest + ' 分' : ''].filter(Boolean).join(' ') || '0 小時'
    )
  }
  const totals = computed(() => {
    const data = new Map<string, Map<string, { approved: number; pending: number }>>()
    for (const r of leaveRows.value) {
      if (r.status !== 'pending' && r.status !== 'approved') continue
      const person =
        data.get(r.employeeId) ?? new Map<string, { approved: number; pending: number }>()
      const label = bucket(r),
        sum = person.get(label) ?? { approved: 0, pending: 0 }
      sum[r.status] += r.minutes
      person.set(label, sum)
      data.set(r.employeeId, person)
    }
    return data
  })
  const kinds = computed(() => [
    ...new Set([
      categories.personal,
      categories.sick,
      categories.annual,
      ...leaveRows.value.map(bucket)
    ])
  ])
  const summaryPeople = computed(() => people.value.filter((p) => matches(p.id, p.name)))
  function summary(id: string) {
    return (
      Array.from(
        totals.value.get(id) ?? [],
        ([label, v]) =>
          label +
          '：' +
          [
            v.approved ? '已核准 ' + duration(v.approved) : '',
            v.pending ? '待審 ' + duration(v.pending) : ''
          ]
            .filter(Boolean)
            .join('／')
      ).join('、') || '—'
    )
  }
  const dayLeaves = computed(() =>
    entries.value.filter(
      (r) => r.employeeId === selected.value?.id && r.date === selected.value?.date
    )
  )
  const days = computed(() => {
    const [y, m] = month.value.split('-').map(Number)
    return Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => ({
      date: month.value + '-' + String(i + 1).padStart(2, '0'),
      label: i + 1 + ' 週' + '日一二三四五六'[new Date(y, m - 1, i + 1).getDay()]
    }))
  })
  const fromMinutes = (n: number) =>
    (n >= 1440 ? '次日 ' : '') +
    String(Math.floor(n / 60) % 24).padStart(2, '0') +
    ':' +
    String(n % 60).padStart(2, '0')
  const overview = computed(() => {
    type Cell = { text: string; status: string }
    const daily = new Map<string, Map<string, Cell[]>>()
    const manual = new Map<string, number>()
    function add(id: string, date: string, cell: Cell) {
      const cells = daily.get(id) ?? new Map<string, Cell[]>()
      cells.set(date, [...(cells.get(date) ?? []), cell])
      daily.set(id, cells)
    }
    for (const person of people.value) {
      for (const [date, name] of Object.entries(person.holidays)) {
        add(person.id, date, { text: name, status: 'holiday' })
      }
    }
    if (punch) {
      for (const entry of entries.value) {
        if (entry.status === 'approved' || entry.status === 'pending')
          add(entry.employeeId, entry.date, { text: entry.leaveName, status: entry.status })
      }
      for (const person of people.value)
        for (const [date, issues] of Object.entries(person.punchDays)) {
          add(person.id, date, {
            text: issues.length ? '異常' : '正常',
            status: issues.length ? 'anomaly' : 'normal'
          })
        }
      for (const r of clockRows.value)
        if (r.method === 'manual' || r.method === 'correction') manual.set(r.employeeId, (manual.get(r.employeeId) ?? 0) + 1)
    } else {
      for (const r of leaveRows.value)
        add(r.employeeId, r.date, { text: r.leaveName, status: r.status })
    }
    return people.value
      .filter((p) => matches(p.id, p.name) && (punch || daily.has(p.id)))
      .map((p) => ({ ...p, manual: manual.get(p.id) ?? 0, cells: daily.get(p.id) }))
  })
  const anomalies = computed(() =>
    overview.value.flatMap((p) =>
      Array.from(p.cells ?? [])
        .filter(([, cells]) => cells.some((c) => c.status === 'anomaly'))
        .map(([date]) => ({ id: p.id, name: p.name, date }))
    )
  )
  function nextAnomaly() {
    const list = anomalies.value
    if (!list.length) return
    const current = list.findIndex(
      (a) => a.id === selected.value?.id && a.date === selected.value?.date
    )
    const next = list[(current + 1) % list.length]
    showDay(next.id, next.name, next.date)
  }
  function cellLabel(cell: { text: string; status: string }) {
    const state = states[cell.status as Entry['status']]
    return state ? cell.text + '（' + state + '）' : cell.text
  }
  function dayLabel(name: string, date: string, cells?: { text: string; status: string }[]) {
    const summary = cells
      ?.map(cellLabel)
      .join('、')
    return [name, date, summary || '無紀錄', '查看明細'].join(' ')
  }
  function exportRows() {
    let header: string[], records: (string | number)[][]
    if (tab.value === 'summary') {
      header = [
        '姓名',
        '暱稱',
        '工號',
        ...kinds.value.flatMap((k) =>
          reviewed.value ? [k + '待審（分鐘）', k + '已核准（分鐘）'] : [k + '待審（分鐘）']
        )
      ]
      records = summaryPeople.value.map((p) => [
        p.name,
        p.nickname,
        p.id,
        ...kinds.value.flatMap((k) => {
          const sum = totals.value.get(p.id)?.get(k)
          return reviewed.value ? [sum?.pending ?? 0, sum?.approved ?? 0] : [sum?.pending ?? 0]
        })
      ])
    } else if (tab.value === 'overview') {
      header = [
        '姓名',
        '暱稱',
        '工號',
        ...(punch ? ['人工補卡次數', '遲到時數', '本月年假時數'] : ['本月假別時數']),
        ...days.value.map((d) => d.date)
      ]
      records = overview.value.map((p) => [
        p.name,
        p.nickname,
        p.id,
        ...(punch
          ? [p.manual, Number((p.lateMinutes / 60).toFixed(4)), p.annualMinutes / 60]
          : [summary(p.id)]),
        ...days.value.map(
          (d) =>
            p.cells
              ?.get(d.date)
              ?.map(cellLabel)
              .join(' / ') ?? ''
        )
      ])
    } else if (punch) {
      header = [
        '姓名',
        '暱稱',
        '工號',
        '工作日',
        '卡別',
        '打卡時間（台灣）',
        '打卡方式',
        '打卡點',
        '值班制度'
      ]
      records = clockRows.value.map((r) => [
        r.employeeName,
        names.value.get(r.employeeId)?.nickname ?? '',
        r.employeeId,
        r.date,
        r.action === 'in' ? '上班' : '下班',
        new Date(r.at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }),
        methods[r.method],
        r.point,
        r.duty
      ])
    } else {
      header = ['姓名', '暱稱', '工號', '工作日', '假別', '起時', '迄時', '分鐘', '事由', '狀態']
      records = leaveRows.value.map((r) => [
        r.employeeName,
        names.value.get(r.employeeId)?.nickname ?? '',
        r.employeeId,
        r.date,
        r.leaveName,
        fromMinutes(r.startMin),
        fromMinutes(r.endMin),
        r.minutes,
        r.reason,
        states[r.status]
      ])
    }
    const escape = (v: string | number) =>
      '"' +
      String(v)
        .replace(/^[=+@\-\t\r]/, (c) => "'" + c)
        .replaceAll('"', '""') +
      '"'
    const blob = new Blob(
      ['\uFEFF', [header, ...records].map((r) => r.map(escape).join(',')).join('\r\n')],
      { type: 'text/csv;charset=utf-8' }
    )
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = (punch ? '打卡' : '請假') + month.value + '.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
</script>
<template>
  <RecordToolbar :embedded="!!employeeId" :title="punch ? '打卡紀錄' : '請假紀錄'">
    <el-input
      v-if="!employeeId"
      v-model="keyword"
      aria-label="人員搜尋"
      placeholder="姓名、暱稱或工號"
      clearable
    />
    <el-date-picker
      v-model="month"
      type="month"
      value-format="YYYY-MM"
      format="YYYY 年 MM 月"
      aria-label="查詢月份"
      :clearable="false"
    />
    <el-checkbox v-if="!punch" v-model="reviewed">包含已審核紀錄</el-checkbox>
    <template #actions>
      <el-button :disabled="busy || !!error" @click="exportRows">匯出</el-button>
      <el-button v-if="punch" :loading="busy" @click="load">同步打卡紀錄</el-button>
      <el-button type="primary" :disabled="busy || !!error" @click="opened = true">{{
        punch ? '新增人工打卡' : '新增請假紀錄'
      }}</el-button>
    </template>
  </RecordToolbar>
  <el-card shadow="never" class="panel" v-loading="busy"
    ><el-alert v-if="error" :title="error" type="error" :closable="false"
      ><el-button link @click="load">重試</el-button></el-alert
    >
    <el-alert v-if="summaryPeople.some(p => p.calendarUnavailable)" type="warning" :closable="false"
      title="部分員工適用的年度行事曆尚未匯入，相關日期的休假與打卡異常待確認。" />
    <div class="calendar-heading">
      <el-tabs v-model="tab"
        ><el-tab-pane name="overview" :label="punch ? '打卡概況' : '請假月曆'" /><el-tab-pane
          name="detail"
          :label="punch ? '打卡明細' : '請假明細'" /><el-tab-pane
          v-if="!punch"
          name="summary"
          label="假別時數"
      /></el-tabs>
      <el-button
        v-if="punch && tab === 'overview' && anomalies.length"
        link
        type="danger"
        @click="nextAnomaly"
        >下一筆異常</el-button
      >
      <div v-if="!punch && tab === 'overview'" class="legend" aria-label="請假審核狀態">
        <span class="pending">待審核</span><span class="approved">通過</span
        ><span class="rejected">不通過</span>
        <span v-if="leaveRows.some((r) => r.status === 'withdrawn')" class="withdrawn">已撤銷</span>
      </div></div
    >
    <HrPagedList v-if="tab === 'overview'" :rows="overview" v-slot="{ pageRows }"><el-table 
      :data="pageRows"
      border
      empty-text="本月無符合條件的人員紀錄"
    >
      <el-table-column fixed prop="name" label="姓名" width="110" /><el-table-column
        prop="nickname"
        label="暱稱"
        width="100"
      /><el-table-column prop="id" label="工號" width="130" /><el-table-column
        prop="department"
        label="部門"
        width="135"
      />
      <el-table-column v-if="punch" label="遲到時數" width="115"
        ><template #default="{ row }">{{ duration(row.lateMinutes) }}</template></el-table-column
      ><el-table-column v-if="punch" prop="manual" label="補卡次數" width="90" /><el-table-column
        v-if="punch"
        label="年假時數"
        width="90"
        ><template #default="{ row }">{{ row.annualMinutes / 60 }}</template></el-table-column
      >
      <el-table-column v-if="!punch" label="本月假別時數" min-width="190"
        ><template #default="{ row }">{{ summary(row.id) }}</template></el-table-column
      >
      <el-table-column v-for="d in days" :key="d.date" :label="d.label" :width="punch ? 182 : 160"
        ><template #default="{ row }"
          ><button
            type="button"
            class="date-cell"
            :title="dayLabel(row.name, d.date, row.cells?.get(d.date))"
            :aria-label="dayLabel(row.name, d.date, row.cells?.get(d.date))"
            @click="showDay(row.id, row.name, d.date)"
            ><span
              v-for="(cell, i) in row.cells?.get(d.date)"
              :key="i"
              :class="cell.status"
              :title="cellLabel(cell)"
              >{{ punch ? cellLabel(cell) : cell.text }}</span
            ><span v-if="!row.cells?.has(d.date)">—</span></button
          ></template
        ></el-table-column
      ></el-table
    ></HrPagedList>
    <HrPagedList v-else-if="tab === 'summary'" :rows="summaryPeople" v-slot="{ pageRows }"><el-table  :data="pageRows" border
      ><el-table-column fixed prop="name" label="姓名" width="110" /><el-table-column
        prop="id"
        label="工號"
        width="130"
      />
      <el-table-column v-for="k in kinds" :key="k" :label="k" min-width="135"
        ><template #default="{ row }"
          ><div v-if="totals.get(row.id)?.get(k)?.pending" class="pending"
            >待審 {{ duration(totals.get(row.id)!.get(k)!.pending) }}</div
          ><span v-if="!totals.get(row.id)?.get(k)" class="secondary">—</span
          ><div v-if="reviewed && totals.get(row.id)?.get(k)?.approved" class="approved"
            >已核准 {{ duration(totals.get(row.id)!.get(k)!.approved) }}</div
          ></template
        ></el-table-column
      ></el-table
    ></HrPagedList>
    <HrPagedList v-else-if="punch" :rows="clockRows" v-slot="{ pageRows }"><el-table 
      @row-click="selectRow"
      :data="pageRows"
      empty-text="本月無符合條件的打卡紀錄"
      ><el-table-column prop="employeeName" label="姓名" /><el-table-column label="暱稱"
        ><template #default="{ row }">{{
          names.get(row.employeeId)?.nickname || '—'
        }}</template></el-table-column
      ><el-table-column prop="employeeId" label="工號" /><el-table-column
        prop="date"
        label="工作日"
        width="115"
      /><el-table-column prop="duty" label="值班制度" /><el-table-column
        prop="point"
        label="打卡點"
      /><el-table-column label="方式"
        ><template #default="{ row }">{{
          methods[row.method as PunchRow['method']]
        }}</template></el-table-column
      ><el-table-column label="打卡時間" min-width="180"
        ><template #default="{ row }"
          >{{ new Date(row.at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) }} ·
          {{ row.action === 'in' ? '上班' : '下班' }}</template
        ></el-table-column
      ></el-table
    ></HrPagedList>
    <HrPagedList v-else :rows="leaveRows" v-slot="{ pageRows }"><el-table 
      :data="pageRows"
      @row-click="selectRow"
      :empty-text="reviewed ? '本月無符合條件的請假紀錄' : '本月無符合條件的待審核假單'"
    >
      <el-table-column v-if="!employeeId" label="員工" min-width="148"
        ><template #default="{ row }">
          <strong>{{ row.employeeName }}</strong
          ><small class="secondary"
            >{{ row.employeeId
            }}<template v-if="names.get(row.employeeId)?.nickname">
              · {{ names.get(row.employeeId)?.nickname }}</template
            ></small
          >
        </template></el-table-column
      >
      <el-table-column prop="leaveName" label="假別" min-width="130" show-overflow-tooltip />
      <el-table-column label="請假時段" min-width="150"
        ><template #default="{ row }">
          {{ row.date
          }}<small class="secondary"
            >{{ fromMinutes(row.startMin) }} – {{ fromMinutes(row.endMin) }}</small
          >
        </template></el-table-column
      >
      <el-table-column label="時數" width="110"
        ><template #default="{ row }">{{ duration(row.minutes) }}</template></el-table-column
      >
      <el-table-column prop="reason" label="事由" min-width="140" show-overflow-tooltip />
      <el-table-column label="審核狀態" width="105"
        ><template #default="{ row }">
          <el-tag
            size="small"
            effect="light"
            :type="
              row.status === 'pending'
                ? 'primary'
                : row.status === 'approved'
                  ? 'success'
                  : row.status === 'rejected'
                    ? 'danger'
                    : 'info'
            "
            >{{ states[row.status as Entry['status']] }}</el-tag
          >
        </template></el-table-column
      >
      <el-table-column label="操作" min-width="218"
        ><template #default="{ row }">
          <div class="review-actions" @click.stop
            ><el-button link type="primary" @click="selectRow(row)">查看</el-button
            ><ReviewActions :row="row" @changed="load"
          /></div> </template
      ></el-table-column>
    </el-table></HrPagedList> </el-card
  ><RecordDayDialog
    v-if="selected"
    v-model="viewed"
    :employee-id="selected.id"
    :name="selected.name"
    :date="selected.date"
    :holiday="names.get(selected.id)?.holidays[selected.date]"
    :leaves="dayLeaves"
    :issues="names.get(selected.id)?.punchDays[selected.date]"
  /><RecordEntryDialog
    :fixed-employee="employeeId"
    v-model="opened"
    :mode="mode"
    :people="people"
    :month="month"
    @saved="saved"
  />
</template>
<style scoped>
  .secondary {
    display: block;
    color: var(--el-text-color-secondary);
    font-size: 13px;
  }
  .review-actions {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .review-actions :deep(.el-button) {
    margin: 0;
  }
  .calendar-heading,
  .legend {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
  }
  .calendar-heading {
    margin-bottom: 12px;
    border-bottom: 1px solid var(--el-border-color-light);
  }
  .calendar-heading :deep(.el-tabs__header) {
    margin: 0;
  }
  .legend {
    font-size: 13px;
    padding: 4px 0;
  }
  .legend span::before {
    content: '';
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: currentColor;
    margin-right: 5px;
  }
  .pending {
    color: var(--el-color-primary);
  }
  .approved,
  .normal {
    color: var(--el-color-success-dark-2);
  }
  .anomaly,
  .rejected {
    color: var(--el-color-danger-dark-2);
    font-weight: 600;
  }
  .holiday {
    color: var(--el-color-warning-dark-2);
    font-weight: 600;
  }
  .withdrawn {
    color: var(--el-text-color-secondary);
  }
  .date-cell {
    width: 100%;
    min-height: 28px;
    text-align: left;
    color: var(--el-text-color-placeholder);
    cursor: pointer;
    background: transparent;
    border: 0;
    font: inherit;
  }
  .date-cell:hover {
    text-decoration: underline;
  }
  .date-cell {
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    overflow: hidden;
    padding: 0;
  }
  .date-cell span { flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; }
  .date-cell .anomaly, .date-cell .normal { flex-shrink: 0; }
  .legend span::before {
    width: auto;
    height: auto;
    background: transparent;
    border-radius: 0;
  }
  .date-cell .pending::before,
  .legend .pending::before {
    content: '◷ ';
  }
  .date-cell .approved::before,
  .legend .approved::before {
    content: '✓ ';
  }
  .date-cell .rejected::before,
  .legend .rejected::before {
    content: '× ';
  }
</style>
