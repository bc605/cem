<script setup lang="ts">
  import EmployeePicker from './employee-picker.vue'
  const emit = defineEmits(['changed'])
  import RecordMonth from './admin-record-month.vue'
  import { monthPerson, type MonthPerson } from './admin-record-month'
  import AdminQuery from './admin-query.vue'
  import AdminTablePanel from './admin-table-panel.vue'
  import { ref, computed, watch } from 'vue'
  import { z } from 'zod'
  import { useRoute, useRouter } from 'vue-router'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { adminCall, adminMay, adminScope } from '@/api/admin'
  import { getOrg, orgSchema, employeeSchema } from '@/api/admin-hr'
  const props = defineProps<{
    kind: string
    title: string
    employee?: z.infer<typeof employeeSchema>
  }>()
  const route = useRoute(),
    router = useRouter()
  const rowSchema = z.object({
    id: z.string(),
    date: z.string(),
    employeeId: z.string(),
    employeeNo: z.string(),
    employeeName: z.string(),
    companyId: z.number(),
    departmentId: z.number(),
    department: z.string(),
    team: z.string().nullable(),
    subject: z.string(),
    status: z.string(),
    reason: z.string().nullable(),
    detail: z.record(z.string(), z.union([z.string(), z.number(), z.null()]))
  })
  type Entry = z.infer<typeof rowSchema>
  const ok = z.object({ ok: z.boolean() })
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(new Date())
  const queryMonth = () =>
    typeof route.query.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(route.query.month)
      ? route.query.month
      : today.slice(0, 7)
  const month = ref(queryMonth()),
    search = ref(''),
    filter = ref(''),
    page = ref(1),
    size = ref(25)
  const hasMonth = computed(() => ['clock', 'leave-records'].includes(props.kind))
  const view = ref<'month' | 'detail' | 'hours'>('detail')
  const monthly = ref<MonthPerson[]>([])
  const rows = ref<Entry[]>([]),
    total = ref(0),
    error = ref(''),
    busy = ref(false),
    saving = ref(false)
  const selected = ref<Entry>(),
    reason = ref(''),
    detailOpen = ref(false),
    formError = ref('')
  const labels: Record<string, string> = {
    pending: '待審核',
    approved: '已核准',
    rejected: '已退回',
    withdrawn: '已撤銷',
    submitted: '已提交',
    returned: '待補寫',
    published: '已發布',
    superseded: '已取代',
    scheduled: '待生效',
    effective: '已生效',
    failed: '處理失敗',
    missing: '異常',
    manual: '人工打卡',
    correction: '核定補卡',
    ip: 'IP',
    gps: 'GPS',
    wifi: 'Wi-Fi'
  }
  const choices = computed(
    () =>
      ({
        clock: ['pending', 'approved', 'rejected'],
        worklogs: ['submitted', 'returned'],
        changes: [
          'scheduled',
          'effective',
          'failed',
          '到職',
          '轉正',
          '轉調',
          '留停',
          '復職',
          '離職',
          '任職資料異動'
        ],
        'schedule-review': ['pending', 'approved', 'rejected', 'published', 'superseded']
      })[props.kind] ?? []
  )
  const verbs: Record<string, string> = {
    approve: '核准',
    reject: '退回',
    withdraw: '撤銷',
    return: '退回補寫',
    publish: '發布班表'
  }
  const actions = computed(() => {
    const r = selected.value
    if (!r) return []
    const permission = {
      worklogs: 'worklog.return',
      'leave-records': 'leave.review',
      clock: 'correction.review',
      'schedule-review': 'schedule.review'
    }[props.kind]
    const review = permission && adminScope(permission, r.companyId, r.departmentId)
    if (
      props.kind === 'schedule-review' &&
      r.status === 'approved' &&
      adminScope('schedule.publish', r.companyId, r.departmentId)
    )
      return ['publish']
    if (props.kind === 'leave-records') {
      const revoke = adminScope('leave.revoke', r.companyId, r.departmentId)
      return [
        ...(review && r.status === 'pending' ? ['approve', 'reject'] : []),
        ...(revoke && ['pending', 'approved'].includes(r.status) ? ['withdraw'] : [])
      ]
    }
    if (!review) return []
    if (props.kind === 'worklogs' && r.status === 'submitted') return ['return']
    if (r.status === 'pending') return ['approve', 'reject']
    return []
  })
  let seq = 0
  async function load() {
    const request = ++seq
    error.value = ''
    busy.value = true
    try {
      const q = new URLSearchParams({
        month: month.value,
        search: search.value,
        status: filter.value,
        page: String(page.value),
        pageSize: String(size.value)
      })
      if (props.employee) q.set('employeeId', props.employee.id)
      else
        for (const key of ['companyId', 'departmentId'] as const) {
          const value = route.query[key]
          if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) q.set(key, value)
        }
      if (view.value !== 'detail') {
        q.set('view', 'month')
        if (props.kind === 'clock') q.delete('status')
        const result = await adminCall(
          z.object({ items: monthPerson.array(), total: z.number() }),
          (props.kind === 'changes' ? 'hr/employment-changes' : 'hr/records/' + props.kind) +
            '?' +
            q
        )
        if (request !== seq) return
        if (props.employee && result.items.some((row) => row.employeeId !== props.employee!.id))
          throw Error('紀錄工號與主檔不符，請重新載入')
        total.value = result.total
        monthly.value = result.items
        if (page.value > 1 && !result.items.length)
          page.value = Math.max(1, Math.ceil(result.total / size.value))
        return
      }
      const res = await adminCall(
        z.object({ items: z.array(rowSchema), total: z.number() }),
        (props.kind === 'changes' ? 'hr/employment-changes' : 'hr/records/' + props.kind) + '?' + q
      )
      if (request === seq) {
        if (props.employee && res.items.some((row) => row.employeeId !== props.employee!.id))
          throw Error('紀錄工號與主檔不符，請重新載入')
        total.value = res.total
        rows.value = res.items
        if (page.value > 1 && !res.items.length)
          page.value = Math.max(1, Math.ceil(res.total / size.value))
      }
    } catch (e) {
      if (request === seq) {
        error.value = (e as Error).message
        rows.value = []
        monthly.value = []
        total.value = 0
      }
    } finally {
      if (request === seq) busy.value = false
    }
  }
  const editor = ref(false)
  watch(
    () => props.kind,
    () => {
      detailOpen.value = false
      editor.value = false
      selected.value = undefined
      search.value = ''
      page.value = 1
    },
    { immediate: true }
  )
  watch([() => props.kind, month, filter, size, view], () => {
    page.value = 1
  })
  watch(
    [() => props.kind, () => route.query],
    () => {
      month.value = queryMonth()
      const status = route.query.status
      view.value = hasMonth.value && !status ? 'month' : 'detail'
      filter.value =
        props.kind === 'leave-records'
          ? status === 'pending'
            ? 'pending'
            : ''
          : typeof status === 'string' && choices.value.includes(status)
            ? status
            : ''
      page.value = 1
    },
    { immediate: true }
  )
  watch([() => props.kind, page, size, filter, month, view, () => route.query], load, {
    immediate: true
  })
  function resetFilters() {
    search.value = ''
    month.value = today.slice(0, 7)
    filter.value = ''
    query()
  }
  function query() {
    if (page.value === 1) load()
    else page.value = 1
  }
  const attachments = ref<{ links: string[]; files: { id: number; name: string }[] }>({
    links: [],
    files: []
  })
  async function show(r: Entry) {
    selected.value = r
    reason.value = ''
    formError.value = ''
    detailOpen.value = true
    attachments.value = { links: [], files: [] }
    if (
      !['worklogs', 'leave-records'].includes(props.kind) ||
      !adminScope('attachments.read', r.companyId, r.departmentId)
    )
      return
    const k = props.kind
    try {
      const data = await adminCall(
        z.object({
          links: z.array(z.string()),
          files: z.array(z.object({ id: z.number(), name: z.string() }))
        }),
        'hr/record-attachments/' + k + '/' + r.id
      )
      if (selected.value?.id === r.id && props.kind === k) attachments.value = data
    } catch (e) {
      if (selected.value?.id === r.id && props.kind === k) formError.value = (e as Error).message
    }
  }
  async function download(id: number) {
    try {
      const file = await adminCall(
        z.object({ name: z.string(), data: z.string() }),
        'hr/record-files/' + props.kind + '/' + id
      )
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))])
      )
      const link = document.createElement('a')
      link.href = url
      link.download = file.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      formError.value = (e as Error).message
    }
  }
  async function decide(action: string) {
    if (!selected.value || saving.value) return
    if (!reason.value.trim()) {
      formError.value = '請填寫處理理由'
      return
    }
    saving.value = true
    formError.value = ''
    try {
      const id = props.kind === 'clock' ? selected.value.id.slice(1) : selected.value.id
      await adminCall(ok, 'hr/records/' + props.kind + '/' + id + '/decision', {
        action,
        reason: reason.value
      })
      detailOpen.value = false
      ElMessage.success('已' + verbs[action])
      await load()
    } catch (e) {
      formError.value = (e as Error).message
    } finally {
      saving.value = false
    }
  }
  const change = ref({
    employeeId: null as string | null,
    effectiveDate: today,
    type: 'regular',
    reason: '',
    departmentId: null as number | null,
    teamId: null as number | null
  })
  const org = ref<z.infer<typeof orgSchema>>()
  const person = ref<z.infer<typeof employeeSchema>>()
  const targetCompany = computed(
    () => org.value?.departments.find((d) => d.id === change.value.departmentId)?.companyId
  )
  const target = ref({
    employeeNo: '',
    positionId: null as number | null,
    supervisorId: null as string | null,
    isTeamLeader: false,
    isDepartmentHead: false
  })
  function resetAssignment() {
    change.value.teamId = null
    target.value = {
      employeeNo: '',
      positionId: person.value?.positionId ?? null,
      supervisorId: null,
      isTeamLeader: false,
      isDepartmentHead: false
    }
  }
  let lookupSeq = 0
  async function lookup() {
    const ticket = ++lookupSeq
    person.value = undefined
    if (!change.value.employeeId) return
    try {
      const emp = await adminCall(
        employeeSchema,
        'hr/employees/' + encodeURIComponent(change.value.employeeId)
      )
      if (ticket === lookupSeq) {
        if (!adminScope('people.transfer', emp.companyId, emp.departmentId))
          throw Error('缺少此部門異動權')
        person.value = emp
        change.value.departmentId = emp.departmentId
        change.value.teamId = emp.teamId
        target.value = {
          employeeNo: '',
          positionId: emp.positionId,
          supervisorId: emp.supervisorId,
          isTeamLeader: emp.isTeamLeader,
          isDepartmentHead: emp.isDepartmentHead
        }
        change.value.type =
          emp.status === 'on_leave'
            ? 'resume'
            : emp.employmentStage === 'probation'
              ? 'regular'
              : 'transfer'
        formError.value = ''
      }
    } catch (e) {
      if (ticket === lookupSeq) formError.value = (e as Error).message
    }
  }
  async function openChange() {
    ++lookupSeq
    person.value = undefined
    change.value = {
      employeeId: props.employee?.id ?? '',
      effectiveDate: today,
      type: 'regular',
      reason: '',
      departmentId: null,
      teamId: null
    }
    formError.value = ''
    editor.value = true
    try {
      if (props.employee) await lookup()
      org.value = await getOrg('people')
    } catch (e) {
      formError.value = (e as Error).message
    }
  }
  async function saveChange() {
    if (saving.value) return
    saving.value = true
    formError.value = ''
    try {
      const p = person.value
      if (!p || p.id !== change.value.employeeId) throw Error('請選擇員工')
      const { departmentId, teamId, ...data } = change.value
      if (!data.effectiveDate) throw Error('請選擇生效日期')
      const cross = targetCompany.value !== p.companyId
      if (data.type === 'transfer' && (!departmentId || (cross && !target.value.employeeNo)))
        throw Error('請確認調入部門及工號')
      const payload = {
        employeeId: p.id,
        kind: data.type,
        effectiveFrom: data.effectiveDate,
        reason: data.reason,
        expectedVersion: p.version,
        ...(data.type === 'transfer'
          ? {
              target: {
                ...target.value,
                employeeNo: cross ? target.value.employeeNo : p.employeeNo,
                companyId: targetCompany.value,
                departmentId,
                teamId
              }
            }
          : {})
      }
      const { impact } = await adminCall(
        z.object({
          impact: z.object({
            leaves: z.number(),
            punches: z.number(),
            schedules: z.number(),
            account: z.string(),
            handover: z.string()
          })
        }),
        'hr/employment-changes/preview',
        payload
      )
      const yes = await ElMessageBox.confirm(
        [
          p.company +
            ' ／ ' +
            p.department +
            ' ／ ' +
            p.employeeNo +
            ' · ' +
            p.name +
            '　' +
            data.effectiveDate,
          data.type === 'transfer'
            ? '調入 ' +
              org.value?.companies.find((c) => c.id === targetCompany.value)?.name +
              ' ／ ' +
              org.value?.departments.find((d) => d.id === departmentId)?.name +
              ' ／ ' +
              payload.target?.employeeNo
            : '',
          '待審假單 ' + impact.leaves + '、補卡 ' + impact.punches + '、排休 ' + impact.schedules,
          impact.handover,
          impact.account
        ]
          .filter(Boolean)
          .join('。 '),
        '確認任職異動',
        { confirmButtonText: '確認異動', cancelButtonText: '返回修改' }
      ).catch(() => false)
      if (!yes) return
      await adminCall(ok, 'hr/employment-changes', payload)
      emit('changed')
      editor.value = false
      month.value = data.effectiveDate.slice(0, 7)
      filter.value = ''
      page.value = 1
      await load()
      ElMessage.success('異動已登記')
    } catch (e) {
      formError.value = (e as Error).message
    } finally {
      saving.value = false
    }
  }
