# app-libraries-transaction

Herramientas para exportar bibliotecas de DiceCloud, convertirlas y cargar
bibliotecas o colecciones en una instancia local. Ejecuta los comandos desde
esta carpeta.

## Requisitos

- Node.js y npm.
- La instancia local de DiceCloud debe estar iniciada.
- El importador necesita conectarse al Mongo de esa instancia y un `LOCAL_USER_ID`
  que exista en esa base.

Instala las dependencias una vez:

```sh
npm ci
```

La configuración está en `config.js` y se puede sobrescribir mediante variables
de entorno:

| Variable | Valor predeterminado | Uso |
| --- | --- | --- |
| `MONGO_URL` | `mongodb://127.0.0.1:3001/meteor` | URL del Mongo local |
| `DB_NAME` | `meteor` | Base de datos |
| `LOCAL_USER_ID` | (sin definir) | Usuario local que será dueño de lo importado |
| `DATA_DIR` | `./data` | Carpeta de datos; contiene `raw/`, `v2/` y plantillas |

No uses el puerto del servidor web como puerto de Mongo. Por ejemplo, en la
configuración de desarrollo de este clon el servidor web escucha en `3010` y
Mongo en `3011`; en ese caso usa:

```sh
export MONGO_URL='mongodb://127.0.0.1:3011/meteor'
```

Antes de importar, verifica el destino y obtén el ID de usuario que corresponde
a esa misma base:

```sh
npm run diagnostico
```

Comprueba en la salida la base, el usuario y el estado de las bibliotecas. No
continúes si la URL apunta a otra instancia o el ID no corresponde al usuario
local que debe ser dueño de la biblioteca.

## Importar bibliotecas en DiceCloud `master`

DiceCloud `master` consulta el esquema web (`parent/ancestors/order`), mientras
que `develop` usa el esquema local (`root/left/right/parentId`). El importador
usa `master` como esquema predeterminado; para una base `develop`, selecciona el
modo `--local` (o `npm run importar:develop`).

El importador valida el formato de cada archivo y lo compara con el esquema
existente en Mongo antes de escribir. Si detecta una mezcla incompatible, se
detiene sin escribir. Para una conversión completa de esquema, `--migrar-esquema`
solo permite continuar cuando los archivos de entrada cubren todas las
bibliotecas que siguen en el esquema opuesto. Al terminar, vuelve a comprobar
que no queden nodos incompatibles en cada biblioteca.

No uses `--migrar-esquema` para una importación parcial. El importador carga
**todos** los JSON de la carpeta de entrada elegida; usa un `DATA_DIR` aislado
si no quieres importar todos los JSON del directorio compartido.

### Recuperar una base `master` con nodos `develop`

Si un traspaso anterior dejó nodos con `root/left/right/parentId` en una base
`master`, no ejecutes `reparar:parentid` ni vuelvas a importar una sola
biblioteca. Coloca en `data/raw/` el conjunto completo de exportaciones web que
cubre todas las bibliotecas afectadas. En esa terminal, quita cualquier
`DATA_DIR` aislado configurado para una importación individual y comprueba
primero el destino:

```sh
unset DATA_DIR
MONGO_URL='mongodb://127.0.0.1:3011/meteor' \
LOCAL_USER_ID='ID_DEL_USUARIO_LOCAL' \
npm run importar -- --web --librerias --migrar-esquema --dry-run
```

Confirma que el dry-run lista todas las bibliotecas afectadas y sus recuentos.
Si falta alguna, detente: el importador rechazará la migración incompleta. Solo
después de verificar la lista ejecuta el mismo comando sin `--dry-run`:

```sh
MONGO_URL='mongodb://127.0.0.1:3011/meteor' \
LOCAL_USER_ID='ID_DEL_USUARIO_LOCAL' \
npm run importar -- --web --librerias --migrar-esquema
```

`--migrar-esquema` es una autorización explícita para la conversión completa,
no una opción habitual para añadir bibliotecas.

En una terminal, desde `app-libraries-transaction`:

```sh
export MONGO_URL='mongodb://127.0.0.1:3011/meteor'
export LOCAL_USER_ID='ID_DEL_USUARIO_LOCAL'
export DATA_DIR="$PWD/data/otterfolk-master"
```

Reemplaza `ID_DEL_USUARIO_LOCAL` por el `_id` verificado con `npm run diagnostico`.
Usa el puerto de Mongo de tu instancia si es distinto de `3011`.

1. Extrae de la base destino las formas de nodos que usa esa versión de DiceCloud:

   ```sh
   npm run plantillas
   ```

   Este comando solo lee Mongo y guarda las plantillas en
   `"$DATA_DIR/plantillas.json"`.

