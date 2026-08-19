# Fluid — visualizador de audio (contexto del proyecto)

Documento de traspaso para un agente que continúe el trabajo. Describe **qué existe hoy**, **por qué está hecho así** y **dónde tocar** para cada cambio típico.

---

## 1. Qué es

Visualizador de audio en tiempo real que corre una simulación de fluidos incompresibles (Navier–Stokes, método de Jos Stam / *Stable Fluids*) en la GPU vía WebGL2. La música inyecta fuerza y tinta en el fluido.

Está basado en [WebGL-Fluid-Simulation de Pavel Dobryakov](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) y comparte su simulación, sus defaults de fluido y su pipeline de post-procesado. Lo propio es la capa de audio y el mapeo artístico.

Referencia visual buscada: fotografía macro de tinta en agua, azul/rojo sobre negro, con filamentos finos y saturación alta.

**Entregable actual:** `fluid-visualizer.html` — un solo archivo, sin build, sin dependencias, sin red. Se abre con doble clic.

---

## 2. Decisiones ya tomadas (no reabrir sin motivo)

| Decisión | Motivo |
|---|---|
| Web + WebGL2, no Unity | Iteración instantánea, Web Audio API nativo, se comparte con un link. Unity solo se justificaría para NDI/Spout, render offline a 4K o VR. |
| WebGL2, no WebGL1 | Se necesita `EXT_color_buffer_float` para renderizar a texturas half-float. En WebGL2 el filtrado lineal de `HALF_FLOAT` es parte del core, así que no hace falta el camino de bilerp manual. |
| Archivo de audio como fuente principal | Micrófono y captura de pestaña dependen de permisos que un iframe puede denegar. `<audio>` + `createMediaElementSource` funciona siempre. |
| Un solo archivo HTML | Prototipo para tunear parámetros, no producto. Modularizar recién cuando se agreguen presets/rutas de export. |
| Velocidad en `RG16F`, tinta en `RGBA16F`, presión/divergencia/curl en `R16F` | Mínimo ancho de banda de memoria. La velocidad es 2D, la presión es escalar. |
| Simulación a baja resolución (128), tinta a alta (1024) | Es lo que produce filamentos finos sin costo cuadrático en la parte cara (las 20 iteraciones de presión). **Este desacople es el truco central de performance.** |
| Una sola ventana para proyectar, con atajos de teclado | Se evaluó un esquema de dos ventanas sincronizadas por `BroadcastChannel` (panel en la laptop, lienzo en el proyector). Se descartó: ergonómicamente es mejor, pero agrega superficie de falla justo cuando no se puede debuggear. En vivo, menos piezas móviles es una ventaja. |

---

## 3. Estructura del archivo

El HTML está dividido en bloques comentados y numerados. Buscá el comentario para ubicarte:

```
/* ========== 1. CONTEXTO WEBGL2 ========== */   detección de capacidades + pantalla de error
/* ========== 2. PARÁMETROS ========== */        BASE (valores de fábrica) y cfg (valores vivos)
/* ========== 3. SHADERS ========== */           VERT + 15 fragment shaders como strings
/* ========== 4. UTILIDADES GL ========== */     initGL, compile, Program, blit, createFBO, createDouble
/* ========== 5. BÚFERES DE SIMULACIÓN ========== */  initFramebuffers, dims, resize
/* ========== 6. PASOS DE LA SIMULACIÓN ========== */ splat, step, render, clearAll
/* ========== 7. AUDIO ========== */             fuentes, dispositivos, bandas, golpe, auto-ganancia
/* ========== 8. COLOR Y EMISORES ========== */  paletas, dyeColor, emitters, emit  ← el mapeo artístico vive acá
/* ========== 9. PUNTERO ========== */           interacción con mouse/touch
/* ========== 10. PANEL ========== */            faders, toggles, medidores, plegado
/* ========== 10b. PRESENTACIÓN ========== */     fullscreen, atajos, avisos, cursor, wake lock
/* ========== 11. BUCLE ========== */            rAF + pérdida/restauración de contexto
```

---

## 4. La simulación

### Texturas

Todas son *ping-pong* (par lectura/escritura con `swap()`) salvo `divergence` y `curlTex`, que se escriben una vez por frame y se leen en el paso siguiente.

