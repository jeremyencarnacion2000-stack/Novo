import { localControlIntent, parseDesktopCommand, type DesktopCommand, type DesktopWindowAction } from './desktop-command'
import { quickCommand, type QuickCommand } from './quick-command'

type Topic = {kind:'app'; id:string}|{kind:'focus'|'media'|'agenda'}
export interface Intent {
  quick?:QuickCommand
  command?:DesktopCommand
  sequence?:DesktopCommand[]
  clarify?:string
  planGoal?:string
  listen?:boolean
  prompt?:string
  close?:boolean
}
const plain=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
const short=(s:string)=>s.trim().replace(/^[¿¡]+/,'').replace(/[.!?]+$/,'').trim()

// Strip only whole, leading request frames. Never search for a command inside a quotation.
function request(raw:string){
  return short(raw).replace(/^(?:oye[, ]+)?novo[,.: ]+/iu,'').replace(/^[¿¡]+/,'')
    .replace(/^(?:y ahora|ahora|despu[eé]s|entonces|luego|por favor)[, ]+/iu,'')
    .replace(/^(?:(?:me )?(?:puedes|podr[ií]as)|(?:quiero|necesito|me gustar[ií]a) que(?: me)?|hazme el favor de)\s+/iu,'')
    .replace(/^(?:por favor|me)[, ]+/iu,'').replace(/,?\s+por (?:favor|fa)$/iu,'').trim()
    .replace(/^(?:abres|abras|abrirme|abrir|[aá]breme)\s+/iu,'abre ')
    .replace(/^(?:minimices|minimizarme|minimizar)\s+/iu,'minimiza ')
    .replace(/^(?:maximices|maximizarme|maximizar)\s+/iu,'maximiza ')
    .replace(/^(?:restaures|restaurarme|restaurar)\s+/iu,'restaura ')
    .replace(/^(?:inicies|iniciar|iniciarme)\s+/iu,'inicia ')
    .replace(/^(?:pongas|poner|ponerme|ponme)\s+/iu,'pon ')
    .replace(/^(?:pauses|pausar|pausarme)\s+/iu,'pausa ')
    .replace(/^(?:reanudes|reanudar)\s+/iu,'reanuda ')
    .replace(/^(?:pulsar|pulses)\s+/iu,'pulsa ')
    .replace(/^(?:presionar|presiones)\s+/iu,'presiona ')
    .replace(/^(?:hacer|hagas) clic[k]? en\s+/iu,'haz clic en ')
    .replace(/^(?:seleccionar|selecciones)\s+/iu,'selecciona ')
    .replace(/^(?:escribir|escribas)\s+/iu,'escribe ')
    .replace(/^(?:capturar|captur[aá]me|captures|toma una captura de)\s+/iu,'captura ')
    .replace(/^(?:inspeccionar|inspecciones|mu[eé]strame los controles de)\s+/iu,'inspecciona ')
    .replace(/^(?:apagar|apagues)\s+/iu,'apaga ').replace(/^(?:encender|enciendas)\s+/iu,'enciende ')
    .replace(/^(?:activar|actives)\s+/iu,'activa ').replace(/^(?:desactivar|desactives)\s+/iu,'desactiva ')
    .replace(/^(?:dime|decirme|digas)\s+(?=(?:qu[eé]|cu[aá]nt|cu[aá]l))/iu,'')
}

const references:[RegExp,DesktopWindowAction][]=[
  [/^(?:maximiza(?:lo|la| esa ventana| esa app)|maximizar(?:lo|la)|pon(?:lo|la) en pantalla completa|hazl[oa] mas grande)$/,'maximize'],
  [/^(?:minimiza(?:lo|la| esa ventana| esa app)|minimizar(?:lo|la)|oculta esa ventana)$/,'minimize'],
  [/^(?:restaura(?:lo|la| esa ventana| esa app)|restaurar(?:lo|la)|vuelve a su tamano original)$/,'restore'],
  [/^(?:enfoca(?:lo|la| esa ventana)|trae(?:lo|la) al frente|vuelve a esa ventana)$/,'focus'],
]
function desktop(text:string,id?:string):Intent{
  const s=plain(text)
  for(const [pattern,action] of references)if(pattern.test(s))
    return id?{command:{appId:id,action}}:{clarify:'¿Qué aplicación quieres que cambie? Dime la acción y el nombre.'}
  if(id&&/^(?:pulsa|presiona|haz clic en|selecciona) (?:el boton )?(?:atras|adelante|volver|inicio|vista|calendario|acercar|alejar|buscar)$/u.test(s)){
    return {command:parseDesktopCommand(text+' en '+id)??undefined}
  }
  return {command:parseDesktopCommand(text)??undefined}
}

