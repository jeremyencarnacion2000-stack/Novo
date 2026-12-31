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
  return short(raw).replace(/^(?:oye[, ]+)?(?:novo[,.:!?¿¡ ]+){1,3}/iu,'').replace(/^[¿¡]+/,'')
    .replace(/^(?:y ahora|ahora|despu[eé]s|entonces|luego|por favor)[, ]+/iu,'')
    .replace(/^(?:(?:me )?(?:puedes|podr[ií]as)|(?:quiero|necesito|me gustar[ií]a) que(?: me)?|hazme el favor de)\s+/iu,'')
    .replace(/^(?:por favor|me)[, ]+/iu,'').replace(/,?\s+por (?:favor|fa)$/iu,'').trim()
    .replace(/^(?:abra|abres|abras|abrirme|abrir|[aá]breme)\s+/iu,'abre ')
    .replace(/^(?:minimices|minimizarme|minimizar)\s+/iu,'minimiza ')
    .replace(/^(?:maximices|maximizarme|maximizar)\s+/iu,'maximiza ')
    .replace(/^(?:restaures|restaurarme|restaurar)\s+/iu,'restaura ')
    .replace(/^(?:inicies|iniciar|iniciarme)\s+/iu,'inicia ')
    .replace(/^(?:pongas|poner|ponerme|ponme)\s+/iu,'pon ')
    .replace(/^(?:pauses|pausar|pausarme)\s+/iu,'pausa ')
    .replace(/^(?:reanudes|reanudar)\s+/iu,'reanuda ')
    .replace(/^(?:se[nñ]alar(?:me)?|se[nñ]ales)\s+/iu,'señala ')
    .replace(/^(?:bajar|bajes)\s+/iu,'baja ').replace(/^(?:subir|subas)\s+/iu,'sube ')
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
  // Closing is not minimizing and must never terminate a process. Use the
  // existing observed-control review path, scoped to the last verified app.
  // The spaced form is an ordinary Spanish ASR tokenization, not a wake alias.
  if(/^(?:cierr[ae](?: ?(?:lo|la))?|cierr[ae] esa ventana)$/.test(s))
    return id?{command:{appId:id,action:'inspect',target:{kind:'invoke',label:'Cerrar ventana'}}}:
      {clarify:'¿Qué ventana quieres cerrar? Dime la aplicación.'}
  for(const [pattern,action] of references)if(pattern.test(s))
    return id?{command:{appId:id,action}}:{clarify:'¿Qué aplicación quieres que cambie? Dime la acción y el nombre.'}
  const explicit=parseDesktopCommand(text)
  if(explicit)return {command:explicit}
  if(id&&/^(?:pulsa |presiona |haz clic[k]? en |selecciona |senala(?:me)? |muestrame donde esta |donde esta |desplazate |haz scroll |(?:baja|sube)(?: una pagina)?$|(?:activa|desactiva) (?:el )?(?:ajuste de linea|barra de estado)$)/u.test(s)
    && !/\s+en\s+\S+.+\s+en\s+|[“”"«»]|[,;]|\b(?:luego|despues|excepto|pero|si|no)\b/iu.test(s)){
    // An opaque catalog ID is never parsed as a free-form application name.
    const implicit=parseDesktopCommand(text+' en Destino')
    if(implicit?.appId==='Destino'&&(implicit.target||implicit.scroll))return {command:{...implicit,appId:id}}
  }
  return {}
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
  if(localControlIntent(s)||/^(?:baja|sube)(?: una pagina)?$/.test(normalized)||/^escribe\s/iu.test(s))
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
  // Only for automatic speech turns. Never edit a draft, a field value or an arbitrary app name.
  interpretHandsFree(raw:string,now=Date.now()):Intent{
    if(!raw||raw.length>800||/[\x00-\x1f]/.test(raw))return {}
    const body=request(raw)
    const normalized=plain(body)
    // Keep an uncertain command out of both the executor and the remote planner.
    const conditional=/^(?:no|nunca|evita|sin|si|cuando)\b/.test(normalized)
    const hasAction=/\b(?:abrir|abr[ea]s?|minimi[czs]\w*|maximi[czs]\w*|paus\w*|reanud\w*|pon(?:gas)?|encien[dt]\w*|apag\w*|activ\w*|desactiv\w*|borr\w*|envi\w*|puls\w*|elimin\w*|cierr\w*|cerr\w*)\b/.test(normalized)
    const correction=/\b(?:no|nunca|excepto|pero|solo si|mejor|espera|cancelalo)\b/.test(normalized)
    const startsAction=/^(?:abre|abrir|maximi[sz]a|minimi[sz]a|restaura|enfoca|pausa|reanuda|pon|activa|desactiva|apaga|enciende|cierra)\b/.test(normalized)
    if((conditional&&hasAction)||(startsAction&&correction))
      return {clarify:'No hice cambios. ¿Qué quieres que haga?'}
    // A physical property isn't a window title. Do not turn appliance or
    // display requests into window operations, even with an active app.
    if(/^(?:minimi[sz]a|maximi[sz]a|restaura) (?:(?:el|la|los|las) )?(?:potencia|intensidad|luz|luces|iluminacion|brillo|volumen|temperatura|sonido|velocidad|consumo)\b/.test(normalized))
      return {clarify:'¿Qué dispositivo o ajuste quieres cambiar?'}
    // "Sierra" is an acoustically plausible transcription of "cierra" in
    // Spanish, but it is also a different word. Ask in the active conversation
    // without selecting, inspecting or closing a window.
    if(this.topic?.kind==='app'&&now<this.expires&&now>=this.expires-90000&&
      /^(?:sierra(?: ?l[oa])?|serral[oa])$/.test(normalized))
      return {clarify:'¿Quieres cerrar la última ventana? Si es así, di «ciérrala».'}
    const app=normalized.match(/^(abre|abrir|maximiza|minimiza|maximisa|minimisa|restaura|enfoca) (?:el |la )?(block? de notas|calculadora|explorador de archivos|google chrome)$/)
    if(!app||(!app[1].endsWith('misa')&&!app[2].startsWith('block ')))return this.interpret(raw,now)
    const verb=app[1].replace(/misa$/,'miza')
    const target=app[2].endsWith(' de notas')?'bloc de notas':app[2]
    return this.interpret(verb+' '+target,now)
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
    // Spoken text is literal, even if it contains another imperative. It stays
    // local and always goes through the one-use field replacement review.
    const field=text.match(/^escribe en (.{1,100}?) de (.{1,120}?) (?:el (?:texto|mensaje)|lo siguiente)[:, ]+(.{1,512})$/iu)
    if(field){
      const command=parseDesktopCommand('escribe "texto" en '+field[1]+' de '+field[2])
      if(command?.target?.kind==='set-text'&&field[3].trim())
        return {command:{...command,target:{...command.target,value:field[3].trim()}},listen:!!start}
      return {clarify:'No identifiqué el campo y la aplicación. El texto se quedó en este PC.'}
    }
    if(/^(?:eso es todo|gracias eso es todo|termina la conversacion|deja de escuchar|fin de la conversacion|hasta luego|silencio|para|cancela|cancelar|nada mas|listo,? gracias)$/.test(normalized))
      return {close:true}
    if(/^como tengo /.test(normalized)){
      const agenda=quickCommand(text)
      return agenda?.kind==='brief'?{quick:agenda}:{}
    }
    if(/^(?:no |nunca |evita |sin |si |cuando |como |que pasa si )/.test(normalized)&&!/^como (?:va|esta) /.test(normalized))return {}
    // Preserve explicit plan consent and never treat text inside a plan as a direct request.
    if(/^(?:planifica|planificar|plan|secuencia)[: ]/.test(normalized))return {}
    // Only explicit local steps. A sensitive final control still requires its own review.
    if(/^(?:abre|abrir|enfoca|maximiza|minimiza|restaura) .+(?: y |, |; )(?:luego |despues )?(?:apaga|enciende|activa|desactiva|borra|elimina|envia|escribe|compra|paga) /.test(normalized))
      return {clarify:'No inicié la secuencia. Pídeme esa acción por separado para revisar el destino.'}
    const parts=text.split(/\s*(?:,?\s+y(?: luego| despues| después)?\s+|,\s*(?:luego |despu[eé]s )?|;\s*|\.\s+)(?=(?:abre|abrir|enfoca|minim[ií]za|maxim[ií]za|rest[aá]ura|trae|ponl|ahora |cambia a |selecciona |pulsa |presiona |haz clic|se[nñ][aá]la|mu[eé]strame d[oó]nde|inspecciona |captura |baja\b|sube\b|despl[aá]zate |haz scroll ))/iu)
    if(parts.length>1&&!/["“”«»]/.test(text)){
      const sequence:DesktopCommand[]=[]
      let id=this.topic?.kind==='app'?this.topic.id:undefined
      for(const [index,part] of parts.entries()){
        const step=desktop(request(part),id).command
        const intermediate=index<parts.length-1
        if(!step||step.projectName||sequence.length>=4||
          (intermediate&&(step.action==='capture'||(step.action==='inspect'&&step.target?.kind!=='select'))))
          return {clarify:'No inicié la secuencia. Dime hasta cuatro acciones de ventana, una tras otra.'}
        sequence.push(step);id=step.appId
      }
      if(sequence.length===2&&sequence[0].action==='open'&&sequence[1].appId===sequence[0].appId&&!['open','capture','inspect'].includes(sequence[1].action)&&!sequence[0].afterOpen)
        return {command:{...sequence[0],afterOpen:sequence[1].action as DesktopWindowAction},listen:!!start}
      return {sequence,listen:!!start}
    }
    return {...simple(text,this.topic),listen:!!start,...(start?{prompt:text}:{})}
  }
}
