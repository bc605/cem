<script setup lang="ts">
  import { onBeforeUnmount } from 'vue'
  import { ElMessage } from 'element-plus'
  const file = defineModel<{ name: string; data: string }>()
  let read = 0
  onBeforeUnmount(() => {
    read++
  })
  async function pick(event: Event) {
    const input = event.target as HTMLInputElement,
      item = input.files?.[0],
      token = ++read
    file.value = undefined
    if (!item) return
    if (item.size > 5 * 1024 * 1024 || !item.size) {
      input.value = ''
      ElMessage.error('附件必須有內容且小於等於 5 MB')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (token === read)
        file.value = { name: item.name, data: String(reader.result).split(',')[1] }
    }
    reader.onerror = () => {
      if (token === read) ElMessage.error('無法讀取附件，請重新選擇')
    }
    reader.readAsDataURL(item)
  }
</script>
<template>
  <el-form-item label="證明附件（PDF、PNG、JPEG，最多 5 MB）" required
    ><input aria-label="證明附件" type="file" accept=".pdf,.jpg,.jpeg,.png" @change="pick"
  /></el-form-item>
</template>
