<script setup lang="ts">
  import { computed, ref } from 'vue'
  import { type Setting, type LeaveGroup } from '@/api/hr/attendance-settings'
  import LeaveFields from './leave-fields.vue'

  const props = defineProps<{ draft: LeaveGroup; settings: Setting[]; readonly: boolean }>()
  const activeKey = ref(props.draft.members[0]?.key)
  const active = computed(() => props.draft.members.find((m) => m.key === activeKey.value))
  const picked = ref<number>()
  const choices = computed(() =>
    props.settings.filter(
      (s) =>
        s.config.kind === 'leave' &&
        s.status === 'published' &&
        !props.draft.members.some(
          (m) =>
            m.key === s.code ||
            (s.config.kind === 'leave' &&
              s.config.category !== 'custom' &&
              m.rule.category === s.config.category)
        )
    )
  )
  function add(id: number) {
    const s = choices.value.find((d) => d.id === id)
    if (!s || s.config.kind !== 'leave') return
    props.draft.members.push({
      key: s.code,
      definitionId: s.id,
      name: s.name,
      rule: JSON.parse(JSON.stringify(s.config))
    })
    activeKey.value = s.code
    picked.value = undefined
  }
  function remove() {
    const i = props.draft.members.findIndex((m) => m.key === activeKey.value)
    if (i < 0) return
    props.draft.members.splice(i, 1)
    activeKey.value = props.draft.members[Math.min(i, props.draft.members.length - 1)]?.key
  }
</script>
<template>
  <div class="section-title group-heading">
    <h3
      >群組內假別 <small>{{ draft.members.length }}</small></h3
    >
    <el-select
      v-if="!readonly"
      v-model="picked"
      style="max-width: 300px"
      placeholder="加入已發布假別"
      filterable
      no-data-text="沒有可加入的假別，請先發布假別"
      @change="add"
    >
      <el-option
        v-for="s in choices"
        :key="s.id"
        :value="s.id"
        :label="s.name + ' · v' + s.version"
      />
    </el-select>
  </div>
  <el-tabs v-model="activeKey" class="member-tabs">
    <el-tab-pane
      v-for="member in draft.members"
      :key="member.key"
      :name="member.key"
      :label="member.name || '未命名假別'"
    />
  </el-tabs>
  <section v-if="active" :key="active.key" class="rule-editor">
    <div class="rule-header">
      <el-form-item label="假別名稱" required
        ><el-input v-model="active.name" maxlength="120"
      /></el-form-item>
      <el-popconfirm
        v-if="!readonly"
        :title="'從此群組移除「' + active.name + '」？'"
        @confirm="remove"
      >
        <template #reference><el-button link type="danger">移除此假別</el-button></template>
      </el-popconfirm>
    </div>
    <LeaveFields :draft="active.rule" locked-category />
  </section>
</template>
<style scoped>
  .group-heading,
  .rule-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .group-heading h3 {
    margin: 0;
    font-size: 15px;
  }
  .group-heading small {
    margin-left: 4px;
    color: var(--el-text-color-secondary);
    font-weight: 400;
  }
  .rule-editor {
    padding: 16px;
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-light);
    border-radius: 6px;
  }
  .rule-header .el-form-item {
    flex: 1;
    max-width: 360px;
  }
</style>
