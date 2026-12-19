import React from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { SWRConfig } from 'swr'
import { NowHero } from '../now-hero'
import { RecentActivity } from '@/components/recent-activity'
import { nowPalette, selectNowTask } from '../now-context'

jest.mock('@/hooks/use-novo-motion-policy', () => ({ useNovoMotionPolicy: () => 'off' }))

it('changes the accent by daypart and distinguishes a deadline from a scheduled block', () => {
  expect(nowPalette(8, 'current').accent).not.toBe(nowPalette(20, 'current').accent)
  expect(nowPalette(20, 'overdue').primary).not.toBe(nowPalette(20, 'current').primary)
  const now = +new Date(2026, 11, 18, 18)
  expect(selectNowTask([
    { id: 'today', title: 'Entregar hoy', priority: 'low', dueDate: '2026-12-18' },
    { id: 'yesterday', title: 'Bloque anterior', priority: 'high', scheduledStart: '2026-12-17T10:00:00Z', scheduledEnd: '2026-12-17T11:00:00Z' },
  ], [{ id: 'mirror', text: 'Copia obsoleta', priority: 'high', completed: false, taskId: 'done' }], now))
    .toMatchObject({ task: { id: 'today' }, label: 'Vence hoy', overdue: false })
})

// SWR's cache is a module-level global by default - without a fresh
// provider per test, dedupingInterval (5s, see hooks/use-swr.ts) means a
// later test's /api/ai/cognitive-engine mock is silently ignored in favor
// of whatever an earlier test in this file already cached for that key.
const renderNowHero = () => render(
  <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
    <NowHero />
  </SWRConfig>
)

const renderDashboardNowHero = () => render(
  <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 5000 }}>
    <NowHero />
    <RecentActivity />
  </SWRConfig>
)

jest.mock('@/lib/cognitive-twin-context', () => ({
  useCognitiveTwin: () => ({
    twin: {
      energyCurve: { chronotype: 'morning_lark', peakFocusStart: '07:00', peakFocusEnd: '10:00' },
      bottlenecks: { mainFrictionPoint: 'procrastination' },
    },
  }),
}))

jest.mock('@/lib/cognitive-context', () => ({
  useCognitivePhase: () => 'LINEAR_EXECUTION',
}))

