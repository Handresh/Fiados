# Fiados

Cuaderno de almacén para registrar compras fiadas. Cada registro guarda el nombre del vecino, la fecha y los productos con su precio de línea en pesos chilenos. Puedes filtrar el historial por mes y vecino.

En **Pagos**, junto a **Nuevo fiado**, selecciona un vecino para ver lo que adeuda. Elige **Abono** para ingresar un monto menor al saldo o **Pago total** para completar el monto automáticamente. Los pagos quedan fechados y aparecen en el historial.

El **Total fiado pendiente** suma el saldo de todos los meses y se reduce con cada pago. Si filtras por vecino, muestra solo su saldo. El filtro de mes cambia los movimientos y el importe de las compras fiadas que aparecen en el historial.

## Uso e instalación

1. Abre [Fiados en GitHub Pages](https://handresh.github.io/Fiados/).
2. En iPhone, usa Safari y elige **Compartir → Añadir a pantalla de inicio**. En Android, usa Chrome y elige **Instalar aplicación** o **Añadir a pantalla de inicio** en el menú.
3. Después de la primera carga con conexión, la app puede abrirse y guardar registros sin conexión.

## Datos y respaldo

Fiados guarda los registros en IndexedDB dentro del navegador o la app instalada. Cada instalación lleva su propio cuaderno. Usa **Respaldo → Descargar copia** para guardar un archivo JSON con los fiados y los pagos. Para recuperar o trasladar los registros, usa **Importar copia**. La app también acepta copias de la primera versión. Puedes importar la misma copia varias veces sin duplicar sus registros.

## Vista local

Desde la carpeta del proyecto, sirve los archivos con `npx --yes serve .` y abre la dirección local que indica el comando. El service worker requiere HTTPS o localhost.

## Publicación

GitHub Pages sirve la raíz de la rama `main`. Para publicar cambios en los archivos de la app, incrementa la versión de `cacheName` en `sw.js`. La nueva versión se activa cuando se cierran las pestañas o instancias que siguen usando la anterior.
