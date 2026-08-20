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

Los **números son escenas** y las **letras modifican**. Es el reparto que
aguanta que aparezcan modos o paletas nuevos sin correr todo de lugar.

| Tecla | Acción |
|---|---|
| `1` … `5` | Escena: Tinta · Pavel · Espectro · Humo · Centro |
| `N` | Escena siguiente |
| `M` | Modo siguiente: orgánico · espectral · centro |
| `P` | Paleta siguiente: Pavel · Tinta · Arcoíris |
| `T` | Tap tempo: marcá el pulso con la tecla |
| `Espacio` | Marcar el 1 del compás |
| `A` | Volver al tempo automático |
| `D` | Dinámica: subidas y drops |
| `B` | Bloom |
| `S` | Sunrays |
| `↑` `↓` | Sensibilidad |
| `F` | Pantalla completa |
| `H` | Mostrar u ocultar el panel |
| `C` | Limpiar el lienzo |
| `R` | Volver a los valores base |
| `?` | La lista de atajos, en pantalla |

Cada atajo muestra una confirmación breve en pantalla, para poder operar con
el panel oculto. Además: **arrastrar sobre el lienzo** inyecta tinta y empuje,
y **clic en el encabezado "Fluid"** pliega el panel dejando la barra visible.

## Tocar en vivo

Para proyectar durante un set, con la laptop y el proyector como pantalla
extendida.

### Antes de empezar

1. **Elegí la entrada de audio** en el desplegable, debajo de los tres botones
   de fuente. Las opciones aparecen sin nombre hasta que concedas el permiso
   del micrófono: apretá *Micrófono* una vez y la lista se completa sola. Si
   enchufás una interfaz con la página ya abierta, aparece sin recargar.

   La mejor señal es el **booth out o record out del mixer a una interfaz USB**.
   Un micrófono apuntando a la sala también sirve, pero trae reverb, ruido de
   la gente y la compresión del PA, así que la detección de golpe pierde
   precisión.

2. **Ajustá el nivel** mirando los medidores. Si alguna banda se pone **roja**,
   la señal entra saturada: todo se pega al máximo, el visual pierde dinámica y
   deja de responder a los matices. Bajá la *Sensibilidad* hasta que los picos
   queden justo por debajo. El número muestra el valor real, así que un 340 te
   dice cuánto te pasaste.

   Si no vas a poder estar encima, prendé la **Ganancia automática**: adapta la
   sensibilidad sola, con una constante de tiempo de 10 segundos para no
   bombear al ritmo de la música.

3. **Arrastrá la ventana al proyector** y recién ahí apretá `F`. La pantalla
   completa va al display donde está la ventana. El panel se oculta solo y el
   cursor desaparece a los dos segundos.

### Durante el set

Mirá el contador del encabezado: muestra `fps`, milisegundos por frame y el
**peor frame de los últimos 10 segundos**. Ese último número es el que avisa
del recalentamiento antes de que se note a simple vista. Si empieza a subir,
apagá *Sunrays* primero — su máscara se calcula a resolución de tinta completa
y es el pase más caro del post-procesado. Después *Bloom*.

Si el tempo que muestra el panel no es el del tema —puede pasar en una mezcla
larga, con dos temas sonando a la vez— marcalo con `T` y seguí. Si el 1
quedó corrido, `Espacio` sobre el 1.

Si se corta la entrada de audio, el visualizador lo detecta y reintenta solo
hasta ocho veces, avisando en el panel. Si se pierde el contexto de video,
se recupera solo sin recargar.

### Checklist previa a una fecha

- [ ] Probar **con el hardware real**: la interfaz, el proyector y la laptop que
      vas a llevar.
- [ ] Dejarlo corriendo **20 minutos como mínimo** con música y mirar los fps al
      final. La mayoría de los problemas aparecen con las horas y el calor, no
      en el primer minuto.
- [ ] Confirmar que la pantalla no se apaga sola. El visualizador pide un wake
      lock, pero verificalo igual.
- [ ] Verificar que la fuente de audio quedó bien elegida **después** de
      enchufar todo, no antes.

## Escenas

Cinco paquetes de parámetros con nombre, en `1` a `5` o con `N` para ir
pasando. Un set largo con un solo look se hace pesado, y tocar ocho faders en
vivo no es una opción.

| Escena | Qué es |
|---|---|
| **Tinta** | La referencia: azul y rojo, tinta que se acumula en capas, filamentos finos. |
| **Pavel** | El look del proyecto original: color rotando por todo el círculo. |
| **Espectro** | Modo espectral con la rampa de tinta: la armonía a la vista. |
| **Humo** | Manchas anchas, poca vorticidad, mucha disolución. Para partes tranquilas. |
| **Centro** | El disco con la imagen, el espectro alrededor y los rayos saliendo. |

**El cambio espera al 1 de la próxima frase**, no entra en cualquier momento:
cambiar en la mitad de un compás se ve como un error de la máquina y cambiar
en el 1 se ve como parte de la música. El panel dice cuántos pulsos faltan.
Si hay apuro, apretá la misma tecla otra vez y entra ya. Sin tempo enganchado
el cambio es inmediato.

Apretar la escena que ya está puesta la vuelve a aplicar, que es la forma de
deshacer los faders que moviste a mano sin acordarte de cuáles.

Las escenas **no tocan** la sensibilidad, la respuesta, la ganancia automática
ni la dinámica: eso es calibración de la entrada, se ajusta una vez por sala y
no por tema. Tampoco las resoluciones, porque cambiarlas vacía los búferes y
el lienzo parpadea.

## Cómo entra la música

Tres modos, con `M`. Cambian de dónde sale la música dentro del lienzo.

