/** @jest-environment node */
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionFields, BatchFields } from '@/components/planning/mcp-action-review'

jest.mock('../planning-batch', () => ({ readPlanningBatch: (payload: unknown) => payload }))
it('renders human-readable review without exposing internal payloads or SQL', () => {
  const html = renderToStaticMarkup(<ActionFields operation="update_scheduled_task"
    payload={{ id: 'private-id', changes: { title: '{"query":"SELECT * FROM private"}' } }} names={{ 'task:private-id': 'Informe' }} />)
  expect(html).toContain('Informe')
  expect(html).toContain('No se puede mostrar')
  expect(html).not.toMatch(/private-id|SELECT|query|<pre/)
})
it('shows dependencies and blocks incomplete items in a batch', () => {
  const html = renderToStaticMarkup(<BatchFields editable names={{}} result={null} payload={{ items: [
    { operation: 'create_goal', payload: { title: 'Objetivo' }, dependsOn: [] },
    { operation: 'update_goal', payload: { id: 'secret', changes: { title: 'Nuevo' } }, dependsOn: [0] },
  ] }} />)
  expect(html).toContain('Depende de cambio 1')
  expect(html).toContain('disabled')
  expect(html).not.toContain('secret')
})
