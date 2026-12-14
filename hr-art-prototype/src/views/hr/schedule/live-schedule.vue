<script setup lang="ts">
  import AdminTablePanel from '@/views/workbench/admin-table-panel.vue'
  import { formalIdentity, fetchCandidates, may } from '@/api/hr/session'
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, ref, watch } from 'vue'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { useRoute } from 'vue-router'
  import {
    today,
    type Setting,
    type Assignment
  } from '@/api/hr/attendance-settings'
  import RecordToolbar from '../modules/record-toolbar.vue'
  import HrAccessBoundary from '../modules/hr-access-boundary.vue'
  import {useAttendanceApi,useAttendanceContext,getCandidates} from '@/api/admin-attendance'
  import {adminMay} from '@/api/admin'
  const api=useAttendanceApi(),ctx=useAttendanceContext()
  function can(key:string,row?:{companyId?:number|null;departmentId?:number|null}){return ctx?(row?ctx.can(key,{companyId:row.companyId??null,departmentId:row.departmentId}):adminMay(key)):may(key==='attendance.review'?key:'schedule.publish')}
  const publishable=computed(()=>visible.value.filter(r=>(r.status==='draft'||r.status==='approved')&&can('schedule.publish',r)))
  const formalCandidates=ref<{id:string;name:string;dutyName?:string;starts:string;ends:string|null}[]>([])
  const route = useRoute()
  const review = computed(() => route.name === 'HrScheduleReview')
  const month = ref(today().slice(0, 7)),
    keyword = ref(''),
    state = ref(''),
    busy = ref(false),
    error = ref('')
  const rows = ref<Awaited<ReturnType<typeof api.scheduleDays>>>([])
  const assignments = ref<Assignment[]>([]),
    settings = ref<Setting[]>([])
  const dialog = ref(false),
    kind = ref<'work' | 'rest'>('work'),
    employeeId = ref(''),
    dates = ref<string[]>([]),
    reason = ref('')
  watch(()=>[route.query.month,route.query.status,route.name],()=>{
    if(typeof route.query.month==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(route.query.month)) month.value=route.query.month
    if(route.query.status==='pending') state.value='pending'
  },{immediate:true})
  const labels = { draft: '草稿', pending: '待審核', approved: '已核准待發布', published: '已發布', rejected: '已駁回', superseded: '已被新版取代' }
  const statusLabel = (s: keyof typeof labels) => labels[s]
  const visible = computed(() =>
    rows.value.filter(
      (r) =>
        (!keyword.value || (r.employeeName + r.employeeId).includes(keyword.value.trim())) &&
        (!state.value || r.status === state.value)
    )
  )
  const duties = computed(
    () =>
      new Map(
        settings.value
          .filter(
            (s) =>
              s.status === 'published' && s.config.kind === 'duty' && s.config.mode === 'scheduled'
          )
          .map((s) => [s.id, s])
      )
  )
  const candidates = computed(() => (ctx || formalIdentity) ? Array.from(new Map(formalCandidates.value.map(p=>[p.id,p.name])).entries()) :
    Array.from(
      new Map(
        assignments.value
          .filter((a) => duties.value.has(a.dutyId) && (!a.ends || a.ends >= today()))
          .map((a) => [a.employeeId, a.employeeName])
      ).entries()
    )
  )
  let request = 0
  async function load() {
    const seq = ++request
    error.value = ''
    try {
      const result = await api.scheduleDays(month.value, review.value ? 'rest' : undefined)
      if (seq === request) rows.value = result
    } catch (e) {
      if (seq === request) {
        rows.value = []
        error.value = (e as Error).message
      }
    }
  }
  watch([month, review], load, { immediate: true })
  async function open(k: 'work' | 'rest') {
    try {
      if(ctx) formalCandidates.value=await getCandidates()
      else if(formalIdentity) formalCandidates.value=await fetchCandidates()
      else [assignments.value, settings.value] = await Promise.all([api.assignments(), api.settings()])
      kind.value = k
      employeeId.value = ''
      dates.value = []
      reason.value = ''
      dialog.value = true
    } catch (e) {
      ElMessage.error((e as Error).message)
    }
  }
  function duty(date: string) {
    if(ctx||formalIdentity){const item=formalCandidates.value.find(p=>p.id===employeeId.value && p.starts<=date && (!p.ends||p.ends>=date));return item && {name:item.dutyName||'適用排班制度'}}
    const a = assignments.value.find(
      (a) => a.employeeId === employeeId.value && a.starts <= date && (!a.ends || a.ends >= date)
    )
    return a && duties.value.get(a.dutyId)
  }
  async function save() {
    if (!employeeId.value || !dates.value?.length || dates.value.some((d) => !duty(d))) {
      ElMessage.warning('請選擇員工及具有排班制指派的日期')
      return
    }
    if(ctx && !reason.value.trim())return ElMessage.warning('請填寫排班或排休原因')
    busy.value = true
    try {
      await api.scheduleCreate({
        employeeId: employeeId.value,
        dates: dates.value,
        kind: kind.value,
        reason: reason.value
      })
      dialog.value = false
      month.value = dates.value[0].slice(0, 7)
      await load()
      ElMessage.success(kind.value === 'work' ? '排班草稿已儲存' : '排休已送審')
    } catch (e) {
      ElMessage.error((e as Error).message)
    } finally {
      busy.value = false
    }
  }
  async function decide(ids: number[], action: 'publish' | 'approve' | 'reject' | 'remove') {
    let opinion = ''
    try {
      if (ctx || action === 'approve' || action === 'reject')
        opinion = (
          await ElMessageBox.prompt(
            ctx?'請填寫本次操作原因':'請填寫審核意見',
            ctx?(action==='publish'?'發布 '+ids.length+' 筆班次':'移除排班草稿'):action === 'approve' ? '核准排休' : '駁回排休',
            { inputPattern: /\S/, inputErrorMessage: '必填' }
          )
        ).value
      else
        await ElMessageBox.confirm(
          action === 'publish' ? '發布選取範圍內的 ' + ids.length + ' 筆班次？' : '移除此草稿？',
          '確認操作'
        )
      busy.value = true
      await api.scheduleDecide(ids, action, opinion)
      await load()
      ElMessage.success('已更新')
    } catch (e) {
      if (e instanceof Error) ElMessage.error(e.message)
    } finally {
      busy.value = false
    }
  }
