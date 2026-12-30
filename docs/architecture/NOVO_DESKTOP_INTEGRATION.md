# Novo Companion · arquitectura de integración

## 0.2.25 · Ejecución y planificación en Windows

Las órdenes directas y las consultas de planificación usan la misma validación de aplicaciones y un único ejecutor nativo. Las secuencias habladas admiten hasta cuatro pasos. Una pestaña intermedia exige confirmación de su estado mediante UI Automation y una lectura nueva para el paso siguiente. Las invocaciones sin verificación de resultado terminan la secuencia. Las coincidencias ambiguas, la revocación y la cancelación frenan los pasos siguientes. El cursor comprueba que el punto esté sobre la ventana antes de aparecer. Para desplazar se valida una captura local reciente y se envía un evento de rueda al control de destino. La aceptación del evento no demuestra que cambió la posición.

El [lanzador opcional](../../services/openjarvis/LEEME.md) inicia el servicio en 127.0.0.1 y entrega a Companion una credencial efímera. Sólo se aceptan rutas fijas y el cliente local desactiva las redirecciones y los proxies. Cada proveedor usa su propio OrchestratorAgent, cliente y servidor MCP y motor compatible con Ollama. Se autoriza una única lectura del catálogo, dos turnos y una propuesta de hasta seis pasos. La app valida el plan, vuelve a comprobar los permisos y espera aprobación. Una falla local no deriva la solicitud a la web. La autenticación de cuenta sigue en Novo.

La referencia de Skydive se aplica a la interacción visual. La observación sigue limitada a ventanas autorizadas. No hay un flujo de vídeo global, control de teléfonos ni automatización de aplicaciones arbitrarias. No se ha empaquetado un modelo de inferencia.


Actualizado el 28 de diciembre de 2026. Esta es la hoja de ruta del escritorio vinculada al estado del repositorio. El objetivo es llevar las capacidades del Cognitive Twin a Windows, con continuidad entre web, voz, aplicaciones y proyectos, y expresiones propias de Novo.

## Base histórica de la integración

