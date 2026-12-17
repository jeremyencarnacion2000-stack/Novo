# Planificación mediante MCP

## Alcance y causas

El servidor ya ofrecía lecturas de objetivos y recomendaciones, pero los permisos correspondientes no estaban disponibles de forma coherente en las conexiones y los tokens personales. Los cambios de rutina, la programación horaria y la gestión de proyectos tampoco estaban expuestos como operaciones MCP. Las escrituras antiguas se ejecutaban directamente y las vistas podían conservar datos en caché.

La integración conserva el Cognitive Twin y los modelos existentes. La tarea, la rutina y el evento siguen siendo entidades independientes. Una rutina completa se administra mediante sus días y ejercicios.

## Herramientas

| Área | Herramientas | Permisos |
| --- | --- | --- |
| Rutinas | `read_routines`, `read_routine_details`, `create_routine`, `update_routine`, `archive_routine`, `set_routine_active` | `routines:read` o `routines:write` |
| Días y ejercicios | `create_routine_day`, `update_routine_day`, `reorder_routine_days`, `create_routine_exercise`, `update_routine_exercise`, `remove_routine_exercise`, `record_routine_session` | `routines:write` |
| Tareas | `read_tasks`, `get_pending_tasks`, `create_scheduled_task`, `update_scheduled_task`, `archive_task`, `reschedule_tasks` | `tasks:read` o `tasks:write` |
| Objetivos | `read_objectives`, `create_goal`, `update_goal`, `archive_goal` | `goals:read` o `goals:write` |
| Proyectos | `read_projects`, `create_project`, `update_project`, `archive_project` | `projects:read` o `projects:write` |
| Calendario | `read_calendar_blocks`, `create_calendar_block`, `update_calendar_block`, `cancel_calendar_block`, `sync_calendar_block` | `calendar:read`, `calendar:write` o `calendar:google:write` según operación |
| Planificación | `read_planning_schedule`, `preview_weekly_plan`, `preview_planning_period` | `tasks:read`, `routines:read`, `calendar:read`; `twin:read` si se solicitan preferencias |
| Twin | `read_twin_planning_context`, `read_recommendations`, `read_recommendation_history`, `record_recommendation_outcome` | `twin:read`, `recommendations:read` o `recommendations:update` y `activity:write` para registrar resultados |
| Estado | `get_planning_action_status` | Permiso de la operación original y mismo cliente |

Los nombres anteriores `create_task`, `update_task`, `start_task`, `complete_task`, `update_checklist_item`, `record_recommendation_outcome` y `trigger_plugin_sync` siguen registrados. Las escrituras ahora devuelven una propuesta pendiente con su URL de revisión. Los clientes que esperaban una modificación inmediata deben consultar el estado de la propuesta. La sincronización de plugins requiere `integrations:write`.

## Consentimiento y ejecución

Cada escritura requiere una clave UUID de idempotencia. Reutilizarla con el mismo contenido devuelve la misma propuesta. Reutilizarla con otro contenido se rechaza. El propietario revisa y aprueba en `/settings/mcp/actions`. La propuesta caduca a los 30 minutos. El servidor valida el contenido almacenado, comprueba la propiedad de los recursos y vuelve a comprobar la credencial y sus permisos al aprobar. Las operaciones locales se auditan y ejecutan en una transacción. Las reversiones comprueban que los recursos no hayan cambiado desde la operación.

Los bloques de calendario solo se envían a Google mediante una propuesta separada y con la conexión Google autorizada. Un resultado incierto puede reintentarse con el mismo identificador de evento. Para otras integraciones, un resultado incierto requiere comprobar el proveedor antes de preparar otra sincronización. Las operaciones externas no tienen reversión automática.

## Planificación y límites

En `/planning` se pueden indicar intervalos disponibles, reserva diaria y la zona horaria del dispositivo. Las vistas previas consideran tareas, rutinas, bloques locales y, si se solicita, Google Calendar. Si Google no está disponible o se alcanza el límite de consulta, el resultado lo indica. Los intervalos de trabajo preferidos del perfil Twin se usan como criterio de ordenación cuando se habilita esa opción. Las restricciones de texto requieren revisión humana. La duración habitual del perfil se informa como contexto y no sustituye una estimación ausente.

La planificación propone bloques sin escribirlos. Respeta dependencias conocidas y muestra tareas sin duración o dependencias pendientes. La detección de rutinas redundantes es heurística y requiere revisión. Las sugerencias no garantizan compatibilidad semántica entre objetivos deportivos, académicos o financieros. Una reserva diaria protege tiempo libre y las sobreposiciones se muestran para revisión. Las recurrencias conservan la hora local y la fecha de anclaje mensual. Una tarea recurrente genera la siguiente instancia al completarse.

La interfaz actualiza tareas, rutinas y calendario al recuperar el foco y periódicamente mientras está visible. El historial de propuestas y sus resultados está disponible en Ajustes. La página de calendario muestra los bloques horarios de tareas y rutinas.

## Reconexión

En el cliente OAuth, vuelve a conectar Novo solicitando únicamente los permisos necesarios y aprueba el nuevo consentimiento. Una conexión existente no adquiere permisos por sí sola. Para un token personal, crea uno nuevo en Ajustes → Acceso de agentes y selecciona explícitamente los permisos. Revoca el anterior cuando el nuevo funcione. Nunca compartas el token en el chat. Si el cliente no solicita los scopes, revisa su configuración y el registro de consentimiento.

## Migración y verificación

La migración `20261216090000_mcp_planning_and_proposals` agrega columnas, índices y la tabla de propuestas. No elimina ni transforma las tareas o rutinas existentes. No se ha aplicado a producción ni a la cuenta del usuario. Antes de desplegar, revisar el SQL, respaldar la base y ejecutar las pruebas con PostgreSQL aislado. Después se puede aplicar mediante el procedimiento habitual de `prisma migrate deploy` y generar el cliente Prisma.

Las pruebas unitarias cubren contratos, permisos, propiedad, idempotencia, reversión, recurrencia, conflictos y sincronización con dobles. Las pruebas de protocolo usan el SDK MCP real con transporte en memoria. `npm run test:mcp:planning:e2e` exige una base PostgreSQL desechable certificada mediante `DATABASE_URL_TEST`, `DATABASE_URL`, `NOVO_ISOLATED_E2E=true` y un marcador de identidad de prueba. La base de prueba debe tener las migraciones aplicadas. La prueba crea cuentas sintéticas y elimina únicamente esas cuentas al finalizar. No ejecutarla contra producción.

En la revisión del 16 de diciembre de 2026, la comprobación de aislamiento llegó a la prueba de conexión y esta falló. No se ejecutó la prueba de persistencia. Hay que restablecer el acceso a la base de prueba y repetir la comprobación antes de aplicar la migración allí.

En una copia aislada del código pasaron 56 pruebas en 20 suites, incluidas solicitudes HTTP MCP con autenticación y almacenamiento simulados, el transporte MCP en memoria, el escenario sintético de Jiu-Jitsu y las pruebas de rutas existentes. También pasaron la validación del esquema Prisma y el chequeo TypeScript focalizado de los archivos afectados. No se verificaron una sesión real de ChatGPT, Google Calendar ni la interfaz autenticada en navegador. El chequeo TypeScript de todo el repositorio agotó la memoria disponible.

El escenario de Jiu-Jitsu de las pruebas es sintético. No se han leído ni modificado las 26 tareas y tres rutinas reales mencionadas. La validación con una cuenta real de ChatGPT y con Google Calendar requiere conexiones autorizadas y un entorno de prueba disponible.
