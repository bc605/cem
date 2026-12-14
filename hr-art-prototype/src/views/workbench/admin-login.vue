<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { LanguageEnum, SystemThemeEnum } from '@/enums/appEnum'
  import { useSettingStore } from '@/store/modules/setting'
  import { useUserStore } from '@/store/modules/user'
  import { useTheme } from '@/hooks/core/useTheme'
  import { useRouter, useRoute } from 'vue-router'
  import { z } from 'zod'
  import { adminCall } from '@/api/admin'
  const settings = useSettingStore()
  const user = useUserStore()
  const { switchThemeStyles } = useTheme()
  const { locale } = useI18n()
  const english = computed(() => locale.value === LanguageEnum.EN)
  function switchLanguage() {
    const language = english.value ? LanguageEnum.ZH : LanguageEnum.EN
    locale.value = language
    user.setLanguage(language)
  }
  function switchTheme() {
    switchThemeStyles(settings.isDark ? SystemThemeEnum.LIGHT : SystemThemeEnum.DARK)
  }
  const route = useRoute(),
    router = useRouter()
  const login = ref(''),
    password = ref(''),
    busy = ref(false),
    error = ref('')
  let edited = false
  if (import.meta.env.DEV && import.meta.env.MODE === 'admin') {
    onMounted(async () => {
      if (location.origin !== 'http://127.0.0.1:5189') return
      try {
        const response = await fetch('/__local/admin-preset', {
          method: 'POST',
          headers: { 'X-Local-Preset': '1' },
          redirect: 'error'
        })
        if (!response.ok || response.status === 204) return
        const preset = z
          .object({ login: z.enum(['local.demo', 'local.super']), password: z.string().min(12).max(128) })
          .parse(await response.json())
        if (edited || login.value || password.value || busy.value) return
        login.value = preset.login
        password.value = preset.password
      } catch {
        // Without a local preset the form stays empty.
      }
    })
  }
  async function submit() {
    edited = true
    if (busy.value) return
    error.value = ''
    busy.value = true
    try {
      await adminCall(z.object({ ok: z.boolean() }), 'session/login', {
        login: login.value.trim(),
        password: password.value
      })
      const next = route.query.next
      await router.replace(
        typeof next === 'string' &&
          /^\/(?!\/)/.test(next) &&
          !next.includes('\\') &&
          router.resolve(next).name !== 'AdminLogin'
          ? next
          : '/'
      )
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      busy.value = false
      password.value = ''
    }
  }
</script>
<template>
  <main class="login" :class="{ night: settings.isDark }">
    <section class="login-card" aria-labelledby="welcome">
      <header>
        <div class="brand"><ArtLogo :size="34" aria-hidden="true" /><span>和光工作台</span></div>
        <div class="tools">
          <button
            type="button"
            :aria-label="english ? '繁體中文' : 'English'"
            :title="english ? '繁體中文' : 'English'"
            @click="switchLanguage"
          >
            <span class="text-sm">文</span><span class="text-xs">A</span>
          </button>
          <button
            type="button"
            :aria-label="english ? 'Switch theme' : '切換明暗模式'"
            :aria-pressed="settings.isDark"
            @click="switchTheme"
          >
            <ArtSvgIcon :icon="settings.isDark ? 'ri:sun-fill' : 'ri:moon-line'" />
          </button>
        </div>
      </header>
      <h1 id="welcome">{{ english ? 'Welcome back' : '歡迎回來' }}</h1>
      <p class="subtitle">{{
        english ? 'Sign in with your account and password' : '輸入您的帳號和密碼登入'
      }}</p>
      <form @submit.prevent="submit" @input="edited = true">
        <el-input
          v-model="login"
          name="username"
          :aria-label="english ? 'Admin account' : '後台帳號'"
          :placeholder="english ? 'Admin account' : '後台帳號'"
          autocomplete="username"
          autocapitalize="none"
          :spellcheck="false"
          maxlength="120"
          required
        />
        <el-input
          v-model="password"
          name="password"
          type="password"
          :aria-label="english ? 'Password' : '密碼'"
          :placeholder="english ? 'Password' : '密碼'"
          autocomplete="current-password"
          maxlength="128"
          required
          show-password
        />
        <p v-if="error" role="alert">{{ error }}</p>
        <el-button type="primary" native-type="submit" :loading="busy">
          {{ english ? 'Sign in' : '登入' }}
        </el-button>
      </form>
    </section>
  </main>
