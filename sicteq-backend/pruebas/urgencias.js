// Aviso de urgencias (retroalimentación evaluación 3): conteo, detección de un
// pedido urgente nuevo y que el sondeo automático NO renueve la sesión.
//
// Solo contra la rama de pruebas de Neon, con el backend local apuntando a ella.
// Uso:  node pruebas/urgencias.js --confirmo-base-de-pruebas
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const HOST_PRUEBAS = 'ep-odd-art';
const API = process.env.API_URL || 'http://localhost:4000';
const URL_DB = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '..', '.env.pruebas'))).DATABASE_URL;
if (!process.argv.includes('--confirmo-base-de-pruebas') || !new URL(URL_DB).host.startsWith(HOST_PRUEBAS)) {
    console.error(`Escribe datos: solo corre contra la rama de pruebas (${HOST_PRUEBAS}) y con --confirmo-base-de-pruebas.`);
    process.exit(1);
}
const db = new Pool({ connectionString: URL_DB, ssl: { rejectUnauthorized: false } });

const api = async (ruta, token) => {
    const r = await fetch(API + ruta, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    let json; try { json = await r.json(); } catch { json = null; }
    return { status: r.status, json };
};
let fallas = 0, total = 0;
const ver = (nombre, ok, detalle = '') => { total++; if (!ok) fallas++; console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${detalle ? ` -> ${detalle}` : ''}`); };
const minutosSinUso = async (rut) => Number((await db.query(
    `SELECT EXTRACT(EPOCH FROM (NOW() - ultima_actividad)) / 60 AS m FROM usuario WHERE rut = $1`, [rut])).rows[0].m);

(async () => {
    const RUT = '22222222-2';
    const login = await fetch(API + '/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rut: RUT, password: '123456' }),
    }).then((r) => r.json());
    const token = login.token;
    ver('Login TENS', !!token);

    const sin = await api('/api/alertas/urgentes');
    ver('Sin sesión responde 401', sin.status === 401, String(sin.status));

    const a = await api('/api/alertas/urgentes?sondeo=1', token);
    ver('Conteo de urgencias', a.status === 200 && Number.isInteger(a.json.pedidos) && Number.isInteger(a.json.cargas), JSON.stringify(a.json));

    // Pedido urgente nuevo: sube el conteo y el último id (así el navegador suena solo con lo nuevo).
    const area = (await db.query('SELECT id FROM area ORDER BY id LIMIT 1')).rows[0].id;
    const usr = (await db.query('SELECT id FROM usuario WHERE rut = $1', ['11111111-1'])).rows[0].id;
    const nuevo = (await db.query(`INSERT INTO solicitud (usuario_id, area_id, estado, tipo_cirugia, observaciones)
        VALUES ($1, $2, 'Pendiente', 'Urgencia', 'prueba aviso de urgencias') RETURNING id`, [usr, area])).rows[0].id;
    try {
        const b = await api('/api/alertas/urgentes?sondeo=1', token);
        ver('Pedido urgente nuevo se detecta', b.json.pedidos === a.json.pedidos + 1 && b.json.ultimo_pedido === nuevo, JSON.stringify(b.json));
    } finally {
        await db.query('DELETE FROM solicitud WHERE id = $1', [nuevo]);
    }

    // El sondeo no renueva la actividad; una petición normal sí.
    await db.query(`UPDATE usuario SET ultima_actividad = NOW() - INTERVAL '10 minutes' WHERE rut = $1`, [RUT]);
    await api('/api/alertas/urgentes?sondeo=1', token);
    const tras = await minutosSinUso(RUT);
    ver('Sondeo no renueva la sesión', tras > 9.5, `${tras.toFixed(1)} min sin uso`);
    await api('/api/alertas/urgentes', token);
    const normal = await minutosSinUso(RUT);
    ver('Petición normal sí renueva', normal < 0.5, `${normal.toFixed(1)} min sin uso`);

    // Con 31 minutos sin uso, el sondeo recibe 401: la sesión se cierra igual.
    await db.query(`UPDATE usuario SET ultima_actividad = NOW() - INTERVAL '31 minutes' WHERE rut = $1`, [RUT]);
    const vencida = await api('/api/alertas/urgentes?sondeo=1', token);
    ver('Sesión inactiva se cierra aunque haya sondeo', vencida.status === 401, String(vencida.status));

    console.log(`\n${total - fallas} de ${total} pruebas aprobadas`);
    await db.end();
    process.exit(fallas ? 1 : 0);
})().catch(async (e) => { console.error(e); await db.end(); process.exit(1); });
