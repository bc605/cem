<script setup lang="ts">
import { ref,onMounted } from 'vue'
import Punch from '../attendance/backend-attendance.vue'
import {portal,type Publication,type CalendarDay,type RequestItem} from '@/api/hr/portal'
import { today } from '@/api/hr/attendance-settings'
const news=ref<Publication[]>([]),calendar=ref<CalendarDay[]>([]),tasks=ref<RequestItem[]>([]),error=ref('')
const date=today(),month=date.slice(0,7)
onMounted(async()=>{
  try{
    const [posts,days,items]=await Promise.all([portal.news(),portal.calendar(month),portal.history(month)])
    news.value=posts.filter(p=>p.kind==='announcement').slice(0,4)
    calendar.value=days.filter(d=>d.date>=date && (d.holiday || ['rest','regularOff','holiday'].includes(d.kind))).slice(0,4)
    tasks.value=items.filter(r=>r.status==='returned' || r.status==='draft')
  } catch(e){error.value=(e as Error).message}
})
</script>
<template>
<h1>今日打卡</h1><p class="date">{{date}}</p><Punch panel="home" />
<p v-if="error" role="alert">{{error}}</p>
<div class="cards"><article><h2>待辦與近期公告</h2>
<RouterLink v-for="r in tasks" :key="r.id" :to="'/employee/requests/expenses/'+r.id">{{r.title}} #{{r.id}} · {{r.status==='draft'?'繼續填寫':'待補件'}}</RouterLink>
<RouterLink v-for="p in news" :key="p.id" to="/employee/notifications/announcements">{{p.title}}{{p.requiresAck&&!p.acknowledged?' · 待簽收':''}}</RouterLink>
<p v-if="!error&&!tasks.length&&!news.length">目前沒有待辦或近期公告</p></article>
<article><h2>行事曆與固定假日</h2><p v-for="d in calendar" :key="d.date">{{d.date}}　{{d.holiday || (d.kind==='regularOff'?'例假':'休假')}}</p><RouterLink to="/employee/attendance/schedule">查看完整班表</RouterLink></article></div>
</template>
<style scoped>
h1{font-size:1.5rem}.date,article p{color:var(--el-text-color-secondary)}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:16px;margin-top:18px}article{padding:18px;border:1px solid var(--el-border-color-light);border-radius:8px}h2{font-size:1.05rem;margin-bottom:8px}article a,article p{display:block;padding:4px 0}a{color:var(--el-color-primary)}
</style>
