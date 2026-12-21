# DSH Prompt Queue 0.13

[English](README.en.md) · [한국어](README.md) · [简体中文](README.zh-Hans.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Français](README.fr.md)

Envía instrucciones en orden en una sesión web de DeepSeek Harness 0.3.0-rc.4. Cada mensaje espera a que termine el turno anterior. Usa una sesión normal sin actividad. No admite TUI ni subagentes.

## v0.24 · Prompt Queue

Las pruebas de DSH verifican por instalación el acceso a ajustes, la sustitución de entradas, la recuperación, la cancelación y la lectura de listas antiguas. Se mantiene la compatibilidad con 0.3.0-rc.4. La interfaz de escritorio se verifica por separado.

Los resúmenes están desactivados por defecto. Elige A y B para comparar localmente pasos completados, omitidos manual o automáticamente, sin terminar y tiempo (B − A). Si hay tantos pasos en A como en B, puedes compararlos por posición. Las tareas pueden diferir y el tiempo puede incluir esperas y revisiones. Actualizar o desactivar el historial borra la selección.

Si dos ventanas editan filas distintas de una lista, revisa la combinación propuesta y los números de fila antes de guardar. También puedes elegir una sola versión. Si cambia la misma fila, el orden, las revisiones, las variables, las fuentes vinculadas o las combinaciones, elige manualmente. Un nuevo guardado exige otra comparación.

Tras una interrupción, abre **PQ** en la misma sesión. Comprueba el historial disponible, los recuentos previstos, los saltos automáticos, las revisiones y el siguiente mensaje. Si hay dudas, comprueba el resultado antes de marcar la solicitud como completada u omitida. Ninguna opción la reenvía. Reanuda o aprueba por separado para continuar.

Activa **Datos de ejecución** en la fila y escribe `{{input.place}}`. Enter pide cada nombre una vez por combinación. Revisa antes de ejecutar. Los valores literales no se guardan en listas, exportaciones ni resúmenes. El texto final se envía al modelo y se guarda sin cifrar para la recuperación. Evita los secretos. Solo las exportaciones con declaraciones usan JSON v2. Las estructuras las omiten.

**Compartir solo la estructura** exporta la selección. **Compartir todas las estructuras** exporta todas las listas y combinaciones. Se ven el orden, las repeticiones, el estado activo, los vínculos y las revisiones. Se excluyen nombres, textos, ID originales, sustitución de variables y cierre anticipado. Al importar se asignan nombres numerados. Completa cada fuente una vez y cada fila independiente, incluso las inactivas. Revisa, añade y guarda.

La ejecución rápida reutiliza los resultados al navegar con las flechas. Al editar listas largas se reutiliza el tamaño en bytes del texto sin cambios y se recalcula el plan si cambian las fuentes vinculadas o los puntos de revisión.

Abre **Impacto** para comparar el texto guardado con el editado en el orden del borrador. Verás listas y combinaciones activas, turnos modificados y revisiones. Las fuentes nuevas muestran todos los usos activos. Desde una fila puedes separar una copia y, tras confirmar, restaurar el texto compartido guardado. Se mantienen los cambios de título y las combinaciones siguen usando la lista.

Usa ↶ Deshacer y ↷ Rehacer antes de guardar. Escribir en un campo o importar un lote cuenta como una operación. Ctrl+Z conserva su función nativa. El historial se mantiene en memoria mientras el editor esté abierto (20 cambios y 8 MiB serializados como máximo). Se borra al guardar correctamente y no afecta a la cola en curso.

Selecciona un paso o usa Tab para ver su título completo y hasta dos líneas de texto. La ejecución rápida muestra el primer paso activo, el máximo de turnos y si hay revisiones.

En **Settings → Prompt Queue**, elige una lista y edita un paso y sus repeticiones. Abre **Puntos de revisión** o **Ajustes de lista** para más opciones. Guarda los cambios. En una conversación, abre **PQ**, busca, elige con ↑/↓ y pulsa Enter para ejecutar. Usa **Vista previa** para revisar antes de enviar o **Gestionar listas** para editar.

## Iniciar una ejecución

1. Pulsa **PQ** junto al cuadro de entrada. **Automático · DSH** consulta el idioma de DSH al abrir el panel y, si no está disponible, el del navegador. Los idiomas no admitidos usan inglés. La selección manual se recuerda localmente.
2. Elige una lista o **＋ Nueva lista**. Crea una invitación a un paseo o al club de lectura en seis turnos. Prueba seis mejoras o 15 variantes. Cada ejemplo combinado tiene 21 turnos.
3. Comprueba cada mensaje en **Vista previa**. Los ejemplos piden texto en el chat. Tus instrucciones se guardan en el perfil local hasta que las envíes o exportes.
4. Inicia la ejecución en la sesión de destino. Cerrar el panel no la detiene. **Detener envíos pendientes** impide el siguiente envío. **Cancelar turno actual** también solicita a DSH que interrumpa el turno activo.

## Listas y recuperación

- Editar una fuente compartida afecta a todas las filas vinculadas. Separa una copia para editarla por su cuenta. Activa las variables `{{step}}` y `{{repeat_index}}` para usar los números de fila original y repetición, desde 1.
- Un punto de revisión pausa la cola hasta tu aprobación. Con 3–5 repeticiones, la parada anticipada omite las restantes tras dos respuestas consecutivas sin hallazgos. Verifica los resultados del modelo.
- **Guardar** escribe las listas en texto plano en el perfil DSH. Evita secretos. Cambiar el idioma conserva los textos guardados. En **Importar y exportar JSON → Añadir listas predeterminadas**, revisa las copias, añádelas y guarda. Las exportaciones estándar v1 incluyen fuentes y rutas.
- Límites de 100 turnos, 2 MiB para listas y 8 MiB por ejecución. Al recargar, abre PQ y comprueba la última solicitud antes de recuperar. No se reenvían solicitudes dudosas. Los resúmenes opcionales conservan hasta 20 ejecuciones sin instrucciones ni respuestas.

## Instalación

Usa Node.js 22.13+ y npm. Reinicia el perfil web después de instalar. Desinstala con `dsh plugin --profile web remove @0disoft/dsh-prompt-queue`. Se conservan las listas.

```sh
npm ci
npm test
npm pack
dsh plugin --profile web add ./0disoft-dsh-prompt-queue-0.24.1.tgz
```
