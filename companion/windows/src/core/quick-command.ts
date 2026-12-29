import type { Transport } from './agenda'

export type QuickCommand = { kind:'time'|'battery'|'brief'|'tomorrow'|'next'|'pause'|'resume'|'remaining' }
  | { kind:'media'; action:Transport }
  | { kind:'focus'; minutes?:number }
export type QuickHandler = (command:QuickCommand,user:string,valid:()=>boolean)=>Promise<string>

// Only complete, unambiguous sentences. Never extract an instruction from dictated prose.
export function quickCommand(text:string):QuickCommand|null{
  if(text.length>140||/[\r\n\0]/.test(text))return null
  const s=text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .trim().replace(/^novo[,.:]?\s+/,'').replace(/^[¿¡]/,'').replace(/[.?!]+$/,'').replace(/,? por favor$/,'').replace(/\s+/g,' ').trim()
  if(/^(que hora es|dime la hora)$/.test(s))return {kind:'time'}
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