</script>
<template>
  <section class="hr-admin" :class="{ 'employee-records': employee }">
    <header v-if="!employee"
      ><h1>{{ title }}</h1></header
    >
    <AdminQuery @search="query" @reset="resetFilters">
      <el-form-item label="月份" :for="`record-month-${kind}`">
        <el-date-picker
          :id="`record-month-${kind}`"
          v-model="month"
          type="month"
          value-format="YYYY-MM"
          format="YYYY-MM"
          :clearable="false"
          aria-label="月份"
        />
      </el-form-item>
      <el-form-item v-if="!employee" label="人員或組織" for="record-search">
        <el-input
          id="record-search"
          v-model="search"
          clearable
          placeholder="工號、姓名、部門或組別"
          @clear="query"
        />
      </el-form-item>
      <el-checkbox
        v-if="kind === 'leave-records'"
        :model-value="filter === ''"
        @change="filter = $event ? '' : 'pending'"
        >包含已審核紀錄</el-checkbox
      >
      <el-form-item
        v-else-if="view === 'detail'"
        :label="kind === 'changes' ? '狀態／類型' : '狀態'"
        :for="`record-status-${kind}`"
      >
        <el-select
          :id="`record-status-${kind}`"
          v-model="filter"
          aria-label="狀態"
          placeholder="全部狀態"
        >
          <el-option label="全部狀態" value="" />
          <el-option v-for="s in choices" :key="s" :value="s" :label="labels[s] || s" />
        </el-select>
      </el-form-item>
      <template #extra>
        <el-button
          v-if="!employee && (route.query.companyId || route.query.departmentId)"
          @click="router.replace({ query: { month, status: filter || 'all' } })"
          >清除組織篩選</el-button
        >
      </template>
    </AdminQuery>
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <AdminTablePanel @refresh="load" :loading="busy">
      <template #actions>
        <el-tabs v-if="hasMonth" v-model="view" class="record-views">
          <el-tab-pane name="month" :label="kind === 'clock' ? '打卡概況' : '請假月曆'" />
          <el-tab-pane name="detail" :label="kind === 'clock' ? '打卡明細' : '請假明細'" />
          <el-tab-pane v-if="kind === 'leave-records'" name="hours" label="假別時數" />
        </el-tabs>
        <el-button
          v-if="
            kind === 'changes' &&
            (employee
              ? adminScope('people.transfer', employee.companyId, employee.departmentId)
              : adminMay('people.transfer'))
          "
          type="primary"
          @click="openChange"
          >新增異動</el-button
        ><el-tag v-if="view === 'detail'" round effect="plain">共 {{ total }} 筆</el-tag></template
      >
      <RecordMonth
        v-if="view !== 'detail'"
        :rows="monthly"
        :month="month"
        :individual="!!employee"
        :punch="kind === 'clock'"
        :summary="view === 'hours'"
        :busy="busy"
      />
      <ArtTable
        v-else
        height="auto"
        :loading="busy"
        :data="rows"
        empty-text="本月沒有符合條件的紀錄"
        scrollbar-always-on
      >
        <el-table-column
          prop="date"
          :label="kind === 'changes' ? '生效日' : '工作日'"
          width="120"
        />
        <el-table-column v-if="!employee" label="員工" min-width="140"
          ><template #default="{ row }"
            >{{ row.employeeName }}<small>{{ row.employeeNo }}</small></template
          ></el-table-column
        >
        <el-table-column v-if="!employee" label="部門／組別" min-width="140"
          ><template #default="{ row }"
            >{{ row.department }}<small>{{ row.team }}</small></template
          ></el-table-column
        >
        <el-table-column
          prop="subject"
          :label="
            kind === 'leave-records' ? '假別' : kind === 'schedule-review' ? '值班制度' : '項目'
          "
          min-width="135"
        />
        <el-table-column v-if="kind === 'clock'" label="打卡時間" min-width="175"
          ><template #default="{ row }"
            >{{ row.detail['打卡時間'] || row.detail['申請補卡時間'] }}
            <el-tag v-if="row.detail['出勤異常']" size="small" type="danger">異常</el-tag></template
          ></el-table-column
        >
        <el-table-column v-if="kind === 'leave-records'" label="時數" width="80"
          ><template #default="{ row }">{{ row.detail['時數'] }}</template></el-table-column
        >
        <template v-if="kind === 'changes'">
          <el-table-column
            v-for="k in ['原任職', '異動後任職']"
            :key="k"
            :label="k"
            min-width="206"
            show-overflow-tooltip
            ><template #default="{ row }">{{ row.detail[k] || '—' }}</template></el-table-column
          >
          <el-table-column label="原因" prop="reason" min-width="160" show-overflow-tooltip />
          <el-table-column label="操作人" width="120"
            ><template #default="{ row }">{{ row.detail['操作人'] }}</template></el-table-column
          >
        </template>
        <el-table-column label="狀態" width="105"
          ><template #default="{ row }">{{
            labels[row.status] || row.status
          }}</template></el-table-column
        >
        <el-table-column label="操作" fixed="right" width="84"
          ><template #default="{ row }"
            ><el-button link type="primary" @click="show(row)">查看</el-button></template
          ></el-table-column
        >
      </ArtTable>
      <el-pagination
        v-if="!employee || view === 'detail'"
        v-model:current-page="page"
        v-model:page-size="size"
        :total="total"
        :page-sizes="[25, 50, 100]"
        layout="total, sizes, prev, pager, next"
      />
    </AdminTablePanel>
    <el-drawer v-model="detailOpen" :title="title + '明細'" size="min(560px,100%)" destroy-on-close>
      <template v-if="selected"
        ><h2>{{ selected.employeeName }} · {{ selected.subject }}</h2
        ><p
          >{{ selected.employeeNo }}　{{ selected.date }}　{{
            labels[selected.status] || selected.status
          }}</p
        >
        <dl
          ><template v-for="(v, k) in selected.detail" :key="k"
            ><template v-if="v !== null && v !== ''"
              ><dt>{{ k }}</dt
              ><dd>{{ v }}</dd></template
            ></template
          >
          <template v-if="selected.reason"
            ><dt>{{ kind === 'clock' && selected.id.startsWith('p') ? '打卡地點' : '原因' }}</dt
            ><dd>{{ selected.reason }}</dd></template
          ></dl
        >
        <template v-if="attachments.links.length || attachments.files.length"
          ><h3>附件</h3
          ><a
            v-for="url in attachments.links.filter((u) => /^https?:\/\//i.test(u))"
            :key="url"
            :href="url"
            target="_blank"
            rel="noopener noreferrer"
            >{{ url }}</a
          ><el-button
            v-for="f in attachments.files"
            :key="f.id"
            link
            type="primary"
            @click="download(f.id)"
            >{{ f.name }}</el-button
          ></template
        >
        <label v-if="actions.length"
          >處理理由<el-input v-model="reason" type="textarea" maxlength="500" :rows="3" /></label
        ><p v-if="formError" role="alert">{{ formError }}</p></template
      >
      <template #footer
        ><el-button @click="detailOpen = false">關閉</el-button
        ><el-button v-for="a in actions" :key="a" :disabled="saving" @click="decide(a)">{{
          verbs[a]
        }}</el-button></template
      >
    </el-drawer>
    <el-dialog v-model="editor" title="新增任職異動" width="min(520px,94vw)" destroy-on-close
      ><form id="change-form" @submit.prevent="saveChange">
        <strong v-if="employee"
          >{{ employee.company }} ／ {{ employee.employeeNo }} · {{ employee.name }}</strong
        >
        <label v-else
          >員工<EmployeePicker v-model="change.employeeId" @update:model-value="lookup"
        /></label>
        <small v-if="person"
          >{{ person.department }} ／ {{ person.team || '未分組' }} ／
          {{ person.title || '未指定職務' }}</small
        >
        <label
          >異動類型<el-select aria-label="異動類型" v-model="change.type">
            <el-option value="regular" label="轉正" />
            <el-option value="transfer" label="調動／職務調整" />
            <el-option value="leave" label="留停" />
            <el-option value="resume" label="復職" />
            <el-option value="departed" label="離職" /> </el-select
        ></label>
        <small v-if="change.type === 'transfer'">跨部門時，請重新核對主管及組長設定。</small>
        <template v-if="change.type === 'transfer'"
          ><label
            >調入部門<el-select
              aria-label="調入部門"
              placeholder="請選擇部門"
              v-model="change.departmentId"
              @change="resetAssignment"
            >
              <el-option
                v-for="d in org?.departments.filter(
                  (d) =>
                    d.status === 'active' &&
                    !!person &&
                    adminScope('people.transfer', d.companyId, d.id)
                )"
                :key="d.id"
                :value="d.id"
                :label="org?.companies.find((c) => c.id === d.companyId)?.name + '／' + d.name"
              /> </el-select></label
          ><label
            >調入組別<el-select
              aria-label="調入組別"
              clearable
              :value-on-clear="null"
              placeholder="未分組"
              v-model="change.teamId"
              @change="target.isTeamLeader = false"
            >
              <el-option
                v-for="t in org?.teams.filter(
                  (t) => t.status === 'active' && t.departmentId === change.departmentId
                )"
                :key="t.id"
                :value="t.id"
                :label="t.name"
              /> </el-select
          ></label>
          <label v-if="targetCompany && targetCompany !== person?.companyId"
            >調入工號<el-input v-model.trim="target.employeeNo" required maxlength="32"
          /></label>
          <label
            >調入職務<el-select v-model="target.positionId" clearable :value-on-clear="null"
              ><el-option
                v-for="p in org?.positions.filter((p) => p.status === 'active')"
                :key="p.id"
                :value="p.id"
                :label="p.name" /></el-select
          ></label>
          <label
            >直屬主管<EmployeePicker
              v-model="target.supervisorId"
              manager
              :company="targetCompany"
              :exclude="person?.id"
              :current-name="person?.supervisor || ''"
          /></label>
          <el-checkbox v-model="target.isTeamLeader" :disabled="!change.teamId"
            >是否為組長</el-checkbox
          >
          <el-checkbox v-model="target.isDepartmentHead">是否為部門主管</el-checkbox>
        </template>
        <label
          >生效日期<el-date-picker
            v-model="change.effectiveDate"
            type="date"
            required
            value-format="YYYY-MM-DD"
            format="YYYY-MM-DD"
            :clearable="false"
            aria-label="生效日期"
            style="width: 100%" /></label
        ><label>異動原因<el-input v-model.trim="change.reason" required maxlength="500" /></label>
        <p v-if="formError" role="alert">{{ formError }}</p></form
      ><template #footer
        ><el-button @click="editor = false">取消</el-button
        ><el-button type="primary" form="change-form" native-type="submit" :loading="saving"
          >儲存異動</el-button
        ></template
      ></el-dialog
    >
  </section>
