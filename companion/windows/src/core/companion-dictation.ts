import { SpeechDictation, type DictationError } from './speech-dictation';
import { Bridge, onEvent } from './bridge';
import { State } from './state';
import { t } from '../i18n/i18n';
type DictationSource = 'manual' | 'wake' | 'test';
type Signal = 'quiet'|'silent'|'clipped';
interface Callbacks { signal?(level?:Signal):void; transcript(text:string,recognized?:boolean,source?:DictationSource):void; listening(active:boolean,source?:DictationSource):void; stopped?():void; preparing?():void; processing?():void; error(code:DictationError):void }
interface InputEvent { signal?:Signal; requestId:string; state:'listening'|'processing'|'finished'|'error'|'stopped'; text?:string; code?:string; emittedAtMs?:number }
const errors:Record<string,DictationError>={speech_memory_low:'memory',speech_resources_missing:'resources',speech_resources_invalid:'resources',microphone_unavailable:'permission',no_speech:'no-speech',speech_uncertain:'uncertain',speech_disabled:'disabled',speech_busy:'busy',session_unavailable:'session'};

function isRepeatedFragment(text: string, source: DictationSource): boolean {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  // Manual dictation keeps normal negation, but not a whole output of one looping word.
  if (words.length >= 6 && words.every(word => word === words[0])) return true;
  if (source === 'wake' && (!words.length || (words.length === 1 && ['novo','nobo'].includes(words[0])))) return true;
  return source === 'wake' && words.length > 1
    && words.every(word => word === 'novo' || word === 'nobo' || word === 'no');
}

export function dictationMessage(code:DictationError):string {
  switch(code){
    case 'unavailable': return t("Speech recognition is not available on this device.");
    case 'permission': return t("Microphone access was denied. Allow it in your device settings.");
    case 'no-speech': return t("No speech was detected. Try again.");
    case 'failed': return t("Voice dictation failed. Try again.");
    case 'memory': return t("Not enough free memory for local speech. Close other apps and try again.");
    case 'resources': return t("Local speech files are missing or damaged. Reinstall Novo Companion.");
    case 'uncertain': return t("I heard you, but the transcription was not clear enough. Try a short phrase closer to the microphone.");
    case 'disabled': return t("Voice input is off. Choose an input mode in Settings → Assistant.");
    case 'busy': return t("Another microphone request is still stopping. Try again in a moment.");
    case 'session': return t("Voice stopped because Windows is locked or unavailable.");
    case 'consent': return t("Voice dictation is off. Enable it in Novo Settings → Assistant to allow the speech service to process audio.");
  }
}
export class CompanionDictation {
  private callbacks:Callbacks; private browser:SpeechDictation;
  private id:string|null=null; private base=''; private phase:'idle'|'starting'|'listening'|'processing'='idle';
  private disposed=false; private ready:Promise<void>; private unsubscribe:(()=>void)|null=null; private available=true;
  private started=0;
  private source:DictationSource='manual';
  constructor(callbacks:Callbacks) {
    this.callbacks=callbacks;
    this.browser=new SpeechDictation(callbacks,undefined,typeof navigator!=='undefined'&&/^es(-|$)/i.test(navigator.language)?navigator.language:'es-BO');
    this.ready=onEvent<InputEvent>('novo-voice-input',event=>{
      if(this.disposed||event.requestId!==this.id)return;
      if(event.state==='listening'){
        if(this.phase!=='starting')return;
        this.phase='listening';this.callbacks.listening(true,this.source);return;
      }
      if(event.state==='processing'){this.phase='processing';this.callbacks.processing?.();return;}
      const source=this.source;
      if(source==='test')this.callbacks.signal?.(event.signal);
      this.id=null;this.phase='idle';this.callbacks.listening(false);
      if(event.state==='finished'){
        const text=event.text?.trim();
        if(!text||text.length>12000||text.includes('\0')){this.callbacks.error('uncertain');return;}
        if(isRepeatedFragment(text,source)){this.callbacks.error('uncertain');return;}
        this.callbacks.transcript(this.base+(this.base&&!/\s$/.test(this.base)?' ':'')+text,true,source);
        const deliveryMs=Date.now()-(event.emittedAtMs??NaN);const requestToDraftMs=performance.now()-this.started;
        if(Number.isFinite(deliveryMs)&&deliveryMs>=0&&deliveryMs<=60000&&requestToDraftMs>=0&&requestToDraftMs<=90000)
          void Bridge.log('voice-draft '+JSON.stringify({requestId:event.requestId,deliveryMs,requestToDraftMs}));
      }else if(event.state==='error')this.callbacks.error(errors[event.code??'']??'failed');
      else this.callbacks.stopped?.();
    }).then(stop=>{if(this.disposed)stop();else this.unsubscribe=stop;}).catch(()=>{this.available=false;});
  }
  get isListening(){return this.phase!=='idle'||this.browser.isListening;}
  start(draft:string,source:DictationSource='manual',wakeId?:string){
    if(this.disposed||this.isListening)return false;
    const mode=source==='test'?'local':State.settings.voiceInputMode??'local';
    if(source==='wake'&&mode!=='local')return false;
    if(mode==='off'){this.callbacks.error('disabled');return false;}
    if(mode==='cloud'){
      if(!State.settings.voiceCloudConsent){this.callbacks.error('consent');return false;}
      return this.browser.start(draft);
    }
    const id=crypto.randomUUID();this.started=performance.now();this.id=id;this.base=draft;this.phase='starting';this.source=source;this.callbacks.preparing?.();
    void this.ready.then(async()=>{
      if(this.disposed||this.id!==id)return;
      if(!this.available)throw new Error('speech_unavailable');
      await Bridge.voiceInputStart(id,source==='wake'?wakeId:undefined,source==='wake');
    }).catch(error=>{
      if(this.disposed||this.id!==id)return;
      this.id=null;this.phase='idle';this.callbacks.listening(false);
      this.callbacks.error(errors[String(error).replace(/^Error:\s*/,'')]??'failed');
    });
    return true;
  }
  stop(){
    if(this.id){
      if(this.phase!=='listening'){this.cancel();return;}
      void Bridge.voiceInputFinish(this.id).catch(()=>this.cancel());
    }else this.browser.stop();
  }
  cancel(){
    const id=this.id;this.id=null;this.phase='idle';this.browser.cancel();
    if(id){void Bridge.voiceInputCancel(id).catch(()=>{});this.callbacks.transcript(this.base,false);this.callbacks.listening(false);}
  }
  dispose(){if(this.disposed)return;this.cancel();this.disposed=true;this.browser.dispose();this.unsubscribe?.();}
}
