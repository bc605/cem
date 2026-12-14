<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { useRouter } from 'vue-router'
  import { useHrStore } from '@/store/modules/hr'
  import { checkAssignment, endOf, groupRepository, groupStatus } from '@/api/hr/groups'
  import { cloneRecord } from '@/api/hr/clone'
  const props = defineProps<{ employeeId: string }>()
  const store = useHrStore()
  const router = useRouter()
  const input = reactive({ groupId: '', from: store.displayDate, to: '', mode: '新增', reason: '' })
  const saved = ref(false)
  watch(input, () => {
    saved.value = false
  })
  const selected = computed(() => store.state.groups.find((g) => g.id === input.groupId))
  const history = computed(() =>
    store.state.groupAssignments.filter((a) => a.employeeId === props.employeeId)
  )
  const groupName = (id: string) => {
    const g = store.state.groups.find((g) => g.id === id)
    return g ? `${g.code} · v${g.version} · ${g.name}` : '不存在'
  }
  const atoms = (ids: string[]) =>
    ids
      .map((id) => {
        const x = store.state.settings.find((s) => s.id === id)
        return x ? `${x.name} v${x.version}：${x.detail}` : '原子版本不存在'
      })
      .join('；')
  const clockPoints = (ids: string[]) =>
    ids.map((id) => store.state.clockPoints.find((point) => point.id === id)?.name || id).join('；')
  const clockMethods = (ids: string[]) =>
    [
      ...new Set(
        ids.flatMap((id) => store.state.clockPoints.find((point) => point.id === id)?.methods || [])
      )
    ].join('、')
  const dto = () => ({
    employeeId: props.employeeId,
    groupId: input.groupId,
    from: input.from,
    to: input.to
  })
  const preview = computed(() => {
    if (saved.value) return '檢查通過；本次指派已保存。調整欄位後可重新檢查。'
    try {
      if (input.mode === '換版')
        groupRepository.replaceAssignment(cloneRecord(store.state), dto(), input.reason)
      else checkAssignment(store.state, dto())
      return '檢查通過；確認後才保存'
    } catch (e) {
      return (e as Error).message
    }
  })
  async function end(id: string) {
    try {
      const date = await ElMessageBox.prompt(
        '失效日當日起不適用，格式 YYYY-MM-DD。原始指派保留。',
        '結束個別指派',
        {
          inputPattern: /^\d{4}-\d{2}-\d{2}$/,
          inputErrorMessage: '請輸入日期',
          confirmButtonText: '下一步',
          cancelButtonText: '取消'
        }
      )
      const reason = await ElMessageBox.prompt(
        `確認於 ${date.value} 結束，請填原因。`,
        '確認結束指派',
        {
          inputValidator: (value: string) => !!value?.trim() || '原因必填',
          confirmButtonText: '確認結束',
          cancelButtonText: '取消'
        }
      )
      store.endGroupAssignment(id, date.value, reason.value)
      ElMessage.success('已保存指派結束異動，歷史仍保留')
    } catch (e) {
      if (e instanceof Error) ElMessage.error(e.message)
    }
  }
  async function save() {
    try {
      if (!preview.value.startsWith('檢查通過')) throw Error(preview.value)
      await ElMessageBox.confirm(
        input.mode === '換版'
          ? `舊指派截止於 ${input.from}，新指派由 ${input.from} 開始，至 ${input.to || '無期限'}。兩筆異動一次保存。`
          : `新增 ${groupName(input.groupId)}，期間 ${input.from} → ${input.to || '無期限'}。`,
        '確認個別群組指派',
        { confirmButtonText: '確認保存指派', cancelButtonText: '取消' }
      )
      if (input.mode === '換版') store.replaceGroup(dto(), input.reason)
      else store.assignGroup(dto())
      saved.value = true
      ElMessage.success('個別指派已保存；歷史出勤與薪資快照未重算')
    } catch (e) {
      if (e instanceof Error) ElMessage.error(e.message)
    }
  }
