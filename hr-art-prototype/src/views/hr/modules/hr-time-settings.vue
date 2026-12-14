<script setup lang="ts">
  import { computed, reactive, ref, watch } from 'vue'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { useHrStore } from '@/store/modules/hr'
  import { calculateShift, resolveShiftTime } from '@/api/hr/time-settings'
  import type { Setting, ShiftTime } from '@/types/hr'
  defineProps<{ initialTab: string }>()
  const store = useHrStore(),
    dialog = ref(false),
    readonly = ref(false),
    sourceNote = ref('')
  const blank = (): ShiftTime => ({
    start: '',
    end: '',
    endOffset: 0,
    clockFrom: '',
    clockFromOffset: 0,
    clockTo: '',
    clockToOffset: 0,
    restMode: 'intervals',
    breaks: [],
    deductMinutes: 0,
    breaksCounted: false,
    normalMinutes: 0,
    workdays: [],
    restdays: [],
    observeHolidays: false
  })
  const time = reactive<ShiftTime>(blank()),
    input = reactive({ name: '', detail: '', from: '', to: '', familyId: '' })
  const resolvedTime = (setting: Setting) => resolveShiftTime(setting)
  const check = computed(() => {
    try {
      return `正常工時 ${calculateShift(time)} 分鐘${time.endOffset ? '；跨日班次目前只提供預覽，不會產生月結資料' : ''}`
    } catch (e) {
      return (e as Error).message
    }
  })
  watch(
    () => time.restMode,
    (mode) => {
      if (mode === 'intervals') time.deductMinutes = 0
      else time.breaks = []
    }
  )
  function open(setting?: Setting, view = false) {
    readonly.value = view
    const resolved = setting ? resolvedTime(setting) : undefined
    Object.assign(time, resolved?.time || blank())
    sourceNote.value =
      resolved?.source === '舊摘要補讀'
        ? `此歷史版本由舊摘要補讀；${resolved.restLabel}。建立新版前請確認所有欄位。`
        : ''
    Object.assign(input, {
      name: setting ? setting.name + (view ? '' : '（新版）') : '',
      detail: setting?.detail || '',
      from: view ? setting!.from : store.displayDate,
      to: setting?.to || '',
      familyId: setting?.familyId || ''
    })
    dialog.value = true
  }
  function example() {
    Object.assign(time, blank(), {
      start: '09:00',
      end: '18:00',
      clockFrom: '09:00',
      clockTo: '18:00',
      breaks: [{ start: '12:00', end: '13:00', startOffset: 0, endOffset: 0 }]
    })
  }
  async function publish() {
    try {
      calculateShift(time)
      await ElMessageBox.confirm(
        `${check.value}。發布後唯讀；不自動改變既有群組或員工。`,
        '確認發布值班時間',
        { confirmButtonText: '確認發布時間', cancelButtonText: '取消' }
      )
      store.publishTime({ ...input, kind: '班別範本' }, time)
      dialog.value = false
      ElMessage.success('已發布時間版本；請建立引用此版本的群組')
    } catch (e) {
      if (e instanceof Error) ElMessage.error(e.message)
    }
  }