</template>
<style scoped>
  .login {
    --canvas: #f8fafc;
    --glow: #e3edfb;
    --line: #d8e8fa;
    --panel: #fff;
    --edge: #c9dfff;
    --rule: #f0f3f8;
    --title: #303352;
    --muted: #8495b8;
    --field: #d8deec;
    --text: #34435c;
    --brand: #4484f4;
    --shadow: rgb(42 85 147 / 15%);
    min-height: 100vh;
    min-height: 100dvh;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    padding: 24px 16px;
    background-color: var(--canvas);
    background-image:
      repeating-linear-gradient(
        126deg,
        transparent 0 204px,
        var(--line) 204px 204.6px,
        transparent 205px 291px
      ),
      radial-gradient(ellipse 78% 68% at 50% 34%, var(--glow) 0%, transparent 100%);
  }
  .login.night {
    --canvas: #050e1f;
    --glow: #10223f;
    --line: #102743;
    --panel: #0d1b31;
    --edge: #1e4165;
    --rule: #111a27;
    --title: #dce1eb;
    --muted: #939fb6;
    --field: #464e5a;
    --text: #d9dfe9;
    --brand: #82acff;
    --shadow: rgb(20 65 139 / 24%);
  }
  .login-card {
    --el-component-custom-height: 40px;
    box-sizing: border-box;
    width: min(100%, 520px);
    min-width: 0;
    padding: 34px;
    border: 1px solid var(--edge);
    border-top-width: 2px;
    border-radius: 14px;
    background-color: var(--panel);
    color: var(--title);
    box-shadow: 0 16px 64px var(--shadow);
  }
  header,
  .tools,
  .brand,
  .tools button {
    display: flex;
    align-items: center;
  }
  header {
    justify-content: space-between;
    border-bottom: 1px solid var(--rule);
    padding-bottom: 26px;
  }
  .brand {
    color: var(--brand);
    font-size: 18px;
    font-weight: 600;
    letter-spacing: 1px;
    gap: 12px;
  }
  .brand span {
    border-left: 1px solid var(--edge);
    line-height: 26px;
    padding-left: 12px;
  }
  .tools {
    gap: 6px;
  }
  .tools button {
    width: 32px;
    height: 32px;
    justify-content: center;
    font-size: 19px;
    color: inherit;
    border: 0;
    background: transparent;
    border-radius: 6px;
    cursor: pointer;
  }
  .tools button:hover {
    color: var(--brand);
    background: var(--el-fill-color-light);
  }
  .tools button:focus-visible {
    outline: 2px solid var(--brand);
  }
  h1,
  .subtitle {
    text-align: center;
  }
  h1 {
    margin: 30px 0 8px;
    font-size: 28px;
    line-height: 40px;
    font-weight: 600;
    letter-spacing: 1px;
    color: var(--title);
  }
  .subtitle {
    margin: 0 0 24px;
    font-size: 14px;
    line-height: 22px;
    color: var(--muted);
  }
  form {
    display: grid;
    gap: 18px;
    grid-template-columns: minmax(0, 1fr);
  }
  .el-input {
    --el-input-height: 40px;
    --el-input-bg-color: var(--panel);
    --el-input-text-color: var(--text);
    --el-input-border-color: var(--field);
    --el-input-border-radius: 6px;
    --el-input-focus-border-color: var(--brand);
    font-size: 14px;
  }
  .el-input :deep(.el-input__wrapper) {
    padding: 1px 12px;
    min-height: 40px;
  }
  [role='alert'] {
    color: var(--el-color-danger);
    font-size: 14px;
    margin: 0;
  }
  .el-button {
    width: 100%;
    min-height: 40px;
    margin: 8px 0 0;
    border: 0;
    border-radius: 6px;
    color: #fff;
    font-size: 14px;
    background: linear-gradient(110deg, #165be8, #328ce7);
    box-shadow: 0 6px 18px rgb(30 107 225 / 19%);
  }
  .el-button:hover {
    filter: brightness(1.06);
  }
  .el-button:active {
    filter: brightness(0.94);
  }
  @media (max-width: 520px) {
    .login-card {
      padding: 24px 20px;
    }
    .brand {
      gap: 8px;
      font-size: 16px;
    }
    .brand span {
      padding-left: 8px;
    }
    header {
      padding-bottom: 20px;
    }
    h1 {
      font-size: 25px;
      margin-top: 24px;
    }
  }
</style>
