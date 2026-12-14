<script setup lang="ts">
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { ref, watch, onActivated, computed } from 'vue'
  import { attendanceApi as api } from '@/api/hr/attendance-settings'
  import RecordToolbar from '../modules/record-toolbar.vue'
  const keyword = ref('')
  const props = defineProps<{
    employeeId?: string
    orgName: (type: 'company' | 'department' | 'team', id: number | null) => string
  }>()
  const revision = defineModel<number>('revision', { default: 0 })
  const kind = ref('')
  const emit = defineEmits<{ edit: [] }>()
  const rows = ref<Awaited<ReturnType<typeof api.employmentHistory>>>([]),
    error = ref('')
  async function load() {
    try {
      rows.value = await api.employmentHistory(props.employeeId)
      error.value = ''
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  watch([() => props.employeeId, revision], load, { immediate: true })
  onActivated(load)
  const fields: Record<string, string> = {
    companyId: '公司',
    departmentId: '部門',
    teamId: '組別',
    supervisorId: '主管',
    employmentStage: '身分',
    status: '狀態',
    title: '職務名稱',
    isTeamLeader: '組長',
    isDepartmentHead: '部門主管'
  }
  function label(key: string, v: unknown) {
    const units = { companyId: 'company', departmentId: 'department', teamId: 'team' } as const
    if (key in units && typeof v === 'number')
      return props.orgName(units[key as keyof typeof units], v)
    const labels: Record<string, string> = {
      active: '在職',
      on_leave: '留職停薪',
      departed: '離職',
      probation: '試用',
      regular: '正職'
    }
    if (typeof v === 'boolean') return v ? '是' : '否'
    return v == null ? '—' : (labels[String(v)] ?? String(v))
  }
  function changes(row: (typeof rows.value)[number]) {
    if (row.action === 'create') return '建立員工主檔'
    const prefix =
      row.action === 'scheduled' ? '待生效 · ' : row.action === 'failed' ? '待處理 · ' : ''
    return (
      prefix +
      Object.keys(fields)
        .filter((k) => row.before[k] !== row.after[k])
        .map((k) => fields[k] + '：' + label(k, row.before[k]) + ' → ' + label(k, row.after[k]))
        .join('、')
    )
  }
  function category(row: (typeof rows.value)[number]) {
    if (row.action === 'create') return '到職'
    if (row.before.status !== row.after.status)
      return (
        ({ departed: '離職', on_leave: '留停', active: '復職' } as Record<string, string>)[
          String(row.after.status)
        ] || '異動'
      )
    if (
      row.before.employmentStage !== row.after.employmentStage &&
      row.after.employmentStage === 'regular'
    )
      return '轉正'
    return '調動'
  }
  const filtered = computed(() =>
    rows.value.filter(
      (r) =>
        (!kind.value || kind.value === category(r)) &&
        [r.employeeName, r.employeeId, changes(r), r.reason, r.actor]
          .join(' ')
          .toLowerCase()
          .includes(keyword.value.trim().toLowerCase())
    )
  )
</script>
<template>
  <RecordToolbar title="任職異動" :embedded="!!employeeId">
    <el-input v-model="keyword" clearable placeholder="搜尋員工、異動內容或原因" />
    <el-select v-model="kind" clearable placeholder="全部異動類型" style="width: 180px">
      <el-option
        v-for="t in ['到職', '調動', '轉正', '留停', '復職', '離職']"
        :key="t"
        :value="t"
      />
    </el-select>
    <template #actions
      ><el-button type="primary" @click="emit('edit')">新增異動</el-button></template
    > </RecordToolbar
  ><el-alert v-if="error" :title="error" type="error"
    ><el-button link @click="load">重試</el-button></el-alert
  ><HrPagedList :rows="filtered" v-slot="{ pageRows }"><el-table :data="pageRows" empty-text="尚無任職異動"
    ><el-table-column v-if="!employeeId" prop="employeeName" label="員工" min-width="100" />
    <el-table-column v-if="!employeeId" prop="employeeId" label="工號" min-width="105" />
    <el-table-column prop="effectiveDate" label="生效日" width="115" />
    <el-table-column label="異動時間" min-width="155"
      ><template #default="{ row }">{{
        new Date(row.date).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })
      }}</template></el-table-column
    ><el-table-column label="異動內容" min-width="230"
      ><template #default="{ row }">{{ changes(row) }}</template></el-table-column
    ><el-table-column prop="reason" label="原因" /><el-table-column prop="actor" label="操作者"
  /></el-table></HrPagedList>
</template>
<style scoped>
  .actions {
    text-align: right;
    margin-bottom: 14px;
  }
</style>
