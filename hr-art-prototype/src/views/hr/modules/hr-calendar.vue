<script setup lang="ts">
  import { reactive, ref } from 'vue'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { useHrStore } from '@/store/modules/hr'
  import { validateCalendar } from '@/api/hr/time-settings'
  import { cloneRecord } from '@/api/hr/clone'
  import type { CompanyCalendar, Setting } from '@/types/hr'
  const store = useHrStore(),
    dialog = ref(false),
    readonly = ref(false)
  const input = reactive({ name: '', detail: '', from: '', to: '', familyId: '' })
  const calendar = reactive<CompanyCalendar>({
    company: '和光數位有限公司',
    timezone: 'Asia/Taipei',
    exceptions: []
  })
  function open(setting?: Setting, view = false) {
    readonly.value = view
    Object.assign(input, {
      name: setting ? setting.name + (view ? '' : '（新版）') : '',
      detail: setting?.detail || '公司行事曆；例外日期需由管理人員確認',
      from: view ? setting!.from : store.displayDate,
      to: setting?.to || '',
      familyId: setting?.familyId || ''
    })
    Object.assign(
      calendar,
      setting?.calendar
        ? cloneRecord(setting.calendar)
        : { company: '和光數位有限公司', timezone: 'Asia/Taipei', exceptions: [] }
    )
    dialog.value = true
  }
  async function publish() {
    try {
      validateCalendar(calendar, input.from, input.to)
      await ElMessageBox.confirm(
        '發布後保留不可變版本，既有群組與員工不自動換版。',
        '確認發布行事曆',
        { confirmButtonText: '確認發布行事曆', cancelButtonText: '取消' }
      )
      store.publishCalendar({ ...input, kind: '公司行事曆' }, calendar)
      dialog.value = false
      ElMessage.success('已發布公司行事曆版本')
    } catch (e) {
      if (e instanceof Error) ElMessage.error(e.message)
    }
  }
</script>
<template>
  <div
    ><div class="flex justify-between mb-5"
      ><p>公司行事曆不會自動載入官方假日，例外日期需逐筆設定。</p
      ><el-button type="primary" @click="open()">新增行事曆版本</el-button></div
    >
    <ArtTable
      height="auto"
      :show-table-header="false"
      :data="store.state.settings.filter((s) => s.kind === '公司行事曆')"
      empty-text="尚無行事曆，請建立後再組成出勤群組"
      ><el-table-column label="名稱／版本"
        ><template #default="{ row }"
          >{{ row.name }} · v{{ row.version }}</template
        ></el-table-column
      ><el-table-column label="公司"
        ><template #default="{ row }">{{ row.calendar?.company }}</template></el-table-column
      ><el-table-column label="期間"
        ><template #default="{ row }"
          >{{ row.from }} → {{ row.to || '無期限' }}</template
        ></el-table-column
      ><el-table-column label="例外筆數"
        ><template #default="{ row }">{{
          row.calendar?.exceptions.length || 0
        }}</template></el-table-column
      ><el-table-column label="操作"
        ><template #default="{ row }"
          ><el-button link @click="open(row, true)">查看</el-button
          ><el-button link @click="open(row)">複製日曆新版本</el-button></template
        ></el-table-column
      ></ArtTable
    >
    <el-dialog
      v-model="dialog"
      :title="readonly ? '查看公司行事曆' : '建立公司行事曆版本'"
      width="760px"
      destroy-on-close
      ><el-form label-position="top" :disabled="readonly"
        ><div class="grid grid-cols-2 gap-4"
          ><el-form-item label="公司"><el-input v-model="calendar.company" /></el-form-item
          ><el-form-item label="行事曆名稱"><el-input v-model="input.name" /></el-form-item
          ><el-form-item label="行事曆生效日"
            ><el-date-picker
              v-model="input.from"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%" /></el-form-item
          ><el-form-item label="行事曆失效日"
            ><el-date-picker
              v-model="input.to"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%" /></el-form-item></div
        ><el-form-item label="日曆說明"><el-input v-model="input.detail" /></el-form-item>
        <div v-for="(item, i) in calendar.exceptions" :key="i" class="grid grid-cols-4 gap-2"
          ><el-form-item :label="`例外${i + 1}日期`"
            ><el-date-picker
              v-model="item.date"
              type="date"
              format="YYYY/MM/DD"
              value-format="YYYY-MM-DD"
              style="width: 100%" /></el-form-item
          ><el-form-item :label="`例外${i + 1}類型`"
            ><el-select v-model="item.type"
              ><el-option value="holiday" label="放假" /><el-option
                value="work"
                label="指定工作日" /></el-select></el-form-item
          ><el-form-item :label="`例外${i + 1}說明`"
            ><el-input v-model="item.description" /></el-form-item
          ><el-button class="mt-7" @click="calendar.exceptions.splice(i, 1)"
            >移除例外</el-button
          ></div
        ><el-button
          @click="calendar.exceptions.push({ date: '', type: 'holiday', description: '' })"
          >新增日期例外</el-button
        ><p class="mt-4">時區 Asia/Taipei。同日只能一筆例外，日期必須在版本期間內。</p></el-form
      ><template #footer
        ><el-button @click="dialog = false">關閉</el-button
        ><el-button v-if="!readonly" type="primary" @click="publish"
          >檢查並發布行事曆</el-button
        ></template
      ></el-dialog
    >
  </div>
</template>
