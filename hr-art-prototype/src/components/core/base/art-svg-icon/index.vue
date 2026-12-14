<!-- 图标组件 -->
<template>
  <component
    v-if="adminMode && icon && workspaceIcons[icon]"
    :is="workspaceIcons[icon]"
    v-bind="bindAttrs"
    width="1em"
    height="1em"
    fill="currentColor"
    aria-hidden="true"
    class="art-svg-icon inline"
  />
  <Icon v-else-if="icon" :icon="icon" v-bind="bindAttrs" class="art-svg-icon inline" />
</template>

<script setup lang="ts">
  import { Icon } from '@iconify/vue'
  import { adminMode } from '@/config/admin-mode'
  import { workspaceIcons } from '@/utils/ui/workspace-icons'

  defineOptions({ name: 'ArtSvgIcon', inheritAttrs: false })

  interface Props {
    /** Iconify icon name */
    icon?: string
  }

  defineProps<Props>()

  const attrs = useAttrs()

  const bindAttrs = computed<{ class: string; style: string }>(() => ({
    class: (attrs.class as string) || '',
    style: (attrs.style as string) || ''
  }))
</script>
