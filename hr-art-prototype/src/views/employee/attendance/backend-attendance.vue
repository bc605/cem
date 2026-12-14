<script setup lang="ts">
  import HrPagedList from "../../hr/modules/hr-paged-list.vue"
  import { onMounted, ref, watch, computed } from 'vue'
  import { ElMessage } from 'element-plus'
  import {
    attendanceApi as api,
    dayNames,
    methodNames,
    today,
    type Policy,
    type Entry
  } from '@/api/hr/attendance-settings'
  import LeaveProofInput from '@/views/hr/attendance-management/leave-proof-input.vue'
  const props = defineProps<{panel?: 'home'|'leave'}>()
  const proof = ref<{ name: string; data: string }>()
  import JournalEditor from '@/views/hr/attendance-management/journal-editor.vue'
  import RecordDayDialog from '@/views/hr/attendance-management/record-day-dialog.vue'
  const writeJournal = ref(false),
    readJournal = ref(false)
  const date = ref(today()),
    policy = ref<Policy>(),
    entries = ref<Entry[]>([]),
    error = ref(''),
    busy = ref(false),
    who = ref({ id: '', name: '' })
  const pointId = ref<number>(),
    method = ref<'ip' | 'gps' | 'wifi'>('ip'),
    leaveOption = ref<string>(),
    start = ref(''),
    end = ref(''),
    reason = ref('')
  const until = ref(today())
  const optionKey = (l: Policy['leaves'][number]) => l.id + '/' + (l.key ?? '')
  const selectedLeave = computed(() =>
    policy.value?.leaves.find((l) => optionKey(l) === leaveOption.value)
  )
  watch([leaveOption, date], () => {
    proof.value = undefined
  })
  watch(date, (d) => {
    until.value = d
  })
  const methods = computed(
    () => policy.value?.points.find((p) => p.id === pointId.value)?.methods ?? []
  )
  watch(methods, (m) => {
    method.value = m.find((v) => v === 'ip') ?? m[0] ?? 'ip'
  })
  const labels = { pending: '待審核', approved: '已核准', rejected: '已駁回', withdrawn: '已撤回' }
  let requestNumber = 0
  async function load() {
    const token = ++requestNumber
    error.value = ''
    policy.value = undefined
    leaveOption.value = undefined
    try {
      if (!who.value.id) who.value = await api.self()
      const records = await api.entries(who.value.id)
      if (token !== requestNumber) return
      entries.value = records
      const result = await api.policy(who.value.id, date.value)
      if (token !== requestNumber) return
      policy.value = result
      pointId.value = result.points[0]?.id
      start.value = result.start
      end.value = result.end
    } catch (e) {
      if (token === requestNumber) error.value = (e as Error).message
    }
  }
  onMounted(load)
  watch(date, load)
  async function perform(action: () => Promise<unknown>, done: string) {
    if (busy.value) return
    busy.value = true
    try {
      await action()
      ElMessage.success(done)
      await load()
    } catch (e) {
      ElMessage.error((e as Error).message)
    } finally {
      busy.value = false
    }
  }
  function punch(action: 'in' | 'out') {
    const input = {
      employeeId: who.value.id,
      date: date.value,
      action,
      pointId: pointId.value,
      method: method.value
    }
    return perform(async () => {
      if (input.method === 'wifi') throw Error('此瀏覽器無法驗證 Wi-Fi 名稱')
      if (input.method === 'gps') {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
          navigator.geolocation
            ? navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: true,
                maximumAge: 0,
                timeout: 12000
              })
            : reject(Error('此裝置無法取得定位'))
        )
        return api.punch({ ...input, lat: pos.coords.latitude, lon: pos.coords.longitude })
      }
      return api.punch(input)
    }, '打卡完成')
  }
  function apply() {
    return perform(async () => {
      await api.apply({
        employeeId: who.value.id,
        date: date.value,
        until: until.value,
        proof: selectedLeave.value?.requiresProof ? proof.value : undefined,
        leaveId: selectedLeave.value?.id,
        memberKey: selectedLeave.value?.key,
        start: start.value,
        end: end.value,
        reason: reason.value
      })
      reason.value = ''
    }, '請假申請已送出')
  }
