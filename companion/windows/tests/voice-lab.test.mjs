import test from 'node:test';
import assert from 'node:assert/strict';
import {agrees} from '../scripts/voice-lab/agreement.mjs';

test('voice replay rejects an apparent app launch without matching action evidence',()=>{
  for(const prefix of ['', 'novo ']){
    const text=prefix+'abre la calculadora';
    const pair={text,openText:text};
    for(const verb of [undefined,'','a ver','la','a ver la','no abre','abren','abreviatura']){
      assert.equal(agrees({...pair,verb},true),false);
    }
    assert.equal(agrees({...pair,verb:'abre la'},true),true);
    assert.equal(agrees({...pair,verb:'abre la',openText:prefix+'abre la computadora'},true),false);
    assert.equal(agrees({...pair,verb:'abre la',openText:prefix+'abre la calculadora si puedes'},true),false);
  }
});
test('matching the verb cannot override a wake, direction, duration or target mismatch',()=>{
  for(const [text,openText] of [
    ['novo abre el bloc de notas','no hubo abre el bloc de notas'],
    ['maximizar la calculadora','minimiza la calculadora'],
    ['pon un temporizador de diez minutos','pon un temporizador de diez segundos'],
    ['pausa el temporizador','pausa el televisor']
  ]){
    assert.equal(agrees({text,openText,verb:'abre el'},true),false);
  }
  assert.equal(agrees({text:'pausa el temporizador',openText:'pausa el temporizador'},true),true);
});
