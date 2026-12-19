import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { NotificationCenter } from '@/components/notification-center'
jest.setTimeout(15_000)

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: { user: { id: 'test-owner' } } }),
}))
jest.mock('@/components/ui/GlassSurface', () => ({ GlassSurface: () => null }))
jest.mock('@/components/ui/liquid-notification', () => ({ LiquidNotification: () => null }))
jest.mock('@/hooks/use-novo-motion-policy', () => ({ useNovoMotionPolicy: () => 'off' }))
jest.mock('@/hooks/use-native-dialog-motion', () => ({ useNativeDialogMotion: () => {} }))
jest.mock('@/hooks/use-shared-dialog-motion', () => ({ useSharedDialogMotion: () => {} }))
jest.mock('@/hooks/use-drag-to-dismiss', () => ({ useDragToDismiss: () => ({ current: null }) }))
jest.mock('framer-motion', () => ({
  ...jest.requireActual('framer-motion'),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
}))

const originalFetch = global.fetch
const task = { status: 'todo', priority: 'high', title: 'Preparar el informe', dueDate: '2000-01-01' }

beforeEach(() => {
  localStorage.clear()
  mockPush.mockReset()
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [task] })
})
afterEach(() => { global.fetch = originalFetch })

function openCenter() {
  render(<NotificationCenter />)
  fireEvent.click(screen.getByRole('button', { name: 'Notificaciones' }))
}

it.each(['1 tarea vencida', '1 tarea de prioridad alta'])('opens %s in the task list and records the read state', async title => {
  openCenter()
  const notice = await screen.findByRole('button', { name: title + '. No leída' })
  const panel = screen.getByRole('dialog', { name: 'Notificaciones' })
  expect(panel).toHaveClass('bg-popover/95', 'text-popover-foreground')
  expect(panel.querySelector('[data-slot="dialog-close"]')).toBe(screen.getByRole('button', { name: 'Cerrar notificaciones' }))
  fireEvent.click(notice)
  expect(mockPush).toHaveBeenCalledWith('/checklist')
  expect(JSON.parse(localStorage.getItem('novo-read-notifications:user:test-owner')!)).toHaveLength(1)
})

it('does not treat a calendar date as overdue before the local day has ended', async () => {
  const d = new Date()
  const today = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => [{ ...task, dueDate: today }] })
  openCenter()
  await screen.findByText('1 tarea de prioridad alta')
  expect(screen.queryByText(/tarea vencida/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Marcar todas como leídas' }))
  expect(JSON.parse(localStorage.getItem('novo-read-notifications:user:test-owner')!)).toContain('high-priority-' + today)
})

it('shows an actionable refresh failure instead of a false all-clear, then recovers', async () => {
  ;(global.fetch as jest.Mock).mockResolvedValueOnce({ ok: false })
  openCenter()
  expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron actualizar las tareas')
  expect(screen.queryByText('Todo en orden')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Actualizar notificaciones' }))
  await screen.findByText('1 tarea vencida')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})
