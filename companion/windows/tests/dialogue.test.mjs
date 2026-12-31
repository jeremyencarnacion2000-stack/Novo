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

test('hands-free repair is scoped to whole app commands and preserves the action',()=>{
  const d=new Dialogue();
  for(const [verb,action] of [['maximisa','maximize'],['minimisa','minimize'],['abre','open']]){
    for(const name of ['block','bloc'])
      assert.deepEqual(d.interpretHandsFree('Novo, '+verb+' el '+name+' de notas.').command,{appId:'notepad',action});
  }
  assert.equal(d.interpret('abre el block de notas').command.appId,'block de notas');
  assert.equal(d.interpretHandsFree('abre el blog de notas personal').command.appId,'blog de notas personal');
  assert.equal(d.interpretHandsFree('escribe en Buscar de Editor el texto minimisa el block de notas').command.target.value,'minimisa el block de notas');
  assert.equal(d.interpretHandsFree('apaga el wifi').command.action,'inspect');
  assert.equal(d.interpretHandsFree('pon un temporizador de diez minutos').quick.minutes,10);
});
test('spoken negations, conditions and corrections stop before planning',()=>{
  const d=new Dialogue();
  for(const s of ['Novo, no, abre la calculadora','No abras el bloc de notas','Si te digo abre Google Chrome, ¿qué pasa?',
    'Abre la calculadora, no, espera','Nunca apagues el wifi','Abre Google Chrome solo si te lo digo']){
    assert.deepEqual(Object.keys(d.interpretHandsFree(s)),['clarify'],s);
  }
});

test('spoken clock and agenda queries require an unambiguous local scope',()=>{
  const d=new Dialogue();
  for(const [text,kind] of [
    ['Novo, ¿me podrías decir qué día es hoy?', 'date'],
    ['¿Puedes decirme qué hora es ahora?', 'time'],
    ['Dime, ¿qué hora es?', 'time'],
    ['Enséñame la hora actual.', 'time'],
    ['¿En qué fecha estamos?', 'date'],
    ['Dime la fecha de hoy, por favor.', 'date'],
    ['¿Cómo está mi horario de hoy?', 'brief'],
    ['¿Cómo tengo mi horario hoy?', 'brief'],
    ['Novo, dime qué tengo en mi agenda para mañana.', 'tomorrow']
  ])assert.equal(d.interpretHandsFree(text).quick?.kind,kind,text);
  for(const text of ['¿Qué hora es en Tokio?', 'Dime la fecha de mi vuelo', 'No me digas la hora',
    'Dime qué día es hoy y abre el navegador', '¿Qué tengo en mi agenda para el jueves?',
    '¿Es hoy martes?', '¿Cuál es la hora de Uruguay?', 'Dime la hora de mi reunión'])
    assert.equal(d.interpretHandsFree(text).quick,undefined,text);
});

test('spoken device settings never resolve to a window or the previous app',()=>{
  const d=new Dialogue()
  d.remember({kind:'app',id:'notepad'})
  for(const text of ['Minimiza la intensidad de las luces', 'Maximiza el brillo',
    'Novo, minimiza el volumen', 'Restaura la potencia del ventilador'])
    assert.deepEqual(Object.keys(d.interpretHandsFree(text)),['clarify'],text)
  assert.deepEqual(d.interpretHandsFree('Cómo tengo que abrir el navegador'),{})
  assert.equal(d.interpretHandsFree('Minimiza el bloc de notas').command?.action,'minimize')
})

test('contextual close is a reviewed window control and never an ungrounded action',()=>{
  const d=new Dialogue();
  assert.ok(d.interpretHandsFree('Novo, ciérralo',1000).clarify);
  d.remember({kind:'app',id:'notepad'},1001);
  for(const phrase of ['Novo, ciérralo','Novo. Cierra lo','Ahora ciérrala','Cierra esa ventana'])
    assert.deepEqual(d.interpretHandsFree(phrase,1002).command,
      {appId:'notepad',action:'inspect',target:{kind:'invoke',label:'Cerrar ventana'}},phrase);
  for(const phrase of ['Novo, no lo cierres','Novo, cierra lo, no','No cierres esa ventana','Cierra el documento sin guardar'])
    assert.equal(d.interpretHandsFree(phrase,1002).command,undefined,phrase);
  assert.ok(d.interpretHandsFree('Ciérralo',92000).clarify);
  assert.deepEqual(d.interpretHandsFree('Novo, abre Codex').command,{appId:'Codex',action:'open'});
  assert.deepEqual(d.interpretHandsFree('Novo, abre Chrome').command,{appId:'chrome',action:'open'});
});

test('formal Spanish imperative and repeated exact wake names preserve the complete request',()=>{
  const d=new Dialogue()
  for(const [text,app] of [
    ['Novo, abra el bloc de notas.','notepad'],
    ['Novo, Novo, abre Codex.','Codex'],
    ['Novo, abra Chrome.','chrome'],
    ['Novo, novo, novo, abre la calculadora.','calculadora']
  ]) {
    const result=d.interpretHandsFree(text)
    assert.equal(result.command?.action,'open')
    assert.equal(result.command?.appId,app)
  }
  for(const text of ['Novo, habrá Chrome.', 'Novo, a ver Chrome.', 'Nuevo, abra Chrome.',
    'Novo, nuevo, abre Chrome.', 'Novo, nobo, abre Chrome.', 'Novo, novo, no abras Chrome.'])
    assert.equal(d.interpretHandsFree(text).command,undefined,text)
})

test('ambiguous close speech prompts for clarification only in current verified app context',()=>{
  const d=new Dialogue()
  d.remember({kind:'app',id:'notepad'},1000)
  for(const text of ['Novo, sierra.', 'Sierra lo.', 'Serralo.']){
    const result=d.interpretHandsFree(text,1100)
    assert.ok(result.clarify)
    assert.equal(result.command,undefined)
  }
  const intended=d.interpretHandsFree('Cierra',1200).command
  assert.equal(intended.appId,'notepad')
  assert.equal(intended.action,'inspect')
  assert.equal(intended.target.label,'Cerrar ventana')
  assert.equal(d.interpretHandsFree('Sierra',100001).clarify,undefined)
})
