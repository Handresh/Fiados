# Fiados

Cuaderno de almacén para registrar compras fiadas. Cada registro guarda el nombre del vecino, la fecha y los productos con su precio de línea en pesos chilenos. Puedes filtrar el historial por mes y vecino.

En **Nuevo fiado**, escribe el nombre de un vecino nuevo o elige uno ya registrado del desplegable. Puedes buscar nombres sin escribir los acentos.

En **Pagos**, junto a **Nuevo fiado**, selecciona un vecino para ver lo que adeuda. Elige **Abono** para ingresar un monto menor al saldo o **Pago total** para completar el monto automáticamente. Los pagos quedan fechados y aparecen en el historial.

El **Total fiado pendiente** suma el saldo de todos los meses y se reduce con cada pago. Si filtras por vecino, muestra solo su saldo. El filtro de mes cambia los movimientos y el importe de las compras fiadas que aparecen en el historial.

## Uso e instalación

1. Abre [Fiados en GitHub Pages](https://handresh.github.io/Fiados/).
2. En iPhone, usa Safari y elige **Compartir → Añadir a pantalla de inicio**. En Android, usa Chrome y elige **Instalar aplicación** o **Añadir a pantalla de inicio** en el menú.
3. Después de la primera carga con conexión, la app puede abrirse y guardar registros sin conexión.

## Datos y respaldo

Al crear el negocio, registra su razón social. En el cuaderno compartido, cada trabajador entra con su propio correo y ve la razón social del negocio al que pertenece. La cuenta que crea el negocio administra el equipo en **Trabajadores**. El administrador escribe el correo del trabajador y copia el enlace de invitación para compartirlo. El trabajador usa ese correo, lo verifica y acepta la invitación. Los accesos se pueden retirar y cada movimiento conserva el correo de quien lo registró.

En **Cuenta**, cada persona puede editar el nombre que se muestra junto a sus fiados y pagos, incluidos los registros anteriores. Mientras un trabajador no tenga nombre registrado, el historial muestra su correo.

Los fiados anotados sin conexión desde una cuenta que ya abrió su cuaderno quedan pendientes en ese dispositivo hasta sincronizarse. Los pagos necesitan conexión para confirmar el saldo vigente. Los permisos, el registro de quién hizo el movimiento y la actualización del saldo se comprueban en Firestore.

El administrador puede usar **Respaldo → Descargar XML** para guardar los fiados y pagos en un archivo `fiados-AAAA-MM-DD.xml`. **Importar copia** acepta ese formato y los respaldos JSON de versiones anteriores. Si guardabas los fiados en la app local, abre Fiados con la cuenta administradora en ese mismo dispositivo y usa **Respaldo → Importar datos de este dispositivo**. Puedes repetir la importación sin duplicar registros.

El XML usa UTF-8 y contiene `<fiados version="1" moneda="CLP">`, con una sección `<compras>` para los productos fiados y una sección `<pagos>` para abonos y pagos totales. Cada movimiento incluye su identificador y fecha `AAAA-MM-DD`. Los montos se expresan en pesos chilenos enteros. En copias con caracteres de texto incompatibles con XML 1.0, el campo de nombre utiliza el atributo `codificacion="json"` y su contenido es una cadena JSON.

## Vista local

Desde la carpeta del proyecto, sirve los archivos con `npx --yes serve .` y abre la dirección local que indica el comando. El service worker requiere HTTPS o localhost.

Para prototipos con datos ficticios, arranca Firebase Authentication y Firestore con `npx firebase-tools emulators:start --project demo-fiados --only auth,firestore`. Sirve la app en localhost y abre la dirección con `?emulador=1`. La consola del emulador muestra los enlaces de verificación de correo.

## Publicación

GitHub Pages sirve la raíz de la rama `main`. Para publicar cambios en los archivos de la app, incrementa la versión de `cacheName` en `sw.js`. La nueva versión se activa cuando sus archivos terminan de descargarse y se muestra al recargar. La activación no recarga una página que ya está abierta.

El proyecto de producción usa Firebase Authentication por correo y contraseña y Firestore de edición Standard en Santiago, Chile. Las reglas están en `firestore.rules` y se publican con `firebase deploy --only firestore:rules --project fiados-handresh`.
