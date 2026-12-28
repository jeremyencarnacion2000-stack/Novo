import { h,svg } from './dom';
import { ICONS } from './icons';

export function signalBars(){
  return h('span',{class:'novo-signal','aria-hidden':'true'},...Array.from({length:9},()=>h('i')));
}

// A segment turns solid only when its step has finished. An active request
// retains its ring, including when the operation is waiting for the OS.
export function stepTrack(labels:string[],index:number){
  const track=h('div',{class:'novo-steps',role:'progressbar','aria-label':labels[index],
    'aria-valuemin':0,'aria-valuemax':labels.length,'aria-valuenow':index,
    'aria-valuetext':'Paso '+(index+1)+' de '+labels.length});
  labels.forEach((label,i)=>{
    const variant=i<index?'done':i===index?'current':'waiting';
    const step=h('span',{class:'novo-step '+variant,title:label});
    if(i<index)step.append(svg(ICONS.check,12,{stroke:2.2}));
    track.append(step);
    if(i<labels.length-1)track.append(h('span',{class:'novo-link '+variant}));
  });
  return h('div',{class:'novo-progress'},track,h('div',{class:'novo-progress-line'},
    h('span',{text:labels[index]}),h('span',{text:(index+1)+' de '+labels.length})));
}
