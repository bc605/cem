<script setup lang="ts">
  import AdminTablePanel from './admin-table-panel.vue'
  import { computed, ref, watch } from 'vue'
  import { useRoute } from 'vue-router'
  import { z } from 'zod'
  import { call, taipeiDate } from '@/api/crm'
  import { settlementWriter } from '@/api/settlement'
  import HrPagedList from '@/views/hr/modules/hr-paged-list.vue'
  const route = useRoute(),
    module = computed(() => (route.path.endsWith('calendar') ? 'calendar' : 'content')),
    kind = computed(() => (route.path.endsWith('handbooks') ? 'handbook' : 'announcement'))
  const title = computed(() =>
    module.value === 'calendar' ? '行事曆管理' : kind.value === 'handbook' ? '員工守則' : '公告管理'
  )
  const named = z.object({ id: z.number(), name: z.string() }),
    opts = z.object({
      companies: named.extend({ editable: z.boolean() }).array(),
      departments: named.extend({ company_id: z.number(), editable: z.boolean() }).array(),
      teams: named.extend({ department_id: z.number() }).array()
    })
  const item = z.object({
    id: z.number(),
    version: z.number(),
    companyId: z.number(),
    departmentId: z.number().nullable(),
    teamId: z.number().nullable(),
    title: z.string(),
    body: z.string(),
    start: z.string(),
    end: z.string().nullable(),
    state: z.string().optional(),
    ack: z.boolean().optional(),
    edition: z.number().optional(),
    acknowledged: z.number().optional(),
    recipients: z.number().optional(),
    filename: z.string().nullable().optional(),
    cancelled: z.boolean().optional()
  })
  type Item = z.infer<typeof item>
  const schema = z.object({
    items: item.array(),
    total: z.number(),
    holidays: z.object({ date: z.string(), name: z.string(), source: z.string() }).array().optional()
  })
  const options = ref<z.infer<typeof opts>>(),
    rows = ref<z.infer<typeof schema>>(),
    page = ref(1),
    size = ref(25),
    month = ref(taipeiDate().slice(0, 7)),
    dialog = ref(''),
    error = ref(''),
    busy = ref(false),
    current = ref<Item>(),
    write = settlementWriter()
  const blank = () => ({
    companyId: undefined as number | undefined,
    departmentId: null as number | null,
    teamId: null as number | null,
    title: '',
    body: '',
    start: new Date() as Date | null,
    end: null as Date | null,
    ack: false,
    attachment: undefined as { name: string; data: string } | undefined
  })
  const form = ref(blank())
  const editable = (r: Item) =>
    r.departmentId
      ? options.value?.departments.some((d) => d.id === r.departmentId && d.editable)
      : options.value?.companies.some((c) => c.id === r.companyId && c.editable)
  const anyEdit = computed(
    () =>
      options.value?.companies.some((c) => c.editable) ||
      options.value?.departments.some((d) => d.editable)
  )
  let generation = 0
  async function load() {
    const g = ++generation
    error.value = ''
    try {
      const q = new URLSearchParams({
        page: String(page.value),
        pageSize: String(size.value),
        month: month.value,
        kind: kind.value
      })
      const [o, r] = await Promise.all([
        call(opts, 'office-options?module=' + module.value),
        call(schema, (module.value === 'content' ? 'office-documents' : 'office-calendar') + '?' + q)
      ])
      if (g === generation) {
        options.value = o
        rows.value = r
      }
    } catch (e) {
      if (g === generation) {
        rows.value = undefined
        error.value = (e as Error).message
      }
    }
  }
  watch([module, kind, month, size], () => (page.value = 1))
  watch([module, kind, month, size, page], load, { immediate: true })
  function open(mode: string, r?: Item) {
    error.value = ''
    current.value = r
    form.value = {
      ...blank(),
      companyId:
        options.value?.departments.find((d) => d.editable)?.company_id ??
        options.value?.companies.find((c) => c.editable)?.id
    }
    if (r)
      Object.assign(form.value, r, { start: new Date(r.start), end: r.end ? new Date(r.end) : null })
    if (module.value === 'calendar' && !form.value.end) form.value.end = new Date(Date.now() + 3600000)
    dialog.value = mode
  }
  async function fileChanged(file: { raw?: File }) {
    if (!file.raw) return
    try {
      if (file.raw.size > 5242880) throw Error('請選擇 5 MB 以內 PDF')
      const raw = file.raw
      const data = await new Promise<string>((res, rej) => {
        const r = new FileReader()
        r.onload = () => res(String(r.result).split(',')[1]!)
        r.onerror = rej
        r.readAsDataURL(raw)
      })
      form.value.attachment = { name: raw.name, data }
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  async function download(r: Item) {
    try {
      const f = await call(
        z.object({ name: z.string(), data: z.string() }),
        'office-documents/' + r.id + '/attachment'
      )
      const el = document.createElement('a')
      el.href = 'data:application/pdf;base64,' + f.data.replace(/\s/g, '')
      el.download = f.name
      el.click()
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  async function submit() {
    if (busy.value) return
    busy.value = true
    const r = current.value
    try {
      if (['發布', '下架'].includes(dialog.value)) {
        await write(z.object({ ok: z.boolean() }), 'office-documents/' + r!.id + '/state', {
          version: r!.version,
          state: dialog.value === '發布' ? 'published' : 'withdrawn'
        })
      } else {
        if (!form.value.start) throw Error('請選擇開始時間')
        const payload = {
          ...form.value,
          start: form.value.start.toISOString(),
          end: form.value.end?.toISOString() ?? null,
          kind: kind.value,
          id: dialog.value === '建立新版' ? undefined : r?.id,
          previousId: dialog.value === '建立新版' ? r?.id : undefined,
          version: r?.version,
          cancelled: dialog.value === '取消活動'
        }
        await write(
          z.object({ id: z.number() }),
          module.value === 'content' ? 'office-documents' : 'office-calendar',
          payload
        )
      }
      dialog.value = ''
      await load()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  const states: Record<string, string> = { published: '已發布', draft: '草稿', withdrawn: '已下架' }
  function resetCompanyFields() {
    form.value.departmentId = null
    form.value.teamId = null
  }
</script>
<template>
  <section class="finance-page"
    ><header class="bar"><h1>{{ title }}</h1></header><el-alert v-if="error && !dialog" :title="error" type="error" />
    <el-date-picker
      v-if="module === 'calendar'"
      v-model="month"
      type="month"
      value-format="YYYY-MM"
      :clearable="false"
    />
    <AdminTablePanel @refresh="load" >
      <template #actions><el-button v-if="anyEdit" type="primary" @click="open('新增')">{{ module === 'calendar' ? '新增活動' : '新增草稿' }}</el-button></template>
      <ArtTable height="auto" :data="rows?.items || []"
      ><el-table-column label="標題" min-width="170"
        ><template #default="{ row }"
          ><el-button link type="primary" @click="open('查看', row)">{{
            row.title
          }}</el-button></template
        ></el-table-column
      ><el-table-column label="適用範圍"
        ><template #default="{ row }"
          >{{ options?.companies.find((c) => c.id === row.companyId)?.name }}
          {{ options?.departments.find((d) => d.id === row.departmentId)?.name }}</template
        ></el-table-column
      ><el-table-column label="開始時間"
        ><template #default="{ row }">{{
          new Date(row.start).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })
        }}</template></el-table-column
      ><el-table-column label="狀態"
        ><template #default="{ row }">{{
          row.state ? states[row.state] : row.cancelled ? '已取消' : '已排定'
        }}</template></el-table-column
      >
      <template v-if="module === 'content'"
        ><el-table-column prop="edition" label="版本" width="70" /><el-table-column label="已簽收／對象"
          ><template #default="{ row }">{{
            row.ack ? row.acknowledged + ' / ' + row.recipients : '—'
          }}</template></el-table-column
        ></template
      >
      <el-table-column label="操作" min-width="190"
        ><template #default="{ row }"
          ><template v-if="editable(row)"
            ><el-button
              v-if="row.state === 'draft' || (module === 'calendar' && !row.cancelled)"
              link
              @click="open('編輯', row)"
              >編輯</el-button
            ><el-button
              v-if="module === 'calendar' && !row.cancelled"
              link
              @click="open('取消活動', row)"
              >取消活動</el-button
            ><el-button v-if="row.state === 'draft'" type="primary" link @click="open('發布', row)"
              >發布</el-button
            ><el-button v-if="row.state === 'published'" link @click="open('下架', row)">下架</el-button
            ><el-button v-if="row.state && row.state !== 'draft'" link @click="open('建立新版', row)"
              >建立新版</el-button
            ></template
          ></template
        ></el-table-column
      ></ArtTable
    >
    <el-pagination
      v-model:current-page="page"
      v-model:page-size="size"
      :page-sizes="[25, 50, 100]"
      :total="rows?.total || 0"
      layout="total,sizes,prev,pager,next"
    />
    </AdminTablePanel>
    <template v-if="module === 'calendar'"
      ><h2>本月國定假日</h2
      ><HrPagedList :rows="rows?.holidays || []"
        ><template #default="{ pageRows }"
          ><ArtTable :data="pageRows" height="auto"
            ><el-table-column prop="date" label="日期" /><el-table-column
              prop="name"
              label="假日"
            /><el-table-column label="來源"
              ><template #default="{ row }"
                ><a :href="row.source" target="_blank" rel="noopener">公告來源</a></template
              ></el-table-column
            ></ArtTable
          ></template
        ></HrPagedList
      ></template
    >
    <el-dialog :model-value="!!dialog" :title="dialog" @close="dialog = ''" width="min(720px,95vw)"
      ><el-alert v-if="error" :title="error" type="error" />
      <template v-if="dialog === '查看'"
        ><h2>{{ current?.title }}</h2
        ><p style="white-space: pre-wrap">{{ current?.body }}</p
        ><el-button v-if="current?.filename" @click="download(current)">{{
          current.filename
        }}</el-button></template
      >
      <p v-else-if="['發布', '下架', '取消活動'].includes(dialog)"
        >確認{{ dialog }}「{{ current?.title }}」？</p
      >
      <el-form v-else label-position="top"
        ><div class="grid"
          ><el-form-item label="公司"
            ><el-select
              v-model="form.companyId"
              @change="resetCompanyFields"
              ><el-option
                v-for="c in options?.companies"
                :key="c.id"
                :value="c.id"
                :label="c.name" /></el-select></el-form-item
          ><el-form-item label="部門"
            ><el-select
              v-model="form.departmentId"
              clearable
              :value-on-clear="null"
              placeholder="全公司"
              @change="form.teamId = null"
              ><el-option
                v-for="d in options?.departments.filter(
                  (d) => d.editable && d.company_id === form.companyId
                )"
                :key="d.id"
                :value="d.id"
                :label="d.name" /></el-select></el-form-item
          ><el-form-item label="組別"
            ><el-select clearable :value-on-clear="null" v-model="form.teamId" placeholder="全部"
              ><el-option
                v-for="t in options?.teams.filter((t) => t.department_id === form.departmentId)"
                :key="t.id"
                :value="t.id"
                :label="t.name" /></el-select></el-form-item></div
        ><el-form-item label="標題"><el-input v-model="form.title" /></el-form-item
        ><el-form-item label="內容"
          ><el-input type="textarea" :rows="4" v-model="form.body" /></el-form-item
        ><div class="grid"
          ><el-form-item label="開始時間"
            ><el-date-picker v-model="form.start" type="datetime" /></el-form-item
          ><el-form-item label="結束時間"
            ><el-date-picker v-model="form.end" type="datetime" /></el-form-item
        ></div>
        <template v-if="module === 'content'"
          ><el-checkbox v-model="form.ack">需要簽收</el-checkbox
          ><el-upload
            :auto-upload="false"
            accept="application/pdf"
            :show-file-list="false"
            @change="fileChanged"
            ><el-button>選擇 PDF 附件</el-button>
            {{ form.attachment?.name || current?.filename }}</el-upload
          ></template
        ></el-form
      >
      <template #footer
        ><el-button @click="dialog = ''">關閉</el-button
        ><el-button v-if="dialog !== '查看'" type="primary" :loading="busy" @click="submit">{{
          ['發布', '下架', '取消活動'].includes(dialog) ? '確認' : '儲存'
        }}</el-button></template
      ></el-dialog
    ></section
  >
</template>
<style scoped src="../finance/expenses.css"></style>
