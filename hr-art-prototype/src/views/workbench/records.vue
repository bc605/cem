<script setup lang="ts">
  import { computed, ref, watch } from 'vue'
  import { useRoute } from 'vue-router'
  import { z } from 'zod'
  import { request } from '@/api/hr/backend-core'
  import { pageOf } from '@/api/crm'
  const route = useRoute()
  const columns: Record<string, Record<string, string>> = {
    users: {login:'管理員帳號',company:'公司',status:'帳號狀態'},
    announcements: {title:'公告',company:'發布公司',date:'發布時間',acknowledged:'已簽收人數'},
    handbooks: {title:'守則名稱',company:'發布公司',date:'發布時間',acknowledged:'已簽收人數'},
    feedback: {name:'員工',company:'公司',body:'意見內容',date:'送出時間'},
    audit: {date:'操作時間',actor:'操作者',action:'動作',entity_type:'資料類型',entity_id:'資料編號'}
  }
  const resource = computed(()=>route.path.split('/').at(-1) ?? '')
  const row = z.record(z.string(),z.union([z.string(),z.number(),z.null()]))
  const rows=ref<z.infer<typeof row>[]>([]),total=ref(0),page=ref(1),size=ref(25),error=ref(''),loading=ref(false)
  let generation=0
  function reset(){page.value=1}
  watch([resource,size],reset,{flush:'sync'})
  async function load(){
    const n=++generation
    rows.value=[]; total.value=0;error.value='';loading.value=true
    try{
      const data=await request(pageOf(row),'/api/v1/workbench/'+resource.value+'?page='+page.value+'&pageSize='+size.value)
      if(n===generation){rows.value=data.items;total.value=data.total}
    }catch(e){if(n===generation)error.value=(e as Error).message}
    finally{if(n===generation)loading.value=false}
  }
  watch([resource,page,size],load,{immediate:true})
  const time = (value:string)=>new Date(value).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false})
</script>
<template>
  <section class="records"><header><h1>{{route.meta.title}}</h1><el-button :loading="loading" @click="load">重新整理</el-button></header>
  <el-alert v-if="error" :title="error" type="error" :closable="false"/>
  <el-table v-else :data="rows" v-loading="loading" empty-text="目前沒有紀錄"><el-table-column v-for="(label,key) in columns[resource]" :key="key" :label="label" :min-width="key==='date'?170:110"><template #default="{row}">{{key==='date'?time(row[key]):row[key]??'—'}}</template></el-table-column></el-table>
  <el-pagination v-model:current-page="page" v-model:page-size="size" :page-sizes="[25,50,100]" :total="total" layout="total, sizes, prev, pager, next" />
  </section>
</template>
<style scoped>
.records{padding:clamp(12px,2vw,24px);background:var(--el-bg-color);border:1px solid var(--el-border-color-light);border-radius:8px}header{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px}h1{font-size:1.35rem}.el-pagination{justify-content:flex-end;margin-top:16px;flex-wrap:wrap}
</style>
