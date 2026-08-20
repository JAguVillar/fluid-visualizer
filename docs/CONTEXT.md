# Fluid — visualizador de audio (contexto del proyecto)

Documento de traspaso para un agente que continúe el trabajo. Describe **qué existe hoy**, **por qué está hecho así** y **dónde tocar** para cada cambio típico.

---

## 1. Qué es

Visualizador de audio en tiempo real que corre una simulación de fluidos incompresibles (Navier–Stokes, método de Jos Stam / *Stable Fluids*) en la GPU vía WebGL2. La música inyecta fuerza y tinta en el fluido.

Está basado en [WebGL-Fluid-Simulation de Pavel Dobryakov](https://github.com/PavelDoGreat/WebGL-Fluid-Simulation) y comparte su simulación, sus defaults de fluido y su pipeline de post-procesado. Lo propio es la capa de audio y el mapeo artístico.

Referencia visual buscada: fotografía macro de tinta en agua, azul/rojo sobre negro, con filamentos finos y saturación alta.

**Entregable actual:** `fluid-visualizer.html` — un solo archivo, sin build, sin dependencias, sin red. Se abre con doble clic.

Al lado hay un banco de pruebas (`tests/`) que corre en el navegador y no forma parte del entregable: extrae el motor de análisis del propio HTML y lo mide contra material sintético. Ver §8.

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

El HTML está dividido en bloques comentados y numerados. Buscá el comentario
para ubicarte:

```
/* ========== 1. CONTEXTO WEBGL2 ========== */   detección de capacidades + pantalla de error
/* ========== 2. PARÁMETROS ========== */        BASE (valores de fábrica) y cfg (valores vivos)
/* ========== 3. SHADERS ========== */           VERT + 16 fragment shaders como strings
                                                 (F_ANILLO es el del modo centro)
/* ========== 4. UTILIDADES GL ========== */     initGL, compile, Program, blit, createFBO, createDouble
/* ========== 5. BÚFERES DE SIMULACIÓN ========== */  initFramebuffers, dims, resize
/* ========== 6. PASOS DE LA SIMULACIÓN ========== */ splat, step, render, clearAll
/* ========== 7. AUDIO ========== */             fuentes y motor de análisis  ← el bloque más grande
        --- motor de análisis ---   bandas, flujo, centroide, onsets
        --- auto-ganancia ---
        --- grilla de tempo ---     envolvente, autocorrelación, fase, reloj, tap
        --- dinámica ---            bajones, subidas y drops
/* ========== 8. COLOR Y EMISORES ========== */  paletas, dyeColor, anillo espectral,
                                                 modo centro, emit  ← el mapeo artístico
/* ========== 9. PUNTERO ========== */           interacción con mouse/touch
/* ========== 10. PANEL ========== */            faders, toggles, escenas, imagen del centro, medidores
/* ========== 10b. PRESENTACIÓN ========== */    fullscreen, atajos, avisos, cursor, wake lock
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

## 5. El motor de análisis

Todo vive en el bloque 7, que es el más grande del archivo. Adentro hay cuatro
sub-bloques marcados con comentarios: **motor de análisis**, **auto-ganancia**,
**grilla de tempo** y **dinámica**.

```
fuente ──> entrada ──> anRapido  fft 2048 (≈43 ms), smoothing 0     -> flujo, onsets
                   └─> anFino    fft 4096 (≈85 ms), smoothing cfg   -> bandas, centroide, medidores
```

**Dos analizadores porque las necesidades son opuestas** y un solo nodo no
puede servir a las dos: la detección de onsets quiere ventana corta y CERO
suavizado —suavizar destruye justo el transitorio del que vive—, y el detalle
melódico quiere ventana larga para separar bandas vecinas. El fader
*Respuesta* (`cfg.smoothing`) afecta **solo al fino**.

El espectro se lee en dB con `getFloatFrequencyData`. El camino de bytes
cuantiza a 8 bits y recorta todo lo que supere `maxDecibels`, que era una de
las fuentes del problema de saturación. `DB_PISO` y `DB_TECHO` replican el
rango por defecto del camino anterior para no invalidar el tuneo hecho.

La fuente puede ser un archivo, la captura de pestaña o cualquier entrada del
sistema elegida en el `<select>` — micrófono, interfaz USB desde un mixer o un
dispositivo virtual tipo VB-Cable. `enumerateDevices()` devuelve las entradas
**sin etiqueta** mientras no se haya concedido el permiso, así que `useMic()`
repuebla la lista después de conectar.

### Qué produce

| Salida | Qué es |
|---|---|
| `bandas[24]` | 24 bandas logarítmicas de 30 Hz a 16 kHz (≈ tercio de octava, como percibe el oído) |
| `centroide` | centro de gravedad espectral, **sobre el índice de banda** |
| `flujo.{grave,medio,agudo,total}` | flujo espectral rectificado a media onda: mide CAMBIO, no nivel |
| `nivel.{grave,medio,agudo}` | nivel en las mismas bandas del flujo, medido en el analizador RÁPIDO |
| `golpes.{kick,caja,hat}` | onsets por instrumento, un frame de duración |
| `band` / `raw` / `peak` | macro-bandas para los medidores y para el mapeo viejo |
| `reloj` | la grilla de tempo (ver abajo) |
| `din` | el estado de la sección (ver abajo) |

El centroide se calcula sobre el índice de banda, que ya es logarítmico: un
barrido de filtro es lineal en escala log, así que se ve como un
desplazamiento parejo. Sobre magnitud lineal quedaría dominado por los graves
y casi no se movería.

`nivel` se mide en el analizador rápido y no en el fino porque tiene que ser
del mismo instante que el flujo: el fino tiene ventana de 85 ms y suavizado,
así que en el frame del transitorio todavía no subió.

### Detección de onsets

Un detector por grupo, con umbral sobre la **mediana móvil** de las últimas 40
muestras y no sobre la media, porque los picos que se quieren detectar inflan
la media y suben el umbral justo cuando no conviene.

```
bombo   30–100 Hz     refractario 110 ms   factor 2.5   piso 0.6
caja    1200–4500 Hz  refractario  90 ms   factor 1.8   piso 4.0
hats    7000–14000 Hz refractario  50 ms   factor 2.5   piso 0.1
```

Tres cosas que se descubrieron midiendo y que no son obvias:

- **Hace falta REARME.** Sin él, un golpe cuyo flujo se sostiene —el barrido
  de altura de un bombo mueve el pico entre bins durante decenas de ms—
  redispara cada vez que vence el refractario: 52 detecciones para 18 golpes.
  Hay que volver a caer bajo el umbral para poder disparar de nuevo.
- **Las bandas van donde cada instrumento DOMINA, no donde vive.** Un
  transitorio percusivo es de banda ancha, así que bandas contiguas se llenan
  de diafonía.
- **A la caja se le pasa la señal ya discriminada** (`medio − agudo × 0.6`) en
  vez de filtrar su salida: medido sobre instrumentos aislados, una caja tiene
  medio y agudo parejos (razón 1.05) y un hat tiene el doble arriba (0.50).
  Filtrar la salida le consumiría el rearme en cada hat.

El flujo decide **cuándo** y la energía decide **cuán fuerte**: el flujo está
en dominio dB y entre golpes hay silencio, así que vale aproximadamente
(pico_dB − piso) y entre velocidad 1.0 y 0.15 hay apenas 16 dB sobre un span
de 70. La fuerza es aproximada —0.68 de media en golpes fuertes contra 0.57 en
flojos, con dispersión alta— y alcanza para que el visual varíe, no para
inferir la dinámica de la ejecución.

**Limitación conocida:** la caja acumula falsos con entrada muy caliente o a
tempo alto. Es la fuga residual de los hats.

### La grilla de tempo

```
envolvente de onsets a 100 Hz → autocorrelación de lag fraccionario
→ fase por tren de pulsos → reloj enganchado → compases y frases
```

Los onsets dicen cuándo pegó algo; la grilla dice **dónde está el pulso**. Sin
ella todo efecto llega después del golpe y no se puede anticipar nada.

**La envolvente no puede ser el flujo total.** Al sumar bin por bin, un hi-hat
mueve cientos de bins y un bombo unas decenas, así que el pulso queda
enterrado bajo las corcheas: medido a 128 BPM, el flujo total da un pico igual
de alto en cada corchea y la autocorrelación se engancha a 85 BPM, que son
tres corcheas. Va la suma de las tres bandas ya normalizadas por su ancho, con
el grave pesando 1.5.

**El lag se evalúa fraccionario**, interpolando la envolvente. Con casillas de
10 ms, un pulso de 468.75 ms (128 BPM) no cae en ninguna casilla entera y el
pico se reparte entre dos: con lags enteros el error es de 1.1 BPM y a 174 BPM
directamente gana el múltiplo equivocado.

**La ambigüedad de octava no la resuelve la suma de armónicos sola.** Con caja
en 2 y 4 la señal repite cada DOS pulsos, así que el pico de medio tempo es
legítimamente más alto: a 174 BPM, 1.281 contra 1.158. Lo da vuelta una
campana en octavas centrada en 130 BPM (0.91 contra 0.80). El precio: un tema
lento con corcheas parejas puede leerse al doble. Para eso está el tap.

**La confianza es la ALTURA del pico**, no cuánto sobresale del promedio del
rango. La razón pico/promedio parece la medida natural y no sirve: con media
cero y el prior multiplicando, el promedio puede dar negativo —medido, −1205
en un enganche perfecto y +460 en un pad sin pulso—. La altura ya está
normalizada por la energía de la envolvente: 1 si la señal se repite idéntica
cada periodo, 0 si no se parece en nada.

El umbral de 0.75 parte la distancia medida entre los dos lados: música con
pulso da 0.91 a 1.35 y material sin pulso —un pad de ruido, y los mismos
golpes colocados al azar— llega a 0.61 y 0.42 en el pico de toda una corrida.
Para enganchar de cero hacen falta **dos estimaciones seguidas** por encima;
ya enganchado alcanza con una, para no perder un cambio de tema.

El reloj no aplica la estimación de golpe: corrige **un cuarto por vez**, tanto
el periodo como la fase. Eso hace que una medición aislada mala no lo
descoloque y que un cambio real de tempo lo arrastre igual en pocos segundos.
Por debajo del umbral sigue **en rueda libre** —una mezcla larga no borra el
tempo— y recién a los 6 s sin confianza se declara sin tempo.

**El 1 del compás no se detecta solo.** La heurística evidente —el 1 es el
pulso con más energía— se probó y no se sostiene: con un crash sobre el 1, el
flujo de ese pulso supera al siguiente apenas 1.24× en agudos y 1.02× en
graves, por la misma compresión logarítmica que limita la fuerza del golpe.
Un umbral que no salte con ruido necesita 1.35×. En un cuatro por cuatro los
cuatro pulsos suenan casi igual: no es un límite del método sino de la
información que hay. El 1 lo marca la barra espaciadora.

Cuesta 0.48 ms cada 250 ms, medido. El barrido va de a un paso entero porque
con medio paso sube a 1.28 ms y esto corre dentro del bucle de 60 fps.

**Límites:** rango 85–175 BPM; reenganche de un cambio de 12 BPM en 6.4 s;
error de tempo ≤ 0.5 BPM y fase mediana bajo 16 ms en 15× de rango de
ganancia. **El tempo se pierde en un bajón largo** —no hay onsets con qué
medirlo— y puede volver mal: medido, enganchó a 171 BPM después de un
breakdown de 18 s. Por eso ninguna decisión importante depende de la grilla
estando el bombo ausente.

### La dinámica: bajones, subidas y drops

Cuatro estados —`normal`, `bajon`, `subida`, `drop`— sobre cuatro señales que
ya estaban: nivel, graves, centroide y densidad de ataques. Cada una tiene un
seguidor rápido (0.35 s) y uno lento (20 s), y lo que decide es la **relación**
entre los dos: un umbral absoluto dependería del tema, del volumen y de la
mezcla, que es lo que no se puede fijar de antemano en vivo.

El seguidor lento tiene que ser **más lento que las secciones**: con 7 s se
acomodaba dentro de un bajón de diez y la condición se apagaba sola a la
mitad. Y mientras calienta (8 s) **copia al rápido** en vez de arrancar de
cero: si no, los primeros segundos parecen una subida gigante —todo crece
desde 0— y medido disparaba subida a los 3.1 s y drop a los 4.4 con música
pareja.

Las razones se miden sobre `raw` y no sobre `band`: el clampeado a 1 aplasta
justo las razones que se comparan. Es el mismo bug que tenía el detector de
golpe, en otro lugar.

**El brillo sube también en el bajón**, por una razón mecánica: cuando se va
el bombo, el centroide trepa solo porque desaparecieron los graves. Medianas
por sección en un arco completo:

| | Δbrillo | ataques× | nivel× |
|---|---|---|---|
| normal | 0.00 | 1.00 | 1.00 |
| bajón | 0.16 | 0.24 | 1.10 |
| subida | 0.13 | 1.20 | 1.90 |
| tras el drop | −0.11 | 1.17 | 0.75 |

Así que el brillo no separa un bajón de una subida y era la señal sobre la que
estaba montada la detección. Lo que sí separa es el **nivel** contra su
promedio de veinte segundos y la **densidad de ataques**.

**Un drop no se puede decidir en un frame.** El cuerpo de una caja mete un
pico de graves tan grande como un bombo, y una alfombra de redoble denso da
nivel sostenido durante dos segundos. Hacen falta las tres: nivel sostenido,
impacto **relativo al pico** —un cuatro por cuatro cae a la mitad entre golpe y
golpe, una alfombra apenas se mueve— y 0.6 s de persistencia. El retardo es el
precio de que un drop se defina por lo que viene DESPUÉS.

Se probó exigir que los golpes cayeran **en la grilla de tempo**, que es la
diferencia musical de fondo entre un redoble y un bombo, y se descarta: el
tempo se pierde justo en el bajón y vuelve mal, así que la condición fallaba
cuando hacía falta y se comía el drop de verdad.

La salida es un escalar, `din.tension` (0..1), más `din.descarga` para el golpe
del drop y `din.estalla` como bandera de un solo uso que consume `emit()`.

---

## 6. El mapeo audio → visual

Vive en `emit()` (bloque 8) y en las líneas de modulación del bucle (bloque
11). **Esta es la parte artística; el resto es infraestructura.**

### Los tres modos

`cfg.modo` decide de dónde sale la música dentro del lienzo. En orgánico y
espectral cambia solo la inyección **continua** y la percusión es la misma —es
el esqueleto rítmico, y apagarla dejaría la mitad de la música afuera—; el modo
centro se lleva todo, porque una mancha en posición al azar rompe la
composición radial y se lee como un error de la máquina.

**Orgánico** (el original): dos emisores recorren la pantalla con sumas de
senos de frecuencias inconmensurables y los graves los empujan. Lee el groove
y el peso; no lee la armonía.

**Espectral**: cada banda entra por su lugar en un anillo, de graves a agudos,
empujando radialmente hacia afuera. Un acorde deja tres o cuatro chorros a la
vez; un barrido de filtro los corre alrededor. El centroide sube y baja el
anillo entero, así que abrir un filtro deja de ser un cambio de color y pasa a
ser un movimiento.

Tres cosas hacen que el modo espectral se vea como música y no como un
ecualizador:

- **Entran solo los PICOS del espectro.** Un pico es una nota o una parcial; lo
  contiguo es la falda del filtro de esa misma nota. Inyectar las 24 bandas es
  puré: colores vecinos mezclándose a gris en dos segundos.
- **Umbral relativo a la media del propio espectro**, así se autocalibra al
  volumen y al brillo del tema. Es el fader *Umbral del espectro*.
- **Tope de seis chorros simultáneos**, que es otra forma de puré —una por
  nivel y otra por cantidad— y hace falta atacar las dos: medido con un
  espectro de picos alternados, el umbral deja pasar los doce. El tope tiene
  que ser por **orden** y no por valor: con picos parejos todos empatan con el
  sexto y pasan los doce igual.

El anillo no cierra la vuelta (0.86 de giro). La costura hace legible dónde
empieza el grave y termina el agudo; con el círculo entero los extremos se
pegan y se lee como decoración.

**Centro**: el formato de los canales de música. Un disco con una imagen en el
medio, el espectro dibujado alrededor —grave arriba, agudo abajo, espejado
sobre el eje vertical— y rayos saliendo hacia afuera.

#### Por qué el anillo es un shader y no cien manchas

Un contorno continuo necesita unos 64 puntos de emisión, y cada `splat()` son
**dos pasadas de pantalla completa** (una a resolución de simulación y otra a
resolución de tinta, 1024²). Serían 128 pasadas por frame contra las 2 a 6 que
hace el resto del visualizador.

`F_ANILLO` lo resuelve en una sola pasada por textura: cada píxel calcula por
su ángulo qué banda le toca, interpola con la vecina y mide su distancia al
contorno. Medido, el modo entero cuesta **0.25 ms más por frame** que el
orgánico y es más barato que el espectral, que sí tira manchas.

La máscara del disco central va en la **misma pasada** que la inyección de
tinta: limpiarlo aparte costaría otra pasada de pantalla completa. Y se aplica
también a lo que se inyecta, no solo a lo que ya había, porque si no el rayo se
pinta por adentro del disco.

#### Los rayos están PINTADOS, no simulados

Es lo que más sorprende de este modo y lo que hay que saber antes de tocarlo.
La simulación es incompresible: el paso de presión existe justamente para
eliminar la divergencia, y un chorro radial hacia afuera es divergencia pura.
Se probó empujar más fuerte (el fluido se agita pero no salen rayos), bajar las
iteraciones de presión a 4 (aparece expansión, pero como un anillo gigante que
se va de pantalla) y ensanchar el campo radial (todo se mueve junto, sin
rayos). Lo que funciona es una cola pintada hacia afuera desde el contorno, con
largo y brillo proporcionales a la banda **al cuadrado**, para que sean pocos y
marcados en vez de una alfombra.

El fluido no queda de adorno: es el que ondula y deshilacha esos rayos, y es la
diferencia entre esto y un visualizador de barras. La velocidad radial sigue
inyectándose —le da vida a la tinta— pero es la cola pintada la que dibuja el
rayo, y su empuje va **por ángulo**: donde la banda pega, el chorro llega
lejos; con un campo parejo se va todo junto.

Adentro del agujero hay un empujón extra hacia afuera. Sin él la advección
mete tinta de vuelta al centro y se ve asomar por abajo de la imagen.

#### La imagen del centro

Va como elemento del DOM (`#avatar`) y no como textura de GL: el disco tapa
tinta que igual no se ve, así se dibuja nítida y cambiarla no toca nada de GL.
El tamaño lo pone `ajustarAvatar()` en cada resize como `2 × cfg.agujero ×
canvas.clientHeight`, porque el shader trabaja en unidades de **altura** de
pantalla. Si eso se desincroniza, asoma un borde de tinta por debajo de la
imagen. Se guarda en `localStorage` con tope de 2 MB.

### Qué modula cada señal

| Señal | Destino |
|---|---|
| graves | magnitud del empuje, elevada al cuadrado (el kick destaca, el ruido de fondo se ignora) |
| medios | rotación del hue y saturación; `hueBase` avanza acumulativamente |
| agudos | vorticidad: `curl × (0.85 + treble × 1.25)`, rebaseado para que en reposo dé exactamente `cfg.curl` |
| nivel general | disipación **inversa**: en el silencio la tinta se disuelve, en el drop se acumula |
| onset de bombo | salto de emisor + mancha grande con color nuevo |
| onset de caja | cizalla lateral: el bombo empuja radialmente, así que un gesto horizontal hace que el backbeat se LEA distinto |
| onset de hat | chispas finas, por ataque real y no por nivel de agudos (con nivel, un tema de brillo sostenido chispea todo el tiempo) |
| picos del espectro | chorros del anillo (modo espectral) |
| centroide | altura del anillo |
| tensión | más vorticidad y menos disolución: la tinta se queda y se enrosca |
| drop | empuje radial desde el centro |
| bajón | menos inyección y más disolución: el lienzo se vacía y respira |

**El estallido del drop es casi todo empuje y poca tinta.** Doce manchas
grandes con ganancia de golpe queman el lienzo a blanco: la tinta se inyecta
oscura a propósito y es el bloom el que da el brillo, así que agregar tinta no
da un drop más grande, da una pantalla velada. Tirar la tinta que ya está es
literalmente liberar lo que la subida acumuló.

### Paletas y la escala de la tinta

Todos los splats piden el color a `dyeColor(energy, gain, fresh)`, sobre la
constante `DYE_SCALE = 0.15`.

**Ese 0.15 no es negociable a ojo.** Es la escala de `generateColor()` de Pavel
y existe porque el bloom es el que produce el brillo: la tinta se inyecta
oscura y de saturación pura, y el post-procesado la vuelve vívida. Subir el
`gain` para "que se vea más" quema el núcleo a blanco y aplana el color.

- **`pavel`** — hue aleatorio y saturación plena. El color se renueva por
  temporizador, **no** uno nuevo por splat: a 60 fps eso último se ve como
  ruido, no como color.
- **`tinta`** — rampa azul → blanco → rojo indexada por `energy`, desaturada
  hacia el centro. Es la referencia visual declarada arriba.

`cfg.hueDrift` sigue vivo en las dos: en `pavel` escala la velocidad de
refresco (a 0.35 equivale al `COLOR_UPDATE_SPEED: 10` del original), en `tinta`
desplaza el índice de la rampa.

Sin audio, `emit()` entra en modo reposo: manchas suaves con 9 % de
probabilidad por frame. El lienzo nunca queda quieto.

### Escenas

Un paquete de parámetros con nombre (bloque 10). **Todas definen las mismas
claves**: si una dejara alguna afuera, el valor de la anterior quedaría colgado
y la misma escena se vería distinta según de dónde se viene, que es la peor
clase de bug para algo que se opera a oscuras.

No incluyen sensibilidad, respuesta, ganancia automática ni dinámica —eso es
calibración de la ENTRADA, se ajusta una vez por sala— ni las resoluciones,
porque cambiarlas vacía los búferes y el lienzo parpadea en negro justo en el
momento del cambio.

Son cinco: Tinta, Pavel, Espectro, Humo y Centro.

**El cambio espera al 1 de la próxima frase.** En la mitad de un compás se lee
como un error de la máquina; en el 1 se lee como parte de la música. Apretar la
misma escena otra vez lo fuerza. Sin tempo enganchado entra al instante.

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

`BASE` son los valores de fábrica, `cfg` es la copia viva que editan los faders
y las escenas. El botón "Valores base" hace `Object.assign(cfg, BASE)`.

Los valores de fluido siguen los defaults de Pavel, que es la referencia de la
que parte el proyecto.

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
smoothing: 0.72     // smoothingTimeConstant, SOLO del analizador fino
dinamica: true      // bajones, subidas y drops
modo: 'organico'    // 'organico' | 'espectral' | 'centro'
umbralEspectro: 1.2 // cuánto sobresale una banda para entrar al anillo
agujero: 0.16       // radio del disco central, en unidades de ALTURA
radioAnillo: 0.20   // radio del contorno del espectro en reposo
amplitudAnillo: 0.13// cuánto lo deforma la música
```

Los tres últimos solo hacen algo en modo centro, y su grupo del panel se
esconde en los otros dos: UI muerta es peor que UI ausente.

Las **escenas** (teclas `1`–`5`) reemplazaron a las recetas que estaban acá:
*Tinta* es la que se acerca a la referencia visual, *Pavel* el look original,
*Espectro* el modo espectral con la rampa de tinta, *Humo* una versión ancha y
tranquila y *Centro* el disco con la imagen. Lo que no cubren:

- **Más nítido sin costo extra en la simulación**: subir `dyeRes` a 1536.
- **Bajón de fps**: apagar **sunrays** primero (su máscara se escribe a
  resolución de tinta completa, que es el pase más caro del post-procesado),
  después bloom, y recién ahí bajar `iterations` a 12.

Hay cuatro arrays de binding en el bloque 10 y los cuatro se arman solos en su
loop; solo hace falta agregar el markup:

- `faders` — deslizadores: id del `<input>`, id del `<span>` del valor, clave
  de `cfg`, formateador.
- `toggles` — interruptores on/off: id del `<button>`, clave booleana de `cfg`.
- `palettes` y `modos` — selectores excluyentes.
- `ESCENAS` — los paquetes con nombre; los botones se enganchan en un loop.

Los atajos de teclado (`ATAJOS`, bloque 10b) **disparan los mismos botones**
con `.click()` en vez de repetir su lógica, así no pueden divergir. Un control
nuevo que también quiera atajo solo necesita una entrada ahí y una fila en la
tabla de `#keys`.

El reparto es **números = escenas, letras = modificadores** (`M` cicla modos,
`P` paletas, `N` escenas). Antes las paletas estaban en 1-2 y los modos en
3-4, y al aparecer un tercer modo no quedaba lugar: cada cosa nueva iba a
correr todo de nuevo. `ciclar()` aprieta el botón que sigue en la lista de
binding, así que agregar un modo o una paleta no toca los atajos.

---

## 8. Cómo se verifica

Hay dos bancos, los dos en el navegador:

```
node tests/servir.js
→ http://127.0.0.1:8742/tests/motor.html    el motor de análisis
→ http://127.0.0.1:8742/tests/anillo.html   el modo centro (necesita GPU)
```

Dos decisiones lo hacen útil y no decorativo:

- **Extrae el bloque de análisis del HTML que se envía** y lo evalúa, en vez de
  tener una copia. Un banco con una copia del código termina probando otra
  cosa que la que corre.
- **Usa `OfflineAudioContext` con `suspend`/`resume`**: cada 1/60 s frena el
  render, corre un frame de análisis igual que el bucle real y sigue. Es
  determinista y no necesita activación del usuario, que es lo que impide
  probar audio real bajo automatización.

La batería sintética aplica la envolvente **antes** del filtro, para que el
transitorio quede limitado en banda como en un sample real; al revés el ataque
es un escalón de banda infinita y el flujo mide algo que no existe en la
música. Un detalle que costó caro: la caja del banco tenía el filtro con Q 0.8
y metía tanta energía en 20–150 Hz como un bombo, así que los detectores se
estaban calibrando contra un instrumento que no existe.

Qué cubre `motor.html`: tempo y fase a 90 / 128 / 174 BPM y en 15× de rango de
ganancia, cambio de tempo, la compuerta de confianza contra material sin
pulso, la marca del 1, el tap tempo y el arco completo de la dinámica.

`anillo.html` necesita GPU, así que corre el visualizador **de verdad** dentro
de un iframe y lo maneja desde afuera con `eval` —mismo origen, y así llega al
ámbito del script donde viven `gl`, `dye` y `emit`, que son declaraciones
léxicas y no propiedades de `window`—. Mide leyendo la textura de tinta: que
cada banda abulte el contorno en el ángulo que le toca y espejado (banda 6 de
23 → 47°, medido 48°), que el disco quede limpio después de 90 frames CON
advección, que el anillo cueste exactamente dos pasadas por frame, y que el
programa sobreviva a una pérdida de contexto.

**Lo que el banco no puede probar** —y hay que mirar a ojo, con la pestaña en
foco— es la pantalla completa y el wake lock, porque bajo automatización la
pestaña está oculta y los eventos inyectados no dan activación transitoria. Y
el `requestAnimationFrame` está congelado con la pestaña en segundo plano, así
que cualquier prueba del bucle hay que manejarla a mano llamando a `frame()`.

---

## 9. Estado y próximos pasos

### Deuda técnica conocida

- **El drop llega 0.6 s tarde**, por diseño: se define por lo que viene después.
- **El tempo se pierde en un bajón largo** y puede volver mal (medido, 171 BPM
  tras un breakdown de 18 s). Se recupera solo en un par de segundos con el
  bombo de vuelta, pero durante la transición la grilla no es confiable.
- **El 1 del compás es manual.** La información para detectarlo no está en la
  señal (ver §5).
- **Los rayos del modo centro están pintados**, no salen de la simulación: el
  fluido es incompresible y borra el flujo radial (ver §6). Se nota si se
  buscan rayos con dinámica propia; el fluido solo los ondula.
- **Un tema lento con corcheas parejas puede leerse al doble** de tempo, por la
  campana centrada en 130 BPM. Es un trade deliberado contra el error de medio
  tempo, que es mucho más común y más dañino.
- **La caja acumula onsets falsos** con entrada muy caliente o a tempo alto.
- **El costo de GPU del post-procesado nunca se midió.** Los intentos con
  `EXT_disjoint_timer_query_webgl2` dieron números incoherentes porque Chrome
  despriorizota la GPU de las pestañas en segundo plano. El contador del
  encabezado muestra ms por frame y el peor de los últimos 10 s: alcanza con
  mirarlo con la pestaña en foco.
- No hay ruta de export/grabación.
- La captura de pestaña pide `video: true` porque los navegadores no dan audio
  sin video en `getDisplayMedia`; el track de video se corta enseguida, pero el
  diálogo igual pide elegir una pantalla.

### Próximos pasos, en orden de valor

1. **Presets guardables** (JSON de `cfg`, a archivo o al hash de la URL). Las
   escenas cubren el uso en vivo, pero no dejan guardar un look propio.
2. **Grabación** vía `canvas.captureStream()` + `MediaRecorder`, mezclando la
   pista de audio del stream para que el video salga sincronizado.
3. **Modularizar en archivos separados.** El HTML pasó de 1900 a 2900 líneas
   con el motor musical y el bloque 7 solo ya tiene casi mil. Recién ahora
   empieza a pesar más la navegación que la comodidad de un archivo único.

### Hecho

- ~~Paletas fijas en vez de hue rotando~~ — selector Pavel / Tinta.
- ~~`initFramebuffers()` no libera los recursos GL anteriores~~ — los libera.
- ~~Modo pantalla completa sin panel para presentar~~ — tecla `F` y la capa de
  uso en vivo de §6b.
- ~~Seguimiento de tempo real~~ — grilla completa con BPM, fase, compases y
  frases, más tap tempo (§5).
- ~~Que se vea la melodía~~ — modo espectral (§6).
- ~~Builds y drops~~ — máquina de estados de la dinámica (§5).
- ~~Escenas~~ — cinco paquetes que entran en el 1 de la frase (§6).
- ~~Visualizador radial con disco en el centro~~ — modo centro (§6).
