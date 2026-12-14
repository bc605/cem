<script setup lang="ts">
  import { ref, watch, computed } from 'vue'
  import ProfileFacts from './profile-facts.vue'
  import { ElMessage } from 'element-plus'
  import { useAttendanceApi, useAttendanceContext } from '@/api/admin-attendance'
  const api = useAttendanceApi(),
    ctx = useAttendanceContext()
  import { today, type Setting } from '@/api/hr/attendance-settings'
  const emit = defineEmits(['changed'])
  const remote = ref(false),
    remoteUntil = ref<string | null>(null)
  const props = defineProps<{ employeeId: string; active: boolean }>()
  const viewing = ref(today()),
    editing = ref(false)
  const date = ref(today()),
    points = ref<number[]>([]),
    leaves = ref<number[]>([]),
    dutyId = ref<number | null>(null),
    dutyEnds = ref<string | null>(null),
    annual = ref<number | null>(null),
    settings = ref<Setting[]>([]),
    rules = ref<Awaited<ReturnType<typeof api.annualPolicies>>['rules']>([]),
    legacy = ref<string[]>([]),
    clearLegacy = ref(false),
    record = ref<Awaited<ReturnType<typeof api.employeeAccess>>>(),
    busy = ref(false),
    saving = ref(false),
    error = ref('')
  let sequence = 0
  async function load() {
    const seq = ++sequence
    busy.value = true
    error.value = ''
    record.value = undefined
    try {
      const [access, all, catalog] = await Promise.all([
        api.employeeAccess(props.employeeId, date.value),
        api.settings(),
        api.annualPolicies()
      ])
      if (seq !== sequence) return
      record.value = access
      remote.value = access.remote && (!access.remoteUntil || access.remoteUntil >= date.value)
      remoteUntil.value = remote.value ? (access.remoteUntil ?? null) : null
      points.value = access.points.slice()
      const assigned = access.leaves.map((id) => {
        const item = all.find((s) => s.id === id)
        const fallback = access.legacyLabels.find((s) => s.kind !== 'annual' && s.id === id)
        return {
          id,
          kind: item?.config.kind ?? fallback?.kind,
          name: item?.name ?? fallback?.name ?? '原設定已不在適用範圍'
        }
      })
      leaves.value = assigned.filter((s) => s.kind === 'leaveGroup').map((s) => s.id)
      legacy.value = assigned.filter((s) => s.kind !== 'leaveGroup').map((s) => s.name)
      clearLegacy.value = false
      dutyId.value = access.duty?.dutyId ?? null
      dutyEnds.value = access.duty?.ends ?? null
      annual.value = access.annualId
      settings.value = all
      rules.value = catalog.rules
    } catch (e) {
      if (seq === sequence) if (e instanceof Error) error.value = e.message
    } finally {
      if (seq === sequence) busy.value = false
    }
  }
  watch(viewing, (v) => {
    editing.value = false
    date.value = v
  })
  watch([date, () => props.employeeId], load, { immediate: true })
  function valid(s: Setting) {
    return s.status === 'published' && s.starts <= date.value && (!s.ends || s.ends >= date.value)
  }
  const pointOptions = computed(() => {
    const catalog = settings.value.map((s) => ({
      id: s.id,
      kind: s.config.kind,
      name: s.name,
      version: s.version,
      available: valid(s)
    }))
    for (const item of record.value?.legacyLabels ?? []) {
      if (item.kind !== 'annual' && !catalog.some((s) => s.id === item.id))
        catalog.push({ ...item, kind: item.kind as Setting['config']['kind'], available: false })
    }
    return catalog
  })
  const options = (kind: string, ids: number[]) =>
    pointOptions.value.filter((s) => s.kind === kind && (s.available || ids.includes(s.id)))
  const locations = computed(() => options('point', points.value))
  const groups = computed(() => options('leaveGroup', leaves.value))
  const duties = computed(() => options('duty', dutyId.value ? [dutyId.value] : []))
  const annualOptions = computed(() => {
    const items = rules.value
      .filter((r) => r.starts <= date.value)
      .map((r) => ({ id: r.id, name: r.name, label: r.name + ' · ' + r.starts }))
    const old = record.value?.legacyLabels.find((s) => s.kind === 'annual' && s.id === annual.value)
    if (old && !items.some((r) => r.id === old.id))
      items.push({ id: old.id, name: old.name, label: old.name })
    return items
  })
  const summaryFields = computed(() => {
    const names = (ids: number[]) =>
      ids
        .map((id) => {
          const s = pointOptions.value.find((item) => item.id === id)
          return s ? s.name + ' · v' + s.version : '原設定已不在適用範圍'
        })
        .join('、')
    return [
      [
        '工作模式',
        remote.value ? '遠端' + (remoteUntil.value ? ' 至 ' + remoteUntil.value : '') : '實體'
      ],
      ['授權打卡點', names(points.value) || (remote.value ? '遠端免比對' : '未指派')],
      ['假別群組', names(leaves.value) || (legacy.value.length ? '沿用個別假別' : '未指派')],
      [
        '特休規則',
        annual.value
          ? annualOptions.value.find((r) => r.id === annual.value)?.name || '原設定已不在適用範圍'
          : '法定預設（週年制）'
      ],
      ['值班制度', dutyId.value ? names([dutyId.value]) || '未指派' : '未指派'],
      ['值班結束日', dutyId.value ? dutyEnds.value || '不限' : '—']
    ].map(([label, value]) => ({ label, value }))
  })
  const canAssign = computed(() => !ctx || ctx.can('attendance.assign'))
  const invalidDates = computed(() => {
    if (remote.value && remoteUntil.value && remoteUntil.value < date.value)
      return '遠端迄日不可早於生效日期'
    if (dutyId.value && dutyEnds.value && dutyEnds.value < date.value)
      return '值班結束日不可早於生效日期'
    return ''
  })
  async function save() {
    if (
      !canAssign.value ||
      !props.active ||
      !!invalidDates.value ||
      !record.value ||
      saving.value ||
      (legacy.value.length && !leaves.value.length && !clearLegacy.value)
    )
      return
    saving.value = true
    try {
      await api.saveAccess({
        employeeId: props.employeeId,
        date: date.value,
        previousStart: record.value.starts,
        revision: record.value.revision,
        remote: remote.value,
        remoteUntil: remote.value ? remoteUntil.value || null : null,
        points: points.value,
        leaves: leaves.value,
        annualId: annual.value || null,
        dutyId: dutyId.value ?? null,
        dutyEnds: dutyId.value ? dutyEnds.value || null : null,
        previousDuty: record.value.duty
      })
      editing.value = false
      viewing.value = date.value
      emit('changed')
      ElMessage.success('員工出勤設定已儲存')
      await load()
    } catch (e) {
      if (e instanceof Error) error.value = e.message
    } finally {
      saving.value = false
    }
  }
  async function cancelEdit() {
    editing.value = false
    if (date.value === viewing.value) await load()
    else date.value = viewing.value
  }