2. Genera Otterfolk:

   ```sh
   npm run generar:otterfolk
   ```

3. Convierte el árbol al esquema consultado por `master`:

   ```sh
   npm run convertir:otterfolk:master
   ```

   El comando valida que haya exactamente un JSON de Otterfolk en `v2/`, que
   los IDs y la jerarquía sean coherentes y que el relleno de Otterfolk tenga
   `libraryTags: ["race"]` (sin `LoV`). El archivo convertido queda bajo
   `"$DATA_DIR/raw/"`.

4. Haz primero una simulación en la base `master` ya compatible:

   ```sh
   npm run importar -- --web --librerias --dry-run
   ```

   Confirma que solo procesa `Otterfolk and other races` y que informa 29 nodos
   (o la cantidad que corresponda a la versión de los datos).

5. Si el destino y el archivo son correctos, importa:

   ```sh
   npm run importar -- --web --librerias
   ```

   La biblioteca se guarda con el usuario local como dueño. Al repetir la
   importación, se reemplazan la biblioteca y los nodos que tengan los mismos
   IDs estables; si una edición posterior elimina nodos, revisa y limpia esos
   nodos antiguos por separado.

6. Comprueba en la aplicación que la biblioteca y sus nodos están presentes.
   Otterfolk aparece como relleno solo si el slot admite todos los tags que
   tenga el relleno.

Para importar nuevas bibliotecas en una base `master` ya migrada, usa el esquema
web sin `--migrar-esquema`, por ejemplo `npm run importar -- --web --librerias`.
No uses `--local` en `master`; el importador rechazará el esquema equivocado
antes de escribir. `npm run importar:develop` es el acceso explícito al esquema
local.

## Hacer que Otterfolk aparezca en un slot de raza

El relleno Otterfolk está etiquetado con `race`, sin `LoV`. DiceCloud exige que
un relleno coincida con todos los tags de `Tags Required`. Por tanto, si un slot
requiere `race` y `LoV`, Otterfolk no aparecerá.

Para permitirlo solo en un personaje:

1. Abre ese personaje y cancela el diálogo **Fill Slot** si está abierto.
2. En el árbol del personaje, abre la propiedad **Species** directamente; no
   abras el selector **Fill Slot**.
3. Pulsa **Edit** en la barra de la propiedad.
4. En **Tags Required**, quita `LoV` y deja `race`; guarda con **Done**.
5. Vuelve a abrir **Fill Slot** y busca Otterfolk.

Esto cambia el filtro de ese personaje, no el slot del ruleset. También permite
que otras opciones accesibles etiquetadas `race`, aunque no tengan `LoV`,
aparezcan en ese slot. Si el slot heredado no se puede editar, crea o usa un
slot editable en el personaje en vez de modificar la biblioteca compartida del
ruleset.

## Desactivar las restricciones de Patreon en desarrollo

La instancia puede arrancarse con las restricciones de Patreon desactivadas
para todos los usuarios mediante el archivo de settings incluido en la app:

```sh
cd ../app
meteor run --port 3010 --settings exampleMeteorSettings.json
```

Esto no cambia por sí solo el permiso de edición de un personaje: el usuario
también debe tener permiso para editarlo. El ajuste únicamente habilita los
beneficios y límites que controla Patreon.

## Otros comandos

```sh
npm run importar -- --help
npm run diagnostico
npm run diagnostico:arbol
npm run diagnostico:personaje
npm run plantillas
```

El importador admite `--librerias`, `--colecciones`, `--dry-run`,
`--sin-suscribir` y `--web`. Sin `--librerias` ni `--colecciones`, importa
ambas; para Otterfolk usa explícitamente `--web --librerias`.

El exportador web requiere una sesión de DiceCloud en Firefox:

```sh
npm run exportar -- --nombre="Nombre exacto de la biblioteca"
npm run convertir
```

`convertir` transforma las exportaciones web de `raw/` al esquema local
`root/left/right` de `v2/`; es el flujo inverso al convertidor específico de
Otterfolk para `master`.

## Añadidos posteriores

- `importar.js --solo=texto[,texto]`: escribe solo los archivos cuyo nombre o librería contenga ese texto
  (p. ej. `--solo=Otterfolk`). La validación previa sigue cubriendo toda la carpeta. Los archivos
  `*_INCOMPLETA.json` se omiten con un aviso.
- `npm run explorar`: entiende el esquema de master (ancestors/parent/order) y el de develop.
- `npm run generar:otterfolk -- --web`: genera Otterfolk directamente en el esquema master (`data/raw`).
- `npm run diagnostico:condiciones -- --lib=<id> --personaje=<id>`: por qué un relleno aparece como
  «no cumple requisitos» (compara las condiciones de la librería con las variables del personaje).