- `main` en `1a24926963ce4ec084315c15d0a80cd5ee82d9c5`, con las mejoras web y MCP de diciembre.
- PR [#40](https://github.com/jeremyencarnacion2000-stack/Novo/pull/40) (dictado local) y [#41](https://github.com/jeremyencarnacion2000-stack/Novo/pull/41) (asistencia de escritorio), acumulados hasta `88dfff0f6a6444d03895db0df79760bec2e37182`. Conflicto de contexto resuelto conservando la zona horaria que exige el agregador actual y la comprobación del permiso de tareas.
- Se conserva el identificador Tauri, la conexión de cuenta, los hooks existentes y las preferencias. La versión de desarrollo parte de 0.2.18. No representa una actualización instalada ni una publicación de producción.

## Decisiones del Companion 0.2.23 para Windows

Se reutilizan System.Speech, [GrammarBuilder.AppendDictation](https://learn.microsoft.com/en-us/dotnet/api/system.speech.recognition.grammarbuilder.appenddictation), [RecognizedAudio.WriteToWaveStream](https://learn.microsoft.com/en-us/dotnet/api/system.speech.recognition.recognizedaudio.writetowavestream), el ejecutor Windows, Whisper, Silero, la salida SAPI/Kokoro y el planificador web que ya tenía el proyecto. No se instala un segundo agente.

- Si se activa la conversación, la gramática opcional admite una petición tras la palabra de inicio. Solo los resultados con suficiente confianza en el nombre pasan al proceso nativo. El audio PCM se limita a 20 segundos, se valida y se vincula a una única solicitud por un máximo de cinco segundos. El frontend recibe una referencia. El decodificador vuelve a exigir el nombre completo antes de procesar la orden.
- Se mantiene la captura local con señal de inicio cuando el sistema solo reconoce el nombre. La repregunta por baja confianza se limita a un turno. El cierre por silencio y la revisión visual conservan prioridad.
- Se añade la comprobación local de recursos, memoria, disponibilidad de micrófono y gramática de Windows, selección de voz y alcance de control. La reproducción y el dictado de prueba son independientes del envío al chat.
- El acceso de manos libres de Codex requiere una preferencia independiente. El cambio de proveedor cancela la espera anterior. No se comparte el historial de Novo con Codex ni se conceden permisos de control por habilitar voz.
- Verificación física pendiente en el equipo objetivo. Probar arranque en frío, dos frases de corrido, una frase con pausa, control de ventana, negación, ruido, interrupción, silencio, borrador manual y revisión de una operación sensible sin aplicarla.

## Decisiones del Companion 0.2.22 para Windows

La referencia de interacción es [Skydive](https://openai.com/index/meet-skydive/) y su ejecución guiada con cursor propio. Revisamos también [detección de turnos](https://platform.openai.com/docs/guides/realtime-vad) para separar captura, respuesta, seguimiento y cancelación. Novo mantiene su sistema local y su diseño, sin copiar la interfaz ni incorporar un ejecutor adicional.

- La conversación continua es una preferencia independiente del dictado manual. La captura local se rearma tras el evento terminal de voz, con un margen de 350 ms. El nombre sigue sirviendo para iniciar una sesión, pero no hace falta repetirlo entre turnos.
- Contexto efímero y acotado: identidad resuelta por el catálogo local, agenda, foco o reproductor; nunca se reutiliza una ventana o una captura antigua como autorización.
- Un máximo de cuatro pasos directamente solicitados y reversibles se prepara con permisos y vuelve a verificar cada resultado. Una operación sensible conserva la revisión visual. La cancelación invalida el turno y solicita la parada del ejecutor nativo.
- Mientras Novo habla o ejecuta, con wake habilitado, la escucha de interrupción es una gramática local limitada a «Novo para», «Novo silencio» y «Novo cancela». No es voz bidireccional de baja latencia; falta medir la detección física bajo eco, ruido y distintas voces.
- Pruebas automatizadas: solicitudes corteses, secuencias, contexto verificado y expiración, retorno a la escucha, silencio, dictado independiente y cancelación de una secuencia pendiente. Debe validarse en Windows real antes de afirmar equivalencia con Skydive.

## Decisiones del Companion 0.2.21 para Windows

La base de esta entrega es la versión 0.2.20 del [PR 53](https://github.com/jeremyencarnacion2000-stack/Novo/pull/53). La isla conserva el cursor propio, el avatar, la captura puntual de una aplicación y la revisión de operaciones delicadas.

Revisamos [OpenUltron en 61d8066](https://github.com/codeWithNitish01/OpenUltron/tree/61d8066942fce01670c6c2f49be9f477aea59512). Su [NOTICE](https://github.com/codeWithNitish01/OpenUltron/blob/61d8066942fce01670c6c2f49be9f477aea59512/NOTICE) identifica a OpenJarvis como proyecto de origen. La adaptación de órdenes rápidas en Novo es una implementación propia en TypeScript. El paquete de Windows no incluye un segundo agente ni los pesos de OpenUltron.

| Función de referencia | Capacidad de Novo | Decisión y prueba de aceptación |
| --- | --- | --- |
| Órdenes inmediatas | El chat y la voz comparten el reloj, la agenda y el reproductor de la isla | Integrado. Probar «pausa la música» sin llamar al modelo y «no pauses la música» sin activar el control |
| Resumen diario | GET de agenda con permisos y dispositivo activo | Integrado para tareas. «Qué tengo hoy» lee hasta tres pendientes. Los eventos de otros calendarios quedan fuera de este resumen |
| Conversación por voz | Detector local, dictado, voz de Windows y borradores | Integrado el turno al decir Novo. El botón del micrófono mantiene la edición. Para el turno siguiente se vuelve a decir el nombre |
| Turnos consecutivos e interrupción | [OpenUltron](https://github.com/codeWithNitish01/OpenUltron/blob/61d8066942fce01670c6c2f49be9f477aea59512/src/ultron/ultron_desktop.py) permite hablar encima de la respuesta | Evaluar con consentimiento, tiempo visible de escucha, altavoces y ruido. Medir falsas órdenes por eco y televisión en español |
| Identificación del hablante | El [filtro de OpenUltron](https://github.com/codeWithNitish01/OpenUltron/blob/61d8066942fce01670c6c2f49be9f477aea59512/src/ultron/voice_id.py) acepta audio cuando falta una puntuación o falla el modelo | Evaluarlo solo como filtro opcional de ruido. Conservar cuenta, dispositivo, permisos y confirmación de operaciones delicadas |
| Pilot y cursor | Windows UI Automation, captura puntual, cursor visual y pasos acotados | Mantener un único ejecutor. Priorizar parada global al intervenir el usuario, validación de resultados y continuidad de ventana. Un clic aceptado por Windows no garantiza que la aplicación cumplió la instrucción |
| Control entre teléfono y PC, cámara y memoria | Novo tiene identidad, Twin y conectores propios | Posponer los nuevos canales de control y la cámara. Requerir emparejamiento revocable, alcance por dispositivo y una señal visible de captura |

## Reparto de responsabilidades

```mermaid
flowchart TD
    U["Usuario: voz o texto"] --> C["Novo Companion"]
    C --> L["Runtime local autorizado"]
    C --> W["API Novo y Cognitive Twin"]
    L --> A["Aplicaciones y ventanas Windows"]
    W --> M["MCP, proyectos y conectores"]
    W --> O["OpenJarvis: inferencia acotada"]
    A --> V["Resultado observado"]
    M --> V
    V --> C
```

Novo mantiene permisos, historial, cuenta, memoria, proyectos y comprobantes. Las decisiones de un modelo son propuestas de trabajo. El ejecutor resuelve el destino por identidad local y comprueba los permisos antes de cada cambio. Un fallo o interrupción devuelve el resultado parcial observado. No se repite una escritura externa de forma automática. El estado visual refleja la ejecución comprobada.

OpenJarvis escucha en loopback del host de Novo en esta candidata. Vercel no puede conectarse al loopback del PC de un usuario. La próxima etapa debe poner el cliente local bajo el dispositivo OAuth de Novo, con una sesión autenticada de duración acotada y un canal saliente. No abrir un puerto de escritorio a Internet ni transferir credenciales de integraciones web al proceso de percepción local.

## Catálogo de repositorios

| Repositorio | Qué usar en Novo | Estado |
| --- | --- | --- |
| [Novo](https://github.com/jeremyencarnacion2000-stack/Novo) | Twin, permisos, identidad, API, historial, proyectos y conectores | Base del producto |
| [Coucou](https://github.com/Louis-CFM/coucou/tree/a7bd575e90253673e7e08370a78f1261eb53ac2f) | Ventanas Tauri, hooks, tray, arrastre y poses existentes | Derivación funcional. Conservar compatibilidad, sustituir gradualmente diseño y comportamiento heredado |
| [OpenJarvis](https://github.com/open-jarvis/OpenJarvis/tree/484de900c7238442d4e049e185de6af679519192) | Agente, motor compatible, MCP, inferencia y herramientas | Integración limitada de lectura del proyecto. Ahora `OrchestratorAgent` de dos turnos, una única herramienta de instantánea autorizada |
| [Freefall](https://github.com/walidboulanouar/freefall/tree/5eacc6ac6225f3ae2a6d122ddeb70dbf8dff1f9d) | Identidad de ventana, lectura de controles y verificación | Adaptación MIT de identidad y filtrado de títulos. Novo añade UI Automation, captura puntual, señalamiento, clic y desplazamiento en ventanas compatibles |
| [Bible Strong Avatar Lab](https://github.com/smontlouis/bible-strong-avatar-lab/tree/ad8b23e1bb40e6148506cc787afa5162321c2e3f) | Geometría y expresiones | Avatar Twin integrado en la isla. Se conservan poses y vestuario compatibles |
| [OpenUltron](https://github.com/codeWithNitish01/OpenUltron/tree/61d8066942fce01670c6c2f49be9f477aea59512) | Órdenes inmediatas y experiencia de conversación | Referencia para el control de la isla por voz. Ver decisiones de 0.2.21 |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) y [Silero VAD](https://github.com/snakers4/silero-vad) | Dictado y detección de voz locales | Recursos fijados por SHA-256. Se conserva el motor que ya está integrado |
| [Vosk](https://github.com/alphacep/vosk-api), [faster-whisper](https://github.com/SYSTRAN/faster-whisper) | Motores de comparación STT ES/EN | Comparación en hardware real. Las métricas históricas aún no justifican cambiar el motor |
| [openWakeWord](https://github.com/dscripka/openWakeWord) | Detector local del nombre Novo | Evaluar pronunciación dominicana y falsos positivos. La candidata incluye un detector opcional basado en System.Speech y requiere aceptación real |
| [Kokoro](https://github.com/hexgrad/kokoro) | TTS natural, reproducción por segmentos | Experimento. Conservar SAPI como alternativa mientras se verifica voz ES, latencia, licencias de pesos y consumo |
| [Playwright](https://github.com/microsoft/playwright) | Acciones verificables dentro del navegador | Usar selectores y APIs de sitio antes de acciones de coordenadas |
| [Ollama](https://github.com/ollama/ollama) | Inferencia local opcional | Ruta loopback en el servicio experimental. No se instala un modelo por defecto |
| [UFO](https://github.com/microsoft/UFO) | Referencia de UI Automation y planificación Windows | Evaluar sus patrones junto con Freefall; mantener un solo ejecutor de escritorio |
| [Pipecat](https://github.com/pipecat-ai/pipecat) | Audio streaming, interrupciones y turnos | Evaluar si mejora latencia y simplifica STT/TTS. Evitar un segundo pipeline siempre activo |
| [Home Assistant](https://github.com/home-assistant/core) | Dispositivos y automatización domótica | Fase posterior, integración por API con permisos explícitos |

Mem0, Leon, Semantic Kernel y Open Interpreter quedan como referencias. Novo ya dispone de memoria, conectores, identidad y política propios. Piper original está archivado; evaluar por separado el [sucesor](https://github.com/OHF-Voice/piper1-gpl) y sus licencias antes de distribuirlo.

## La identidad de Novo

- Paleta esmeralda, crema y grafito verdoso que sigue el lenguaje del Twin en la web. La silueta de hojas y las señales de estado del canvas e iconos se dibujan a partir de geometría propia.
- Escuchar se visualiza con barras laterales sin simular amplitud del micrófono. Pensar y actuar tienen arcos con movimiento distinto. Las tarjetas de resultado muestran la comprobación real de Windows. Se conserva la opción de movimiento reducido.
- El laboratorio Avatar Lab permite editar el carácter propio y comparar su animación con la actual, sin activar otro bucle de animación durante el uso normal. Ejecutar `npm run dev` en `companion/windows` y abrir `/design/twin-avatar.html`. El renderer de producción conserva el canvas y sus interacciones hasta validar captura de movimiento, compatibilidad con ventanas flotantes, redimensionamiento y consumo en el PC objetivo.

## Secuencia para completar el asistente

| Etapa | Entrega | Criterio de aceptación |
| --- | --- | --- |
| 1. Candidata unificada | Recuperar las dos ramas, órdenes de apertura y ajuste de ventana, continuidad del proyecto web con contexto autorizado, nuevo diseño y OpenJarvis con herramienta de lectura | Build, tests, prueba Windows de autorización y ejecución. Sin abrir una app excluida, repetir acciones ni inventar la confirmación |
| 2. Percepción y control | Adaptar UIA de Freefall a un proceso autorizado, identificar controles y verificar su estado. Sólo después, captura voluntaria por aplicación, ocultación y acciones de entrada | Pruebas reales en Notepad, navegador, Explorador y Codex. Destinos caducados, campos protegidos, cambios de foco, DPI y monitores múltiples. Cancelación de usuario interrumpe la ejecución |
| 3. Orquestación local/web | Canal saliente por dispositivo, catálogo de herramientas Novo, planes acotados y recibos con resultados verificables | Un plan puede usar escritorio, proyectos, calendarios y conectores sin mezclar cuentas ni ampliar permisos. Las escrituras siguen usando confirmación, idempotencia y auditoría |
| 4. Voz fluida | Medir detector de Novo, STT español, TTS local, latencia al primer audio y cancelación. Introducir streaming si las medidas lo justifican | Sesiones consentidas en condiciones reales, silencio/ruido, órdenes cortas, frases largas e interrupciones; medir p50/p95, errores, RAM y CPU. No enviar borradores equivocados |
| 5. Identidad y entrega | Evaluar Avatar Lab frente al renderizador actual, elegir uno por superficie, construir actualización, comprobar instalación y rollback | Movimiento reducido, estados y límites visibles, estabilidad en hardware objetivo, recursos y licencias verificados |

### Casos de aceptación funcional

1. «Novo, abre Codex y maximízalo» abre o reutiliza la app autorizada. Si hay varias ventanas, pide elegir. Debe verificar el resultado de cada paso.
2. «Abre VS Code y retoma ClickHome» usa la cuenta Novo y las fuentes autorizadas, incluso sin carpeta local asociada. Si falta evidencia, lo dice. La ejecución de cambios de código corresponde al flujo de trabajo autorizado posterior.
3. «Novo, abre el documento y corrige el título» requiere UI Automation y verificación del documento. Queda abierto hasta la etapa 2 y la aprobación que corresponda.
4. «Novo, organiza mi día y crea la tarea en el calendario» requiere las herramientas reales de Novo y una confirmación de escritura. Queda abierto el flujo compuesto de la etapa 3.

### Alcance y límites

La candidata se ha probado con fixtures y con compilación cruzada del código Windows. No hay evidencia nueva de micrófono real, audio audible, ejecución nativa en el PC de Ángel, calidad de inferencia con un modelo activo ni captura/actuación libre en otras aplicaciones. Las pruebas reales previas conservan su alcance en los informes históricos. No declarar cumplimiento global hasta ejecutar el circuito en el dispositivo de destino.

## Inspección local de controles (candidata)

En Windows, habilitar lectura y control para una app concreta en Configuración → Asistente y en la autorización del dispositivo. Con una ventana abierta, escribir «Inspecciona [aplicación]». Si hay varias ventanas, elegir explícitamente una. El resultado vive sólo en el Companion: hasta 48 controles accesibles, con tiempo y profundidad limitados. No se lee texto de documentos, valores de campos ni contraseñas; los procesos protegidos y los subárboles de otros procesos se rechazan.

El usuario puede enfocar un control, seleccionar una pestaña o botón de opción, o activar/desactivar una casilla binaria. Cada acción se liga a la ventana, época de cuenta, identidad de proceso, ID de UI Automation y estado observado; la selección expira a los 30 segundos y se consume incluso si falla. Se vuelve a inspeccionar antes de actuar y se comprueba el estado posterior. No se envían observaciones al modelo ni se acepta una orden de teclado o shell. UI Automation puede no exponer controles de algunas apps; en ese caso se informa que no se pudo observar.

La prueba física requiere una ventana con controles UIA visibles, incluyendo una casilla y un campo protegido. Confirmar la acción, el cambio de foco, el estado de la casilla, la exclusión de campos privados y los casos de ventana cerrada o permiso revocado. Un resultado del adaptador o un test con fixtures no acredita esa prueba.
