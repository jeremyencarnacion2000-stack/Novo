import React from 'react'
import { render, screen } from '@testing-library/react'
import ChecklistClient from '@/components/checklist-client'

let mockQuery = ''
const mockTasks = [
  { id: 'mirror', taskId: 'canonical', text: 'Tarea de proyecto', source: 'project-task', completed: false, priority: 'high' },
  { id: 'task-standalone', originalId: 'standalone', text: 'Tarea independiente', source: 'standalone', completed: false, priority: 'medium' },
  { id: 'manual', text: 'Tarea manual', source: 'manual', completed: false, priority: 'low' },
]

jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mockQuery) }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }))
jest.mock('@/lib/data-integrator', () => ({ DataIntegrator: { getDailyTasks: async () => mockTasks } }))
jest.mock('@/lib/cognitive-twin-context', () => ({
  useCognitiveTwin: () => ({ twin: { bottlenecks: {}, energyCurve: {}, confidenceScore: 0 } }),
}))
jest.mock('@/components/dashboard/now-hero', () => ({ FRICTION_TIP: {} }))
jest.mock('@/components/ui/tilt-card', () => ({ TiltCard: ({ children }: { children: React.ReactNode }) => children }))
jest.mock('@/components/checklist-task-detail', () => ({
  ChecklistTaskDetail: ({ task }: { task: { text: string } | null }) => task ? <div role="dialog">{task.text}</div> : null,
}))

it.each([
  ['taskId=canonical', 'Tarea de proyecto'],
  ['taskId=standalone', 'Tarea independiente'],
  ['itemId=manual', 'Tarea manual'],
])('opens the exact task for %s', async (query, title) => {
  mockQuery = query
  render(<ChecklistClient />)
  expect(await screen.findByRole('dialog')).toHaveTextContent(title)
})

it('shows a recoverable message when the exact task is missing', async () => {
  mockQuery = 'taskId=missing'
  render(<ChecklistClient />)
  expect(await screen.findByText(/La tarea no está disponible/)).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
