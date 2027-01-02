import type { Metadata } from 'next'
import Link from 'next/link'
import { FileText } from 'lucide-react'
import { Part, PUBLIC_LINK, PublicPage } from '@/components/PublicPage'

export const metadata: Metadata = {
  title: 'Términos · Meditron',
  description: 'Lo que hace Meditron y lo que tienes que revisar tú',
}

// Página pública: Google la pide junto con la de privacidad para la página del
// permiso de leer el correo.

export default function TermsPage() {
  return (
    <PublicPage
      icon={<FileText />}
      title="Términos de uso de Meditron"
      updated="Actualizados el 2 de enero de 2027"
      intro="Meditron es una aplicación para choferes: te ayuda a llevar tus trabajos, tus horas, lo que te pagan y tus gastos. Al usarla aceptas esto:"
      other={{ href: '/privacidad', label: 'Privacidad' }}
    >
      <Part title="Lo que hace y lo que tienes que revisar">
        <ul className="list-disc space-y-1 pl-5">
          <li>Los montos, las horas y las millas son cálculos hechos con lo que anotas y con los correos de tus trabajos. Pueden tener errores: revísalos con tu compañía.</li>
          <li>Los trabajos que entran por correo y sus avisos son una ayuda. Pueden tardar o faltar: lo que vale es lo que te manda tu compañía.</li>
          <li>Meditron no es parte de LPC Transportation, de Dignitary, de Microsoft ni de Google.</li>
        </ul>
      </Part>

      <Part title="Tu cuenta">
        <ul className="list-disc space-y-1 pl-5">
          <li>Lo que guardas en tu cuenta es responsabilidad tuya. Cuida tu contraseña y no la compartas.</li>
          <li>Conecta solo un correo que sea tuyo. Lo desconectas cuando quieras.</li>
          <li>Usa los datos de los pasajeros solo para hacer tu trabajo.</li>
        </ul>
      </Part>

      <Part title="Tus datos">
        <p>Qué lee, qué guarda y con quién se comparte está en la página de privacidad.</p>
        <p><Link href="/privacidad" className={PUBLIC_LINK}>Ver la página de privacidad</Link></p>
      </Part>

      <Part title="Cambios">
        <p>La aplicación puede cambiar o dejar de funcionar. Si estos términos cambian, la fecha de arriba lo dice.</p>
      </Part>
    </PublicPage>
  )
}
