<script setup lang="ts">
  import { computed } from 'vue'
  import { useRoute,useRouter } from 'vue-router'
  import { ElMessage } from 'element-plus'
  import { signedIn, signOut } from '@/api/hr/session'
  import { allowedPage } from '@/router/routes/employee-session'
  import { employeePages } from '@/router/routes/portal'
  import BackOffice from '@/views/workbench/back-office.vue'
  const route=useRoute(),router=useRouter()
  const groups=['首頁','出勤','申請','通知','我的']
  const pages=computed(()=>employeePages.filter(p=>allowedPage(p.meta)))
  const section=computed(()=>String(route.meta.section ?? '申請'))
  const destinations=computed(()=>pages.value.filter(p=>p.meta.section===section.value))
  async function logout(){
    try { await signOut(); await router.replace('/auth/login') }
    catch(e){ElMessage.error((e as Error).message)}
  }
</script>
<template>
  <BackOffice v-if="!route.path.startsWith('/employee/')" @logout="logout"/>
  <div v-else class="portal">
    <header><div><strong>員工前台</strong><span>{{signedIn?.name}}</span></div><el-button text @click="logout">登出</el-button></header>
    <nav aria-label="員工前台主選單" class="main-nav"><RouterLink v-for="g in groups" :key="g" :to="pages.find(p=>p.meta.section===g)!.path" :class="{active:section===g}" :aria-current="section===g?'location':undefined">{{g}}</RouterLink></nav>
    <main><nav v-if="destinations.length>1" :aria-label="section+'功能'" class="sub-nav"><RouterLink v-for="p in destinations" :key="p.path" :to="p.path">{{p.meta.title}}</RouterLink></nav>
      <section><RouterView :key="route.path"/></section>
    </main>
  </div>
</template>
<style scoped>
.portal{min-height:100dvh;background:var(--el-fill-color-lighter);color:var(--el-text-color-primary)}
header,.main-nav,main{padding-inline:max(1rem,calc((100vw - 1080px)/2))}
header{display:flex;align-items:center;justify-content:space-between;background:var(--el-bg-color);height:62px}
header div{display:flex;align-items:center;gap:1rem}header strong{font-size:1.25rem}header span{color:var(--el-text-color-secondary)}
.main-nav,.sub-nav{display:flex;align-items:center;overflow-x:auto;gap:6px}.main-nav{background:var(--el-bg-color);border-bottom:1px solid var(--el-border-color-light)}
nav a{color:inherit;text-decoration:none;white-space:nowrap;padding:12px 18px}.main-nav .active{color:var(--el-color-primary);box-shadow:inset 0 -3px currentColor}.sub-nav{padding:12px 0;gap:4px}.sub-nav a{padding:9px 12px;border-radius:6px}.sub-nav .router-link-active{background:var(--el-color-primary-light-9);color:var(--el-color-primary)}
main{padding-block:16px 36px}section{background:var(--el-bg-color);border:1px solid var(--el-border-color-light);border-radius:12px;padding:clamp(14px,2.2vw,28px);min-width:0}
@media(max-width:600px){.main-nav{position:sticky;top:0;z-index:3;justify-content:space-between}.main-nav a{padding:12px 8px}main{padding-inline:10px}}
</style>
