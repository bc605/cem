<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { ElMessage } from 'element-plus'
  import {
    attendanceApi as api,
    today,
    type RosterPerson,
    type Policy
  } from '@/api/hr/attendance-settings'
  import LeaveProofInput from './leave-proof-input.vue'
  const proof = ref<{ name: string; data: string }>()
  const props = defineProps<{
    mode: 'punch' | 'leave'
    people: RosterPerson[]
    fixedEmployee?: string
    month: string
  }>()
  const shown = defineModel<boolean>({ required: true })
  const emit = defineEmits<{ saved: [month: string] }>()
  const employee = ref(''),
    day = ref(''),
    action = ref<'in' | 'out'>('in'),
    time = ref(''),
    reason = ref(''),
    point = ref<number>(),
    choice = ref<number>(),
    start = ref(''),
    end = ref(''),
    policy = ref<Policy>(),
    error = ref(''),
    busy = ref(false)
  watch(shown, (open) => {
    if (open) {
      employee.value = props.fixedEmployee ?? ''
      day.value = today().startsWith(props.month) ? today() : props.month + '-01'
      action.value = 'in'
      reason.value = ''
      error.value = ''
    }
  })
  watch([employee, day, shown], async ([id, date, open], _, onCleanup) => {
    let active = true
    onCleanup(() => {
      active = false
    })
    policy.value = undefined
    point.value = undefined
    choice.value = undefined
    error.value = ''
    if (!id || !date || !open) return
    try {
      const result = await api.policy(id, date)
      if (!active) return
      policy.value = result
      point.value = result.points[0]?.id
      choice.value = result.leaves.length ? 0 : undefined
      start.value = result.start
      end.value = result.end
    } catch (e) {
      if (active) error.value = (e as Error).message
    }
  })
  watch([action, policy], () => {
    if (!policy.value) return
    const p = policy.value
    const isOut = action.value === 'out'
    const next = isOut && p.end < p.start
    const date = next
      ? new Date(Date.parse(day.value) + 86400000).toISOString().slice(0, 10)
      : day.value
    time.value = date + 'T' + (isOut ? p.end : p.start) + ':00'
  })
  const needsProof = computed(
    () => choice.value !== undefined && policy.value?.leaves[choice.value]?.requiresProof
  )
  watch([choice, employee, day, shown], () => {
    proof.value = undefined
  })
  const ready = computed(
    () =>
      !!reason.value.trim() &&
      policy.value?.day === 'work' &&
      (props.mode === 'punch'
        ? !!point.value && !!time.value
        : choice.value !== undefined &&
          (!needsProof.value || !!proof.value) &&
          !!start.value &&
          !!end.value)
  )
  async function save() {
    if (!ready.value || busy.value) return
    busy.value = true
    try {
      const common = { employeeId: employee.value, date: day.value, reason: reason.value.trim() }
      if (props.mode === 'punch')
        await api.manualPunch({
          ...common,
          pointId: point.value,
          action: action.value,
          at: time.value + '+08:00'
        })
      else {
        const leave = policy.value!.leaves[choice.value!]!
        await api.apply({
          ...common,
          leaveId: leave.id,
          proof: needsProof.value ? proof.value : undefined,
          memberKey: leave.key,
          start: start.value,
          end: end.value
        })
      }
      shown.value = false
      ElMessage.success('已新增紀錄')
      emit('saved', day.value.slice(0, 7))
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
</script>
<template>
  <el-dialog
    v-model="shown"
    :title="mode === 'punch' ? '新增人工打卡' : '新增請假紀錄'"
    width="min(580px,94vw)"
    :close-on-click-modal="false"
  >
    <el-form label-position="top"
      ><el-form-item label="人員" required
        ><el-select
          v-model="employee"
          :disabled="!!fixedEmployee"
          filterable
          placeholder="選擇姓名、暱稱或工號"
          ><el-option
            v-for="person in people"
            :key="person.id"
            :value="person.id"
            :label="
              [person.name, person.nickname, person.id].filter(Boolean).join(' · ')
            " /></el-select
      ></el-form-item>
      <el-form-item label="工作日期" required
        ><el-date-picker v-model="day" value-format="YYYY-MM-DD" :clearable="false"
      /></el-form-item>
      <template v-if="policy?.day === 'work'"
        ><template v-if="mode === 'punch'"
          ><el-form-item label="打卡點" required
            ><el-select v-model="point"
              ><el-option
                v-for="p in policy.points"
                :key="p.id"
                :value="p.id"
                :label="p.name" /></el-select
          ></el-form-item>
          <el-form-item label="卡別"
            ><el-radio-group v-model="action"
              ><el-radio-button value="in">上班</el-radio-button
              ><el-radio-button value="out">下班</el-radio-button></el-radio-group
            ></el-form-item
          ><el-form-item label="實際打卡時間（台灣時間）" required
            ><el-date-picker
              v-model="time"
              type="datetime"
              value-format="YYYY-MM-DDTHH:mm:ss" /></el-form-item
        ></template>
        <template v-else
          ><el-form-item label="假別" required
            ><el-select v-model="choice"
              ><el-option
                v-for="(leave, i) in policy.leaves"
                :key="i"
                :value="i"
                :label="[leave.groupName, leave.name].filter(Boolean).join(' · ')" /></el-select
          ></el-form-item>
          <el-form-item label="請假時段" required
            ><el-time-picker
              v-model="start"
              value-format="HH:mm"
              format="HH:mm"
              placeholder="開始時間" /><el-time-picker
              v-model="end"
              value-format="HH:mm"
              format="HH:mm"
              placeholder="結束時間" /></el-form-item
        ></template>
        <LeaveProofInput v-if="mode === 'leave' && needsProof" :key="choice" v-model="proof" />
        <el-form-item :label="mode === 'punch' ? '補登原因' : '請假事由'" required
          ><el-input v-model="reason" type="textarea" maxlength="500" /></el-form-item
      ></template>
      <el-alert
        v-if="policy && policy.day !== 'work'"
        title="該日未排定工作"
        type="info"
        :closable="false" /><el-alert v-if="error" :title="error" type="error" :closable="false"
    /></el-form>
    <template #footer
      ><el-button @click="shown = false">取消</el-button
      ><el-button type="primary" :loading="busy" :disabled="!ready" @click="save"
        >儲存</el-button
      ></template
    ></el-dialog
  >
</template>
