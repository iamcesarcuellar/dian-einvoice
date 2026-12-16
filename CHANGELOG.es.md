# Registro de cambios

[English](CHANGELOG.md) · **Español**

<!-- Traducción de CHANGELOG.md con SHA-256 32b25e88201430e68625c52651ce200674c37d3fb4be6ae8099f84ab8c8069cd. make docs-stamp actualiza esta línea cuando la traducción ya sigue al original. -->

Aquí se registran todos los cambios notables de dian-einvoice. El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/), y las versiones siguen el [Versionado Semántico](https://semver.org/lang/es/spec/v2.0.0.html).

## [Sin publicar]

Las dependencias al día, con todos los avisos altos y críticos cerrados. La auditoría del backend no encuentra ningún aviso. La nube emulada ya no deja una imagen de Docker en cada compilación, y `make clean-images` borra lo que dejaron las compilaciones anteriores. `make cloud-check` espera cada webhook antes de contarlos. El PDF en español escribe en una línea la etiqueta de la fecha de vencimiento, y los textos en español ya no dicen "salud" para hablar del estado de un servicio. Un formulario ya no da por guardado un texto antes de enviarlo, ni lo pierde sin la pregunta "¿Salir sin guardar?". La pregunta ahora también sale antes de que un cambio de empresa o el cierre de sesión cambien algo, y los datos que se cargan de nuevo ya no reemplazan el texto sin enviar que el usuario todavía puede guardar. Quince registros de decisión, en inglés y en español, explican cada uno una decisión de diseño, y `make docs-check` revisa su forma. Diez pruebas nuevas del backend revisan lo que cuatro de ellos decían que ninguna prueba revisaba. Dieciséis más revisan partes de la API del núcleo que ninguna prueba recorría. `make coverage` mide qué líneas del código del backend ejecutan sus pruebas, y docs/es/coverage.md las publica por módulo, con los comandos de revisión y los datos de ejemplo en filas propias. Cada módulo del núcleo tiene un umbral, con la regla que da docs/es/coverage.md. Un trabajo nuevo del CI, Coverage, revisa las cifras publicadas. `make load` corre una prueba de carga contra el stack local, en un proyecto de compose propio, y el CI corre unos segundos de ella. Frases de la documentación, de la referencia de la API y de los comentarios del código, la ayuda de un objetivo de make y el nombre de un paso del CI ahora dicen lo que hace el código. Ninguna funcionalidad nueva: la API es la misma, y su referencia cambia en una frase.

### Seguridad y dependencias

- `make security` vuelve a pasar: ninguna de sus seis auditorías encuentra un aviso alto o crítico.
- El backend pasa a laravel/framework 13.46.0, que cierra GHSA-c25c-x5r7-2v5m (alto), y a symfony/http-kernel 8.1.12, que cierra CVE-2026-133743 (alto).
- El backend también pasa a symfony/http-foundation, symfony/mailer y symfony/routing 8.1.12, guzzlehttp/guzzle 8.6.4, guzzlehttp/psr7 3.6.1, league/commonmark 2.10.9 y nesbot/carbon 3.15.2. Con ellos, `composer audit` no encuentra ninguno de los 22 avisos moderados y bajos que reportaba.
- El backend pasa a laravel/octane 2.27.0, que cierra GHSA-g244-w449-jcx7 (moderado), y a laminas/laminas-diactoros 3.10.1, que cierra GHSA-j3w3-jvjp-wgcf (moderado). Ninguno de los dos es una dependencia directa: bref/laravel-bridge pide Octane, y Octane pide Diactoros. Nada más cambia en el archivo de bloqueo. `make security` ignora los avisos moderados y bajos, y pasaba con los dos. Ahora `composer audit` no encuentra ningún aviso.
- El backend pasa a vlucas/phpdotenv 5.8.1, que cierra GHSA-v37r-475v-c294 y GHSA-3jfq-76j9-qmgg (bajos). Con cualquiera de los dos, leer un archivo `.env` podía gastar procesador de más: uno por los valores que ocupan varias líneas, el otro por las referencias anidadas a variables. No es una dependencia directa: la pide laravel/framework. Nada más cambia en el archivo de bloqueo. `make security` ignora los avisos bajos, y pasaba con los dos. Con la 5.8.1, `composer audit` vuelve a no encontrar ningún aviso.
- El backend pasa a aws/aws-sdk-php 3.411.1, y sus pruebas a phpunit/phpunit 13.5.1.
- cross-spawn 7.1.2 cierra GHSA-ghv9-86vm-4v8m (crítico), GHSA-m6qr-m48x-3xhh y GHSA-w3gc-668g-rf8f (altos) en la aplicación web, el simulador, la app de CDK y las funciones. Lo trae ESLint en los tres primeros, y osls en las funciones.
- minimatch 11.0.12 cierra GHSA-3924-r96c-gp9w (bajo) en la aplicación web y el simulador. En la app de CDK, la copia que viene empaquetada dentro de aws-cdk-lib 2.278.0 se queda en la 11.0.9, así que npm audit todavía reporta ahí ese aviso bajo, hasta que la app de CDK pase a una aws-cdk-lib posterior.
- dompurify 3.5.1 cierra GHSA-hrxw-jjj6-2g2j (alto) en las herramientas de navegador del repositorio, que lo reciben a través de Mermaid.
- La aplicación web pasa a @lucide/vue 1.87.0, @tanstack/vue-query 5.108.4, @vueuse/core 15.1.0, reka-ui 2.12.0, vue 3.5.47, vue-i18n 11.4.25 y vue-router 5.6.1.
- Sus herramientas pasan a @types/node 26.6.11, @vitejs/plugin-vue 6.1.1, ESLint 10.16.0, eslint-config-prettier 10.1.9, eslint-plugin-vue 10.13.0, Prettier 3.10.2, Vite 8.4.1 y Vitest 5.1.2.
- El simulador pasa a ESLint 10.16.0 y @types/node 26.6.11. La app de CDK pasa a cdk-nag 3.1.0, ESLint 10.16.0, typescript-eslint 8.74.0 y @types/node 26.6.11.
- Las funciones pasan a osls 4.10.0 y al AWS SDK para JavaScript 3.1184.0, y sus herramientas a @types/node 26.6.11.
- El buzón local pasa a Mailpit v1.34.1, y el proxy de la nube emulada a nginx 1.31.10.

### Imágenes de Docker

- Cada `make cloud-up` después de un cambio en el backend dejaba en Docker la imagen anterior de las funciones. Una nueva compilación de las herramientas de la app de CDK o de las funciones dejaba la anterior sin etiqueta. Ahora el paso `functions` del despliegue borra las dos cuando todas las funciones ya corren la imagen nueva (`scripts/images.sh`). El registro de imágenes detrás del ECR del emulador guarda cada imagen subida, así que una reversión todavía puede tomar una anterior.
- `make clean-images` lista las imágenes que dejaron las compilaciones anteriores, cada una con lo que libera, luego las borra y dice cuánto liberó. `LIST=1` solo las lista. Conserva las imágenes `:latest` y la imagen de las funciones que está desplegada, nunca hace prune y nunca fuerza: una imagen que usa un contenedor se queda, y el comando lo dice.
- `make nuke` borra todas las imágenes construidas para este proyecto, como dice. Antes no alcanzaba las imágenes que nombra compose.yaml (la app de CDK, las herramientas de las funciones, las funciones y cfn-lint), la imagen de desarrollo del simulador ni las imágenes subidas al emulador.
- Una prueba corre `scripts/images.sh` contra un sustituto de Docker: lo que cada comando borra y conserva, una imagen que usa un contenedor, y ningún prune ni force. La corren `make cdk-check` y `make test`.

### Correcciones

- En el PDF en español, la etiqueta "Fecha de vencimiento" ocupaba dos líneas. La columna de las etiquetas en la caja de las fechas y el pago ahora es más ancha: el 38 % de la caja en vez del 34 %. Cada etiqueta de la caja cabe en una línea en los dos idiomas, y los valores conservan espacio para el más largo, una fecha de emisión en inglés en mayo. Nada más se mueve en la primera página. La única excepción es una factura en español cuya caja de las fechas y el pago es más alta que la del adquiriente: el resto de la página sube la línea que la etiqueta ya no ocupa.
- Los textos en español decían "salud" para hablar del estado de un servicio en seis sitios: README.es.md dos veces, docs/es/deployment.md, docs/es/infrastructure.md dos veces, y el resumen de la revisión de estado de la referencia de la API. Ahora dicen "estado", como el grupo Health de la referencia desde la 1.1.1. "Curso de seguridad y salud en el trabajo", de la demo, conserva la palabra en su sentido propio. docs/es/limitations.md también dejaba en inglés la revisión de estado de cada servicio, como "healthcheck", y ahora dice "revisión de estado", como el glosario.
- El editor de facturas daba por guardado parte del texto antes de enviarlo, y al salir no preguntaba nada. Lo escrito antes de que llegaran los rangos de numeración, los impuestos y las retenciones contaba como guardado cuando llegaban. Lo escrito en un borrador guardado mientras su guardado iba en camino contaba como guardado cuando volvía la respuesta. En un borrador nuevo, ese texto se perdía cuando el borrador abría en su propia dirección. Ahora lo escrito antes de que lleguen las opciones cuenta como cambio, en un borrador nuevo y en uno guardado: el editor compara el formulario con el documento tal como abrió, más los valores por defecto que traen las opciones. Después del guardado de un borrador guardado, lo compara con lo que ese guardado envió. Un borrador nuevo no admite escritura mientras se guarda, porque después abre en su propia dirección: sus campos se deshabilitan y el botón dice "Guardando…".
- Las otras páginas con la pregunta "¿Salir sin guardar?" siguen la misma regla al cargar y al guardar. El editor de pagos y el formulario de un contacto abren otra página al guardar, así que sus campos se deshabilitan mientras el guardado va en camino. El editor de pagos ahora también cuenta como cambio una fecha o un medio de pago nuevos. En la página del perfil, cada uno de sus dos formularios deshabilita sus campos mientras se guarda, y guardar uno ya no da por guardado lo escrito en el otro. La configuración de la empresa y la de la DIAN ya deshabilitaban sus campos al guardar, y muestran su formulario solo cuando llegan sus datos.
- La pregunta "¿Salir sin guardar?" no cubría el cambio de empresa ni el cierre de sesión. En un contacto, un documento o un pago, el cambio volvía a la lista, y la pregunta salía con la empresa ya cambiada. En la configuración de la empresa y en la de la DIAN, los datos de la otra empresa reemplazaban el formulario sin preguntar. Una empresa nueva se creaba y quedaba elegida antes de cualquier pregunta, y cerrar sesión terminaba la sesión antes de preguntar. Ahora el selector de empresas, la paleta de comandos, una empresa nueva y cerrar sesión preguntan primero, antes de que nada cambie. Seguir editando deja la misma empresa, la misma sesión y el mismo texto, y la siguiente petición a la API sigue siendo de la misma empresa. Salir pregunta una sola vez, y la aplicación termina donde terminaba: en la lista, desde un contacto o el editor de facturas; en los datos de la otra empresa, en la configuración de la empresa; en la página de inicio de sesión, después de cerrar sesión. Una empresa nueva se crea solo cuando el usuario eligió salir. El perfil es del usuario, sea cual sea la empresa: un cambio desde el selector de empresas lo deja como está, y no pregunta nada.
- Abrir otro contacto desde la página de un contacto reemplazaba sin preguntar el texto sin enviar: la página se quedaba y mostraba el otro contacto. Ahora la pregunta sale primero. Seguir editando conserva el primer contacto y su texto, y salir abre el otro contacto. Al abrirlo de nuevo, el primer contacto se ve como está guardado, sin el texto que se dejó.
- Cuando una página volvía a cargar sus datos y los encontraba cambiados, los datos nuevos reemplazaban el texto sin enviar: en el formulario de un contacto, en la configuración de la empresa y en la de la DIAN. La página del perfil conservaba el nombre que se estaba escribiendo, pero después nunca tomaba el nuevo. Ahora, mientras el formulario tiene texto que el usuario todavía puede guardar, los datos nuevos esperan. Llenan el formulario cuando ya no le queda texto sin enviar: cuando el texto se vuelve a escribir como estaba o, en el perfil, cuando se cambia la contraseña que se estaba escribiendo. Un guardado envía el formulario tal como está, sin los datos que esperaban, y después el formulario muestra lo que quedó guardado. La página de una nota nueva puede volver a leer su borrador prellenado mientras el editor está abierto. Si esa lectura fallaba, la página reemplazaba el editor, y lo escrito en él, con el error. Ahora el editor se queda.

### Revisiones

- `make cloud-check` falló en el CI de main: su conteo final encontró 122 eventos de webhook para 123 eventos de origen. Su paso de caos mata las funciones a mitad de trabajo. Si una función de webhooks muere antes de su commit, su mensaje queda oculto en la cola durante el tiempo de visibilidad de la etapa local, 60 s. Las facturas terminaron antes, y el conteo corrió antes de que el mensaje volviera. El evento de webhook que faltaba se escribió un minuto después de que murieran las funciones, y su webhook salió en el primer intento. La espera de la revisión ahora también espera a que cada evento que debe un webhook tenga su evento de webhook, dentro de su límite de 300 s, como ya hace `make cloud-drill`.
- El paso de la rotación ahora revisa que llegaron todos los webhooks debidos hasta ese momento, no solo que salieron bien los que ya estaban escritos. Antes de este arreglo encontraba 4 de los 6 webhooks que se le deben a cada par de facturas, y pasaba: la espera ya había terminado antes de que se escribieran los dos últimos. Una espera que termine antes de que lleguen todos los webhooks debidos ahora hace fallar este paso.
- Una prueba de la entrega lee con poppler la primera página de cuatro PDF en cada idioma: una factura a crédito, una de contado, una nota crédito y una nota débito. Dibuja cada uno con la fecha y la hora de emisión más anchas que escribe el producto, el 28 de mayo a las 23:59:59 en inglés, sea cual sea el día en que corran las pruebas. Cada etiqueta y cada valor de la caja de las fechas y el pago deben ocupar una línea. En la 1.1.1 la prueba encuentra en dos líneas la etiqueta de la fecha de vencimiento en español. Con la columna de las etiquetas al 40 %, encuentra en dos líneas esa fecha de emisión en inglés.
- El glosario de docs/es/README.md da "estado" para health, cuando se habla de un servicio, y pone "salud" entre las variantes que no usan los textos en español. Así, `make docs-check` falla cuando un documento o la referencia de la API en español dicen "salud". En la 1.1.1 encuentra los seis sitios de arriba.
- Cuatro pruebas de la aplicación web retienen las opciones o el guardado del editor de facturas, en un borrador nuevo y en uno guardado. Tres de ellas escriben mientras una respuesta está retenida, y ese texto debe contar como cambio. La cuarta revisa que los campos de un borrador nuevo no admitan escritura mientras se guarda. Dos pruebas escriben en los dos formularios de la página del perfil y guardan uno: sus campos no admiten escritura durante el guardado, y el texto del otro formulario sigue contando como cambio. Dos pruebas cubren el editor de pagos: una fecha nueva, sola, cuenta como cambio, y los campos no admiten escritura mientras se registra un pago. Una más revisa lo mismo al guardar un contacto nuevo. Antes de este arreglo, las nueve fallan.
- `make e2e` y `make cloud-e2e` corren una prueba nueva en el navegador con los mismos cuatro casos del editor de facturas. Retiene las respuestas de la API a las opciones y a los guardados hasta que las suelta, y borra su borrador al final. Antes de este arreglo, falla en su primer caso. docs/es/infrastructure.md, el README y los comentarios del Makefile la nombran con las otras pruebas en el navegador, y docs/es/limitations.md la cuenta entre las pruebas que envían un formulario.
- Doce pruebas de la aplicación web cubren las salidas de un formulario con texto sin enviar. Nueve escriben en el formulario de un contacto nuevo, luego cambian de empresa desde el selector o desde la paleta de comandos, crean una empresa o cierran sesión, y siguen editando o salen. La pregunta tiene que salir antes de que cambie la empresa, se cree una empresa o termine la sesión. Seguir editando no tiene que cambiar nada, y salir tiene que preguntar una sola vez. En la novena, la creación falla: el texto tiene que quedarse, y el siguiente intento tiene que volver a preguntar. La décima escribe en el perfil: un cambio desde el selector de empresas no pregunta nada, y cerrar sesión pregunta primero. La undécima abre otro contacto desde la página de un contacto. La duodécima deja un contacto por otro que todavía está cargando, y luego vuelve a abrir el primero: tiene que verse como está guardado. Antes de este arreglo, las doce fallan.
- Siete pruebas de la aplicación web vuelven a cargar los datos de una página mientras tiene texto sin enviar. En el formulario de un contacto, la configuración de la empresa, la de la DIAN y el perfil, los datos vuelven cambiados. En una nota crédito nueva, la segunda lectura de su borrador prellenado falla. El texto tiene que quedarse, y en el formulario de un contacto y en la configuración de la empresa, también el municipio que envía el formulario. En las cuatro primeras, los datos nuevos tienen que llenar el formulario cuando el texto se vuelve a escribir como estaba. En la sexta, se cambia la contraseña del perfil mientras un nombre nuevo espera: después el nombre tiene que llenar su campo. En la séptima, se guarda la configuración de la empresa mientras esperan datos nuevos: el guardado tiene que enviar el formulario tal como está, y después el formulario tiene que mostrar lo que quedó guardado. Antes de este arreglo, las siete fallan.
- `make e2e` y `make cloud-e2e` corren una segunda prueba del aviso en el navegador. En el editor de facturas y en la configuración de la empresa, escribe y luego cambia de empresa desde el selector, primero siguiendo con la edición y luego saliendo. Mientras la pregunta está abierta, el selector tiene que seguir mostrando la misma empresa. Seguir editando tiene que dejar la página y el texto como estaban, y la siguiente petición tiene que seguir llevando la misma empresa en X-Company-Id. Salir tiene que abrir las facturas de la otra empresa, o mostrar su configuración, y la siguiente petición tiene que llevar la otra empresa. Por último, cierra sesión desde la configuración de la empresa: seguir editando conserva la sesión, y salir cierra la sesión una sola vez. Antes de este arreglo, falla en su primer cambio: el selector ya muestra la otra empresa mientras la pregunta está abierta.
- `make docs-check` revisa los registros de decisión en los dos idiomas (`e2e/docs/decisions.mjs`). El nombre de cada archivo y cada título empiezan con el número del registro. Justo debajo de la línea de cambio de idioma van el estado, la fecha y, cuando se sabe, la versión desde la que la decisión está en el código, que tiene que ser una del registro de cambios. Las cinco secciones van en orden. Los números van desde 0001 sin saltos ni repetidos, y cada índice nombra cada registro una vez, en orden. Un registro y su traducción al español siguen las reglas de cualquier otro par de documentos.
- `make test-tools` corre 12 pruebas nuevas: 10 de la revisión de los registros de decisión (`e2e/docs/decisions.test.mjs`) y 2 de un registro y su traducción en la revisión de las traducciones. Cada una falla sin las reglas que prueba.
- Diez pruebas del backend revisan lo que cuatro registros de decisión decían que ninguna prueba revisaba. Cada una falló cuando se rompió a mano una línea del código que cubre:
  - Copias congeladas (registro 8): después de una emisión, una prueba cambia el contacto, el ítem y la tarifa del impuesto. La API, el XML firmado y el destinatario del correo conservan lo que tenía el documento al emitirse. Un borrador cuya tarifa cambió después de guardarlo recibe 422 al emitirlo, y toma la tarifa vigente al guardarlo otra vez. Una nota crédito conserva la tarifa de su factura después de que esa tarifa cambió.
  - Llaves de API (registro 11): la fila de una llave nueva guarda su SHA-256, y ninguna columna de texto o binaria de la base de datos guarda su secreto, aunque la petición que la crea lleve una `Idempotency-Key`.
  - Reintentos (registro 12): en 1.000 esperas sacadas después de cada intento, la más corta es la configurada, y la más larga es esa espera más un 20 %, redondeada al segundo. Las esperas de la cadena contra un simulador que devuelve 500 quedan dentro de esos límites. Una transmisión que recibe un 404 hace fallar su documento después de un solo intento. Un webhook a un endpoint que devuelve 404 recibe seis intentos. Un cliente cuya dirección de correo no es válida no recibe ningún correo, y un correo enviado de nuevo a esa dirección falla después de un solo intento.
  - Errores (registro 14): las peticiones que piden HTML reciben un problema para un 401, un 404, un 405, un 422 y un 500. Con `APP_DEBUG` encendido, `debug` nombra la clase, el archivo y la línea de la excepción. Con él apagado, un 500 no nombra ninguno de los tres.
- `make coverage` corre las pruebas del backend con PCOV 1.0.12 y mide qué líneas de `backend/app` ejecutan. PCOV solo está en la imagen del nuevo target `coverage` del Dockerfile del backend, que corre el servicio `api-coverage` de compose: ni el stack local ni `make test-backend` la corren. PHPUnit escribe un reporte HTML y un reporte JSON Lines en `backend/coverage`, que git ignora. Luego `e2e/docs/coverage.mjs` suma las líneas por fila, y escribe la tabla en docs/es/coverage.md y la cifra del núcleo en el README, en los dos idiomas. Falla cuando un archivo de `backend/app` no cae en ninguna fila, y cuando un módulo del núcleo mide por debajo de su umbral. Con `CHECK=1` no escribe nada, y falla cuando una cifra publicada se aleja más de medio punto de la medida.
- Las plantillas de Blade del PDF y de los correos quedan por fuera (`backend/phpunit.xml`). PHP ejecuta las copias que Blade compila en `backend/storage/framework/views`, así que ninguna ejecución podría contar sus líneas: contadas, sus 686 líneas se leerían como nunca ejecutadas, aunque las pruebas las renderizan.
- Los comandos de revisión y los datos de ejemplo cuentan en dos filas propias, que `e2e/docs/coverage-rows.json` nombra archivo por archivo: los nueve comandos que make corre como revisiones contra el stack en marcha o contra la nube emulada, y los seeders de la demo con sus textos. PHPUnit ejecuta 137 de sus 2.240 líneas: la guarda de siete de los comandos, y los textos de la demo, que cuentan como ejecutados en cuanto una prueba los carga. Antes de las dieciséis pruebas de abajo, esas líneas, contadas en sus módulos, dejaban a cada módulo del núcleo por debajo de 80 %: Billing en 73,2 %, Dian en 77,0 %, Delivery en 78,8 % y Payments en 69,4 %. `make coverage` falla cuando el archivo de las filas nombra un archivo que `backend/app` no tiene, nombra un archivo dos veces u otra fila, o deja una fila sin archivos.
- Dieciséis pruebas del backend revisan partes de la API del núcleo que ninguna prueba recorría. Cada una manda sus peticiones por la API y revisa la respuesta y lo que queda guardado. Cada una falló cuando se rompió a mano una línea del código que cubre:
  - Rangos de numeración (Billing): un rango se crea, se cambia, se muestra, se lista, se busca y se borra. Su clave técnica entra, solo vuelven sus últimos cuatro caracteres, y se queda cuando un cambio no la trae. Cada cambio registra un evento `dian.taxpayer_changed`. Un rango que usan documentos no se puede borrar. Un rango que rompe una regla recibe 422 con el mensaje de esa regla, y nada cambia.
  - Documentos (Billing): la vista previa calcula un borrador con sus retenciones y no guarda nada. Las listas filtran por estado, y encuentran un documento por su número, su cliente o su factura. El XML firmado y la respuesta del simulador se descargan cuando existen, y reciben 409 antes. Un borrador se borra con sus líneas, y una factura rechazada se envía de nuevo.
  - Notas (Billing): la nota crédito y la anulación sin guardar de una factura aceptada parten de lo que queda por acreditar: sus líneas y las de sus notas débito, menos lo que tomaron sus notas crédito. Su nota débito sin guardar parte de las líneas de la factura. No se guarda nada. Una factura que el simulador no ha aceptado recibe 409 para las dos notas. Una factura a la que no le queda nada por acreditar recibe 409 para una nota crédito, y su nota débito sí sale prellenada.
  - Pagos (Payments): la lista aplica cada uno de sus filtros, del más reciente al más antiguo, y encuentra un pago por su número, su cliente o su referencia. Un pago muestra sus facturas. Las facturas por cobrar de un cliente salen de la fecha de vencimiento más antigua a la más reciente, con las vencidas marcadas y el saldo a favor del cliente aparte.
  - Configuración de la DIAN (Dian): el PIN del software nunca vuelve en una respuesta, y se queda cuando un cambio no lo trae o lo manda en blanco. Solo se acepta el ambiente de pruebas, 2.
  - Certificado de firma (Dian): un archivo PKCS#12 subido reemplaza al certificado y a su clave privada. Su cadena se lee desde el emisor del certificado de firma hacia arriba, sea cual sea el orden del archivo. Un archivo cuya clave no es RSA recibe 422, y nada cambia. Quitar el certificado también quita su clave privada.
  - El simulador (Dian): el modo de falla de una empresa se fija en el simulador para el NIT de la empresa, guarda solo su propia configuración y se aplica al siguiente documento de la empresa. Las últimas peticiones salen de la más reciente a la más antigua. Un simulador que no responde da 503.
  - El buzón local (Delivery): su tarjeta muestra su dirección, cuántos correos guarda y su versión, solo a propietarios y administradores. Un buzón que no responde, o que devuelve un error, sale con `reachable` en false, sin conteo y sin versión. Mostrar la tarjeta no borra ningún correo.
- Dos ejecuciones contaron las mismas líneas cubiertas en cada fila. Las pruebas ejecutan 10.527 de las 13.969 líneas ejecutables del backend, el 75,4 %, y 5.860 de las 6.254 del núcleo, el 93,7 %. El núcleo son los cuatro módulos por los que pasa un documento: Billing midió 95,9 %, Dian 93,6 %, Delivery 90,1 % y Payments 96,7 %. Con la regla que tiene arriba `e2e/docs/coverage-thresholds.json`, el umbral de Billing y el de Payments son 95 %, y el de Dian y el de Delivery, 90 %. Antes de las dieciséis pruebas, con las filas propias, el núcleo midió 86,8 %: Billing 82,5 %, Dian 89,8 %, Delivery 88,4 % y Payments 85,3 %. Los umbrales eran entonces 80 % para Billing y 85 % para los otros tres.
- Un trabajo nuevo del CI, Coverage, corre `make coverage CHECK=1`. Escribe la tabla medida en su resumen, y guarda el reporte HTML como artefacto por 3 días, pase o falle, siempre que la ejecución lo haya escrito. Los demás trabajos no cambian.
- `make test-tools` corre 17 pruebas nuevas del script de cobertura (`e2e/docs/coverage.test.mjs`): cada archivo en una fila, una fila propia para cada archivo que nombra el archivo de las filas, las filas que suman el total, cada regla del archivo de las filas, las marcas de los cuatro archivos, la notación de cada idioma, cada regla del archivo de umbrales y la comparación. Cada una falla sin las reglas que prueba.

### Prueba de carga

- `make load` corre una prueba de carga contra el stack local tal como lo arranca `make up`, sin la aplicación web: las mismas imágenes, la misma configuración y los mismos límites, con los dos workers y el relay. Corre en un proyecto de compose propio, `dian-einvoice-load` (`compose.load.yaml`), con sus propios contenedores, red y volúmenes, así que nunca toca los datos del stack local. Cada escenario crea el stack y lo quita al final, también cuando la ejecución falla o se interrumpe. La carga no arranca mientras estén arriba el stack local, la nube emulada u otra carga. `make down`, `make clean` y `make nuke` también quitan lo que deja una ejecución interrumpida.
- k6 2.4.0 (`grafana/k6`, AGPL-3.0) envía la carga. Corre solo en un contenedor de la carga, nunca en una imagen del producto. Por la API, con las llaves de una empresa sintética de Medellín, envía la mezcla de un día de facturación: una cuarta parte de las operaciones emite una factura, la mitad lee un documento y su estado, el 15 % lista los últimos documentos y el 10 % registra un pago. Cada llave tiene su propio límite, y hay suficientes llaves para que el límite de las llaves no sea lo que mide la carga. `scripts/load/config.json` da la mezcla, las llaves, los ritmos y la razón de cada uno.
- Dos escenarios toman como umbrales los tres objetivos de docs/es/observability.md. `steps` corre un minuto por paso, cada paso más rápido que el anterior, hasta el primer paso que rompe un objetivo. Los pasos también terminan en un paso durante el cual se detiene un contenedor del stack, porque entonces el stack ya no es el que se mide. `sustained` corre cinco minutos a cerca de la mitad del último paso que cumplió los tres. `make load-scenario SCENARIO=` corre uno de los dos. `make load-up` deja el stack arriba con su preparación, y `make load-down` lo quita.
- Cada segundo, unos muestreadores registran la memoria de cada contenedor frente a su límite y su CPU, la profundidad de la cola, las conexiones y las esperas por bloqueos de la base de datos, los documentos que esperan a la DIAN y su entrega, y dos relojes: el de Redis y el tiempo desde que arrancó la máquina.
- Después de cada escenario, con la cola ya vacía, una revisión del producto lee cada factura y cada pago por la API, y los documentos del simulador por su API de administración. Cada factura que emitió la carga debe aparecer como emitida y terminar aceptada exactamente una vez. Los números de las facturas y de los recibos de caja no deben tener saltos ni repetidos. Cada pago debe quedar registrado una vez, y ningún trabajo de la cola puede fallar. Cuando se detiene un contenedor del stack, o la cola no se vacía a tiempo, la revisión igual lee lo que hay, y el escenario falla.
- `e2e/load/summary.mjs` escribe un `summary.json` por escenario en `load-results/`, que git ignora. Lleva el commit, la fecha, el perfil de la máquina y el estado de cada contenedor al final, con la razón por la que se detuvo cualquiera de ellos. Una ejecución falla cuando k6 deja sin enviar más de una llegada de cada mil, o cuando más de una petición de cada mil recibe una respuesta 4xx. Un documento que sigue en camino cuando la revisión lo lee cuenta contra el objetivo de la DIAN solo cuando ya pasaron los cinco minutos del objetivo desde su emisión. Antes de eso, el objetivo es desconocido, y el escenario falla. `make test-tools` corre 68 pruebas nuevas del resumen y de la revisión del producto (`e2e/load/summary.test.mjs`, `e2e/load/check.test.mjs`). Cada una falla sin las reglas que prueba.
- El trabajo Backend tests del CI corre el escenario `smoke` después de las pruebas del backend: unos segundos a un ritmo bajo por todo el camino, y luego la revisión del producto. No se le exige ningún objetivo.

### Documentación

- El README y docs/es/infrastructure.md nombran osls 4.10.0, la versión que corren las funciones.
- El README y docs/es/infrastructure.md nombran `make clean-images`. docs/es/infrastructure.md y docs/es/deployment.md dicen lo que borra cada `make cloud-up`, y docs/es/limitations.md dice que el registro de imágenes detrás del ECR del emulador guarda cada imagen subida hasta `make cloud-clean`.
- El README cuenta las pruebas nuevas: 260 del backend, 123 de la aplicación web y 206 de la app de CDK y de las funciones.
- La fila de `make e2e` del README, y `make help`, nombran las pruebas en el navegador del aviso de cambios sin guardar.
- docs/es/limitations.md ya no dice que la pregunta deja por fuera el cambio de empresa. Cuenta la segunda prueba del aviso en el navegador entre las pruebas que cubren lo que la visita no hace: esa prueba cierra la sesión. El README, docs/es/infrastructure.md y los comentarios del Makefile la nombran junto con la primera.
- docs/es/limitations.md listaba las versiones, v1.0.0 y v1.0.1, y le faltaban la 1.1.0 y la 1.1.1. Ahora dice que el registro de cambios recoge cada versión.
- docs/es/limitations.md decía que el pico de memoria de las pruebas del backend rondaba los 380 MiB, y el comentario del servicio api-test en compose.yaml, que iba de 368 a 381 MiB. Dos ejecuciones completas de `make test-backend` llegaron ahora a picos de 416 y 428 MiB de sus 1.536 MiB, y los dos dan esas cifras. El README daba 427 MiB, y ahora da el pico de la última ejecución.
- docs/adr tiene 15 registros de decisión, y docs/es/adr sus traducciones al español: un monolito modular, un solo esquema para todas las empresas, números consecutivos sin saltos, un outbox transaccional, consumidores idempotentes, idempotencia en la API, dinero sin punto flotante, copias congeladas, puertos y adaptadores, una aplicación web separada de la API, sesiones y llaves de API, reintentos con esperas crecientes, Standard Webhooks, un solo formato para los errores, y dos idiomas, con revisiones. Cada uno dice cuál era el problema, qué opciones competían, qué hace el código, qué se gana y qué cuesta, y qué pruebas y objetivos de make lo confirman. Las primeras 14 decisiones están en el código desde la 1.0.0, y los dos idiomas, con revisiones, desde la 1.1.0. docs/es/adr/README.md los indexa.
- docs/es/architecture.md enlaza 11 registros desde los párrafos de sus decisiones de diseño, y el registro de los reintentos desde el ciclo de vida de un documento. docs/es/api-guide.md enlaza los registros de las sesiones y las llaves de API, de los webhooks y de los errores desde sus secciones. docs/es/README.md nombra el índice de los registros y dice que sus traducciones viven en docs/es/adr, y CONTRIBUTING.es.md también. El glosario suma 17 filas para los términos de los registros.
- Algunas frases ya no decían lo que hace el código. Cada una ahora lo dice, en los dos idiomas cuando tiene traducción:
  - docs/es/architecture.md: los nueve módulos tienen sus propias rutas, y ocho de ellos sus propias tablas, porque Workspace no tiene ninguna. Los 27 lugares que desactivan el scope de la empresa incluyen los comandos de revisión. El tablero suma columnas decimales en SQL, los editores de facturas y de pagos calculan en centavos enteros, el tablero y la página de una factura convierten algunos valores en números de punto flotante, y el XML, el CUFE y el QR suman los valores guardados con `BigDecimal`.
  - docs/es/api-guide.md: un `POST` lleva una `Idempotency-Key` cuando nombra su empresa, por su llave de API o por `X-Company-Id`, salvo aquellos cuya respuesta trae un secreto. Las rutas bajo `/auth`, una empresa nueva y la aceptación de una invitación no llevan ninguna.
  - docs/es/limitations.md: las pruebas de concurrencia bifurcan hasta 12 procesos, no 8.
  - El comentario de la migración de los pagos nombra los puertos por los que un pago llega a los documentos de Billing y obtiene el número de su recibo de caja, y ya no dice que Payments va a pasar a un servicio propio. El comentario de `DocumentCalculator` ya no lo llama el único lugar donde se hace la aritmética de un documento.
  - La ayuda de `make docs-check` y su comentario nombran la revisión de la referencia de la API en español. El paso del CI que corre `make test-tools` nombra las pruebas de esa revisión, de la revisión de los registros de decisión y del script de cobertura.
- Otras frases decían lo que el código no hace. Cada una dice ahora lo que hace, en los dos idiomas cuando tiene traducción:
  - docs/es/architecture.md: el backend calcula con `BigDecimal`, salvo el tablero, que suma columnas decimales en SQL. Un pago llega a los documentos de Billing solo a través de `InvoiceLedger.php`, y obtiene el número de su recibo de caja a través de `ReceiptNumbering.php`. Ya no dice que Payments sería el primer módulo en volverse un servicio aparte.
  - La referencia de la API, y los comentarios del módulo Developers y del middleware de idempotencia: un `POST` lleva una `Idempotency-Key` cuando nombra su empresa, por su llave de API o por `X-Company-Id`. Los comentarios añaden que un `POST` cuya respuesta trae un secreto no lleva ninguna.
  - Los comentarios de compose.yaml y de `tests/run.sh`: las pruebas de concurrencia bifurcan hasta 12 procesos, no 8.
  - El comentario de las pruebas de la calculadora ya no la llama el único lugar donde se hace la aritmética de un documento: calcula las líneas, los impuestos, las retenciones y los totales de un documento. El comentario del panel de totales ya no dice que la aplicación web no hace aritmética.
  - Los comentarios del módulo Payments, de su puerto del libro de facturas y del módulo Workspace, y el de `document_payments` en la migración de los documentos, ya no dicen que Payments va a pasar a un servicio propio. El comentario del módulo nombra sus usos de Billing por fuera de los puertos, y el del puerto ya no dice que Payments nunca lee las tablas de Billing.
  - El registro 1 ya no dice que Payments registra los pagos contra las facturas de Billing solo a través de sus dos puertos. Payments también usa la zona horaria de `NumberTemplate` en la petición que registra un pago, y el código de Billing en el comando `payments:check`.
  - Registro 7: los cálculos del backend pasan por una librería, salvo el tablero, que suma en SQL. El registro decía que cada cálculo pasa por una librería, y los editores de la aplicación web calculan en centavos enteros, con los operadores de BigInt.
  - El comentario de `ApiConventionsExtension` dice que añade cada cabecera y cada respuesta a una operación solo donde aplica, no a todas las operaciones. El comentario de su último bucle ya no dice que cada respuesta lleva el id de la petición: el bucle le añade a cada una la cabecera del recorrido, `X-Correlation-Id`.
- El README nombra los registros de decisión con los detalles de la arquitectura. Cuenta las pruebas nuevas: 781 en total, con 71 de las herramientas. Su fila de `make lint` nombra la revisión de los registros y da los nuevos conteos de enlaces, anclas y traducciones. Su fila de `make test-backend` da el tiempo y el pico de memoria de la última ejecución, 68 s y 487 MiB.
- Los registros 8, 11, 12 y 14 nombran las pruebas nuevas en su sección Confirmación, y dicen lo que sigue sin prueba. El registro 12 ahora también dice que un cliente cuya dirección de correo no es válida no recibe ningún correo, igual que un cliente sin correo.
- El README cuenta las pruebas nuevas del backend: 270 del backend, con 7.100 aserciones, y 791 en total. Su fila de `make test-backend` da el tiempo y el pico de memoria de la última ejecución, 64 s y 415 MiB, y su fila de `make lint` cuenta 960 enlaces relativos.
- docs/es/coverage.md, en español, y docs/coverage.md, en inglés, dicen qué mide `make coverage` y con qué. Dan la tabla por módulo, con las filas de los comandos de revisión y de los datos de ejemplo, el total y el núcleo. Dicen qué archivos llevan esas dos filas, y qué objetivos de make y qué trabajos del CI los corren. Dan la regla de los umbrales del núcleo, lo que la medida deja por fuera, y cómo correrla y dónde queda su reporte. docs/es/README.md la nombra, y el glosario suma una fila para sus términos.
- La sección Calidad del README da la cifra del núcleo, que escribe `make coverage`, y una fila para `make coverage` con el tiempo y el pico de memoria de la última ejecución, 98 s y 444 MiB. Cuenta las pruebas nuevas: 806 en total, con 86 de las herramientas. Su fila de `make lint` cuenta 968 enlaces relativos, 114 anclas y 48 traducciones, y su fila de `make test-backend` da el tiempo y el pico de memoria de una ejecución de `make test`, 65 s y 394 MiB.
- docs/es/limitations.md nombra el contenedor de `make coverage`, con los picos de memoria de tres ejecuciones, y enlaza docs/es/coverage.md para lo que la medida deja por fuera. CONTRIBUTING.es.md pone `make coverage` entre las revisiones, y el comentario del servicio api-coverage en compose.yaml da los tres picos.
- El README cuenta 892 pruebas: 286 del backend, con 7.663 aserciones, y 156 de las herramientas, 17 de ellas del script de cobertura y 68 de la prueba de carga. Sus filas de `make test-backend` y de `make coverage` dan el tiempo y el pico de memoria de la última ejecución de cada uno: 78 s y 394 MiB, y 120 s y 520 MiB. Su fila de `make lint` cuenta 613 archivos para Pint.
- docs/es/coverage.md da el umbral de cada módulo con la cifra de la que sale, y las cifras con las que se fijaron primero.

## [1.1.1] - 2026-11-25

Una corrección en el editor de facturas, los dos avisos moderados de la aplicación web y una palabra de la referencia de la API en español. Ninguna funcionalidad nueva: la API y su referencia son las mismas.

### Interfaz

- Una factura guardada o emitida antes de que el editor cargara sus impuestos salía sin impuesto. Cada línea escrita sin un ítem quedaba sin impuesto, aunque un instante después el editor mostraba el IVA. Ahora el editor espera sus rangos de numeración, sus impuestos y sus retenciones. Mientras no llegan, "Guardar borrador" y "Emitir factura" quedan desactivados, y si una de esas listas no carga, el editor muestra el error.
- Una factura emitida mientras esas listas todavía cargaban podía quedarse en "¿Salir sin guardar?" en vez de abrirse. Un documento recién emitido o eliminado, o un borrador nuevo que se guarda y pasa a su propia página, no tiene cambios sin guardar: nada de lo que llegue después impide que la página salga. `make cloud-e2e` falló así una vez, con las funciones en frío.

### Revisiones

- Las pruebas del editor retienen su numeración y sus impuestos, y luego guardan o emiten apenas el editor lo permite. En la 1.1.0 encuentran los dos problemas de arriba.

### Seguridad y dependencias

- `pnpm audit` ya no reporta glob (GHSA-3g3m-2fjr-6pw4) ni minimatch (GHSA-g3hv-75wg-m249) en la aplicación web. Los dos avisos son moderados, y los dos paquetes llegan a través de js-beautify, que declara @vue/test-utils. js-beautify y @vue/test-utils están en sus últimas versiones, y sus rangos no alcanzan las correcciones. Por eso frontend/pnpm-workspace.yaml fija esas dos rutas con un override, en glob 14.0.6 y minimatch 11.0.9. Solo la línea de comandos de js-beautify los carga, y las pruebas nunca la corren.

### Documentación

- La referencia de la API en español llama "Estado" al grupo Health, en vez de "Salud".
- docs/es/limitations.md ya no lista la carrera del editor de facturas, y dice que un override cierra un aviso moderado que ninguna versión de origen corrige.

## [1.1.0] - 2026-11-24

La documentación y la referencia de la API en español, un presupuesto de memoria propio para las pruebas del backend, y el mantenimiento después de la 1.0.1. La API es la misma, y su referencia la sigue llamando 1.0.0.

### Referencia de la API

- La referencia de la API también está en español: la página en /docs/api/es, su documento en /docs/api/es.json, y openapi.es.json en la raíz, que `make openapi` escribe junto a openapi.json. Describe el mismo contrato. Solo se traducen los textos que lee una persona: los resúmenes, las descripciones y los nombres de los grupos, 322 bloques en un solo catálogo cuya clave es el texto en inglés (backend/resources/api-reference/es.json). Las rutas, los nombres, los valores, los ejemplos, los códigos de estado, los nombres de las cabeceras y los tipos de medio siguen en inglés, igual que los rótulos de Stoplight Elements, su visor.
- Cada referencia enlaza a la otra en la primera línea de su descripción, y la página en español declara su idioma. El diálogo Acerca de y el Inicio rápido de Configuración → Desarrolladores abren la referencia en el idioma de la interfaz.

### Observabilidad

- El redactor de los registros conserva enteros todos los UUID. Un UUID cuyo primer o último bloque era solo de dígitos perdía ese bloque por la regla de los números de identificación ("[number]-…"), y un UUID pegado a un prefijo, como `request_<uuid>`, se enmascaraba entero como un token. El primer bloque de un UUID aleatorio es solo de dígitos el 2,3 % de las veces, y el último, el 0,4 %, así que la prueba del redactor, que sacaba uno al azar, fallaba de vez en cuando. Ahora la prueba usa UUID fijos: uno con el primer bloque en dígitos, uno con el último bloque en dígitos, uno todo en dígitos y uno corriente. Las direcciones de correo, los NIT, los números de teléfono y los valores de los campos cuyo nombre indica un secreto se siguen enmascarando.

### Seguridad y dependencias

- docs/es/third-party-licenses.md lista cada dependencia de producción con su licencia, sin su versión: las versiones están en los archivos de bloqueo. Subir una versión ya no hace fallar `make security`, como pasaba en cada pull request de Dependabot. Un paquete que llega o se va, o una licencia que cambia, lo sigue haciendo fallar. Un paquete cuyas versiones instaladas declaran licencias distintas aparece con cada una de ellas. El inventario cuenta 472 paquetes.
- El backend pasa a aws/aws-sdk-php 3.407.1, con guzzlehttp/guzzle 8.6.0, guzzlehttp/promises 3.2.0 y guzzlehttp/psr7 3.6.0.
- La aplicación web pasa a @lucide/vue 1.77.0, @tanstack/vue-query 5.108.2, vue 3.5.46 y vue-i18n 11.4.23, y sus pruebas a @vue/test-utils 2.6.0 y vitest 5.1.1. El simulador pasa a @types/node 26.6.6.

### Documentación

- Cada documento viene también en español. Los documentos de docs/ y de docs/runbooks tienen su traducción en docs/es, con los mismos nombres, y SECURITY, CONTRIBUTING, CHANGELOG y NOTICE tienen la suya en la raíz. NOTICE.es.txt es solo de referencia: el archivo que vale es NOTICE. Una línea bajo cada título lleva al otro idioma, y README.es.md enlaza los documentos en español.
- El glosario de docs/es/README.md da un solo término en español para cada término de la interfaz y de los documentos, con las variantes que los textos en español no usan.
- `make cost` y `make licenses` escriben sus páginas en los dos idiomas a partir de los mismos datos. Las páginas en español escriben sus cifras en notación colombiana (US$ 1.234,56).
- docs/es/limitations.md dice qué es la traducción y qué no es. El inglés es la fuente, y las revisiones mantienen cada traducción al día con su original y revisan lo que no es prosa, no la prosa misma.
- README.md ahora dice lo que solo decía README.es.md: `make seed LOCALE=es` y `make cloud-demo LOCALE=es` cargan los datos de ejemplo en español, una cabecera `Accept-Language` trae los mensajes de la API en español, y la aplicación web guarda sus mensajes en `frontend/src/i18n`.
- docs/es/infrastructure.md nombra actionlint 1.7.12, la versión que usa compose.yaml.
- Los documentos en español dicen "script", la palabra que usan los ingenieros colombianos, en vez de "guion". El glosario lo toma como el término, y agrega "issue" a las palabras que se quedan en inglés.
- docs/es/limitations.md dice qué traduce la referencia en español y qué no, dos límites de Scramble (da processing como el único valor del filtro electronic_status, y un segundo documento que arma en el mismo proceso pierde parámetros) y una carrera del editor de facturas: una factura emitida antes de que carguen los rangos de numeración y los impuestos pregunta antes de que la página salga, como si tuviera cambios sin guardar.
- CONTRIBUTING.es.md dice cómo un cambio mantiene al día la referencia en español.

### Correcciones

- La traducción sacó a la luz errores de los documentos en inglés, ya corregidos en los dos idiomas:
  - docs/es/api-guide.md: el código de medio de pago `42` es una consignación bancaria, no una transferencia.
  - docs/es/architecture.md: cuatro cifras de la tabla de módulos, las tablas que deja por fuera el modelo de datos, lo que Payments importa de Billing, lo que recibe una empresa nueva y los intentos después de un deadlock.
  - docs/es/deployment.md: las funciones de la aplicación tienen como máximo 60 conexiones a la base de datos, no 72; el entorno admite las etiquetas de versión desde las que corre el flujo; los stacks se borran en el orden inverso al del despliegue.
  - docs/es/observability.md y docs/es/infrastructure.md: qué funciones escriben los eventos de la DIAN, la espera más larga entre los reintentos de un webhook (144 s) y el orden en que se despliega la etapa local.
  - docs/es/threat-model.md: las sesiones que se guardan en DynamoDB, cómo llega a la cola de mensajes fallidos un mensaje ilegible, y un riesgo que aparecía como mitigación.
  - Los runbooks: cada cuánto lee su secreto el verificador de origen, el tema de respaldo del notificador, el título completo de un widget, los tipos de evento que hacen fallar un mensaje y los secretos que leen las funciones en PHP.
- La descripción de la alarma `origin-verifier-errors` (infra/cdk/lib/observability-stack.ts) dice lo que pasa: un verificador en caliente sigue usando los valores que guarda, y uno nuevo no tiene ninguno.
- Las pruebas del backend corren en un contenedor propio, api-test, con un presupuesto de memoria de 1,5 GB. Compartían los 512 MiB de la API de desarrollo, y su pico los pasaba, entre 524 y 568 MiB. Con ese límite, el núcleo recuperaba memoria unas 300 veces por ejecución, y en la integración continua mató una vez el proceso de PHPUnit (código de salida 137). El proceso de las pruebas ahora devuelve su memoria libre antes de bifurcarse, y las pruebas que arman la referencia de la API corren en procesos aparte, así que el pico queda entre 368 y 381 MiB. `make test-backend` imprime el pico y el límite del contenedor al final de cada ejecución.

### Revisiones

- `make docs-check` revisa las traducciones (e2e/docs/translations.mjs). Cada documento tiene su par. Cada traducción escrita a mano lleva el SHA-256 de su original y falla en cuanto el original cambia, hasta que `make docs-stamp` la vuelve a sellar. Una traducción conserva los bloques de código, el código en línea, los enlaces, las cifras y la estructura de su original, sección por sección. En español, también fallan un párrafo que se quedó en inglés y un término que el glosario reemplaza. Las diferencias legítimas se declaran en e2e/docs/translations.json, cada una con su razón. `make test-tools` prueba la revisión, incluidos los casos en los que debe fallar.
- `make docs-check` también revisa los objetivos de make y los archivos que nombran las versiones en español del README, del índice, de la arquitectura, de la guía de la API, de la conformidad con la DIAN y de la estimación de costos, como ya hacía con las versiones en inglés, y los enlaces de los archivos que todavía no están en un commit.
- `make docs-examples` también corre los ejemplos de la guía de la API en español, incluidos sus ejemplos de firmas de webhooks en Node.js y PHP.
- Las pruebas de los runbooks también leen los runbooks y la guía de despliegue en español. Sus comandos existen, cada página tiene su traducción, el índice en español lista cada alarma con su runbook, y cada runbook de una alarma tiene sus seis partes.
- `make security` revisa que NOTICE.es.txt nombre cada archivo de terceros que nombra NOTICE.
- `make docs-check` revisa la referencia en español (e2e/docs/reference.mjs). Sin los textos que lee una persona, es el contrato en inglés. Cada bloque de un texto en inglés tiene su traducción, o está declarado igual en los dos idiomas con su razón, y no sobra ninguna entrada del catálogo. Cada traducción conserva el código en línea, los enlaces y las cifras de su original, y pasa el glosario y la revisión del inglés que quedó sin traducir. openapi.es.json tiene la traducción del catálogo de cada texto. `make test-tools` prueba la revisión, incluidos los casos en los que debe fallar.
- `make test-backend` revisa que openapi.json y openapi.es.json sean lo que genera el código, exportándolos en un proceso aparte; antes, nada revisaba openapi.json. Las dos referencias se analizan sin ninguna advertencia, y armar la española no deja nada en español en la inglesa.
- `make cloud-check` y `make cloud-e2e` también abren la referencia en español, a través del borde y bajo su política.
- La revisión de las traducciones toma un enlace a la referencia de la API, servida o exportada, como un enlace a la referencia en el otro idioma.
- `make docs-check` imprime cada problema que encuentra. Antes terminaba antes de que una lista larga llegara a su salida.

## [1.0.1] - 2026-11-24

Correcciones que salieron al usar la interfaz, una revisión que verifica que nada se salga de su caja, y el mantenimiento que siguió a la primera versión. Ninguna funcionalidad nueva: la API y su referencia son las mismas.

### Interfaz

- La tarjeta "Documentos electrónicos" del tablero ya no corta por la derecha su barra de estados ni su lista "Requiere atención" cuando una fila tiene un detalle largo, como un rechazo del simulador de la DIAN. "Principales clientes" y las dos gráficas también se quedan dentro de sus tarjetas, incluso después de que la ventana se achique.
- "Ver XML" y "Ver respuesta" mantienen el XML dentro del diálogo. Ahí se desplaza hacia los lados, y sus líneas quedan enteras.
- Los dos problemas tenían una sola causa. Un elemento de una cuadrícula CSS sin columnas propias toma como ancho mínimo el contenido que no puede partir en varias líneas, y la cuadrícula crece más allá de su caja. Ahora un estilo base deja que un elemento así sea más angosto que su contenido, que entonces se trunca, se parte en varias líneas o se desplaza dentro de él.
- Las líneas de una nota débito caben en la página a 1440×900 en español: una etiqueta de impuesto como "Excluido (sin impuesto)" se parte en varias líneas dentro de su celda.
- "Requiere atención" dice en qué paso se detuvo un documento fallido ("Falló la transmisión."), en los dos idiomas, en vez del nombre interno del paso.
- En inglés, la actividad del simulador escribe como palabras "not found", "invalid request", "error 500" y "no response".
- La tarjeta "Certificado de firma" empieza por el nombre del titular, así que una línea cortada todavía dice algo útil. El sujeto completo sigue en su tooltip.
- La referencia de la API ya no muestra "Scramble: 5 warnings": ahora Scramble lee cada regla de validación.

### Revisiones

- Una revisión de la disposición en `make e2e` y `make cloud-e2e`, medida en el DOM. Cubre cada ruta y los diálogos principales a 1280×720, 1440×900 y 1920×1080, en inglés y en español. Falla cuando la página se desplaza hacia los lados, cuando un elemento se sale de su tarjeta, de su diálogo, del contenedor de su tabla o de su panel, o queda cortado por ellos, y cuando un diálogo no cabe en la ventana. En la 1.0.0 encontró cada uno de los desbordamientos de arriba.

### Seguridad y dependencias

- El simulador pasa a ESLint 10.15.0 y typescript-eslint 8.74.0, y la app de CDK a aws-cdk-lib 2.278.0. npm audit ya no reporta minimatch en ninguno de los dos. Las plantillas sintetizadas son las mismas.
- cfn-lint 1.61.0, sobre Python 3.15.
- Dependabot ya no propone ni MySQL por encima de la 8.4, lo que mantiene la base de datos local en la versión de Aurora, ni la siguiente versión mayor de TypeScript. No propone ninguna de las dos partes de Playwright: su paquete de npm y su imagen se actualizan juntos, a mano (CONTRIBUTING.es.md).

### Integración continua

- El trabajo Emulated cloud puede correr 40 minutos en vez de 30. Con la caché vacía tardó casi 26.

## [1.0.0] - 2026-11-24

La primera versión: facturación electrónica para pequeñas y medianas empresas colombianas, con la API primero. La DIAN siempre es un simulador local, y nunca se desplegó nada en AWS: la nube corre en un emulador local.

### Facturación

- Contactos, ítems, impuestos (IVA e INC), retenciones (ReteFuente, ReteIVA y ReteICA) y rangos de numeración con su resolución DIAN.
- Facturas de venta, notas crédito y notas débito, de borrador a emitidas. Una nota crédito puede anular su factura, y el saldo de una factura refleja sus notas aceptadas.
- La API calcula cada total, impuesto y retención en cadenas decimales, nunca en punto flotante. La aplicación web los muestra mientras escribes.
- Los números se toman sin saltos ni repeticiones, incluso desde veinte procesos a la vez (`make stress`).

### La cadena del documento electrónico

- El XML UBL 2.1 de cada documento, como lo pide el anexo 1.9, válido contra los XSD oficiales de la caja de herramientas de la DIAN.
- El CUFE y el CUDE, revisados contra los ejemplos del anexo (`make dian-check`).
- Una firma XAdES-EPES con el certificado de la empresa, verificada por xmlsec1. Los certificados son certificados de prueba sintéticos que solo acepta el simulador.
- La transmisión por SOAP (SendBillSync y GetStatus), con reintentos después de 2, 5, 15, 45 y 120 segundos, Reintentar ahora después de una falla y Reenviar después de un rechazo.
- Cuando la cadena firma un documento un día posterior, su fecha de emisión pasa a ese día y su CUFE o CUDE se vuelve a calcular.
- Un simulador local de la DIAN en Node.js: una parte de las reglas del anexo 1.9, modos de falla por empresa y un receptor de webhooks.

### Entrega al cliente

- El AttachedDocument firmado, con el documento y el ApplicationResponse del simulador adentro (anexo 1.9, sección 6.4).
- El PDF, con su código QR y su CUFE, en el idioma que la empresa elige para sus documentos.
- El correo con los dos archivos en un zip y el asunto que pide el anexo, que llega a un buzón local. Enviar de nuevo y Regenerar PDF recuperan una entrega fallida.

### Pagos y cartera

- Pagos registrados y aplicados a una o varias facturas de un cliente, anulados con un motivo, y recibos de caja numerados sin saltos.
- Los pagos simultáneos nunca dejan un saldo por debajo de cero: de veinte que pagan cada uno una décima parte, se registran exactamente diez (`make payments-check`).
- La cartera por edades, las facturas por cobrar de cada cliente y un tablero de lo facturado y lo recaudado.

### API pública y webhooks

- Una API REST bajo `/api/v1`, la misma que usa la aplicación web, con su referencia OpenAPI (`openapi.json`, y `/docs/api` en el stack en marcha).
- Llaves de API por empresa, de solo lectura o de lectura y escritura, cada una con su límite de peticiones. Cualquier `POST` acepta una `Idempotency-Key`.
- Errores como `application/problem+json` (RFC 9457), con un id de petición y un id de correlación.
- Webhooks firmados (Standard Webhooks, HMAC-SHA256) para documentos y pagos, con reintentos después de una falla, un evento de prueba y un receptor local.

### Aplicación web

- Una aplicación web en Vue 3 y TypeScript: el tablero, las facturas y las notas con su franja electrónica y su línea de tiempo, los pagos y la cartera, los contactos, los ítems, los impuestos y las retenciones, la numeración, la configuración de la DIAN, el equipo y la configuración de desarrolladores.
- Roles (propietario, administrador, miembro y lector), invitaciones, restablecimiento de contraseñas, una paleta de comandos y los temas claro y oscuro.

### Idiomas

- Inglés y español de Colombia en la aplicación web, los mensajes de la API, el PDF, los correos y los datos de ejemplo (`make demo LOCALE=es`).

### Multiempresa y seguridad

- Cada tabla del negocio lleva su empresa, y cada consulta se limita a ella.
- Cabeceras de seguridad desde una sola fuente de verdad, con una Content-Security-Policy para la aplicación web y para la referencia de la API.
- Las claves privadas de los certificados se guardan cifradas, con la llave de la aplicación o con el cifrado de sobre de KMS.
- Auditorías de cada dependencia, revisiones de las licencias frente a la licencia MIT y una búsqueda de secretos en el historial de git (`make security`).

### Arquitectura de la nube como código

- Una app de AWS CDK en TypeScript con dos etapas: la etapa local, desplegada en el emulador Floci, y la etapa de producción, sintetizada y validada sin conexión, nunca desplegada. cdk-nag y cfn-lint revisan las dos.
- Un servicio serverless (osls) cuyas funciones corren en Lambda detrás de API Gateway y CloudFront: la API, la cadena, los webhooks, el relay, el programador, la consola, el verificador de origen y el notificador.
- SNS y SQS con colas de mensajes fallidos, S3, DynamoDB, KMS, Secrets Manager, SES y EventBridge Scheduler, cada uno detrás de uno de los puertos de la aplicación.
- En la etapa de producción, una VPC en dos zonas, Aurora MySQL Serverless v2 con identidades de la base de datos que se rotan, y AWS WAF.
- Un solo script de despliegue para todas las etapas (`scripts/deploy.sh`), y un flujo de despliegue que nunca ha corrido.

### Operación y observabilidad

- Líneas de registro en JSON con un solo esquema desde cada función, con un id de correlación que sigue a una petición hasta su último webhook.
- Filtros de métricas, alarmas que nombran cada una su runbook, un tablero de operación y consultas guardadas, y un notificador que publica cada alarma en un chat.
- Un runbook para cada alarma, comandos de operación y un simulacro de incidente en el que se cae la DIAN (`make cloud-drill`).

### Primeros pasos y documentación

- Un solo comando arranca todo en Docker Compose (`make demo`), y `make help` lista todos los objetivos.
- Un README en inglés y en español, la arquitectura, una guía de la API cuyos ejemplos corren, la conformidad con la DIAN, una estimación de costos, y capturas y GIF que genera un script.

[Sin publicar]: https://github.com/iamcesarcuellar/dian-einvoice/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/iamcesarcuellar/dian-einvoice/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/iamcesarcuellar/dian-einvoice/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/iamcesarcuellar/dian-einvoice/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/iamcesarcuellar/dian-einvoice/releases/tag/v1.0.0
