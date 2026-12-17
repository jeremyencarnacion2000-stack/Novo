import { describePlanningAction } from '@/lib/mcp/planning-presentation'
import { readPlanningBatch } from '@/lib/mcp/planning-batch'

export const statusLabels: Record<string, string> = {
  pending: 'Pendiente de aprobación', applied: 'Aplicado', rejected: 'Rechazado', expired: 'Caducado',
  failed: 'Falló', running: 'En ejecución', partial: 'Resultado parcial', reverted: 'Revertido',
  partial_revert: 'Reversión parcial', superseded: 'Sustituido por una nueva revisión', uncertain: 'Resultado sin confirmar',
}
export const messages: Record<string, string> = {
  updated: 'La decisión se registró. Consulta el estado y los resultados indicados.',
  action_unavailable: 'No se pudo completar la acción. Consulta el estado antes de reintentar.',
  permission_revoked: 'El permiso original ya no está disponible. Crea una nueva revisión desde Novo.',
  proposal_expired: 'La propuesta caducó. Puedes preparar una nueva revisión.',
  resource_changed: 'El recurso cambió desde la propuesta. Revisa sus datos actuales.',
  resource_not_found: 'No se encontró uno de los recursos afectados.',
  invalid_selection: 'Selecciona al menos un cambio válido.',
  invalid_proposal_state: 'El estado actual no permite esta decisión.',
  already_applied: 'Uno de los cambios ya figura aplicado.',
  invalid_proposal: 'No se pudo verificar el contenido de la propuesta.',
  verification_pending: 'El cambio se guardó, pero falta confirmar su lectura. Reintenta la verificación.',
  possible_duplicate: 'Hay un recurso con el mismo nombre. Excluye el cambio y revisa el recurso existente.',
  incomplete_review: 'No se pudo mostrar todo el cambio de forma segura. No se aplicó.',
}
export function ActionFields({ operation, payload, names }: { operation: string; payload: unknown; names: Record<string, string> }) {
  const view = describePlanningAction(operation, payload, names)
  return <><h2 className="font-semibold">{view.title}</h2>
    <dl className="space-y-2">{view.fields.map((field, i) => <div key={i} className="grid gap-1 sm:grid-cols-[minmax(8rem,1fr)_2fr]">
      <dt className="text-sm opacity-70">{field.label}</dt><dd className="whitespace-pre-wrap break-words">{field.value}</dd>
    </div>)}</dl>
    {!view.complete && <p role="alert" className="text-sm text-amber-600">No se puede mostrar todo el cambio de forma segura. Exclúyelo o prepara una nueva propuesta.</p>}
  </>
}
export function BatchFields({ payload, result, names, editable, conflicts = [] }: {
  payload: unknown; result: unknown; names: Record<string, string>; editable: boolean; conflicts?: number[]
}) {
  const { items } = readPlanningBatch(payload)
  const state = result as { selected?: number[]; items?: { index: number; status: string; code?: string }[] } | null
  return <ol className="space-y-3">{items.map((item, i) => {
    const view = describePlanningAction(item.operation, item.payload, names)
    const outcome = state?.items?.find(x => x.index === i)
    return <li key={i} className="space-y-3 rounded-xl border p-4">
      <div className="flex items-start gap-3">
        {editable && <input type="checkbox" name="selected" value={i} defaultChecked={view.complete && !conflicts.includes(i)} disabled={!view.complete || conflicts.includes(i)}
          aria-label={'Incluir cambio ' + (i + 1) + ': ' + view.title} className="mt-1" />}
        <span className="text-sm opacity-70">Cambio {i + 1}</span>
      </div>
      {conflicts.includes(i) && <p role="alert" className="text-sm text-amber-600">Posible duplicado existente. Revisa el recurso antes de crear otro.</p>}
      <ActionFields operation={item.operation} payload={item.payload} names={names} />
      {item.dependsOn.length > 0 && <p className="text-sm">Depende de {item.dependsOn.map(d => 'cambio ' + (d + 1)).join(', ')}.</p>}
      {item.bindings?.map(binding => <p key={binding.field} className="text-sm">
        Vincula {binding.field === 'goalId' ? 'el objetivo' : 'el proyecto'} del cambio {binding.from + 1}.
      </p>)}
      {!editable && state?.selected && !state.selected.includes(i) && <p className="text-sm opacity-70">Excluido de la aprobación</p>}
      {outcome && <p role="status" className="text-sm">{statusLabels[outcome.status] ?? (outcome.status === 'skipped' ? 'Omitido' : 'Sin confirmar')}
        {outcome.code && ' · ' + (messages[outcome.code] ?? (outcome.code === 'dependency_unavailable' ? 'Una dependencia no se aplicó.' : 'Requiere revisión.'))}</p>}
    </li>
  })}</ol>
}
