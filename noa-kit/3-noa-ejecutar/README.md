# Noa 3: Errores, compilar, ejecutar y depurar

| Atajo | Acción |
|---|---|
| F6 | Revisar errores |
| F7 | Compilar (binario en `target/`) |
| Ctrl+F5 | Revisar, compilar y ejecutar (no ejecuta si hay errores) |
| F5 | Depurar: ver `.nc` / `.ll` o abrir lldb/gdb |

- **Rojo**: errores (llaves o cadenas sin cerrar al escribir; errores de `noac` al guardar).
- **Amarillo**: variables, parámetros e imports sin usar, `mut` innecesario.
- `noac` informa de un error cada vez: tras corregirlo, guarda y aparecerá el siguiente.
- Depurar línea a línea en `.noa` todavía no es posible: el compilador no genera información de depuración.