- **Orgánico** — dos emisores recorren la pantalla y los graves los empujan.
  Es el modo original: lee el groove y el peso, y con eso alcanza para
  percusión y para música densa donde no hay una melodía que seguir.
- **Espectral** — cada banda entra por su lugar en un anillo, de graves a
  agudos. Un acorde deja tres o cuatro chorros a la vez y un barrido de filtro
  los corre alrededor; el centroide sube y baja el anillo entero, así que
  abrir un filtro levanta la imagen. Es el modo para música con melodía o
  armonía a la vista.
- **Centro** — el formato de los canales de música: un disco con tu imagen en
  el medio, el espectro dibujado alrededor y los rayos saliendo hacia afuera.
  Ver abajo.

En orgánico y espectral la percusión es la misma —es el esqueleto rítmico, no
el color del tema—; en centro sale toda del anillo, porque una mancha en
posición al azar rompe la composición radial y se lee como un error.

Solo entran los **picos** del espectro, no las 24 bandas: un pico es una nota
o una parcial, y el resto es la falda del mismo sonido. El fader **Umbral del
espectro** decide cuánto tiene que sobresalir una banda para entrar —más alto,
menos chorros y más limpio; más bajo, más detalle y más riesgo de que se
mezcle todo a gris—. Entran seis a la vez como máximo.

## El modo Centro

El espectro se dibuja alrededor de un disco: **el grave arriba y el agudo
abajo, espejado**, así que la figura queda simétrica y se lee como una forma en
vez de como ruido. Los picos del espectro estiran el contorno y disparan rayos
hacia afuera; el bombo expande el anillo entero, la caja lo abre en dos lóbulos
y los hats chispean sobre el borde.

En el panel, el grupo **Centro** (solo aparece en este modo):

- **Elegir imagen** — tu logo o foto, recortada en círculo dentro del disco.
  Queda guardada en el navegador, así que no hay que volver a cargarla en cada
  arranque. **Quitar** la borra.
- **Disco del centro** — el radio del agujero. La imagen lo sigue sola.
- **Radio del anillo** — dónde vive el contorno en reposo.
- **Amplitud del espectro** — cuánto lo deforma la música.

Un detalle que se nota si se toca: **los rayos están pintados, no simulados**.
La simulación de fluidos es incompresible y la proyección de presión borra
justo el flujo radial, así que empujar hacia afuera mueve la tinta pero nunca
deja los rayos largos. El fluido igual hace lo suyo: los ondula y los deshilacha.

## Tempo

El panel muestra el tempo estimado en BPM, cuatro puntos con la posición dentro
del compás —el primero, más grande, es el 1— y el compás dentro de la frase de
cuatro. La lectura se apaga cuando no hay enganche: eso es información, dice
que el visual no está sobre la grilla.

Engancha solo, en uno o dos segundos, y sigue los cambios de tempo. Dos cosas
quedan a mano porque la música no da la información para resolverlas:

- **Dónde cae el 1.** En un cuatro por cuatro los cuatro pulsos suenan casi
  igual. Apretá `Espacio` sobre el 1 y el compás se alinea; no hace falta
  precisión, toma el pulso más cercano.
- **El tempo cuando no hay percusión.** En una intro de pads no hay pulso que
  medir. Marcá cuatro golpecitos con `T` y el reloj queda puesto a mano
  hasta que aprietes `A`.

Un tempo puesto con el tap sobrevive a que se corte la entrada de audio.

## Subidas y drops

El visualizador sigue la forma del tema, no solo el instante. El panel muestra
en qué sección cree que está —**Normal**, **Bajón**, **Subida**, **Drop**— y
cuánta tensión lleva acumulada.

- En el **bajón** —cuando se va el bombo— afloja la inyección y sube la
  disolución: el lienzo se vacía y queda respirando.
- En la **subida** acumula: más vorticidad, menos disolución, la tinta se
  queda y se enrosca.
- En el **drop** suelta todo de una vez, con un empuje radial desde el centro.
  Es casi todo empuje y poca tinta nueva: lo que se ve salir es lo que la
  subida acumuló.

El drop llega medio segundo tarde y es a propósito: un drop se define por lo
que viene después —el bombo que vuelve y se queda— y no por el instante en que
arranca. Sin esa espera, el cuerpo de una caja en un redoble dispara drops
falsos en la mitad de la subida.

Se apaga con `D` si preferís una respuesta pareja todo el tiempo.

## Ajustes

El panel muestra el nivel de graves, medios, agudos y nivel general, más un LED
que se enciende con cada golpe detectado y la lectura de tempo. Debajo hay cuatro grupos de controles:

- **Escena** — los cinco paquetes con nombre.
- **Cómo entra la música** — el selector de modo y el umbral del espectro.
- **Centro** — la imagen del disco y los radios del anillo (solo en modo centro).
- **Reacción al audio** — sensibilidad, ganancia automática, dinámica, respuesta (cuánto
  suaviza el análisis: más bajo reacciona más rápido pero tiembla más), fuerza
  del golpe, tamaño de la mancha y filamentos.
- **Color** — el selector de paleta y la velocidad a la que se mueve el color.
- **Fluido** — disolución, viscosidad y las dos resoluciones.
- **Post-procesado** — bloom y sunrays, con intensidad, umbral y fuerza.

### Paletas

- **Pavel** — la del proyecto original: un color de saturación plena que va
  rotando por todo el círculo de tonos.
- **Tinta** — una rampa azul → blanco → rojo indexada por la energía del audio.
  Es la que se acerca a la referencia de tinta en agua.
- **Arcoíris** — el tono sale del ángulo alrededor del centro. Está pensada
  para el modo Centro, que es donde el ángulo significa algo.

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
