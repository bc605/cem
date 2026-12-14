<script setup lang="ts">
  import HrPagedList from '../modules/hr-paged-list.vue'
  import { ref, onMounted } from 'vue'
  import { useAttendanceApi } from '@/api/admin-attendance'
  const api = useAttendanceApi()
  import { type Setting } from '@/api/hr/attendance-settings'
  const props = defineProps<{ employeeId: string }>()
  const rows = ref<Awaited<ReturnType<typeof api.accessHistory>>>([])
  const settings = ref<Setting[]>([])
  const rules = ref<Awaited<ReturnType<typeof api.annualPolicies>>['rules']>([])
  const busy = ref(false),
    error = ref('')
  async function load() {
    busy.value = true
    error.value = ''
    try {
      const [history, catalog, annual] = await Promise.all([
        api.accessHistory(props.employeeId),
        api.settings(),
        api.annualPolicies(),
      ])
      rows.value = history
      settings.value = catalog
      rules.value = annual.rules
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
  onMounted(load)
  const labels: Record<string, string> = {
    remote: '遠端人員',
    remoteUntil: '遠端迄日',
    points: '授權打卡點',
    leaves: '假別群組',
    annualId: '特休規則',
    dutyId: '值班制度',
    dutyEnds: '值班結束日',
    ends: '值班結束日',
  }
  function display(key: string, value: unknown): string {
    if (key === 'remote') return value ? '是' : '否'
    if (key === 'remoteUntil') return String(value || '不限')
    if (Array.isArray(value)) return value.map((id) => display(key, id)).join('、') || '無'
    if (key === 'annualId')
      return (
        rules.value.find((r) => r.id === value)?.name ??
        (value ? '#' + value : '法定預設（週年制）')
      )
    if (key === 'ends' || key === 'dutyEnds') return String(value || '不限')
    const item = settings.value.find((s) => s.id === value)
    return item ? item.name + ' · v' + item.version : value ? '#' + value : '無'
  }
  function changes(row: (typeof rows.value)[number]) {
    return Object.keys(labels)
      .filter(
        (k) => k in row.after && JSON.stringify(row.before[k]) !== JSON.stringify(row.after[k])
      )
      .map((k) => ({
        label: labels[k],
        value:
          (k in row.before ? display(k, row.before[k]) + ' → ' : '') + display(k, row.after[k]),
      }))
  }
  const formatTime = (at: string) =>
    new Date(at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false })
</script>
<template>
  <el-alert v-if="error" type="error" :title="error" :closable="false"
    ><el-button link @click="load">重試</el-button></el-alert
  >
  <HrPagedList :rows="rows" v-slot="{ pageRows }"
    ><ArtTable height="auto" :loading="busy" :data="pageRows" empty-text="尚無出勤設定異動">
      <el-table-column label="修改時間" min-width="170"
        ><template #default="{ row }">{{
          row.at ? formatTime(row.at) : '未留存'
        }}</template></el-table-column
      >
      <el-table-column label="生效日期" prop="date" width="120" />
      <el-table-column label="異動內容" min-width="290"
        ><template #default="{ row }">
          <div v-for="item in changes(row)" :key="item.label"
            ><strong>{{ item.label }}</strong
            >　{{ item.value }}</div
          >
          <span v-if="!changes(row).length">沿用原設定</span>
        </template></el-table-column
      >
      <el-table-column label="異動原因" prop="reason" min-width="130" />
      <el-table-column label="修改人" prop="actor" min-width="135" /> </ArtTable
  ></HrPagedList>
</template>
