import {Bridge,onEvent} from '../core/bridge';
import {CompanionDictation,dictationMessage} from '../core/companion-dictation';
import {LocalSpeech} from '../core/local-speech';
import type {Settings} from '../core/state';
import {h} from '../views/dom';

// The test uses the native input and output paths. It has no route to chat.send,
// the web planner or the Windows action executor.
export function voiceCheck(settings:Settings){
  const check=h('button',{type:'button',text:'Verificar voz',class:'novo-check-voice'});
  const mic=h('button',{type:'button',text:'Probar micrófono',class:'novo-check-mic'});
  const speaker=h('button',{type:'button',text:'Escuchar voz',class:'novo-check-speaker'});
  const report=h('p',{class:'hint novo-check-report',role:'status',hidden:true});
  const feedback=h('p',{class:'hint novo-check-feedback',role:'status',hidden:true});
  let precisionEnabled=false,downloading=false;
  const precision=h('button',{type:'button',class:'novo-check-precision',text:'Activar Whisper Small'});
  const detail=h('p',{class:'hint',text:'Descarga local de 190 MB desde Hugging Face. Puede tardar más en transcribir. El audio permanece en este equipo.'});
  const options=h('div',{class:'novo-check-options',hidden:true},h('div',{class:'row'},precision),detail);
  const el=h('div',{class:'novo-voice-check'},h('div',{class:'row'},check,mic,speaker),report,options,feedback);
  let disposed=false, checking=false, generation=0;
  function show(message:string){
    if(disposed)return;
    feedback.hidden=!message;feedback.textContent=message;sync();
  }
  let hint='';
  const test=new CompanionDictation({
    signal(level){
      hint=level==='clipped'?' El audio se satura. Baja el volumen de entrada en Windows.':
        level==='silent'?' No llega señal. Revisa el micrófono predeterminado y el botón de silencio.':
        level==='quiet'?' La señal es baja. Acércate al micrófono o sube el volumen de entrada.':'';
    },
    preparing:()=>{hint='';show('Preparando el micrófono de Windows…');},
    listening(active){if(active)show('Di una frase. Solo verás la transcripción aquí.');},
    processing:()=>show('Transcribiendo en este PC…'),
    transcript(text,recognized){show(recognized?'Te escuché decir «'+text+'». La prueba no ejecutó ninguna acción.'+hint:'Prueba cancelada.');},
    stopped:()=>show('Prueba cancelada.'),
    error:code=>show(dictationMessage(code)+hint),
  });
  const speech=new LocalSpeech(Bridge,onEvent,()=>{
    if(speech.state.status==='error')show('No pude reproducir la prueba. Revisa la salida de audio y la voz seleccionada.');
    else if(speech.state.requestId)show('Reproduciendo una prueba con tu voz seleccionada…');
    else sync();
  },finished=>{if(finished)show('Terminó la reproducción de prueba.');});
  function sync(){
    if(disposed)return;
    const listening=test.isListening,speaking=!!speech.state.requestId;
    mic.disabled=checking||speaking||settings.voiceInputMode!=='local';
    mic.textContent=listening?'Cancelar prueba':'Probar micrófono';
    speaker.disabled=checking||listening;
    speaker.textContent=speaking?'Detener voz':'Escuchar voz';
    check.disabled=checking||speaking||listening||downloading;
    precision.disabled=check.disabled||settings.voiceInputMode!=='local';
    precision.textContent=downloading?(precisionEnabled?'Desactivando…':'Descargando y verificando…'):
      precisionEnabled?'Volver al modelo incluido':'Activar Whisper Small';
    detail.textContent=precisionEnabled?'Se mantiene la copia local si cambias de modelo.':
      'Descarga de 190 MB desde Hugging Face si el modelo no está en este PC. Puede tardar más en transcribir. El audio se procesa aquí.';
  }
  function cancel(){
    ++generation;checking=false;options.hidden=true;test.cancel();speech.stop();show('');report.hidden=true;sync();
  }
  precision.addEventListener('click',async()=>{
    if(disposed||precision.disabled||options.hidden||downloading)return;
    const enable=!precisionEnabled;
    downloading=true;sync();
    try{
      await Bridge.voicePrecision(enable);
      if(disposed)return;
      precisionEnabled=enable;report.hidden=true;
      show(enable?'Whisper Small verificado. Usa Verificar voz para ver qué modelo permite la memoria disponible.':'Volviste a los modelos incluidos.');
    }catch{
      show('No pude cambiar de modelo. Comprueba tu conexión y el espacio libre. Mantengo la configuración anterior.');
    }finally{downloading=false;sync();}
  });
  check.addEventListener('click',async()=>{
    if(disposed||check.disabled)return;
    const attempt=++generation;checking=true;sync();feedback.hidden=true;
    report.hidden=false;report.textContent='Comprobando este equipo…';
    try{
      const [device,voices,account]=await Promise.all([Bridge.voiceCheck(),Bridge.voiceChoices().catch(()=>[]),Bridge.novoAccountStatus().catch(()=>null)]);
      if(disposed||attempt!==generation)return;
      precisionEnabled=device.precision===true;
      options.hidden=settings.voiceInputMode!=='local'||typeof device.precision!=='boolean';
      const notes:string[]=[];
      if(precisionEnabled&&device.model!=='small'){
        notes.push('Small requiere 1664 MiB libres. Si ya los tienes, desactiva y vuelve a activar Small para verificar la descarga.');
      }
      if(!device.microphone)notes.push('Windows no detecta un micrófono.');
      if(!device.resources)notes.push('Reinstala los recursos locales de Whisper y Silero.');
      if(!device.memory)notes.push('Cierra aplicaciones para liberar memoria.');
      if(device.resources&&device.memory&&device.model)notes.push(device.model==='small'?'Modelo local Whisper Small.':device.model==='base'?'Modelo local Whisper Base.':'Modo de memoria reducida con Whisper Tiny. Cierra otras aplicaciones para usar Base.');
      if(settings.voiceInputMode!=='local')notes.push('Selecciona entrada local para conversar.');
      else if(settings.chatProvider==='codex'&&!settings.voiceCodexEnabled)notes.push('Activa Voz con Codex para conversar en ese chat.');
      else if(!settings.voiceWakeEnabled)notes.push('Activa «Novo» para iniciar por voz.');
      else if(!settings.voiceConversationEnabled)notes.push('Activa conversación continua para seguir hablando.');
      if(device.activation==='unavailable')notes.push('Comprueba el reconocimiento de voz de Windows en español o inglés. También puedes pulsar Conversar.');
      else if(device.activation==='wake')notes.push('Di «Novo» y espera el tono. Este equipo no admite el dictado combinado.');
      else if(settings.voiceWakeEnabled&&settings.voiceConversationEnabled)notes.push('Disponible el reconocimiento de «Novo» junto con la petición.');
      if(!voices?.length)notes.push('Instala una voz en Windows.');
      else if(settings.voiceLocalVoiceId&&!voices.some(v=>v.id===settings.voiceLocalVoiceId))notes.push('La voz seleccionada ya no está disponible. Elige otra.');
      else if(!settings.voiceLocalVoiceId&&!voices.some(v=>v.spanish))notes.push('Se usará una voz de Windows de otro idioma.');
      if(account?.state!=='connected'||account.revocationPending)notes.push('Conecta tu cuenta Novo para ejecutar acciones.');
      else if(!account.authorization?.capabilities.desktopControl)notes.push('Falta autorización para controlar el escritorio.');
      const ok=device.microphone&&device.resources&&device.memory;
      report.textContent=[ok?'Micrófono detectado. Whisper y Silero verificados.':'',...notes].filter(Boolean).join(' ');
    }catch{if(!disposed&&attempt===generation)report.textContent='No pude verificar este equipo. Prueba el micrófono y la voz por separado.';}
    finally{if(!disposed&&attempt===generation){checking=false;sync();}}
  });
  mic.addEventListener('click',()=>{
    if(disposed||mic.disabled)return;
    if(test.isListening){test.cancel();return;}
    if(!test.start('','test'))show('No se pudo iniciar la prueba local.');
  });
  speaker.addEventListener('click',()=>{
    if(disposed||speaker.disabled)return;
    if(speech.state.requestId){speech.stop();show('Prueba detenida.');return;}
    void speech.play('Si escuchas esta frase, la salida de voz está funcionando.');
  });
  sync();
  return {el,cancel,dispose(){disposed=true;++generation;test.dispose();speech.dispose();}};
}
