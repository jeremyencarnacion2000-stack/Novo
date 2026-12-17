import { z } from 'zod'
import { planningOperations, type PlanningOperation } from './planning-contracts'

// Provider operations require a separate, explicit consent and reconciliation.
export const localPlanningOperations = (Object.keys(planningOperations) as PlanningOperation[])
  .filter(op => op !== 'sync_calendar_block' && op !== 'sync_integration')

export type PlanningBatchItem = { operation: PlanningOperation; payload: unknown; dependsOn: number[]; bindings?: { field: 'goalId' | 'projectId'; from: number }[] }
const itemSchema = z.object({
  operation: z.enum(localPlanningOperations as [PlanningOperation, ...PlanningOperation[]]),
  payload: z.unknown(),
  dependsOn: z.array(z.number().int().min(0).max(49)).max(49).default([]),
  bindings: z.array(z.object({ field: z.enum(['goalId', 'projectId']), from: z.number().int().min(0).max(49) }).strict()).max(2).optional(),
}).strict()

export function validatePlanningBatch(raw: unknown): { items: PlanningBatchItem[]; order: number[] } {
  const items = z.array(itemSchema).min(1).max(50).parse(raw).map(item => ({
    ...item, payload: planningOperations[item.operation].parse(item.payload),
  }))
  const seen = new Set<string>()
  for (const item of items) {
    const key = JSON.stringify([item.operation, item.payload])
    if (seen.has(key)) throw new Error('duplicate_operation')
    seen.add(key)
    if (new Set(item.dependsOn).size !== item.dependsOn.length) throw new Error('duplicate_dependency')
  }
  const visiting = new Set<number>(), visited = new Set<number>(), order: number[] = []
  for (const item of items) {
    const fields = new Set<string>()
    for (const binding of item.bindings ?? []) {
      const source = items[binding.from]
      const targetAllows = ['create_scheduled_task', 'create_routine', 'create_project'].includes(item.operation) &&
        !(item.operation === 'create_project' && binding.field === 'projectId')
      const sourceOperation = binding.field === 'goalId' ? 'create_goal' : 'create_project'
      if (!targetAllows || !source || source.operation !== sourceOperation || !item.dependsOn.includes(binding.from) ||
        fields.has(binding.field) || (item.payload as Record<string, unknown>)[binding.field] != null) throw new Error('invalid_binding')
      fields.add(binding.field)
    }
  }
  function visit(index: number) {
    if (index >= items.length || visiting.has(index)) throw new Error('invalid_dependency')
    if (visited.has(index)) return
    visiting.add(index)
    for (const dependency of items[index].dependsOn) visit(dependency)
    visiting.delete(index)
    visited.add(index)
    order.push(index)
  }
  items.forEach((_, i) => visit(i))
  return { items, order }
}
