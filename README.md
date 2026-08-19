# Fluid — visualizador de audio

Visualizador en tiempo real que corre una simulación de fluidos incompresibles
(Navier–Stokes, método de Jos Stam) en la GPU vía WebGL2. La música inyecta
fuerza y tinta en el fluido.

Está basado en [WebGL-Fluid-Simulation de Pavel Dobryakov](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation),
del que hereda la simulación y el post-procesado. Lo propio es la capa de audio
y cómo la música se traduce en movimiento y color.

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
que se enciende con cada golpe detectado. Debajo hay cuatro grupos de controles:

- **Reacción al audio** — sensibilidad, fuerza del golpe, tamaño de la mancha y
  filamentos.
- **Color** — el selector de paleta y la velocidad a la que se mueve el color.
- **Fluido** — disolución, viscosidad y las dos resoluciones.
- **Post-procesado** — bloom y sunrays, con intensidad, umbral y fuerza.

### Paletas

- **Pavel** — la del proyecto original: un color de saturación plena que va
  rotando por todo el círculo de tonos.
- **Tinta** — una rampa azul → blanco → rojo indexada por la energía del audio.
  Es la que se acerca a la referencia de tinta en agua.

### Recetas

- **Más cerca de la referencia** (tinta que se acumula en capas): paleta
  *Tinta*, bajar *Disolución de tinta* a ≈ 0.4 y subir *Filamentos* a ≈ 45.
- **Más nítido, sin costo extra en la simulación**: subir *Resolución de tinta*
  a 1536 y no tocar nada más.
- **Más glow sin cambiar el color**: subir *Intensidad del bloom* o bajar
  *Umbral del bloom*.
- **Si caen los fps**: apagar *Sunrays* primero — su máscara se calcula a
  resolución de tinta completa y es el pase más caro. Después *Bloom*. Recién
  ahí bajar las iteraciones de presión de 20 a 12, que no tiene fader y es la
  constante `iterations` en el bloque 2 del archivo.

El bloom es lo que produce el brillo del resultado: la tinta se inyecta oscura
a propósito y el post-procesado la vuelve vívida. Si apagás *Bloom* todo se ve
apagado, y eso es esperado — no se arregla subiendo ningún otro fader.

Cambiar cualquiera de las dos resoluciones reconstruye los búferes y por lo
tanto **limpia la pantalla**. Es esperado.

## Para trabajar sobre el código

[`docs/CONTEXT.md`](docs/CONTEXT.md) documenta la arquitectura, por qué está
hecho así, qué se rompe si se toca mal y cuáles son los próximos pasos. Leelo
antes de modificar la simulación — varias constantes que parecen arbitrarias
no lo son.

## Licencia

MIT. Ver [`LICENSE`](LICENSE), que incluye además el aviso de copyright de
WebGL-Fluid-Simulation de Pavel Dobryakov (MIT, © 2017), de donde vienen el
solver de fluidos y los shaders de bloom y sunrays.
