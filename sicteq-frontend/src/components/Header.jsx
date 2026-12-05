import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { pantallaDe } from '@/navegacion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/api';
import { alerta } from '@/sonido';

const reloj = () => new Date().toLocaleString('es-CL', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// Aviso de urgencias en todas las pantallas: cada rol ve lo que le toca responder.
// TENS entrega pedidos urgentes, Enfermería libera cargas detenidas; IT ve ambos.
function AvisoUrgencias({ rol }) {
  const navigate = useNavigate();
  const [avisos, setAvisos] = useState([]);
  const anterior = useRef(null);

  useEffect(() => {
    const vePedidos = rol === 'TENS' || rol === 'IT';
    const veCargas = rol === 'Enfermera' || rol === 'IT';
    const revisar = () => apiFetch('/api/alertas/urgentes?sondeo=1')
      .then((r) => (r.ok ? r.json() : null))
      .then((u) => {
        if (!u) return;
        const lista = [];
        if (vePedidos && u.pedidos > 0) lista.push({ ruta: '/entrega', texto: `${u.pedidos} pedido${u.pedidos > 1 ? 's' : ''} urgente${u.pedidos > 1 ? 's' : ''}` });
        if (veCargas && u.cargas > 0) lista.push({ ruta: '/autoclave', texto: `${u.cargas} carga${u.cargas > 1 ? 's' : ''} en proceso hace más de 3 h` });
        // Suena solo cuando aparece algo nuevo, no en cada consulta ni al entrar.
        const previo = anterior.current;
        if (previo && ((vePedidos && (u.ultimo_pedido ?? 0) > (previo.ultimo_pedido ?? 0)) || (veCargas && u.cargas > previo.cargas))) alerta();
        anterior.current = u;
        setAvisos(lista);
      })
      .catch(() => {});
    revisar();
    const t = setInterval(revisar, 30 * 1000);
    return () => clearInterval(t);
  }, [rol]);

  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = avisos.length ? `(${avisos.length}) ${base}` : base;
  }, [avisos]);

  if (!avisos.length) return null;
  return (
    <div role="status" aria-live="polite" className="flex basis-full flex-wrap gap-2">
      {avisos.map((a) => (
        <Button key={a.ruta} variant="destructive" className="animate-pulse px-3 motion-reduce:animate-none" onClick={() => navigate(a.ruta)}>
          <i className="fa-solid fa-bell" aria-hidden="true" />{a.texto}
        </Button>
      ))}
    </div>
  );
}

export default function Header({ onMenuClick, onAyuda, rol }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const pantalla = pantallaDe(pathname);
  // La Central trabaja por turnos: la hora siempre visible ayuda a registrar a tiempo.
  const [ahora, setAhora] = useState(reloj);
  const [codigoCaja, setCodigoCaja] = useState("");
  useEffect(() => {
    const t = setInterval(() => setAhora(reloj()), 30 * 1000);
    return () => clearInterval(t);
  }, []);

  // Versión nueva desplegada: al cambiar de pantalla se compara el script del
  // index.html publicado con el cargado; si cambió, se recarga (nadie queda con
  // una versión vieja abierta todo el turno). En desarrollo no hay /assets/index-*.
  useEffect(() => {
    const actual = document.querySelector('script[src*="/assets/index-"]')?.getAttribute('src');
    if (!actual) return;
    fetch('/', { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''))
      .then((html) => { if (html.includes('/assets/index-') && !html.includes(actual)) window.location.reload(); })
      .catch(() => {});
  }, [pathname]);

  const buscarCaja = (event) => {
    event.preventDefault();
    const codigo = codigoCaja.trim().toUpperCase();
    if (!codigo) return;
    navigate(`/ciclo?codigo=${encodeURIComponent(codigo)}`);
    setCodigoCaja("");
  };

  return (
    <header className="mx-3 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-card px-4 py-3 shadow-card md:mx-6 md:mt-4 md:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={onMenuClick} aria-label="Abrir menú">
          <i className="fa-solid fa-bars text-lg" aria-hidden="true"></i>
        </Button>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-lg font-bold">{pantalla?.nombre || 'SICTEQ'}</p>
          {pantalla?.ayuda && <p className="hidden truncate text-xs text-muted-foreground sm:block">{pantalla.ayuda}</p>}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2 max-sm:basis-full">
      <form onSubmit={buscarCaja} className="flex min-w-0 flex-1 gap-2 sm:max-w-sm">
        <Input
          value={codigoCaja}
          onChange={(event) => setCodigoCaja(event.target.value.toUpperCase())}
          placeholder="Código de caja…"
          aria-label="Buscar caja por código"
          className="min-w-0 font-mono uppercase"
        />
        <Button type="submit" variant="secondary" className="px-3" aria-label="Buscar caja"><i className="fa-solid fa-barcode" aria-hidden="true" /><span className="hidden md:inline">Buscar</span></Button>
      </form>
      <Button variant="ghost" onClick={onAyuda} aria-label="Repetir recorrido de bienvenida" className="px-3"><i className="fa-solid fa-circle-question text-primary" aria-hidden="true" /><span className="hidden xl:inline">Repetir recorrido</span><span className="xl:hidden">Guía</span></Button>
      <p className="hidden shrink-0 font-mono text-sm text-muted-foreground xl:block">{ahora}</p>
      </div>
      <AvisoUrgencias rol={rol} />
    </header>
  );
}