| Textura | Formato | Resolución | Contenido |
|---|---|---|---|
| `dye` | RGBA16F | `cfg.dyeRes` | color visible (lo que se renderiza) |
| `velocity` | RG16F | `cfg.simRes` | campo de velocidad |
| `pressure` | R16F | `cfg.simRes` | presión, resuelta por Jacobi |
| `divergence` | R16F | `cfg.simRes` | divergencia del campo de velocidad |
| `curlTex` | R16F | `cfg.simRes` | vorticidad escalar |
| `bloomTex` | RGBA16F | 256 | resultado del bloom, se suma en el display |
| `bloomChain[]` | RGBA16F | 128, 64, 32… | 7 niveles, cada uno la mitad del anterior |
| `sunraysTex` | R16F | 196 | máscara de rayos, multiplica tinta y bloom |
| `sunraysTemp` | R16F | 196 | scratch del desenfoque separable |

### Orden de los pasos (función `step()`)

El orden **no es negociable** — es el que garantiza que el campo quede libre de divergencia antes de advectar:

1. **curl** → calcula vorticidad ∇×v
2. **vorticity** → *vorticity confinement*: reinyecta la energía rotacional que la grilla disipa numéricamente. Sin esto el fluido se ve blando y sin filamentos.
3. **divergence** → calcula ∇·v (con condición de borde reflectante)
4. **copy** con `value = cfg.pressure` → decae la presión del frame anterior en vez de arrancar de cero. Da coherencia temporal y converge más rápido.
5. **pressure** × `cfg.iterations` → iteraciones de Jacobi que resuelven ∇²p = ∇·v
6. **gradient** → v ← v − ∇p. Acá el campo queda incompresible.
7. **advect** (velocidad) → autoadvección con disipación = `cfg.viscosity`
8. **advect** (tinta) → arrastra el color con disipación = `dissAmt`

### El pipeline de render (función `render()`)

Portado del `render()` de Pavel. Corre después de `step()`:

1. **applyBloom** → prefiltro con umbral y rodilla suave, bajada por los 7 niveles de `bloomChain`, subida en aditivo, y un pase final escalado por `cfg.bloomIntensity`.
2. **applySunrays** → máscara que guarda en alpha el *inverso* del brillo (la tinta ocluye la luz), y una marcha radial de 16 taps desde el centro.
3. **blurPass** → una iteración de desenfoque separable sobre los rayos.
4. **display** → sombreado difuso, `c *= sunrays`, dithering, `linearToGamma(bloom)` y suma.

**Esto es lo que da el color del demo, no la paleta.** Sin bloom la misma tinta se ve apagada, y subir el brillo para compensar solo quema el núcleo a blanco.

### Detalles que rompen si se tocan mal

- El uniform `texelSize` del programa de advección debe ser **siempre el de velocity**, incluso cuando se advecta la tinta. La velocidad está expresada en unidades de grilla de simulación por segundo. Usar el texel de dye ahí produce un desplazamiento con la escala equivocada.
- `dt` está clampeado a `0.0166` en el bucle. Con un frame largo (cambio de pestaña, hiccup del GC) la advección salta más de una celda y la simulación explota. Es un clamp de estabilidad, no un limitador de fps.
- `splat()` escribe en **velocity y dye en dos pasadas**, reutilizando el mismo programa y cambiando el uniform `color`. En la pasada de velocidad, `color.xy` transporta `(dx, dy)`.
- `initFramebuffers()` **descarta el contenido**. Se llama en resize y al mover los faders de resolución. Cambiar la resolución limpia la pantalla — es esperado.
- `initFramebuffers()` arranca llamando a `freeFramebuffers()`, que libera los 18 objetos GL del juego anterior. Si agregás una textura nueva, **sumala también a esa lista** o vuelve la fuga.
- `applySunrays()` usa `dye.write` como scratch y lo pisa entero. Es seguro porque el `advect` de tinta del frame siguiente escribe ahí de todas formas, pero por eso tiene que correr **después** de `step()` y sin ningún `dye.swap()` en el medio.
- El radio del splat comparte la escala de Pavel: `cfg.splatSize / 100`, con `correctRadius()` agrandándolo en pantallas anchas. La conversión anterior (`× 0.0012`, sin corrección de aspect) daba manchas casi 4× más finas que la referencia.