</template>
<style scoped src="./admin-hr.css"></style>
<style scoped>
  .record-views :deep(.el-tabs__header) {
    margin: 0;
  }
  .record-views :deep(.el-tabs__item) {
    padding: 0 10px;
  }
  .record-views :deep(.el-tabs__content) {
    display: none;
  }
  .employee-records {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--admin-gap);
  }
  .employee-records :deep(.admin-surface:not(.el-full-screen)) {
    padding: 0;
    border: 0;
    border-radius: 0;
  }
  .employee-records :deep(.admin-query .el-checkbox) {
    display: inline-flex;
    flex-direction: row;
    align-items: center;
    width: auto;
  }
  .employee-records :deep(.admin-query) {
    padding-bottom: var(--admin-gap) !important;
    border-bottom: 1px solid var(--el-border-color-lighter) !important;
  }
  small {
    display: block;
    color: var(--el-text-color-secondary);
  }
  .anomaly {
    color: var(--el-color-danger);
  }
  dl {
    display: grid;
    grid-template-columns: minmax(6rem, auto) 1fr;
    gap: 12px 16px;
    margin: 20px 0;
  }
  dt {
    color: var(--el-text-color-secondary);
  }
  dd {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    margin: 0;
  }
  a {
    display: block;
    overflow-wrap: anywhere;
  }
</style>
