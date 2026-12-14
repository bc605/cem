<script setup lang="ts">
  import {adminMode,adminMay} from "@/api/admin"
  import { formalIdentity, may as employeeMay } from "@/api/hr/session"
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, ref, watch } from 'vue'
  import { useElementSize } from '@vueuse/core'
  import { useRoute, useRouter } from 'vue-router'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import {
    payroll,
    downloadBatch,
    type PayrollLine,
    type Batch,
    type SheetSection
  } from '@/api/hr/payroll'
  import { today } from '@/api/hr/attendance-settings'
  import { useHrStore } from '@/store/modules/hr'
  import { can } from '@/api/hr/permissions'
  import WorksheetEditor from './worksheet-editor.vue'
  import Boundary from '../modules/hr-access-boundary.vue'
  import RecordToolbar from '../modules/record-toolbar.vue'

  const payrollPage = ref<HTMLElement>()
  const { width: pageWidth } = useElementSize(payrollPage)
  const may=(key:Parameters<typeof employeeMay>[0])=>adminMode?adminMay(key):employeeMay(key)
  const route = useRoute(),
    router = useRouter(),
    store = useHrStore()
  const records = computed(() => route.name === 'HrPayrollRecords')
  const lastMonth = new Date(Date.parse(today().slice(0, 7) + '-01') - 86400000)
    .toISOString()
    .slice(0, 7)
  const month = ref(lastMonth),
    query = ref(''),
    company = ref(''), department=ref(''), team=ref(''),
    state = ref(''),
    tab = ref('lines')
  const rows = ref<PayrollLine[]>([]),
    batches = ref<Batch[]>([]),
    selected = ref<PayrollLine[]>([])
  const focus = ref<PayrollLine>(),
    detail = ref(false),
    exporting = ref(false),
    payDate = ref(today()),
    mixed = ref(false)
  const busy = ref(false),
    loading = ref(false),
    err = ref(''),
    reviewed = ref(false)
  const edit = ref<PayrollLine['adjustments']>({
    fields: {},
    addition: 0,
    deduction: 0,
    bonusLoss: 0,
    attendanceDeduction: null,
    reason: '',
    reviewedAttendance: ''
  })
  const revision = ref<Awaited<ReturnType<typeof payroll.revisions>>>([])
  const sections = ref<SheetSection[]>([]),
    layout = ref(false),
    releaseOpen = ref(false),
    releaseDay = ref(5),
    applyDefault = ref(false),
    releaseDate = ref(''),
    cashDate = ref(today())
  async function saveRelease() {
    await act(async () => {
      await payroll.save('publication', {
        month: month.value,
        day: releaseDay.value,
        asDefault: applyDefault.value
      })
      releaseOpen.value = false
    }, '已儲存公開日')
  }
  async function payCash() {
    const r = focus.value!
    await act(async () => {
      await ElMessageBox.confirm(
        '確認已給付 ' + r.snapshot.name + ' 現金 ' + money(r.snapshot.cash) + ' 元？',
        '登記已給付'
      )
      await payroll.save('cash-receipt', {
        month: month.value,
        id: r.snapshot.id,
        hash: r.hash,
        date: cashDate.value
      })
    }, '已登記現金給付')
  }
  const receiptNames: Record<string, string> = {
    exported: '已匯出',
    paid: '已入帳',
    returned: '已退件'
  }
  const money = (n: number) => n.toLocaleString('zh-TW')
  function status(r: PayrollLine) {
    if (r.settled && r.transferStatus === 'returned') return r.changed ? '已退件・需核對' : '已退件'
    if (r.changed) return r.settled ? '結算後異動' : '需重算'
    if (
      r.settled &&
      (!r.snapshot.transfer || r.transferStatus === 'paid') &&
      (!r.snapshot.cash || r.cashPaid)
    )
      return '已入帳'
    if (r.transferStatus === 'paid') return '現金待給付'
    if (r.settled && r.transferStatus) return receiptNames[r.transferStatus]
    if (r.settled) return '已確認'
    return r.snapshot.issues.length ? '待補資料' : '待確認'
  }
  const companies = computed(() => [...new Set(rows.value.map((r) => r.snapshot.company))])
  const departments=computed(()=>[...new Set(rows.value.filter(r=>!company.value || r.snapshot.company===company.value).map(r=>r.snapshot.department))])
  const teamName=(r:PayrollLine)=>r.snapshot.team || '未分組'
  const teams=computed(()=>[...new Set(rows.value.filter(r=>(!company.value || r.snapshot.company===company.value) && (!department.value || r.snapshot.department===department.value)).map(teamName))])
  watch(company,()=>{department.value='';team.value=''})
  watch(department,()=>{team.value=''})
  const visible = computed(() =>
    rows.value.filter(
      (r) =>
        (!records.value || r.settled) &&
        (!company.value || r.snapshot.company === company.value) &&
        (!department.value || r.snapshot.department===department.value) && (!team.value || teamName(r)===team.value) &&
        (!state.value || status(r) === state.value) &&
        [r.snapshot.name, r.snapshot.id, r.snapshot.department].some((v) =>
          v.includes(query.value.trim())
        )
    )
  )
  const totals=computed(()=>{
    let cost=0, net=0, unknownCost=false
    for(const {snapshot} of visible.value){
      if(typeof snapshot.sheet?.AO === 'number') cost+=snapshot.sheet.AO
      else unknownCost=true
      net+=snapshot.net
    }
    return {cost:unknownCost?'—':money(cost),net:money(net),pending:visible.value.filter(r=>r.changed || r.snapshot.issues.length).length}
  })
  const resultVersion = ref(0)
  watch(visible,()=>{resultVersion.value++; selected.value=[]},{flush:'sync'})
  const pickedTotal = computed(() => selected.value.reduce((s, r) => s + r.snapshot.transfer, 0))
  function eligible(r: PayrollLine) {
    return (
      !r.changed &&
      !r.snapshot.issues.length &&
      (records.value ? r.settled && (!r.transferStatus || r.transferStatus === 'returned') && r.snapshot.transfer > 0 : !r.settled)
    )
  }
  let seq = 0
  async function load() {
    const request = ++seq
    rows.value = []
    batches.value = []
    selected.value = []
    detail.value = false
    exporting.value = false
    err.value = ''
    if (adminMode||formalIdentity ? !may('payroll.view') : !can(store.role, 'payroll')) return
    loading.value = true
    try {
      const [l, b, groups, pub] = await Promise.all([
        payroll.month(month.value,records.value),
        records.value ? payroll.batches(month.value) : Promise.resolve([]),
        payroll.layout(),
        payroll.publication(month.value)
      ])
      if (request === seq) {
        sections.value = groups
        releaseDay.value = pub.day
        releaseDate.value = pub.date
        applyDefault.value = false
        rows.value = l
        batches.value = b
      }
    } catch (e) {
      if (request === seq) err.value = (e as Error).message
    } finally {
      if (request === seq) loading.value = false
    }
  }
  watch([month, records, () => store.role], load, { immediate: true })
  async function act(fn: () => Promise<unknown>, msg?: string) {
    if (busy.value) return
    busy.value = true
    try {
      await fn()
      if (msg) ElMessage.success(msg)
      await load()
    } catch (e) {
      if (e instanceof Error) ElMessage.error(e.message)
    } finally {
      busy.value = false
    }
  }
  async function open(r: PayrollLine) {
    preview.value = undefined
    focus.value = r
    correctionMonth.value = ''
    correctionReason.value = ''
    cashDate.value = today()
    edit.value = { ...r.adjustments, fields: { ...r.adjustments.fields } }
    reviewed.value = r.adjustments.reviewedAttendance === r.snapshot.attendanceHash
    detail.value = true
    revision.value = []
    try {
      const versions = await payroll.revisions(month.value, r.snapshot.id)
      if (focus.value === r) revision.value = versions
    } catch (e) {
      ElMessage.error((e as Error).message)
    }
  }
  const refs = () => selected.value.map((r) => ({ id: r.snapshot.id, hash: r.hash }))
  async function settle() {
    await act(async () => {
      await ElMessageBox.confirm(
        '結算所選 ' + selected.value.length + ' 位員工並保存本期明細？',
        '確認結算'
      )
      await payroll.save('settle', { month: month.value, rows: refs() })
    }, '已完成結算')
  }
  const preview = ref<PayrollLine['snapshot']>()
  let editRevision = 0
  watch([edit, reviewed], () => {
    editRevision++
    preview.value = undefined
  }, { deep: true, flush: 'sync' })
  const displayed = computed(() => preview.value ?? focus.value?.snapshot)
  const ledgerGroups = [
    { title: '薪資與加項', total: 'gross', entries: [['base','本薪'],['allowance','伙食與交通'],['bonus','全勤獎金'],['unused','特休未休'],['birthday','生日禮金'],['subsidy','勞健保補助'],['overtimePay','加班費'],['addition','其他加項'],['payAdjustment','當期調整']] },
    { title: '薪資扣項', total: 'deducted', entries: [['labor','勞保'],['health','健保'],['pension','勞退自提'],['leave','請假'],['late','遲到／早退'],['missed','缺卡'],['other','其他減項'],['deductAdjustment','當期調整']] }
  ] as const
  const ledger = computed(() => ledgerGroups.map(group => ({
    title: group.title, total: displayed.value?.[group.total] ?? 0,
    entries: group.entries.flatMap(([key, label]) => {
      const amount = displayed.value?.breakdown?.[key]
      return amount ? [{ label, amount }] : []
    })
  })))
  async function previewChanges() {
    if (!focus.value || busy.value) return
    busy.value = true
    try {
      const revisionAtRequest = editRevision
      const result = await payroll.preview({
        month: month.value,
        id: focus.value.snapshot.id,
        changes: { ...edit.value, reviewedAttendance: reviewed.value ? focus.value.snapshot.attendanceHash : '' }
      })
      if (revisionAtRequest === editRevision) preview.value = result
    } catch (e) {
      ElMessage.error((e as Error).message)
    } finally {
      busy.value = false
    }
  }
  async function recalc() {
    const r = focus.value!
    await act(
      () =>
        payroll.save('recalculate', {
          month: month.value,
          id: r.snapshot.id,
          hash: r.hash,
          changes: {
            ...edit.value,
            reviewedAttendance: reviewed.value ? r.snapshot.attendanceHash : ''
          }
        }),
      '已重算'
    )
  }
  async function reopen() {
    const r = focus.value!
    await act(async () => {
      const { value } = await ElMessageBox.prompt(
        '請填寫更正原因，原結算紀錄將保留。',
        '重開薪資',
        { inputPattern: /\S/ }
      )
      await payroll.save('reopen', { month: month.value, id: r.snapshot.id, reason: value })
    }, '已重開')
  }
  const correctionMonth = ref(''),
    correctionReason = ref('')
  async function correct() {
    const r = focus.value!
    await act(
      () =>
        payroll.save('corrections', {
          month: month.value,
          target: correctionMonth.value,
          id: r.snapshot.id,
          hash: r.currentHash,
          reason: correctionReason.value
        }),
      '差額已列入指定薪期，下次試算會帶入'
    )
  }
  function startExport() {
    mixed.value = false
    payDate.value = today()
    exporting.value = true
  }
  async function exportFile() {
    await act(async () => {
      const file = await payroll.export({
        month: month.value,
        date: payDate.value,
        rows: refs(),
        confirmMixed: mixed.value
      })
      downloadBatch(file, month.value)
      tab.value = 'batches'
    }, '已建立元大薪轉批次')
  }
  async function receive(batch: number, id: string, result: 'paid' | 'returned') {
    await act(async () => {
      await ElMessageBox.confirm(
        '確認 ' + id + ' 的銀行結果為「' + receiptNames[result] + '」？',
        '銀行回覆'
      )
      await payroll.save('receipt', { batch, id, status: result })
    })
  }
  async function redownload(id: number) {
    try {
      downloadBatch(await payroll.download(id), month.value)
    } catch (e) {
      ElMessage.error((e as Error).message)
    }
  }
