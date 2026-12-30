# Presupuesto casa: guía para trabajar en el proyecto

Aplicación web para el presupuesto de una casa: presupuesto mensual por banco, huchas para los pagos que no son mensuales, tesorería, simulación, extras, traspasos, tarjetas de crédito e importación de extractos del banco. Se publica en GitHub Pages: https://ifortanc.github.io/presupuesto-casa/

Responde y escribe siempre en **castellano**: textos de la app, comentarios del código, mensajes de commit y explicaciones.

## Reglas que no se rompen

1. **Sin IA al usarla.** La app funciona sola en el navegador, con JavaScript determinista. Ninguna función puede llamar a un modelo de IA ni a un servicio externo mientras se usa. La IA (Claude Code) solo sirve para desarrollarla. Por ejemplo, la importación de extractos usa columnas fijas por banco, coincidencia de importe, fecha y texto, y reglas que guarda el usuario.
2. **Ningún dato personal en el repositorio.** El repositorio es público. No subas importes reales, nombres de personas, extractos, Excels, JSON con datos ni correos. Los datos de cada casa viven en su navegador o en su OneDrive. Para probar, usa `js/demo.js` (datos inventados).
3. **`main` es producción.** Lo que entra en `main` se publica al momento en la web y en la app instalada de quienes la usan, y esa web abre sus datos de OneDrive. Trabaja siempre en una rama y abre una *pull request*. No hagas push a `main`.
4. **Cambia la versión al publicar.** En `index.html`, sustituye el `?v=AAAAMMDDx` de todos los `<script>` y del `<link>` de estilos por uno nuevo (fecha + letra). Si no, el navegador sigue usando la copia vieja.
5. **Igual de cuidado en el ordenador y en el móvil.** Todo cambio de una vista se hace en las dos: tabla de 12 meses en el ordenador y vista de un mes en el móvil.
6. **Commits sin correo del trabajo.** Usa el correo *noreply* de tu cuenta de GitHub (`usuario@users.noreply.github.com`).

## Cómo probar

```
node --test pruebas/motor.test.mjs   # motor de cálculo con los datos de demostración (sin navegador)
node pruebas/navegador.mjs           # la app en Edge o Chrome sin ventana, con los datos de demostración
node servidor.mjs                    # la app en http://localhost:8080/ para verla a mano
```

Pasa las dos pruebas antes de abrir una *pull request*. Si cambias un cálculo o una vista, añade o ajusta la prueba correspondiente.

- `pruebas/navegador.mjs` busca Edge o Chrome. Si no los encuentra, indica la ruta en la variable `NAVEGADOR`. Usa un perfil temporal que se borra al acabar.
- Desde `http://localhost` la app arranca con los datos de demostración, guardados en el navegador. No hace falta entrar con Microsoft para desarrollar.

## Estructura

| Archivo | Qué hace |
|---|---|
| `index.html` | Página única. Carga los scripts en orden y registra `sw.js`. |
| `js/calc.js` | **Motor de cálculo** (`Calc`): huchas, presupuesto por banco, tesorería, diario, tarjetas, paso de año y simulación. No toca el DOM. |
| `js/ui.js` | Interfaz (vistas, tablas, diálogos, filtros, móvil). Estado en `S`, filtros en `F`. |
| `js/storage.js` | Guardado: `Storage.Local` (localStorage) o OneDrive, con la misma interfaz. |
| `js/onedrive.js`, `js/auth.js`, `js/config.js` | Inicio de sesión Microsoft (PKCE) y lectura y escritura en OneDrive por Microsoft Graph. Los conflictos se controlan con eTag: se avisa y se recarga, nunca se pisa. |
| `js/banco.js`, `js/xls.js` | Lectura de extractos (.xls y .csv) y emparejamiento con gastos, ingresos, traspasos y cargos de tarjeta. |
| `js/bloqueo.js` | PIN por dispositivo. |
| `js/demo.js` | Datos de demostración inventados. |
| `manifest.webmanifest`, `sw.js`, `iconos/` | App instalable (PWA). `sw.js` pide primero a internet y usa la copia guardada solo sin conexión. |
| `pruebas/` | Pruebas automáticas. |

### Datos

- `catalogo.json`:
  - `cuentas`: id, nombre y color. Una tarjeta lleva además `tipo: 'tarjeta'`, `pagaDesde`, `diaCorte` y `diaCargo`.
  - `partidas`, `modosPago` y `reglasBanco`.
