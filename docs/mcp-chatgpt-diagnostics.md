# Diagnóstico de ChatGPT y Novo MCP

El endpoint canónico es `https://productivitynovo.vercel.app/api/mcp`. La metadata OAuth está en `/.well-known/oauth-protected-resource` y `/.well-known/oauth-authorization-server`.

Después de desplegar cambios en el catálogo, abre la conexión personalizada en ChatGPT, selecciona **Refresh** y comprueba la metadata. Si el cliente conserva una autorización anterior, inicia una nueva autorización para los permisos necesarios. Comienza una conversación nueva después de actualizar. Una conexión publicada puede requerir **Scan Tools** y una nueva revisión en el panel del editor.

Cada herramienta anuncia sus permisos en `_meta.securitySchemes`. Las operaciones verifican los permisos en el servidor. Si faltan, el resultado incluye `mcp/www_authenticate` para que el cliente pueda solicitar autorización. Los permisos existentes no se amplían automáticamente.

`preview_planning_action` valida únicamente el esquema de una operación. No guarda propuestas ni ejecuta escrituras. No comprueba propiedad, conflictos ni servicios externos. Requiere los permisos de la operación. `execute_day_plan` prepara una propuesta de reprogramación que exige `dayplan:execute` y `tasks:write`, y requiere aprobación en Novo.

Para verificar el catálogo con un token autorizado, ejecuta `node scripts/verify-mcp-catalog.mjs` con `NOVO_MCP_ACCESS_TOKEN` configurado en el entorno. El script solo lista herramientas. Nunca compartas el token en un chat o registro.