---

## 5. El pipeline de audio

```
fuente → AnalyserNode (fftSize 2048, smoothing = cfg.smoothing) → getByteFrequencyData → bandas
```

La fuente puede ser un archivo, la captura de pestaña, o cualquier entrada del sistema elegida en el `<select>` del panel — micrófono, interfaz USB desde un mixer, o un dispositivo virtual tipo VB-Cable. `enumerateDevices()` devuelve las entradas **sin etiqueta** mientras no se haya concedido el permiso, así que `useMic()` repuebla la lista después de conectar.

`cfg.smoothing` sale del fader "Respuesta" (antes fijo en 0.72). Más alto es más estable pero agrega retraso perceptible entre el golpe y la reacción; en vivo suele convenir bajarlo.

Con `sampleRate` de 48 kHz y 1024 bins, cada bin cubre ~23.4 Hz. La función `avg(lo, hi)` convierte hertz a índice de bin, así que las bandas siguen siendo correctas si el contexto abre a 44.1 kHz.

### Bandas y sus multiplicadores

```js
bass   = avg(20, 150)    * k
mid    = avg(150, 2000)  * k * 1.35
treble = avg(2000, 9000) * k * 2.2
rms    = avg(20, 12000)  * k * 1.5
```

`k` es `cfg.sensitivity`. Los multiplicadores por banda compensan que la energía espectral cae con la frecuencia — sin ellos los agudos nunca llegarían a valores útiles. Todo se clampea a 1.

### Detección de golpe

Dos seguidores exponenciales del mismo valor con constantes distintas:

```js
bassFast += (band.bass - bassFast) * 0.55;   // reacciona en ~2 frames
bassSlow += (band.bass - bassSlow) * 0.045;  // promedio móvil, ~1.5 s
hit = bassFast > bassSlow * 1.32 && bassFast > 0.11 && (now - lastBeat) > 110;
```

Es un umbral **relativo al nivel reciente**, no absoluto, así que se auto-calibra al volumen y a la densidad del tema. Los 110 ms de refractario evitan doble disparo en el decay del kick. Umbral máximo útil ≈ 200 BPM.

Esto es detección de onset, **no** seguimiento de tempo. No hay fase ni grilla de beats. Si se necesita sincronía real habría que agregar un histograma de intervalos entre onsets.

---

## 6. El mapeo audio → visual

Vive en `emit()` (bloque 8) y en las tres líneas de modulación del bucle (bloque 11). **Esta es la parte artística; el resto es infraestructura.**

| Señal | Destino | Detalle |
|---|---|---|
| graves | magnitud del empuje | elevada al cuadrado: `band.bass * band.bass`. Hace que el kick destaque y el ruido de fondo se ignore. |
| medios | rotación del hue y saturación | `hueBase` avanza acumulativamente, nunca se resetea |
| agudos | vorticidad + chispas | `curlAmt = cfg.curl * (0.85 + treble * 1.25)`, rebaseado para que en reposo dé exactamente `cfg.curl` |
| nivel general | disipación **inversa** | `dissAmt = cfg.dissipation * (1.35 - rms * 0.85)` → en el silencio la tinta se disuelve, en el drop se acumula |
| onset | salto de emisor + mancha grande | el emisor cambia su offset de fase y aparece una mancha en posición aleatoria |

### Paletas y la escala de la tinta

Todos los splats piden el color a `dyeColor(energy, gain, fresh)`, sobre la constante `DYE_SCALE = 0.15`.

**Ese 0.15 no es negociable a ojo.** Es la escala de `generateColor()` de Pavel y existe porque el bloom es el que produce el brillo: la tinta se inyecta oscura y de saturación pura, y el post-procesado la vuelve vívida. Subir el `gain` para "que se vea más" quema el núcleo a blanco y aplana el color.

Dos paletas, en `cfg.palette`:

- **`pavel`** — hue aleatorio y saturación plena. El color se renueva por temporizador (`updatePaletteColor`), **no** uno nuevo por splat: a 60 fps eso último se ve como ruido, no como color.
- **`tinta`** — rampa azul → blanco → rojo indexada por `energy`, desaturada hacia el centro. Es la referencia visual declarada arriba.

