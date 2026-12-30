# Novo Companion para Windows

Versión de Windows **0.2.26**.

## Voz local

En Configuración → Asistente, selecciona **Local** y **Español** para dictar siempre en español. En automático, las frases de hasta ocho segundos dan prioridad al español si es el idioma de la interfaz. **Verificar voz** informa del modelo disponible. **Probar micrófono** avisa si la señal es débil, nula o se satura. La prueba nunca ejecuta acciones.

El instalador incluye Whisper Base y reserva Tiny para equipos con menos de 1132 MiB disponibles. Se mantiene el mínimo de 912 MiB. La entrada local filtra el ruido por bandas antes de Silero, conserva los extremos de la frase e intenta una sola recuperación con el audio original cuando procede. Las dos pasadas mantienen la validación de confianza. El audio local no se reenvía a la nube.

Para usar un modelo mayor, pulsa **Verificar voz → Activar Whisper Small**. La primera descarga, desde Hugging Face, ocupa 190 MB. Se comprueba su tamaño y SHA-256 antes de activarlo y de usarlo. Small requiere 1664 MiB disponibles y puede ser más lento en CPU. Si la memoria baja se elige Base o Tiny. **Volver al modelo incluido** desactiva Small y conserva la copia local. El modelo usa la misma licencia de Whisper indicada en VOICE-LICENSES.txt.

La conversación manos libres y el botón de dictado siguen separados. Las peticiones breves en español usan una lista fija de nombres de aplicaciones y términos del escritorio como contexto. La lista no contiene instrucciones ni la palabra de activación. El dictado manual y el segundo intento no usan esa lista. Si tu equipo solo detecta la palabra de activación, di «Novo», espera el tono y habla. La detección de la palabra depende del reconocedor de Windows instalado.

## Control de escritorio

Desde Cuenta Novo, prueba «Abre Editor, maximízalo y señala el botón Buscar», «Ahora pulsa Buscar» y «Baja en Chrome». Sustituye Editor por el nombre de una app autorizada que muestre ese control. «Escribe en Nombre de Editor el texto Ana» prepara una sustitución para revisión. El dictado mediante el botón de micrófono sigue creando borradores. Usa **Detener** o, con activación por voz habilitada, «Novo cancela» para interrumpir las operaciones pendientes. Las acciones ya entregadas a Windows no se deshacen.

«Organiza mi escritorio para estudiar» ofrece propuestas de Novo web o de los [planificadores locales opcionales](../../services/openjarvis/LEEME.md). El plan requiere revisión. Las órdenes directas no requieren instalar los planificadores.

Al iniciar un bloque aparece la cuenta atrás. La flecha superior lo minimiza. El aro de la cápsula pausa o reanuda el reloj y el tiempo abre la vista completa. Para volver a tus tareas, pulsa Agenda. Las órdenes de voz mantienen la conversación abierta y muestran el reloj al minimizar.

