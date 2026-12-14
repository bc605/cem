<script setup lang="ts">
  import { attendanceApi } from '@/api/hr/attendance-settings'
  defineProps<{
    date: string
    name: string
    completed?: string
    issues?: string
    nextStep?: string
    attachments?: string[]
    files?: { id: number; name: string; size: number }[]
    editing?: boolean
  }>()
  const emit = defineEmits<{
    'update:completed': [string]
    'update:issues': [string]
    'update:nextStep': [string]
  }>()
  const sections = [
    { key: 'completed', label: '已完成工作' },
    { key: 'issues', label: '遇到的問題' },
    { key: 'nextStep', label: '下一步' }
  ] as const
  function change(k: 'completed' | 'issues' | 'nextStep', v: string) {
    if (k === 'completed') emit('update:completed', v)
    else if (k === 'issues') emit('update:issues', v)
    else emit('update:nextStep', v)
  }
</script>
<template>
  <article class="journal-paper"
    ><header
      ><div
        ><small>工作日誌</small><h3>{{ name || '工作日誌' }}</h3></div
      ><time>{{ date }}</time></header
    >
    <section v-for="s in sections" :key="s.key"
      ><h4>{{ s.label }}<span v-if="editing && s.key === 'completed'"> *</span></h4>
      <textarea
        v-if="editing"
        :aria-label="s.label"
        :value="$props[s.key]"
        :required="s.key === 'completed'"
        maxlength="6000"
        :placeholder="s.key === 'completed' ? '記下今天完成的工作…' : '選填'"
        rows="2"
        @input="change(s.key, ($event.target as HTMLTextAreaElement).value)"
      ></textarea>
      <p v-else>{{ $props[s.key] || '—' }}</p></section
    >
    <section
      ><h4>附件</h4
      ><slot name="attachments"
        ><ul v-if="attachments?.length || files?.length" class="file-list"
          ><li v-for="(item, i) in attachments" :key="i"
            ><a
              v-if="/^https?:\/\//i.test(item)"
              :href="item"
              target="_blank"
              rel="noopener noreferrer"
              >{{ item }}</a
            ><span v-else>{{ item }}</span></li
          ><li v-for="file in files" :key="'file-' + file.id"
            ><a :href="attendanceApi.logFileUrl(file.id)" :download="file.name">{{ file.name }}</a
            ><small>{{ Math.ceil(file.size / 1024) }} KB</small></li
          ></ul
        ><p v-else>—</p></slot
      ></section
    >
  </article>
</template>
<style scoped>
  .journal-paper {
    background: var(--el-bg-color);
    border: 1px solid var(--el-border-color-light);
    border-left: 4px solid var(--el-color-primary-light-5);
    border-radius: 6px;
    padding: clamp(16px, 4vw, 32px);
    box-shadow: 0 3px 14px #24385809;
  }
  .journal-paper header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    border-bottom: 1px solid var(--el-border-color);
    padding-bottom: 14px;
  }
  .journal-paper header small,
  .journal-paper time {
    color: var(--el-text-color-secondary);
  }
  .journal-paper h3 {
    font-size: 20px;
    margin: 4px 0;
  }
  .journal-paper h4 {
    font-size: 14px;
    font-weight: 600;
    margin: 18px 0 4px;
  }
  .journal-paper h4 span {
    color: var(--el-color-danger);
  }
  .journal-paper p,
  .journal-paper textarea {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    line-height: 28px;
    margin: 0;
    background: repeating-linear-gradient(
      transparent,
      transparent 27px,
      var(--el-border-color-lighter) 27px,
      var(--el-border-color-lighter) 28px
    );
  }
  .journal-paper textarea {
    border: 0;
    width: 100%;
    color: inherit;
    font: inherit;
    line-height: 28px;
    resize: vertical;
  }
  .file-list {
    list-style: none;
    margin: 8px 0;
    padding: 0;
    display: grid;
    gap: 6px;
  }
  .file-list li {
    padding: 8px 12px;
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  .file-list small {
    color: var(--el-text-color-secondary);
    white-space: nowrap;
  }
  .journal-paper a {
    color: var(--el-color-primary);
    overflow-wrap: anywhere;
  }
</style>
