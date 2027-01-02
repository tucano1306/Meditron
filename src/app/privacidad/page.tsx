import type { Metadata } from 'next'
import { ShieldCheck } from 'lucide-react'
import { Part, PUBLIC_LINK, PublicPage } from '@/components/PublicPage'

export const metadata: Metadata = {
  title: 'Privacidad · Meditron',
  description: 'Qué lee Meditron de tu correo, qué guarda y cómo desconectarlo',
}

// Página pública (sin entrar a la cuenta): la piden Microsoft y Google para
// dar permiso de leer el correo. Dice solo lo que la app hace de verdad; si
// cambia lo que se lee, se guarda o se manda a otro servicio, se cambia aquí también.

export default function PrivacyPage() {
  return (
    <PublicPage
      icon={<ShieldCheck />}
      title="Privacidad de Meditron"
      updated="Actualizada el 2 de enero de 2027"
      intro="Meditron es una aplicación para choferes: lleva sus trabajos, sus horas, lo que les pagan y sus gastos. Lo que guardas es tuyo y solo lo ves tú, salvo lo que se explica aquí."
      other={{ href: '/terminos', label: 'Términos' }}
    >
      <Part title="Qué lee de tu correo">
        <p>Si conectas tu Hotmail, tu Outlook o tu Gmail, Meditron lo lee solo para encontrar los correos de trabajos que te mandan LPC Transportation (larryslimo.com) y Dignitary (dignitaryservices.com), también los que están en correo no deseado o en la papelera.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Pide permiso solo para leer: no manda, no borra, no mueve ni marca ningún correo.</li>
          <li>Busca únicamente los correos de esas dos compañías. Los demás no se abren ni se guardan.</li>
          <li>Nunca ve tu contraseña: entras en la página de Microsoft o de Google.</li>
        </ul>
        <p>Si en vez de conectarlo reenvías los trabajos a la dirección que te da Meditron, esos correos llegan al buzón de la aplicación, que es de quien creó Meditron.</p>
      </Part>

      <Part title="Qué guarda">
        <ul className="list-disc space-y-1 pl-5">
          <li>De cada correo de trabajo, solo lo del trabajo: número, día y hora, servicio, vehículo, tarifas, nombre del pasajero, recogida, paradas, destino, vuelo y notas.</li>
          <li>No guarda teléfonos, direcciones de correo de los clientes, números de tarjeta ni el texto del correo.</li>
          <li>La dirección de tu correo conectado, para mostrarte cuál es.</li>
          <li>La llave que dan Microsoft o Google para leer, cifrada.</li>
        </ul>
      </Part>

      <Part title="Para qué se usa y con quién se comparte">
        <p>Lo que Meditron lee de tu correo se usa solo para crear tus trabajos, avisarte en el teléfono y llevar tus cuentas dentro de la aplicación. No se vende, no se usa para publicidad ni para entrenar inteligencia artificial, y ninguna persona lee el correo que conectas.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Si calificas a un pasajero, los otros choferes de la misma compañía que usan Meditron y reciben un trabajo con ese pasajero ven tu calificación y el nombre de chofer que pusiste. Tus correos nunca se les muestran.</li>
          <li>Para las millas y el mapa, las direcciones de la recogida, las paradas y el destino se consultan en servicios de mapas de OpenStreetMap (Photon, Nominatim y OSRM), sin nombres.</li>
          <li>Una inteligencia artificial de Anthropic lee las fotos y capturas que subes (del reporte de pago, de la gasolina o de un trabajo) para sacar los datos, y pasa al inglés lo que escribes para la oficina. Tus correos no se le mandan.</li>
          <li>Los avisos llegan a tu teléfono por el servicio de avisos de tu navegador, cifrados.</li>
          <li>Si entras al equipo de una compañía en Meditron, quien lo administra ve las horas que marcas en ese equipo y dónde estabas al marcar.</li>
          <li>Los reportes y correos que mandas a tu oficina salen solo cuando tú los mandas o dejas programado el envío.</li>
        </ul>
        <p>Los datos se guardan en los servicios que hacen funcionar la aplicación: Vercel y Neon.</p>
      </Part>

      <Part title="Cómo desconectar tu correo">
        <p>En Meditron, entra a Configuración, toca Trabajos por correo y después Desconectar. Meditron deja de leerlo y borra la llave guardada. Los trabajos que ya llegaron se quedan en tu cuenta.</p>
        <p>También puedes quitar el permiso desde tu cuenta:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><a href="https://account.microsoft.com/privacy/app-access" target="_blank" rel="noopener noreferrer" className={PUBLIC_LINK}>Permisos de tu cuenta de Microsoft</a></li>
          <li><a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer" className={PUBLIC_LINK}>Permisos de tu cuenta de Google</a></li>
        </ul>
      </Part>

      <Part title="Cómo borrar tus datos">
        <p>Puedes borrar trabajos y compañías desde la aplicación. Para borrar tu cuenta con todo lo que tiene, escribe al correo de asistencia de Meditron, el que aparece en la página de permiso de Google.</p>
      </Part>

      <Part title="Información de Google">
        <p>El uso y la transferencia que hace Meditron de la información recibida de las API de Google cumplen la Política de datos del usuario de los servicios de API de Google, incluidos los requisitos de uso limitado.</p>
        <p>
          <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer" className={PUBLIC_LINK}>Política de Google</a>
        </p>
      </Part>
    </PublicPage>
  )
}
