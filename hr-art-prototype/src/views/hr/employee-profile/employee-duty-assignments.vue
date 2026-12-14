<script setup lang="ts">
  import HrPagedList from "../modules/hr-paged-list.vue"
  import { computed, onMounted, ref } from 'vue'
  import { ElMessage } from 'element-plus'
  import type { ApiEmployee } from '@/api/hr/backend-core'
  import {
    attendanceApi as api,
    today,
    type Setting,
    type Assignment
  } from '@/api/hr/attendance-settings'

  const props = defineProps<{ person: ApiEmployee; section: 'settings' | 'records' }>()
  const duties = ref<Setting[]>([])
  const rows = ref<Assignment[]>([])
  const loading = ref(false)
  const saving = ref(false)
  const error = ref('')
  const dialog = ref(false)
  const ending = ref<Assignment>()
  const dutyId = ref<number>()
  const starts = ref('')
  const ends = ref<string | null>(null)
  const message = ref('')
  const selected = computed(() => duties.value.find((s) => s.id === dutyId.value))
  const choices = computed(() =>
    duties.value.filter(
      (s) => s.status === 'published' && (!s.ends || s.ends >= props.person.hireDate)
    )
  )
  async function load() {
    loading.value = true
    error.value = ''
    try {
      const [settings, list] = await Promise.all([api.settings(), api.assignments(props.person.id)])
      duties.value = settings.filter((s) => s.config.kind === 'duty')
      rows.value = list
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }
  onMounted(load)
  function dutyName(id: number) {
    const s = duties.value.find((s) => s.id === id)
    return s ? s.name + ' · v' + s.version : '制度 #' + id
  }
  function selectDuty() {
    const s = selected.value
    if (!s) return
    const minimum = [props.person.hireDate, s.starts].sort().at(-1)!
    starts.value = [minimum, s.ends && s.ends < today() ? s.ends : today()].sort().at(-1)!
    ends.value = s.ends
  }
  function open(row?: Assignment) {
    ending.value = row
    dutyId.value = row?.dutyId
    starts.value = row?.starts || today()
    ends.value = row?.ends ?? (row ? [today(), row.starts].sort().at(-1)! : null)
    message.value = ''
    dialog.value = true
  }
  async function save() {
    if (saving.value) return
    message.value = ''
    if (!selected.value || !starts.value || (ending.value && !ends.value)) {
      message.value = '請填寫制度及適用日期'
      return
    }
    if (ends.value && ends.value < starts.value) {
      message.value = '結束日不可早於開始日'
      return
    }
    saving.value = true
    try {
      if (ending.value && ends.value) await api.endAssignment(ending.value.id, ends.value)
      else
        await api.assign({
          employeeId: props.person.id,
          dutyId: dutyId.value,
          starts: starts.value,
          ends: ends.value
        })
      dialog.value = false
      ElMessage.success('值班指派已儲存')
      await load()
    } catch (e) {
      message.value = (e as Error).message
    } finally {
      saving.value = false
    }
  }
</script>
<template>
  <div class="assignment-heading">
    <h3>{{ section === 'settings' ? '值班指派' : '值班指派紀錄' }}</h3>
    <el-button
      v-if="section === 'settings'"
      type="primary"
      :disabled="person.status !== 'active' || loading || !!error"
      @click="open()"
      >＋ 新增指派</el-button
    >
  </div>
  <el-alert v-if="error" :title="error" type="error" :closable="false"
    ><el-button link @click="load">重試</el-button></el-alert
  >
  <HrPagedList :rows="section === 'records' ? rows : rows.filter(r => !r.ends || r.ends >= today())" v-slot="{ pageRows }"><el-table v-loading="loading" :data="pageRows"
    :empty-text="section === 'records' ? '此員工尚無值班指派紀錄' : '目前沒有生效中或待生效的指派'">
    <el-table-column label="值班制度" min-width="180"
      ><template #default="{ row }">{{ dutyName(row.dutyId) }}</template></el-table-column
    >
    <el-table-column label="開始日" prop="starts" min-width="110" />
    <el-table-column label="結束日" min-width="110"
      ><template #default="{ row }">{{ row.ends || '不限' }}</template></el-table-column
    >
    <el-table-column label="狀態" width="100"
      ><template #default="{ row }"
        ><el-tag
          :type="row.starts > today() || (row.ends && row.ends < today()) ? 'info' : 'success'"
          >{{
            row.starts > today() ? '待生效' : row.ends && row.ends < today() ? '已結束' : '適用中'
          }}</el-tag
        ></template
      ></el-table-column
    >
    <el-table-column v-if="section === 'settings'" label="操作" width="120"
      ><template #default="{ row }"
        ><el-button link type="primary" @click="open(row)">設定結束日</el-button></template
      ></el-table-column
    >
  </el-table></HrPagedList>
  <el-dialog
    v-model="dialog"
    :title="ending ? '設定指派結束日' : '新增值班指派'"
    width="min(500px,95vw)"
    :close-on-click-modal="false"
    append-to-body
  >
    <p class="employee-name">{{ person.name }} · {{ person.id }}</p>
    <el-form label-position="top" :disabled="saving">
      <el-form-item label="值班制度" required>
        <span v-if="ending">{{ dutyName(ending.dutyId) }}</span>
        <el-select
          v-else
          v-model="dutyId"
          filterable
          placeholder="選擇已發布制度"
          no-data-text="尚無已發布的適用制度"
          @change="selectDuty"
        >
          <el-option v-for="s in choices" :key="s.id" :value="s.id" :label="dutyName(s.id)" />
        </el-select>
      </el-form-item>
      <div class="period">
        <el-form-item label="開始日" required
          ><el-date-picker
            v-model="starts"
            :disabled="!!ending"
            :clearable="false"
            value-format="YYYY-MM-DD"
        /></el-form-item>
        <el-form-item label="結束日" :required="!!ending || !!selected?.ends"
          ><el-date-picker v-model="ends" value-format="YYYY-MM-DD" placeholder="不限"
        /></el-form-item>
      </div>
      <el-alert v-if="message" type="error" :title="message" :closable="false" />
    </el-form>
    <template #footer
      ><el-button @click="dialog = false">取消</el-button
      ><el-button type="primary" :loading="saving" :disabled="!dutyId" @click="save"
        >儲存</el-button
      ></template
    >
  </el-dialog>
</template>
<style scoped>
  .assignment-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
  }
  .assignment-heading h3 {
    font-size: 16px;
    margin: 0;
  }
  .employee-name {
    margin: 0 0 16px;
    color: var(--el-text-color-secondary);
  }
  .period {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 0 12px;
  }
  .period :deep(.el-date-editor) {
    width: 100%;
  }
</style>
