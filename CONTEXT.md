# Fluid — visualizador de audio (contexto del proyecto)

Documento de traspaso para un agente que continúe el trabajo. Describe **qué existe hoy**, **por qué está hecho así** y **dónde tocar** para cada cambio típico.

---

## 1. Qué es

Visualizador de audio en tiempo real que corre una simulación de fluidos incompresibles (Navier–Stokes, método de Jos Stam / *Stable Fluids*) en la GPU vía WebGL2. La música inyecta fuerza y tinta en el fluido.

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
| Simulación a baja resolución (192), tinta a alta (1024) | Es lo que produce filamentos finos sin costo cuadrático en la parte cara (las 20 iteraciones de presión). **Este desacople es el truco central de performance.** |

---

## 3. Estructura del archivo

El HTML está dividido en bloques comentados y numerados. Buscá el comentario para ubicarte:

```
/* ========== 1. CONTEXTO WEBGL2 ========== */   detección de capacidades + pantalla de error
/* ========== 2. PARÁMETROS ========== */        BASE (valores de fábrica) y cfg (valores vivos)
/* ========== 3. SHADERS ========== */           VERT + 9 fragment shaders como strings
/* ========== 4. UTILIDADES GL ========== */     compile, Program, blit, createFBO, createDouble
/* ========== 5. BÚFERES DE SIMULACIÓN ========== */  initFramebuffers, dims, resize
/* ========== 6. PASOS DE LA SIMULACIÓN ========== */ splat, step, render, clearAll
/* ========== 7. AUDIO ========== */             fuentes, AnalyserNode, bandas, detección de golpe
/* ========== 8. COLOR Y EMISORES ========== */  hsv, emitters, emit  ← el mapeo artístico vive acá
/* ========== 9. PUNTERO ========== */           interacción con mouse/touch
/* ========== 10. PANEL ========== */            faders, medidores, plegado
/* ========== 11. BUCLE ========== */            requestAnimationFrame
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

### Detalles que rompen si se tocan mal

- El uniform `texelSize` del programa de advección debe ser **siempre el de velocity**, incluso cuando se advecta la tinta. La velocidad está expresada en unidades de grilla de simulación por segundo. Usar el texel de dye ahí produce un desplazamiento con la escala equivocada.
- `dt` está clampeado a `0.0166` en el bucle. Con un frame largo (cambio de pestaña, hiccup del GC) la advección salta más de una celda y la simulación explota. Es un clamp de estabilidad, no un limitador de fps.
- `splat()` escribe en **velocity y dye en dos pasadas**, reutilizando el mismo programa y cambiando el uniform `color`. En la pasada de velocidad, `color.xy` transporta `(dx, dy)`.
- El `radius` del splat se compara contra coordenadas UV con `p.x *= aspect`. Por eso los valores útiles son del orden de `1e-3`; la conversión es `cfg.splatSize * 0.0012`.
- `initFramebuffers()` **descarta el contenido**. Se llama en resize y al mover los faders de resolución. Cambiar la resolución limpia la pantalla — es esperado.
- Los framebuffers viejos no se liberan con `deleteTexture`/`deleteFramebuffer`. Con muchos cambios de resolución seguidos se acumula memoria GPU hasta que el GC del navegador la recoge. **Deuda técnica conocida** — ver sección 8.

---

## 5. El pipeline de audio

```
fuente → AnalyserNode (fftSize 2048, smoothing 0.72) → getByteFrequencyData → bandas
```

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
| agudos | vorticidad + chispas | `curlAmt = cfg.curl * (0.42 + treble * 2.1)` |
| nivel general | disipación **inversa** | `dissAmt = cfg.dissipation * (1.35 - rms * 0.85)` → en el silencio la tinta se disuelve, en el drop se acumula |
| onset | salto de emisor + mancha grande | el emisor cambia su offset de fase y aparece una mancha en posición aleatoria |

### Emisores

Dos puntos que recorren la pantalla con sumas de senos de frecuencias inconmensurables (`0.31/0.21` y `0.23/0.29` más armónicos), lo que evita que el recorrido se vea periódico. Cada uno guarda su posición anterior; la diferencia da la dirección del empuje, así la tinta sale con la inercia del recorrido.

Sin audio, `emit()` entra en modo reposo: manchas suaves con 9 % de probabilidad por frame. El lienzo nunca queda quieto.

---

## 7. Parámetros

`BASE` son los valores de fábrica, `cfg` es la copia viva que editan los faders. El botón "Valores base" hace `Object.assign(cfg, BASE)`.

```js
simRes: 192      // resolución de la simulación
dyeRes: 1024     // resolución de la tinta
dissipation: 1.0 // decaimiento de la tinta
viscosity: 0.3   // decaimiento de la velocidad
pressure: 0.8    // retención de presión entre frames
iterations: 20   // iteraciones de Jacobi
curl: 26         // vorticity confinement base
splatSize: 0.28
sensitivity: 1.4
force: 1.0
hueDrift: 0.35
```

**Recetas útiles:**
- Más cerca de la referencia visual (tinta que se acumula en capas): `dissipation ≈ 0.4`, `curl ≈ 45`
- Más nítido y sin costo extra: subir solo `dyeRes` a 1536
- Bajón de fps: bajar `iterations` a 12 antes que tocar `simRes`

Agregar un fader nuevo = una entrada en el array `faders` (id del `<input>`, id del `<span>` del valor, clave de `cfg`, formateador) más el markup correspondiente. El binding se arma solo en el loop de abajo.

---

## 8. Estado y próximos pasos

### Deuda técnica conocida
- `initFramebuffers()` no libera los recursos GL anteriores.
- No hay ruta de export/grabación.
- La captura de pestaña pide `video: true` porque los navegadores no dan audio sin video en `getDisplayMedia`; el track de video se corta inmediatamente después, pero el diálogo igual pide elegir una pantalla.

### Próximos pasos, en orden de valor
1. **Paletas fijas en vez de hue rotando.** El arcoíris es lo que más aleja el resultado de la referencia. Una rampa azul→blanco→rojo indexada por energía se acercaría bastante más. Es el cambio de mayor impacto visual por menor esfuerzo.
2. **Presets guardables** (JSON del objeto `cfg`, serializado a un archivo o a la URL como hash).
3. **Grabación** vía `canvas.captureStream()` + `MediaRecorder`, mezclando la pista de audio del stream para que el video salga sincronizado.
4. **Modo pantalla completa sin panel** para presentar.
5. Modularizar en archivos separados recién cuando 1–4 estén hechos.