</script>
<template>
  <main ref="payrollPage" class="hr-page"
    ><Boundary>
      <RecordToolbar :title="records ? '薪資紀錄' : '薪資作業'">
        <el-date-picker
          v-model="month"
          type="month"
          value-format="YYYY-MM"
          :clearable="false"
          aria-label="薪資月份"
          :disabled="busy"
        />
        <el-input v-model="query" placeholder="工號、姓名或部門" clearable /><el-select
          v-model="company"
          clearable
          placeholder="全部公司"
          style="width: 160px"
          ><el-option v-for="c in companies" :key="c" :value="c"
        /></el-select>
        <el-select v-model="department" clearable placeholder="全部部門" aria-label="部門" style="width:150px"><el-option v-for="d in departments" :key="d" :value="d"/></el-select>
        <el-select v-model="team" clearable placeholder="全部組別" aria-label="組別" style="width:150px"><el-option v-for="t in teams" :key="t" :value="t"/></el-select>
        <el-select v-model="state" clearable placeholder="全部狀態" style="width: 145px"
          ><el-option
            v-for="s in [
              '待補資料',
              '待確認',
              '需重算',
              '已確認',
              '結算後異動',
              '已匯出',
              '已退件',
              '已退件・需核對',
              '現金待給付',
              '已入帳'
            ]"
            :key="s"
            :value="s"
        /></el-select>
        <template #actions
          ><el-button v-if="may('payroll.publish')" :disabled="busy" @click="releaseOpen = true">薪資單公開日</el-button
          ><el-button :disabled="busy" @click="load">重新整理</el-button>
          <template v-if="!records"
            ><el-button
              :loading="busy"
              v-if="may('payroll.calculate')" @click="act(() => payroll.save('run', { month }), '已更新本期試算')"
              >試算本期</el-button
            ><el-button v-if="may('payroll.confirm')" type="primary" :disabled="busy || !selected.length" @click="settle"
              >確認所選（{{ selected.length }}）</el-button
            ></template
          >
          <el-button
            v-else-if="tab === 'lines' && may('payroll.export')"
            type="primary"
            :disabled="busy || !selected.length"
            @click="startExport"
            >匯出元大薪轉（{{ selected.length }}）</el-button
          ></template
        ></RecordToolbar
      >
      <el-alert v-if="err" type="error" :title="err" :closable="false" />
      <el-card shadow="never" v-loading="loading"
        ><el-tabs v-if="records" v-model="tab"
          ><el-tab-pane label="薪資明細" name="lines" /><el-tab-pane
            label="薪轉批次"
            name="batches"
        /></el-tabs>
        <div v-if="!records || tab==='lines'" class="results-bar"><el-radio-group v-if="!records" v-model="layout" class="view-switch"
          ><el-radio-button :value="false">薪資摘要</el-radio-button
          ><el-radio-button :value="true">試算表</el-radio-button></el-radio-group
        >
          <div class="totals"><small v-if="totals.pending">含 {{totals.pending}} 筆待核對</small><div><small>公司總費用</small><strong>{{totals.cost}}</strong></div><div><small>應領薪資總額</small><strong>{{totals.net}}</strong></div></div>
        </div>
        <HrPagedList v-if="!records || tab === 'lines'" :rows="visible" v-slot="{ pageRows }"><ArtTable height="auto"
          :data="pageRows"
          class="payroll-table" scrollbar-always-on show-overflow-tooltip :key="resultVersion"
          row-key="snapshot.id"
          @selection-change="selected = $event"
          empty-text="本期尚無符合條件的薪資資料"
        >
          <el-table-column type="selection" reserve-selection :fixed="pageWidth >= 520" :selectable="eligible" /><el-table-column
            prop="snapshot.id"
            label="工號"
            :fixed="pageWidth >= 520"
            min-width="148"><template #default="{row}">{{row.snapshot.sheet?.A??row.snapshot.id}}</template></el-table-column><el-table-column prop="snapshot.name" label="姓名" :fixed="pageWidth >= 740" min-width="116" />
          <template v-if="!records && layout"
            ><el-table-column v-for="g in sections" :key="g.name" :label="g.name"
              ><el-table-column
                v-for="c in g.columns.filter((c) => !['A', 'B'].includes(c.key))"
                :key="c.key"
                :label="c.label"
                :min-width="Math.max(124, c.label.length * 17 + 40)"
                ><template #default="{ row }">{{
                  row.snapshot.sheet?.[c.key] ?? '—'
                }}</template></el-table-column
              ></el-table-column
            ></template
          >
          <template v-else
            ><el-table-column
              prop="snapshot.department"
              label="部門"
              min-width="110"
            /><el-table-column
              v-for="[k, l] in [
                ['gross', '應發'],
                ['deducted', '代扣'],
                ['net', '實發'],
                ['transfer', '轉帳'],
                ['cash', '現金']
              ] as const"
              :key="k"
              :label="l"
              align="right"
              min-width="105"
              ><template #default="{ row }">{{
                row.snapshot.issues.length && !row.settled ? '—' : money(row.snapshot[k])
              }}</template></el-table-column
            > </template
          ><el-table-column label="狀態" min-width="124"
            ><template #default="{ row }"
              ><el-tag
                :type="
                  row.changed || row.snapshot.issues.length
                    ? 'warning'
                    : row.settled
                      ? 'success'
                      : 'info'
                "
                >{{ status(row) }}</el-tag
              ></template
            ></el-table-column
          >
          <el-table-column label="操作" :fixed="pageWidth >= 420 ? 'right' : false" width="100"
            ><template #default="{ row }"
              ><el-button link type="primary" @click="open(row)">查看明細</el-button></template
            ></el-table-column
          ></ArtTable
        ></HrPagedList>
        <HrPagedList v-else :rows="batches" v-slot="{ pageRows }"><ArtTable height="auto"  :data="pageRows" empty-text="本期尚無薪轉批次"
          ><el-table-column type="expand"
            ><template #default="{ row }"
              ><HrPagedList :rows="(row as Batch).transfers" v-slot="{ pageRows }"><ArtTable height="auto" :data="pageRows"
                ><el-table-column prop="id" label="工號" /><el-table-column
                  prop="amount"
                  label="薪轉額"
                /><el-table-column label="狀態"
                  ><template #default="t">{{
                    receiptNames[t.row.status]
                  }}</template></el-table-column
                ><el-table-column label="銀行回覆"
                  ><template #default="t"
                    ><template v-if="t.row.status === 'exported' && may('payroll.receipt')"
                      ><el-button link @click="receive(row.id, t.row.id, 'paid')"
                        >確認入帳</el-button
                      ><el-button link type="danger" @click="receive(row.id, t.row.id, 'returned')"
                        >登記退件</el-button
                      ></template
                    ></template
                  ></el-table-column
                ></ArtTable
              ></HrPagedList></template
            ></el-table-column
          ><el-table-column prop="id" label="批次" /><el-table-column
            prop="date"
            label="撥薪日期"
          /><el-table-column label="人數"
            ><template #default="{ row }">{{ row.transfers.length }}</template></el-table-column
          ><el-table-column prop="total" label="轉帳總額" /><el-table-column label="操作"
            ><template #default="{ row }"
              ><el-button v-if="may('payroll.export')" link @click="redownload(row.id)">下載原檔</el-button></template
            ></el-table-column
          ></ArtTable
        ></HrPagedList></el-card
      >

      <el-dialog v-model="releaseOpen" title="薪資單公開日" width="min(440px,94vw)"
        ><p>{{ month }} 薪資單目前預定 {{ releaseDate }} 公開</p
        ><el-form-item label="次月第幾日"
          ><el-input-number v-model="releaseDay" :min="1" :max="31" :precision="0" /></el-form-item
        ><el-checkbox v-model="applyDefault">後續新增薪期也使用此日期</el-checkbox
        ><template #footer
          ><el-button @click="releaseOpen = false">取消</el-button
          ><el-button type="primary" :loading="busy" @click="saveRelease"
            >儲存公開日</el-button
          ></template
        ></el-dialog
      >
      <el-drawer v-model="detail" size="min(990px,96vw)" title="薪資明細" class="pay-detail" :header-style="{marginBottom:'0',padding:'14px 20px'}" :body-style="{padding:'8px 20px 16px'}"
        ><template v-if="focus"
          ><header class="detail-heading">
            <div><small>{{month}} 薪資</small><h3>{{focus.snapshot.name}}</h3><span>{{focus.snapshot.id}} · {{focus.snapshot.department}}</span></div>
            <div class="detail-meta"><el-tag v-if="!focus.snapshot.issues.length" type="info">{{status(focus)}}</el-tag>
              <el-button v-if="adminMode?adminMay('people.view'):!formalIdentity" link type="primary" @click="router.push({ name: adminMode?'AdminPerson':'HrEmployeeProfile', params: { id: focus.snapshot.id } })">開啟員工主檔</el-button></div>
          </header>
          <el-alert
            v-if="focus.changed"
            type="warning"
            :closable="false"
            :title="'來源已變更，最新試算差額 ' + money(focus.delta) + ' 元'"
          />
          <small v-if="preview" class="preview-caption">試算預覽 · 尚未儲存</small>
          <div class="salary-strip"
            ><div
              v-for="[key, label] in [
                ['gross', '應發'],
                ['deducted', '扣項'],
                ['net', '實發'],
                ['transfer', '轉帳'],
                ['cash', '現金']
              ] as const"
              :key="key" :class="{primary:key==='net'}"
              ><small>{{ label }}</small
              ><strong>{{ money((preview ?? focus.snapshot)[key]) }}</strong></div
            ></div
          >
          <el-alert
            v-if="preview?.issues.length"
            type="warning"
            :title="preview.issues.join('、')"
            :closable="false"
          />
          <div class="ledger" v-if="displayed?.breakdown"><section v-for="group in ledger" :key="group.title">
              <header><h4>{{group.title}}</h4><b>{{money(group.total)}} 元</b></header>
              <dl v-if="group.entries.length"><template v-for="item in group.entries" :key="item.label"><dt>{{item.label}}</dt><dd>{{money(item.amount)}}</dd></template></dl>
              <p v-else>本期無金額</p>
            </section></div>
            <p v-else class="historic-note">本期保存的金額列於上方摘要。</p>
          <WorksheetEditor
            v-if="focus.snapshot.sheet"
            v-model="edit.fields"
            :sections="sections"
            :cells="preview?.sheet ?? focus.snapshot.sheet"
            :locked="focus.settled" :intervals="focus.snapshot.intervals"
          />
          <el-descriptions v-if="!focus.snapshot.sheet" title="歷史結算明細" border
            ><el-descriptions-item
              v-for="[label, value] in [
                ['實發', focus.snapshot.net],
                ['轉帳', focus.snapshot.transfer],
                ['現金', focus.snapshot.cash]
              ]"
              :key="label"
              :label="String(label)"
              >{{ value }}</el-descriptions-item
            ></el-descriptions
          >
          <el-collapse v-if="focus.snapshot.leaveItems.length"><el-collapse-item title="請假扣款依據"
              ><HrPagedList :rows="focus.snapshot.leaveItems" v-slot="{ pageRows }"><ArtTable height="auto" :data="pageRows"
                ><el-table-column prop="date" label="日期" /><el-table-column
                  prop="name"
                  label="假別" /><el-table-column prop="minutes" label="分鐘" /><el-table-column
                  prop="amount"
                  label="金額" /></ArtTable></HrPagedList></el-collapse-item
          ></el-collapse>
          <template v-if="!focus.settled"
            ><h4>核對與調整</h4>
            <el-form-item label="其他加項（含一次性獎金）"
              ><el-input-number v-model="edit.addition" :min="0" :precision="0"
            /></el-form-item>
            <ul
              ><li v-for="s in focus.snapshot.exceptions" :key="s">{{ s }}</li></ul
            ><el-checkbox v-if="focus.snapshot.exceptions.length" v-model="reviewed"
              >已逐項核對出勤並確認本期調整</el-checkbox
            ><el-input v-model="edit.reason" type="textarea" placeholder="調整或核對原因"
          /></template>
          <el-form-item
            v-if="may('payroll.receipt') && focus.settled && focus.snapshot.cash > 0 && !focus.cashPaid"
            label="現金給付日期"
            ><el-date-picker v-model="cashDate" value-format="YYYY-MM-DD" /><el-button
              :disabled="!cashDate || busy"
              @click="payCash"
              >登記現金已付</el-button
            ></el-form-item
          >
          <template v-if="focus.snapshot.corrections.length"
            ><h4>以前薪期差額</h4
            ><p v-for="(c, i) in focus.snapshot.corrections" :key="i"
              >{{ c.source }} · {{ money(c.amount) }} 元 · {{ c.reason }}</p
            ></template
          >
          <template v-if="focus.applied.length"
            ><h4>已安排差額</h4
            ><p v-for="(c, i) in focus.applied" :key="i"
              >{{ c.target }} · {{ money(c.amount) }} 元</p
            ></template
          >
          <template v-if="may('payroll.confirm') && (!focus.snapshot.transfer || focus.transferStatus === 'paid') && (!focus.snapshot.cash || focus.cashPaid) && focus.remaining"
            ><h4>入帳後差額 · {{ money(focus.remaining) }} 元</h4
            ><el-form-item label="補發或扣回薪期"
              ><el-date-picker
                v-model="correctionMonth"
                type="month"
                value-format="YYYY-MM" /></el-form-item
            ><el-input v-model="correctionReason" placeholder="差額原因" /><el-button
              :disabled="!correctionMonth || !correctionReason.trim() || busy"
              @click="correct"
              >列入指定薪期</el-button
            ></template
          >
          <template v-if="revision.length"
            ><h4>更正前紀錄</h4
            ><p v-for="r in revision" :key="r.at"
              >{{ r.at.slice(0, 10) }} · 原實發 {{ money(r.snapshot.net) }} 元 · {{ r.reason }}</p
            ></template
          ></template>
        <template #footer
          ><el-button @click="detail = false">關閉</el-button
          ><el-button v-if="focus && !focus.settled && may('payroll.calculate')" :disabled="busy" @click="previewChanges"
            >預覽試算</el-button
          ><el-button v-if="focus && !focus.settled && may('payroll.calculate')" type="primary" :loading="busy" @click="recalc"
            >儲存並重算</el-button
          ><el-button v-else-if="focus?.settled && may('payroll.confirm') && (!focus.transferStatus || focus.transferStatus === 'returned') && !focus.cashPaid" @click="reopen"
            >重開更正</el-button
          ></template
        ></el-drawer
      >
      <el-dialog v-model="exporting" title="匯出元大薪轉明細" width="min(700px,95vw)"
        ><el-form-item label="撥薪日"
          ><el-date-picker
            v-model="payDate"
            value-format="YYYY-MM-DD"
            :clearable="false" /></el-form-item
        ><HrPagedList :rows="selected" v-slot="{ pageRows }"><ArtTable height="auto" :data="pageRows" max-height="300"
          ><el-table-column prop="snapshot.id" label="工號" /><el-table-column
            prop="snapshot.name"
            label="姓名" /><el-table-column
            prop="snapshot.transfer"
            label="銀行轉帳" /><el-table-column prop="snapshot.cash" label="現金另付" /></ArtTable
        ></HrPagedList><p>共 {{ selected.length }} 人，轉帳總額 {{ money(pickedTotal) }} 元</p
        ><el-checkbox v-if="selected.some((r) => r.snapshot.cash > 0)" v-model="mixed"
          >確認以「現金另付」列於元大自訂項目，僅匯出轉帳額</el-checkbox
        ><template #footer
          ><el-button @click="exporting = false">取消</el-button
          ><el-button
            type="primary"
            :loading="busy"
            :disabled="selected.some((r) => r.snapshot.cash > 0) && !mixed"
            @click="exportFile"
            >產生 XLSX</el-button
          ></template
        ></el-dialog
      >
    </Boundary></main
  >