</script>
<template>
  <div>
    <div class="flex items-center justify-between mb-5"
      ><p>時間版本只保存上下班、打卡窗口與班中休息，再由值班制度引用。</p
      ><el-button type="primary" @click="open()">新增時間版本</el-button></div
    >
    <ArtTable
      height="auto"
      :show-table-header="false"
      :data="store.state.settings.filter((s) => s.kind === '班別範本')"
      empty-text="尚無值班版本，請新增"
    >
      <el-table-column label="值班版本" min-width="180"
        ><template #default="{ row }"
          >{{ row.name }} · v{{ row.version }}</template
        ></el-table-column
      >
      <el-table-column label="時間／正常工時" min-width="180"
        ><template #default="{ row }"
          >{{
            resolvedTime(row).time
              ? `${resolvedTime(row).time!.start} → ${resolvedTime(row).time!.endOffset ? '翌日 ' : ''}${resolvedTime(row).time!.end} / ${resolvedTime(row).time!.normalMinutes} 分鐘`
              : '歷史資料未記錄時間'
          }}<br /><small>{{ resolvedTime(row).restLabel }}</small></template
        ></el-table-column
      >
      <el-table-column label="制度規則來源" min-width="220"
        ><template #default>固定星期、月排休與國定假日由值班制度版本決定</template></el-table-column
      >
      <el-table-column label="期間" min-width="180"
        ><template #default="{ row }"
          >{{ row.from }} → {{ row.to || '無期限' }}</template
        ></el-table-column
      >
      <el-table-column label="操作" width="190"
        ><template #default="{ row }"
          ><el-button link @click="open(row, true)">查看</el-button
          ><el-button link @click="open(row)">複製時間新版本</el-button></template
        ></el-table-column
      >
    </ArtTable>
    <el-dialog
      v-model="dialog"
      :title="readonly ? '查看值班時間版本' : '建立值班時間版本'"
      width="760px"
      destroy-on-close
    >
      <el-form label-position="top" :disabled="readonly">
        <el-alert
          v-if="sourceNote"
          :title="sourceNote"
          type="warning"
          :closable="false"
          class="mb-4"
        />
        <div class="grid grid-cols-2 gap-4"
          ><el-form-item label="時間版本名稱"><el-input v-model="input.name" /></el-form-item
          ><el-form-item label="規則摘要"><el-input v-model="input.detail" /></el-form-item
          ><el-form-item label="版本生效日"
            ><el-date-picker
              v-model="input.from"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%" /></el-form-item
          ><el-form-item label="版本失效日"
            ><el-date-picker
              v-model="input.to"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%" /></el-form-item
        ></div>
        <el-button v-if="!readonly" class="mb-4" @click="example">填入 09–18 示範時間</el-button>
        <div class="grid grid-cols-3 gap-4"
          ><el-form-item label="上班時間"
            ><el-input v-model="time.start" type="time" /></el-form-item
          ><el-form-item label="下班時間"><el-input v-model="time.end" type="time" /></el-form-item
          ><el-form-item label="下班日偏移"
            ><el-select v-model="time.endOffset"
              ><el-option :value="0" label="當日" /><el-option
                :value="1"
                label="翌日（待確認）" /></el-select></el-form-item
        ></div>
        <div class="grid grid-cols-2 gap-4"
          ><el-form-item label="最早上班卡時間"
            ><el-input v-model="time.clockFrom" type="time" /></el-form-item
          ><el-form-item label="最早上班卡日偏移"
            ><el-select v-model="time.clockFromOffset"
              ><el-option :value="-1" label="前日" /><el-option :value="0" label="當日" /><el-option
                :value="1"
                label="翌日" /></el-select></el-form-item
          ><el-form-item label="最晚下班卡時間"
            ><el-input v-model="time.clockTo" type="time" /></el-form-item
          ><el-form-item label="最晚下班卡日偏移"
            ><el-select v-model="time.clockToOffset"
              ><el-option :value="0" label="當日" /><el-option
                :value="1"
                label="翌日" /></el-select></el-form-item
        ></div>
        <el-form-item label="休息模式（切換會清除另一模式的輸入）"
          ><el-radio-group v-model="time.restMode"
            ><el-radio value="intervals">固定時段</el-radio
            ><el-radio value="deduct">固定扣除分鐘</el-radio></el-radio-group
          ></el-form-item
        >
        <el-checkbox v-model="time.breaksCounted">休息計入正常工時</el-checkbox>
        <template v-if="time.restMode === 'intervals'"
          ><div v-for="(b, i) in time.breaks" :key="i" class="grid grid-cols-5 gap-2 mt-4"
            ><el-form-item :label="`休息${i + 1}開始`"
              ><el-input v-model="b.start" type="time" /></el-form-item
            ><el-form-item :label="`休息${i + 1}開始偏移`"
              ><el-select v-model="b.startOffset"
                ><el-option :value="0" label="當日" /><el-option
                  :value="1"
                  label="翌日" /></el-select></el-form-item
            ><el-form-item :label="`休息${i + 1}結束`"
              ><el-input v-model="b.end" type="time" /></el-form-item
            ><el-form-item :label="`休息${i + 1}結束偏移`"
              ><el-select v-model="b.endOffset"
                ><el-option :value="0" label="當日" /><el-option
                  :value="1"
                  label="翌日" /></el-select></el-form-item
            ><el-button class="mt-7" @click="time.breaks.splice(i, 1)">移除</el-button></div
          ><el-button
            class="my-4"
            @click="time.breaks.push({ start: '', end: '', startOffset: 0, endOffset: 0 })"
            >新增休息時段</el-button
          ></template
        >
        <el-form-item v-else label="固定扣除分鐘"
          ><el-input-number v-model="time.deductMinutes" :min="0" :precision="0"
        /></el-form-item>
        <el-alert
          title="此處不設定固定星期、月排休或國定假日；請回到值班制度建立唯一規則版本。"
          type="info"
          :closable="false"
          class="mt-4"
        />
        <el-alert
          :title="check"
          :type="check.startsWith('正常工時') ? 'info' : 'warning'"
          :closable="false"
          class="mt-4"
        />
        <p class="mt-4"
          >Asia/Taipei。彈性、補卡上限、國定假日與日誌政策由值班制度版本設定。</p
        > </el-form
      ><template #footer
        ><el-button @click="dialog = false">關閉</el-button
        ><el-button v-if="!readonly" type="primary" @click="publish"
          >檢查並發布時間版本</el-button
        ></template
      >
    </el-dialog>
  </div>
</template>
