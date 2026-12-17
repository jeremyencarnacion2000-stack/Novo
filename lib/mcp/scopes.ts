// Scopes offered by the Novo MCP OAuth server. Each maps to a specific,
// narrow capability boundary in the executor / MCP tool layer — never one
// catch-all "everything" scope. Keep this list in sync with the tool/resource
// scope checks in app/api/mcp/route.ts.
export const MCP_SCOPE_DESCRIPTIONS: Record<string, string> = {
  'device:connect':     'Vincular este dispositivo con Novo Companion',
  'ai:chat':            'Usar el chat de IA de Novo Companion',
  'device:desktop:read': 'Consultar las aplicaciones y ventanas visibles en este PC desde Novo Companion',
  'device:desktop:control': 'Abrir o cambiar de ventana entre aplicaciones elegidas en este PC',
  'device:activity:read': 'Leer los resúmenes de actividad compartidos desde el dispositivo',
  'tasks:read':         'Leer tus tareas',
  'projects:read':      'Leer tus proyectos de Novo y relacionarlos con repositorios y despliegues',
  'projects:write':     'Crear y modificar proyectos de Novo',
  'goals:read':         'Leer tus objetivos y su progreso',
  'goals:write':        'Crear y modificar objetivos e indicadores',
  'recommendations:read': 'Leer recomendaciones y sus explicaciones',
  'recommendations:update': 'Registrar resultados de recomendaciones',
  'activity:write':    'Registrar actividad asociada a una recomendación',
  'calendar:read':     'Leer bloques de calendario y disponibilidad',
  'tasks:write':        'Crear y modificar tareas',
  'calendar:write':     'Crear eventos en tu calendario',
  'calendar:google:write': 'Sincronizar bloques de Novo con Google Calendar tras confirmación',
  'twin:read':          'Leer tu estado cognitivo actual',
  'twin:write':         'Actualizar métricas del Cognitive Twin',
  'dayplan:execute':    'Generar y ejecutar un plan de día',
  'routines:read':      'Leer tus rutinas',
  'routines:write':     'Crear y modificar rutinas',
  'integrations:read':  'Consultar tus integraciones conectadas y sus datos sincronizados',
  'integrations:write': 'Forzar re-sincronización de plugins',
  'agent:execute':      'Ejecutar el Twin Agent autónomo',
  'device:activity:write': 'Registrar aplicaciones y duración de uso desde el escritorio; no incluye contenido, títulos, rutas ni URLs',
  'device:work-context:read': 'Leer el enfoque de trabajo que compartas con Novo Companion',
  'device:work-context:write': 'Compartir o quitar tu enfoque de trabajo desde Novo Companion',
  'device:work:read': 'Consultar los trabajos delegados al dispositivo y su estado',
  'device:work:execute': 'Realizar trabajos delimitados de proyectos en carpetas elegidas con Novo Companion',
}

export const MCP_SCOPES = Object.keys(MCP_SCOPE_DESCRIPTIONS)

// Optional permissions for a personal token. Each is shown separately at
// issuance and never added to an existing token.
export const MCP_PLANNING_SCOPES = [
  'goals:read', 'goals:write', 'projects:read', 'projects:write',
  'routines:read', 'routines:write', 'calendar:read', 'calendar:write',
  'recommendations:read', 'recommendations:update', 'activity:write', 'calendar:google:write',
] as const

export function isKnownScope(scope: string): boolean {
  return Object.prototype.hasOwnProperty.call(MCP_SCOPE_DESCRIPTIONS, scope)
}