`cfg.hueDrift` sigue vivo en las dos: en `pavel` escala la velocidad de refresco (a 0.35 equivale al `COLOR_UPDATE_SPEED: 10` del original), en `tinta` desplaza el índice de la rampa.

### Emisores

Dos puntos que recorren la pantalla con sumas de senos de frecuencias inconmensurables (`0.31/0.21` y `0.23/0.29` más armónicos), lo que evita que el recorrido se vea periódico. Cada uno guarda su posición anterior; la diferencia da la dirección del empuje, así la tinta sale con la inercia del recorrido.

Sin audio, `emit()` entra en modo reposo: manchas suaves con 9 % de probabilidad por frame. El lienzo nunca queda quieto.

---

## 6b. La capa de uso en vivo

El objetivo dejó de ser un prototipo de escritorio: esto corre proyectado durante un set de DJ de varias horas. Eso agrega requisitos que no son visuales sino de **supervivencia**, y cuatro cosas del bloque 10b y del bucle existen solo por eso.

### Pérdida de contexto WebGL

El driver puede resetear el contexto en cualquier momento, y es más probable con la máquina caliente y un proyector conectado. Sin manejarlo, la pantalla queda en negro **de forma permanente** hasta recargar.

Tres cosas que hay que saber si se toca esto:

- **`e.preventDefault()` en `webglcontextlost` es obligatorio.** Sin él, `webglcontextrestored` no se dispara nunca.
- **Las extensiones NO sobreviven a la pérdida de contexto.** `initGL()` vuelve a pedir `EXT_color_buffer_float`. Si se saca esa línea, todo parece reconstruirse bien pero los catorce framebuffers quedan en `FRAMEBUFFER_INCOMPLETE_ATTACHMENT` y cada dibujo tira `INVALID_FRAMEBUFFER_OPERATION`. Es un fallo silencioso y difícil de diagnosticar.
- Todo objeto GL creado a nivel de módulo sería irrecuperable. Por eso shaders, programas, VBO/IBO y la textura de dithering los crea `initGL()`, que se puede volver a llamar.

Se prueba de forma determinista, sin esperar a que pase de verdad:

```js
const x = gl.getExtension('WEBGL_lose_context');
x.loseContext();      // debe frenar el bucle y mostrar el aviso
x.restoreContext();   // debe volver a dibujar, sin recargar y con getError() en 0
```

### Wake Lock

El lock se libera solo cuando la pestaña se oculta y **no vuelve por su cuenta**. Se re-pide en `visibilitychange` y además hay un vigilante cada 30 s, porque también se puede soltar por causas que no disparan ese evento.

`request('screen')` falla con `NotAllowedError` si el documento no está visible. Es lo que especifica el estándar, no un bug.

### Reconexión de la fuente

Si la interfaz se desenchufa, el stream muere sin avisar y el visualizador se queda en modo reposo, callado — en vivo eso parece que se colgó. Se escucha `ended` en las pistas y se reintenta con el mismo `deviceId`, con backoff exponencial de 500 ms a 8 s y tope de 8 intentos.

Ojo: `track.stop()` **no** dispara `ended`, así que el `teardown()` deliberado no genera reintentos espurios. El handler igual chequea `currentSource`.

### Saturación visible

`readAudio()` guarda el valor **sin clampear** además del clampeado. Es la única forma de distinguir "justo" de "diez veces pasado": con solo el clampeado el medidor se clava en 100 y la pérdida de dinámica es invisible.

---

## 7. Parámetros

`BASE` son los valores de fábrica, `cfg` es la copia viva que editan los faders. El botón "Valores base" hace `Object.assign(cfg, BASE)`.

Los valores de fluido siguen los defaults de Pavel, que es la referencia de la que parte el proyecto.

