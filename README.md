# Marketplace Plus

Extensión de Chrome que arregla lo que molesta de **Facebook Marketplace** sin reemplazarlo: todo pasa
dentro de la página nativa, sobre la búsqueda y los filtros de siempre. No hay ventanas aparte,
cuentas ni suscripciones.

![Grilla con títulos completos, fotos sin recorte y marca de visto](docs/img/grilla.png)

## Qué hace

### Títulos que faltaban, completos
Marketplace no muestra el título en muchas tarjetas, y cuando lo muestra lo corta con "…".
La extensión lee el título de los datos que la página ya descargó y lo muestra **siempre y entero**.

### Fotos sin recorte
Las miniaturas vienen recortadas desde los servidores de Facebook, así que muchas veces se ve medio auto.
La extensión pide la foto original de cada publicación visible y la muestra **entera**, con franjas a los
costados si hace falta.

### Marca de "visto"
Las publicaciones que ya abriste llevan **✓ Visto** y la foto atenuada, para no volver a entrar a lo mismo.

### Vista rápida, sin salir de la búsqueda

![Publicación abierta en la vista rápida](docs/img/vista-rapida.png)

Al tocar una publicación, se abre en un **diálogo grande encima de la búsqueda**, en vez de cargar otra
página. Al cerrarlo la búsqueda sigue exactamente donde estaba, con el mismo scroll y los mismos
resultados.

- **Galería** con todas las fotos sin recorte, flechas y miniaturas. Al tocar la foto se abre a
  **pantalla completa**: la rueda hace zoom hacia el cursor, arrastrando se mueve la foto, doble clic
  acerca y las flechas (botones o teclado) cambian de foto.
- **Descripción completa**, sin "Ver más", con los detalles (estado, etc.) y el vendedor.
- **Sin mapa.** Basta con la ciudad y hace cuánto se publicó.
- **‹ Anterior / Siguiente ›** (o ↑ / ↓) para recorrer los resultados sin cerrar el diálogo. La
  siguiente publicación se carga de antemano, así abre al instante.
- Si el vendedor la publicó varias veces, se listan las otras para abrirlas ahí mismo.
- **Enviar mensaje** abre la publicación de Facebook en otra pestaña, para escribirle al vendedor sin
  perder la búsqueda. También está **Copiar enlace**.
- Si Facebook no responde, se puede **Reintentar** ahí mismo o abrirla en Facebook.
- Se cierra con Esc, con la ×, tocando afuera o con **Atrás** del navegador.
- **Ctrl/Cmd + clic** o clic del medio siguen abriendo la página de Facebook. Y desde el panel se puede
  volver al comportamiento de siempre ("Al abrir una publicación: Página").

### Panel en la barra lateral

<img src="docs/img/panel.png" alt="Panel de la extensión en la barra lateral" width="360" align="right">

Debajo del buscador nativo (o arriba de los resultados, si la ventana es angosta):

- **Alcance: Cerca · Todo el país.** Para buscar algo raro en todo el país sin probar ciudades y radios
  a mano. Se mantiene en cada búsqueda nueva. "Cerca" es el radio que tengas en Facebook.
