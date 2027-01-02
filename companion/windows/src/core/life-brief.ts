import {day,shift} from './agenda'
import type {NativeAccountStatus} from './novo-chat'

export type LifeTask={id:string;title:string;priority:string;status:string;dueDate:string|null;scheduledStart:string|null;scheduledEnd:string|null;estimatedMinutes:number|null}
export type SchoolItem={id:string;title:string;priority:string;dueDate:string|null}
export type LifeEvent={id:string;title:string;start:string;end:string;allDay:boolean;source?:'calendar'|'school'}
export type LifeGoal={id:string;title:string;priority:string;deadline:string|null;progress:number}
export type LifeRecommendation={id:string;taskId:string|null;title:string;nextStep:string;updatedAt:string}
export type LifeBrief={version:1;owner:string;observedAt:string;proactive:boolean;partial:boolean;tasks:LifeTask[];school:SchoolItem[];
  calendar:LifeEvent[]|null;goals:LifeGoal[]|null;recommendations:LifeRecommendation[]|null}
const obj=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)
const string=(x:unknown,max=240):x is string=>typeof x==='string'&&x.length>0&&x.length<=max
const date=(x:unknown):x is string=>string(x,40)&&Number.isFinite(Date.parse(x))
const nullableDate=(x:unknown)=>x===null||date(x)
const nullableString=(x:unknown)=>x===null||string(x)
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)
const common=(x:unknown):x is Record<string,unknown>=>obj(x)&&string(x.id,200)&&string(x.title)
const rows=(x:unknown,validate:(row:unknown)=>boolean,max=60)=>Array.isArray(x)&&x.length<=max&&x.every(validate)
const task=(x:unknown)=>common(x)&&string(x.priority,20)&&['todo','in-progress'].includes(String(x.status))&&nullableDate(x.dueDate)&&
  nullableDate(x.scheduledStart)&&nullableDate(x.scheduledEnd)&&(x.estimatedMinutes===null||finite(x.estimatedMinutes))
const school=(x:unknown)=>common(x)&&string(x.priority,20)&&nullableDate(x.dueDate)
const event=(x:unknown)=>common(x)&&date(x.start)&&date(x.end)&&Date.parse(x.start)<Date.parse(x.end)&&typeof x.allDay==='boolean'&&(x.source===undefined||x.source==='calendar'||x.source==='school')
const goal=(x:unknown)=>common(x)&&string(x.priority,20)&&nullableDate(x.deadline)&&finite(x.progress)
const recommendation=(x:unknown)=>common(x)&&nullableString(x.taskId)&&string(x.nextStep,240)&&date(x.updatedAt)
export const BRIEF_REFRESH_MS=4*60_000
export const BRIEF_MAX_AGE_MS=6*60_000
export const BRIEF_OWNER_KEY='novo.life-brief.owner.v1'

export function parseBrief(x:unknown,owner:string,now:number):LifeBrief|null{
  if(!obj(x)||x.version!==1||x.owner!==owner||!date(x.observedAt)||
    Date.parse(x.observedAt)>now+60_000||now-Date.parse(x.observedAt)>BRIEF_MAX_AGE_MS||
    typeof x.proactive!=='boolean'||typeof x.partial!=='boolean'||!rows(x.tasks,task)||!rows(x.school,school)||
    !(x.calendar===null||rows(x.calendar,event))||!(x.goals===null||rows(x.goals,goal,5))||
    !(x.recommendations===null||rows(x.recommendations,recommendation,5)))return null
  return x as LifeBrief
}

