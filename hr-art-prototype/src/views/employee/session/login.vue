<script setup lang="ts">
  import { ref } from 'vue'
  import { useRoute, useRouter } from 'vue-router'
  import { signIn } from '@/api/hr/session'
  const props = defineProps<{ embedded?: boolean }>()
  const emit = defineEmits<{ authenticated: [] }>()
  const email = ref(''),
    password = ref(''),
    busy = ref(false),
    error = ref('')
  const router = useRouter(),
    route = useRoute()
  async function submit() {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      await signIn(email.value.trim(), password.value)
      if (props.embedded) { emit('authenticated'); return }
      const next = route.query.next
      await router.replace(
        typeof next === 'string' && /^\/(employee|hr)\//.test(next) ? next : '/employee/home'
      )
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      password.value = ''
      busy.value = false
    }
  }
</script>
<template>
  <div class="signin" :class="{ embedded }"
    ><form @submit.prevent="submit"
      ><h1>{{ embedded ? '管理後台登入' : '員工登入' }}</h1>
      <label
        >公司信箱<input
          v-model="email"
          type="email"
          autocomplete="username"
          required
          maxlength="254"
      /></label>
      <label
        >密碼<input
          v-model="password"
          type="password"
          autocomplete="current-password"
          required
          maxlength="128"
      /></label>
      <p v-if="error" role="alert">{{ error }}</p>
      <el-button type="primary" native-type="submit" :loading="busy">登入</el-button></form
    ></div
  >
</template>
<style scoped>
  .signin.embedded { min-height: 320px; padding: 2rem 0; }
  .signin {
    min-height: 100dvh;
    display: grid;
    place-items: center;
    background: var(--el-fill-color-light);
  }
  form {
    display: grid;
    gap: 1rem;
    width: min(92vw, 360px);
    padding: 2rem;
    background: var(--el-bg-color);
    border: 1px solid var(--el-border-color);
    border-radius: 12px;
  }
  h1 {
    font-size: 1.4rem;
  }
  label {
    display: grid;
    gap: 0.4rem;
  }
  input {
    padding: 0.7rem;
    border: 1px solid var(--el-border-color);
    border-radius: 5px;
  }
  p {
    color: var(--el-color-danger);
  }
</style>
