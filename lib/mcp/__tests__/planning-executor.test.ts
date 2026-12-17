/** @jest-environment node */
import { executePlanningOperation, revertPlanningOperation, PlanningError } from '../planning-executor'

// A deliberately small transactional test double. It never connects to a DB.
function routineStore() {
  let counter = 0, clock = 0
  const rows = new Map<string, any>()
  const id = () => 'id-' + ++counter
  const now = () => new Date(1700000000000 + ++clock)
  const clone = (v: any) => v ? structuredClone(v) : null
  const makeDay = (d: any) => ({ ...d, id: d.id ?? id(), exercises: (d.exercises?.create ?? []).map((e: any) => ({ ...e, id: e.id ?? id() })) })
  const find = (where: any) => {
    const row = rows.get(where.id)
    return row && (!where.userId || row.userId === where.userId) &&
      (!where.updatedAt || +row.updatedAt === +where.updatedAt) ? row : null
  }
  const tx = {
    routine: {
      create: async ({ data }: any) => {
        const row = { ...data, id: id(), updatedAt: now(), version: 1, isActive: true, archivedAt: null,
          days: (data.days?.create ?? []).map(makeDay) }
        rows.set(row.id, row); return clone(row)
      },
      findFirst: async ({ where }: any) => clone(find(where)),
      updateMany: async ({ where, data }: any) => {
        const row = find(where); if (!row) return { count: 0 }
        row.updatedAt = now(); row.version += data.version?.increment ?? 0; return { count: 1 }
      },
      update: async ({ where, data }: any) => {
        const row = find(where); Object.assign(row, data, { updatedAt: now() }); return clone(row)
      },
    },
    routineDay: {
      deleteMany: async ({ where }: any) => { rows.get(where.routineId).days = [] },
      create: async ({ data }: any) => { rows.get(data.routineId).days.push(makeDay(data)) },
    },
  }
  return { tx: tx as any, rows }
}

describe('planning executor with an owned in-memory store', () => {
  it('creates a routine with days and exercises and reverses archive without deleting it', async () => {
    const { tx, rows } = routineStore()
    const created = await executePlanningOperation(tx, 'owner', 'create_routine', {
      name: 'Jiu-Jitsu', duration: 90, scheduledTime: '18:00', daysOfWeek: ['thursday'],
      days: [{ name: 'Técnica', weekday: 'thursday', exercises: [{ name: 'Drill', muscleGroup: 'General', sets: 3, reps: '5' }] }],
    })
    const id = created.result.resourceId
    expect(rows.get(id).days[0].exercises[0].name).toBe('Drill')
    await expect(executePlanningOperation(tx, 'other', 'archive_routine', { id })).rejects.toBeInstanceOf(PlanningError)
    const archived = await executePlanningOperation(tx, 'owner', 'archive_routine', { id })
    expect(rows.get(id).isActive).toBe(false)
    await revertPlanningOperation(tx, 'owner', archived.undo)
    expect(rows.get(id).isActive).toBe(true)
    expect(rows.get(id).days[0].exercises[0].name).toBe('Drill')
  })
  it('refuses reversal after a later edit', async () => {
    const { tx, rows } = routineStore()
    const created = await executePlanningOperation(tx, 'owner', 'create_routine', { name: 'A', duration: 30 })
    rows.get(created.result.resourceId).name = 'Later'
    await expect(revertPlanningOperation(tx, 'owner', created.undo)).rejects.toMatchObject({ code: 'resource_changed' })
  })
})
