# Presupuesto casa

Aplicación web para llevar el presupuesto doméstico: presupuesto mensual con huchas para los pagos no mensuales, tesorería y simulación por banco, extras, traspasos y tarjetas de crédito (las compras se acumulan en la tarjeta y se cargan solas en la cuenta que la paga el día de cargo, con lo comprado hasta el día de corte). Importación de extractos del banco (.xls y .csv) en la pestaña Banco: cada movimiento se asigna a un gasto, extra, ingreso, traspaso o cargo de tarjeta (o se reparte entre varios), con propuestas por reglas guardadas y por coincidencia de importe y fecha; todo se hace en el navegador, sin servicios externos.

Los datos se cambian en Presupuesto y en Tesorería (donde también se puede poner la fecha de un movimiento concreto). Tesorería y Simulación muestran los movimientos en orden de fecha, gastos e ingresos juntos, con el saldo de la cuenta después de cada uno (en rojo si es negativo). En Simulación se pueden probar cambios que se guardan aparte, no afectan a Presupuesto ni a Tesorería y se pueden deshacer uno a uno o todos a la vez.

Al pasar de un año al siguiente se llevan los saldos (siempre con lo pagado, para que cuadren con el banco), los cargos de tarjeta y las huchas. En «Pasar saldos» se ofrecen todos los pagos del año que aún no están marcados como pagados, de cualquier mes y en cualquier momento (no hace falta esperar al 31 de diciembre): los de diciembre salen marcados y los demás se pueden marcar a mano. Para cada uno se elige el mes del año siguiente en que se pagará, y entra como extra «pendiente de AAAA», que cuenta en el presupuesto de ese mes y se puede cambiar o emparejar con el extracto. Ojo: un pago traído que luego se paga en el año de origen contaría dos veces; si pasa, borra el extra.

Se puede instalar como app en el móvil o en el ordenador (manifest.webmanifest y sw.js): la app es la misma web, así que cada cambio publicado llega a las dos.

No contiene datos: los datos se guardan en el navegador o en la carpeta de OneDrive de cada usuario.
