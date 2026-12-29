'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Play, Square, Pause, Clock, Smartphone, Settings, Hash, Pencil, Bus, MessageSquare, ArrowLeftRight, Repeat, ArrowRightLeft, Check, Undo2, History, Coffee } from 'lucide-react'
import { formatDuration, formatCurrency, HOURLY_RATE, getFloridaDateString } from '@/lib/utils'
import { breakRuleOf, breakToDeduct, describeRule, overtimeAmount, rateFor, ruleFor, type Company, type OvertimeRules } from '@/lib/companies'
import { useServiceWorker } from '@/hooks/useServiceWorker'
import { useWakeLock } from '@/hooks/useWakeLock'
import type { TimerState } from '@/types'
import { breakLabel, formatTime12 } from '@/lib/report-format'
import { formatHM } from '@/lib/display'
import { parseShiftClock, type ShiftClock } from '@/lib/shift-clock'
import { StartTimePicker } from './StartTimePicker'
import { JOB_NUMBER_INPUT, JobNumber } from './JobNumber'
import { ActiveTrip, hasTripData, type TripFields } from './TripSection'
import { DRIVE_NOTE_EXAMPLE, DriveNoteHint } from './DriveNoteHint'
import { PassengerRatingCard } from './PassengerRating'
import { gratuityOf, guideOf } from '@/lib/pay-guide'

const VEHICLE_OPTIONS = [
  { value: 'sprinter', label: 'Sprinter', short: 'Sprinter' },
  { value: 'mini-bus', label: 'Mini Bus', short: 'Mini Bus' },
  { value: 'motorcoach', label: 'Motorcoach', short: 'Motor C.' },
]

function getVehicleLabel(value: string): string {
  const vehicle = VEHICLE_OPTIONS.find(v => v.value === value)
  return vehicle ? vehicle.label : value
}

/** Aviso tras una acción del turno; `undo` permite revertirla */
interface Notice {
  text: string
  undo?: { kind: 'move'; company: string } | { kind: 'start'; start: Date }
}

interface TimerProps {
  readonly onTimerStop?: () => void
  readonly initialState?: TimerState
  readonly hourlyRate?: number
  readonly onRateChange?: (newRate: number) => void
  /** Compañías del usuario */
  readonly companies?: Company[]
  /** Compañía que se está viendo: con ella se inicia el próximo trabajo (vacío = la por defecto) */
  readonly company?: string
  /** Horas ya cerradas en el grupo de overtime actual (semana o día) de la compañía vista */
  readonly overtime?: { kind: 'week' | 'day' | 'entry'; completedSeconds: number; rules: OvertimeRules | null }
  /** Avisa cuando cambia la compañía del trabajo en curso (al iniciarlo o al cambiarla) */
  readonly onCompanyChange?: () => void
  /** Pide a la página mostrar otra compañía (p. ej. la del turno en curso) */
  readonly onSwitchView?: (companyId: string) => void
  /** Guarda una nueva tarifa por hora para la compañía vista; devuelve un error o null */
  readonly onSaveRate?: (rate: number) => Promise<string | null>
}

