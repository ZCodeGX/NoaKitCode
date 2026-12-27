# Kit Noa para VS Code

| Archivo | Qué hace |
|---|---|
| `vsix/1-noa-color.vsix` | Color para `.noa` y `.nc`, temas Noa Oscuro y Claro |
| `vsix/2-noa-autocompletado.vsix` | Sugerencias, auto-import, firmas, ayuda, atajos |
| `vsix/3-noa-ejecutar.vsix` | Errores en rojo y avisos en amarillo, F6 revisar, F7 compilar, Ctrl+F5 ejecutar, F5 depurar |

## Instalar

1. Desinstala o desactiva la extensión antigua «noa Language Support».
2. En VS Code: Extensiones → menú `···` → **Install from VSIX…**, en orden 1, 2 y 3.
3. En el proyecto Noa, aplica el cambio del compilador (opcional, muy recomendado) y compila:

```sh
git apply ruta/a/compilador-noac-check.patch
cargo build
```

El parche añade `noac check` y la línea y columna en los errores de sintaxis. Sin él, las extensiones
funcionan, pero los errores de sintaxis se marcan sin línea exacta.
Si VS Code no encuentra el compilador, indica su ruta en el ajuste `noa.compilerPath`.

## Límites

- `noac` informa de un error cada vez.
- Los errores de tipos no traen línea: se localizan por el nombre citado en el mensaje (aproximado).
- No hay puntos de parada en `.noa`: el compilador no genera información de depuración.
- Se ha probado con el compilador real y una simulación de VS Code, no dentro de VS Code.

## Fallos encontrados en el compilador (no corregidos)

- Las f-strings con `{...}` fallan: `función no importada ... utils.stringify`.
- `import Lib::math::trig;` + `trig.sin(1.0)` falla al enlazar.
- La referencia muestra `list::new()`, pero lo que compila es `list.new()`.
