import type {DesktopAppChoice,DesktopWindowChoice,DesktopElementSnapshot,DesktopElementChoice,DesktopWindowImage} from './bridge';
import type {NovoLocalContext,NovoAuthorization} from './novo-chat';
export type DesktopAppId=string
export type DesktopWindowAction='focus'|'minimize'|'maximize'|'restore'
export type ControlTarget = {kind:'toggle';label:string;desired:'on'|'off'}|{kind:'point'|'invoke'|'select';label:string}|{kind:'set-text';label:string;value:string}
export type DesktopCommand={scroll?:'scroll-down'|'scroll-up';target?:ControlTarget;appId:DesktopAppId;appName?:string;action:'open'|'inspect'|'capture'|DesktopWindowAction;afterOpen?:DesktopWindowAction;projectName?:string;projectQuery?:'pendingTasks'}

const aliases:Record<string,DesktopAppId>={
  'configuracion':'windows-settings','settings':'windows-settings','windows settings':'windows-settings',
  'chrome':'chrome','google chrome':'chrome','edge':'edge','microsoft edge':'edge',
  'firefox':'firefox','visual studio code':'vscode','vs code':'vscode','vscode':'vscode','code':'vscode',
  'bloc de notas':'notepad','notepad':'notepad','explorador de archivos':'explorer','explorer':'explorer',
}
const actions:[RegExp,DesktopCommand['action']][]=[
  [/^(?:captura|capturar|capture|observa|observe)\s+(?:(?:la|el)\s+)?(?:ventana\s+de\s+)?/, 'capture'],
  [/^(?:inspecciona|inspeccionar|inspect)\s+(?:(?:la|el|los)\s+)?(?:(?:ventana|controles)\s+de\s+)?/, 'inspect'],
  [/^(?:abre|abrir|ábreme|abreme|inicia|open|launch)\s+(?:(?:la|el)\s+)?(?:app\s+)?/, 'open'],
  [/^(?:enfoca|enfocar|muestra|cambia\s+a|focus|switch\s+to)\s+(?:(?:la|el)\s+)?(?:ventana\s+de\s+)?/, 'focus'],
  [/^(?:minimiza|minimizar|minimize)\s+(?:(?:la|el)\s+)?(?:ventana\s+de\s+)?/, 'minimize'],
  [/^(?:maximiza|maximizar|maximize)\s+(?:(?:la|el)\s+)?(?:ventana\s+de\s+)?/, 'maximize'],
  [/^(?:restaura|restaurar|restore)\s+(?:(?:la|el)\s+)?(?:ventana\s+de\s+)?/, 'restore'],
]

