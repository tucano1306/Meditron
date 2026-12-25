// Lo que se comparte con Meditron desde otra app (share_target del manifest)
// lo recibe el service worker (public/sw.js), que guarda las capturas y abre
// Por Pago. Si el worker todavía no estaba instalado, la captura llega aquí:
// no se guarda nada en el servidor y se abre «Agregar trabajo» para elegirla a mano.
// La dirección va relativa: el navegador la completa con la de la app.

function goTo(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location } })
}

export function POST() {
  return goTo('/dashboard/payment?shared=0')
}

export function GET() {
  return goTo('/dashboard/payment')
}