```js
simRes: 128         // resolución de la simulación
dyeRes: 1024        // resolución de la tinta
dissipation: 1.0    // decaimiento de la tinta
viscosity: 0.2      // decaimiento de la velocidad
pressure: 0.8       // retención de presión entre frames
iterations: 20      // iteraciones de Jacobi
curl: 30            // vorticity confinement base
splatSize: 0.28     // misma escala que su SPLAT_RADIUS (se divide por 100)
sensitivity: 1.4
force: 1.0
hueDrift: 0.35
palette: 'pavel'    // 'pavel' | 'tinta'
bloom: true
bloomIntensity: 0.8
bloomThreshold: 0.6
sunrays: true
sunraysWeight: 1.0
autoGain: false     // adapta sensitivity con constante de ~10 s
smoothing: 0.72     // smoothingTimeConstant del AnalyserNode
```

**Recetas útiles:**
- Más cerca de la referencia visual (tinta que se acumula en capas): `palette: 'tinta'`, `dissipation ≈ 0.4`, `curl ≈ 45`
- Más nítido y sin costo extra en la simulación: subir solo `dyeRes` a 1536
- Bajón de fps: apagar **sunrays** primero (su máscara se escribe a resolución de tinta completa, que es el pase más caro del post-procesado), después bloom, y recién ahí bajar `iterations` a 12
- Glow más marcado sin tocar el color: subir `bloomIntensity` o bajar `bloomThreshold`

Hay tres arrays de binding en el bloque 10 y los tres se arman solos en su loop; solo hace falta agregar el markup:

- `faders` — deslizadores: id del `<input>`, id del `<span>` del valor, clave de `cfg`, formateador.
- `toggles` — interruptores on/off: id del `<button>`, clave booleana de `cfg`.
- `palettes` — selector excluyente: id del `<button>`, nombre de la paleta.

Los atajos de teclado (`ATAJOS`, bloque 10b) **disparan los mismos botones** con `.click()` en vez de repetir su lógica, así no pueden divergir. Un control nuevo que también quiera atajo solo necesita una entrada ahí y una fila en la tabla de `#keys`.

---

## 8. Estado y próximos pasos

### Deuda técnica conocida
- **El costo de GPU del post-procesado nunca se midió.** Los intentos con `EXT_disjoint_timer_query_webgl2` dieron números incoherentes (bloom solo ≈ sunrays solo ≈ los dos juntos) porque Chrome despriorizota la GPU de las pestañas en segundo plano, que es la situación bajo automatización. El contador del encabezado ahora muestra ms por frame y el peor de los últimos 10 s: alcanza con mirarlo con la pestaña en foco.
- **Dos cosas quedaron sin verificar automáticamente**, ambas por la misma razón — bajo automatización la pestaña está oculta y los eventos inyectados no dan activación transitoria: que la **pantalla completa** entre de verdad (`fullscreenEnabled` es true y la API está, pero `userActivation.isActive` es false) y que el **wake lock** se conceda (`NotAllowedError: page is not visible`). Las dos funcionan con interacción real.
- No hay ruta de export/grabación.
- La captura de pestaña pide `video: true` porque los navegadores no dan audio sin video en `getDisplayMedia`; el track de video se corta inmediatamente después, pero el diálogo igual pide elegir una pantalla.

### Próximos pasos, en orden de valor
1. **Presets guardables** (JSON del objeto `cfg`, serializado a un archivo o a la URL como hash). Con el uso en vivo pasó a ser el más valioso de la lista: hay 18 parámetros y hoy la única forma de dejar el visual como te gusta es acordarte de los valores. Un preset por fecha o por estilo de música resuelve eso.
2. **Grabación** vía `canvas.captureStream()` + `MediaRecorder`, mezclando la pista de audio del stream para que el video salga sincronizado.
3. **Seguimiento de tempo real.** Lo que hay es detección de onset, sin fase ni grilla de beats (ver §5). Para efectos sincronizados al compás — y no solo al golpe — haría falta un histograma de intervalos entre onsets.
4. Modularizar en archivos separados recién cuando 1–3 estén hechos.

### Hecho
- ~~Paletas fijas en vez de hue rotando~~ — hay selector Pavel / Tinta, ver §6.
- ~~`initFramebuffers()` no libera los recursos GL anteriores~~ — `freeFramebuffers()` libera los 18 objetos del juego anterior.
- ~~Modo pantalla completa sin panel para presentar~~ — tecla `F`, más la capa de uso en vivo de §6b.