</script>
<template>
  <main class="self"
    ><header v-if="!props.panel"
      ><h1>我的出勤</h1><p>{{ who.name }} {{ who.id }}</p></header
    >
    <el-form v-if="props.panel!=='home'" inline
      ><el-form-item label="工作日"
        ><el-date-picker
          v-model="date"
          type="date"
          value-format="YYYY-MM-DD"
          :clearable="false" /></el-form-item
      ><el-button @click="load">重新整理</el-button></el-form
    >
    <el-alert v-if="error" type="warning" :title="error" :closable="false" />
    <template v-if="policy"
      ><el-card v-if="props.panel!=='leave'"
        ><h2>{{ policy.duty }}</h2
        ><p
          >{{ dayNames[policy.day]
          }}<span v-if="policy.holidayName"> · {{ policy.holidayName }}</span
          ><span v-if="policy.day === 'work'"> · {{ policy.start }}–{{ policy.end }}</span></p
        >
        <el-form label-position="top"
          ><el-form-item label="打卡點"
            ><el-select v-model="pointId"
              ><el-option
                v-for="p in policy.points"
                :key="p.id"
                :label="p.name"
                :value="p.id" /></el-select
          ></el-form-item>
          <el-form-item label="驗證方式"
            ><el-radio-group v-model="method"
              ><el-radio v-for="m in methods" :value="m" :key="m">{{
                methodNames[m]
              }}</el-radio></el-radio-group
            ></el-form-item
          >
          <p v-if="method === 'wifi'"
            >此瀏覽器無法驗證 Wi-Fi 名稱，請使用已開啟的其他方式或聯絡人資。</p
          >
          <el-button
            type="primary"
            :disabled="
              busy ||
              policy.day !== 'work' ||
              method === 'wifi' ||
              policy.punches.some((p) => p.action === 'in')
            "
            @click="punch('in')"
            >上班打卡</el-button
          ><el-button
            :disabled="
              busy ||
              method === 'wifi' ||
              !policy.punches.some((p) => p.action === 'in') ||
              policy.punches.some((p) => p.action === 'out')
            "
            @click="punch('out')"
            >下班打卡</el-button
          >
          <div v-if="policy.punches.some((p) => p.action === 'out')" class="my-3"
            ><el-button @click="writeJournal = true">撰寫工作日誌</el-button
            ><el-button @click="readJournal = true">查看當日紀錄</el-button></div
          >
          <JournalEditor
            v-model="writeJournal"
            :employee="who"
            :date="date"
            @saved="readJournal = true"
          />
          <RecordDayDialog
            v-model="readJournal"
            :employee-id="who.id"
            :name="who.name"
            :date="date"
          />
          <p v-for="p in policy.punches" :key="p.action"
            >{{ p.action === 'in' ? '上班' : '下班' }} ·
            {{ new Date(p.at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) }}</p
          ></el-form
        ></el-card
      >
      <el-card v-if="props.panel!=='home'"
        ><h2>請假申請</h2
        ><el-form label-position="top"
          ><el-form-item label="申請假別"
            ><el-select v-model="leaveOption"
              ><el-option
                v-for="l in policy.leaves"
                :key="optionKey(l)"
                :label="l.key ? l.name + ' · ' + l.groupName : l.name"
                :value="optionKey(l)" /></el-select
          ></el-form-item>
          <p v-if="selectedLeave"
            >可用額度：{{
              selectedLeave.remaining === null
                ? '依個案核對'
                : Number(selectedLeave.remaining.toFixed(3)) + ' 天'
            }}</p
          >
          <el-form-item label="結束日期（跨日按各工作日整班申請）"
            ><el-date-picker
              v-model="until"
              type="date"
              value-format="YYYY-MM-DD"
              :clearable="false"
          /></el-form-item>
          <div v-if="until === date" class="times"
            ><el-form-item label="開始"
              ><el-time-picker
                v-model="start"
                format="HH:mm"
                value-format="HH:mm"
                :clearable="false" /></el-form-item
            ><el-form-item label="結束"
              ><el-time-picker
                v-model="end"
                format="HH:mm"
                value-format="HH:mm"
                :clearable="false" /></el-form-item
          ></div>
          <LeaveProofInput v-if="selectedLeave?.requiresProof" :key="leaveOption" v-model="proof" />
          <el-form-item label="事由"
            ><el-input v-model="reason" maxlength="500" type="textarea" /></el-form-item
          ><el-button
            type="primary"
            :disabled="
              busy || !selectedLeave || !reason.trim() || (selectedLeave.requiresProof && !proof)
            "
            @click="apply"
            >送出申請</el-button
          ></el-form
        ></el-card
      ></template
    >
    <el-card v-if="!props.panel"
      ><h2>我的請假紀錄</h2
      ><HrPagedList :rows="entries" v-slot="{ pageRows }"><el-table :data="pageRows" empty-text="尚無申請"
        ><el-table-column prop="date" label="工作日" /><el-table-column
          prop="leaveName"
          label="假別"
        /><el-table-column prop="minutes" label="分鐘" /><el-table-column label="狀態"
          ><template #default="{ row }">{{
            labels[row.status as Entry['status']]
          }}</template></el-table-column
        ><el-table-column label="操作"
          ><template #default="{ row }"
            ><el-button
              v-if="row.status === 'pending'"
              link
              :disabled="busy"
              @click="
                perform(() => api.review(row.id, 'withdrawn', '本人撤回待審申請'), '申請已撤回')
              "
              >撤回</el-button
            ></template
          ></el-table-column
        ></el-table></HrPagedList
      ></el-card
    >
  </main>
</template>
<style scoped>
  .self:has(+ *) { margin:0 }
  .self {
    max-width: 880px;
    margin: auto;
    padding: 24px;
    display: grid;
    gap: 16px;
  }
  .self h1 {
    font-size: 26px;
  }
  .self h2 {
    font-size: 18px;
    margin-bottom: 14px;
  }
  .self p {
    margin: 8px 0;
    color: var(--el-text-color-secondary);
  }
  .times {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }
</style>