- `anio-AAAA.json`, uno por año:
  - `conceptos`: gastos con `frecuencia` M, MH, T, C, S, A o V, `importe`, `mesPago`, `dia`, `cuentaId` y `partida`.
  - `valores[id][mes]`: importe real o escrito, `pagado`, `pausa`, `banco`, `pagos` y `fecha`.
  - `ingresos` e `ingresosValores`, con `cobrado` y `fecha`.
  - `extras`, con fecha. Los traídos del año anterior llevan `deAnterior` (`anio` y `clave` del pago de origen) para no ofrecerlos dos veces.
  - `transferencias`, que son los traspasos entre cuentas.
  - `saldosIniciales`, `huchasIniciales`, `cargosIniciales` y `cargosTarjeta`.
  - `movimientosBanco`.
  - `mesInicio` y `sinHuchas`, para años que empiezan a mitad.
  - `simulacion`: solo los cambios de la simulación.
  - `historialAvisos`.

## Decisiones de diseño (no cambiarlas sin preguntar)

- **Huchas.** En los pagos no mensuales, cada mes se aparta lo que falta dividido entre los meses que quedan hasta el pago. Después del pago se aparta pago/12 para el siguiente. El mes del pago cuenta el pago completo, porque el total del mes es la suma de lo que se ve en las celdas. La frecuencia MH es una cuota fija mensual que cubre una factura variable.
- **Tres vistas en la pestaña Meses:**
  - **Presupuesto.** Tabla de 12 meses por partida, con la columna «Día» (solo el día de cargo).
  - **Tesorería.** Diario en orden de fecha con gastos, ingresos, traspasos y cargos de tarjeta juntos:
    - Muestra lo ocurrido y lo previsto (en cursiva).
    - Lleva una columna de saldo por banco, «Saldo estimado», en rojo si es negativo.
    - El resumen de arriba es solo lo real.
    - Aquí se pueden cambiar el importe y la fecha de un mes concreto.
  - **Simulación.** Igual que Tesorería, pero con todo lo previsto. Sus cambios se guardan aparte, en `anio.simulacion`, no tocan los datos reales, se marcan en morado y se pueden deshacer uno a uno o todos a la vez.
- **Estados de un importe**, con los nombres que eligió el usuario: Real (de extracto), Real (a mano), Fijado (importe escrito a mano, aún sin pagar) y Estimado (lo calcula la app a partir del concepto; es el estado de partida). Por dentro siguen llamándose `previsto` (Fijado) y `calculado` (Estimado).
- **Filtros** tipo Excel, con casillas y varios valores a la vez: Bancos, Frecuencias, Estado y Tipo. Los filtros no cambian los resúmenes por banco.
- **Pago parcial del extracto.** Hasta fin de mes cuenta lo pagado más lo que falta hasta lo previsto (fila «(falta)»). Después, solo lo pagado. Se pinta en verde proporcional.
- **Huchas en Tesorería.** Lo apartado no resta del saldo, pero tiene que seguir en el banco:
  - Salen filas informativas: «Apartar para X», con la fecha del pago para el que se guarda, y «Se usa la hucha de X».
  - El resumen lleva una línea «Apartado en huchas».
  - La celda de saldo sale en ámbar si el saldo no llega a lo apartado. El rojo es solo para el saldo negativo.
- **Tarjeta de crédito.** Las compras se acumulan en la cuenta de la tarjeta y se cargan solas en la cuenta que la paga, el día de cargo, con lo comprado hasta el día de corte. En el presupuesto cuentan en la cuenta que paga.
- **Paso de año.** Los saldos (siempre con lo pagado, para que cuadren con el banco; no hay modo «estimado»), los cargos de tarjeta y las huchas se pasan al año siguiente cuando el usuario lo decide. Si el punto de partida no coincide con el año anterior, se avisa; no se actualiza solo.
- **Pagos sin pagar al cambiar de año.** En «Pasar saldos» se ofrecen los pagos (conceptos y extras) sin marcar como pagados, de cualquier mes y sin esperar al 31 de diciembre; salen marcados los de diciembre y el usuario marca los demás. Los elegidos entran en el año siguiente como extras «(pendiente de AAAA)», en el mes que elija el usuario, y cuentan en su presupuesto. No cambian las huchas.
- **Primer uso en un dispositivo nuevo** (https): pantalla de bienvenida para entrar con Microsoft, no datos de demostración.

## Forma de trabajar

- Si hay dudas sobre lo que se quiere, pregunta antes, de una en una.
- Antes de dar algo por hecho, ejecuta las pruebas y míralo en el navegador (ordenador y móvil).
- Mantén `README.md` al día cuando cambie lo que la app hace.
