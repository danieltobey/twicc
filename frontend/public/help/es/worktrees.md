Un worktree es una segunda copia de trabajo del mismo repositorio, con una
**rama diferente** y en su **propia carpeta**, que comparte el historial del repositorio. Te
permite a ti (o a un agente) trabajar en una rama de funcionalidad sin tocar tu copia
principal.

En TwiCC, un worktree aparece como **su propio** [proyecto](help/projects),
vinculado automáticamente al repositorio principal. Sus sesiones, costo y actividad **se suman a la vista del
proyecto padre**, así que lo ves todo junto en lugar de separado.

### Dónde se crean los worktrees

La configuración **directorio de worktrees** decide dónde crea TwiCC los nuevos worktrees
y rellena previamente la ruta cuando creas uno. El global es una **plantilla**
con marcadores que se resuelven por proyecto: `{git_root}` (su raíz de Git),
`{project_name}` (su nombre, o el nombre de la carpeta si no tiene) y `{project_basedir}`
(el nombre de su carpeta). Así, `{git_root}/.worktrees` mantiene los worktrees dentro de cada repositorio,
mientras que `/home/me/worktrees/{project_name}` los reúne todos en un solo lugar. Cada
proyecto puede sobrescribirlo con su propia ruta absoluta. Define la plantilla global en
**Configuración → Proyectos**. Define la ruta de un proyecto en su cuadro de diálogo de edición.

### Crear uno

Creas un worktree al iniciar una nueva sesión en él. En un menú de **Nueva sesión**,
cada fila de proyecto tiene a su derecha un botón de worktree (una rama con un **+**);
haz clic en él para abrir el cuadro de diálogo de worktree. (El botón solo aparece para
los proyectos que son repositorios Git.)

En el cuadro de diálogo:

- **Worktree nuevo**: TwiCC crea el worktree y su rama en la ubicación
  elegida.
- **Worktree existente**: adopta un worktree que ya está en el disco y que TwiCC aún no
  conoce (la pestaña «Worktree existente»).

En ambos casos, puedes iniciar de inmediato un borrador de sesión en el nuevo worktree.

### Limpiar

**Archivar** oculta el worktree en el selector de proyectos y en los menús de
Nueva sesión. Sus archivos permanecen en el disco.

Abre **Worktrees** justo debajo de **Artefactos** en la barra lateral izquierda.
Elige un repositorio y selecciona **Actualizar** para ver la lista actual.
La URL conserva el repositorio elegido. La lista incluye las copias creadas
fuera de TwiCC y los proyectos archivados. Busca por rama o ruta, filtra por
estado u ordena por rama, estado o última actividad de chat visible.

Abre **Detalles de revisión** para ver los marcadores de operaciones de Git,
los problemas de inspección y una muestra de rutas con cambios. Las rutas
probablemente generadas y los datos locales de desarrollo se distinguen por
separado. Se siguen aplicando las comprobaciones habituales de eliminación.

**Hablar con un agente** abre un borrador editable y sin enviar para una
revisión de solo lectura en esa copia. TwiCC puede registrar una copia
externa y pide confirmación antes de desarchivar un proyecto. La copia
debe seguir existiendo y coincidir con la lista.

En una copia que se puede eliminar, **Eliminar worktree** muestra la ruta y la
rama antes de la confirmación. Cierra primero los editores y las herramientas
externas que usen la carpeta. TwiCC vuelve a comprobar la copia y elimina la
carpeta. La rama, los commits y el historial de chats se conservan.
