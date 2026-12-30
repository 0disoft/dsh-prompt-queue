# DSH Prompt Queue

> **1.4.1** · Antes de actualizar, comprueba los envíos pendientes en 0.x, cierra todas las ventanas y los servidores y copia el perfil. El trabajo sin enviar se migra en pausa. runs.sqlite conserva texto sin cifrar. No vuelvas a ejecutar la cola antigua.

[English](README.en.md) · [한국어](README.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Plugin de cliente web para DeepSeek Harness `>=0.3.0-rc.4`.

**Cola nativa** añade la lista o combinación completa a DSH de forma predeterminada, incluso durante una ejecución. Pueden esperar 100 turnos, sin contar el actual. Si el lote no cabe, no se añade nada. Gestiona los mensajes en el chat. Elige **Ejecución avanzada** para enviar turno a turno, revisar, repetir con condiciones y recuperar la ejecución.

La ejecución avanzada continúa cuando la solicitud termina correctamente y la sesión queda libre. Para reanudar al volver a abrir la misma sesión, activa la opción antes de cada ejecución (desactivada por defecto). Continuar con la ventana cerrada es una opción independiente, desactivada por defecto y válida solo para esta ejecución mientras el host DSH siga activo. Desmárcala para pausar después del turno actual. El permiso caduca al reiniciar el host. Las revisiones, pausas manuales, otras entradas y resultados inciertos requieren tu intervención.

**Revisión compartida** está desactivada por defecto. Antes de iniciar una ejecución avanzada, permite el control desde otras pantallas del propietario en el mismo perfil. Durante la revisión puedes cerrar la primera y aprobar el siguiente mensaje en otra. Los cambios renuevan la revisión. Solo se aplica la primera aprobación o parada. La ejecución en segundo plano requiere permiso aparte.

En una ejecución avanzada, usa **Reservar en varios chats** al añadir a la cola. Selecciona al menos dos ejecuciones activas del mismo perfil. Activa la revisión compartida en las demás ventanas. Comprueba el texto común y el espacio disponible. Si cambia una sesión o se supera un límite, no se reserva nada. Los envíos y las revisiones son independientes.

**Envíos en grupo** alterna qué chat listo empieza primero. Se mantiene el orden de cada chat. Las revisiones, entradas externas y resultados inciertos siguen bloqueando el envío automático. Para volver a la programación independiente, configura `PQ_PROFILE_DISPATCH=0` y reinicia el host DSH.

Antes de guardar o importar, **Comparar cambios** muestra los turnos modificados y las revisiones por lista y combinación. Selecciona un texto vinculado para verlo. Actualiza los resúmenes para verificar los turnos transferidos en el mismo registro. Solo se cuentan los finales confirmados por DSH. Sin historial o enlace de lote, el resultado puede quedar sin verificar. Solo se mide el tiempo de ejecución avanzada.

**Consultar envío** · Si se pierde la respuesta, se consulta el lote sin reenviarlo. Reintentar el inicio solo activa DSH. Revisa el chat y la cola antes de cerrar un lote dudoso. También se cierra la ejecución avanzada en transferencia. Cada ejecución nueva crea otro lote. Los recibos guardan identificadores, una huella y el estado sin texto. Se purgan en la siguiente solicitud tras siete días, salvo los pendientes de verificación.

> TUI y subagentes no están soportados.

## Funciones principales

- **Listas y secuencias**: Listas reutilizables, biblioteca de fuentes compartidas y combinaciones ordenadas de listas
- **Ejecución rápida**: Busca, fija, accede a ejecuciones recientes y lanza colas desde el panel **PQ** junto al editor de mensajes
- **Valores dinámicos y parada condicional**: `{{step}}`, `{{repeat_index}}`, entradas en ejecución (`{{input.<name>}}`) y parada anticipada tras dos informes sin hallazgos consecutivos
- **Puntos de revisión y control**: Pausas de aprobación guardadas, edición o inserción de mensajes pendientes, detención de envíos restantes y cancelación del turno actual
- **Recuperación y fusión de conflictos**: Recuperación respaldada por SQLite, bloqueo multi-ventana mediante el servidor y propuestas de fusión por fila ante conflictos al guardar
- **Compartir y resúmenes**: Importación/exportación en JSON v1/v2 y JSON solo de estructura, además de resúmenes opcionales con comparación A/B
- **Interfaz multilingüe**: Español, inglés, coreano, chino simplificado, hindi y francés

## Instalación

Requisitos: Node.js `22.13+`, npm, DeepSeek Harness `>=0.3.0-rc.4`

```sh
npm ci
npm test
npm pack
dsh plugin --profile web add ./0disoft-dsh-prompt-queue-1.4.1.tgz
```

Reinicia el perfil web después de instalar. Para desinstalar (las listas guardadas se conservan):

```sh
dsh plugin --profile web remove @0disoft/dsh-prompt-queue
```

## Inicio rápido

1. Abre **PQ** junto al editor en una sesión normal.
2. Elige una lista predeterminada o pulsa **Nueva lista** para indicar nombre, texto y repeticiones. **Guardar** escribe en `prompt-queue/presets.json` dentro del perfil de DSH.
3. Abre **Vista previa** para comprobar el orden y el texto final y pulsa **Añadir N turnos a DSH**. Los cambios sin guardar también se aplican a la ejecución actual.

   Comprueba los turnos pendientes y el espacio restante. El servidor vuelve a comprobar la capacidad al enviar. Usa **Iniciar ejecución avanzada** para revisiones o repeticiones condicionales. **Copiar diagnóstico** solo incluye versión del complemento, modo, número de paso y código del motivo.

4. **Ejecución avanzada** · Cerrar el panel mantiene la cola en marcha. Usa **Detener envíos pendientes** para frenar el siguiente envío, o **Cancelar turno actual** para pedir además la cancelación del turno en curso.

### Listas predeterminadas

| Nombre | Turnos máx. | Contenido |
|---|---:|---|
| Invitación a un paseo | 6 | Borrador → preguntas y respuestas → invitación final |
| Invitación al club de lectura | 6 | Borrador del club → preguntas y respuestas → invitación final |
| Pulir el texto | 6 | Título, apertura, datos clave, lenguaje sencillo, cierre, resumen breve |
| Explorar alternativas | 15 | 5 variantes de título y 2 por cada uno de los demás pasos |
| Paseo con variantes | 21 | Invitación a un paseo → Explorar alternativas |
| Club de lectura con variantes | 21 | Invitación al club de lectura → Explorar alternativas |

## Edición de listas y ejecución rápida

- **Eliminar lista** muestra las secuencias y revisiones afectadas. Al desvincular se eliminan las secuencias que quedan vacías. **Eliminar todos los ejemplos predeterminados** conserva los elementos propios e importados, los ejemplos editados y sus dependencias. Puedes eliminar la última lista y deshacer antes de guardar.
- **Ejecución rápida (`PQ`)**: Filtra por nombre de lista/secuencia y títulos de fuentes compartidas. Muévete con `↑`/`↓` y pulsa `Enter` para ejecutar (si hay datos de ejecución, pide primero los valores). Pulsar `Enter` durante la composición IME no selecciona elementos. Pulsa **Vista previa** para revisar antes de enviar.
- **Fijadas y recientes**: Fija listas guardadas con **Fijar lista**. Cuando DSH acepta el primer mensaje de una lista guardada, aparece en **Recientes** (máximo 8, sin duplicar fijadas).
- **Gestión (`Settings → Prompt Queue` / `Gestionar listas`)**: Selecciona una lista a la izquierda y edita un paso cada vez a la derecha. Configura pausas en **Puntos de revisión** y duplica o elimina en **Ajustes de lista**. No se envía nada desde la configuración.
- **Fuentes compartidas**: Usa **Guardar como fuente** para reutilizar una fila en varias listas. **Separar como copia** permite editar una fila de forma independiente. **Impacto · vínculos activos** compara los cambios del borrador frente a lo guardado, mostrando listas/secuencias afectadas, turnos modificados y posiciones de revisión. Al eliminar una fuente puedes conservar copias independientes o reemplazarla por otra.
- **Prompts y secuencias** — Guarda el nombre y el texto con **＋ Nuevo prompt** sin crear una lista. En **Nueva secuencia**, alterna **＋ Vincular prompt** y **＋ Vincular lista** en cualquier orden. Se pueden repetir elementos, pero no anidar secuencias. Quitar un paso conserva el original. Antes de eliminar un prompt vinculado directamente, desvincúlalo o reemplázalo.
- **Filas y vista previa**: Reordena con flechas y desmarca para omitir una fila completa (las filas desactivadas siguen exigiendo texto y repeticiones válidos). **Vista previa** permite editar una única repetición de forma puntual; el cambio se limpia al ejecutar o volver al editor.
- **Deshacer / Rehacer**: Usa ↶/↷ para cambios sin guardar. Escribir seguido en un campo o importar un lote cuenta como un solo paso; `Ctrl+Z` mantiene su comportamiento nativo en los campos de texto. El historial permanece en memoria mientras el editor está abierto (hasta 20 cambios, 8 MiB serializados) y se borra al guardar.
- **Idioma**: Elige **Automático · DSH** o un idioma soportado en la parte superior de PQ. En modo automático se lee el idioma de DSH al abrir el panel (o el del navegador si falla); los idiomas no soportados usan inglés. La selección manual se guarda en el navegador y se bloquea durante ejecuciones o recuperaciones. Cambiar el idioma no traduce listas guardadas ni mensajes en recuperación. Para añadir las listas por defecto en otro idioma, cambia el idioma y usa **Gestionar listas → Importar y exportar JSON → Añadir listas predeterminadas**.

## Variables, datos de ejecución y parada condicional

### Variables estáticas

Activa **Usar variables** en una fila para sustituir estos marcadores (base 1; no se interpretan otras variables):

- `{{step}}`: Número de fila dentro de la lista normal (incluye filas desactivadas)
- `{{repeat_index}}`: Número de repetición dentro de esa fila

### Datos de ejecución

Activa **Datos de ejecución** en una fila y añade marcadores como `{{input.place}}` en el texto.

- El nombre debe empezar por letra o `_` y seguir con letras, marcas combinatorias, dígitos, `_` o `-` (máx. 64 caracteres, sensible a mayúsculas).
- Cada nombre se solicita una sola vez en toda la secuencia, siguiendo el orden: entrada → vista previa → ejecución.
- Los marcadores dentro de los valores introducidos no se vuelven a sustituir.
- Los valores no se guardan en listas, exportaciones ni resúmenes, pero el texto final se envía al modelo y se guarda en texto plano en `runs-v2.sqlite` para recuperación. No introduzcas secretos.
- Solo las exportaciones que incluyen filas con datos de ejecución usan JSON v2.

### Parada condicional por repetición

En filas de 3 a 5 repeticiones puedes activar **Parar tras dos resultados sin hallazgos** (aplicable también a secuencias; la vista previa muestra la instrucción añadida).

- Un turno cuenta como sin hallazgos solo si termina normalmente y la **última línea** de la respuesta final del asistente es exactamente `{"pq_result":"none"}`.
- No cuentan `{"pq_result":"found"}`, errores de formato, cancelaciones, otros turnos, llamadas a herramientas, bloques de código ni respuestas con marcadores contradictorios.
- Dos resultados consecutivos sin hallazgos omiten solo las repeticiones restantes seguidas de esa fila, deteniéndose antes de puntos de revisión, inserciones o mensajes editados puntualmente.
- El contador no se comparte entre filas ni pasos de secuencia, y marcar manualmente una solicitud incierta como completada no cuenta como sin hallazgos.

## Puntos de revisión y control de ejecución

- **Puntos de revisión guardados**: Añade pausas en listas o secuencias para aprobar antes de continuar en futuras ejecuciones. **Fin de lista** en una secuencia sigue a la última fila activa de esa lista vinculada, y el final de fila sigue al número de repeticiones. Si se elimina o desactiva el destino o una repetición concreta, reasigna o elimina el punto. Varias revisiones en el mismo turno se aprueban juntas; tras el último turno finaliza automáticamente.
- **Control en curso**:
  - **Pausar / Reanudar**: Deja terminar el turno actual y retiene el siguiente envío.
  - **Aprobar y continuar**: Envía el siguiente mensaje detenido en un punto de revisión.
  - **Gestionar pendientes**: Reordena, edita, omite o cambia revisiones de filas aún no enviadas, y añade un mensaje al inicio con **Insertar siguiente instrucción**. Editar pausa automáticamente la cola.
  - **Añadir a la cola** — Añade una lista o secuencia guardada durante la ejecución. Solo cuentan los turnos pendientes. Si el lote supera el espacio disponible o el límite de 8 MiB, no se añade ningún turno. Puedes mover o quitar lotes. Se conservan las revisiones y la recuperación.
  - **Detener envíos pendientes**: Descarta la cola restante.
  - **Cancelar turno actual**: Comprueba que el turno activo pertenece a PQ, pide cancelación a DSH y detiene los envíos restantes (no revierte cambios ya aplicados).
- **Entrada externa**: Si se detecta otro mensaje pendiente en DSH, el avance automático queda retenido hasta que vuelva a estar inactivo. Si la propiedad de la solicitud no es clara o se mezcla otra entrada en el turno actual, la ejecución se detiene.

## Recuperación y conflictos de guardado

### Recuperación de ejecuciones

1. Tras recargar la aplicación o la página, abre **PQ** en el **mismo perfil y la misma sesión**.
2. Si existe una ejecución guardada, revisa la evidencia de la solicitud anterior, los conteos previstos (completados, omitidos, pendientes), las omisiones automáticas, las pausas de revisión y el próximo mensaje.
3. Si la solicitud sigue en curso, espera a que termine y pulsa **Revisar historial**. Si el resultado es incierto, comprueba la conversación y los efectos reales antes de elegir **Marcar la solicitud anterior como completada** u **Omitir solicitud anterior** (ninguna reenvía la solicitud anterior).
4. Pulsa **Recuperar ejecución** y después **Reanudar** o **Aprobar y continuar** para enviar lo pendiente. **Descartar registro** borra únicamente el registro guardado.

Por defecto, una pantalla controla la ejecución avanzada. La revisión compartida permite participar a otras pantallas del mismo perfil. Tras 15 segundos sin contacto, la pantalla pierde el control. El turno enviado continúa. Con todas las pantallas cerradas, solo se envían nuevos turnos si se activó la ejecución en segundo plano al inicio. Los puntos de revisión siguen requiriendo aprobación.

### Conflictos de guardado

Si varias ventanas editan el mismo perfil, el primero que guarda define la última versión. El siguiente guardado conflictivo abre **Resolver conflictos**:

- Cuando solo cambiaron filas distintas de la misma lista, se propone una combinación en **Vista previa de la lista combinada**.
- Los cambios solapados o las modificaciones de orden, puntos de revisión, declaraciones de variables, fuentes vinculadas o secuencias requieren elegir entre tu borrador y la última versión guardada.
- Las referencias rotas o los nombres duplicados bloquean el guardado. **Guardar copia completa** añade tu borrador entero con nuevos ID (bajo los mismos límites de tamaño). Si ocurre otro guardado durante la revisión, se vuelve a comparar con la nueva base.

## Importación, exportación y resúmenes

### Importación y exportación JSON

| Formato | Identificador (`format`) | Incluye | Excluye |
|---|---|---|---|
| Prompt Queue JSON v1 / v2 | `dsh-prompt-queue` | Listas seleccionadas y dependencias, o todo (`v2` si declara datos de ejecución) | Historial de ejecuciones, metadatos del perfil, valores de entrada |
| JSON solo de estructura v1 | `dsh-prompt-queue-structure` | Orden, repeticiones, estado activo, vínculos a fuentes, posiciones de revisión | Nombres, texto, ID originales, declaraciones de variables/entradas, parada condicional |

- La importación muestra vista previa antes de **Añadir a listas → Guardar**. Se crean copias independientes, se numeran nombres repetidos y nunca se ejecuta automáticamente.
- Al importar solo estructura se generan nombres numerados; debes rellenar cada fuente compartida una vez y cada fila directa (incluidas las desactivadas).

### Resúmenes de ejecución

**Guardar resúmenes** dentro de **Resúmenes** en la parte superior de PQ está desactivado por defecto. Al activarlo se guardan hasta las 20 ejecuciones más recientes iniciadas a partir de ese momento.

- Incluye: orden inicial de pasos, motivo de cierre, conteos (completados, omitidos manualmente, omitidos automáticamente, sin terminar), tiempo transcurrido (con esperas y recuperación) y códigos de resultado condicional
- Excluye: prompts, respuestas, rutas, tokens, nombres de lista e ID de sesión
- Desactivar y confirmar el borrado elimina los resúmenes activos y guardados (los registros de recuperación y presets se mantienen).
- Seleccionar dos registros como `A` y `B` calcula `B − A` localmente. Con igual número de pasos se muestra también la comparación por posición. Recargar o desactivar limpia la selección.

## Almacenamiento y límites

### Archivos del perfil (`prompt-queue/`)

| Archivo | Uso | Notas |
|---|---|---|
| `presets.json` | Listas, fuentes compartidas, secuencias y puntos de revisión | Texto plano |
| `presets.v1.backup.json` | Copia automática previa al primer guardado de un archivo v1 antiguo | Texto plano; rechaza guardar si difiere del origen |
| `presets.lock.sqlite` | Serializa la comprobación de conflictos y sustitución del archivo | Editores externos u hosts antiguos no usan este bloqueo |
| `runs-v2.sqlite` | Puntos de control de recuperación y tablas opcionales de resúmenes | Prompts en texto plano (se vacían al finalizar, detener o descartar) |
| `preferences.sqlite` | ID fijados y recientes | Excluido de respaldos JSON |

### Límites

| Elemento | Límite |
|---|---|
| Turnos pendientes | 100 |
| Archivo de perfil / importación JSON | 2 MiB |
| Fuentes compartidas por archivo | 2.000 |
| Listas + secuencias por archivo | 500 |
| Petición de guardado de ejecución (UTF-8 JSON) | 8 MiB |
| Historial deshacer / rehacer del editor | 20 cambios / 8 MiB serializados (en memoria) |
| Resúmenes guardados | Últimos 20 |
| Ejecuciones recientes mostradas | Últimas 8 |

El servidor comprueba los identificadores y las revisiones. Si se pierde la respuesta, se consulta el recibo sin repetir la orden.

## Limitaciones

- Cada envío espera confirmación de recepción, mensaje de usuario con el mismo ID de solicitud, cierre normal del turno y estado inactivo. Un turno completado no garantiza que el trabajo del modelo sea correcto.
- La parada condicional depende del informe del modelo y no garantiza ausencia de defectos.
- No se garantizan reintentos automáticos ni ejecución exactamente una vez (exactly-once). Un corte de red puede desincronizar la aceptación en DSH y el guardado local.
- Mientras el cliente está cerrado no se envían nuevas solicitudes; las ya enviadas pueden seguir ejecutándose en DSH.
- La ejecución se detiene si faltan los contratos requeridos de sesión, eventos, cancelación o ID de solicitud, o si no puede verificarse la estructura del mensaje final en un turno condicional.
- Los envíos requieren un bloqueo exclusivo y un cliente compatible.
- `presets.json`, `presets.v1.backup.json`, los registros activos en `runs-v2.sqlite` y las exportaciones JSON v1/v2 guardan prompts en texto plano. No guardes ni introduzcas secretos.
- Los espacios del editor y contratos de eventos pueden cambiar según la versión de DSH. Las comprobaciones web no certifican la interfaz de escritorio.

## Desarrollo y verificación

Usa `npm run typecheck` para revisar JS y JSX en src. `npm run smoke` requiere la versión de referencia `0.3.0-rc.4`. Las demás se prueban por separado. Si falta un evento, se detiene el envío automático. Comprueba el resultado en la misma sesión antes de recuperar.

```sh
npm run typecheck
npm test                   # Compilación y pruebas unitarias
npm run benchmark:storage  # Mide solicitudes y bytes en 15/21/100 turnos (tope de 699.209 bytes en 21 turnos)
npm run smoke              # Instala en un perfil web temporal y ejecuta E2E con modelo simulado (DSH + Chrome)
npm run benchmark          # Ejecuta pruebas de almacenamiento, p95 de vista previa, notificaciones y cola/recuperación
```

Variables y opciones de verificación por host:

- `DSH_HOST_DIR`: Ruta de instalación base de DSH (por defecto usa la ruta estándar de Windows)
- `DSH_CANDIDATE_DIR`: Ruta de una instalación candidata independiente (valida el mismo `.tgz` por SHA-256 en perfiles temporales separados)
- `npm run smoke -- --require-candidate`: Exige aprobar tanto la base como la candidata. Los resultados se guardan en `dist/host-checks.json`; aprobar una candidata no cambia automáticamente la versión soportada.
