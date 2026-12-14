<script setup lang="ts">
  import { ArrowDown, ArrowRight } from '@element-plus/icons-vue'
  import type { OrganizationTreeNode } from '@/api/hr/organization'
  import type { OrganizationUnit } from '@/types/hr'
  import { RouterLink } from 'vue-router'
  import type { ScopedBranch } from './scoped-branch'
  defineProps<{ node: OrganizationTreeNode | ScopedBranch; expanded: string[] }>()
  const emit = defineEmits<{ toggle: [id: string]; open: [unit: OrganizationUnit] }>()
  function nodeAttrs(node: OrganizationTreeNode | ScopedBranch) {
    if ('directCount' in node)
      return { type: 'button', onClick: () => emit('open', node.unit) }
    return node.to ? { to: node.to, 'aria-label': node.unit.name } : {}
  }
  const labels = { company: '公司', department: '部門', team: '組別' }
</script>
<template>
  <div>
    <div class="node-wrap">
      <button
        v-if="node.children.length"
        class="toggle"
        :aria-expanded="expanded.includes(node.unit.id)"
        :aria-label="(expanded.includes(node.unit.id) ? '收合' : '展開') + labels[node.unit.type]"
        @click="$emit('toggle', node.unit.id)"
        ><el-icon><ArrowDown v-if="expanded.includes(node.unit.id)" /><ArrowRight v-else /></el-icon
      ></button>
      <component
        :is="'directCount' in node ? 'button' : node.to ? RouterLink : 'div'"
        v-bind="nodeAttrs(node)"
        class="org-node"
        :class="[node.unit.type, { inactive: node.unit.status === '停用' }]"
      >
        <span class="node-kind">{{ labels[node.unit.type] }}</span
        ><strong>{{ node.unit.name }}</strong
        ><span class="node-code">{{ node.unit.code }}</span
        ><span v-if="'directCount' in node" class="node-counts"
          >直屬 {{ node.directCount }} 人 · 含下層 {{ node.totalCount }} 人</span
        ><span v-else-if="node.caption" class="node-counts">{{ node.caption }}</span
        ><span v-if="node.unit.status === '停用'" class="inactive-label">已停用</span>
      </component></div
    >
    <div
      v-if="expanded.includes(node.unit.id) && node.children.length"
      :class="node.unit.type === 'company' ? 'department-level' : 'team-level'"
    >
      <OrganizationBranch
        v-for="child in node.children"
        :key="child.unit.id"
        :node="child"
        :expanded="expanded"
        :class="node.unit.type === 'company' ? 'department-branch' : 'team-branch'"
        @toggle="$emit('toggle', $event)"
        @open="$emit('open', $event)"
      /> </div
  ></div>
</template>
<style scoped lang="scss">
  .node-wrap {
    position: relative;
    display: flex;
    justify-content: center;
  }
  .root-node {
    margin: 0 auto;
  }
  .toggle {
    position: absolute;
    z-index: 2;
    top: 50%;
    left: calc(50% - var(--node-width, 280px) / 2 - 16px);
    display: grid;
    width: 28px;
    height: 28px;
    place-items: center;
    border: 1px solid var(--default-border);
    border-radius: 50%;
    background: var(--default-box-color);
    color: var(--art-gray-700);
    transform: translateY(-50%);
  }
  .org-node {
    position: relative;
    display: grid;
    width: var(--node-width, 280px);
    min-height: 132px;
    padding: 16px 18px;
    text-align: left;
    border: 1px solid var(--default-border);
    border-radius: 12px;
    background: var(--default-box-color);
    box-shadow: 0 4px 14px rgb(15 23 42 / 6%);
    color: var(--art-gray-800);
    transition:
      border-color 0.2s ease,
      transform 0.2s ease;
    overflow-wrap: anywhere;
    &:is(a,button):hover,
    &:focus-visible {
      border-color: var(--el-color-primary);
      transform: translateY(-2px);
    }
    &.company {
      border-top: 4px solid var(--el-color-primary);
      background: var(--el-color-primary-light-9);
    }
    &.department {
      border-top: 4px solid var(--el-color-success);
    }
    &.team {
      border-top: 4px solid var(--el-color-warning);
    }
    &.inactive {
      opacity: 0.62;
      filter: saturate(0.35);
    }
  }
  .node-kind,
  .node-code,
  .node-counts,
  .inactive-label {
    font-size: 12px;
  }
  .node-kind {
    color: var(--el-color-primary);
    font-weight: 600;
  }
  .node-code,
  .node-counts {
    color: var(--art-gray-500);
  }
  .inactive-label {
    width: fit-content;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--art-gray-200);
    color: var(--art-gray-600);
  }
  .department-level {
    position: relative;
    display: flex;
    justify-content: center;
    gap: 0;
    margin-top: 42px;
    &::before {
      position: absolute;
      top: -42px;
      left: 50%;
      width: 2px;
      height: 42px;
      background: var(--el-color-primary-light-5);
      content: '';
    }
  }
  .department-branch {
    position: relative;
    min-width: calc(var(--node-width, 280px) + 40px);
    padding: 22px 20px 0;
    &::before {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      height: 2px;
      background: var(--el-color-primary-light-5);
      content: '';
    }
    &:first-child::before {
      left: 50%;
      width: 50%;
    }
    &:last-child::before {
      width: 50%;
    }
    &:only-child::before {
      left: 50%;
      width: 2px;
      height: 22px;
    }
    > .node-wrap::before {
      position: absolute;
      top: -22px;
      left: 50%;
      width: 2px;
      height: 22px;
      background: var(--el-color-primary-light-5);
      content: '';
    }
  }
  .team-level {
    position: relative;
    display: grid;
    gap: 18px;
    margin-top: 34px;
    padding-left: 36px;
    &::before {
      position: absolute;
      top: -34px;
      bottom: 66px;
      left: 18px;
      width: 2px;
      background: var(--el-color-success-light-5);
      content: '';
    }
  }
  .team-branch {
    position: relative;
    &::before {
      position: absolute;
      top: 50%;
      left: -18px;
      width: 18px;
      height: 2px;
      background: var(--el-color-success-light-5);
      content: '';
    }
  }
</style>