</script>
<template>
  <section class="mt-5"
    ><h3>個別出勤群組指派</h3><p>只指定完整群組版本；原子內容於共用設定維護。</p>
    <el-button
      class="my-4"
      @click="router.push({ path: '/hr/attendance/workdays', query: { employee: employeeId } })"
      >預覽此員工應出勤日</el-button
    >
    <ArtTable
      height="auto"
      :show-table-header="false"
      :data="history"
      empty-text="尚未指派，請選擇已發布群組"
      ><el-table-column label="目前／未來與歷史群組" min-width="200"
        ><template #default="{ row }">{{ groupName(row.groupId) }}</template></el-table-column
      ><el-table-column label="指派期間" min-width="190"
        ><template #default="{ row }"
          >{{ row.from }} → {{ endOf(store.state, row) || '無期限' }}</template
        ></el-table-column
      ><el-table-column label="操作" width="110"
        ><template #default="{ row }"
          ><el-button
            link
            :disabled="store.state.assignmentEnds.some((x) => x.assignmentId === row.id)"
            @click="end(row.id)"
            >結束指派</el-button
          ></template
        ></el-table-column
      ></ArtTable
    >
    <el-form label-position="top" class="mt-5"
      ><el-form-item label="操作方式"
        ><el-radio-group v-model="input.mode"
          ><el-radio value="新增">新增指派</el-radio
          ><el-radio value="換版">接續換版</el-radio></el-radio-group
        ></el-form-item
      >
      <el-form-item label="出勤設定群組版本"
        ><el-select v-model="input.groupId" placeholder="請選擇明確版本"
          ><el-option
            v-for="g in store.state.groups"
            :key="g.id"
            :value="g.id"
            :label="groupName(g.id) + ' · ' + groupStatus(store.state, g, input.from)" /></el-select
      ></el-form-item>
      <div class="grid grid-cols-2 gap-4"
        ><el-form-item label="指派生效日"
          ><el-date-picker
            v-model="input.from"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            style="width: 100%" /></el-form-item
        ><el-form-item label="指派失效日"
          ><el-date-picker
            v-model="input.to"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            style="width: 100%" /></el-form-item
      ></div>
      <el-form-item v-if="input.mode === '換版'" label="換版原因（必填）"
        ><el-input v-model="input.reason"
      /></el-form-item>
      <el-descriptions v-if="selected" :column="1" border class="mb-5"
        ><el-descriptions-item label="制度">{{
          selected.workMode === 'fixed' ? '固定班（不提供選班）' : '排班制'
        }}</el-descriptions-item
        ><el-descriptions-item label="主要值班">{{ atoms([selected.shift]) }}</el-descriptions-item
        ><el-descriptions-item label="打卡點">{{
          clockPoints(selected.locations)
        }}</el-descriptions-item
        ><el-descriptions-item label="驗證方式（由打卡點決定）">{{
          clockMethods(selected.locations) || '打卡點未設定驗證方式'
        }}</el-descriptions-item
        ><el-descriptions-item label="規則">{{ atoms(selected.rules) }}</el-descriptions-item
        ><el-descriptions-item v-if="selected.workMode === 'scheduled'" label="可選值班">{{
          atoms(selected.eligible) || '未授權選班'
        }}</el-descriptions-item
        ><el-descriptions-item label="群組有效期間"
          >{{ selected.from }} → {{ selected.to || '無期限' }}</el-descriptions-item
        ><el-descriptions-item label="公司行事曆版本">{{
          selected.calendarId ? atoms([selected.calendarId]) : '待設定；產生工作日前需補齊'
        }}</el-descriptions-item
        ><el-descriptions-item label="值班時間">{{
          store.state.settings.find((s) => s.id === selected?.shift)?.time
            ? '已有結構化時間，可至工作日預覽核對'
            : '尚未補結構化時間'
        }}</el-descriptions-item
        ><el-descriptions-item label="期間邊界"
          >生效日含當日，失效日起不適用</el-descriptions-item
        ></el-descriptions
      >
      <el-alert
        :title="preview"
        :type="preview.startsWith('檢查通過') ? 'success' : 'warning'"
        :closable="false"
      /><el-button type="primary" class="mt-5" :disabled="saved" @click="save"
        >檢查並保存個別指派</el-button
      ></el-form
    >
  </section>
</template>