/** Accept only a complete, single-app utterance so dictation cannot run a partial guess. */
export function parseDesktopCommand(text:string):DesktopCommand|null {
  if(text.length>512||/[\r\n\u0000-\u001f]/.test(text))return null
  const input=text.trim().replace(/^novo[,:]?\s+/i,'').replace(/[.!?]+$/,'').trim().replace(/\s+/g,' ')
  // A named control is only a request for inspection. A fresh, unique
  // match must still be reviewed by the user before any side effect.
  const scroll=input.match(/^(baja|sube|despl[aá]zate (?:hacia )?(?:arriba|abajo)|haz scroll (?:hacia )?(?:arriba|abajo))(?: una (?:p[aá]gina|pantalla))? en (.{1,120})$/iu)
  if(scroll){
    const name=scroll[2].trim()
    if(!name||/\s+(?:y|and)\s+|[\\/:;|&<>]|--/iu.test(name))return null
    return {appId:alias(name)??name,action:'capture',scroll:/sube|arriba/i.test(scroll[1])?'scroll-up':'scroll-down'}
  }
  const point=input.match(/^(se[nñ][aá]la(?:me)?|ind[ií]came|mu[eé]strame d[oó]nde est[aá]|d[oó]nde est[aá]) (?:(?:el|la) (?:bot[oó]n|pesta[nñ]a|opci[oó]n) )?(.{1,100}?) en (.{1,120})$/iu)
  const press=input.match(/^(pulsa|presiona|haz clic en|haz click en|selecciona) (?:el botón )?(.{1,100}?) en (.{1,120})$/iu);
  const write=text.trim().replace(/^novo[,:]?\s+/i,'').match(/^escribe\s+["“]([^"“”]+)["”]\s+en\s+(.{1,100}?)\s+de\s+(.{1,120}?)\.?$/iu);
  const toggle=input.match(/^(activa|desactiva) (?:(?:el|la) )?(.{1,100}?) en (.{1,120})$/iu);
  const wifi=input.match(/^(activa|desactiva|enciende|apaga) (?:el )?wi[- ‑]?fi$/iu);
  if(wifi)return {action:'inspect',appId:'windows-settings',appName:'Configuración',target:{
    kind:'toggle',label:'Wi-Fi',desired:/^(activa|enciende)$/iu.test(wifi[1])?'on':'off'}};
  const match=point??press??write??toggle;
  if(match){
    const name=match[3].trim(),label=match[2].trim();
    if(!name||!label||/\s+(?:y|and)\s+|[\\/:;|&<>]|--/iu.test(name+' '+label))return null;
    const target:ControlTarget=point?{kind:'point',label}:toggle?{kind:'toggle',label,desired:normalize(toggle[1])==='activa'?'on':'off'}:write?{kind:'set-text',label,value:write[1]}:
      {kind:normalize(match[1])==='selecciona'?'select':'invoke',label};
    return {appId:alias(name)??name,action:'inspect',target,...(alias(name)==='windows-settings'?{appName:name}:{})};
  }
  for(const [prefix,action] of actions){
    const match=input.toLocaleLowerCase().match(prefix)
    if(!match)continue
    const raw=input.slice(match[0].length);
    const follow=raw.match(/^(.+?)\s+(?:y\s+(maxim[ií]za|minim[ií]za|rest[aá]ura|enf[oó]ca)(?:lo|la)|and\s+(maximize|minimize|restore|focus)\s+it)$/iu);
    if(follow&&action!=='open')return null;
    const afterOpen=follow?followUps[normalize(follow[2]??follow[3])]:undefined;
    const target=follow?follow[1]:raw;
    const taskQuery=target.match(/^(.+?)\s+(?:y\s+(?:revisa\s+las\s+tareas\s+pendientes\s+de|dime\s+qu[eé]\s+tarea\s+pendiente\s+de)|and\s+check\s+the\s+pending\s+tasks\s+for)\s+([\p{L}\p{N}][\p{L}\p{N}_. -]*?)(?:\s+puedes\s+confirmar\s+y\s+de\s+qu[eé]\s+fuente\s+viene)?$/iu);
    const parts=taskQuery?taskQuery.slice(1):target.split(/\s+(?:y\s+(?:continuemos\s+con|retoma|sigamos\s+con)|and\s+(?:let's\s+)?continue\s+with)\s+/i);
    if(parts.length>2||(parts.length===2&&action!=='open'))return null;
    const name=parts[0].trim();const projectName=parts[1]?.trim();
    if(parts.length===2&&(!projectName||afterOpen||!/^[\p{L}\p{N}][\p{L}\p{N}_. -]*$/u.test(projectName)||/\b(?:y|and)\b|--/i.test(projectName)))return null;
    if(!name||name.length>120||/\s+y\s+|\s+and\s+|[\\/:;|&<>]|--/i.test(name)||projectName&&projectName.length>120)return null;

    const appId=alias(name)??name;
    return {appId,action,...(afterOpen?{afterOpen}:{}),...(projectName?{projectName}:{}),...(taskQuery?{projectQuery:'pendingTasks' as const}:{})};
  }
  return null
}

const normalize=(text:string)=>text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
export function resolveControl(snapshot:DesktopElementSnapshot,target:ControlTarget):DesktopElementChoice|null{
  if(snapshot.truncated)return null;
  const key=(label:string)=>normalize(label).replace(/^wi[- ‑]?fi$/u,'wifi');
  // A contextual close request selects only a unique, observed window-close
  // button, never a similarly named menu option or arbitrary inferred target.
  const closeWindow=target.kind==='invoke'&&key(target.label)==='cerrar ventana';
  const matches=snapshot.controls.filter(item=>closeWindow
    ? item.role==='button'&&/^(?:cerrar|cerrar ventana|close|close window)$/.test(key(item.label))
    : key(item.label)===key(target.label));
  if(matches.length!==1||!matches[0].enabled)return null;
  const item=matches[0];
  if(target.kind==='point')return item;
  if(target.kind==='toggle')return item.toggleState&&item.toggleState!==target.desired?item:null;
  const allowed=target.kind==='invoke'?item.canInvoke:target.kind==='select'?item.selected===false:item.canSetText;
  return allowed?item:null;
}
// An exact allowlist of reversible display/navigation commands. Never infer
// harmlessness from a partial match, a generated plan or a pixel coordinate.
export function isRoutineControl(item:DesktopElementChoice,action:ControlTarget['kind'],context:string){
  if(action==='point')return item.enabled;
  if(!item.enabled||/wi[- ‑]?fi|bluetooth|vpn|network|redes|seguridad|security|permisos|privacy|privacidad|cuenta|account|settings|configuracion|pagos|payment/i.test(normalize(context)))return false;
  const name=normalize(item.label);
  if(action==='toggle')return item.role==='checkbox'&&!!item.toggleState&&
    /^(?:ajuste de linea|ajustar lineas|ajustar texto|word wrap|wrap text|mostrar barra de estado|show status bar|mostrar numeros de linea|show line numbers)$/.test(name);
  if(action==='select')return item.role==='tab'&&item.selected===false&&
    /^(?:inicio|home|vista|view|hoy|today|semana|week|mes|month|biblioteca|library|calendario|calendar|historial|history)$/.test(name);
  return action==='invoke'&&item.role==='button'&&item.canInvoke===true&&
    /^(?:atras|volver|back|adelante|forward|acercar|alejar|zoom in|zoom out|ampliar vista|reducir vista|buscar|find|siguiente pagina|pagina anterior|next page|previous page|pausar|pause|silenciar|mute)$/.test(name);
}
export function localControlIntent(text:string){
  return /^(?:novo[,:]?\s+)?(?:planifica(?:r)?\s*[: ].*?)?(?:se[nñ][aá]la(?:me)? |mu[eé]strame d[oó]nde est[aá] |despl[aá]zate |haz scroll |activa |desactiva |(?:enciende|apaga) (?:el )?wi[- ‑]?fi|pulsa |presiona |haz clic[k]? en |selecciona |escribe\s+["“])/iu.test(text.trim());
}
const alias=(name:string)=>Object.hasOwn(aliases,normalize(name))?aliases[normalize(name)]:undefined;
const followUps:Record<string,DesktopWindowAction>={
  maximiza:'maximize',maximize:'maximize',minimiza:'minimize',minimize:'minimize',
  restaura:'restore',restore:'restore',enfoca:'focus',focus:'focus',
};
export type DesktopStep='catalog'|'launch'|'windows'|'apply'|'project';
interface DesktopOptions {
  resolvedApp?:(id:string,name:string)=>void;
  projectAccess?:boolean;
  readAccess?:boolean;
  progress?:(step:DesktopStep)=>void;
}
export function canUseNovoProject(auth:NovoAuthorization|null|undefined,command:DesktopCommand){
  const scopes=auth?.device?.scopes??[];
  return !!command.projectName && !!auth?.capabilities.aiChat &&
    (scopes.includes('projects:read')||scopes.includes('account:context:read')) &&
    (!command.projectQuery||auth.capabilities.taskRead===true);
}
export interface DesktopApi {
  desktopAppCatalog(refresh?:boolean,codexOnly?:boolean):Promise<DesktopAppChoice[]>;
  desktopAppOpen(appId:string,requestId?:string):Promise<{kind:string;focus?:'not_confirmed'}>;
  desktopAppWindows(appId:string):Promise<DesktopWindowChoice[]>;
  desktopClickCapture?(captureId:string,requestId:string,x:number,y:number,operation:'scroll-down'|'scroll-up'):Promise<void>;
  desktopCaptureDiscard?():Promise<void>;
  desktopElementAction?(elementId:string,action:'select'|'toggle',requestId:string):Promise<void>;
  desktopCapture?(id:string,requestId:string):Promise<DesktopWindowImage>;
  desktopElements(id:string,requestId:string):Promise<DesktopElementSnapshot>;
  desktopWindowAction(id:string,action:DesktopWindowAction,requestId?:string):Promise<void>;
  contextSearch(query:string):Promise<NovoLocalContext>;
}
export interface DesktopResult {response:string;confirmed?:boolean;image?:DesktopWindowImage;windows?:DesktopWindowChoice[];elements?:DesktopElementSnapshot;continuation?:{message:string;context:NovoLocalContext}}

function openingError(error:unknown):string{
  const code=error&&typeof error==='object'&&'code' in error?error.code:undefined;
  switch(code){
    case 'permission_required':return 'Faltan permisos para abrir esta app desde Novo.';
    case 'expired':
    case 'revoked':return 'Vuelve a autorizar este dispositivo en Novo para abrir la app.';
    case 'offline':return 'No pude verificar los permisos de apertura porque Novo está sin conexión.';
    case 'desktop_catalog_unavailable':return 'No pude leer el catálogo de aplicaciones de Windows.';
    case 'desktop_app_missing':return 'La app ya no aparece en el catálogo de Windows.';
    case 'desktop_launch_failed':return 'Windows no pudo iniciar la aplicación.';
    case 'desktop_window_unconfirmed':return 'Windows no confirmó una ventana visible. No se repitió la apertura.';
    case 'cancelled':return 'Acción cancelada.';
    default:return 'No recibí una confirmación de apertura de Windows. No se repitió la acción.';
  }
}

/** A submitted command can request at most one follow-up on the same app. */
async function changeWindow(api:DesktopApi,appId:string,action:DesktopWindowAction,current:()=>boolean,
  requestId:string|undefined,options:DesktopOptions,prefix=''):Promise<DesktopResult>{
  const result=(text:string)=>({response:prefix+text});
  if(!current())return result('Acción cancelada.');
  options.progress?.('windows');
  try{
    const windows=await api.desktopAppWindows(appId);
    if(!current())return result('Acción cancelada.');
    if(!windows.length)return result('No encontré una ventana visible de esa app.');
    if(windows.some(w=>!w.id||w.appId!==appId))return result('No pude verificar a qué aplicación pertenece la ventana.');
    if(windows.length>1)return {...result('Hay varias ventanas abiertas. Elige dónde aplicar la acción.'),windows};
    const window=windows[0];
    if(action==='maximize'&&window.maximized&&!window.minimized)return {...result('La ventana ya está maximizada.'),confirmed:true};
    if(action==='minimize'&&window.minimized)return {...result('La ventana ya está minimizada.'),confirmed:true};
    options.progress?.('apply');
    if(!current())return result('Acción cancelada.');
    await api.desktopWindowAction(window.id,action,requestId);
    const receipt={maximize:'Windows confirmó que la ventana está maximizada.',minimize:'Windows confirmó que la ventana está minimizada.',restore:'Windows confirmó que la ventana se restauró.',focus:'Windows confirmó que la ventana quedó al frente.'};
    return {...result(receipt[action]),confirmed:true};
  }catch{
    return result('No pude confirmar el cambio de ventana. No repetí la acción.');
  }
}

export async function inspectDesktopWindow(api:DesktopApi,window:DesktopWindowChoice,requestId:string,current:()=>boolean):Promise<DesktopResult>{
  if(!current())return {response:'Acción cancelada.'};
  try{
    const elements=await api.desktopElements(window.id,requestId);
    if(!current())return {response:'Acción cancelada.'};
    if(elements.controls.length===0)return {response:'La ventana no expone controles compatibles. No se realizó ninguna acción.'};
    return {response:'Controles observados en este PC. Elige una acción; la selección vence en 30 segundos.'+(elements.truncated?' Se alcanzó el límite de inspección.':''),elements,confirmed:true};
  }catch{
    return {response:'No pude inspeccionar esta ventana. Revisa sus permisos de lectura y control o vuelve a abrirla.'};
  }
}

export async function captureDesktopWindow(api:DesktopApi,window:DesktopWindowChoice,requestId:string,current:()=>boolean):Promise<DesktopResult>{
  if(!current()||!api.desktopCapture)return {response:'Captura no disponible.'};
  try{
    const image=await api.desktopCapture(window.id,requestId);
    if(!current())return {response:'Captura cancelada.'};
    if(!Number.isInteger(image.width)||!Number.isInteger(image.height)||image.width<1||image.height<1||image.width>640||image.height>640||image.dataUrl.length>2200000||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image.dataUrl))throw new Error('invalid_image');
    return {response:'Vista local de la ventana. La imagen no se envía a Novo web salvo que autorices analizarla.',image,confirmed:true};
  }catch{return {response:'No pude capturar esta ventana. Comprueba sus permisos, que no esté minimizada y que Windows admita la captura.'};}
}

// A scroll uses a fresh local frame, never a model-supplied coordinate. The
// native executor checks the frame again before targeting the window.
export async function scrollWindow(api:DesktopApi,window:DesktopWindowChoice,direction:NonNullable<DesktopCommand['scroll']>,requestId:string,current:()=>boolean):Promise<DesktopResult>{
  if(!api.desktopClickCapture||!api.desktopCaptureDiscard)return {response:'No está disponible el desplazamiento local.'};
  const result=await captureDesktopWindow(api,window,requestId,current);
  try{
    const image=result.image;
    if(!current())return {response:'Acción cancelada.'};
    if(!image?.id||!image.canClick)return {response:'No pude verificar una superficie desplazable de esa ventana.'};
    await api.desktopClickCapture(image.id,requestId,Math.floor(image.width/2),Math.floor(image.height/2),direction);
    return {response:'Envié el desplazamiento hacia '+(direction==='scroll-down'?'abajo':'arriba')+'. Comprueba la posición en la ventana.',confirmed:true};
  }catch{return {response:'No pude verificar el destino del desplazamiento. No lo repetí.'};}
  finally{await api.desktopCaptureDiscard().catch(()=>{});}
}

export async function executeDesktopCommand(api:DesktopApi,command:DesktopCommand,current:()=>boolean,requestId?:string,options:DesktopOptions={}):Promise<DesktopResult>{
  if(!current())return {response:'Acción cancelada.'};
  options.progress?.('catalog');
  let apps:DesktopAppChoice[];
  try{apps=await api.desktopAppCatalog(false,normalize(command.appId)==='codex');}
  catch{return {response:'No pude leer el catálogo de aplicaciones de Windows.'};}
  if(!current())return {response:'Acción cancelada.'};
  const matches=apps.filter(app=>app.id===command.appId||normalize(app.name)===normalize(command.appId)||alias(app.name)===command.appId);
  if(matches.length!==1)return {response:matches.length?'Hay varias apps con ese nombre. Indica cuál quieres abrir.':'No encontré esa app instalada. Revisa su nombre o instálala antes de continuar.'};
  const app=matches[0];
  if(!app.available)return {response:'Esa app no está instalada en este PC.'};
  if(command.action==='open'?(!app.canOpen||(command.afterOpen&&!app.canControl)):!app.canControl)return {response:'Esta acción está excluida para esa app. Puedes cambiarla en Configuración → Asistente.'};
  options.resolvedApp?.(app.id,app.name);
  if(command.action==='inspect'||command.action==='capture'){
    if(!app.canRead||!options.readAccess)return {response:'Para inspeccionar esta app, habilita la lectura y el control en Configuración → Asistente y en los permisos de la cuenta.'};
    if(!requestId)return {response:'No se inició la inspección.'};
    options.progress?.('windows');
    try{
      const windows=await api.desktopAppWindows(app.id);
      if(!current())return {response:'Acción cancelada.'};
      if(!windows.length||windows.some(w=>!w.id||w.appId!==app.id))return {response:'No encontré una ventana verificable de esa app.'};
      if(windows.length>1)return {response:'Hay varias ventanas abiertas. Elige cuál quieres inspeccionar.',windows};
      options.progress?.('apply');
      if(command.action==='capture'&&command.scroll)return scrollWindow(api,windows[0],command.scroll,requestId,current);
      return command.action==='capture'?captureDesktopWindow(api,windows[0],requestId,current):inspectDesktopWindow(api,windows[0],requestId,current);
    }catch{return {response:'No pude inspeccionar esta aplicación.'};}
  }
  if(command.action==='open'){
    options.progress?.('launch');
    if(!current())return {response:'Acción cancelada.'};
    let receipt:Awaited<ReturnType<DesktopApi['desktopAppOpen']>>;
    try{receipt=await api.desktopAppOpen(app.id,requestId);}
    catch(error){return {response:openingError(error)};}
    if(!['opened','focused','already_open'].includes(receipt?.kind))return {response:openingError(null)};
    if(!current())return {response:'Acción terminada; la conversación cambió.'};
    const response=receipt.kind==='already_open'
      ? `Listo, ${app.name} ya tiene una ventana abierta.${receipt.focus==='not_confirmed'?' Windows no confirmó que quedara al frente.':''}`
      : receipt.kind==='focused'?`Listo, puse ${app.name} al frente.`:`Listo, abrí ${app.name}.`;
    if(command.afterOpen){
      if(command.afterOpen==='focus'&&receipt.kind==='focused')return {response,confirmed:true};
      return changeWindow(api,app.id,command.afterOpen,current,requestId,options,response+' ');
    }
    if(!command.projectName)return {response,confirmed:true};
    options.progress?.('project');
    let context:NovoLocalContext;
    try{
      context=await api.contextSearch(command.projectName);
    }catch{
      if(!options.projectAccess)return {response:`${response} No pude consultar el contexto de ${command.projectName}.`};
      context={text:'',folders:[],matchedFiles:0};
    }
    if(!current())return {response,confirmed:true};
    const name=normalize(command.projectName);
    const projects=(context.projectHints??[]).filter(h=>normalize(h.name.split(/[\\/]/).pop()??'')===name||normalize(h.repository?.split('/').pop()??'')===name);
    const local=projects.filter(project=>project.source==='folder');
    const identities=new Set((local.length?local:projects).map(project=>normalize(project.repository??project.name)));
    // An explicitly named web project does not require pairing a folder.
    // Never send mismatched local files, account details or unrelated hints as fallback.
    if(!projects.length&&options.projectAccess){
      context={text:'',folders:[],matchedFiles:0};
    }else if(local.length>1||identities.size!==1||!context.text||context.matchedFiles===0)return {response:`${response} Necesito contexto de ${command.projectName}: elige su carpeta en Configuración → Asistente o dime qué tarea quieres retomar. No tengo información suficiente para continuar ese proyecto.`};
    const message=command.projectQuery==='pendingTasks'
      ? `¿Qué tareas pendientes de ${command.projectName} puedes confirmar y de qué fuente viene cada una? Usa sólo el contexto autorizado. Si ninguna está confirmada, indícalo.`
      : `Continuemos con ${command.projectName}. Usa sólo el contexto autorizado disponible; si falta la tarea o el siguiente paso, pregúntame.`;
    return {response,confirmed:true,continuation:{message,context}};
  }
  return changeWindow(api,app.id,command.action,current,requestId,options);
}


// The plan is constructed only from explicit user instructions. Each step
// passes the same catalog/permission checks as an individual request.
export function parseDesktopPlan(text:string):DesktopCommand[]|null{
  if(text.length>1500||/[\r\n\u0000-\u001f]/.test(text))return null;
  const raw=text.trim().replace(/^novo[,:]?\s+/i,'');
  const match=raw.match(/^(?:planifica|planificar|plan|secuencia)\s*[: ]\s*(.+)$/iu);
  if(!match)return null;
  const pieces=match[1].split(/\s*(?:;|\by luego\b|\bthen\b)\s*/iu);
  if(pieces.length<2||pieces.length>6)return null;
  const commands=pieces.map(parseDesktopCommand);
  if(commands.some((c,i)=>!c||(i<commands.length-1&&(c.projectName||c.action==='capture'||c.action==='inspect'))))return null;
  return commands as DesktopCommand[];
}
export function describeDesktopStep(command:DesktopCommand){
  const verbs={open:'Abrir',focus:'Enfocar',minimize:'Minimizar',maximize:'Maximizar',restore:'Restaurar',inspect:'Inspeccionar',capture:'Capturar'};
  if(command.scroll)return (command.scroll==='scroll-down'?'Bajar en ':'Subir en ')+(command.appName??command.appId);
  if(command.target)return 'Revisar «'+command.target.label+'» en '+(command.appName??command.appId);
  return verbs[command.action]+' '+(command.appName??command.appId)+(command.afterOpen?' → '+verbs[command.afterOpen]:'')+(command.projectName?' → consultar '+command.projectName:'');
}
export async function executeDesktopPlan(api:DesktopApi,commands:DesktopCommand[],current:()=>boolean,requestId:()=>string,options:(command:DesktopCommand)=>DesktopOptions,onStep:(index:number,total:number)=>void):Promise<DesktopResult>{
  if(commands.length<1||commands.length>6)return {response:'Secuencia inválida.'};
  // Resolve all app identities/permissions before executing any step. Use the
  // live catalog again for each step; a changed or revoked permission stops.
  const ids:DesktopCommand[]=[];
  for(const cmd of commands){
    if(!current())return {response:'Secuencia cancelada.'};
    const apps=await api.desktopAppCatalog(false,normalize(cmd.appId)==='codex');
    const matches=apps.filter(app=>app.id===cmd.appId||normalize(app.name)===normalize(cmd.appId)||alias(app.name)===cmd.appId);
    if(matches.length!==1||!matches[0].available)return {response:'No inicié la secuencia. Una app no está disponible o es ambigua: '+cmd.appId};
    const app=matches[0];const access=options(cmd);
    if(cmd.action==='open'?!app.canOpen||(cmd.afterOpen&&!app.canControl):!app.canControl)return {response:'No inicié la secuencia. Falta permiso para '+app.name};
    if((cmd.action==='inspect'||cmd.action==='capture')&&(!app.canRead||!access.readAccess))return {response:'No inicié la secuencia. Falta permiso de lectura para '+app.name};
    if(cmd.projectName&&!access.projectAccess)return {response:'No inicié la secuencia. Falta permiso para consultar el proyecto.'};
    ids.push({...cmd,appId:app.id,appName:app.name});
  }
  const receipts:string[]=[];
  for(const [index,cmd] of ids.entries()){
    if(!current())return {response:receipts.join(' ')+' Secuencia cancelada.'};
    onStep(index+1,ids.length);
    const result=await executeDesktopCommand(api,cmd,current,requestId(),options(cmd));
    if(index<ids.length-1 && (cmd.action==='inspect'||cmd.action==='capture')){
      // Only an explicit, reversible UIA state transition can authorize the
      // next observation. Invoke only acknowledges dispatch, never an outcome.
      const t=cmd.target;
      const item=result.elements&&t&&resolveControl(result.elements,t);
      const stopped={response:receipts.join(' ')+' Detuve la secuencia antes de un control ambiguo, sensible o sin verificar.'};
      if(cmd.action!=='inspect'||!t||!item||(t.kind!=='select'&&t.kind!=='toggle')||
          !isRoutineControl(item,t.kind,cmd.appName??cmd.appId)||!api.desktopElementAction||!current())return stopped;
      try{
        await api.desktopElementAction(item.id,t.kind,requestId());
        receipts.push((index+1)+'. Windows confirmó el cambio en «'+item.label+'».');
      }catch{return {response:receipts.join(' ')+' No se confirmó el control. No repetí el paso.'};}
      continue;
    }
    receipts.push((index+1)+'. '+result.response);
    // No automatic continuation after ambiguous targets, stale observations,
    // unverified OS state, or failed web-project context.
    if(!result.confirmed||result.windows?.length||index===ids.length-1){
      return {...result,...(index<ids.length-1?{confirmed:false,windows:undefined,elements:undefined,image:undefined,continuation:undefined}:{}),response:receipts.join(' ')+(index<ids.length-1?' Detuve los pasos restantes.':'')};
    }
  }
  return {response:receipts.join(' '),confirmed:true};
}


export function desktopPlanningGoal(text:string):string|null {
  const match=text.trim().replace(/^novo[,:]?\s+/i,'').match(/^(?:planifica|planificar|plan)\s*[: ]\s*(.+)$/iu);
  const goal=match?.[1]?.trim();
  return goal&&goal.length<=900&&!/[\r\n\u0000-\u001f]/.test(goal)?goal:null;
}
export function validDesktopProposal(value:unknown):value is {steps:DesktopCommand[];clarification?:string|null}{
  if(!value||typeof value!=='object'||!('steps' in value)||!Array.isArray(value.steps)||value.steps.length>6)return false;
  const steps=value.steps;
  if(!steps.length)return 'clarification' in value&&typeof value.clarification==='string'&&value.clarification.length>0&&value.clarification.length<=300;
  return steps.every((step,i)=>step&&typeof step==='object'&&typeof step.appId==='string'&&step.appId.length>0&&step.appId.length<=240&&
    typeof step.appName==='string'&&step.appName.length>0&&step.appName.length<=240&&
    ['open','focus','minimize','maximize','restore','inspect','capture'].includes(step.action)&&
    (!['inspect','capture'].includes(step.action)||i===steps.length-1)&&
    (step.projectName==null||(i===steps.length-1&&step.action==='open'&&typeof step.projectName==='string'&&/^[\p{L}\p{N}][\p{L}\p{N}_. -]{0,119}$/u.test(step.projectName)))&&
    (step.projectQuery==null||(step.projectQuery==='pendingTasks'&&step.projectName))&&
    Object.keys(step).every(k=>['appId','appName','action','projectName','projectQuery'].includes(k)));
}


// Convert a click in an object-fit:contain preview to a captured pixel;
// reject the letterbox. The native side revalidates the original geometry
// and raw image before sending a target-bound click.
export function snapshotPixel(point:{x:number;y:number},rect:{left:number;top:number;width:number;height:number},image:{width:number;height:number}){
  if(![point.x,point.y,rect.left,rect.top,rect.width,rect.height,image.width,image.height].every(Number.isFinite)||Math.min(rect.width,rect.height,image.width,image.height)<=0)return null;
  const scale=Math.min(rect.width/image.width,rect.height/image.height);
  const left=rect.left+(rect.width-image.width*scale)/2,top=rect.top+(rect.height-image.height*scale)/2;
  const x=Math.floor((point.x-left)/scale),y=Math.floor((point.y-top)/scale);
  return x>=0&&y>=0&&x<image.width&&y<image.height?{x,y}:null;
}
