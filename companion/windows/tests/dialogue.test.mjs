import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Dialogue} from '../src/core/dialogue.ts';

test('polite Spanish requests preserve the explicitly named target and use verified context',()=>{
  const d=new Dialogue();
  assert.deepEqual(d.interpret('¿Puedes abrir Bloc de notas?').command,{appId:'notepad',action:'open'});
  assert.ok(d.interpret('Ahora maximízala').clarify);
  d.remember({kind:'app',id:'notepad'},1000);
  assert.deepEqual(d.interpret('Ahora maximízala',1001).command,{appId:'notepad',action:'maximize'});
  assert.deepEqual(d.interpret('Minimízala, por favor',1002).command,{appId:'notepad',action:'minimize'});
  assert.ok(d.interpret('maximízala',91001).clarify);
});
test('agenda, media and focus have separate contextual follow-ups',()=>{
  const d=new Dialogue();
  assert.equal(d.interpret('¿Qué tengo pendiente hoy?').quick.kind,'brief');
  d.rememberQuick({kind:'brief'});
  assert.equal(d.interpret('¿Y mañana?').quick.kind,'tomorrow');
  assert.equal(d.interpret('¿Qué sigue?').quick.kind,'next');
  d.rememberQuick({kind:'media',action:'play'});
  assert.deepEqual(d.interpret('Ahora páusalo').quick,{kind:'media',action:'pause'});
  d.rememberQuick({kind:'focus',minutes:15});
  assert.equal(d.interpret('¿Cuánto queda?').quick.kind,'remaining');
  assert.equal(d.interpret('Páusalo').quick.kind,'pause');
  d.clear();
  assert.ok(d.interpret('Páusalo').clarify);
});
test('bounded window sequences, ambiguity and sensitive controls',()=>{
  const d=new Dialogue();
  assert.deepEqual(d.interpret('Abre Bloc de notas y luego maximízalo').command,{appId:'notepad',action:'open',afterOpen:'maximize'});
  assert.deepEqual(d.interpret('Abre Bloc de notas y abre Calculadora').sequence,[{appId:'notepad',action:'open'},{appId:'Calculadora',action:'open'}]);
  const wifi=d.interpret('¿Puedes apagar el wifi?').command;
  assert.equal(wifi.action,'inspect');
  assert.equal(wifi.target.kind,'toggle');
  assert.equal(wifi.target.desired,'off');
  assert.equal(d.interpret('No abras Bloc de notas').command,undefined);
  assert.equal(d.interpret('Si digo "abre Bloc de notas"').command,undefined);
  assert.equal(d.interpret('Abre Bloc de notas y apaga el wifi').sequence,undefined);
  assert.equal(d.interpret('Abre Bloc de notas y abre Calculadora y abre Editor y abre Chrome y abre Edge').sequence,undefined);
  assert.equal(d.interpret('Eso es todo').close,true);
  assert.equal(d.interpret('Hablemos').listen,true);
  assert.equal(d.interpret('Hablemos, prefiero estudiar hoy').prompt,'prefiero estudiar hoy');
});
