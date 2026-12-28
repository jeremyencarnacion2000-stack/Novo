export type Task = {
  id:string; title:string; priority:string; status:string; dueDate:string|null;
  scheduledStart:string|null; scheduledEnd:string|null; estimatedMinutes:number|null;
  updatedAt:string; version:number;
}
export type Agenda = { owner:string; tasks:Task[]; activity:string[]; limited:boolean; truncated:boolean }
export type Change = { owner:string; requestId:string } & (
  { action:'create'; title:string; dueDate:string } |
  { action:'complete'; taskId:string; version:number; updatedAt:string }
)
export type Transport = 'play'|'pause'|'previous'|'next'
export type SystemStatus = {
  battery:number|null; charging:boolean;
  media:null|{ source:string; title:string; artist:string; playing:boolean; previous:boolean; next:boolean;
    toggle:boolean; position:number; duration:number }
}
export type Timer = { id:string|null; total:number; remaining:number; end:number|null }
export function timeLeft(timer:Timer, now=Date.now()){
  return timer.end===null ? timer.remaining : Math.max(0, Math.min(timer.total,timer.end-now))
}
export function toggle(timer:Timer, now=Date.now()):Timer{
  const remaining=timeLeft(timer,now)
  return timer.end!==null && remaining>0 ? {...timer,remaining,end:null} :
    {...timer,remaining:remaining||timer.total,end:now+(remaining||timer.total)}
}
export function fresh(id:string|null, minutes:number):Timer{
  const total=Math.min(180,Math.max(1,Math.round(minutes)))*60000
  return {id,total,remaining:total,end:null}
}
export function restore(raw:string|null,now=Date.now()):Timer|null{
  if(!raw)return null
  try{
    const t=JSON.parse(raw)
    if((t.id!==null && typeof t.id!=='string') || !Number.isInteger(t.total) || t.total<60000 || t.total>10800000 ||
       !Number.isInteger(t.remaining) || t.remaining<0 || t.remaining>t.total ||
       (t.end!==null && (!Number.isSafeInteger(t.end)||t.end<now-86400000||t.end>now+t.total)))return null
    return t
  }catch{return null}
}
const pad=(n:number)=>String(n).padStart(2,'0')
export function clock(ms:number){
  const s=Math.ceil(Math.max(ms,0)/1000)
  return pad(Math.floor(s/60))+':'+pad(s%60)
}
export function day(d:Date){
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())
}
export function shift(d:Date,n:number){
  return new Date(d.getFullYear(),d.getMonth(),d.getDate()+n)
}
export function taskDay(t:Task){
  return t.scheduledStart?day(new Date(t.scheduledStart)):t.dueDate?.slice(0,10) || ''
}
export function byDate(tasks:Task[],period:'today'|'week'|'all',now=new Date()){
  const limit=day(shift(now,period==='week'?6:0))
  const score=(t:Task)=>t.status==='in-progress'?0:t.priority==='high'?1:t.priority==='medium'?2:3
  return tasks.filter(t=>period==='all'||!!taskDay(t)&&taskDay(t)<=limit||t.status==='in-progress')
    .sort((a,b)=>(taskDay(a)||'~').localeCompare(taskDay(b)||'~')||
      (a.scheduledStart||'~').localeCompare(b.scheduledStart||'~')||score(a)-score(b))
}
export function streak(counts:number[]){
  let current=0,best=0
  counts.forEach((n,i)=>{
    if(n)current++
    else if(i!==counts.length-1)current=0
    best=Math.max(current,best)
  })
  return {current,best}
}
