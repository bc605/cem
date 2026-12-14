import { z } from 'zod'
import { request } from './backend-core'
const base='/api/v1/employee-portal/'
const info=z.object({id:z.number(),title:z.string(),body:z.string(),kind:z.string(),date:z.string(),read:z.boolean(),requiresAck:z.boolean(),acknowledged:z.boolean()})
const item=z.object({id:z.number(),title:z.string(),status:z.string(),kind:z.string(),date:z.string()})
const day=z.object({date:z.string(),kind:z.string(),holiday:z.string(),duty:z.string().nullable(),hours:z.string()})
export type Publication=z.infer<typeof info>
export type RequestItem=z.infer<typeof item>
export type CalendarDay=z.infer<typeof day>
export const stateLabels:Record<string,string>={pending:'待審核',submitted:'待審核',approved:'已核准',draft:'草稿',rejected:'已駁回',returned:'待補件',published:'已發布',superseded:'已取代',withdrawn:'已撤回'}
export const portal={
  profile:()=>request(z.object({id:z.string(),name:z.string(),company:z.string(),department:z.string(),team:z.string().nullable(),title:z.string(),phone:z.string(),email:z.string(),hire:z.string()}),base+'profile'),
  news:()=>request(info.array(),base+'publications'),
  history:(month:string)=>request(item.array(),base+'requests?month='+encodeURIComponent(month)),
  calendar:(month:string)=>request(day.array(),base+'calendar?month='+encodeURIComponent(month)),
  annual:()=>request(z.object({days:z.number()}),base+'annual'),
  events:(month:string)=>request(z.array(z.object({date:z.string(),category:z.string(),title:z.string(),path:z.string()})),base+'notifications?month='+encodeURIComponent(month)),
  preferences:()=>request(z.object({categories:z.string().array()}),base+'preferences'),
  feedback:()=>request(z.array(z.object({id:z.number(),body:z.string(),date:z.string()})),base+'feedback'),
  submit:(path:string,body:unknown)=>request(z.object({ok:z.boolean()}),base+path,{method:'POST',body:JSON.stringify(body)})
}