const priority=(x:string)=>x==='high'?0:x==='medium'?1:2
const due=(x:string|null)=>x?.slice(0,10)??''
export const localTime=(x:string)=>new Date(x).toLocaleTimeString('es-DO',{hour:'2-digit',minute:'2-digit',hour12:false})
export function personalDay(brief:LifeBrief,now:Date,offset=0){
  const target=day(shift(now,offset))
  const tasks=brief.tasks.filter(t=>offset===0?(t.status==='in-progress'||!!due(t.dueDate)&&due(t.dueDate)<=target||
    !!t.scheduledStart&&day(new Date(t.scheduledStart))===target):due(t.dueDate)===target||
    !!t.scheduledStart&&day(new Date(t.scheduledStart))===target)
    .sort((a,b)=>(a.dueDate??'~').localeCompare(b.dueDate??'~')||priority(a.priority)-priority(b.priority)||a.id.localeCompare(b.id))
  const school=brief.school.filter(t=>!!due(t.dueDate)&&(offset===0?due(t.dueDate)<=target:due(t.dueDate)===target))
    .sort((a,b)=>(a.dueDate??'~').localeCompare(b.dueDate??'~')||priority(a.priority)-priority(b.priority))
  // Show ongoing events as well as upcoming ones. All-day entries use the
  // calendar date; they never produce a timed reminder.
  const calendar=(brief.calendar??[]).filter(e=>{
    const start=e.allDay?e.start.slice(0,10):day(new Date(e.start))
    const end=e.allDay?new Date(Date.parse(e.end)-1).toISOString().slice(0,10):day(new Date(Date.parse(e.end)-1))
    return start<=target&&end>=target
  }).sort((a,b)=>a.start.localeCompare(b.start))
  return {target,tasks,school,calendar}
}
export function upcoming(brief:LifeBrief,now:number){
  return [
    ...(brief.calendar??[]).filter(e=>!e.allDay).map(e=>({id:'event:'+e.id,title:e.title,start:e.start})),
    ...brief.tasks.filter(t=>t.scheduledStart).map(t=>({id:'task:'+t.id,title:t.title,start:t.scheduledStart!})),
  ].filter(e=>Date.parse(e.start)>=now).sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id))
}
export function describeBrief(brief:LifeBrief,kind:'brief'|'tomorrow'|'next'|'studies'|'goals'|'recommendation',now=new Date()):string{
  const incomplete=brief.partial?' La consulta está limitada; puede haber más.':''
  const missing=brief.calendar===null?' No tengo permiso para consultar el calendario.':''
  if(kind==='studies'){
    const items=brief.school.slice().sort((a,b)=>(a.dueDate??'~').localeCompare(b.dueDate??'~'))
    const dates=(brief.calendar??[]).filter(e=>e.source==='school'&&e.start.slice(0,10)>=day(now))
    return (items.length?'Pendientes académicos registrados: '+items.slice(0,5).map(t=>t.title+(t.dueDate?' · '+due(t.dueDate):'')).join('; ')+'.':
      'No veo pendientes académicos en tu lista escolar.')+
      (dates.length?' Evaluaciones en el calendario: '+dates.slice(0,4).map(e=>e.title+' · '+e.start.slice(0,10)).join('; ')+'.':'')+
      missing+incomplete
  }
  if(kind==='goals')return brief.goals===null?'No tengo permiso para consultar tus objetivos.':
    (brief.goals.length?'Objetivos activos: '+brief.goals.map(t=>t.title+' · '+Math.round(t.progress)+'%').join('; ')+'.':'No veo objetivos activos.')+incomplete
  if(kind==='recommendation')return brief.recommendations===null?'No tengo permiso para consultar tus recomendaciones.':
    (brief.recommendations.length?'Tu recomendación guardada más reciente: '+brief.recommendations[0].title+'. '+brief.recommendations[0].nextStep:
      'No veo recomendaciones recientes. Puedes pedirme ayuda en el chat.')+incomplete
  if(kind==='next'){
    const next=upcoming(brief,+now)[0]
    return (next?'Lo próximo es '+next.title+', '+new Date(next.start).toLocaleDateString('es-DO')+' a las '+localTime(next.start)+'.':'No encontré otro bloque con hora programada.')+missing+incomplete
  }
  const plan=personalDay(brief,now,kind==='tomorrow'?1:0)
  const count=plan.tasks.length+plan.school.length
  const parts=[count+' '+(count===1?'pendiente':'pendientes')+'.']
  if(plan.calendar.length)parts.push('Calendario: '+plan.calendar.slice(0,3).map(e=>e.title+' '+(e.allDay?'todo el día':localTime(e.start))).join('; ')+'.')
  if(plan.tasks.length)parts.push('Tareas: '+plan.tasks.slice(0,3).map(t=>t.title).join('; ')+'.')
  if(plan.school.length)parts.push('Estudios: '+plan.school.slice(0,3).map(t=>t.title).join('; ')+'.')
  return (kind==='tomorrow'?'Para mañana: ':'Para hoy, incluidos los atrasos: ')+parts.join(' ')+missing+incomplete
}

