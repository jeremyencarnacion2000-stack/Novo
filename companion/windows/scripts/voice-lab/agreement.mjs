// Offline replay only. A verb by itself can never grant an action.
export function agrees(row,guarded){
  // Never infer a wake word, a number or a target from a near match.
  const canonical=text=>text.replace(/^(novo )?(?:abra|abrir) /,'$1abre ')
    .replace(/^(novo )?maximizar /,'$1maximiza ')
    .replace(/^(novo )?minimizar /,'$1minimiza ');
  if(guarded&&/^(novo )?abre /.test(row.text)&&!/^(?:abre|abrir|abra)(?: |$)/.test(row.verb??''))return false;
  return Boolean(row.openText)&&canonical(row.text)===canonical(row.openText);
}