</template>
<style scoped>
  .results-bar,.detail-heading,.totals{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
  .results-bar,.detail-heading{justify-content:space-between;margin-bottom:16px}
  .totals{margin-left:auto;text-align:right;gap:24px}
  .totals small,.detail-heading small{color:var(--el-text-color-secondary);font-size:13px}
  .totals strong{display:block;font-size:20px;font-variant-numeric:tabular-nums}
  .detail-heading h3{margin:4px 0}
  .issues{border-left:3px solid var(--el-color-warning);background:var(--el-fill-color-light);padding:10px 16px;border-radius:5px;margin-bottom:8px}
  .issues ul{margin:6px 0 0;padding-left:18px;display:grid;gap:0 24px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
  .salary-strip { display:grid; grid-template-columns:repeat(5,minmax(90px,1fr)); overflow-x:auto; border:1px solid var(--el-border-color-light); border-radius:8px; margin:16px 0; }
  .preview-caption {display:block;color:var(--el-color-primary);text-align:right;}
  .salary-strip > div { padding:12px 14px; }
  .salary-strip .primary { background:var(--el-color-primary-light-9);color:var(--el-color-primary); }
  .detail-heading span,.ledger p,.historic-note {color:var(--el-text-color-secondary)}
  .detail-meta {display:grid;justify-items:end;gap:8px}
  .detail-heading h3{font-size:22px;color:var(--el-text-color-primary)}
  .ledger { display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,275px),1fr));gap:14px;margin-top:16px }
  .ledger section {border:1px solid var(--el-border-color-light);border-radius:8px;padding:16px}
  .ledger header {display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--el-border-color-lighter);padding-bottom:12px}
  .ledger h4,.ledger dd {margin:0}
  .ledger dl {display:grid;grid-template-columns:1fr auto;gap:10px;margin-bottom:0}
  .ledger dd {text-align:right;font-variant-numeric:tabular-nums}
  .issues ul {display:block}
  .payroll-table :deep(.cell){white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .payroll-table :deep(th .cell){word-break:keep-all}
  .detail-tabs :deep(.el-tabs__header){margin-bottom:12px}
  .salary-strip strong,
  .salary-strip small {
    display: block;
  }
  .salary-strip strong {
    font-size: 18px;
    font-variant-numeric: tabular-nums;
  }
  .view-switch {
    margin-bottom: 0;
  }
  .hr-page {
    min-width: 0;
  }
  :global(.pay-detail .el-drawer__header) { margin-bottom: 0; padding: 14px 20px; }
  .form-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
    gap: 12px;
  }
  h4 {
    margin: 20px 0 10px;
  }
  li {
    margin: 0.35em 0;
  }
  .el-alert {
    margin-bottom: 12px;
  }
</style>
