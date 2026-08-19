# Fluid — visualizador de audio

Visualizador en tiempo real que corre una simulación de fluidos incompresibles
(Navier–Stokes, método de Jos Stam) en la GPU vía WebGL2. La música inyecta
fuerza y tinta en el fluido.

La referencia visual es la fotografía macro de tinta en agua: azul y rojo sobre
negro, filamentos finos, saturación alta.

## Cómo se usa

Doble clic en `fluid-visualizer.html`. Nada más: sin build, sin dependencias,
sin conexión a internet.

El lienzo nunca queda quieto — sin audio entra en modo reposo y emite manchas
suaves por su cuenta.

## Requisitos

Un navegador con **WebGL2** y la extensión **`EXT_color_buffer_float`** (hace
falta para renderizar a texturas de punto flotante). Chrome, Edge o Firefox
actualizados sirven. Si algo falta, la página lo dice en pantalla en vez de
abrir en negro.

## Fuentes de audio

Se eligen desde el panel, arriba a la izquierda:

| Fuente | Notas |
|---|---|
| **Micrófono** | Pide permiso del navegador. Sin cancelación de eco ni control automático de ganancia, para no aplastar la dinámica. |
| **Pestaña** | Abre el diálogo de compartir pantalla. Hay que elegir una pestaña y **marcar "Compartir audio de la pestaña"** — si no, llega sin audio y te avisa. |
| **Archivo** | Lo más confiable. Reproduce en loop y habilita pausa y reinicio. |

## Controles

- **Arrastrar sobre el lienzo** — inyecta tinta y empuje con el puntero.
- **`H`** — oculta y muestra el panel.
- **Clic en el encabezado "Fluid"** — pliega el panel dejando la barra visible.
- **Limpiar** — vacía tinta y velocidad.
- **Valores base** — restaura todos los faders de fábrica.

## Ajustes

El panel muestra el nivel de graves, medios, agudos y nivel general, más un LED
que se enciende con cada golpe detectado. Los faders se dividen en dos grupos:
la **reacción al audio** (sensibilidad, fuerza del golpe, tamaño de la mancha,
filamentos, movimiento del color) y el **fluido** (disolución, viscosidad y las
dos resoluciones).

Tres recetas que valen la pena:

- **Más cerca de la referencia** (tinta que se acumula en capas): bajar
  *Disolución de tinta* a ≈ 0.4 y subir *Filamentos* a ≈ 45.
- **Más nítido, sin costo extra**: subir *Resolución de tinta* a 1536 y no
  tocar nada más. La parte cara de la simulación no depende de este valor.
- **Si caen los fps**: bajar las iteraciones de presión de 20 a 12 antes que
  tocar la resolución de simulación. Esto todavía no tiene fader — es la
  constante `iterations` en el bloque 2 del archivo.

Cambiar cualquiera de las dos resoluciones reconstruye los búferes y por lo
tanto **limpia la pantalla**. Es esperado.

## Para trabajar sobre el código

[`docs/CONTEXT.md`](docs/CONTEXT.md) documenta la arquitectura, por qué está
hecho así, qué se rompe si se toca mal y cuáles son los próximos pasos. Leelo
antes de modificar la simulación — varias constantes que parecen arbitrarias
no lo son.

## Licencia

MIT. Ver [`LICENSE`](LICENSE).
