// Punto de restauración de la DEMO del examen de título: deja siempre el mismo
// escenario exacto, para que la demostración se ensaye y se presente igual.
//
//   Caja de la demo : CAJA-0500 (Caja Cirugía Menor, 24 piezas), en Preparación.
//   Carga reservada : autoclave 2, ciclo 7101 (se borra si quedó de un ensayo).
//   Paciente        : Paciente Demostración, RUT 12.345.678-5.
//   Pedidos         : sin pedidos urgentes abiertos; sin cargas detenidas.
//   Cuentas         : Enfermería 11111111-1, TENS 22222222-2, Informática 33333333-3
//                     (desbloqueadas, sin cambio de clave pendiente; clave 123456).
//
// Uso (desde sicteq-backend):
//   node pruebas/punto_demo.js --base pruebas                      restaura la rama de pruebas
//   node pruebas/punto_demo.js --base pruebas --ensayar            ensaya la demo por la API y restaura
//   node pruebas/punto_demo.js --base produccion --confirmo-produccion   restaura producción (datos mock)
// --ensayar necesita el backend local corriendo contra la MISMA base (API_URL, por defecto localhost:4000).
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const arg = (n) => process.argv.includes(n);
const base = process.argv[process.argv.indexOf('--base') + 1];
const ENV = { pruebas: ['.env.pruebas', 'ep-odd-art'], produccion: ['.env', 'ep-lively-credit'] }[base];
if (!ENV) { console.error('Indica --base pruebas o --base produccion.'); process.exit(1); }
const URL_DB = require('dotenv').parse(fs.readFileSync(path.join(__dirname, '..', ENV[0]))).DATABASE_URL;
if (!new URL(URL_DB).host.startsWith(ENV[1])) { console.error(`La base de ${ENV[0]} no es la esperada (${ENV[1]}).`); process.exit(1); }
if (base === 'produccion' && !arg('--confirmo-produccion')) { console.error('Para producción agrega --confirmo-produccion.'); process.exit(1); }
const API = process.env.API_URL || 'http://localhost:4000';

const CAJA = 'CAJA-0500', TIPO = 'GEN-002', MAQUINA = 2, CICLO = 7101;
const PACIENTE = { rut: '12.345.678-5' };

const db = new Pool({ connectionString: URL_DB, ssl: { rejectUnauthorized: false } });

// Instala (o actualiza) el procedimiento punto_demo_examen() de punto_demo.sql y lo ejecuta.
// Queda guardado en la base: después basta con «CALL punto_demo_examen();» en el editor SQL de Neon.
async function restaurar() {
    const c = await db.connect();
    try {
        c.on('notice', (n) => console.log(`[${base}] ${n.message}`));
        await c.query(fs.readFileSync(path.join(__dirname, 'punto_demo.sql'), 'utf8'));
        await c.query('CALL punto_demo_examen()');
    } finally { c.removeAllListeners('notice'); c.release(); }
}