/** Reminder is a quiet hint, never an action or a spoken message. */
export function reminderFor(brief:LifeBrief,now:number):{key:string;label:string}|null{
  if(!brief.proactive||now-Date.parse(brief.observedAt)>BRIEF_MAX_AGE_MS||now<Date.parse(brief.observedAt)-60_000)return null
  const next=upcoming(brief,now)[0]
  if(next&&Date.parse(next.start)-now<=15*60_000)return {key:next.id+':'+next.start,label:'Próximo · '+Math.ceil((Date.parse(next.start)-now)/60_000)+' min'}
  const {tasks,school,target,calendar}=personalDay(brief,new Date(now))
  if(calendar.some(event=>event.source==='school'))return {key:'school:'+target,label:'Evaluación · Hoy'}
  const count=tasks.filter(t=>due(t.dueDate)&&due(t.dueDate)<=target).length+school.length
  return count?{key:'due:'+target,label:count+' '+(count===1?'pendiente':'pendientes')+' · Hoy'}:null
}

type Store={getItem(key:string):string|null;setItem(key:string,value:string):void;removeItem(key:string):void}
type Inputs={status:()=>Promise<NativeAccountStatus|null>;fetch:()=>Promise<unknown>;clock:()=>number;paused:()=>boolean;storage:Store;changed:()=>void}
/** Account-bound memory only. Persist the opt-in owner, not titles or a
 * snapshot. Stale/failed data is cleared; concurrent calls coalesce. */
export class LifeBriefStore{
  brief:LifeBrief|null=null
  error=''
  busy=false
  owner=''
  enabledOwner=''
  private generation=0
  private lastAttempt:number|null=null
  private pending:Promise<LifeBrief|null>|null=null
  private readonly input:Inputs
  constructor(input:Inputs){
    this.input=input
    try{this.enabledOwner=input.storage.getItem(BRIEF_OWNER_KEY)??''}catch{}
  }
  get enabled(){return !!this.owner&&this.enabledOwner===this.owner}
  reset(disable=false){
    ++this.generation;this.brief=null;this.owner='';this.error='';this.lastAttempt=null;this.busy=false
    this.pending=null
    if(disable){this.enabledOwner='';try{this.input.storage.removeItem(BRIEF_OWNER_KEY)}catch{}}
    this.input.changed()
  }
  toggle(){
    if(!this.owner||!this.brief||this.input.paused())return
    this.enabledOwner=this.enabled?'':this.owner
    try{if(this.enabledOwner)this.input.storage.setItem(BRIEF_OWNER_KEY,this.enabledOwner);else this.input.storage.removeItem(BRIEF_OWNER_KEY)}catch{}
    this.input.changed()
  }
  async refresh(manual=false,foreground=false):Promise<LifeBrief|null>{
    if(this.input.paused()){if(this.brief||this.busy)this.reset();return null}
    if(!manual&&!foreground&&!this.enabledOwner)return null
    if(this.pending)return this.pending
    const now=this.input.clock()
    if(!manual&&this.lastAttempt!==null&&now>=this.lastAttempt&&now-this.lastAttempt<BRIEF_REFRESH_MS)
      return this.current()
    const ticket=this.generation
    this.lastAttempt=now;this.busy=true
    const run=async()=>{
      try{
        const account=await this.input.status()
        if(ticket!==this.generation||this.input.paused())return null
        const auth=account?.authorization
        if(account?.state!=='connected'||account.revocationPending||!auth?.capabilities.taskRead){
          this.brief=null;this.owner='';this.error='Conecta tu cuenta para consultar el día.';return null
        }
        if(this.enabledOwner&&this.enabledOwner!==auth.user.id){
          this.enabledOwner='';try{this.input.storage.removeItem(BRIEF_OWNER_KEY)}catch{}
          if(!manual&&!foreground){this.brief=null;this.owner='';return null}
        }
        this.owner=auth.user.id
        const raw=await this.input.fetch()
        if(ticket!==this.generation||this.input.paused())return null
        const value=parseBrief(raw,this.owner,this.input.clock())
        if(!value)throw Error()
        this.brief=value;this.error='';return value
      }catch{if(ticket===this.generation){this.brief=null;this.error='No pude verificar tu resumen. Reintenta.'}return null}
      finally{if(ticket===this.generation){this.busy=false;this.pending=null;this.input.changed()}}
    }
    this.pending=Promise.resolve().then(run);this.input.changed()
    return this.pending
  }
  current(){
    if(this.brief&&(!parseBrief(this.brief,this.owner,this.input.clock())||this.input.paused()))this.brief=null
    return this.brief
  }
}