[Instalador anterior de la versión 0.2.15](https://github.com/jeremyencarnacion2000-stack/Novo/releases/download/companion-v0.2.15/Novo-Companion-Windows-0.2.15-setup.exe) · [Alternativa MSI](https://github.com/jeremyencarnacion2000-stack/Novo/releases/download/companion-v0.2.15/Novo-Companion-Windows-0.2.15.msi)

## Novedades de 0.2.23

1. En Configuración → Asistente → Voz y privacidad, selecciona la entrada local y comprueba el equipo con **Verificar voz**. **Probar micrófono** muestra una transcripción local y **Escuchar voz** lee una frase de prueba. Ninguna prueba envía frases al chat ni ejecuta acciones.
2. Al activar **Conversación continua al decir «Novo»** se habilita también la activación por nombre. En Windows con gramática de dictado compatible, prueba «Novo, abre Bloc de notas» de corrido. Si solo está disponible la activación simple, espera el tono después del nombre. En el chat de Cuenta Novo también puedes pulsar Conversar. El botón de micrófono sigue preparando un borrador editable.
3. Espera a que Novo termine y di «Ahora maximízalo». Para detenerlo, di «Eso es todo» en tu turno o pulsa Finalizar. Cuando la activación por nombre está habilitada se mantienen las vías de interrupción «Novo silencio» y «Novo cancela» durante la respuesta. No es audio simultáneo de voz libre.
4. Usa «Organiza mi escritorio para estudiar» para solicitar un plan. La isla explica qué datos necesitará y espera tu autorización antes de consultar a la IA. Las acciones sensibles siguen exigiendo revisión. Los controles de una aplicación deben estar visibles, ser identificables y tener permisos suficientes.
5. Si seleccionas ChatGPT Codex, activa **Permitir enviar por voz a Codex** solo si deseas enviarle transcripciones de manos libres. Ese permiso comienza desactivado. Codex mantiene una sesión independiente. Las operaciones de Windows, las herramientas del Twin y la agenda siguen en Cuenta Novo.

La gramática de Windows entrega el audio de la petición al mismo motor local de Whisper y Silero. Una discrepancia de reconocimiento no inicia una acción. Si una frase resulta dudosa en una sesión continua, Novo pide repetirla una vez. El resultado en un micrófono real depende del idioma instalado, la acústica, el hardware y el modelo local.

## Novedades de 0.2.22

- Conversación continua opcional en Configuración → Asistente → Voz y privacidad. Activa diciendo «Novo», o pulsa Conversar. Cada turno reconocido se envía automáticamente; tras terminar la respuesta hablada, escucha el siguiente turno. La captura de seguimiento espera hasta ocho segundos de silencio inicial. El botón con el micrófono conserva el dictado editable, sin envío automático.
- Comprende solicitudes como «¿Puedes abrir Bloc de notas?», «Ahora maximízala», «¿Qué tengo hoy?», «¿Y mañana?» y «¿Cuánto queda?» según el contexto verificado. Las referencias caducan tras 90 segundos y la secuencia explícita admite hasta cuatro pasos reversibles.
- Finaliza con «Eso es todo», con el botón Finalizar o Escape en la isla. Con la activación por voz habilitada, durante la respuesta o una tarea puedes intentar «Novo silencio»; la gramática de interrupción nunca ejecuta comandos. No hay conversación simultánea de voz libre.
- Se mantienen los permisos de apps, el cursor propio, los controles de accesibilidad y las confirmaciones de operaciones sensibles. Las secuencias se detienen si no pueden confirmar un paso. No se habilitan acciones del sistema sin permisos ni se cambia el filtrado de confianza de Whisper.
- La efectividad del micrófono y del reconocimiento de la interrupción depende de los recursos, altavoces y ruido del PC. La validación automatizada cubre los turnos, no sustituye una prueba acústica en el equipo.

## Novedades de 0.2.15

- Permite volver a vincular este PC cuando Novo conserva su registro y la credencial local ya no está disponible. Antes de iniciar el navegador, confirma expresamente la sustitución del acceso anterior y la pausa de sus trabajos.
- Distingue rechazos de autorización, intentos terminados y fallos del guardado protegido. Un rechazo definitivo no se reintenta hasta convertirse en un aviso engañoso de Windows.
- Conserva ajustes, carpetas, hooks, Codex y voz local de 0.2.14. La corrección del servidor mantiene la validación de sesión, propietario, grant y permisos.

## Novedades de 0.2.14

- Consulta tus tareas y el estado disponible del Twin desde el chat. Crear una tarea prepara una propuesta: sólo se guarda después de aprobarla visualmente en el Companion.
- Controla las apps elegidas en Configuración → Asistente: abrir, enfocar, minimizar, maximizar y restaurar. Vuelve a conectar la cuenta para autorizar los nuevos permisos; las rutas y títulos de ventanas permanecen en el PC.
- Lee y detén respuestas de Novo y Codex con voces Microsoft de Windows. La lectura automática se activa de forma opcional en Asistente → Voz y privacidad; abrir el historial permanece en silencio.
- La selección automática busca una voz local española. Si falta, instala una desde Configuración de Windows → Hora e idioma → Voz, o elige otra voz disponible. El instalador no incluye ni distribuye paquetes de voz de Microsoft.
- Cambiar cuenta o conversación, iniciar dictado, salir del chat o bloquear Windows detiene la lectura. Las confirmaciones de escritura continúan siendo visuales.
- El dictado sigue siendo manual y revisable, con permiso independiente para el servicio que procesa audio. Activación «Novo» y reconocimiento local Whisper/Silero siguen pendientes de implementación y medición física.

## Novedades de 0.2.13

- Permite elegir Cuenta Novo o ChatGPT / Codex como fuente de respuesta en la configuración del chat activo.
- Codex usa la sesión local del plan ChatGPT, con historial temporal separado y cancelación al cambiar de fuente. Requiere un Codex CLI compatible y una sesión válida; no transfiere automáticamente el historial ni los archivos de la cuenta Novo.
- Comprueba el tipo de cuenta mediante el protocolo de Codex y conserva el aislamiento del proceso y los límites de respuesta.
- Corrige el formato de los permisos que rechazaba Codex CLI. El chat del plan responde sin cargar instrucciones de proyectos ni habilitar herramientas locales; no requiere lectura general del disco. Las acciones del Twin siguen en Cuenta Novo y el trabajo de código conserva sus comprobaciones de aislamiento.
- Aísla los procesos de Codex de las herramientas, conexiones y secretos del proceso que los abre, conservando el login local protegido.
- Incluye las correcciones de protocolo verificadas en Windows y mantiene los hooks, preferencias, carpetas autorizadas y cuenta existentes.

## Novedades de 0.2.10

- Unifica la cuenta, el asistente, las conexiones, las carpetas autorizadas y la actividad delegada bajo la identidad de Novo.
- Comparte el mismo estado de seguimiento entre el Companion, el chat y la actividad web. Los trabajos distinguen seguimiento de permiso de ejecución, muestran los resultados y requieren aprobación para guardar cambios internos.
- Presenta los archivos y comprobaciones de una propuesta con su referencia local. El parche permanece en el PC autorizado y los archivos originales no se modifican.
- Añade dictado de voz de activación manual al chat abierto del Companion: revisas el texto antes de enviarlo y no se crea una conversación nueva.
- Sincroniza con el Twin solo un resumen breve y depurado de la tarea y el resultado de Codex; no envía historial completo, rutas, código ni salidas de herramientas.

## Conectar

Abre el compañero y entra en Configuración → Cuenta. Conecta tu cuenta de Novo mediante el navegador o un token con acceso al compañero y al chat. Los tokens antiguos necesitan reautorizar los permisos nuevos para consultar proyectos.

La configuración única reúne Cuenta y privacidad, Asistente, Conexiones y Escritorio. Las carpetas se eligen en Asistente; las consultas leen solo las fuentes autorizadas. Los proyectos locales, GitHub y Vercel se relacionan por identificadores verificables; el nombre por sí solo es una coincidencia probable. La captura de actividad es opcional.

## Desarrollo

Requisitos: Node.js, Rust, herramientas de compilación de Windows y WebView2. Ejecuta desde esta carpeta:

```powershell
npm ci
npm run build
npm test
node scripts/voice-resources.mjs
npm run pack
```

Los instaladores se generan en `release/`. No se guardan en Git: se publican como archivos de GitHub Releases. Credenciales, preferencias, carpetas personales y archivos compilados quedan fuera del repositorio.

El dictado del Companion 0.2.16 usa whisper.cpp y Silero locales. Descarga recursos fijados por versión y SHA-256; la captura de dictado empieza al pulsar el micrófono, el texto queda en el borrador para revisión y el envío sigue siendo manual. La nube requiere consentimiento separado. Esta candidata también recupera el detector local opcional del nombre «Novo», que abre el borrador. La aceptación física de activación, precisión, memoria, latencia y falsos positivos sigue pendiente.

## Integración de escritorio

La rama de integración reúne las mejoras pendientes de voz y control con el Novo web actual. Acepta órdenes acotadas de apertura y ajuste de una misma ventana (por ejemplo, «Abre Codex y maximízalo») y consultas de proyectos de Novo sin exigir una carpeta local cuando la cuenta autoriza la lectura. El control conserva la verificación nativa de permisos incluso si el catálogo de modelos falla.

La identidad y el mapa de repositorios se documentan en [Novo Desktop Integration](../../docs/architecture/NOVO_DESKTOP_INTEGRATION.md). El renderizador MIT de Avatar Lab usa ahora el personaje propio de Novo en la isla y el escritorio. Las animaciones especiales de vestuario, carga de archivos y el Canvas de respaldo se conservan. La galería `/design/twin-avatar.html` también permite revisar sus estados sin acceso a cuenta ni dispositivos.

### Prueba de Novo Companion 0.2.21

- Pasa el puntero sobre la isla compacta y abre el resumen de foco. El botón de temporizador también abre la agenda. Elige una tarea o inicia un bloque libre. Pausa o reanuda el bloque. Agotar el tiempo nunca marca la tarea como hecha.
- Hoy incluye tareas atrasadas y en curso. 7 días llega hasta el sexto día siguiente. Foco incluye las tareas sin fecha. Se muestran hasta 250 pendientes. Añadir y marcar Hecha actualizan la cuenta conectada. El reloj queda en el equipo.
- Actividad muestra hasta 1000 tareas hechas, por fecha de última actualización en 91 días. Ver GitHub usa las contribuciones reales si está conectado. La batería y los controles de reproducción dependen de lo que Windows exponga localmente.

En la laptop de destino instala el paquete Windows correspondiente al commit de la versión, conecta tu cuenta y habilita lectura/control únicamente en las apps que quieras usar.

- En Configuración → Asistente, elige dictado local en español y activa «Novo». Di «Novo», espera el tono y dicta. El indicador confirma cuándo se abrió el micrófono. Con la cuenta conectada, una frase reconocida se envía al terminar de hablar y se lee la respuesta en voz alta. El botón del micrófono conserva el dictado manual y permite editar antes de enviar. Si falla, vuelve a decir «Novo» sin cerrar el chat. La escucha se suspende al escribir, durante una respuesta hablada o mientras hay una decisión pendiente.
- «Abre Bloc de notas y maximízalo».
- «Pulsa Guardar en Editor», «Selecciona Inicio en Editor» y «Escribe "Hola" en Asunto de Editor» requieren una aplicación autorizada con esos nombres accesibles. Solo un destino inequívoco se propone directamente. Los controles reconocidos de navegación y visualización, como Atrás o Ajustar texto, se aplican directamente. Para cambios delicados o controles de efecto incierto, verifica la acción y confirma una vez. Cancelar o pulsar Esc descarta la propuesta.
- «Inspecciona Bloc de notas»: los controles compatibles de UI Automation permiten enfocar, seleccionar, alternar, activar y reemplazar texto no protegido. No se envían teclas globales ni se leen contraseñas.
- «Activa el Wi-Fi» o «Desactiva el Wi-Fi» busca el interruptor en la ventana abierta de Configuración de Windows, si está autorizada y accesible. El cambio requiere confirmación. Si ya tiene el estado deseado o no se puede verificar, no se ejecuta. No se consultan claves ni se elige una red.
- «Captura Bloc de notas»: una imagen PNG de la ventana seleccionada en memoria, nunca del monitor completo. Si la geometría es compatible, selecciona un punto y pulsa «Señalar» para ver el cursor verde de Novo sin desplazar el puntero de Windows. «Confirmar clic», «Subir» y «Bajar» consumen la captura. El marcador visual se desvanece y no bloquea los clics. El permiso vence a los 60 segundos. Se rechaza si la ventana/captura cambió, está cubierta o el control no es compatible con el DPI requerido.
- «Enviar captura a IA y analizar»: autorización separada para compartir esa única imagen con Novo web y Gemini; el servidor requiere el permiso de lectura, control y chat. No se guarda en la conversación. Requiere proveedor visual configurado y disponible.
- «Planifica: abre Bloc de notas; abre Calculadora; enfoca Bloc de notas» muestra pasos explícitos. «Planifica organizar mis aplicaciones para trabajar» permite solicitar al proveedor de IA de Novo una propuesta usando los nombres de hasta 128 apps autorizadas. El plan debe aprobarse antes de ejecutarse. Límite: seis pasos de apertura, ajuste e inspección de ventanas, con una posible consulta final de proyecto de Novo. No ejecuta scripts, automatización arbitraria ni acciones externas sin revisión.

El avatar y recursos de voz se incluyen en el paquete; no se requiere el código fuente en la laptop de destino. La prueba con voz, las capturas WGC, el clic y los proveedores UI Automation reales deben confirmarse en Windows sobre las apps instaladas. Las comprobaciones automatizadas no prueban todos los proveedores de accesibilidad, versiones de Windows o controladores gráficos.

## Estado de las comprobaciones

El seguimiento actualiza Twin y el contexto del proyecto desde fuentes autorizadas y resultados verificados. No lee el historial completo de Codex. La actualización en segundo plano requiere configurar el secreto `NOVO_PROJECT_REFRESH_SECRET` en GitHub Actions para que el flujo llame al endpoint protegido de Vercel.

Para compartir contexto de Codex, confía sus hooks desde Codex con `/hooks` y empieza una sesión nueva. El Companion conserva solo el nombre breve del proyecto y el resumen depurado de la tarea/resultado; la lectura completa del historial sigue pendiente.

## Licencias

Derivado de [Coucou](https://github.com/Louis-CFM/coucou), revisión `a7bd575e90253673e7e08370a78f1261eb53ac2f`, bajo licencia MIT. Se conserva el nombre del relé `coucou-hook.exe` por compatibilidad. Consulta `THIRD-PARTY-LICENSE.txt` para los avisos completos y la licencia de Manrope.

#### Órdenes rápidas en el chat de Cuenta Novo

Con una cuenta conectada puedes decir «Novo», esperar la señal y preguntar «¿Qué tengo hoy?», «¿Qué sigue en mi agenda?» o «¿Cuánta batería queda?». Prueba «Inicia un bloque de foco de 25 minutos», «Pausa el foco», «Reanuda el foco», «Pausa la música» y «Siguiente canción». Las frases reconocidas usan el mismo reloj de la isla y el reproductor activo de Windows. Las consultas de agenda leen las tareas de la cuenta. Estas órdenes no necesitan generar una respuesta con un modelo.
