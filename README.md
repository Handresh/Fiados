# Fiados

Cuaderno de almacén para registrar compras fiadas. Cada registro guarda el nombre del vecino, la fecha y los productos con su precio de línea en pesos chilenos. El historial y los indicadores responden al mes seleccionado. La opción «Todos los meses» muestra el total general.

## Uso e instalación

1. Abre [Fiados en GitHub Pages](https://handresh.github.io/Fiados/).
2. En iPhone, usa Safari y elige **Compartir → Añadir a pantalla de inicio**. En Android, usa Chrome y elige **Instalar aplicación** o **Añadir a pantalla de inicio** en el menú.
3. Después de la primera carga con conexión, la app puede abrirse y guardar registros sin conexión.

## Datos y respaldo

Fiados guarda los registros en IndexedDB dentro del navegador o la app instalada. Cada instalación lleva su propio cuaderno. Usa **Respaldo → Descargar copia** para guardar un archivo JSON en un lugar seguro. Para recuperar o trasladar los registros, usa **Importar copia**. Puedes importar la misma copia varias veces sin duplicar sus fiados.

## Vista local

Desde la carpeta del proyecto, sirve los archivos con `npx --yes serve .` y abre la dirección local que indica el comando. El service worker requiere HTTPS o localhost.

## Publicación

GitHub Pages sirve la raíz de la rama `main`. Para publicar cambios en los archivos de la app, incrementa la versión de `cacheName` en `sw.js`. La nueva versión se activa cuando se cierran las pestañas o instancias que siguen usando la anterior.
