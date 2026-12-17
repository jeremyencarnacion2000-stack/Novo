/** @jest-environment node */
import { describePlanningAction } from '../planning-presentation'
import { validatePlanningBatch } from '../planning-batch-contract'

describe('human planning review', () => {
  it('renders changes with labels and never exposes internal identifiers or arbitrary fields', () => {
    const view = describePlanningAction('update_scheduled_task', {
      id: 'secret-id', changes: { title: 'Preparar informe', estimatedMinutes: 45 },
    }, { 'task:secret-id': 'Informe' })
    expect(view.title).toBe('Actualizar tarea')
    expect(view.fields).toEqual(expect.arrayContaining([
      { label: 'Tarea', value: 'Informe' }, { label: 'Título', value: 'Preparar informe' },
      { label: 'Duración estimada', value: '45 min' },
    ]))
    expect(JSON.stringify(view)).not.toContain('secret-id')
    expect(view.complete).toBe(true)
    const unsafe = describePlanningAction('create_goal', { title: 'Meta', query: 'SELECT * FROM users' })
    expect(unsafe.complete).toBe(false)
    expect(JSON.stringify(unsafe)).not.toMatch(/SELECT|query/)
  })
  it('does not display raw JSON, SQL or unknown references', () => {
    const view = describePlanningAction('update_goal', { id: 'private', changes: { title: '{"query":"SELECT * FROM users"}' } })
    expect(view.complete).toBe(false)
    expect(JSON.stringify(view)).not.toMatch(/SELECT|private|query/)
  })
})

describe('batch validation', () => {
  it('orders dependencies and rejects cycles and external operations', () => {
    const a = { operation: 'create_goal', payload: { title: 'A' }, dependsOn: [1] }
    const b = { operation: 'create_project', payload: { title: 'B' }, dependsOn: [] }
    expect(validatePlanningBatch([a, b]).order).toEqual([1, 0])
    expect(() => validatePlanningBatch([a, { ...b, dependsOn: [0] }])).toThrow()
    expect(() => validatePlanningBatch([{ operation: 'sync_integration', payload: { provider: 'all' } }])).toThrow()
  })
  it('rejects invalid payloads and repeated operations', () => {
    expect(() => validatePlanningBatch([{ operation: 'create_goal', payload: {} }])).toThrow()
    const item = { operation: 'create_goal', payload: { title: 'A' } }
    expect(() => validatePlanningBatch([item, item])).toThrow()
  })
})


it('validates typed links to created goals and projects', () => {
  const goal = { operation: 'create_goal', payload: { title: 'Meta' } }
  const project = { operation: 'create_project', payload: { title: 'Proyecto' }, dependsOn: [0], bindings: [{ field: 'goalId', from: 0 }] }
  const task = { operation: 'create_scheduled_task', payload: { title: 'Tarea' }, dependsOn: [0, 1],
    bindings: [{ field: 'goalId', from: 0 }, { field: 'projectId', from: 1 }] }
  expect(validatePlanningBatch([goal, project, task]).order).toEqual([0, 1, 2])
  expect(() => validatePlanningBatch([goal, { ...project, bindings: [{ field: 'projectId', from: 0 }] }])).toThrow()
})
