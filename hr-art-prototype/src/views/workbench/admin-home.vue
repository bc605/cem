<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { z } from 'zod'
  import { adminCall } from '@/api/admin'
  import { adminMenu } from '@/utils/navigation/admin-menu'
  const schema = z.object({
    cards: z.array(z.object({ label: z.string(), value: z.number(), path: z.string() }))
  })
  const data = ref<z.infer<typeof schema>>(),
    error = ref('')
  const sections = computed(() => adminMenu().filter((node) => node.path !== '/home'))
  onMounted(async () => {
    try {
      data.value = await adminCall(schema, 'workspace')
    } catch (e) {
      error.value = (e as Error).message
    }
  })
</script>
<template>
  <section class="admin-stack">
    <header><h1>儀表板</h1></header>
    <el-alert v-if="error" :title="error" type="error" />
    <el-empty
      v-if="!sections.length"
      description="目前沒有可使用的後台功能，請聯絡帳號管理者確認群組指派。"
    />
    <div class="summary">
      <RouterLink v-for="card in data?.cards" :key="card.path" :to="card.path" class="admin-surface"
        >{{ card.label }}<strong>{{ card.value }}</strong></RouterLink
      >
    </div>
    <div v-for="section in sections" :key="section.path" class="admin-surface">
      <h2>{{ section.meta.title }}</h2>
      <RouterLink
        v-for="page in section.children?.flatMap((x) => x.children ?? [x])"
        :key="page.path"
        :to="page.path"
        >{{ page.meta.title }}</RouterLink
      >
    </div>
  </section>
</template>
<style scoped>
  .summary {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 14px;
  }
  .admin-surface {
    padding: 18px;
  }
  h2 {
    font-size: 16px;
    margin-bottom: 10px;
  }
  strong {
    display: block;
    font-size: 24px;
    color: var(--el-text-color-primary);
  }
  a {
    display: inline-block;
    margin: 4px 18px 4px 0;
    color: var(--el-color-primary);
  }
  .summary a {
    margin: 0;
    color: var(--el-text-color-secondary);
  }
</style>
