# Muestras de prueba de voz

Primeros 2,85 s, 3,50 s y 2,435 s de las demostraciones sintéticas públicas de Piper, convertidas con FFmpeg a PCM mono de 16 kHz, 16 bits con signo, little endian. Solo se emplean para pruebas, sin micrófono, cuenta ni ejecución de órdenes.

- [mx.pcm · Ald, México](https://github.com/rhasspy/piper-samples/tree/5262f5ae7fb3da486ea792ab0783840f06ef938b/samples/es/es_MX/ald/medium) procede de speaker_0.mp3. Corpus bajo Unlicense.
- [es.pcm · DaveFX, España](https://github.com/rhasspy/piper-samples/tree/5262f5ae7fb3da486ea792ab0783840f06ef938b/samples/es/es_ES/davefx/medium) procede de speaker_0.mp3. Corpus CC0.
- [cf.pcm · CarlFM, España](https://github.com/rhasspy/piper-samples/tree/5262f5ae7fb3da486ea792ab0783840f06ef938b/samples/es/es_ES/carlfm/medium) procede de speaker_0.mp3. Corpus de dominio público.

Fragmento de «Arcoíris» de Wikipedia en español, [historial y autores](https://es.wikipedia.org/w/index.php?title=Arco%C3%ADris&action=history). Se conserva la atribución bajo [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Estas tres muestras de prueba se distribuyen bajo la misma licencia.

En el entorno de pruebas Windows x64, commands.py utiliza la dependencia espeakng-loader de la voz neuronal de Novo para crear cinco órdenes sintéticas en español. La biblioteca se comprueba con SHA-256 y solo se extrae en la caché de pruebas. El instalador no incorpora estas muestras ni la biblioteca. Los registros distinguen el resultado bruto, el filtro de confianza y la coincidencia normalizada. La simulación no evalúa la activación física, la voz del usuario ni la ejecución de las órdenes.
