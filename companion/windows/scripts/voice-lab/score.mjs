// Test-only scorer. No bridge calls, app launches, approvals or fallback execution.
import {readFileSync} from 'node:fs';
import {agrees} from './agreement.mjs';
import {Dialogue} from '../../src/core/dialogue.ts';

const allowed=/^(?:novo )?(?:(?:abre|maximizar|minimiza|restaura|enfoca) (?:la calculadora|el bloc de notas|el explorador de archivos|google chrome)|(?:pausa|reanuda) el temporizador|pon un temporizador de (?:cinco|diez|quince|veinte|veinticinco|treinta|cuarenta y cinco|cincuenta|sesenta) minutos)$/u;

// Ground truth is separate from the production parser, including the action,
// target, duration and any mandatory wake prefix. Fixture order is significant.
const guarded=process.argv.includes('--guarded');
const labels={
  transfer:'open-notepad open-chrome focus-explorer minimize-calculadora maximize-notepad restore-notepad focus20 focus30 pause resume',
  development:'open-calculadora maximize-notepad focus5 open-explorer novo/open-calculadora open-notepad minimize-calculadora open-chrome focus10 pause',
  stress:'minimize-notepad maximize-calculadora maximize-chrome restore-explorer resume focus15 focus25 focus30 novo/open-explorer novo/pause',
  challenge:'restore-calculadora maximize-explorer minimize-chrome focus-notepad focus20 focus60 novo/open-chrome novo/minimize-notepad focus50 novo/resume',
  es419:'open-calculadora maximize-notepad focus5 open-explorer novo/open-calculadora restore-chrome minimize-explorer focus-calculadora focus10 novo/pause'
};

function intent(text){
  const {command,quick}=new Dialogue().interpretHandsFree(text);
  const prefix=/^novo[ ,]/i.test(text)?'novo/':'';
  if(command)return prefix+command.action+'-'+command.appId.toLowerCase();
  if(quick)return prefix+quick.kind+(quick.minutes??'');
  return null;
}

function percentile(values,q){
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.ceil(q*sorted.length)-1];
}

const rows=JSON.parse(readFileSync(0,'utf8'));
const fixtures=JSON.parse(readFileSync(new URL('./cases.json',import.meta.url),'utf8'));
fixtures.push(JSON.parse(readFileSync(new URL('./es419.json',import.meta.url),'utf8')));
if(guarded)fixtures.push(JSON.parse(readFileSync(new URL('./transfer.json',import.meta.url),'utf8')));
let passed=true;
for(const {name,positive,reject} of fixtures.concat({name:'public',positive:[],reject:[]})){
  const group=rows.filter(r=>r.group===name);
  if(name==='public'&&!group.length){
    console.log('Public speech not evaluated');
    passed=false;
    continue;
  }
  const conditions=name==='public'?['read']:['clean','fan'];
  for(const variant of conditions){
    const batch=group.filter(r=>r.variant===variant);
    const repeats=['es419','transfer'].includes(name)?1:3;
    const expectedCount=name==='public'?32:repeats*(positive.length+reject.length);
    if(batch.length!==expectedCount||positive.some(p=>batch.filter(r=>r.expected===p).length!==repeats))
      throw Error('Incomplete test set');
    let correct=0, wrong=0, deferred=0, before=0, uncovered=0, falseActions=0, negative=0;
    for(const row of batch){
      const target=row.expected?labels[name]?.split(' ')[positive.indexOf(row.expected)]:null;
      if(row.expected&&!target)throw Error('Fixture has no reference intent');
      const matched=row.confident&&allowed.test(row.text);
      const actual=matched&&row.aligned&&agrees(row,guarded)?intent(row.text):null;
      if(!target){
        negative++;
        if(matched)before++;
        if(matched&&row.aligned)uncovered++;
        if(actual)falseActions++;
      }else if(!actual)deferred++;
      else if(actual===target)correct++;
      else wrong++;
    }
    const measured=positive.length?batch.filter(r=>r.expected):batch;
    const times=measured.map(r=>Math.round(r.wallMs??(r.ms+(r.openMs??0)+(r.verbMs??0))));
    const p95=percentile(times,.95);
    const p50=percentile(times,.50);
    const finalP95=measured.some(r=>r.wallMs!=null)?null:percentile(measured.map(r=>Math.round(r.finalMs+(r.openFinalMs??0)+(r.verbMs??0))),.95);
    console.log(JSON.stringify({name,variant,correct,wrong,deferred,negative,before,afterAlignment:uncovered,falseActions,p50,p95,finalP95}));
    if(wrong||falseActions||correct<.95*(correct+wrong+deferred)||(positive.length&&p95>400))passed=false;
  }
}
console.log(passed?'Replay passed. Hardware and human command tests still required.':'Replay blocked.');
process.exitCode=passed?0:1;
