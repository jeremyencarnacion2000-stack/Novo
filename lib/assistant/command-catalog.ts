export type AssistantCommand =
  | {type:'task.list'}
  | {type:'task.create';title:string;dueDate?:string}
  | {type:'twin.status'}

const DAY_MS=86_400_000
function isoDay(raw:string):boolean{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))return false
  const date=new Date(raw+'T00:00:00Z')
  return Number.isFinite(+date)&&date.toISOString().slice(0,10)===raw
}
/** A device local day is context, not identity or authority. Time zones can
 * differ by one day from UTC. Missing/unreasonable dates cannot resolve relative terms. */
export function validatedLocalDay(raw:string|null,now=new Date()):string|undefined{
  if(!raw||!isoDay(raw))return undefined
  const utcDay=new Date(now.toISOString().slice(0,10)+'T00:00:00Z')
  return Math.abs(+new Date(raw+'T00:00:00Z')-+utcDay)<=DAY_MS?raw:undefined
}
function parseDatedTitle(raw:string,today?:string):{title:string;dueDate:string}|null{
  const suffix=raw.match(/^(.+?)\s+(?:(?:para|el)\s+)?(hoy|ma[nñ]ana|\d{4}-\d{2}-\d{2})$/iu)
  const prefix=raw.match(/^(hoy|ma[nñ]ana)\s+(.+)$/iu)
  if(!suffix&&!prefix)return null
  const title=(suffix?.[1]??prefix![2]).trim(),date=(suffix?.[2]??prefix![1]).toLowerCase()
  if(!title||title.length>180||/^(?:para|el)$/i.test(title)||/\b(?:a las?\s|\d{1,2}:\d{2}|hoy|ma[nñ]ana)\b/iu.test(title))return null
  const relative=/^(?:hoy|ma[nñ]ana)$/i.test(date)
  if(relative&&(!today||!isoDay(today)))return null
  if(!relative&&!isoDay(date))return null
  const dueDate=relative?new Date(+new Date(today+'T00:00:00Z')+(date==='hoy'?0:DAY_MS)).toISOString().slice(0,10):date
  return {title,dueDate}
}

/** Small deterministic catalog: ambiguous or open-ended requests stay in chat. */
export function matchAssistantCommand(text:string,today?:string):AssistantCommand|null {
  if(/[\r\n\0]/.test(text))return null
  const input=text.trim().replace(/\s+/g,' ').replace(/^(?:novo[,.:]?\s+)/i,'')
  const reminder=input.match(/^recu[eé]rdame\s+(.{1,220})$/iu)
  if(reminder){
    const dated=parseDatedTitle(reminder[1].replace(/[.!]+$/,'').trim(),today)
    return dated?{type:'task.create',...dated}:null
  }
  const create=input.match(/^(?:crea(?:r)?|añade?|agrega?|create|add)\s+(?:una?\s+)?tarea\s*[:,-]?\s+(.{1,180})$/i)
  if(create){
    const title=create[1].trim().replace(/[.!?]+$/,'').trim()
    const dated=parseDatedTitle(title,today)
    if(dated)return {type:'task.create',...dated}
    // Don't accidentally save a relative deadline as an undated task title.
    if(/(?:^|\s)(?:hoy|ma[nñ]ana|\d{4}-\d{2}-\d{2})(?:\s|$)/iu.test(title))return null
    return title?{type:'task.create',title}:null
  }
  if(/^(?:lista|mu[eé]strame|ens[eé]ñame|show|list)\s+(?:mis\s+|my\s+)?(?:tareas|pendientes|tasks|to[- ]?dos)\s*\??$/i.test(input)
    || /^(?:qu[eé]|what|which)\s+(?:tareas|pendientes|tasks)\s+(?:tengo|hay|do i have|are pending)\s*\??$/i.test(input))return {type:'task.list'}
  if(/^(?:(?:c[oó]mo\s+est[aá](?:\s+mi)?|dime\s+mi|what(?:'s| is)\s+my)\s+(?:estado\s+cognitivo|estado|cognitive status|energy|energ[ií]a))\s*\??$/i.test(input))return {type:'twin.status'}
  return null
}