- **Búsqueda estricta: No · Título · Título + descripción.** Marketplace devuelve cualquier cosa ("honda
  civic" trae Corolla y Accord). En modo estricto solo quedan las publicaciones que tienen **todas** las
  palabras buscadas en el título, o también en la descripción. Compara palabras enteras ("gol" no es
  "Golf"), sin distinguir tildes, plurales ni guiones ("F-100" es "f100"). Muestra cuántas ocultó.
- **Repetidas: Agrupar · Mostrar.** Junta las publicaciones que el mismo vendedor repite.
- **Al abrir una publicación: Vista rápida · Página.**
- Al pie: cuántos pedidos le hizo hoy la extensión a Facebook y cuántos datos salieron de la caché.

<br clear="right">

### Todo el país, filtrado por provincia

![Chips de provincias arriba de los resultados, con Buenos Aires elegida](docs/img/provincias.png)

Arriba de los resultados aparece una fila de **chips con cada provincia y cuántas publicaciones tiene**,
de mayor a menor. Tocando una se ven solo las de esa provincia; "Todas" vuelve a mostrar todo. Las
cantidades se actualizan a medida que llegan resultados y respetan la búsqueda estricta y las
repetidas. La fila queda fija arriba al hacer scroll, y la provincia elegida se mantiene al cambiar
otros filtros. Si no entran todas, "Ver todas" despliega el resto.

Filtrar (en vez de reordenar la grilla en grupos) mantiene la página corta, así Facebook sigue
cargando resultados solo: Marketplace solo pide más cuando el final de la página está cerca.

**Cómo funciona el alcance:** la primera tanda de resultados la arma el servidor de Facebook, con un tope
de 500 km que no se puede cambiar. Las siguientes las pide la página, y ahí la extensión corrige el
radio: todo el país, o el tuyo si elegiste "Cerca" (Facebook las pedía con 500 km aunque hubieras
elegido 20). La limitación: si en la primera tanda no hay ningún resultado, Facebook no sigue buscando
más lejos. El panel lo avisa, y la salida es cambiar la ciudad en el filtro de ubicación.

### Publicaciones repetidas

| En la grilla | Al tocar "Ver las N" |
|---|---|
| ![Publicaciones repetidas apiladas en una sola tarjeta](docs/img/repetidas.png) | ![Diálogo con todas las publicaciones repetidas](docs/img/repetidas-dialogo.png) |

Cuando un vendedor publica lo mismo varias veces, queda **una sola tarjeta** (la más nueva de las que
pasan los filtros), dibujada
como una **pila** con las demás asomando atrás. El botón **Ver las N** abre un diálogo con todas: foto,
título, precio, lugar, hace cuánto se publicó y si ya la viste. Se cierra con Esc, con la × o tocando
afuera.

Dos publicaciones son iguales si son del mismo vendedor, el precio es parecido y un título contiene al
otro (sin contar palabras como "vendo" o "urgente"). Nunca si difieren en el año, el rodado u otro
número, o en el lado (izquierda/derecha): es peor esconder un auto distinto que mostrar uno repetido.

También avisa:
- **⚠ Aviso copiado:** otro vendedor publicó exactamente el mismo título y precio, algo típico de
  estafas y revendedores.
- **↻ Ya viste una igual:** el mismo vendedor tiene otra publicación igual que ya abriste, aunque haya
  sido en otra búsqueda u otro día.

## Cuidado con los pedidos a Facebook

Las fotos sin recorte, las descripciones y el detalle de la vista rápida se le piden a Facebook, uno
por publicación. Para no abusar:

- **Caché con vencimiento:** las descripciones se guardan 7 días, el detalle de la publicación 1 día,
  y las fotos hasta que vence su URL firmada. Volver a la misma búsqueda o a una publicación ya
  abierta no genera pedidos nuevos.
- **Un pedido sirve para varias cosas:** la galería trae también la foto principal, y el detalle trae
  la descripción, así que no se piden por separado.
- **Lo que pedís vos va primero:** al abrir una publicación, sus datos pasan adelante en la cola.
- **Siempre se puede forzar:** la vista rápida muestra cuándo se consultaron los datos ("🕒 Datos
  consultados hace 3 h") con un botón **Actualizar** que los vuelve a pedir sin usar la caché. Al pie
  del panel, **Vaciar caché** borra todo lo guardado y recarga la búsqueda.
- **Límite de ritmo:** como máximo 3 pedidos a la vez y uno cada 400 ms. Si Facebook falla o limita,
  la extensión espera cada vez más (hasta 2 minutos). Con la pestaña oculta no pide nada.
- **Descargas mínimas:** la descripción viene en una respuesta de unos 250 KB, casi todo código de la
  página. La extensión corta la descarga apenas llegan los datos.
- Solo se pide la descripción de las publicaciones cuyo título no coincide con la búsqueda, y solo en
  el modo "Título + descripción".

## Instalación

1. Descargá o cloná este repositorio.
2. Abrí `chrome://extensions` y activá el **Modo de desarrollador**.
3. Tocá **Cargar descomprimida** y elegí la carpeta del repositorio.
4. Entrá a Marketplace y buscá algo.

## Privacidad

Todo queda en tu navegador, en el almacenamiento de la extensión: las publicaciones vistas, las
preferencias y la caché. La extensión no tiene servidor y no manda datos a ningún lado. Los únicos
pedidos que hace son a Facebook, con tu propia sesión, los mismos que haría la página al abrir cada
publicación.

## Cómo está hecha

| Archivo | Qué hace |
|---|---|
| `inject.js` | Corre dentro de la página. Lee los datos que descarga Marketplace, corrige el radio de los pedidos y modifica la grilla nativa. |
| `styles.css` | Estilos de títulos, fotos, etiquetas y panel. |
| `bridge.js` | Puente entre la página y `chrome.storage`. Facebook borra de `localStorage` las claves que no reconoce, así que los datos se guardan del lado de la extensión. |
| `dev-reload.js`, `dev-ping.js` | Solo para desarrollo: recargan la extensión sola cuando cambian sus archivos. Hay que sacarlos (junto con su entrada en `manifest.json`) antes de publicarla. |

La grilla de Facebook está hecha con React y dibuja solo las tarjetas visibles. Por eso la extensión
nunca mueve nodos de Facebook: oculta celdas con CSS y agrega los chips y las etiquetas como elementos
propios.

Los datos de las publicaciones llegan por tres caminos: el JSON de la página al cargarla, las respuestas
de `/api/graphql/` y, al buscar desde el buscador de Marketplace, `/ajax/route-definition/`.

> Facebook cambia su código seguido. Si algo deja de funcionar, lo más probable es que haya cambiado
> el nombre o la forma de alguna consulta interna (`CometMarketplaceSearchContentPaginationQuery`,
> `MarketplacePDPContainerQuery`, `MarketplacePDPC2CMediaViewerWithImagesQuery`).
