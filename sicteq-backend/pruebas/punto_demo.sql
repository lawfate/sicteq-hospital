-- Punto 0 de la DEMO del examen de título. Queda guardado en la base como procedimiento:
-- para volver al inicio de la demo basta con correr, en el editor SQL de Neon o en psql:
--
--     CALL punto_demo_examen();
--
-- Deja: CAJA-0500 (Caja Cirugía Menor) en Preparación con historial limpio, la carga
-- autoclave 2 / ciclo 7101 libre, el Paciente Demostración (RUT 12.345.678-5), ningún
-- pedido urgente abierto, ninguna carga «En proceso» y las 3 cuentas de prueba desbloqueadas.
-- Solo toca datos de demostración (mock). Lo instala y ejecuta pruebas/punto_demo.js.
CREATE OR REPLACE PROCEDURE punto_demo_examen()
LANGUAGE plpgsql AS $$
DECLARE
    v_tipo int; v_piezas int; v_tens int; v_enf int; v_caja int; v_area int;
    v_urg int; v_car int;
BEGIN
    SELECT id, piezas INTO v_tipo, v_piezas FROM inventario WHERE codigo_barra = 'GEN-002';
    IF v_tipo IS NULL THEN RAISE EXCEPTION 'No existe el tipo de caja GEN-002 (Caja Cirugía Menor).'; END IF;
    SELECT id INTO v_tens FROM usuario WHERE rut = '22222222-2';
    SELECT id INTO v_enf FROM usuario WHERE rut = '11111111-1';
    IF v_tens IS NULL OR v_enf IS NULL THEN RAISE EXCEPTION 'Faltan las cuentas de prueba de TENS o Enfermería.'; END IF;

    -- 1. Carga reservada y caja de la demo, desde cero.
    DELETE FROM vinculo_trazabilidad WHERE ciclo_id IN
        (SELECT id FROM ciclo_esterilizacion WHERE numero_maquina = 2 AND numero_ciclo = 7101);
    DELETE FROM ciclo_esterilizacion WHERE numero_maquina = 2 AND numero_ciclo = 7101;
    SELECT id INTO v_caja FROM caja_fisica WHERE codigo_caja = 'CAJA-0500';
    IF v_caja IS NOT NULL THEN
        DELETE FROM vinculo_caja_paciente WHERE caja_fisica_id = v_caja;
        DELETE FROM vinculo_trazabilidad WHERE caja_fisica_id = v_caja;
        DELETE FROM incidencia WHERE caja_fisica_id = v_caja;
        DELETE FROM historial_movimiento WHERE caja_fisica_id = v_caja;
        DELETE FROM caja_fisica WHERE id = v_caja;
    END IF;
    INSERT INTO caja_fisica (inventario_id, codigo_caja, estado, fecha_creacion)
        VALUES (v_tipo, 'CAJA-0500', 'En circulación', NOW() - INTERVAL '30 days') RETURNING id INTO v_caja;
    INSERT INTO historial_movimiento (inventario_id, caja_fisica_id, estado_nuevo, fecha_cambio, justificacion, usuario_id, piezas_contadas) VALUES
        (v_tipo, v_caja, 'Etapa 1', NOW() - INTERVAL '3 hours', format('Recepción desde pabellón: completa (%s/%s piezas)', v_piezas, v_piezas), v_tens, v_piezas),
        (v_tipo, v_caja, 'Etapa 2', NOW() - INTERVAL '150 minutes', 'Lavado en termodesinfectadora', v_tens, NULL),
        (v_tipo, v_caja, 'Etapa 3', NOW() - INTERVAL '2 hours', format('Cotejo %s/%s piezas, empaque papel grado médico', v_piezas, v_piezas), v_tens, NULL);
    UPDATE inventario SET cantidad_disponible = GREATEST(cantidad_disponible, 3) WHERE id = v_tipo;

    -- 2. Sin otras urgencias ni cargas detenidas: el aviso mostrará solo lo de la demo.
    UPDATE solicitud SET estado = 'Despachado'
        WHERE estado IN ('Pendiente', 'En Preparación', 'Listo') AND tipo_cirugia ILIKE '%urgen%';
    GET DIAGNOSTICS v_urg = ROW_COUNT;
    UPDATE ciclo_esterilizacion SET estado = 'Estéril', fecha_fin = COALESCE(fecha_fin, fecha_inicio + INTERVAL '2 hours'),
        liberado_por = COALESCE(liberado_por, v_enf) WHERE estado = 'En proceso';
    GET DIAGNOSTICS v_car = ROW_COUNT;

    -- 3. Paciente de la demo y cuentas listas.
    SELECT id INTO v_area FROM area ORDER BY id LIMIT 1;
    INSERT INTO paciente (rut, nombre, edad, area_id, diagnostico, alertas_iaas)
        VALUES ('12.345.678-5', 'Paciente Demostración', 45, v_area, 'Colecistectomía (dato de demostración)', 'Sin alertas')
        ON CONFLICT (rut) DO UPDATE SET nombre = EXCLUDED.nombre, edad = EXCLUDED.edad, diagnostico = EXCLUDED.diagnostico;
    UPDATE usuario SET activo = true, intentos_fallidos = 0, bloqueado_hasta = NULL, debe_cambiar_clave = false
        WHERE rut IN ('11111111-1', '22222222-2', '33333333-3');

    RAISE NOTICE 'Punto 0 de la demo listo: CAJA-0500 en Preparación, carga M2-C7101 libre, paciente 12.345.678-5, % urgencias cerradas, % cargas liberadas.', v_urg, v_car;
END $$;
