'use client'

import { useState, useRef, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Clock, Mail, Lock, User, Eye, EyeOff, ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { WorkTypePicker } from '@/components/WorkTypePicker'
import { INVITE_PARAM, invitedWorkType } from '@/lib/invite'
import { workProfileOf, type WorkType } from '@/lib/work-profiles'

/** Color del tipo de trabajo elegido (el verde de esta pantalla) */
const REGISTER_ACCENT = '#10b981'
const WORK_TYPE_ERROR = 'Elige a qué te dedicas'

const noSubscribe = () => () => {}

/** Tipo de trabajo de la invitación (?perfil=driver); en el servidor, ninguno */
function useInvitedWorkType(): WorkType | null {
  const search = useSyncExternalStore(noSubscribe, () => window.location.search, () => '')
  return invitedWorkType(new URLSearchParams(search).get(INVITE_PARAM))
}

export default function RegisterPage() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  // Primero los datos de la cuenta y después a qué se dedica
  const [step, setStep] = useState<'account' | 'work'>('account')
  // Si llegó con una invitación, su tipo de trabajo ya viene elegido (se puede cambiar)
  const invited = useInvitedWorkType()
  const [pickedWorkType, setWorkType] = useState<WorkType | null>(null)
  const workType = pickedWorkType ?? invited
  const invitedLabel = workProfileOf(invited)?.label.toLowerCase()
  const passwordInputRef = useRef<HTMLInputElement>(null)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden')
      return
    }

    if (password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres')
      return
    }

    setStep('work')
  }

  const handleCreate = async () => {
    setError('')
    if (!workType) {
      setError(WORK_TYPE_ERROR)
      return
    }

    setIsLoading(true)

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name, workType })
      })

      const data = await res.json()

      if (data.success) {
        setSuccess(true)
        setTimeout(() => {
          router.push('/login')
        }, 2000)
      } else {
        // Un problema con el correo o la contraseña se corrige en el paso anterior
        if (res.status === 400 && data.error !== WORK_TYPE_ERROR) setStep('account')
        setError(data.error || 'Error al registrar')
      }
    } catch {
      setError('Error de conexión')
    } finally {
      setIsLoading(false)
    }
  }

  const handleInputFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setTimeout(() => {
      e.target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 300)
  }

  const toggleShowPassword = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setShowPassword(!showPassword)
    passwordInputRef.current?.focus()
  }

  if (success) {
    return (
      <div className="min-h-[100dvh] bg-gradient-to-br from-emerald-50 via-white to-blue-50 flex items-center justify-center px-4 py-6 sm:p-4">
        <Card className="w-full max-w-md border-0 shadow-xl">
          <CardContent className="pt-10 sm:pt-12 pb-6 sm:pb-8 text-center">
            <div className="inline-flex items-center justify-center w-20 h-20 bg-gradient-to-br from-emerald-500 to-emerald-600 rounded-full mb-6">
              <Check className="w-10 h-10 text-white" />
            </div>
            <h2 className="text-2xl font-bold text-gray-900 mb-2">¡Cuenta Creada!</h2>
            <p className="text-gray-500">Redirigiendo al login...</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-emerald-50 via-white to-blue-50 flex items-center justify-center px-4 py-6 sm:p-4 pb-safe">
      <div className="w-full max-w-md">
        {/* Logo y título */}
        <div className="text-center mb-6 sm:mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 sm:w-16 sm:h-16 bg-gradient-to-br from-emerald-500 to-emerald-600 rounded-2xl shadow-lg shadow-emerald-200 mb-3 sm:mb-4">
            <Clock className="w-7 h-7 sm:w-8 sm:h-8 text-white" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold bg-gradient-to-r from-emerald-600 to-blue-600 bg-clip-text text-transparent">
            Meditron
          </h1>
          <p className="text-gray-500 mt-1 text-sm sm:text-base">Control de Tiempo y Pagos</p>
        </div>

        <Card className="border-0 shadow-xl shadow-gray-200/50">
          <CardHeader className="text-center pb-2">
            <CardTitle className="text-xl">{step === 'account' ? 'Crear Cuenta' : '¿A qué te dedicas?'}</CardTitle>
            <CardDescription>
              {step === 'work' && 'Así la app se adapta a tu trabajo. Lo puedes cambiar después.'}
              {step === 'account' && (invitedLabel
                ? `Te invitaron a Meditron como ${invitedLabel}. Completa tus datos: tu cuenta y lo que anotes son solo tuyos.`
                : 'Completa tus datos para registrarte')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {step === 'work' ? (
              <div className="space-y-4 animate-fade-in">
                <WorkTypePicker value={workType} onChange={value => { setWorkType(value); setError('') }} accent={REGISTER_ACCENT} />

                {error && (
                  <div className="bg-red-50 text-red-600 text-sm p-3 rounded-xl text-center">
                    {error}
                  </div>
                )}

                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => { setStep('account'); setError('') }}
                    disabled={isLoading}
                    className="py-5 sm:py-6 rounded-xl touch-manipulation"
                    aria-label="Volver a tus datos"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </Button>
                  <Button
                    type="button"
                    onClick={handleCreate}
                    disabled={isLoading || !workType}
                    className="flex-1 py-5 sm:py-6 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white rounded-xl font-medium text-base sm:text-lg shadow-lg shadow-emerald-200 transition-all active:scale-[0.98] touch-manipulation"
                  >
                    {isLoading ? (
                      <div className="flex items-center gap-2">
                        <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Creando cuenta...
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        Crear Cuenta
                        <ArrowRight className="w-5 h-5" />
                      </div>
                    )}
                  </Button>
                </div>
              </div>
            ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Name */}
              <div className="space-y-2">
                <label htmlFor="register-name" className="text-sm font-medium text-gray-700">
                  Nombre y apellido (opcional)
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" />
                  <input
                    id="register-name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onFocus={handleInputFocus}
                    placeholder="Ej. María Pérez"
                    className="w-full pl-11 pr-4 py-3 rounded-xl border border-gray-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all outline-none"
                  />
                </div>
              </div>

              {/* Email */}
              <div className="space-y-2">
                <label htmlFor="register-email" className="text-sm font-medium text-gray-700">
                  Correo electrónico
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" />
                  <input
                    id="register-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onFocus={handleInputFocus}
                    placeholder="tu@email.com"
                    className="w-full pl-11 pr-4 py-3 rounded-xl border border-gray-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all outline-none"
                    required
                  />
                </div>
              </div>

              {/* Password */}
              <div className="space-y-2">
                <label htmlFor="register-password" className="text-sm font-medium text-gray-700">
                  Contraseña
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" />
                  <input
                    ref={passwordInputRef}
                    id="register-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onFocus={handleInputFocus}
                    placeholder="Mínimo 8 caracteres"
                    className="w-full pl-11 pr-14 py-3 rounded-xl border border-gray-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all outline-none"
                    required
                  />
                  <button
                    type="button"
                    onClick={toggleShowPassword}
                    className="absolute right-2 top-1/2 transform -translate-y-1/2 p-2 text-gray-400 hover:text-gray-600 active:text-emerald-600 touch-manipulation"
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </div>

              {/* Confirm Password */}
              <div className="space-y-2">
                <label htmlFor="register-confirm-password" className="text-sm font-medium text-gray-700">
                  Confirmar Contraseña
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" />
                  <input
                    id="register-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    onFocus={handleInputFocus}
                    placeholder="Repite tu contraseña"
                    className="w-full pl-11 pr-4 py-3 rounded-xl border border-gray-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-200 transition-all outline-none"
                    required
                  />
                </div>
              </div>

              {/* Error */}
              {error && (
                <div className="bg-red-50 text-red-600 text-sm p-3 rounded-xl text-center">
                  {error}
                </div>
              )}

              {/* Submit: sigue al paso de a qué te dedicas */}
              <Button
                type="submit"
                className="w-full py-5 sm:py-6 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white rounded-xl font-medium text-base sm:text-lg shadow-lg shadow-emerald-200 transition-all active:scale-[0.98] touch-manipulation"
              >
                <div className="flex items-center gap-2">
                  Continuar
                  <ArrowRight className="w-5 h-5" />
                </div>
              </Button>
            </form>
            )}

            {/* Link a login */}
            <div className="mt-6 text-center">
              <p className="text-gray-500">
                ¿Ya tienes cuenta?{' '}
                <Link href="/login" className="text-emerald-600 font-medium hover:underline">
                  Inicia Sesión
                </Link>
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