// Recorre la demo de 6 pasos por la API, igual que en el libreto, y verifica cada resultado.
async function ensayar() {
    let fallas = 0;
    const ver = (paso, ok, detalle = '') => { if (!ok) fallas++; console.log(`${ok ? 'OK   ' : 'FALLA'} ${paso}${detalle ? ` -> ${detalle}` : ''}`); };
    const api = async (metodo, ruta, token, body) => {
        const r = await fetch(API + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
        let json; try { json = await r.json(); } catch { json = null; }
        return { status: r.status, json };
    };
    const entrar = async (rut) => (await api('POST', '/api/auth/login', null, { rut, password: '123456' })).json?.token;
    const [enf, tens, it] = [await entrar('11111111-1'), await entrar('22222222-2'), await entrar('33333333-3')];
    ver('Entran las tres cuentas', !!(enf && tens && it));
    const tipo = (await db.query('SELECT id FROM inventario WHERE codigo_barra = $1', [TIPO])).rows[0].id;
    const area = (await db.query('SELECT id FROM area ORDER BY id LIMIT 1')).rows[0].id;

    const antes = (await api('GET', '/api/alertas/urgentes?sondeo=1', tens)).json;
    ver('Antes de empezar no hay urgencias', antes && antes.pedidos === 0 && antes.cargas === 0, JSON.stringify(antes));

    const p1 = await api('POST', '/api/solicitudes', enf, { tipo_cirugia: 'Urgencia Médica', inventario_id: tipo, area_id: area, observaciones: 'Pedido de la demo' });
    const req = p1.json?.id || p1.json?.solicitud_id || (await db.query("SELECT MAX(id) AS id FROM solicitud")).rows[0].id;
    ver('Paso 1 · Enfermería pide una caja urgente', p1.status === 201 || p1.status === 200, `REQ-${req}`);
    const aviso = (await api('GET', '/api/alertas/urgentes?sondeo=1', tens)).json;
    ver('El TENS recibe el aviso «1 pedido urgente»', aviso?.pedidos === 1, JSON.stringify(aviso));

    const p2 = await api('POST', '/api/ciclos', tens, { numero_maquina: MAQUINA, numero_ciclo: CICLO, metodo: 'Autoclave', temperatura: 134, presion: '2.1 bar', tiempo_minutos: 18, cajas: [CAJA] });
    ver('Paso 2 · TENS arma la carga M2-C7101', p2.status === 201, p2.json?.identificador || p2.json?.error);

    const p3 = await api('PUT', `/api/ciclos/${p2.json?.id}/resultado`, enf, { resultado: 'Estéril' });
    ver('Paso 3 · Enfermería libera la carga como Estéril', p3.status === 200, p3.json?.error || '');

    const p4a = await api('POST', '/api/trazabilidad/actualizar', tens, { codigo: CAJA, stage: 5 });
    ver('Paso 4a · TENS pasa la caja a Bodega estéril', p4a.status === 200, p4a.json?.error || '');
    const otra = (await db.query("SELECT cf.codigo_caja FROM caja_fisica cf JOIN inventario i ON i.id = cf.inventario_id WHERE i.codigo_barra <> $1 AND cf.codigo_caja <> $2 LIMIT 1", [TIPO, CAJA])).rows[0].codigo_caja;
    const rechazo = await api('PUT', `/api/solicitudes/${req}/despachar`, tens, { caja_codigo: otra });
    ver('Una caja de otro tipo se rechaza', rechazo.status === 409, rechazo.json?.error);
    const p4 = await api('PUT', `/api/solicitudes/${req}/despachar`, tens, { caja_codigo: CAJA });
    ver('Paso 4 · TENS entrega CAJA-0500 al pedido urgente', p4.status === 200, p4.json?.error || '');
    const tras = (await api('GET', '/api/alertas/urgentes?sondeo=1', tens)).json;
    ver('El aviso desaparece después de entregar', tras?.pedidos === 0, JSON.stringify(tras));

    const p5 = await api('POST', '/api/vinculos', enf, { rut: PACIENTE.rut, codigo_caja: CAJA });
    ver('Paso 5 · Enfermería vincula la caja con el paciente', p5.status === 200 || p5.status === 201, p5.json?.error || '');

    const hoja = await api('GET', `/api/cajas/${CAJA}/hoja-vida`, it);
    ver('Paso 6 · Informática ve la hoja de vida', hoja.status === 200 && hoja.json?.cargas?.some((x) => x.carga === `M${MAQUINA}-C${CICLO}`), `${hoja.json?.movimientos?.length} movimientos`);
    const aud = await api('GET', '/api/auditoria', it);
    const filas = Array.isArray(aud.json) ? aud.json : (aud.json?.registros || aud.json?.rows || []);
    ver('Paso 6 · la auditoría registra lo hecho', aud.status === 200 && filas.length > 0, `${filas.length} registros`);
    const ind = await api('GET', '/api/indicadores?dias=30', it);
    ver('Paso 6 · indicadores disponibles', ind.status === 200);
    return fallas;
}

(async () => {
    await restaurar();
    if (arg('--ensayar')) {
        const fallas = await ensayar();
        await restaurar();
        console.log(fallas ? `\n${fallas} pasos fallaron.` : '\nLa demo completa funcionó y el punto de demo quedó restaurado.');
        process.exitCode = fallas ? 1 : 0;
    }
    await db.end();
})().catch(async (e) => { console.error('ERROR', e.message); await db.end(); process.exit(1); });
