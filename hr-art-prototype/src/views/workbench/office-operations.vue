<script setup lang="ts">
  import AdminQuery from './admin-query.vue'
  import AdminTablePanel from './admin-table-panel.vue'
  import { computed, ref, watch } from 'vue'
  import { useRoute } from 'vue-router'
  import { z } from 'zod'
  import { adminCall } from '@/api/admin'
  import { call } from '@/api/crm'
  import { settlementWriter } from '@/api/settlement'
  import HrPagedList from '@/views/hr/modules/hr-paged-list.vue'
  const route = useRoute(),
    mode = computed(() =>
      route.path.endsWith('audit')
        ? 'activity'
        : route.path.endsWith('feedback')
          ? 'feedback'
          : 'notices'
    ),
    title = computed(
      () => ({ activity: '操作日誌', feedback: '意見箱管理', notices: '通知設定' })[mode.value]
    )
  const named = z.object({ id: z.number(), name: z.string(), editable: z.boolean() }),
    opts = z.object({
      canExport: z.boolean(),
      companies: named.array(),
      departments: named.extend({ company_id: z.number() }).array()
    })
  const activity = z.object({
    id: z.string(),
    source: z.string(),
    result: z.string(),
    previous: z.string().nullable(),
    current: z.string().nullable(),
    reason: z.string().nullable(),
    companyId: z.number(),
    actor: z.string(),
    module: z.string(),
    action: z.string(),
    recordId: z.string(),
    summary: z.string(),
    at: z.string()
  })
  const feedback = z.object({
    id: z.number(),
    company_id: z.number(),
    department_id: z.number(),
    name: z.string(),
    body: z.string(),
    status: z.string(),
    version: z.number(),
    date: z.string(),
    history: z
      .object({ body: z.string(), action: z.string(), at: z.string(), actor: z.string() })
      .array()
  })
  const rule = z.object({
    id: z.number(),
    company_id: z.number(),
    department_id: z.number().nullable(),
    event: z.string(),
    active: z.boolean(),
    version: z.number()
  })
  const delivered = z.object({
    id: z.number(),
    action: z.string(),
    at: z.string(),
    pending: z.number(),
    sent: z.number(),
    failed: z.number()
  })
  const options = ref<z.infer<typeof opts>>(),
    activityRows = ref<z.infer<typeof activity>[]>([]),
    feedbackRows = ref<z.infer<typeof feedback>[]>([]),
    ruleRows = ref<z.infer<typeof rule>[]>([]),
    deliveries = ref<z.infer<typeof delivered>[]>([])
  const emptyFilters = () => ({
    company: undefined as number | undefined,
    department: undefined as number | undefined,
    recordId: '',
    module: '',
    actor: '',
    action: '',
    from: '',
    to: ''
  })
  const filters = ref(emptyFilters()),
    page = ref(1),
    size = ref(25),
    total = ref(0),
    error = ref(''),
    busy = ref(false),
    dialog = ref(''),
    selected = ref<z.infer<typeof feedback>>(),
    reply = ref(''),
    close = ref(false),
    write = settlementWriter()
  const ruleForm = ref({
    companyId: undefined as number | undefined,
    departmentId: null as number | null,
    event: 'content',
    active: true,
    version: 0
  })
  const may = (c: number, d: number | null) =>
    d
      ? options.value?.departments.some((x) => x.id === d && x.editable)
      : options.value?.companies.some((x) => x.id === c && x.editable)
  const states: Record<string, string> = { new: '待受理', handling: '處理中', closed: '已結案' },
    events: Record<string, string> = { content: '公告或守則發布', calendar: '行事曆活動異動' }
  function params() {
    const f = filters.value,
      q = new URLSearchParams({ page: String(page.value), pageSize: String(size.value) })
    if (f.company) q.set('companyId', String(f.company))
    if (f.department) q.set('departmentId', String(f.department))
    for (const k of ['recordId', 'module', 'actor', 'action', 'from', 'to'] as const)
      if (f[k]) q.set(k, f[k])
    return q
  }
  const auditDetail = ref<z.infer<typeof activity>>()
  let gen = 0
  async function load() {
    auditDetail.value = undefined
    const n = ++gen
    error.value = ''
    const m = mode.value
    try {
      const o = await call(opts, 'office-options?module=' + m)
      if (n !== gen) return
      options.value = o
      if (m === 'notices') {
        const r = await call(
          z.object({ items: rule.array(), delivery: delivered.array() }),
          'office-notices'
        )
        if (n === gen) {
          ruleRows.value = r.items
          deliveries.value = r.delivery
        }
      } else if (m === 'activity') {
        const r = await adminCall(
          z.object({ items: activity.array(), total: z.number() }),
          'audit-events?' + params()
        )
        if (n === gen) {
          activityRows.value = r.items
          total.value = r.total
        }
      } else {
        const r = await call(
          z.object({ items: feedback.array(), total: z.number() }),
          'office-feedback?' + params()
        )
        if (n === gen) {
          feedbackRows.value = r.items
          total.value = r.total
        }
      }
    } catch (e) {
      if (n === gen) {
        error.value = (e as Error).message
        activityRows.value = []
        feedbackRows.value = []
        ruleRows.value = []
        deliveries.value = []
      }
    }
  }
  watch([mode, size, filters], () => (page.value = 1), { deep: true })
  watch([mode, page, size, filters], load, { deep: true, immediate: true })
  function editRule(r?: z.infer<typeof rule>) {
    ruleForm.value = {
      companyId: r?.company_id ?? options.value?.companies[0]?.id,
      departmentId: r?.department_id ?? null,
      event: r?.event ?? 'content',
      active: r?.active ?? true,
      version: r?.version ?? 0
    }
    dialog.value = '通知規則'
  }
  function openCase(r: z.infer<typeof feedback>) {
    selected.value = r
    reply.value = ''
    close.value = false
    dialog.value = '意見案件'
  }
  async function save() {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      if (mode.value === 'notices')
        await write(z.object({ id: z.number() }), 'office-notices', ruleForm.value)
      else
        await write(z.object({ ok: z.boolean() }), 'office-feedback', {
          id: selected.value!.id,
          version: selected.value!.version,
          status: close.value ? 'closed' : 'handling',
          body: reply.value
        })
      dialog.value = ''
      await load()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  async function inspectEvent(id: string) {
    const current = gen
    try {
      const item = await adminCall(activity, 'audit-events/' + encodeURIComponent(id))
      if (current === gen) auditDetail.value = item
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  async function download() {
    try {
      const r = await adminCall(
        z.object({ items: activity.array() }),
        'audit-events/export',
        Object.fromEntries(params())
      )
      const cell = (v: string) =>
        '"' + (/^[=+@\-\t\r]/.test(v) ? "'" : '') + v.replaceAll('"', '""') + '"'
      const csv = [
        [
          '時間',
          '模組',
          '事件',
          '操作者',
          '資料',
          '摘要',
          '原因',
          '來源',
          '結果',
          '異動前',
          '異動後'
        ],
        ...r.items.map((a) => [
          a.at,
          a.module,
          a.action,
          a.actor,
          a.recordId,
          a.summary,
          a.reason ?? '',
          a.source,
          a.result,
          a.previous ?? '',
          a.current ?? ''
        ])
      ]
        .map((row) => row.map(cell).join(','))
        .join('\r\n')
      const url = URL.createObjectURL(
        new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
      )
      const a = document.createElement('a')
      a.href = url
      a.download = '操作紀錄.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      error.value = (e as Error).message
    }
  }
</script>
<template>
  <section class="finance-page"
    ><header class="bar"
      ><h1>{{ title }}</h1
      ><el-button
        v-if="
          mode === 'notices' &&
          (options?.departments.some((d) => d.editable) ||
            options?.companies.some((c) => c.editable))
        "
        type="primary"
        @click="editRule()"
        >新增規則</el-button
      ><el-button v-if="mode === 'activity' && options?.canExport" @click="download"
        >匯出紀錄</el-button
      ></header
    ><el-alert v-if="error && !dialog" type="error" :title="error" />
    <template v-if="mode === 'activity'"
      ><AdminQuery
        @search="() => {
          page = 1
          load()
        }"
        @reset="() => {
          filters = emptyFilters()
          page = 1
          load()
        }"
        ><el-form-item label="公司"
          ><el-select
            v-model="filters.company"
            @change="filters.department = undefined"
            clearable
            style="width: 150px"
            ><el-option
              v-for="c in options?.companies"
              :key="c.id"
              :value="c.id"
              :label="c.name" /></el-select></el-form-item
        ><el-form-item label="部門"
          ><el-select v-model="filters.department" clearable style="width: 170px"
            ><el-option
              v-for="d in options?.departments.filter(
                (d) => !filters.company || d.company_id === filters.company
              )"
              :key="d.id"
              :label="d.name"
              :value="d.id" /></el-select
        ></el-form-item>
        <el-form-item label="資料編號"
          ><el-input v-model="filters.recordId" clearable
        /></el-form-item>
        <el-form-item label="模組"><el-input v-model="filters.module" clearable /></el-form-item
        ><el-form-item label="事件"><el-input v-model="filters.action" clearable /></el-form-item
        ><el-form-item label="操作者"><el-input v-model="filters.actor" clearable /></el-form-item
        ><el-form-item label="起日"
          ><el-date-picker v-model="filters.from" value-format="YYYY-MM-DD" /></el-form-item
        ><el-form-item label="迄日"
          ><el-date-picker v-model="filters.to" value-format="YYYY-MM-DD" /></el-form-item
      ></AdminQuery>
    </template>
    <el-dialog
      :model-value="!!auditDetail"
      title="操作詳情"
      width="min(600px,92vw)"
      @close="auditDetail = undefined"
    >
      <el-descriptions v-if="auditDetail" :column="1" border>
        <el-descriptions-item label="時間">{{ auditDetail.at }}</el-descriptions-item>
        <el-descriptions-item label="操作者">{{ auditDetail.actor }}</el-descriptions-item>
        <el-descriptions-item label="事件"
          >{{ auditDetail.module }} · {{ auditDetail.action }} ·
          {{ auditDetail.result }}</el-descriptions-item
        >
        <el-descriptions-item label="摘要">{{ auditDetail.summary }}</el-descriptions-item>
        <el-descriptions-item label="異動前">{{
          auditDetail.previous || '—'
        }}</el-descriptions-item>
        <el-descriptions-item label="異動後">{{ auditDetail.current || '—' }}</el-descriptions-item>
        <el-descriptions-item label="原因">{{ auditDetail.reason || '—' }}</el-descriptions-item>
      </el-descriptions>
    </el-dialog>
    <AdminTablePanel v-if="mode !== 'notices'" @refresh="load">
      <template #actions
        ><el-tag effect="plain" round>共 {{ total }} 筆</el-tag></template
      >
      <ArtTable v-if="mode === 'activity'" height="auto" :data="activityRows"
        ><el-table-column prop="at" label="時間" /><el-table-column
          prop="module"
          label="模組"
        /><el-table-column prop="action" label="事件" /><el-table-column
          prop="actor"
          label="操作者"
        /><el-table-column prop="recordId" label="資料編號" /><el-table-column
          prop="summary"
          label="摘要"
        /><el-table-column prop="reason" label="原因" show-overflow-tooltip />
        <el-table-column prop="source" label="來源" width="90" />
        <el-table-column prop="result" label="結果" width="90" />
        <el-table-column label="操作" fixed="right" width="90"
          ><template #default="{ row }"
            ><el-button link type="primary" @click="inspectEvent(row.id)">詳情</el-button></template
          ></el-table-column
        ></ArtTable
      >
      <ArtTable v-if="mode === 'feedback'" height="auto" :data="feedbackRows"
        ><el-table-column prop="date" label="提交時間" /><el-table-column
          prop="name"
          label="員工"
        /><el-table-column prop="body" label="內容" show-overflow-tooltip /><el-table-column
          label="狀態"
          ><template #default="{ row }">{{ states[row.status] }}</template></el-table-column
        ><el-table-column label="操作"
          ><template #default="{ row }"
            ><el-button link type="primary" @click="openCase(row)">查看案件</el-button></template
          ></el-table-column
        ></ArtTable
      >
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="size"
        :page-sizes="[25, 50, 100]"
        :total="total"
        layout="total,sizes,prev,pager,next"
      />
    </AdminTablePanel>
    <el-tabs v-else
      ><el-tab-pane label="發送規則"
        ><HrPagedList :rows="ruleRows"
          ><template #default="{ pageRows }"
            ><ArtTable height="auto" :data="pageRows"
              ><el-table-column label="事件"
                ><template #default="{ row }">{{ events[row.event] }}</template></el-table-column
              ><el-table-column label="收件範圍"
                ><template #default="{ row }"
                  >{{ options?.companies.find((c) => c.id === row.company_id)?.name }}
                  {{
                    options?.departments.find((d) => d.id === row.department_id)?.name || '全公司'
                  }}</template
                ></el-table-column
              ><el-table-column label="渠道"><template #default>站內信</template></el-table-column
              ><el-table-column label="狀態"
                ><template #default="{ row }">{{
                  row.active ? '啟用' : '停用'
                }}</template></el-table-column
              ><el-table-column label="操作"
                ><template #default="{ row }"
                  ><el-button
                    v-if="may(row.company_id, row.department_id)"
                    link
                    @click="editRule(row)"
                    >編輯</el-button
                  ></template
                ></el-table-column
              ></ArtTable
            ></template
          ></HrPagedList
        ></el-tab-pane
      ><el-tab-pane label="發送結果"
        ><HrPagedList :rows="deliveries"
          ><template #default="{ pageRows }"
            ><ArtTable height="auto" :data="pageRows"
              ><el-table-column prop="at" label="時間" /><el-table-column
                prop="action"
                label="事件" /><el-table-column prop="pending" label="待發送" /><el-table-column
                prop="sent"
                label="已發送" /><el-table-column
                prop="failed"
                label="失敗待重試" /></ArtTable></template></HrPagedList></el-tab-pane
    ></el-tabs>
    <el-dialog :model-value="!!dialog" :title="dialog" @close="dialog = ''"
      ><el-alert v-if="error" type="error" :title="error" /><el-form
        v-if="mode === 'notices'"
        label-position="top"
        ><el-form-item label="公司"
          ><el-select
            v-model="ruleForm.companyId"
            :disabled="!!ruleForm.version"
            @change="ruleForm.departmentId = null"
            ><el-option
              v-for="c in options?.companies"
              :value="c.id"
              :label="c.name"
              :key="c.id" /></el-select></el-form-item
        ><el-form-item label="部門"
          ><el-select
            :disabled="!!ruleForm.version"
            clearable
            :value-on-clear="null"
            v-model="ruleForm.departmentId"
            placeholder="全公司"
            ><el-option
              v-for="d in options?.departments.filter(
                (d) => d.company_id === ruleForm.companyId && d.editable
              )"
              :value="d.id"
              :label="d.name"
              :key="d.id" /></el-select></el-form-item
        ><el-form-item label="事件"
          ><el-select v-model="ruleForm.event" :disabled="!!ruleForm.version"
            ><el-option
              v-for="(v, k) in events"
              :key="k"
              :value="k"
              :label="v" /></el-select></el-form-item
        ><el-checkbox v-model="ruleForm.active">啟用站內信通知</el-checkbox></el-form
      >
      <template v-else-if="selected"
        ><p>{{ selected.body }}</p
        ><el-timeline
          ><el-timeline-item v-for="h in selected.history" :key="h.at" :timestamp="h.at"
            >{{ h.actor }} · {{ states[h.action] }}<p>{{ h.body }}</p></el-timeline-item
          ></el-timeline
        ><el-form
          v-if="selected.status !== 'closed' && may(selected.company_id, selected.department_id)"
          label-position="top"
          ><el-form-item label="回覆內容"><el-input v-model="reply" type="textarea" /></el-form-item
          ><el-checkbox v-model="close">回覆後結案</el-checkbox></el-form
        ></template
      >
      <template #footer
        ><el-button @click="dialog = ''">關閉</el-button
        ><el-button
          v-if="
            mode === 'notices' ||
            (selected &&
              selected.status !== 'closed' &&
              may(selected.company_id, selected.department_id))
          "
          type="primary"
          :loading="busy"
          @click="save"
          >儲存</el-button
        ></template
      ></el-dialog
    ></section
  >
</template>
<style scoped src="../finance/expenses.css"></style>