describe('NowHero calendar override', () => {
  beforeEach(() => {
    global.fetch = jest.fn();
  });

  it('uses the procedural Ahora field instead of the global premium material', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: () => Promise.resolve([]) })
    const { container } = renderNowHero()

    await waitFor(() => expect(container.querySelector('.novo-now-procedural-fields')).not.toBeNull())
    expect(container.querySelector('.novo-premium-field')).toBeNull()
  })

  it('shows a calendar signal headline when no urgent task exists but a calendar signal was logged today', async () => {
    (global.fetch as jest.Mock).mockImplementation((url: string) => {
      if (url.includes('/api/tasks')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes('/api/cognitive/active-signal')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            signal: { id: '1', changeType: 'calendar_meeting_overload', description: '3 reuniones seguidas sin respiro hoy — considera un buffer.', createdAt: new Date().toISOString(), platform: 'calendar' },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    renderNowHero()

    await waitFor(() => {
      expect(screen.getByText('Tienes reuniones muy seguidas. Reserva un margen antes de tu siguiente bloque.')).toBeInTheDocument()
    })
  });

  it('prefers an overdue task over a calendar signal', async () => {
    (global.fetch as jest.Mock).mockImplementation((url: string) => {
      if (url.includes('/api/tasks')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([
            { id: 't1', title: 'Tarea vencida importante', priority: 'high', dueDate: '2020-01-01' },
          ]),
        });
      }
      if (url.includes('/api/cognitive/active-signal')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            signal: { id: '1', changeType: 'calendar_meeting_overload', description: '3 reuniones seguidas.', createdAt: new Date().toISOString(), platform: 'calendar' },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    renderNowHero()

    await waitFor(() => {
      expect(screen.getByText('Tarea vencida importante')).toBeInTheDocument()
    })
  });

  it('uses a pending checklist item when the task endpoint is empty', async () => {
    (global.fetch as jest.Mock).mockImplementation((url: string) => {
      if (url.includes('/api/tasks')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes('/api/checklist')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([
            { id: 'c1', text: 'Preparar la demo', priority: 'high', dueDate: null, completed: false },
          ]),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ signal: null }) });
    });

    renderNowHero();

    await waitFor(() => {
      expect(screen.getByText('Preparar la demo')).toBeInTheDocument();
    });
  });

  it('prefers a calendar signal over a non-urgent task', async () => {
    (global.fetch as jest.Mock).mockImplementation((url: string) => {
      if (url.includes('/api/tasks')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve([
            { id: 't1', title: 'Tarea de baja prioridad', priority: 'low', dueDate: null },
          ]),
        });
      }
      if (url.includes('/api/cognitive/active-signal')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            signal: { id: '1', changeType: 'calendar_meeting_overload', description: '3 reuniones seguidas sin respiro hoy — considera un buffer.', createdAt: new Date().toISOString(), platform: 'calendar' },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    renderNowHero()

    await waitFor(() => {
      expect(screen.getByText('Tienes reuniones muy seguidas. Reserva un margen antes de tu siguiente bloque.')).toBeInTheDocument()
    })
    expect(screen.queryByText('Tarea de baja prioridad')).not.toBeInTheDocument()
  });

  it('opens the planning review from a calendar disruption', async () => {
    (global.fetch as jest.Mock).mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => url === '/api/cognitive/active-signal' ? {
        signal: { id: 'calendar', changeType: 'calendar_peak_conflict', createdAt: new Date().toISOString(), platform: 'calendar' },
      } : [],
    }))
    renderNowHero()
    expect(await screen.findByRole('link', { name: 'Revisar mi plan' })).toHaveAttribute('href', '/planning')
    expect(screen.getByRole('link', { name: 'Ver calendario' })).toHaveAttribute('href', '/calendar')
    expect((global.fetch as jest.Mock).mock.calls.map(([url]) => url)).not.toContain('/api/ai/cognitive-engine')
  })

  it('keeps an active scheduled block ahead of stale tasks and links to that exact task', async () => {
    (global.fetch as jest.Mock).mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => url === '/api/tasks' ? [
        { id: 'old', title: 'Vencida', priority: 'high', dueDate: '2020-01-01' },
        { id: 'active', title: 'Bloque actual', priority: 'medium', status: 'in-progress',
          scheduledStart: new Date(Date.now() - 60_000).toISOString(), scheduledEnd: new Date(Date.now() + 600_000).toISOString() },
      ] : [],
    }))
    const { container } = renderNowHero()
    expect(await screen.findByText('Bloque actual')).toBeVisible()
    expect(screen.getByText('En tu horario')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Ver tarea' })).toHaveAttribute('href', '/checklist?taskId=active')
    expect(container.querySelector('[data-now-tone="current"]')).not.toBeNull()
  })

  it('shows the real pause state and suppresses earlier suggestions', async () => {
    (global.fetch as jest.Mock).mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => url === '/api/cognitive/ambient' ? {
        state: { status: 'paused', initiative: 'PROACTIVE_SUGGESTION', recommendation: { title: 'Sugerencia anterior', nextStep: 'Retomar' } },
      } : [],
    }))
    const { container } = renderNowHero()
    expect(await screen.findByText('Twin en pausa')).toBeVisible()
    expect(screen.queryByText('Sugerencia anterior')).not.toBeInTheDocument()
    expect(container.querySelector('[data-now-tone="paused"]')).not.toBeNull()
  })

  it('never renders a raw signal payload or emojis in the Ahora headline', async () => {
    (global.fetch as jest.Mock).mockImplementation((url: string) => {
      if (url.includes('/api/tasks')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
      }
      if (url.includes('/api/cognitive/active-signal')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            signal: { id: '1', changeType: 'switch_context', description: '{switch_context} 🧠', createdAt: new Date().toISOString(), platform: 'notion' },
          }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    });

    renderNowHero()

    await waitFor(() => {
      expect(screen.getByText('Has cambiado de contexto varias veces. Elige una sola tarea para los próximos minutos.')).toBeInTheDocument()
    })
    expect(screen.queryByText('{switch_context} 🧠')).not.toBeInTheDocument()
  });

  it('renders an urgent task without waiting for secondary recommendation endpoints', async () => {
    let resolveActiveSignal!: (response: { ok: boolean; json: () => Promise<unknown> }) => void
    let resolveAmbient!: (response: { ok: boolean; json: () => Promise<unknown> }) => void
    const activeSignalPending = new Promise<{ ok: boolean; json: () => Promise<unknown> }>((resolve) => {
      resolveActiveSignal = resolve
    })
    const ambientPending = new Promise<{ ok: boolean; json: () => Promise<unknown> }>((resolve) => {
      resolveAmbient = resolve
    })
    const jsonResponse = (data: unknown) => ({ ok: true, json: () => Promise.resolve(data) })

    ;(global.fetch as jest.Mock).mockImplementation((input: string) => {
      const url = String(input)
      if (url.includes('/api/tasks')) {
        return Promise.resolve(jsonResponse([
          { id: 'urgent-1', title: 'Preparar informe urgente', priority: 'high', dueDate: null },
        ]))
      }
      if (url.includes('/api/checklist')) return Promise.resolve(jsonResponse([]))
      if (url.includes('/api/cognitive/active-signal')) return activeSignalPending
      if (url.includes('/api/cognitive/ambient')) return ambientPending
      return Promise.resolve(jsonResponse({ success: false }))
    })

    renderNowHero()
    let renderedBeforeRecommendations = false
    try {
      await waitFor(() => {
        expect(screen.getByText('Preparar informe urgente')).toBeInTheDocument()
      }, { timeout: 800 })
      renderedBeforeRecommendations = true
    } catch {
      // Release the deferred recommendation requests before reporting the
      // behavior assertion, even while reproducing the old Promise.all gate.
    }

    await act(async () => {
      resolveActiveSignal(jsonResponse({ signal: null }))
      resolveAmbient(jsonResponse({ state: null }))
      await Promise.resolve()
    })

    expect(renderedBeforeRecommendations).toBe(true)
  })

  it('shares a single checklist request with RecentActivity', async () => {
    ;(global.fetch as jest.Mock).mockImplementation(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve([]) }),
    )
    const fetchMock = global.fetch as jest.Mock

    renderDashboardNowHero()

    await waitFor(() => {
      expect(document.querySelector('.novo-now-procedural-fields')).not.toBeNull()
    })

    expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/api/checklist')).toHaveLength(1)
  })
});
