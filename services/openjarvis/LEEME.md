# Novo Companion 0.2.25 · Planificación local en Windows

El instalador de Novo ya incluye las acciones directas de voz y teclado, el cursor y el control de ventanas. Este complemento es opcional y permite generar propuestas con OpenJarvis y OpenUltron. Ambos utilizan un modelo de Ollama en tu equipo. La cuenta y los permisos de Novo siguen siendo necesarios.

## Primera vez

1. Instala Novo Companion 0.2.25. En Windows necesitas [Python 3.12 con el lanzador py](https://www.python.org/downloads/windows/), [Git](https://git-scm.com/download/win) y [Ollama](https://ollama.com/download/windows) con un modelo local que admita herramientas. El complemento no descarga modelos.
2. Cierra Novo desde la bandeja. Abre Ollama y descomprime el paquete. Ejecuta **Iniciar-Novo.cmd**. Se inicia una consola y se abre Novo. La primera vez se descargan los repositorios y las dependencias de Python en la carpeta de tu usuario. No necesitas permisos de administrador.
3. En **Cuenta Novo**, habilita el control de escritorio para las aplicaciones que quieras utilizar. Para señalar, escribir o desplazar necesitas también lectura. Prueba «Organiza mi escritorio para estudiar». Elige OpenJarvis u OpenUltron. Lee la propuesta y usa **Ejecutar secuencia** si te sirve.

Para volver a usar los agentes locales, abre Novo con el mismo archivo. Mantén la consola abierta. Sal de Novo desde la bandeja para terminar. Abrir Novo desde el acceso directo normal mantiene las órdenes directas y la opción de planificación web.

## Si algo falla

- Si usaste otra carpeta de instalación, ejecuta `Iniciar-Novo.cmd --companion "D:\\Apps\\Novo Companion\\novo-companion.exe"` con la ruta real.
- El lanzador elige el primer modelo local con soporte para herramientas que informa Ollama. Para elegir otro, usa `Iniciar-Novo.cmd --model nombre:etiqueta` con su nombre exacto. Debe poder consultar una herramienta y devolver JSON. Si tarda demasiado o falla, no se ejecutan pasos ni se reenvía la petición a otro modelo.
- La preparación requiere conexión a GitHub y al índice de paquetes de Python. Los modelos y el código de los agentes pueden requerir mucho espacio y memoria. En equipos de 4 GB conviene empezar con las órdenes directas.
- Si el puerto 8764 está ocupado, cierra la consola anterior. No expongas el puerto a la red. El complemento no modifica el cortafuegos ni crea servicios de inicio automático.

## Qué se comparte

Cada propuesta local utiliza tu solicitud y un catálogo de hasta 128 nombres de aplicaciones autorizadas con sus permisos. Los agentes reciben una herramienta MCP de solo lectura. Novo valida los identificadores y los pasos y muestra el plan antes de actuar. El complemento no les da acceso al mouse, la terminal, las capturas, las contraseñas o los archivos. **Novo web** es una opción aparte que envía el objetivo y el catálogo a la infraestructura de Novo.

## Componentes

- [OpenJarvis](https://github.com/open-jarvis/OpenJarvis/tree/484de900c7238442d4e049e185de6af679519192)
- [OpenUltron](https://github.com/codeWithNitish01/OpenUltron/tree/61d8066942fce01670c6c2f49be9f477aea59512)

El lanzador comprueba las revisiones fijadas. Conserva las licencias y avisos de ambos proyectos. Para retirar la instalación auxiliar, cierra Novo y la consola y borra únicamente la carpeta `%LOCALAPPDATA%\\Novo\\planners-025`.