function simple(s:string,topic?:Topic):Intent{
  const direct=quickCommand(s)
  if(direct)return {quick:direct}
  const normalized=plain(s)
  if(/^(?:que tengo pendiente hoy|que hay en mi agenda|como esta mi dia|como va mi dia|que toca hoy|mis tareas de hoy|lee mi agenda|resume mi dia)$/.test(normalized))
    return {quick:{kind:'brief'}}
  if(/^(?:y )?(?:que sigue|que viene despues|la siguiente|que mas tengo)$/.test(normalized)&&topic?.kind==='agenda')
    return {quick:{kind:'next'}}
  if(/^(?:y )?(?:que tengo )?manana$/.test(normalized)&&(topic?.kind==='agenda'||normalized.includes('tengo')))
    return {quick:{kind:'tomorrow'}}
  if(/^(?:como esta la bateria|cuanta pila queda|cuanta carga me queda|que porcentaje de bateria tengo)$/.test(normalized))
    return {quick:{kind:'battery'}}
  if(/^(?:cuanto (?:tiempo )?(?:me )?(?:queda|falta)|como va el foco)$/.test(normalized)&&topic?.kind==='focus')
    return {quick:{kind:'remaining'}}
  if(/^(?:pausa(?:lo|la)?|pausar(?:lo|la)|reanuda(?:lo|la)?|continua(?:lo|la)?|retoma(?:lo|la)?|sigue|dale play)$/.test(normalized)){
    const pause=normalized.startsWith('pausa')
    if(topic?.kind==='media')return {quick:{kind:'media',action:pause?'pause':'play'}}
    if(topic?.kind==='focus')return {quick:{kind:pause?'pause':'resume'}}
    if(/^(?:pausa|reanuda)/.test(normalized))return {clarify:'¿Te refieres a la música o al temporizador? Dime, por ejemplo, «pausa la música».'}
  }
  if(/^(?:pon|inicia|quiero|necesito|dame|vamos a trabajar|vamos a estudiar|quiero concentrarme|vamos a concentrarnos) /.test(normalized)){
    const match=normalized.match(/^(?:pon|inicia|quiero|necesito|dame|vamos a trabajar|vamos a estudiar|quiero concentrarme|vamos a concentrarnos) (?:un temporizador (?:para|por) |por |durante )?([a-z0-9 ]{1,22}) minutos?(?: de (?:foco|concentracion|estudio)| para (?:estudiar|concentrarme|trabajar))?$/)
    if(match){
      const timer=quickCommand('inicia foco de '+match[1]+' minutos')
      if(timer)return {quick:timer}
    }
  }
  const intent=desktop(s,topic?.kind==='app'?topic.id:undefined)
  if(intent.command||intent.clarify)return intent
  if(localControlIntent(s)||/^escribe\s/iu.test(s))
    return {clarify:'Indica el control y la app. Para escribir, pon el texto entre comillas. La solicitud se quedó en este PC.'}
  if(/^(?:organiza|organizar|prepara|preparar|ordena|acomoda|distribuye) (?:mi |mis |el |las )?(?:escritorio|ventanas|espacio de trabajo|aplicaciones)(?: |$)/.test(normalized))
    return {planGoal:s}
  return {}
}

export class Dialogue {
  private topic?:Topic
  private expires=0
  clear(){this.topic=undefined;this.expires=0}
  remember(topic:Topic,now=Date.now()){this.topic=topic;this.expires=now+90000}
  rememberQuick(cmd:QuickCommand){
    if(cmd.kind==='media')this.remember({kind:'media'})
    else if(['brief','next','tomorrow'].includes(cmd.kind))this.remember({kind:'agenda'})
    else if(['focus','pause','resume','remaining'].includes(cmd.kind))this.remember({kind:'focus'})
    else this.clear()
  }
  interpret(raw:string,now=Date.now()):Intent{
    if(!raw||raw.length>800||/[\x00-\x1f]/.test(raw))return {}
    if(now>=this.expires||now<this.expires-90000)this.clear()
    let text=request(raw)
    if(!text)return {}
    const start=text.match(/^(?:hablemos|modo conversaci[oó]n|inicia (?:una |la )?conversaci[oó]n)(?:[,.: ]+(.+))?$/iu)
    if(start&&!start[1])return {listen:true}
    if(start)text=request(start[1])
    const normalized=plain(text)
    if(/^(?:eso es todo|gracias eso es todo|termina la conversacion|deja de escuchar|fin de la conversacion|hasta luego|silencio|para|cancela|cancelar|nada mas|listo,? gracias)$/.test(normalized))
      return {close:true}
    if(/^(?:no |nunca |evita |sin |si |cuando |como |que pasa si )/.test(normalized)&&!/^como (?:va|esta) /.test(normalized))return {}
    // Preserve explicit plan consent and never treat text inside a plan as a direct request.
    if(/^(?:planifica|planificar|plan|secuencia)[: ]/.test(normalized))return {}
    // Only directly requested, reversible window steps can skip plan review.
    const parts=text.split(/\s*(?:,?\s+y(?: luego| despues| después)?\s+|,\s*(?:luego |despu[eé]s )?|;\s*|\.\s+)(?=(?:abre|abrir|enfoca|minim[ií]za|maxim[ií]za|rest[aá]ura|trae|ponl|ahora |cambia a ))/iu)
    if(parts.length>1&&!/["“”«»]/.test(text)){
      const sequence:DesktopCommand[]=[]
      let id=this.topic?.kind==='app'?this.topic.id:undefined
      for(const part of parts){
        const step=desktop(request(part),id).command
        if(!step||step.projectName||step.target||step.action==='capture'||step.action==='inspect'||sequence.length>=4)
          return {clarify:'No inicié la secuencia. Dime hasta cuatro acciones de ventana, una tras otra.'}
        sequence.push(step);id=step.appId
      }
      if(sequence.length===2&&sequence[0].action==='open'&&sequence[1].appId===sequence[0].appId&&sequence[1].action!=='open'&&!sequence[0].afterOpen)
        return {command:{...sequence[0],afterOpen:sequence[1].action as DesktopWindowAction},listen:!!start}
      return {sequence,listen:!!start}
    }
    return {...simple(text,this.topic),listen:!!start,...(start?{prompt:text}:{})}
  }
}
