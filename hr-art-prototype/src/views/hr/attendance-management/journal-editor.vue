<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { ElMessage } from 'element-plus'
  import {
    attendanceApi as api,
    today,
    type RosterPerson,
    type DayRecord
  } from '@/api/hr/attendance-settings'
  import JournalPaper from './journal-paper.vue'
  const props = defineProps<{
    people?: RosterPerson[]
    fixedEmployee?: string
    employee?: { id: string; name: string }
    date?: string
  }>()
  const shown = defineModel<boolean>({ required: true }),
    emit = defineEmits<{ saved: [date: string] }>()
  const person = ref(''),
    day = ref(''),
    completed = ref(''),
    issues = ref(''),
    nextStep = ref(''),
    links = ref(''),
    files = ref<File[]>([]),
    reason = ref(''),
    error = ref(''),
    busy = ref(false),
    state = ref<DayRecord>()
  watch(shown, (open) => {
    if (!open) return
    person.value = props.employee?.id ?? props.fixedEmployee ?? ''
    day.value = props.date ?? today()
    completed.value = ''
    issues.value = ''
    nextStep.value = ''
    links.value = ''
    files.value = []
    reason.value = ''
    error.value = ''
  })
  watch([person, day, shown], async ([id, date, open], _, cleanup) => {
    let current = true
    cleanup(() => {
      current = false
    })
    state.value = undefined
    error.value = ''
    if (!open || !id || !date) return
    try {
      const r = await api.day(id, date)
      if (current) {
        state.value=r
        const log=r.journal
        completed.value=log?.status==='returned'?log.completed:''
        issues.value=log?.status==='returned'?log.issues:''
        nextStep.value=log?.status==='returned'?log.nextStep:''
        links.value=log?.status==='returned'?log.attachments.join('\n'):''
        files.value=[]
      }
    } catch (e) {
      if (current) error.value = (e as Error).message
    }
  })
  const name = computed(
    () => props.employee?.name ?? props.people?.find((p) => p.id === person.value)?.name ?? ''
  )
  const eligible = computed(
    () => state.value?.punches.some((p) => p.action === 'out') && (!state.value.journal || state.value.journal.status==='returned')
  )
  const urls = computed(() =>
    links.value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  )
  function selectFiles(event: Event) {
    const input = event.target as HTMLInputElement
    const next = [...files.value, ...Array.from(input.files ?? [])]
    input.value = ''
    if (
      next.some((f) => !f.size) ||
      next.reduce((n, f) => n + f.size, 0) > 25 * 1024 * 1024 ||
      next.length + urls.value.length > 10
    ) {
      error.value = '請選擇有內容的檔案，附件最多 10 筆，檔案合計上限 25 MiB'
      return
    }
    error.value = ''
    files.value = next
  }
  function encodeFile(file: File) {
    return new Promise<{ name: string; content: string }>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () =>
        resolve({ name: file.name, content: String(reader.result).split(',')[1] })
      reader.onerror = () => reject(Error('無法讀取 ' + file.name))
      reader.readAsDataURL(file)
    })
  }
  async function save() {
    if (!eligible.value || busy.value) return
    busy.value = true
    error.value = ''
    try {
      if (
        urls.value.length + files.value.length > 10 ||
        urls.value.some((u) => !URL.canParse(u) || !/^https?:\/\//i.test(u))
      )
        throw Error('附件最多 10 筆，網址請使用 HTTP 或 HTTPS')
      await api.submitLog({
        employeeId: person.value,
        date: day.value,
        completed: completed.value,
        issues: issues.value,
        nextStep: nextStep.value,
        attachments: urls.value,
        files: await Promise.all(files.value.map(encodeFile)),
        proxyReason: props.employee ? undefined : reason.value
      })
      shown.value = false
      emit('saved', day.value)
      ElMessage.success('工作日誌已提交')
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
    }
  }
</script>
<template>
  <el-drawer
    v-model="shown"
    :title="employee ? '撰寫工作日誌' : '代填工作日誌'"
    size="min(680px,100vw)"
    :close-on-click-modal="false"
    destroy-on-close
  >
    <el-form label-position="top"
      ><div class="who"
        ><el-form-item v-if="!employee" label="員工" required
          ><el-select v-model="person" :disabled="!!fixedEmployee" filterable
            ><el-option
              v-for="p in people"
              :key="p.id"
              :label="p.name + ' · ' + p.id"
              :value="p.id" /></el-select
        ></el-form-item>
        <el-form-item label="工作日期" required
          ><el-date-picker
            v-model="day"
            :disabled="!!employee"
            value-format="YYYY-MM-DD"
            :clearable="false" /></el-form-item
      ></div>
      <el-alert
        v-if="state && !eligible"
        :title="state.journal ? '當日已提交工作日誌' : '當日尚未打下班卡'"
        type="info"
        :closable="false" />
      <el-alert v-if="state?.journal?.status==='returned'" :title="'退回理由 · '+state.journal.reviewReason" type="warning" :closable="false"/>
      <JournalPaper
        editing
        :name="name"
        :date="day"
        v-model:completed="completed"
        v-model:issues="issues"
        v-model:next-step="nextStep"
        ><template #attachments
          ><div class="attachment-box"
            ><label class="upload"
              >上傳檔案或影片<input type="file" multiple @change="selectFiles"
            /></label>
            <small>附件最多 10 筆，檔案合計 25 MiB</small>
            <small v-if="state?.journal?.status==='returned' && state.journal.files?.length">已保留附件 · {{state.journal.files.map(f=>f.name).join('、')}}</small>
            <ul v-if="files.length"
              ><li v-for="(file, i) in files" :key="i"
                >{{ file.name }}
                <el-button link type="danger" @click="files.splice(i, 1)">移除</el-button></li
              ></ul
            >
            <el-input
              v-model="links"
              type="textarea"
              placeholder="附件網址，每行一筆"
              aria-label="附件網址" /></div></template
      ></JournalPaper>
      <el-form-item v-if="!employee" label="代填原因" required class="reason"
        ><el-input v-model="reason" maxlength="500"
      /></el-form-item>
      <el-alert v-if="error" :title="error" type="error" :closable="false" /></el-form
    ><template #footer
      ><el-button @click="shown = false">取消</el-button
      ><el-button
        type="primary"
        :loading="busy"
        :disabled="!eligible || !completed.trim() || (!employee && !reason.trim())"
        @click="save"
        >提交日誌</el-button
      ></template
    ></el-drawer
  >
</template>
<style scoped>
  .attachment-box {
    border: 1px dashed var(--el-border-color);
    border-radius: 8px;
    padding: 14px;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    background: var(--el-fill-color-lighter);
  }
  .attachment-box small {
    color: var(--el-text-color-secondary);
  }
  .attachment-box ul {
    flex-basis: 100%;
    padding-left: 16px;
    margin: 0;
    overflow-wrap: anywhere;
  }
  .upload {
    position: relative;
    color: var(--el-color-primary);
    font-weight: 600;
    cursor: pointer;
  }
  .upload input {
    position: absolute;
    inset: 0;
    width: 100%;
    opacity: 0;
    cursor: pointer;
  }
  .upload:focus-within {
    outline: 2px solid var(--el-color-primary);
  }
  .who {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 12px;
  }
  .reason {
    margin-top: 20px;
  }
  .el-alert {
    margin-bottom: 16px;
  }
</style>
