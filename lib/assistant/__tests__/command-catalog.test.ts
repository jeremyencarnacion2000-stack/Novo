import {matchAssistantCommand,validatedLocalDay} from '../command-catalog'

describe('deterministic assistant command catalog',()=>{
  it.each([
    ['Crea tarea: revisar el contrato', {type:'task.create',title:'revisar el contrato'}],
    ['agrega una tarea comprar leche', {type:'task.create',title:'comprar leche'}],
    ['lista mis pendientes', {type:'task.list'}],
    ['qué tareas tengo?', {type:'task.list'}],
    ['cómo está mi estado cognitivo?', {type:'twin.status'}],
  ])('matches supported request %s', (input,expected)=>expect(matchAssistantCommand(input)).toEqual(expected))

  it.each(['ayúdame a crear una tarea para mañana','crea una tarea','¿qué debería hacer hoy?','abre Chrome'])('leaves ambiguous or unsupported request to chat: %s',input=>expect(matchAssistantCommand(input)).toBeNull())
})


describe('dated reminder proposals',()=>{
  const today='2026-12-31'
  test.each([
    ['Novo, recuérdame entregar la práctica mañana','entregar la práctica','2027-01-01'],
    ['Recuérdame mañana repasar biología','repasar biología','2027-01-01'],
    ['Recuérdame leer hoy','leer','2026-12-31'],
    ['Crea tarea: estudiar para mañana','estudiar','2027-01-01'],
    ['Recuérdame renovar la beca el 2027-01-03','renovar la beca','2027-01-03'],
  ])('interprets dated request %s',(input,title,dueDate)=>expect(matchAssistantCommand(input,today)).toEqual({type:'task.create',title,dueDate}))
  test.each(['no me recuerdes estudiar mañana','recuérdame mañana','recuérdame estudiar el 2027-02-30',
    'recuérdame estudiar mañana a las 8','recuérdame estudiar a las 8 mañana','crea tarea estudiar hoy mañana',
    'recuérdame estudiar hoy y mañana','recuérdame estudiar mañana\nabre Chrome'])('leaves ambiguous command alone: %s',input=>expect(matchAssistantCommand(input,today)).toBeNull())
  test('missing/invalid device date cannot imply a deadline; explicit ISO remains available',()=>{
    expect(matchAssistantCommand('recuérdame estudiar mañana')).toBeNull()
    expect(matchAssistantCommand('crea tarea estudiar mañana')).toBeNull()
    expect(matchAssistantCommand('recuérdame estudiar el 2027-01-03')).toMatchObject({dueDate:'2027-01-03'})
    const utc=new Date('2027-01-01T03:00:00Z')
    expect(validatedLocalDay('2026-12-31',utc)).toBe('2026-12-31')
    expect(validatedLocalDay('2027-01-10',utc)).toBeUndefined()
    expect(validatedLocalDay('2027-02-30',utc)).toBeUndefined()
  })
})
