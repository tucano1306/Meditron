// Bomba de gasolina animada del festejo de on/off duty (cuando la compañía
// registra el Trip del día): flota, la manguera se mece, caen gotas y la
// pantalla se llena. Sin movimiento si el teléfono pide menos animaciones.

const DROPS = [0, 0.5, 1] as const

export function GasPump() {
  return (
    <svg viewBox="0 0 140 150" aria-hidden className="relative h-36 w-36 animate-guide-float drop-shadow-xl">
      {/* Base y cuerpo */}
      <rect x="16" y="130" width="80" height="12" rx="6" fill="#ffffff" opacity="0.85" />
      <rect x="26" y="24" width="60" height="110" rx="12" fill="#ffffff" />
      <rect x="22" y="16" width="68" height="15" rx="7.5" fill="#5b3df5" />
      <circle cx="56" cy="23.5" r="3" fill="#facc15" className="duty-blink" />

      {/* Pantalla: los números parpadean y la barra se llena */}
      <rect x="35" y="40" width="42" height="30" rx="6" fill="#1e1b4b" />
      <rect x="40" y="46" width="14" height="6" rx="2" fill="#a78bfa" className="duty-blink" />
      <rect x="57" y="46" width="15" height="6" rx="2" fill="#a78bfa" opacity="0.55" />
      <rect x="40" y="58" width="32" height="6" rx="3" fill="#ffffff" opacity="0.15" />
      <rect x="40" y="58" width="32" height="6" rx="3" fill="#34d399" className="duty-fill" />

      {/* Gota del frente */}
      <path d="M56 84 C56 84 45 97 45 103 a11 11 0 0 0 22 0 C67 97 56 84 56 84 Z" fill="#f59e0b" />
      <path d="M51 103 a5 5 0 0 0 5 5" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" fill="none" opacity="0.8" />

      {/* Manguera y pistola, que se mece */}
      <path d="M86 52 C106 52 112 64 112 80 L112 90" stroke="#1e1b4b" strokeWidth="5" fill="none" strokeLinecap="round" />
      <g className="duty-nozzle">
        <path d="M104 88 h14 a5 5 0 0 1 5 5 v9 h-9 l-5 10 h-5 Z" fill="#5b3df5" />
        <rect x="106" y="96" width="6" height="3" rx="1.5" fill="#ffffff" opacity="0.7" />
      </g>

      {/* Gotas que caen de la pistola */}
      {DROPS.map(delay => (
        <circle key={delay} cx="108" cy="116" r="3.2" fill="#f59e0b" className="duty-drop" style={{ animationDelay: `${delay}s` }} />
      ))}
    </svg>
  )
}
