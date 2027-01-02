import type { Transport } from './agenda'

export type QuickCommand = { kind:'time'|'date'|'battery'|'brief'|'tomorrow'|'next'|'studies'|'goals'|'recommendation'|'pause'|'resume'|'remaining' }
  | { kind:'media'; action:Transport }
  | { kind:'focus'; minutes?:number }
export type QuickHandler = (command:QuickCommand,user:string,valid:()=>boolean)=>Promise<string>

// Only complete, unambiguous sentences. Never extract an instruction from dictated prose.
export function quickCommand(text:string):QuickCommand|null{
  if(text.length>140||/[\r\n\0]/.test(text))return null
  const s=text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .trim().replace(/^novo[,.:]?\s+/,'').replace(/^[¿¡]/,'').replace(/[.?!]+$/,'').replace(/,? por favor$/,'').replace(/\s+/g,' ').trim()
  // Accept spoken punctuation only inside a complete, local question.
  // A city, an extra clause or a future date must not get the local answer.
  const question=s.replace(/^(?:dime|decirme|decir|dame|muestrame|ensename|indicame|quiero saber)[, ]+/, '')
    .replace(/^[¿¡]/,'').replace(/ +/g,' ').trim()
  if(/^(?:que hora es(?: ahora)?|(?:cual es )?la hora(?: actual| de ahora)?)$/.test(question))return {kind:'time'}
  if(/^(?:que (?:dia|fecha) es(?: hoy)?|(?:cual es )?la fecha(?: actual| (?:de )?hoy)?|en que fecha estamos|a que dia estamos)$/.test(question))return {kind:'date'}
  if(/^(?:que tengo en mi agenda(?: para)?|como (?:esta|tengo) (?:mi|el) horario(?: de)?|(?:mi|la) agenda (?:de|para)) hoy$/.test(question))return {kind:'brief'}
  if(/^(?:que tengo en mi agenda(?: para)?|(?:mi|la) agenda (?:de|para)) manana$/.test(question))return {kind:'tomorrow'}
  if(/^(?:que tengo (?:pendiente )?(?:de la universidad|para la universidad|de estudios)|(?:mis |las )?tareas (?:de la universidad|academicas)|pendientes academicos)$/.test(question))return {kind:'studies'}
  if(/^(?:cuales son mis objetivos(?: activos)?|mis objetivos activos|mis metas activas)$/.test(question))return {kind:'goals'}
  if(/^(?:cual es mi (?:ultima|proxima) recomendacion|mi recomendacion mas reciente)$/.test(question))return {kind:'recommendation'}
  if(/^(cuanta bateria (queda|tengo|me queda)|nivel de bateria|como va la bateria)$/.test(s))return {kind:'battery'}
  if(/^(que tengo hoy|resumen de hoy|dame (el |mi )?resumen del dia|que tengo para hoy)$/.test(s))return {kind:'brief'}
  if(/^(que sigue en mi agenda|cual es mi (proxima|siguiente) tarea|que tengo despues)$/.test(s))return {kind:'next'}
  if(/^(pausa|pausar) (el |mi )?(foco|temporizador|bloque de foco)$/.test(s))return {kind:'pause'}
  if(/^(reanuda|continua|retoma) (el |mi )?(foco|temporizador|bloque de foco)$/.test(s))return {kind:'resume'}
  if(/^(cuanto (tiempo )?(me )?queda (de foco|en el temporizador)|como va el temporizador)$/.test(s))return {kind:'remaining'}
  const start=s.match(/^(?:inicia|empieza|comienza|pon) (?:un |el |mi )?(?:bloque de foco|foco|temporizador|bloque de concentracion)(?: (?:de |por |durante )?(\d{1,3}|cinco|diez|quince|veinte|veinticinco|treinta|cuarenta y cinco|cincuenta|sesenta) minutos?)?$/)
  if(start){
    if(!start[1])return {kind:'focus'}
    const words:Record<string,number>={cinco:5,diez:10,quince:15,veinte:20,veinticinco:25,treinta:30,'cuarenta y cinco':45,cincuenta:50,sesenta:60}
    const minutes=words[start[1]]??Number(start[1])
    if(minutes>=1&&minutes<=180)return {kind:'focus',minutes}
  }
  if(/^(?:pon|reproduce|dale play a) (?:la )?(?:musica|cancion)$/.test(s))return {kind:'media',action:'play'}
  if(/^(?:pasa|cambia|salta) (?:de |a la siguiente |la )?(?:cancion|pista)$/.test(s))return {kind:'media',action:'next'}
  if(/^pausa (?:la )?(musica|reproduccion|cancion)$/.test(s))return {kind:'media',action:'pause'}
  if(/^(?:reanuda|continua) (?:la )?(musica|reproduccion|cancion)$/.test(s))return {kind:'media',action:'play'}
  if(/^(siguiente cancion|pasa a la siguiente cancion|siguiente pista)$/.test(s))return {kind:'media',action:'next'}
  if(/^(cancion anterior|pista anterior|vuelve a la cancion anterior)$/.test(s))return {kind:'media',action:'previous'}
  return null
}