export function Timer({ onTimerStop, initialState, hourlyRate = HOURLY_RATE, onRateChange, companies = [], company = '', overtime, onCompanyChange, onSwitchView, onSaveRate }: Readonly<TimerProps>) {
  const [isRunning, setIsRunning] = useState(initialState?.isRunning || false)
  const [isPaused, setIsPaused] = useState(initialState?.isPaused || false)
  const [elapsedSeconds, setElapsedSeconds] = useState(initialState?.elapsedSeconds || 0)
  const [startTime, setStartTime] = useState<Date | null>(
    initialState?.startTime ? new Date(initialState.startTime) : null
  )
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isEditingRate, setIsEditingRate] = useState(false)
  const [tempRate, setTempRate] = useState(hourlyRate.toString())
  const [jobNumber, setJobNumber] = useState('')
  const [isEditingJobNumber, setIsEditingJobNumber] = useState(false)
  const [jobNumberInput, setJobNumberInput] = useState('')
  const [vehicleType, setVehicleType] = useState('')
  const [serviceType, setServiceType] = useState('')
  const [observation, setObservation] = useState('')
  const [isEditingObservation, setIsEditingObservation] = useState(false)
  const [observationInput, setObservationInput] = useState('')
  const [result, setResult] = useState<{ entryId?: string; duration: number; earnings: number; breakSeconds: number; gratuity: number; drivePay: number; guaranteePay: number; jobNumber?: string; vehicle?: string; company?: string } | null>(null)
  // Compañía del trabajo en curso (sale de su nota); sin trabajo en curso manda la vista elegida
  const [entryCompany, setEntryCompany] = useState<string | null>(null)
  // Confirmación de "cambiar de trabajo" (detener el turno de una compañía y empezar el de la otra)
  const [confirmSwitch, setConfirmSwitch] = useState(false)
  // Aviso de la última acción (mover turno, iniciar o ajustar la hora), con deshacer
  const [notice, setNotice] = useState<Notice | null>(null)
  // Cuándo salió el aviso de que el turno en curso es de otra compañía: un toque
  // de más al cambiar de compañía no lo mueve («Mover este turno a…» sale ahí mismo)
  const otherShownAt = useRef(0)
  const showsOther = (isRunning || isPaused) && Boolean(entryCompany) && entryCompany !== company
  useEffect(() => { if (showsOther) otherShownAt.current = Date.now() }, [showsOther, company])
  // Elegir la hora de inicio: se olvidó iniciar ("start") o corregir el turno en curso ("adjust")
  const [picker, setPicker] = useState<'start' | 'adjust' | null>(null)
  // Inicio real del turno en curso (startTime es el inicio "virtual" que descuenta pausas)
  const [entryStart, setEntryStart] = useState<Date | null>(
    initialState?.startTime ? new Date(initialState.startTime) : null
  )
  // Reloj del turno en curso con sus pausas (para la vista previa al ajustar el inicio)
  const [clock, setClock] = useState<ShiftClock | null>(null)
  // Fin del último turno: el siguiente no puede empezar antes
  const [lastEnd, setLastEnd] = useState<Date | null>(null)
  // ¿Se descuenta el break sin pago de la compañía en este turno?
  const [applyBreak, setApplyBreak] = useState(true)
  // De la entrada real a ahora (incluye pausas): para saber si el turno ya llega al break
  const [shiftSeconds, setShiftSeconds] = useState(0)
  // Turno en curso (para subirle la captura del GPS) y cuántas capturas tiene
  const [entryId, setEntryId] = useState<string | null>(null)
  const [tripPhotos, setTripPhotos] = useState(0)
  // Ruta que ya tenía el turno en curso al abrir la app (A → B, millas, tiempo)
  const [tripInitial, setTripInitial] = useState<TripFields>({})

  // PWA and background support
  const { startBackgroundTimer, stopBackgroundTimer } = useServiceWorker()
  const { requestWakeLock, releaseWakeLock, isActive: wakeLockActive } = useWakeLock()

  // Cargar estado inicial
  useEffect(() => {
    async function loadTimerState() {
      try {
        const res = await fetch('/api/timer')
        const data = await res.json()
        
        if (!data.success || !data.data) return
        
        const { isRunning: running, isPaused: paused, elapsedSeconds: elapsed, jobNumber: job, vehicle, accumulatedSeconds: accumulated } = data.data
        setIsRunning(running)
        setIsPaused(!!paused)
        
        if (paused && elapsed !== undefined) {
          setElapsedSeconds(elapsed)
          setStartTime(null)
        } else if (running && elapsed !== undefined) {
          setStartTime(new Date(Date.now() - (elapsed * 1000)))
          setElapsedSeconds(elapsed)
        } else {
          setElapsedSeconds(0)
        }
        
        if (accumulated !== undefined) {
          // accumulatedSeconds is already reflected in elapsedSeconds
        }
        
        if (typeof data.data.companyId === 'string') setEntryCompany(data.data.companyId)
        setEntryStart((running || paused) && data.data.startTime ? new Date(data.data.startTime) : null)
        setClock(running || paused ? parseShiftClock(data.data) : null)
        setLastEnd(data.data.lastEndTime ? new Date(data.data.lastEndTime) : null)
        setApplyBreak(data.data.applyBreak !== false)
        if (job) setJobNumber(job)
        if (vehicle) setVehicleType(vehicle)
        if (data.data.serviceType) setServiceType(data.data.serviceType)
        if (data.data.observation) setObservation(data.data.observation)
        setEntryId((running || paused) ? data.data.currentEntryId ?? null : null)
        setTripPhotos(data.data.tripPhotoCount ?? 0)
        setTripInitial({ tripFrom: data.data.tripFrom, tripTo: data.data.tripTo, tripMiles: data.data.tripMiles, tripMinutes: data.data.tripMinutes, tripRoundTrip: data.data.tripRoundTrip })
      } catch (err) {
        console.error('Error loading timer state:', err)
      }
    }
    
    loadTimerState()
  }, [])

  // Actualizar timer cada segundo
  useEffect(() => {
    if (!isRunning || isPaused || !startTime) return

    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime.getTime()) / 1000)
      setElapsedSeconds(Math.max(0, elapsed))
    }, 1000)

    return () => clearInterval(interval)
  }, [isRunning, isPaused, startTime])

  // Largo del turno (con pausas), también mientras está en pausa
  useEffect(() => {
    if ((!isRunning && !isPaused) || !entryStart) return
    const tick = () => setShiftSeconds(Math.max(0, Math.floor((Date.now() - entryStart.getTime()) / 1000)))
    const first = setTimeout(tick, 0)
    const interval = setInterval(tick, 1000)
    return () => { clearTimeout(first); clearInterval(interval) }
  }, [isRunning, isPaused, entryStart])

  const resetTimerState = useCallback(() => {
    setIsRunning(false)
    setIsPaused(false)
    setStartTime(null)
    setElapsedSeconds(0)
    setJobNumber('')
    setVehicleType('')
    setServiceType('')
    setObservation('')
    setEntryCompany(null)
    setEntryStart(null)
    setClock(null)
    setPicker(null)
    setApplyBreak(true)
    setShiftSeconds(0)
    setEntryId(null)
    setTripPhotos(0)
    setTripInitial({})
  }, [])

  const activeCompany: string = (isRunning || isPaused) ? (entryCompany ?? company) : company
  const companyOf = (id: string) => companies.find(c => c.id === id)
  const nameOf = (id: string) => companyOf(id)?.name ?? 'Compañía'
  const activeConfig = companyOf(activeCompany)
  // El overtime en vivo usa las horas ya cerradas de la compañía vista
  const overtimeRules = activeCompany === company ? overtime?.rules ?? null : null
  const priorSeconds = overtime?.completedSeconds ?? 0
  // La hora del vehículo elegido, si la compañía tiene una por vehículo; si no, la general
  const generalRate = activeConfig ? ruleFor(activeConfig, getFloridaDateString()).hourlyRate : hourlyRate
  const activeRate = activeConfig ? rateFor(activeConfig, getFloridaDateString(), vehicleType || null) : hourlyRate
  const vehicleRateOf = vehicleType && activeRate !== generalRate ? getVehicleLabel(vehicleType) : null
  const hasVehicleRates = Boolean(activeConfig?.trackVehicle) && (activeConfig ? ruleFor(activeConfig, getFloridaDateString()).vehicleRates ?? [] : []).length > 0
  // Break sin pago de la compañía del turno: lo que se descontaría si terminara ahora
  const breakRule = breakRuleOf(activeConfig)
  // Lo acordado con la compañía: se suma solo al terminar
  const guide = guideOf(activeConfig, getFloridaDateString(), vehicleType || null)
  const vehicleGratuity = guide ? gratuityOf(guide.gratuities, vehicleType) : null
  const hasShift = isRunning || isPaused
  const pendingBreak = hasShift && applyBreak ? breakToDeduct(breakRule, Math.max(shiftSeconds, elapsedSeconds), elapsedSeconds) : 0
  const paidSeconds = Math.max(0, elapsedSeconds - pendingBreak)

  // `startAt`: se olvidó iniciar el cronómetro y empieza desde una hora anterior
  const handleStart = useCallback(async (target: string = company, startAt?: Date) => {
    setIsLoading(true)
    setError(null)

    try {
      await requestWakeLock()
      
      const res = await fetch('/api/timer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientTime: new Date().toISOString(), companyId: target, startTime: startAt?.toISOString() })
      })
      const data = await res.json()

      if (!data.success) {
        setError(data.error || 'Error al iniciar')
        await releaseWakeLock()
        return
      }
            
      const newStartTime = startAt ?? new Date()
      const elapsed = Math.max(0, Math.floor((Date.now() - newStartTime.getTime()) / 1000))
      setIsRunning(true)
      setIsPaused(false)
      setStartTime(newStartTime)
      setEntryStart(newStartTime)
      setClock(parseShiftClock(data.data?.entry) ?? { startTime: newStartTime, pausedAt: null, lastResumeTime: null, accumulatedSeconds: 0 })
      setElapsedSeconds(elapsed)
      setPicker(null)
      setNotice(startAt ? { text: `Iniciado desde las ${formatTime12(newStartTime)}: ya llevas ${formatHM(elapsed)}` } : null)
      setJobNumber('')
      setVehicleType('')
      setServiceType('')
      setObservation(data.data?.entry?.observation ?? '')
      setEntryId(data.data?.entry?.id ?? null)
      setTripPhotos(0)
      setTripInitial({})
      setEntryCompany(target)
      setResult(null)
      startBackgroundTimer(newStartTime.toISOString())
      onCompanyChange?.()
    } catch (err) {
      setError('Error de conexión')
      console.error(err)
    } finally {
      setIsLoading(false)
    }
  }, [requestWakeLock, releaseWakeLock, startBackgroundTimer, company, onCompanyChange])

  const handleStop = useCallback(async (): Promise<boolean> => {
    setIsLoading(true)
    setError(null)

    try {
      const res = await fetch('/api/timer', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientTime: new Date().toISOString(), jobNumber, vehicle: vehicleType, observation })
      })
      const data = await res.json()

      if (data.success) {
        const savedJobNumber = jobNumber
        const savedVehicle = vehicleType
        const savedCompany = activeCompany
        // El servidor ya descontó el break y aplicó la tarifa (y el overtime)
        const finalDuration: number = data.data?.entry?.duration ?? elapsedSeconds
        const finalEarnings = data.data?.entry?.calculatedAmount ?? (finalDuration / 3600) * activeRate
                
        resetTimerState()
        setLastEnd(new Date())
        setNotice(null)
        stopBackgroundTimer()
        await releaseWakeLock()
        
        setResult({
          entryId: typeof data.data?.entry?.id === 'string' ? data.data.entry.id : undefined,
          duration: finalDuration,
          earnings: finalEarnings,
          breakSeconds: data.data?.entry?.breakSeconds ?? 0,
          gratuity: data.data?.entry?.gratuity ?? 0,
          drivePay: data.data?.entry?.drivePay ?? 0,
          guaranteePay: data.data?.entry?.guaranteePay ?? 0,
          jobNumber: savedJobNumber || data.data.entry?.jobNumber,
          vehicle: savedVehicle || data.data.entry?.vehicle,
          company: savedCompany
        })

        onTimerStop?.()
        return true
      }
      setError(data.error || 'Error al detener')
      return false
    } catch (err) {
      setError('Error de conexión')
      console.error(err)
      return false
    } finally {
      setIsLoading(false)
    }
  }, [onTimerStop, stopBackgroundTimer, releaseWakeLock, jobNumber, vehicleType, observation, elapsedSeconds, activeRate, resetTimerState, activeCompany])

  // Cambiar de trabajo: cierra el turno de la otra compañía y empieza uno de la vista actual
  const handleSwitchJob = useCallback(async () => {
    setConfirmSwitch(false)
    if (await handleStop()) {
      await handleStart(company)
    }
  }, [handleStop, handleStart, company])

  const handlePause = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/timer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pause' })
      })
      const data = await res.json()
      if (data.success) {
        setIsPaused(true)
        setIsRunning(false)
        setClock(parseShiftClock(data.data?.entry))
        // freeze elapsed at accumulated seconds returned from server
        if (data.data?.accumulatedSeconds !== undefined) {
          setElapsedSeconds(data.data.accumulatedSeconds)
          setStartTime(null)
        }
      } else {
        setError(data.error || 'Error al pausar')
      }
    } catch (err) {
      setError('Error de conexión')
      console.error(err)
    } finally {
      setIsLoading(false)
    }
  }, [])

  const handleResume = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/timer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resume' })
      })
      const data = await res.json()
      if (data.success) {
        const accumulated = data.data?.accumulatedSeconds ?? elapsedSeconds
        const newStartTime = new Date(Date.now() - accumulated * 1000)
        setIsPaused(false)
        setIsRunning(true)
        setStartTime(newStartTime)
        setClock(parseShiftClock(data.data?.entry))
      } else {
        setError(data.error || 'Error al reanudar')
      }
    } catch (err) {
      setError('Error de conexión')
      console.error(err)
    } finally {
      setIsLoading(false)
    }
  }, [elapsedSeconds])

  // Lo que se cobraría al terminar ahora (ya sin el break, si aplica)
  const currentEarnings = overtimeRules
    ? overtimeAmount(priorSeconds, paidSeconds, { ...overtimeRules, baseRate: activeRate })
    : (paidSeconds / 3600) * activeRate

  // Quitar o volver a poner el break en este turno
  const handleToggleBreak = useCallback(async () => {
    const next = !applyBreak
    setApplyBreak(next)
    try {
      const res = await fetch('/api/timer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'break', apply: next })
      })
      const data = await res.json()
      if (!data.success) {
        setApplyBreak(!next)
        setError(data.error || 'No se pudo cambiar el break')
      }
    } catch {
      setApplyBreak(!next)
      setError('Error de conexión')
    }
  }, [applyBreak])

  function getTimerColor() {
    if (isRunning) return 'text-ink'
    if (isPaused) return 'text-ink/[0.55]'
    return 'text-ink/[0.3]'
  }

  function getEarningsColor() {
    if (isRunning) return 'text-ink'
    if (isPaused) return 'text-ink/[0.55]'
    return 'text-ink/[0.25]'
  }

  const handleSaveJobNumber = useCallback(async () => {
    try {
      const res = await fetch('/api/timer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobNumber: jobNumberInput })
      })
      const data = await res.json()

      if (data.success) {
        setJobNumber(jobNumberInput)
        setIsEditingJobNumber(false)
      } else {
        setError(data.error || 'Error al guardar')
      }
    } catch (err) {
      console.error('Error saving job number:', err)
      setError('Error de conexión')
    }
  }, [jobNumberInput])

  const handleEditJobNumber = useCallback(() => {
    setJobNumberInput(jobNumber)
    setIsEditingJobNumber(true)
  }, [jobNumber])

  const handleCancelEditJobNumber = useCallback(() => {
    setIsEditingJobNumber(false)
    setJobNumberInput('')
  }, [])

  const handleSaveObservation = useCallback(async () => {
    try {
      const res = await fetch('/api/timer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ observation: observationInput })
      })
      const data = await res.json()
      if (data.success) {
        setObservation(observationInput)
        setIsEditingObservation(false)
      } else {
        setError(data.error || 'Error al guardar comentario')
      }
    } catch (err) {
      console.error('Error saving observation:', err)
      setError('Error de conexión')
    }
  }, [observationInput])

  // Mueve el turno en curso a otra compañía: conserva el tiempo, el número de
  // trabajo, el vehículo, el servicio y el comentario (solo cambia la compañía)
  const handleMoveEntry = useCallback(async (target: string, isUndo = false) => {
    if (target === activeCompany) return
    const from = activeCompany
    setError(null)
    setIsLoading(true)
    try {
      const res = await fetch('/api/timer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // A propósito: lo eligió en «Mover turno a…» o «Mover este turno a…»
        body: JSON.stringify({ companyId: target, moveCompany: true })
      })
      const data = await res.json()
      if (data.success) {
        setEntryCompany(target)
        setConfirmSwitch(false)
        const targetName = companies.find(c => c.id === target)?.name ?? 'la otra compañía'
        setNotice(isUndo ? null : { text: `Turno movido a ${targetName} con su tiempo y sus datos`, undo: { kind: 'move', company: from } })
        onCompanyChange?.()
        onSwitchView?.(target)
      } else {
        setError(data.error || 'Error al mover el turno')
      }
    } catch (err) {
      console.error('Error moving entry:', err)
      setError('Error de conexión')
    } finally {
      setIsLoading(false)
    }
  }, [activeCompany, companies, onCompanyChange, onSwitchView])

  // Corrige la hora de inicio del turno en curso (se inició tarde o antes de tiempo)
  const handleAdjustStart = useCallback(async (newStart: Date, isUndo = false) => {
    const previous = entryStart
    setError(null)
    setIsLoading(true)
    try {
      const res = await fetch('/api/timer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'setStart', startTime: newStart.toISOString() })
      })
      const data = await res.json()
      if (!data.success) {
        setError(data.error || 'No se pudo ajustar la hora de inicio')
        return
      }
      const elapsed: number = data.data.elapsedSeconds
      setElapsedSeconds(elapsed)
      if (!data.data.isPaused) {
        const virtualStart = new Date(Date.now() - elapsed * 1000)
        setStartTime(virtualStart)
        startBackgroundTimer(virtualStart.toISOString())
      }
      setEntryStart(new Date(data.data.startTime))
      setClock(parseShiftClock(data.data.entry))
      setPicker(null)
      // Sin la pausa no se puede volver atrás (la pausa ya no está guardada)
      const dropped = data.data.dropsPauses === true
      setNotice(isUndo || !previous ? null : {
        text: `Inicio ajustado a las ${formatTime12(newStart)}${dropped ? ', sin la pausa' : ''}: llevas ${formatHM(elapsed)}`,
        undo: dropped ? undefined : { kind: 'start', start: previous },
      })
      onCompanyChange?.()
    } catch (err) {
      console.error('Error adjusting start:', err)
      setError('Error de conexión')
    } finally {
      setIsLoading(false)
    }
  }, [entryStart, startBackgroundTimer, onCompanyChange])

  const handleUndo = useCallback(() => {
    if (!notice?.undo) return
    if (notice.undo.kind === 'move') handleMoveEntry(notice.undo.company, true)
    else handleAdjustStart(notice.undo.start, true)
  }, [notice, handleMoveEntry, handleAdjustStart])

  // Los avisos se van solos
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 10000)
    return () => clearTimeout(id)
  }, [notice])

  const handleEditObservation = useCallback(() => {
    setObservationInput(observation)
    setIsEditingObservation(true)
  }, [observation])

  const handleCancelEditObservation = useCallback(() => {
    setIsEditingObservation(false)
    setObservationInput('')
  }, [])

  const handleSelectVehicle = async (selectedVehicle: string) => {
    // Tocar el que ya está elegido lo quita (también en el servidor, para que al terminar no vuelva)
    const next = vehicleType === selectedVehicle ? '' : selectedVehicle
    setVehicleType(next)

    // Guardar el vehículo en el servidor
    try {
      await fetch('/api/timer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ vehicle: next })
      })
    } catch (err) {
      console.error('Error saving vehicle:', err)
    }
  }

  const handleSelectServiceType = async (selected: string) => {
    const newValue = serviceType === selected ? '' : selected
    setServiceType(newValue)
    try {
      await fetch('/api/timer', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serviceType: newValue })
      })
    } catch (err) {
      console.error('Error saving service type:', err)
    }
  }

  const handleSaveRate = useCallback(async () => {
    const newRate = Number.parseFloat(tempRate)
    if (Number.isNaN(newRate) || newRate <= 0) {
      setError('Tarifa inválida')
      return
    }
    
    if (onSaveRate) {
      const saveError = await onSaveRate(newRate)
      if (saveError) {
        setError(saveError)
      } else {
        setIsEditingRate(false)
        onRateChange?.(newRate)
      }
      return
    }
    try {
      const res = await fetch('/api/dashboard', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hourlyRate: newRate })
      })
      const data = await res.json()

      if (data.success) {
        setIsEditingRate(false)
        onRateChange?.(newRate)
      } else {
        setError(data.error || 'Error al guardar tarifa')
      }
    } catch (err) {
      setError('Error de conexión')
      console.error(err)
    }
  }, [tempRate, onRateChange, onSaveRate])

  const handleCancelRateEdit = useCallback(() => {
    setIsEditingRate(false)
    setTempRate(hourlyRate.toString())
  }, [hourlyRate])

  const handleStartRateEdit = useCallback(() => {
    setTempRate(hourlyRate.toString())
    setIsEditingRate(true)
  }, [hourlyRate])

  const renderBackgroundIndicator = () => {
    if (!isRunning || !wakeLockActive) return null
    return (
      <div className="flex items-center justify-center gap-1 text-[12px] text-ink-2 mt-1">
        <Smartphone className="h-3 w-3 animate-pulse" />
        <span>Modo background activo</span>
      </div>
    )
  }

  const renderStartTimeIndicator = () => {
    const shown = entryStart ?? startTime
    if ((!isRunning && !isPaused) || !shown) return null
    return (
      <button
        type="button"
        onClick={() => { setError(null); setPicker(picker === 'adjust' ? null : 'adjust') }}
        className="mt-1 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] text-ink-2 hover:bg-ink/[0.08] hover:text-ink transition-colors touch-manipulation"
      >
        Iniciado: {formatTime12(shown)}
        <span className="inline-flex items-center gap-0.5 font-semibold text-ink">
          <Pencil className="h-3 w-3" />
          Ajustar
        </span>
      </button>
    )
  }

  const renderJobNumberSection = () => {
    if (!isRunning && !isPaused) return null
    // Con dato se muestra siempre: al mover el turno a una compañía que no lo
    // registra no debe desaparecer
    if (!activeConfig?.trackJobNumber && !jobNumber) return null
    return (
      <div className="rounded-xl border border-ink/[0.09] p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-ink-2">
            <Hash className="h-3.5 w-3.5" />
            <span className="whitespace-nowrap text-[13px]">Trabajo #</span>
          </div>
          {isEditingJobNumber ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={jobNumberInput}
                onChange={(e) => setJobNumberInput(e.target.value)}
                placeholder="Ej: 12345"
                className={`w-28 min-w-0 rounded-lg border border-ink/[0.16] px-2 py-1.5 text-center text-ink focus:border-brand focus:outline-none ${JOB_NUMBER_INPUT}`}
                autoFocus
              />
              <button type="button" onClick={handleSaveJobNumber} className="px-2.5 py-1.5 text-[12px] bg-brand-gradient text-white rounded-lg shadow-hero hover:brightness-110 transition-colors">OK</button>
              <button type="button" onClick={handleCancelEditJobNumber} className="px-2 py-1.5 text-[12px] text-ink-2 hover:text-ink rounded-lg hover:bg-ink/[0.08] transition-colors">✕</button>
            </div>
          ) : (
            <button type="button" onClick={handleEditJobNumber} className="flex items-center gap-1.5 text-[13px] text-ink hover:bg-ink/[0.08] px-2 py-1 rounded-lg transition-colors">
              {jobNumber ? <JobNumber value={jobNumber} hash={false} /> : <span className="text-ink-2">Asignar número</span>}
              <Pencil className="h-3 w-3 text-ink-2" />
            </button>
          )}
        </div>
      </div>
    )
  }

  const renderObservationSection = () => {
    if (!isRunning && !isPaused) return null
    return (
      <div className="rounded-xl border border-ink/[0.09] p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 text-ink-2 pt-0.5">
            <MessageSquare className="h-3.5 w-3.5" />
            <span className="text-[13px]">Comentario</span>
          </div>
          {isEditingObservation ? (
            <div className="flex flex-col gap-2 flex-1">
              <textarea
                value={observationInput}
                onChange={(e) => setObservationInput(e.target.value)}
                placeholder={guide ? DRIVE_NOTE_EXAMPLE : 'Ej: Pasajero especial, retraso...'}
                className="w-full px-2 py-1.5 text-[13px] rounded-lg border border-ink/[0.16] focus:border-brand focus:outline-none resize-none text-ink"
                rows={2}
                style={{ fontSize: '16px' }}
                autoFocus
              />
              <div className="flex gap-2 justify-end">
                <button type="button" onClick={handleSaveObservation} className="px-2.5 py-1.5 text-[12px] bg-brand-gradient text-white rounded-lg shadow-hero hover:brightness-110 transition-colors">Guardar</button>
                <button type="button" onClick={handleCancelEditObservation} className="px-2 py-1.5 text-[12px] text-ink-2 hover:text-ink rounded-lg hover:bg-ink/[0.08] transition-colors">✕</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={handleEditObservation} className="flex items-start gap-1.5 text-[13px] text-left flex-1 hover:bg-ink/[0.08] px-2 py-1 rounded-lg transition-colors">
              <span className={observation ? 'text-ink whitespace-pre-wrap' : 'text-ink-2'}>
                {observation || 'Agregar comentario'}
              </span>
              <Pencil className="h-3 w-3 text-ink-2 flex-shrink-0 mt-0.5" />
            </button>
          )}
        </div>
        <DriveNoteHint note={isEditingObservation ? observationInput : observation} guide={guide} className="mt-2" />
      </div>
    )
  }

  // Break sin pago de la compañía: cuánto se descontará y si aplica en este turno
  const renderBreakSection = () => {
    if (!hasShift || !breakRule) return null
    const full = breakRule.minutes * 60
    let status: string
    if (!applyBreak) status = 'No se descuenta en este turno'
    else if (Math.max(shiftSeconds, elapsedSeconds) < breakRule.afterHours * 3600) status = `Se descuenta si el turno llega a ${breakRule.afterHours} h`
    else if (pendingBreak === 0) status = 'Tu pausa ya cubre el break: no se descuenta más'
    else if (pendingBreak < full) status = `Se descontarán ${breakLabel(pendingBreak)} (lo demás ya lo pausaste)`
    else status = `Se descontarán ${breakLabel(pendingBreak)} al terminar`
    return (
      <div className={`flex items-center gap-3 rounded-xl border p-3 transition-colors ${applyBreak ? 'border-ink/[0.09]' : 'border-dashed border-ink/[0.2] bg-ink/[0.02]'}`}>
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
          <Coffee className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-ink">Break sin pago · {breakRule.minutes} min</div>
          <div className="text-[12px] text-ink-2">{status}</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={applyBreak}
          aria-label="Descontar el break en este turno"
          onClick={handleToggleBreak}
          className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors touch-manipulation ${applyBreak ? 'bg-brand' : 'bg-ink/[0.2]'}`}
        >
          <span className={`absolute top-0.5 left-0 h-5 w-5 rounded-full bg-white shadow transition-transform ${applyBreak ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
        </button>
      </div>
    )
  }

  const renderVehicleSection = () => {
    if (!isRunning && !isPaused) return null
    if (!activeConfig?.trackVehicle && !vehicleType) return null
    return (
      <div className="rounded-xl border border-ink/[0.09] p-3">
        <div className="flex items-center gap-2 text-ink-2 mb-2.5">
          <Bus className="h-3.5 w-3.5" />
          <span className="text-[13px]">Vehículo</span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {VEHICLE_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.value}
              onClick={() => handleSelectVehicle(option.value)}
              className={"px-2 py-2 rounded-lg text-[13px] transition-colors truncate touch-manipulation " + (vehicleType === option.value ? 'bg-brand-gradient text-white' : 'bg-transparent text-ink border border-ink/[0.16] hover:bg-ink/[0.06]')}
            >
              {option.label}
            </button>
          ))}
        </div>
        {hasVehicleRates && vehicleType && <p className="mt-2 text-[12px] text-emerald-800">La hora con {getVehicleLabel(vehicleType)}: <b>{formatCurrency(activeRate)}</b></p>}
        {guide?.minHours && <p className="mt-2 text-[12px] text-emerald-800">Garantía de {guide.minHours} horas: cobras al menos <b>{formatCurrency(guide.minHours * guide.rate)}</b> por las horas.</p>}
        {vehicleGratuity !== null && <p className="mt-2 text-[12px] text-emerald-800">Propina de {getVehicleLabel(vehicleType)}: <b>{formatCurrency(vehicleGratuity)}</b>, se suma al terminar.</p>}
      </div>
    )
  }

  const renderServiceTypeSection = () => {
    if (!isRunning && !isPaused) return null
    if (!activeConfig?.trackServiceType && !serviceType) return null
    const SERVICE_OPTIONS = [
      { value: 'hourly', label: 'Hourly' },
      { value: 'point-to-point', label: 'Point to Point' },
    ]
    return (
      <div className="rounded-xl border border-ink/[0.09] p-3">
        <div className="flex items-center gap-2 text-ink-2 mb-2.5">
          <ArrowLeftRight className="h-3.5 w-3.5" />
          <span className="text-[13px]">Tipo de servicio</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {SERVICE_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.value}
              onClick={() => handleSelectServiceType(option.value)}
              className={"px-2 py-2 rounded-lg text-[13px] transition-colors touch-manipulation " + (serviceType === option.value ? 'bg-brand-gradient text-white' : 'bg-transparent text-ink border border-ink/[0.16] hover:bg-ink/[0.06]')}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
    )
  }

  const renderResultSection = () => {
    if (!result || isRunning) return null
    if (result.company && result.company !== company) return null
    return (
      <div className="rounded-xl border border-ink/[0.09] p-4">
        <div className="flex items-center justify-center gap-2 text-ink mb-3">
          <Clock className="h-4 w-4" />
          <span className="text-[14px] font-medium">Turno completado</span>
        </div>

        {(result.jobNumber ?? result.vehicle) && (
          <div className="flex items-center justify-center gap-2 mb-3 flex-wrap">
            {result.jobNumber && <span className="inline-flex rounded-lg bg-ink/[0.08] px-2.5 py-1 text-ink"><JobNumber value={result.jobNumber} /></span>}
            {result.vehicle && <span className="px-2 py-1 bg-ink/[0.08] text-ink text-[12px] rounded-lg flex items-center gap-1"><Bus className="h-3 w-3" />{getVehicleLabel(result.vehicle)}</span>}
          </div>
        )}
        <div className="grid grid-cols-2 gap-4 text-center">
          <div>
            <div className="text-[12px] text-ink-2">{result.breakSeconds > 0 ? 'Horas pagadas' : 'Duración'}</div>
            <div className="text-[18px] font-semibold text-ink">{formatDuration(result.duration)}</div>
          </div>
          <div>
            <div className="text-[12px] text-ink-2">Ganado</div>
            <div className="text-[18px] font-semibold text-ink">{formatCurrency(result.earnings)}</div>
          </div>
        </div>
        {result.gratuity + result.drivePay + result.guaranteePay > 0 && (
          <p className="mt-3 text-center text-[12px] text-ink-2">
            Incluye {[result.guaranteePay > 0 && `${formatCurrency(result.guaranteePay)} de la garantía de horas`, result.gratuity > 0 && `${formatCurrency(result.gratuity)} de propina`, result.drivePay > 0 && `${formatCurrency(result.drivePay)} de driving time`].filter(Boolean).join(' y ')}
          </p>
        )}
        {result.breakSeconds > 0 && (
          <div className="mt-3 flex items-center justify-center gap-1.5 text-[12px] text-ink-2">
            <Coffee className="h-3.5 w-3.5" />
            Se descontaron {breakLabel(result.breakSeconds)} de break sin pago
          </div>
        )}
        {/* Si el turno vino de un correo de trabajo: cómo fue el pasajero */}
        {result.entryId && <PassengerRatingCard kind="hourly" id={result.entryId} closed highlight hideUnnamed className="mt-3 text-left" />}
      </div>
    )
  }

  const renderRateEditor = () => {
    if (overtimeRules && activeConfig) {
      const thresholdSeconds = overtimeRules.thresholdHours * 3600
      const periodSeconds = priorSeconds + (hasShift ? paidSeconds : 0)
      const remaining = thresholdSeconds - periodSeconds
      return (
        <div className="text-[12px] text-ink-2 space-y-0.5">
          <div>{describeRule(ruleFor(activeConfig, getFloridaDateString()))}</div>
          <div className={remaining > 0 ? '' : 'font-semibold text-[#9a4a0b]'}>
            {overtime?.kind === 'day' ? 'Hoy' : 'Semana'}: {formatHM(periodSeconds)} ·{' '}
            {remaining > 0
              ? `faltan ${formatHM(remaining)} para overtime`
              : `${formatHM(-remaining)} en overtime`}
          </div>
        </div>
      )
    }
    if (vehicleRateOf) {
      // La del vehículo se cambia en la compañía, con su esquema de pago
      return <p className="text-center text-[12px] text-ink-2 py-1">Tarifa de {vehicleRateOf}: ${activeRate}/hora</p>
    }
    if (!isEditingRate) {
      return (
        <button type="button" onClick={handleStartRateEdit} className="text-[12px] text-ink-2 hover:text-ink flex items-center justify-center gap-1 mx-auto py-1 hover:bg-ink/[0.08] px-2 rounded-lg transition-colors">
          <Settings className="h-3 w-3" />
          Tarifa: ${activeRate}/hora
        </button>
      )
    }
    return (
      <div className="flex items-center justify-center gap-2">
        <span className="text-[13px] text-ink-2">$</span>
        <input type="number" value={tempRate} onChange={(e) => setTempRate(e.target.value)} className="w-20 px-2 py-1 text-center text-[13px] border border-ink/[0.16] rounded-lg focus:outline-none focus:border-brand" step="0.01" min="0" />
        <span className="text-[13px] text-ink-2">/hora</span>
        <button type="button" onClick={handleSaveRate} className="text-[13px] text-ink hover:bg-ink/[0.08] px-2 py-1 rounded-lg transition-colors">✓</button>
        <button type="button" onClick={handleCancelRateEdit} className="text-[13px] text-ink-2 hover:bg-ink/[0.08] px-2 py-1 rounded-lg transition-colors">✕</button>
      </div>
    )
  }

  const renderButtons = () => {
    if (isRunning) {
      return (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handlePause}
            disabled={isLoading}
            className="flex-1 py-3 text-[15px] font-semibold bg-[#b45309] hover:bg-[#92400e] disabled:opacity-60 text-white rounded-xl transition-colors flex items-center justify-center gap-2 touch-manipulation active:scale-[0.99]"
          >
            <Pause className="h-4 w-4" />
            {isLoading ? '...' : 'PAUSAR'}
          </button>
          <button
            type="button"
            data-guide="job-stop"
            onClick={handleStop}
            disabled={isLoading}
            className="flex-1 py-3 text-[15px] font-semibold bg-brand-gradient shadow-hero hover:brightness-110 disabled:opacity-60 text-white rounded-xl transition-colors flex items-center justify-center gap-2 touch-manipulation active:scale-[0.99]"
          >
            <Square className="h-4 w-4" />
            {isLoading ? 'Deteniendo...' : 'DETENER'}
          </button>
        </div>
      )
    }
    if (isPaused) {
      return (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleResume}
            disabled={isLoading}
            className="flex-1 py-3 text-[15px] font-semibold bg-[#16a34a] hover:bg-[#15803d] disabled:opacity-60 text-white rounded-xl transition-colors flex items-center justify-center gap-2 touch-manipulation active:scale-[0.99]"
          >
            <Play className="h-4 w-4" />
            {isLoading ? '...' : 'CONTINUAR'}
          </button>
          <button
            type="button"
            data-guide="job-stop"
            onClick={handleStop}
            disabled={isLoading}
            className="flex-1 py-3 text-[15px] font-semibold bg-brand-gradient shadow-hero hover:brightness-110 disabled:opacity-60 text-white rounded-xl transition-colors flex items-center justify-center gap-2 touch-manipulation active:scale-[0.99]"
          >
            <Square className="h-4 w-4" />
            {isLoading ? 'Deteniendo...' : 'DETENER'}
          </button>
        </div>
      )
    }
    return (
      <button
        type="button"
        data-guide="hourly-start"
        onClick={() => handleStart()}
        disabled={isLoading}
        className="w-full py-3 text-[15px] font-semibold bg-brand-gradient shadow-hero hover:brightness-110 disabled:opacity-60 text-white rounded-xl transition-colors flex items-center justify-center gap-2 touch-manipulation active:scale-[0.99]"
      >
        <Play className="h-4 w-4" />
        {isLoading ? 'Iniciando...' : `INICIAR · ${nameOf(company)}`}
      </button>
    )
  }

  // Se olvidó iniciar el cronómetro: empezar desde la hora real del turno
  const renderForgotToStart = () => {
    if (isRunning || isPaused) return null
    if (picker === 'start') {
      return (
        <StartTimePicker
          mode="start"
          minStart={lastEnd}
          rate={activeRate}
          companyName={nameOf(company)}
          busy={isLoading}
          onConfirm={start => handleStart(company, start)}
          onCancel={() => setPicker(null)}
        />
      )
    }
    return (
      <button
        type="button"
        onClick={() => { setError(null); setPicker('start') }}
        className="flex flex-wrap items-center justify-center gap-x-1.5 py-1 text-[12px] text-ink-2 hover:text-ink transition-colors touch-manipulation"
      >
        <History className="h-3.5 w-3.5" />
        ¿Se te olvidó iniciarlo?
        <span className="font-semibold text-ink underline underline-offset-2">Empieza desde una hora anterior</span>
      </button>
    )
  }

  const renderAdjustPicker = () => {
    if (picker !== 'adjust' || (!isRunning && !isPaused)) return null
    return (
      <StartTimePicker
        mode="adjust"
        currentStart={entryStart ?? startTime}
        currentElapsed={elapsedSeconds}
        clock={clock}
        minStart={lastEnd}
        rate={activeRate}
        companyName={nameOf(activeCompany)}
        busy={isLoading}
        onConfirm={start => handleAdjustStart(start)}
        onCancel={() => setPicker(null)}
      />
    )
  }

  // Por si se inició en la compañía equivocada: mueve el turno sin perder nada
  const renderMoveEntryLink = () => {
    if (!isRunning && !isPaused) return null
    const others = companies.filter(c => !c.archived && c.id !== activeCompany)
    if (others.length === 0) return null
    return (
      <label className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 py-1 text-[12px] text-ink-2">
        ¿Lo empezaste en otra compañía?
        <span className="relative inline-flex items-center gap-1 rounded-full border border-ink/[0.16] bg-white px-2.5 py-1 font-semibold text-ink hover:bg-ink/[0.06] transition-colors">
          <ArrowRightLeft className="h-3 w-3" />
          Mover turno a…
          <select
            value=""
            disabled={isLoading}
            aria-label="Mover el turno a otra compañía"
            onChange={e => { if (e.target.value) handleMoveEntry(e.target.value) }}
            className="absolute inset-0 cursor-pointer opacity-0 touch-manipulation"
          >
            <option value="">Mover turno a…</option>
            {others.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </span>
      </label>
    )
  }

  const renderNotice = () => {
    if (!notice || (!isRunning && !isPaused)) return null
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-900 animate-fade-in">
        <span className="flex items-center gap-1.5">
          <Check className="h-4 w-4 flex-shrink-0" />
          {notice.text}
        </span>
        {notice.undo && (
        <button
          type="button"
          onClick={handleUndo}
          disabled={isLoading}
          className="flex flex-shrink-0 items-center gap-1 rounded-lg px-2 py-1 font-semibold hover:bg-emerald-100 disabled:opacity-60 transition-colors"
        >
          <Undo2 className="h-3.5 w-3.5" />
          Deshacer
        </button>
        )}
      </div>
    )
  }

  // La vista es de una compañía pero el turno en curso es de la otra: no se
  // muestra como propio; se ofrece verlo o cambiar de trabajo.
  if ((isRunning || isPaused) && entryCompany && entryCompany !== company) {
    const runningName = nameOf(entryCompany)
    const viewName = nameOf(company)
    return (
      <div className="card-depth card-tone-brand w-full rounded-2xl overflow-hidden">
        <div className="space-y-3 px-4 py-5">
          <div className="text-center text-[11px] font-semibold uppercase tracking-wide text-ink-2">{viewName}</div>
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
              <span className={`h-2 w-2 rounded-full ${isPaused ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'}`} />
              Turno de {runningName} {isPaused ? 'en pausa' : 'en curso'}
            </div>
            <div className="mt-1 text-[13px] text-ink font-mono">
              {formatDuration(elapsedSeconds)}
              {(entryStart ?? startTime) && <span className="font-sans text-ink-2"> · iniciado {formatTime12((entryStart ?? startTime) as Date)}</span>}
            </div>
          </div>
          <p className="text-[13px] text-ink-2">
            Solo puede haber un turno a la vez. ¿Qué quieres hacer?
          </p>
          {error && (
            <div className="text-[13px] text-[#dc2626] bg-[#fef2f2] border border-[#fecaca] py-2 px-3 rounded-lg">{error}</div>
          )}
          {confirmSwitch ? (
            <div className="rounded-xl border border-brand p-3 space-y-2">
              <p className="text-[13px] text-ink">
                Se cierra el turno de {runningName} con {formatDuration(elapsedSeconds)} y empieza uno nuevo de {viewName} desde cero. ¿Continuar?
              </p>
              <p className="text-[12px] text-ink-2">
                Si lo empezaste en la compañía equivocada, mejor usa «Mover este turno a {viewName}».
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSwitchJob}
                  disabled={isLoading}
                  className="flex-1 py-2.5 text-[14px] font-semibold bg-brand-gradient shadow-hero hover:brightness-110 disabled:opacity-60 text-white rounded-xl transition-colors touch-manipulation"
                >
                  {isLoading ? 'Cambiando...' : 'Sí, terminar y empezar'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmSwitch(false)}
                  className="px-4 py-2.5 text-[14px] text-ink-2 hover:text-ink hover:bg-ink/[0.08] rounded-xl transition-colors touch-manipulation"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => { if (Date.now() - otherShownAt.current >= 1000) handleMoveEntry(company) }}
                disabled={isLoading}
                className="w-full rounded-xl bg-brand px-4 py-3 text-left text-white transition-colors hover:bg-brand-dark disabled:opacity-60 touch-manipulation active:scale-[0.99]"
              >
                <span className="flex items-center gap-2 text-[15px] font-semibold">
                  <ArrowRightLeft className="h-4 w-4 flex-shrink-0" />
                  {isLoading ? 'Moviendo...' : `Mover este turno a ${viewName}`}
                </span>
                <span className="mt-0.5 block pl-6 text-[12px] text-white/70">
                  Lo empezaste en la compañía equivocada: el tiempo y los datos pasan a {viewName}.
                </span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmSwitch(true)}
                disabled={isLoading}
                className="w-full rounded-xl border border-ink/[0.16] px-4 py-3 text-left text-ink transition-colors hover:bg-ink/[0.06] disabled:opacity-60 touch-manipulation active:scale-[0.99]"
              >
                <span className="flex items-center gap-2 text-[15px] font-semibold">
                  <Repeat className="h-4 w-4 flex-shrink-0" />
                  Terminar {runningName} y empezar {viewName}
                </span>
                <span className="mt-0.5 block pl-6 text-[12px] text-ink-2">
                  Ya acabaste con {runningName}: cierra ese turno y empieza uno nuevo.
                </span>
              </button>
              <button
                type="button"
                onClick={() => onSwitchView?.(entryCompany)}
                className="w-full py-2 text-[13px] font-semibold text-ink-2 hover:text-ink transition-colors touch-manipulation"
              >
                Ver turno de {runningName}
              </button>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="card-depth card-tone-brand w-full rounded-2xl overflow-hidden">
      <div className="space-y-3 px-4 pt-5 pb-5">
        {/* Timer Display */}
        <div className="text-center py-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-2 mb-1">
            {nameOf(activeCompany)}
          </div>
          <div className={`text-[56px] sm:text-[72px] font-mono font-bold tracking-tight transition-colors ${getTimerColor()}`}>
            {formatDuration(elapsedSeconds)}
          </div>
          {isPaused && (
            <div className="text-[12px] text-[#b45309] bg-[#fef3c7] border border-[#fde68a] px-3 py-1 rounded-full inline-block mt-1 font-medium">
              En pausa
            </div>
          )}
          <div className={`text-[22px] sm:text-[28px] mt-1 font-semibold transition-colors ${getEarningsColor()}`}>
            {formatCurrency(currentEarnings)}
          </div>
          {renderStartTimeIndicator()}
          {renderBackgroundIndicator()}
        </div>

        {renderAdjustPicker()}
        {renderNotice()}
        {renderBreakSection()}
        {renderJobNumberSection()}
        {renderVehicleSection()}
        {renderServiceTypeSection()}
        {renderObservationSection()}
        {/* Con ruta del viaje (o si ya tiene ruta o capturas): A → B y la captura del GPS sin terminar */}
        {hasShift && entryId && (activeConfig?.trackTrip || tripPhotos > 0 || hasTripData(tripInitial)) && (
          <ActiveTrip key={entryId} kind="hourly" entryId={entryId} initial={tripInitial} onPhotoCount={setTripPhotos} />
        )}
        {renderResultSection()}

        {/* Error Message */}
        {error && (
          <div className="text-[13px] text-[#dc2626] bg-[#fef2f2] border border-[#fecaca] py-2 px-3 rounded-lg">{error}</div>
        )}

        {/* Buttons */}
        <div className="flex flex-col gap-2 pt-1">
          {picker === 'start' ? null : renderButtons()}
          {renderForgotToStart()}
          {renderMoveEntryLink()}
        </div>

        {/* Rate Info */}
        <div className="text-center pt-1">
          {renderRateEditor()}
        </div>
      </div>
    </div>
  )
}
