import type { QuickHandler } from '../core/quick-command'
import { Bridge, onEvent } from '../core/bridge'
import { State } from '../core/state'
import { Sound } from '../core/sound'
import { LifeBriefStore, personalDay, reminderFor, describeBrief, localTime } from '../core/life-brief'
import { readActivity, readPulse } from '../core/github'
import { byDate, clock, day, fresh, restore, shift, streak, taskDay, timeLeft, toggle,
  type Agenda, type Change, type SystemStatus, type Task, type Transport } from '../core/agenda'
import { h, svg } from './dom'
import { ICONS } from './icons'
import { signalBars } from './activity'
import type { ViewActions, ViewHost } from './views'

const play='M6 3 21 12 6 21Z', pause='M5 4H10V20H5ZM14 4H19V20H14Z'
const next='M4 5 15 12 4 19ZM16 5H19V19H16Z', prev='M20 5 9 12 20 19ZM5 5H8V19H5Z'
const span=(text:string,cls='')=>h('span',{class:cls,text,title:text})
const time=(d:Date)=>d.toLocaleTimeString('es-DO',{hour:'2-digit',minute:'2-digit',hour12:false})
function button(title:string,content:string|Node,run:()=>void,cls='',disabled=false){
  return h('button',{type:'button',title,'aria-label':title,class:cls,disabled,
    onclick:e=>{e.stopPropagation();run()}},content)
}
function when(task:Task,now:Date){
  const date=taskDay(task)
  if(!date)return 'Sin fecha'
  if(date<day(now))return 'Vencida'
  const stamp=task.scheduledStart?time(new Date(task.scheduledStart)):''
  return date===day(now)?stamp||'Hoy':date.slice(8)+'/'+date.slice(5,7)+' '+stamp
}

function history(agenda:Agenda|null,github:boolean,actions:ViewActions,change:()=>void){
  const data=State.integrations.integration_github?.data??{}
  const activity=github?readActivity(data):null
  const pane=h('div',{class:'nf-history'})
  const today=new Date()
  const counts=new Map<string,number>()
  if(github && !activity){
    return h('div',{class:'nf-empty'},'Conecta GitHub en las integraciones para ver tus contribuciones.',
      button('Configurar GitHub','Configuración',actions.openSettingsWindow,'nf-pill'),
      button('Actividad de Novo','Ver Novo',change,'nf-pill'))
  }
  if(activity){
    for(const cell of activity.weeks.flat())counts.set(cell.date,cell.count)
  }else{
    for(const stamp of agenda?.activity??[]){
      const date=day(new Date(stamp))
      counts.set(date,(counts.get(date)??0)+1)
    }
  }
  const length=github?364:91
  const days=Array.from({length},(_,i)=>shift(today,i+1-length))
  const series=days.map(d=>counts.get(day(d))??0)
  const stats=streak(series)
  const grid=h('div',{class:'nf-grid '+(github?'nf-year':'')})
  let month=-1
  days.forEach((date,i)=>{
    const n=series[i]
    const cell=h('i',{class:'nf-level-'+Math.min(4,n),title:day(date)+' · '+n})
    cell.style.gridRow=String(i%7+2)
    cell.style.gridColumn=String(1+Math.floor(i/7))
    if(i%7===0&&date.getMonth()!==month&&i<length-14&&(i===0||i>=21||!github)){
      const label=span(date.toLocaleDateString('es',{month:'short'}))
      label.style.gridRow='1'
      label.style.gridColumn=String(1+Math.floor(i/7))
      grid.append(label)
      month=date.getMonth()
    }
    grid.append(cell)
  })
  const total=series.reduce((a,b)=>a+b,0)
  pane.append(h('div',{class:'nf-line'},
    span(github?'GitHub · '+(readPulse(data)?.login||'Actividad'):'Novo · Tareas hechas por última actualización','nf-strong'),
    button(github?'Actividad de Novo':'Contribuciones de GitHub',github?'Ver Novo':'Ver GitHub',change,'nf-pill')),
    grid,h('div',{class:'nf-line'},
      span(total+(!github&&agenda?.limited?'+':'')+(github?' contribuciones':' tareas')+' · '+length+' días'),
      span('Racha de '+stats.current+' d  ·  Récord de '+stats.best+' d'),
      h('div',{class:'nf-legend'},'Menos',...[0,1,2,3,4].map(n=>h('i',{class:'nf-level-'+n})),'Más')))
  return pane
}

