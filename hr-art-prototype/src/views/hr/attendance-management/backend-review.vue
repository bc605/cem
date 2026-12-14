<script setup lang="ts">
  import { may, signedIn } from '@/api/hr/session'
  import { ref } from 'vue'
  import { ElMessage, ElMessageBox } from 'element-plus'
  import { attendanceApi, type Entry } from '@/api/hr/attendance-settings'
  const props = defineProps<{ row: Entry }>()
  const emit = defineEmits<{ changed: [] }>()
  const busy = ref(false)
  async function downloadProof() {
    try {
      const file = await attendanceApi.proof(props.row.id)
      const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))
      const href = URL.createObjectURL(new Blob([bytes], { type: file.type }))
      const a = document.createElement('a')
      a.href = href
      a.download = file.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(href), 1000)
    } catch (e) {
      ElMessage.error((e as Error).message)
    }
  }
  async function review(status: 'approved' | 'rejected' | 'withdrawn') {
    const label = { approved: '核准', rejected: '駁回', withdrawn: '銷假' }[status]
    const result = await ElMessageBox.prompt('請填寫處理原因', label, {
      inputPattern: /\S/,
      inputErrorMessage: '請填寫原因'
    }).catch(() => null)
    if (!result) return
    busy.value = true
    try {
      await attendanceApi.review(props.row.id, status, result.value)
      emit('changed')
      ElMessage.success('審核狀態已更新')
    } catch (e) {
      ElMessage.error((e as Error).message)
    } finally {
      busy.value = false
    }
  }
</script>
<template>
  <el-button v-if="row.hasProof && (row.employeeId===signedIn?.id || may('attachments.read'))" link type="primary" @click="downloadProof">證明附件</el-button>
  <template v-if="may('attendance.review') && row.status === 'pending'">
    <el-button link type="primary" :disabled="busy" @click="review('approved')">核准</el-button>
    <el-button link type="danger" :disabled="busy" @click="review('rejected')">駁回</el-button>
  </template>
  <el-button v-if="may('attendance.review') && row.status === 'approved'" link :disabled="busy" @click="review('withdrawn')"
    >銷假</el-button
  >
</template>