</script>
<template>
  <section class="employee-access">
    <el-form label-position="top" :disabled="saving">
      <div class="bar">
        <div class="date-field">
          <label for="access-date">{{ editing ? '生效日期' : '查看日期' }}</label>
          <el-date-picker
            v-if="editing"
            id="access-date"
            v-model="date"
            value-format="YYYY-MM-DD"
            :clearable="false"
          />
          <el-date-picker
            v-else
            id="access-date"
            v-model="viewing"
            value-format="YYYY-MM-DD"
            :clearable="false"
          />
        </div>
        <el-button
          v-if="!editing && canAssign && active"
          type="primary"
          plain
          :disabled="busy || !record"
          @click="editing = true"
          >編輯出勤設定</el-button
        >
        <el-tag v-else-if="!editing" type="info" effect="plain">{{
          active ? '僅供查看' : '非在職'
        }}</el-tag>
      </div>
      <el-alert v-if="error" :title="error" type="error" :closable="false">
        <el-button link @click="load">重新載入</el-button>
      </el-alert>
      <el-skeleton v-if="busy" :rows="3" animated />
      <template v-if="record && !editing">
        <ProfileFacts :rows="summaryFields" />
        <details v-if="legacy.length" class="legacy">
          <summary>原個別假別（{{ legacy.length }}）</summary>
          <p>{{ legacy.join('、') }}</p>
        </details>
      </template>
      <div v-if="record && editing" class="fields"
        ><el-form-item label="是否為遠端人員"
          ><el-switch
            v-model="remote"
            aria-label="是否為遠端人員"
            active-text="遠端"
            inactive-text="實體"
        /></el-form-item>
        <el-form-item v-if="remote" label="遠端迄日（含當日）"
          ><el-date-picker
            v-model="remoteUntil"
            :disabled-date="(day: Date) => day < new Date(date + 'T00:00:00')"
            value-format="YYYY-MM-DD"
            placeholder="不限"
        /></el-form-item>
        <el-form-item label="授權打卡點"
          ><el-select
            :disabled="!editing || busy"
            v-model="points"
            multiple
            filterable
            placeholder="選擇打卡點"
            ><el-option
              v-for="s in locations"
              :key="s.id"
              :value="s.id"
              :label="s.name + ' · v' + s.version" /></el-select
        ></el-form-item>
        <el-form-item label="假別群組"
          ><el-select
            :disabled="!editing || busy"
            v-model="leaves"
            multiple
            filterable
            placeholder="選擇已發布群組"
            no-data-text="此日期尚無可指派的假別群組"
            ><el-option
              v-for="s in groups"
              :key="s.id"
              :value="s.id"
              :label="s.name + ' · v' + s.version" /></el-select
          ><el-checkbox v-if="legacy.length && !leaves.length" v-model="clearLegacy"
            >生效日起取消舊假別指派</el-checkbox
          ></el-form-item
        >
        <el-form-item label="特休規則"
          ><el-select
            :disabled="!editing || busy"
            v-model="annual"
            clearable
            placeholder="法定預設（週年制）"
            ><el-option
              v-for="r in annualOptions"
              :key="r.id"
              :value="r.id"
              :label="r.label" /></el-select
        ></el-form-item>
        <el-form-item label="值班制度"
          ><el-select
            v-model="dutyId"
            :disabled="!editing || busy"
            clearable
            filterable
            placeholder="未指派"
            @change="dutyEnds = settings.find((s) => s.id === dutyId)?.ends ?? null"
            ><el-option
              v-for="s in duties"
              :key="s.id"
              :value="s.id"
              :label="s.name + ' · v' + s.version" /></el-select
        ></el-form-item>
        <el-form-item v-if="dutyId" label="值班結束日"
          ><el-date-picker
            v-model="dutyEnds"
            :disabled-date="(day: Date) => day < new Date(date + 'T00:00:00')"
            value-format="YYYY-MM-DD"
            :disabled="!editing || busy"
            placeholder="不限" /></el-form-item
      ></div>
      <el-alert
        v-if="editing && invalidDates"
        type="warning"
        :closable="false"
        :title="invalidDates"
      />
      <footer v-if="editing"
        ><el-button @click="cancelEdit">取消</el-button
        ><el-button
          type="primary"
          :disabled="
            busy || !record || !!invalidDates || (!!legacy.length && !leaves.length && !clearLegacy)
          "
          :loading="saving"
          @click="save"
          >儲存指派</el-button
        ></footer
      ></el-form
    ></section
  >
</template>
<style scoped>
  .bar,
  .date-field {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .bar {
    flex-wrap: wrap;
    justify-content: space-between;
    margin-bottom: 16px;
  }
  .date-field {
    font-size: 14px;
    color: var(--el-text-color-regular);
  }
  .date-field :deep(.el-date-editor) {
    width: 170px;
    max-width: 52vw;
  }
  .fields {
    display: grid;
    gap: 0 20px;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
    padding: 18px 18px 0;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
  }
  .fields :deep(.el-form-item) {
    min-width: 0;
  }
  .legacy summary {
    cursor: pointer;
  }
  .legacy p {
    margin: 8px 0 0;
  }
  footer {
    display: flex;
    justify-content: flex-end;
    margin-top: 18px;
    padding-top: 14px;
    border-top: 1px solid var(--el-border-color-lighter);
  }
  .legacy {
    margin-top: 12px;
    font-size: 13px;
    padding: 10px 14px;
    background: var(--el-fill-color-light);
    border-radius: 6px;
  }
  .fields :deep(.el-date-editor) {
    width: 100%;
  }
</style>
