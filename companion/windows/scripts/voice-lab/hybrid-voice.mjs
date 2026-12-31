// Research-only transport contract. No microphone, HTTP client, credentials,
// settings mutation, or desktop executor. Test providers are injected only.
// Consent gates a specific *command* clip, not the ambient listening buffer.
const MAX_COMMAND_MS=12_000;
const TURN_LIFETIME_MS=18_000;
const MIN_SAMPLES=1600;
const MAX_SAMPLES=16000*12;
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{8,80}$/.test(id);
const finite=n=>typeof n==='number'&&Number.isFinite(n);

export class HybridVoiceLab {
  #turn=null; #closed=false; #used=new Set(); #consent; #provider; #clock;

  constructor({consent,provider,clock}){
    if(typeof consent!=='function'||typeof provider!=='function'||typeof clock!=='function')
      throw new TypeError('Expected injected local consent, provider and monotonic clock');
    this.#consent=consent;this.#provider=provider;this.#clock=clock;
  }

  // A receipt is issued by the future trusted native wake/capture boundary;
  // this lab tests its contract, not the detector itself. It is not created
  // from ASR text or a prompt, and manual drafts never call this function.
  begin(receipt){
    this.cancel();
    const now=this.#clock(), c=this.#consent();
    if(this.#closed||c?.enabled!==true||!validId(c.revision)||!validId(receipt?.id)||
      this.#used.has(receipt.id)||this.#used.size>=1024||
      receipt.source!=='native-local-wake'||receipt.keyword!=='novo'||
      !finite(now)||!finite(receipt.detectedAt)||receipt.detectedAt>now||
      now-receipt.detectedAt>1000||receipt.live!==true||
      receipt.unlocked!==true||receipt.paused!==false||receipt.outputPlaying!==false)
      return false;
    this.#used.add(receipt.id);
    this.#turn={id:receipt.id,revision:c.revision,detectedAt:receipt.detectedAt,
      expiresAt:now+TURN_LIFETIME_MS,phase:'ready',controller:new AbortController(),timer:null};
    return true;
  }

  #current(turn){
    const c=this.#consent(),now=this.#clock();
    return this.#turn===turn&&!turn.controller.signal.aborted&&!this.#closed&&
      c?.enabled===true&&c.revision===turn.revision&&finite(now)&&
      now>=turn.detectedAt&&now<=turn.expiresAt;
  }

  // Only post-wake, bounded PCM. Sending audio before the activation, from
  // another session, outside the valid time window, or after a withdrawal
  // is rejected even if the clip is otherwise valid.
  async submit(clip){
    const t=this.#turn;
    if(!t||t.phase!=='ready'||!this.#current(t))return {kind:'blocked'};
    if(!clip||clip.turnId!==t.id||clip.source!=='post-wake-command'||
      clip.sampleRate!==16000||!(clip.pcm instanceof Int16Array)||
      clip.pcm.length<MIN_SAMPLES||clip.pcm.length>MAX_SAMPLES||
      !finite(clip.startedAt)||!finite(clip.endedAt)||
      clip.startedAt<t.detectedAt||clip.endedAt>this.#clock()||
      clip.endedAt<=clip.startedAt||clip.endedAt-clip.startedAt>MAX_COMMAND_MS||
      Math.abs((clip.pcm.length/16)-(clip.endedAt-clip.startedAt))>80){
      this.cancel();return {kind:'blocked'};
    }
    t.phase='sending';
    const bytes=clip.pcm.slice(); // no caller mutation of transmitted buffer
    try{
      if(!this.#current(t))return {kind:'blocked'};
      const aborted=Symbol('aborted');
      const cancellation=new Promise(resolve=>{
        t.controller.signal.addEventListener('abort',()=>resolve(aborted),{once:true});
      });
      t.timer=setTimeout(()=>{if(this.#turn===t)this.cancel();},Math.max(0,t.expiresAt-this.#clock()));
      const result=await Promise.race([this.#provider({requestId:t.id,language:'es',pcm:bytes,
        sampleRate:16000,signal:t.controller.signal}),cancellation]);
      if(result===aborted||!this.#current(t))return {kind:'blocked'};
      if(typeof result?.text!=='string'||!result.text.trim()||
        result.text.length>800||/[\u0000-\u001f]/.test(result.text))
        return {kind:'uncertain'};
      // The cloud model is a transcription candidate and NEVER an authority
      // to invoke tools. A future router must bind an independent confirmed
      // wake and validate the command, target and existing approvals.
      return {kind:'candidate',text:result.text.trim(),mayExecute:false};
    }catch{
      return {kind:this.#current(t)?'unavailable':'blocked'};
    }finally{
      bytes.fill(0);
      if(this.#turn===t)this.cancel();
    }
  }

  // The future UI/native switch must call consentChanged synchronously upon
  // revocation, pause, lock, playback or settings change. Aborting prevents
  // subsequent submission and discards a late response; it cannot retract
  // bytes already sent to the provider.
  consentChanged(){this.cancel();}
  cancel(){
    const t=this.#turn;
    this.#turn=null;
    if(t?.timer!=null)clearTimeout(t.timer);
    t?.controller.abort();
  }
  dispose(){this.cancel();this.#closed=true;}
}
