import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ActiveWorkoutSession } from '../active-workout-session'
import { RoutineDetailView } from '../routine-detail-view'
import { trackActivity } from '@/lib/activity-tracker'
import { eventBus } from '@/lib/events/event-bus'
import type { Routine } from '@/types/routine'

jest.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }))
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'workout-owner' } } }) }))
jest.mock('@/lib/i18n', () => ({ useTranslation: () => ({ language: 'es' }) }))
jest.mock('@/lib/activity-tracker', () => ({ trackActivity: jest.fn() }))
jest.mock('@/lib/events/event-bus', () => ({ eventBus: { dispatch: jest.fn() } }))
jest.mock('swr', () => ({ ...jest.requireActual('swr'), mutate: jest.fn() }))

const routine: Routine = {
    id: 'routine-1', name: 'BJJ competitivo', description: '', timeOfDay: 'anytime',
    duration: 45, isActive: true, tasks: [],
    days: [
        { id: 'warm', name: 'Técnica', order: 0, exercises: [{ id: 'mobility', name: 'Movilidad dinámica', muscleGroup: 'Movilidad', notes: 'Calentamiento progresivo', sets: 1, reps: '10–15 min', order: 0 }] },
        { id: 'strength', name: 'Fuerza', order: 1, exercises: [{ id: 'squat', name: 'Sentadilla', muscleGroup: 'Piernas', sets: 1, reps: '6–8', order: 0 }] },
    ],
}

const originalFetch = global.fetch

beforeEach(() => {
    jest.clearAllMocks()
    document.documentElement.dataset.novoMotion = 'off'
})

afterEach(() => {
    global.fetch = originalFetch
    delete document.documentElement.dataset.novoMotion
})

it('uses the selected day from the detail view and updates the active session controls', () => {
    const start = jest.fn()
    const detail = render(<RoutineDetailView routine={routine} onStartWorkout={start} />)
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Fuerza' }), { button: 0, ctrlKey: false })
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar entrenamiento' }))
    expect(start).toHaveBeenCalledWith('strength')
    detail.unmount()

    render(<ActiveWorkoutSession routine={routine} initialDayId="strength" onComplete={jest.fn()} onCancel={jest.fn()} />)
    expect(screen.getByRole('heading', { name: 'Sentadilla' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Carga kg, Sentadilla, serie 1' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: /Técnica/ }))
    expect(screen.getByRole('textbox', { name: 'Tiempo, Movilidad dinámica, serie 1' })).toHaveAttribute('placeholder', '10–15 min')
    expect(screen.getByText('Carga y RIR')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Pausar cronómetro' }))
    expect(screen.getByRole('button', { name: 'Reanudar cronómetro' })).toBeInTheDocument()
})

it('keeps the workout open on failed save and uses the same intent on retry', async () => {
    const complete = jest.fn()
    const request = jest.fn()
        .mockResolvedValueOnce({ ok: false, status: 503 })
        .mockResolvedValueOnce({ ok: true, status: 201 })
    global.fetch = request
    render(<ActiveWorkoutSession routine={routine} onComplete={complete} onCancel={jest.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Hecho, Movilidad dinámica, serie 1' }))
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
    expect(screen.getByRole('complementary', { name: 'Cronómetro de descanso' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Finalizar' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo confirmar el guardado')
    expect(complete).not.toHaveBeenCalled()
    expect(trackActivity).not.toHaveBeenCalled()
    expect(eventBus.dispatch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))

    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1))
    const [, first] = request.mock.calls[0]
    const [, second] = request.mock.calls[1]
    expect(second.headers['Idempotency-Key']).toBe(first.headers['Idempotency-Key'])
    expect(second.body).toBe(first.body)
    expect(JSON.parse(second.body)).toEqual({ routineId: routine.id, tasksTotal: 1, tasksCompleted: 1 })
    expect(trackActivity).toHaveBeenCalledTimes(1)
    expect(eventBus.dispatch).toHaveBeenCalledTimes(1)
})