export function buildFocus(actions:ViewActions):{glance:ViewHost;focus:ViewHost;timer:ViewHost;quick:QuickHandler}{
  const glance=h('div',{class:'view nf nf-glance'})
  const live=h('div',{class:'view nf nf-live'})
  const digits=h('span',{class:'nf-digits',role:'timer'})
  const caption=span('','nf-caption')
  const miniTime=h('span',{class:'nf-mini-time',role:'timer'})
  const miniAction=button('Pausar',svg(pause,11),()=>toggleClock(false),'nf-dial')
  miniAction.addEventListener('mousedown',e=>e.stopPropagation())
  const miniLabel=span('','nf-mini-label')
  const compact=h('div',{class:'nf-mini'},miniLabel,miniTime,miniAction)
  const focus=h('div',{class:'view nf nf-focus'})
  const panel=h('div',{class:'nf-panel'}), bar=h('div',{class:'nf-bar'})
  focus.append(bar,panel)
  const draft=h('input',{class:'nf-draft',maxlength:180,placeholder:'Nueva tarea para hoy','aria-label':'Nueva tarea para hoy'})
  let page:'brief'|'today'|'week'|'all'|'activity'|'media'='today'
  let timer=fresh(null,25),selected='',owner='',canWrite=false,github=false
  let agenda:Agenda|null=null,system:SystemStatus|null=null,pending:Change|null=null
  let epoch=0,lastLoad=0,lastStatus=0,loading=false,writing=false,reading=false,dead=false
  let error='',notice='',mediaError='',previousGit:unknown
  let interval:ReturnType<typeof setInterval>|undefined
  let unlisten:(()=>void)|undefined
  let reminderKey='',lifeSeen=new Set<string>()
  let lifeInterval:ReturnType<typeof setInterval>|undefined
  const life=new LifeBriefStore({status:()=>Bridge.novoAccountStatus(),fetch:()=>Bridge.novoLifeBrief(),
    clock:Date.now,paused:()=>State.paused,storage:{
      getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key),
    },changed:()=>{if(!dead){refreshReminder();scheduleLife();if(visible()&&page==='brief')render()}}})
  function refreshReminder(){
    const brief=life.current()
    const busy=State.paused||!!State.pendingApproval||State.voiceSpeaking||State.voiceCaptureActive||
      State.voiceSession||State.voiceDraftBlocked||State.desktopRunning||State.desktopChoiceOpen||State.focusPhase!=='idle'||
      (State.mode==='expanded'&&State.view==='prompt')
    const candidate=brief&&life.enabled&&!busy?reminderFor(brief,Date.now()):null
    const label=candidate?.label??''
    const changed=State.lifeReminder!==label
    let pulse=false
    State.lifeReminder=label
    if(candidate&&candidate.key!==reminderKey){
      reminderKey=candidate.key
      if(!lifeSeen.has(candidate.key)){
        lifeSeen.add(candidate.key)
        if(lifeSeen.size>100)lifeSeen.delete(lifeSeen.values().next().value!)
        ++State.lifeReminderPulse;pulse=true
      }
    }else if(!candidate)reminderKey=''
    if(changed||pulse)State.notify()
  }
  const visible=()=>State.mode==='expanded'&&(State.view==='focus'||State.view==='glance'||State.view==='timer')
  const lifeVisible=()=>State.mode==='expanded'&&State.view==='focus'&&page==='brief'
  function scheduleLife(){
    if(dead||State.paused||!life.enabledOwner&&!lifeVisible()){
      clearInterval(lifeInterval);lifeInterval=undefined;return
    }
    if(lifeInterval)return
    lifeInterval=setInterval(()=>{
      if(dead)return
      void life.refresh(false,lifeVisible())
      refreshReminder()
      scheduleLife()
    },30_000)
  }
  const key=()=> 'novo.focus.1.'+(owner||'local')
  const active=()=>timer.end!==null||timer.remaining!==timer.total
  const tasks=()=>agenda?.tasks??[]
  const current=()=>tasks().find(t=>t.id===(active()?timer.id:selected))
  function choose(){
    const list=byDate(tasks(),'today')
    const now=Date.now()
    const recommended=list.find(t=>t.scheduledStart&&Date.parse(t.scheduledStart)<=now&&t.scheduledEnd&&Date.parse(t.scheduledEnd)>now)
      ??list.find(t=>t.status==='in-progress')??list[0]
    if(!active() && !current() && recommended)select(recommended)
  }
  function select(t:Task){
    selected=t.id
    timer=fresh(t.id,t.estimatedMinutes||25)
  }
  function edit(on:boolean){
    if(State.editingAgenda===on)return
    State.editingAgenda=on
    State.notify()
    if(on){
      render()
      void Bridge.focusWindow(true).then(()=>{if(State.editingAgenda)draft.focus()})
    }else if(State.view!=='prompt')void Bridge.focusWindow(false)
  }
  function restoreTimer(){
    try{timer=restore(localStorage.getItem(key()))??fresh(null,25)}catch{timer=fresh(null,25)}
    selected=timer.id??''
  }
  function save(){
    try{
      if(active())localStorage.setItem(key(),JSON.stringify(timer))
      else localStorage.removeItem(key())
    }catch{ /* Without storage the in-memory timer still works. */ }
    render()
    schedule()
  }
  function reset(){
    notice=''
    timer=fresh(current()?.id??null,current()?.estimatedMinutes||25)
    selected=timer.id??''
    save()
  }
  restoreTimer()
  function resetAccount(){
    life.reset(true);reminderKey='';lifeSeen.clear()
    ++epoch
    agenda=null;owner='';selected='';pending=null;draft.value='';error=notice=''
    lastLoad=0;loading=writing=canWrite=false;timer=fresh(null,25)
    edit(false)
    render()
    if(visible())void refresh()
  }
  void onEvent('novo-account-changed',resetAccount).then(off=>{if(dead)off();else unlisten=off}).catch(()=>{})
  async function refresh(){
    if(loading||writing||dead)return
    const ticket=epoch
    lastLoad=Date.now();loading=true
    try{
      const account=await Bridge.novoAccountStatus()
      if(ticket!==epoch)return
      const auth=account?.authorization
      if(account?.state!=='connected'||account.revocationPending||!auth?.capabilities.taskRead){
        if(owner){agenda=null;owner='';pending=null;draft.value='';edit(false);restoreTimer()}
        canWrite=false;error='Conecta tu cuenta para ver la agenda'
        return
      }
      if(owner!==auth.user.id){
        owner=auth.user.id;agenda=null;draft.value='';pending=null;edit(false);restoreTimer()
      }
      const response=await Bridge.novoAgenda()
      if(ticket!==epoch)return
      if(response.owner!==owner||!Array.isArray(response.tasks))throw Error()
      canWrite=auth.capabilities.taskWrite;agenda=response;error=''
      if(active()&&timer.id&&!current()&&!response.truncated)reset()
      choose()
    }catch{
      if(ticket===epoch){error='Agenda sin conexión · Reintentar';canWrite=false;agenda=null;edit(false)}
    }finally{
      if(ticket===epoch){loading=false;render();schedule()}
    }
  }
  async function change(input:Change){
    if(writing||loading||!canWrite||owner!==input.owner)return
    const ticket=epoch
    pending=input;writing=true;notice='Guardando…';render()
    try{
      const result=await Bridge.changeAgenda(input)
      if(ticket!==epoch)return
      pending=null;notice=''
      if(input.action==='complete'){
        if(current()?.id===result.id){selected='';timer=fresh(null,25);save()}
      }else{draft.value='';edit(false);page='today'}
      if(agenda)agenda.tasks=agenda.tasks.filter(t=>t.id!==result.id)
      Sound.play('finish')
    }catch{
      if(ticket===epoch)notice='No se confirmó el cambio. Reintenta.'
    }finally{
      if(ticket===epoch){writing=false;await refresh()}
    }
  }
  function add(){
    const title=draft.value.trim()
    if(!title||!canWrite||writing||loading)return
    const retry=pending?.action==='create'&&pending.title===title?pending:null
    void change(retry??{action:'create',owner,title,dueDate:day(new Date()),requestId:crypto.randomUUID()})
  }
  draft.addEventListener('keydown',e=>{
    if(e.isComposing)return
    if(e.key==='Escape'||e.key==='Enter'){
      e.stopPropagation();e.preventDefault()
      if(e.key==='Enter')add()
      else{edit(false);render()}
    }
  })
  async function readSystem(){
    if(reading||dead)return
    reading=true;lastStatus=Date.now()
    try{
      const data=await Bridge.islandStatus()
      if(JSON.stringify(system)!==JSON.stringify(data)){system=data;renderBar();if(page==='media')render()}
    }catch{system=null;renderBar()}
    finally{reading=false}
  }
  async function transport(action:Transport){
    const media=system?.media
    if(!media)return
    mediaError=''
    try{if(!await Bridge.mediaControl(media.source,action))throw Error()}
    catch{mediaError='El reproductor no aceptó el cambio.'}
    lastStatus=0;render()
    setTimeout(()=>{if(visible())void readSystem()},300)
  }
  function mediaCard(){
    const m=system?.media
    if(!m)return h('div',{class:'nf-empty'},'Reproduce audio en una aplicación compatible con Windows.',
      button('Actualizar reproductor','Actualizar',()=>void readSystem(),'nf-pill'))
    const section=h('div',{class:'nf-media'},
      h('div',{class:'nf-art','aria-hidden':'true'},'♫'),
      h('div',{class:'nf-track'},span(m.title||'Reproducción de Windows','nf-strong'),span(mediaError||m.artist||'Windows'),
        h('div',{class:'nf-line'},clock(m.position*1000),h('progress',{value:Math.min(m.duration,m.position),max:m.duration||1}),clock(m.duration*1000)),
        h('div',{class:'nf-controls'},
          button('Anterior',svg(prev,21),()=>void transport('previous'),'nf-round',!m.previous),
          button(m.playing?'Pausar':'Reproducir',svg(m.playing?pause:play,20),()=>void transport(m.playing?'pause':'play'),'nf-round nf-primary',!m.toggle),
          button('Siguiente',svg(next,21),()=>void transport('next'),'nf-round',!m.next))))
    return section
  }
  function navigate(dest:typeof page){
    const list=panel.querySelector('.nf-list')
    if(list)list.scrollTop=0
    edit(false);page=dest;render()
    if(dest==='brief')void life.refresh(true)
    scheduleLife()
  }
  function renderBar(){
    const m=system?.media
    const tabs=h('div',{class:'nf-tabs'})
    for(const [id,name] of [['brief','Resumen'],['today','Hoy'],['week','7 días'],['all','Foco'],['activity','Actividad']] as const)
      tabs.append(button(name,name,()=>navigate(id),page===id?'chosen':''))
    const media=button(m?.title||'Multimedia',h('span',{class:'nf-now','data-active':String(!!m?.playing)},
      h('i'),span(m?.title||'Audio'),signalBars()),()=>navigate('media'),'nf-tune'+(page==='media'?' chosen':''))
    const power=system?.battery
    bar.replaceChildren(tabs,media)
    if(power!=null)bar.append(span((system?.charging?'⚡ ':'')+power+'%','nf-power'+(power<=20&&!system?.charging?' low':'')))
    bar.append(button('Actualizar agenda',svg(ICONS.arrowClockwise,15,{stroke:2}),()=>{void refresh();void readSystem();if(page==='brief')void life.refresh(true)},'nf-refresh',loading||writing))
  }
  function toggleClock(open:boolean){
    timer=toggle(timer)
    save()
    if(open)actions.setView('timer')
  }
  function renderClock(title:string){
    const left=timeLeft(timer)
    const running=timer.end!==null&&left>0
    const label=running?'Pausar':left?'Reanudar':'Repetir'
    const icon=running?pause:left?play:ICONS.arrowClockwise
    const phase=State.focusPhase
    live.setAttribute('data-phase',phase)
    compact.setAttribute('data-phase',phase)
    miniLabel.textContent=phase==='paused'?'Pausa':phase==='done'?'Listo':'Foco'
    miniAction.setAttribute('title',label)
    miniAction.setAttribute('aria-label',label)
    miniAction.replaceChildren(svg(icon,11,left?{}:{stroke:2.5}))
    if(State.view!=='timer'||!visible())return
    const agenda=()=>{page='today';actions.setView('focus')}
    const top=h('div',{class:'nf-live-top'},h('i',{class:'novo-signet','aria-hidden':'true'}),
      span(title,'nf-live-title'),button('Abrir agenda',h('span',{},'Agenda',svg(ICONS.chevronRight,11,{stroke:2})),agenda,'nf-agenda'),
      button('Minimizar temporizador',svg(ICONS.chevronUp,15,{stroke:2.3}),actions.collapse,'nf-fold'))
    caption.textContent=running?'Termina a las '+time(new Date(timer.end!)):left?'En pausa':'Tiempo cumplido'
    live.replaceChildren(top,h('div',{class:'nf-live-body'},h('div',{class:'nf-readout'},digits,caption),
      button('Restablecer y volver a la agenda',svg(ICONS.xmark,16),()=>{reset();agenda()},'nf-clear'),
      button(label,svg(icon,22,left?{}:{stroke:2.5}),()=>toggleClock(false),'nf-dial')))
  }
  function controls(small:boolean){
    const task=current(),running=timer.end!==null&&timeLeft(timer)>0
    const title=running?'Pausar':active()&&timeLeft(timer)?'Seguir':'Iniciar'
    const out=h('div',{class:'nf-controls'})
    const control=(text:string,icon:Node,fn:()=>void,primary=false,disabled=false)=>
      button(text,small?icon:h('span',{},icon,text),fn,(small?'nf-round':'nf-pill')+(primary?' nf-primary':''),disabled)
    out.append(control(title,svg(running?pause:play,14),()=>toggleClock(!running),!task))
    if(task)out.append(control('Hecha',svg(ICONS.check,15,{stroke:2.6}),()=>{
      const retry=pending?.action==='complete'&&pending.taskId===task.id&&pending.updatedAt===task.updatedAt?pending:null
      void change(retry??{action:'complete',taskId:task.id,version:task.version,updatedAt:task.updatedAt,owner,requestId:crypto.randomUUID()})
    },true,!canWrite||loading||writing))
    return out
  }
  function ring(){return h('div',{class:'nf-ring'},span('','nf-min'))}

  function renderBrief(){
    const brief=life.current()
    const wrap=h('div',{class:'nf-life'})
    if(!brief){
      wrap.append(h('div',{class:'nf-empty'},life.busy?'Consultando tu contexto…':life.error||'Tu resumen de Novo',
        button('Consultar resumen','Consultar',()=>void life.refresh(true),'nf-pill',life.busy),
        button('Conectar cuenta','Cuenta',()=>void Bridge.openSettingsWindow('assistant'),'nf-pill')))
      return wrap
    }
    const date=new Date(),today=personalDay(brief,date)
    const card=(name:string,lines:Node[],empty:string)=>h('section',{class:'nf-life-card'},
      span(name,'nf-strong'),...(lines.length?lines:[h('p',{class:'nf-life-empty',text:empty})]))
    const line=(title:string,detail:string)=>h('div',{class:'nf-life-row'},span(title,'nf-title'),span(detail,'nf-date'))
    const permission=()=>button('Revisar permisos','Revisar permisos',()=>void Bridge.openSettingsWindow('assistant'),'nf-pill')
    const opt=button(life.enabled?'Desactivar recordatorios':'Activar recordatorios',life.enabled?'Recordatorios: sí':'Recordatorios: no',
      ()=>{life.toggle();render()},'nf-pill'+(life.enabled?' nf-primary':''))
    opt.setAttribute('aria-pressed',String(life.enabled))
    const header=h('div',{class:'nf-life-head'},h('div',{},span('Tu día','nf-strong'),
      span(date.toLocaleDateString('es-DO',{weekday:'long',month:'short',day:'numeric'}),'nf-tag')),opt)
    const grid=h('div',{class:'nf-life-grid'},
      card('Agenda',today.calendar.filter(e=>e.source!=='school'&&(Date.parse(e.end)>+date||e.allDay)).slice(0,4).map(e=>line(e.title,e.allDay?'Todo el día':localTime(e.start))),brief.calendar===null?'Permiso de calendario necesario.':'Sin más eventos locales hoy.'),
      card('Universidad',[...today.calendar.filter(e=>e.source==='school').map(e=>line(e.title,'Evaluación')),...today.school.map(t=>line(t.title,t.dueDate&&t.dueDate.slice(0,10)<today.target?'Vencida':'Hoy'))].slice(0,4),
        brief.school.length?'Hay pendientes en otras fechas.':'Sin pendientes en la lista escolar.'),
      card('Pendientes',today.tasks.slice(0,4).map(t=>line(t.title,t.dueDate&&t.dueDate.slice(0,10)<today.target?'Vencida':t.scheduledStart?localTime(t.scheduledStart):'Hoy')),'Sin tareas previstas hoy.'),
      card('Objetivos',brief.goals?.slice(0,3).map(t=>line(t.title,Math.round(t.progress)+'%'+(t.deadline?' · '+t.deadline.slice(0,10):'')))??[],brief.goals===null?'Permiso de objetivos necesario.':'Sin objetivos activos.'))
    if(brief.recommendations?.length){
      const rec=brief.recommendations[0]
      grid.append(h('section',{class:'nf-life-card nf-life-wide'},span('Recomendación guardada','nf-tag'),
        h('p',{class:'nf-life-copy',text:rec.title+' · '+rec.nextStep})))
    }
    const foot=h('div',{class:'nf-life-foot'},span('Actualizado '+localTime(brief.observedAt)+(brief.partial?' · Resumen parcial':'')),
      button('Hablar con Novo','Hablar con Novo',()=>actions.setView('prompt'),'nf-pill'))
    if(brief.calendar===null||brief.goals===null||brief.recommendations===null)foot.append(permission())
    wrap.append(header)
    if(!brief.proactive)wrap.append(h('p',{class:'nf-life-empty',text:'Los avisos están limitados por tus preferencias de Novo.'}))
    wrap.append(grid,foot)
    return wrap
  }
  function render(){
    if(dead)return
    updateLabel()
    const task=current(),title=task?.title||'Foco libre'
    if(active())renderClock(title)
    if(!visible()||State.view==='timer'){tick();return}
    const now=new Date()
    const upcoming=byDate(tasks(),'all',now).filter(t=>t.id!==task?.id&&t.scheduledStart&&Date.parse(t.scheduledStart)>now.getTime())
    const upcomingTask=upcoming[0]
    const label=active()&&!timeLeft(timer)?'Bloque terminado':timer.end===null&&active()?'En pausa':'Foco'
    const open=()=>{page='today';actions.setView('focus')}
    const main=button('Abrir agenda',h('div',{class:'nf-summary'},
      h('div',{class:'nf-line'},span(label,'nf-tag'),span(system?.battery==null?'':(system.charging?'⚡ ':'')+system.battery+'%')),
      span(title,'nf-strong'),h('progress',{max:timer.total}),
      h('div',{class:'nf-line'},span('','nf-time'),
        span(notice||error||(upcomingTask?'Sigue · '+upcomingTask.title+' · '+when(upcomingTask,now):'Abrir agenda ›'),'nf-next'))),open,'nf-open')
    glance.replaceChildren(button('Ver foco',ring(),open,'nf-hit'),main,controls(true))
    renderBar()
    if(page==='brief'){
      const scroll=panel.querySelector('.nf-life-grid')?.scrollTop??0
      panel.replaceChildren(renderBrief())
      const grid=panel.querySelector('.nf-life-grid');if(grid)grid.scrollTop=scroll
    }
    else if(page==='media')panel.replaceChildren(mediaCard())
    else if(page==='activity'){
      previousGit=State.integrations.integration_github?.data
      panel.replaceChildren(!agenda&&!github?h('div',{class:'nf-empty'},error||'Sincronizando…',
        button('Ver GitHub','Ver GitHub',()=>{github=true;void Bridge.githubRefresh('activity');render()},'nf-pill')):
        history(agenda,github,actions,()=>{github=!github;if(github)void Bridge.githubRefresh('activity');render()}))
    }else{
      const left=h('div',{class:'nf-card'},
        h('div',{class:'nf-line'},ring(),active()?button('Reiniciar bloque',svg(ICONS.arrowClockwise,15,{stroke:2}),reset,'nf-round'):
          h('div',{class:'nf-length'},...[15,25,50].map(n=>button(n+' minutos',String(n),()=>{timer=fresh(task?.id??null,n);save()},timer.total===n*60000?'chosen':'')))),
        span(label,'nf-tag'),span(title,'nf-strong'),span('','nf-time'),controls(false))
      const list=byDate(tasks(),page,now).filter(t=>t.id!==task?.id)
      const scroller=h('div',{class:'nf-list'})
      const right=h('div',{class:'nf-right'},
        h('div',{class:'nf-line'},span(page==='all'?'Todas las tareas':'A continuación','nf-strong'),
          span(agenda?list.length+(agenda.truncated?'+':'')+' pendientes'+(upcomingTask?' · '+when(upcomingTask,now):''):'')),scroller)
      if(notice||error)scroller.append(button(notice||error,notice||error,()=>void refresh(),'nf-alert'))
      if(!list.length&&!error&&!notice)scroller.append(span(loading?'Sincronizando…':page==='all'?'Sin más pendientes':'Nada más previsto. Revisa Foco para ver todas tus tareas.','nf-empty'))
      for(const t of list){
        scroller.append(button(t.title,h('span',{class:'nf-line'},h('i',{class:'nf-dot '+t.priority}),
          span(t.title,'nf-title'),span(when(t,now),'nf-date')),()=>{
            if(active()){
              notice='Reinicia el bloque para cambiar de tarea.';render();return
            }
            notice='';select(t);save()
          },'nf-row',writing))
      }
      if(State.editingAgenda){
        draft.disabled=writing
        right.append(h('div',{class:'nf-add'},draft,button('Guardar tarea',svg(ICONS.check,15,{stroke:2.5}),add,'nf-round nf-primary',writing||loading),
          button('Cerrar',svg(ICONS.xmark,13),()=>{edit(false);render()},'nf-round',writing)))
      }else if(canWrite){
        right.append(button('Añadir tarea',h('span',{},svg(ICONS.plus,14),'Añadir tarea'),()=>edit(true),'nf-new',loading||writing))
      }else if(!loading)right.append(button('Cuenta Novo',agenda?'Revisar permisos':'Conectar Novo',()=>void Bridge.openSettingsWindow('assistant'),'nf-new'))
      const scroll=panel.querySelector('.nf-list')?.scrollTop??0
      const typing=State.editingAgenda&&document.activeElement===draft
      panel.replaceChildren(left,right)
      scroller.scrollTop=scroll
      if(typing)draft.focus()
    }
    tick()
  }
  function updateLabel(){
    const left=timeLeft(timer)
    const value=active()?left?(timer.end?'Foco ':'Pausa ')+clock(left):'Bloque terminado':''
    const phase=!active()?'idle':!left?'done':timer.end?'running':'paused'
    if(State.focusCountdown!==value||State.focusPhase!==phase){
      State.focusCountdown=value;State.focusPhase=phase;State.notify()
    }
  }
  function tick(){
    const left=timeLeft(timer)
    updateLabel()
    if(active()){
      const arc=String(360*left/timer.total)+'deg'
      const text=clock(left)
      digits.textContent=miniTime.textContent=text
      compact.style.setProperty('--arc',arc)
      live.style.setProperty('--arc',arc)
    }
    if(!visible()||State.view==='timer')return
    for(const el of [glance,focus]){
      const ringEl=el.querySelector<HTMLElement>('.nf-ring')
      ringEl?.style.setProperty('--arc',String(360*left/timer.total)+'deg')
      const min=el.querySelector('.nf-min')
      if(min)min.textContent=String(Math.ceil(left/60000))
      const text=el.querySelector('.nf-time')
      if(text)text.textContent=clock(left)+(timer.end&&left?' · Hasta las '+time(new Date(timer.end)):' · '+(active()&&!left?'Tiempo cumplido':active()?'En pausa':'Listo para empezar'))
    }
    const track=glance.querySelector('progress')
    if(track)track.value=timer.total-left
  }
  let priorDay=day(new Date())
  function schedule(){
    if(dead)return
    if(!visible()&&(!timer.end||!timeLeft(timer))){
      clearInterval(interval);interval=undefined;return
    }
    if(interval)return
    interval=setInterval(()=>{
      if(timer.end&&timeLeft(timer)===0){
        timer={...timer,end:null,remaining:0}
        if(!State.voiceSpeaking&&!State.voiceCaptureActive)Sound.play('finish')
        save()
      }
      if(visible()){
        if(Date.now()-lastLoad>60000&&!State.editingAgenda)void refresh()
        if(Date.now()-lastStatus>(page==='media'?4000:20000))void readSystem()
        const today=day(new Date())
        if(priorDay!==today){priorDay=today;render()}
      }
      tick();schedule()
    },1000)
  }
  let shown=''
  function sync(){
    if(!visible()||dead)return
    if(State.view==='timer'&&!active()){actions.setView('focus');return}
    if(Date.now()-lastLoad>60000&&!State.editingAgenda)void refresh()
    if(Date.now()-lastStatus>5000)void readSystem()
    if(State.lifeReminderOpen&&State.view==='focus'){State.lifeReminderOpen=false;page='brief';void life.refresh(true);render()}
    if(shown!==State.view||page==='activity'&&github&&previousGit!==State.integrations.integration_github?.data){
      shown=State.view;render()
    }
    schedule()
  }
  const unsub=State.subscribe(()=>{
    if(State.paused&&(life.brief||life.busy))life.reset()
    refreshReminder()
    scheduleLife()
    if(!visible())shown=''
    if(State.editingAgenda&&(!visible()||State.view!=='focus'))edit(false)
  })
  function dispose(){
    dead=true;++epoch;clearInterval(interval);clearInterval(lifeInterval);life.reset();unsub();unlisten?.()
  }
  const quick:QuickHandler=async (cmd,user,valid)=>{
    const now=new Date()
    const allowed=()=>!dead&&valid()&&!State.paused
    if(!allowed())return 'Acción cancelada.'
    if(cmd.kind==='time')return (now.getHours()===1?'Es la ':'Son las ')+time(now)+'.'
    if(cmd.kind==='date')return 'Hoy es '+now.toLocaleDateString('es-DO',{dateStyle:'full'})+'.'
    if(cmd.kind==='battery'||cmd.kind==='media'){
      const info=await Bridge.islandStatus()
      if(!allowed())return 'Acción cancelada.'
      system=info
      if(cmd.kind!=='media')return info.battery==null?'Windows no informa la batería.':
        'Queda un '+info.battery+' por ciento de batería.'+(info.charging?' Está cargando.':'')
      const m=info.media,a=cmd.action
      if(!m)return 'No hay un reproductor activo en Windows.'
      if(a==='play'&&m.playing)return 'La música ya está sonando.'
      if(a==='pause'&&!m.playing)return 'La reproducción ya está en pausa.'
      const supported=a==='next'||a==='previous'?m[a]:m.toggle
      if(!supported||!await Bridge.mediaControl(m.source,a))return 'El reproductor no aceptó ese control.'
      lastStatus=0
      return {pause:'Reproducción en pausa.',play:'Reproducción reanudada.',next:'Siguiente canción.',previous:'Canción anterior.'}[a]
    }
    if(!user)return 'Conecta tu cuenta de Novo.'
    if(cmd.kind==='brief'||cmd.kind==='tomorrow'||cmd.kind==='next'||cmd.kind==='studies'||cmd.kind==='goals'||cmd.kind==='recommendation'){
      const snapshot=await life.refresh(true)
      if(!allowed())return 'Acción cancelada.'
      if(snapshot?.owner===user)return describeBrief(snapshot,cmd.kind,now)
      if(cmd.kind==='studies'||cmd.kind==='goals'||cmd.kind==='recommendation')return 'No pude verificar ese contexto en Novo.'
      // Compatibility with previous server versions. The old agenda contains
      // tasks only; never imply the calendar or school list was checked.

      if(loading||writing)return 'La agenda se está actualizando. Inténtalo en un momento.'
      await refresh()
      if(!allowed()||!agenda||owner!==user)return 'No pude verificar tu agenda.'
      const list=cmd.kind==='tomorrow'?byDate(tasks(),'all',now).filter(t=>taskDay(t)===day(shift(now,1))):byDate(tasks(),'today',now)
      if(cmd.kind==='next'){
        const next=byDate(tasks(),'all',now).find(t=>t.scheduledStart&&Date.parse(t.scheduledStart)>now.getTime())
        return (next?'La próxima tarea es '+next.title+', '+when(next,now)+'.':'No veo otra tarea con hora programada.')+' Solo pude consultar tus tareas.'
      }
      if(!list.length)return (cmd.kind==='tomorrow'?'No veo tareas para mañana.':'No veo tareas pendientes para hoy.')+' Solo pude consultar tus tareas.'
      const intro=list.length===1?'Veo una tarea pendiente. ':'Veo '+list.length+' tareas pendientes. '
      return intro+list.slice(0,3).map(t=>t.title+' · '+when(t,now)).join('. ')+'. Solo pude consultar tus tareas.'
    }
    if(owner!==user){
      if(owner||loading||writing)return 'Espera a que se actualice la cuenta.'
      owner=user;restoreTimer()
    }
    if(cmd.kind==='focus'){
      if(active()&&timeLeft(timer))return 'Ya tienes un bloque. Quedan '+clock(timeLeft(timer))+'.'
      timer=toggle(fresh(timer.id,cmd.minutes??timer.total/60000))
      save()
      return 'Inicié un bloque de '+timer.total/60000+' minutos. Termina a las '+time(new Date(timer.end!))+'.'
    }
    if(!active()||!timeLeft(timer))return 'No hay un bloque de foco en curso.'
    if(cmd.kind==='pause'&&timer.end||cmd.kind==='resume'&&!timer.end){timer=toggle(timer);save()}
    const seconds=Math.ceil(timeLeft(timer)/1000)
    return (timer.end?'Foco activo. ':'Foco en pausa. ')+'Quedan '+Math.floor(seconds/60)+' minutos y '+seconds%60+' segundos.'
  }
  if(active()){render();schedule()}
  if(life.enabledOwner)void life.refresh()
  scheduleLife()
  return {glance:{el:glance,sync},timer:{el:live,compact,sync},focus:{el:focus,sync,dispose},quick}
}
