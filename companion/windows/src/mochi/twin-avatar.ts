import type { AvatarController } from '@bible-strong/avatar-web';
import type { BotStateName } from '../core/layout';
import { twinStates } from './twin-avatar-states';

/** The production surface. The old canvas remains an offline fallback for
 * special outfits and morphs, but only one character is painted at a time. */
export class TwinAvatar {
  private stage: HTMLDivElement;
  private controller: AvatarController|null=null;
  private starting=false;
  private failed=false;
  private disposed=false;
  private state:BotStateName='idle';
  private shown=false;
  private running=false;
  private reduce:MediaQueryList|null=typeof window.matchMedia==='function'?window.matchMedia('(prefers-reduced-motion: reduce)'):null;
  private canvas:HTMLCanvasElement;
  private invalidate:()=>void;
  private syncMotion=()=>{
    const running=this.shown&&!document.hidden&&!this.reduce?.matches;
    if(this.controller&&this.running!==running){
      this.running=running;
      if(running)this.controller.resume();else this.controller.pause();
    }
  };
  constructor(canvas:HTMLCanvasElement,invalidate:()=>void){
    this.canvas=canvas;this.invalidate=invalidate;
    this.stage=document.createElement('div');
    this.stage.dataset.novoAvatar='production';
    Object.assign(this.stage.style,{position:'absolute',pointerEvents:'none',display:'none'});
    if(typeof canvas.after!=='function'||!this.reduce){this.failed=true;return;}
    canvas.after(this.stage);
    this.reduce.addEventListener('change',this.syncMotion);
    document.addEventListener('visibilitychange',this.syncMotion);
    window.addEventListener('pagehide',()=>this.destroy(),{once:true});
  }
  private async mount(){
    if(this.starting||this.failed||this.disposed)return;
    this.starting=true;
    try{
      const [{createAvatar},{default:character}]=await Promise.all([
        import('@bible-strong/avatar-web'),import('../../design/novo-twin.avatar.json')
      ]);
      if(this.disposed)return;
      this.controller=createAvatar(this.stage,{character,state:twinStates[this.state],size:'100%',
        paused:true,settleAfterMs:1800,followPointer:false,ariaLabel:'Novo Twin'});
      this.invalidate();
    }catch{this.failed=true;this.stage.replaceChildren();}
  }
  render(state:BotStateName,enabled:boolean,rect:{left:number;top:number;size:number}):boolean{
    if(this.disposed)return false;
    if(state!==this.state){this.state=state;if(this.controller&&!this.controller.setState(twinStates[state])){this.failed=true;this.controller.destroy();this.controller=null;}}
    if(enabled&&!this.controller)void this.mount();
    const show=enabled&&!!this.controller;
    if(show){
      if(this.stage.dataset.state!==state)this.stage.dataset.state=state;
      const sizeClass=rect.size>=44?'full':'small';
      if(this.stage.dataset.size!==sizeClass)this.stage.dataset.size=sizeClass;
      // Stage is square and tracks the exact existing body center.
      this.stage.style.left=rect.left+'px';this.stage.style.top=rect.top+'px';
      this.stage.style.width=rect.size+'px';this.stage.style.height=rect.size+'px';
    }
    if(this.shown!==show){
      this.shown=show;
      this.stage.style.display=show?'block':'none';
      this.canvas.style.visibility=show?'hidden':'';
      this.syncMotion();
    }
    return show;
  }
  hide(){
    if(!this.shown)return;
    this.shown=false;this.stage.style.display='none';this.canvas.style.visibility='';
    this.syncMotion();
  }
  poke(){if(this.shown&&!this.reduce?.matches)this.controller?.poke('bounce');}
  destroy(){
    if(this.disposed)return;this.hide();this.disposed=true;
    this.reduce?.removeEventListener('change',this.syncMotion);
    document.removeEventListener('visibilitychange',this.syncMotion);
    this.controller?.destroy();this.stage.remove();
  }
}