</script>
<template>
  <main class="hr-page"><component :is="ctx ? 'div' : HrAccessBoundary">
      <RecordToolbar :title="review ? '排班審核' : '排班管理'">
        <el-input v-model="keyword" placeholder="搜尋姓名或工號" clearable />
        <el-date-picker
          v-model="month"
          type="month"
          value-format="YYYY-MM"
          :clearable="false"
          aria-label="月份"
        />
        <el-select v-model="state" clearable placeholder="全部狀態" style="width: 145px">
          <el-option
            v-for="key in review
              ? (['pending', 'approved', 'published', 'rejected', 'superseded'] as const)
              : (['draft', 'pending', 'approved', 'published', 'rejected', 'superseded'] as const)"
            :key="key"
            :value="key"
            :label="statusLabel(key)"
          />
        </el-select>
        <template v-if="!review && (can('attendance.create')||can('schedule.publish'))" #actions>
          <el-button
            v-if="can('schedule.publish')" :disabled="busy || !publishable.length"
            @click="
              decide(
                publishable.map((r) => r.id),
                'publish'
              )
            "
            >發布待發布班表</el-button
          >
          <el-button v-if="can('attendance.create')" @click="open('rest')">申請排休</el-button
          ><el-button type="primary" v-if="can('attendance.create')" @click="open('work')">新增排班</el-button>
        </template>
      </RecordToolbar>
      <el-alert v-if="error" :title="error" type="error"
        ><el-button link @click="load">重新載入</el-button></el-alert
      >
      <AdminTablePanel @refresh="load">
        <template #actions><el-tag round effect="plain">共 {{ visible.length }} 筆</el-tag></template>
        <HrPagedList :rows="visible" v-slot="{ pageRows }"><ArtTable height="auto" :data="pageRows" empty-text="本月沒有符合條件的紀錄">
          <el-table-column prop="employeeName" label="姓名" /><el-table-column
            prop="employeeId"
            label="工號"
          />
          <el-table-column prop="date" label="日期" width="125" /><el-table-column
            prop="dutyName"
            label="值班制度"
          />
          <el-table-column label="類型" width="75"
            ><template #default="{ row }">{{
              row.kind === 'work' ? '上班' : '排休'
            }}</template></el-table-column
          >
          <el-table-column label="狀態" width="132"
            ><template #default="{ row }">{{
              statusLabel(row.status)
            }}</template></el-table-column
          >
          <el-table-column prop="reason" label="原因" /><el-table-column
            v-if="review"
            prop="opinion"
            label="審核意見"
          />
          <el-table-column fixed="right" label="操作" width="125"
            ><template #default="{ row }">
              <template v-if="review && may('attendance.review') && row.status === 'pending'"
                ><el-button
                  link
                  type="primary"
                  :disabled="busy"
                  @click="decide([row.id], 'approve')"
                  >核准</el-button
                ><el-button link type="danger" :disabled="busy" @click="decide([row.id], 'reject')"
                  >駁回</el-button
                ></template
              >
              <el-button v-else-if="!review && can('schedule.publish',row) && ['draft','approved'].includes(row.status)" link type="primary" :disabled="busy" @click="decide([row.id], 'publish')">發布</el-button>
              <el-button
                v-if="!review && can('attendance.edit',row) && row.status === 'draft'"
                link
                @click="decide([row.id], 'remove')"
                >移除草稿</el-button
              >
            </template></el-table-column
          >
        </ArtTable></HrPagedList></AdminTablePanel
      >
      <el-dialog
        v-model="dialog"
        :title="kind === 'work' ? '新增排班草稿' : '申請下月排休'"
        width="min(520px,95vw)"
      >
        <el-form label-position="top"
          ><el-form-item label="員工" required
            ><el-select v-model="employeeId" filterable no-data-text="尚無適用排班制度的員工"
              ><el-option
                v-for="[id, n] in candidates"
                :key="id"
                :value="id"
                :label="n + ' · ' + id" /></el-select
          ></el-form-item>
          <el-form-item label="日期（可複選）" required
            ><el-date-picker v-model="dates" type="dates" value-format="YYYY-MM-DD"
          /></el-form-item>
          <div v-for="d in dates" :key="d">{{ d }}　{{ duty(d)?.name || '當天無適用制度' }}</div>
          <el-form-item v-if="ctx || kind === 'rest'" :label="kind==='rest'?'申請原因':'排班原因'" required
            ><el-input v-model="reason" type="textarea"
          /></el-form-item> </el-form
        ><template #footer
          ><el-button @click="dialog = false">取消</el-button
          ><el-button type="primary" :loading="busy" @click="save">{{
            kind === 'work' ? '儲存草稿' : '送審'
          }}</el-button></template
        >
      </el-dialog>
    </component></main>
</template>
<style lang="scss" scoped>
  @use '../style';
</style>
