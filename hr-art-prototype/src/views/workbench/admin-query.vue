<script setup lang="ts">
  defineEmits<{ search: []; reset: [] }>()
</script>

<template>
  <el-form inline class="admin-surface admin-query" @submit.prevent="$emit('search')">
    <slot />
    <el-form-item class="query-buttons">
      <slot name="extra" />
      <el-button @click="$emit('reset')">重置</el-button>
      <el-button type="primary" native-type="submit">查詢</el-button>
    </el-form-item>
  </el-form>
</template>
