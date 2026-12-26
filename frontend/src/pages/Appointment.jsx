import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  CheckCircle2,
  Clock,
  Globe,
  ListChecks,
  MapPin,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { AppContext, extractApiError, formatMoneyMinor } from '../context/AppContext'
import DoctorPortrait from '../components/DoctorPortrait'
import RelatedDoctors from '../components/RelatedDoctors'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `appt-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

function getDateKeyInTimeZone(isoString, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(isoString))

  const map = {}
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value
    }
  }
  return `${map.year}-${map.month}-${map.day}`
}

function addDaysToDateKey(dateKey, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey || '')) return ''
  const [y, m, d] = dateKey.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

function formatDayChip(isoString, timeZone) {
  const date = new Date(isoString)
  return {
    weekday: new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'short' }).format(date).toUpperCase(),
    dayNum: new Intl.DateTimeFormat('en-IN', { timeZone, day: '2-digit' }).format(date),
    monthShort: new Intl.DateTimeFormat('en-IN', { timeZone, month: 'short' }).format(date),
  }
}

function formatTimeLabel(isoString, timeZone) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(isoString))
}

const Appointment = () => {
  const { docId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const loginRedirectUrl = `/login?mode=signin&next=${encodeURIComponent(`${location.pathname}${location.search}`)}`
  const { apiClient, backendUrl, configError, token, loadNotifications, joinWaitlist } = useContext(AppContext)

  const [doctor, setDoctor] = useState(null)
  const [doctorLoading, setDoctorLoading] = useState(false)
  const [doctorError, setDoctorError] = useState('')
  const [doctorNotFound, setDoctorNotFound] = useState(false)

  const [slots, setSlots] = useState([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsError, setSlotsError] = useState('')

  const [selectedDayKey, setSelectedDayKey] = useState('')
  const [selectedSlot, setSelectedSlot] = useState(null)
  const [bookingLoading, setBookingLoading] = useState(false)
  const [bookingError, setBookingError] = useState(null)

  const [waitlistOpen, setWaitlistOpen] = useState(false)
  const [waitlistDate, setWaitlistDate] = useState('')
  const [waitlistChecking, setWaitlistChecking] = useState(false)
  const [waitlistDateHasOpen, setWaitlistDateHasOpen] = useState(false)
  const [waitlistJoining, setWaitlistJoining] = useState(false)
  const [waitlistSuccess, setWaitlistSuccess] = useState(null)
  const [waitlistError, setWaitlistError] = useState(null)

  const idempotencyRef = useRef({ slotSignature: '', key: '' })

  const activeTimeZone = doctor?.timezone || 'Asia/Kolkata'

  const fetchDoctorAndSlots = useCallback(async () => {
    if (!backendUrl || !docId) {
      setDoctorError(configError || 'Doctor identifier is missing.')
      return
    }

    setDoctorLoading(true)
    setSlotsLoading(true)
    setDoctorError('')
    setSlotsError('')
    setDoctorNotFound(false)

    try {
      const { data: docPayload } = await apiClient.get(`/api/v1/doctors/${docId}`)
      const loadedDoctor = docPayload?.data?.doctor ?? null
      if (!loadedDoctor) {
        setDoctorNotFound(true)
        setDoctor(null)
        setSlots([])
        return
      }
      setDoctor(loadedDoctor)

      if (!loadedDoctor.acceptingBookings) {
        setSlots([])
        return
      }

      const now = new Date()
      const fromIso = now.toISOString()
      const toIso = new Date(now.getTime() + 7 * 86_400_000).toISOString()

      try {
        const { data: slotsPayload } = await apiClient.get(`/api/v1/doctors/${docId}/slots`, {
          params: { from: fromIso, to: toIso },
        })
        const serverSlots = Array.isArray(slotsPayload?.data?.slots) ? slotsPayload.data.slots : []
        setSlots(serverSlots)
      } catch (slotErr) {
        const parsed = extractApiError(slotErr)
        setSlotsError(parsed.requestId ? `${parsed.message} (Ref: ${parsed.requestId})` : parsed.message)
        setSlots([])
      }
    } catch (err) {
      const parsed = extractApiError(err)
      if (parsed.status === 404) {
        setDoctorNotFound(true)
      } else {
        setDoctorError(parsed.requestId ? `${parsed.message} (Ref: ${parsed.requestId})` : parsed.message)
      }
      setDoctor(null)
      setSlots([])
    } finally {
      setDoctorLoading(false)
      setSlotsLoading(false)
    }
  }, [apiClient, backendUrl, configError, docId])

  const refreshSlotsOnly = useCallback(async () => {
    if (!backendUrl || !docId) return
    setSlotsLoading(true)
    setSlotsError('')
    try {
      const now = new Date()
      const { data } = await apiClient.get(`/api/v1/doctors/${docId}/slots`, {
        params: {
          from: now.toISOString(),
          to: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
        },
      })
      const serverSlots = Array.isArray(data?.data?.slots) ? data.data.slots : []
      setSlots(serverSlots)
    } catch (err) {
      const parsed = extractApiError(err)
      setSlotsError(parsed.requestId ? `${parsed.message} (Ref: ${parsed.requestId})` : parsed.message)
    } finally {
      setSlotsLoading(false)
    }
  }, [apiClient, backendUrl, docId])

  useEffect(() => {
    setSelectedSlot(null)
    setSelectedDayKey('')
    setBookingError(null)
    idempotencyRef.current = { slotSignature: '', key: '' }
    fetchDoctorAndSlots()
  }, [fetchDoctorAndSlots])

  const groupedDays = useMemo(() => {
    const groups = new Map()
    for (const slot of slots) {
      const dayKey = getDateKeyInTimeZone(slot.startAt, activeTimeZone)
      if (!groups.has(dayKey)) {
        groups.set(dayKey, {
          dayKey,
          label: formatDayChip(slot.startAt, activeTimeZone),
          items: [],
        })
      }
      groups.get(dayKey).items.push(slot)
    }
    return Array.from(groups.values())
  }, [slots, activeTimeZone])

  useEffect(() => {
    if (groupedDays.length === 0) {
      setSelectedDayKey('')
      return
    }
    const stillPresent = groupedDays.some((group) => group.dayKey === selectedDayKey)
    if (!stillPresent) {
      setSelectedDayKey(groupedDays[0].dayKey)
    }
  }, [groupedDays, selectedDayKey])

  const activeDaySlots = useMemo(() => {
    const group = groupedDays.find((entry) => entry.dayKey === selectedDayKey)
    return group ? group.items : []
  }, [groupedDays, selectedDayKey])

  const minWaitlistDate = useMemo(
    () => getDateKeyInTimeZone(new Date().toISOString(), activeTimeZone),
    [activeTimeZone],
  )
  const maxWaitlistDate = useMemo(
    () => addDaysToDateKey(minWaitlistDate, 60),
    [minWaitlistDate],
  )
  const loadedWindowEndDate = useMemo(
    () => addDaysToDateKey(minWaitlistDate, 6),
    [minWaitlistDate],
  )

  useEffect(() => {
    if (!waitlistDate && minWaitlistDate) {
      setWaitlistDate(minWaitlistDate)
    }
  }, [waitlistDate, minWaitlistDate])

  useEffect(() => {
    setWaitlistSuccess(null)
    setWaitlistError(null)
  }, [waitlistDate, docId])

  useEffect(() => {
    if (!doctor?.acceptingBookings || !backendUrl || !docId || !waitlistDate) {
      setWaitlistChecking(false)
      setWaitlistDateHasOpen(false)
      return undefined
    }

    if (waitlistDate >= minWaitlistDate && waitlistDate <= loadedWindowEndDate) {
      setWaitlistChecking(false)
      setWaitlistDateHasOpen(groupedDays.some((g) => g.dayKey === waitlistDate))
      return undefined
    }

    let active = true
    setWaitlistChecking(true)
    const fromKey = addDaysToDateKey(waitlistDate, -1)
    const toKey = addDaysToDateKey(waitlistDate, 2)
    const nowMs = Date.now()
    const rawFromMs = new Date(`${fromKey}T00:00:00.000Z`).getTime()
    const fromIso = new Date(Math.max(nowMs, rawFromMs)).toISOString()
    const toIso = new Date(`${toKey}T00:00:00.000Z`).toISOString()

    apiClient
      .get(`/api/v1/doctors/${docId}/slots`, { params: { from: fromIso, to: toIso } })
      .then(({ data }) => {
        if (!active) return
        const serverSlots = Array.isArray(data?.data?.slots) ? data.data.slots : []
        const hasOpen = serverSlots.some(
          (slot) => getDateKeyInTimeZone(slot.startAt, activeTimeZone) === waitlistDate,
        )
        setWaitlistDateHasOpen(hasOpen)
      })
      .catch(() => {
        if (active) setWaitlistDateHasOpen(false)
      })
      .finally(() => {
        if (active) setWaitlistChecking(false)
      })

    return () => {
      active = false
    }
  }, [
    apiClient,
    backendUrl,
    docId,
    doctor?.acceptingBookings,
    waitlistDate,
    minWaitlistDate,
    loadedWindowEndDate,
    groupedDays,
    activeTimeZone,
  ])

  const handleJoinWaitlist = async () => {
    if (configError) {
      toast.error(configError)
      return
    }
    if (!token) {
      toast.info('Please sign in to join the waitlist.')
      navigate(loginRedirectUrl)
      return
    }
    if (!waitlistDate || waitlistJoining) return

    setWaitlistJoining(true)
    setWaitlistError(null)
    setWaitlistSuccess(null)

    try {
      const entry = await joinWaitlist({ doctorId: docId, date: waitlistDate })
      setWaitlistSuccess(entry)
      toast.success(`Added to waitlist for ${waitlistDate}.`)
      loadNotifications()
    } catch (err) {
      const parsed = extractApiError(err)
      if (parsed.status === 401) {
        navigate(loginRedirectUrl)
        return
      }
      setWaitlistError(parsed)
      if (parsed.status === 409 && parsed.code === 'SLOTS_AVAILABLE') {
        toast.info('A slot is now open on that date! Refreshing live availability.')
        setWaitlistDateHasOpen(true)
        await refreshSlotsOnly()
      } else {
        toast.error(parsed.message)
      }
    } finally {
      setWaitlistJoining(false)
    }
  }

  const handleSelectSlot = (slot) => {
    const nextSignature = `${docId}:${slot.startAt}`
    if (idempotencyRef.current.slotSignature !== nextSignature) {
      idempotencyRef.current = {
        slotSignature: nextSignature,
        key: generateIdempotencyKey(),
      }
    }
    setSelectedSlot(slot)
    setBookingError(null)
  }

  const handleBookAppointment = async () => {
    if (configError) {
      toast.error(configError)
      return
    }
    if (!token) {
      toast.warn('Please log in to book an appointment.')
      navigate(loginRedirectUrl)
      return
    }
    if (!selectedSlot) {
      toast.warn('Please select an available time slot first.')
      return
    }

    const signature = `${docId}:${selectedSlot.startAt}`
    if (idempotencyRef.current.slotSignature !== signature || !idempotencyRef.current.key) {
      idempotencyRef.current = { slotSignature: signature, key: generateIdempotencyKey() }
    }

    setBookingLoading(true)
    setBookingError(null)

    try {
      const { data } = await apiClient.post(
        '/api/v1/appointments',
        {
          doctorId: docId,
          startAt: selectedSlot.startAt,
        },
        {
          headers: {
            'Idempotency-Key': idempotencyRef.current.key,
          },
        },
      )

      const appt = data?.data?.appointment
      idempotencyRef.current = { slotSignature: '', key: '' }
      setSelectedSlot(null)

      if (appt?.paymentStatus === 'PENDING') {
        toast.success('Slot held! Complete payment in My Appointments before the hold expires.')
      } else {
        toast.success('Appointment reserved successfully.')
      }
      loadNotifications()
      navigate('/my-appointments')
    } catch (err) {
      const parsed = extractApiError(err)
      if (parsed.status === 401) {
        navigate(loginRedirectUrl)
        return
      }
      setBookingError(parsed)
      if (parsed.status === 409 && parsed.code === 'SLOT_UNAVAILABLE') {
        toast.error('That slot was just taken. Refreshing live availability.')
        idempotencyRef.current = { slotSignature: '', key: '' }
        setSelectedSlot(null)
        await refreshSlotsOnly()
      } else {
        toast.error(parsed.message)
      }
    } finally {
      setBookingLoading(false)
    }
  }

  if (configError) {
    return (
      <div
        role='alert'
        className='my-10 flex items-start gap-3 rounded-xl border border-rose-300 bg-rose-50 p-5 text-sm text-rose-900'
      >
        <AlertCircle className='h-5 w-5 shrink-0 text-rose-800' aria-hidden='true' />
        <p>{configError}</p>
      </div>
    )
  }

  if (doctorLoading) {
    return (
      <div className='py-8 sm:py-10 animate-pulse'>
        <div className='h-4 w-32 rounded bg-slate-200 mb-6' />
        <div className='grid grid-cols-1 lg:grid-cols-12 gap-6'>
          <div className='lg:col-span-5 rounded-xl border border-slate-300/80 bg-white p-5 space-y-4'>
            <div className='aspect-[4/3] w-full rounded-xl bg-slate-100' />
            <div className='h-6 w-2/3 rounded bg-slate-100' />
            <div className='h-4 w-1/2 rounded bg-slate-100' />
            <div className='h-20 w-full rounded bg-slate-100' />
          </div>
          <div className='lg:col-span-7 rounded-xl border border-slate-300/80 bg-white p-6 space-y-4'>
            <div className='h-6 w-48 rounded bg-slate-100' />
            <div className='flex gap-2.5'>
              {Array.from({ length: 5 }).map((_, idx) => (
                <div key={idx} className='h-16 w-16 rounded-xl bg-slate-100' />
              ))}
            </div>
            <div className='grid grid-cols-3 gap-2.5'>
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className='h-10 rounded-xl bg-slate-100' />
              ))}
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (doctorNotFound) {
    return (
      <div className='my-12 rounded-xl border border-slate-300/80 bg-white p-10 text-center shadow-sm'>
        <p className='text-lg font-bold text-slate-900'>Doctor not found</p>
        <p className='mt-1.5 text-sm text-slate-700'>
          This clinician profile may no longer be available.
        </p>
        <button
          type='button'
          onClick={() => navigate('/doctors')}
          className={`mt-5 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 transition cursor-pointer ${FOCUS_RING}`}
        >
          Browse doctors
        </button>
      </div>
    )
  }

  if (doctorError) {
    return (
      <div
        role='alert'
        className='my-10 rounded-xl border border-rose-300 bg-rose-50 p-6 text-sm text-rose-900'
      >
        <div className='flex items-start gap-2.5'>
          <AlertCircle className='h-5 w-5 shrink-0 text-rose-800' aria-hidden='true' />
          <div>
            <p className='font-semibold'>{doctorError}</p>
            <button
              type='button'
              onClick={fetchDoctorAndSlots}
              className={`mt-3 rounded-lg border border-rose-300 bg-white px-4 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 transition cursor-pointer ${FOCUS_RING}`}
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!doctor) {
    return null
  }

  const cityState = [doctor.address?.city, doctor.address?.state].filter(Boolean).join(', ')
  const selectedDayObj = groupedDays.find((g) => g.dayKey === selectedDayKey)

  return (
    <div className='py-6 sm:py-8'>
      <button
        type='button'
        onClick={() => navigate('/doctors')}
        className={`mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-slate-900 transition cursor-pointer rounded ${FOCUS_RING}`}
      >
        <ArrowLeft className='h-4 w-4' aria-hidden='true' />
        Back to doctors
      </button>

      <div className='grid grid-cols-1 lg:grid-cols-12 gap-6 items-start'>
        {/* Doctor Profile Card */}
        <aside className='lg:col-span-5 rounded-xl border border-slate-300/80 bg-white shadow-sm overflow-hidden'>
          <div className='aspect-[4/3] w-full bg-slate-50 border-b border-slate-200'>
            <DoctorPortrait src={doctor.profileImage} name={doctor.name} />
          </div>

          <div className='p-6'>
            <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${doctor.acceptingBookings ? 'border-blue-200 bg-blue-50 text-blue-900' : 'border-amber-300 bg-amber-50 text-amber-950'}`}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  doctor.acceptingBookings ? 'bg-blue-600' : 'bg-amber-700'
                }`}
              />
              {doctor.acceptingBookings ? 'Accepting bookings' : 'Bookings paused'}
            </span>

            <h1 className='mt-3 flex items-center gap-1.5 text-xl sm:text-2xl font-bold text-slate-900'>
              {doctor.name}
              <BadgeCheck className='h-5 w-5 shrink-0 text-blue-700' aria-label='Demo clinic profile' />
            </h1>
            <p className='mt-1 text-sm text-slate-700'>
              {doctor.qualifications ? `${doctor.qualifications} · ` : ''}
              {doctor.speciality}
            </p>

            <div className='mt-4 flex flex-wrap items-center gap-2 text-xs'>
              <span className='rounded-full bg-slate-100 border border-slate-300/80 px-2.5 py-1 font-medium text-slate-800 tabular-nums'>
                {doctor.experienceYears ?? 0}{' '}
                {doctor.experienceYears === 1 ? 'Year' : 'Years'} experience
              </span>
              {cityState && (
                <span className='inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-300/80 px-2.5 py-1 font-medium text-slate-800'>
                  <MapPin className='h-3 w-3' aria-hidden='true' />
                  {cityState}
                </span>
              )}
            </div>

            <div className='mt-5 border-t border-slate-200 pt-4'>
              <p className='text-xs font-semibold uppercase tracking-wider text-slate-600'>About</p>
              <p className='mt-1.5 text-sm leading-relaxed text-slate-700'>{doctor.about}</p>
            </div>

            <div className='mt-5 flex items-center justify-between rounded-xl border border-slate-300/80 bg-slate-100 px-4 py-3'>
              <span className='text-sm font-medium text-slate-700'>Consultation fee</span>
              <span className='text-lg font-bold text-slate-900 tabular-nums'>
                {formatMoneyMinor(doctor.consultationFeeMinor, doctor.currency)}
              </span>
            </div>
          </div>
        </aside>

        {/* Booking Panel */}
        <section
          aria-label='Booking slots'
          className='lg:col-span-7 lg:sticky lg:top-24 rounded-xl border border-slate-300/80 bg-white p-6 shadow-sm'
        >
          <div className='flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4'>
            <div>
              <h2 className='flex items-center gap-2 text-lg font-bold text-slate-900'>
                <CalendarDays className='h-5 w-5 text-blue-700' aria-hidden='true' />
                Select a time slot
              </h2>
              <p className='mt-1 inline-flex items-center gap-1.5 text-xs text-slate-600'>
                <Globe className='h-3.5 w-3.5' aria-hidden='true' />
                Times shown in <span className='font-semibold text-slate-900'>{activeTimeZone}</span>
              </p>
            </div>

            <button
              type='button'
              onClick={refreshSlotsOnly}
              disabled={slotsLoading}
              className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${slotsLoading ? 'animate-spin' : ''}`}
                aria-hidden='true'
              />
              {slotsLoading ? 'Refreshing...' : 'Refresh slots'}
            </button>
          </div>

          {!doctor.acceptingBookings && (
            <div className='mt-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950'>
              <AlertCircle className='h-4 w-4 shrink-0 text-amber-700 mt-0.5' aria-hidden='true' />
              <p>This doctor is not currently accepting new bookings.</p>
            </div>
          )}

          {slotsError && (
            <div
              role='alert'
              className='mt-4 flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900'
            >
              <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
              <p>{slotsError}</p>
            </div>
          )}

          {bookingError && (
            <div
              role='alert'
              className='mt-4 flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900'
            >
              <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
              <p>
                {bookingError.message}
                {bookingError.requestId ? (
                  <span className='block mt-0.5 text-rose-800 tabular-nums'>
                    Reference ID: {bookingError.requestId}
                  </span>
                ) : null}
              </p>
            </div>
          )}

          {slotsLoading ? (
            <div className='mt-5 space-y-4 animate-pulse'>
              <div className='flex gap-2.5 overflow-hidden'>
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div key={idx} className='h-16 w-16 shrink-0 rounded-xl bg-slate-100' />
                ))}
              </div>
              <div className='grid grid-cols-2 sm:grid-cols-4 gap-2.5'>
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div key={idx} className='h-10 rounded-xl bg-slate-100' />
                ))}
              </div>
            </div>
          ) : groupedDays.length === 0 ? (
            <div className='mt-5 rounded-xl border border-slate-300/80 bg-slate-100 px-5 py-8 text-center'>
              <p className='text-sm font-semibold text-slate-900'>No open slots available</p>
              <p className='mt-1 text-xs text-slate-600'>
                There are no open appointment windows in the next 7 days.
              </p>
            </div>
          ) : (
            <>
              <div className='mt-5'>
                <p className='mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600'>
                  1. Choose a date
                </p>
                <div className='flex gap-2.5 overflow-x-auto pb-1 no-scrollbar'>
                  {groupedDays.map((group) => {
                    const isSelectedDay = group.dayKey === selectedDayKey
                    return (
                      <button
                        type='button'
                        key={group.dayKey}
                        aria-pressed={isSelectedDay}
                        onClick={() => {
                          setSelectedDayKey(group.dayKey)
                          setSelectedSlot(null)
                          setBookingError(null)
                        }}
                        className={`shrink-0 rounded-xl border px-4 py-3 min-w-[74px] text-center transition cursor-pointer ${FOCUS_RING} ${
                          isSelectedDay
                            ? 'border-blue-700 bg-blue-700 text-white shadow-sm'
                            : 'border-slate-300/80 bg-white text-slate-900 hover:border-blue-500'
                        }`}
                      >
                        <span className={`block text-[11px] font-semibold ${isSelectedDay ? 'text-slate-300' : 'text-slate-600'}`}>
                          {group.label.weekday}
                        </span>
                        <span className='mt-0.5 block text-lg font-bold tabular-nums leading-tight'>
                          {group.label.dayNum}
                        </span>
                        <span className={`block text-[11px] ${isSelectedDay ? 'text-slate-300' : 'text-slate-600'}`}>
                          {group.label.monthShort}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className='mt-6'>
                <p className='mb-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600'>
                  2. Pick an open time
                </p>
                <div className='grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5'>
                  {activeDaySlots.map((slot) => {
                    const isChosen = selectedSlot?.startAt === slot.startAt
                    return (
                      <button
                        type='button'
                        key={slot.slotId || slot.startAt}
                        aria-pressed={isChosen}
                        disabled={!doctor.acceptingBookings}
                        onClick={() => handleSelectSlot(slot)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm tabular-nums transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING} ${
                          isChosen
                            ? 'border-blue-700 bg-blue-700 text-white font-semibold shadow-sm'
                            : 'border-slate-300/80 bg-white text-slate-900 font-medium hover:border-blue-500'
                        }`}
                      >
                        <Clock className='h-3.5 w-3.5 opacity-80' aria-hidden='true' />
                        {formatTimeLabel(slot.startAt, slot.timezone || activeTimeZone)}
                      </button>
                    )
                  })}
                </div>
              </div>
            </>
          )}

          {/* Selected slot summary & primary CTA */}
          <div className='mt-6 rounded-xl border border-slate-300/80 bg-slate-100 p-4'>
            {selectedSlot && selectedDayObj ? (
              <div className='flex flex-wrap items-center justify-between gap-2 text-sm mb-3'>
                <div>
                  <p className='text-xs font-medium text-slate-600'>Selected slot</p>
                  <p className='font-bold text-slate-900 tabular-nums'>
                    {selectedDayObj.label.weekday}, {selectedDayObj.label.dayNum}{' '}
                    {selectedDayObj.label.monthShort} ·{' '}
                    {formatTimeLabel(selectedSlot.startAt, selectedSlot.timezone || activeTimeZone)}
                  </p>
                </div>
                <p className='text-base font-bold text-slate-900 tabular-nums'>
                  {formatMoneyMinor(doctor.consultationFeeMinor, doctor.currency)}
                </p>
              </div>
            ) : (
              <p className='mb-3 text-xs font-medium text-slate-700'>
                Choose an open date and time above to hold it atomically for payment.
              </p>
            )}

            <button
              type='button'
              onClick={handleBookAppointment}
              disabled={!selectedSlot || bookingLoading || !doctor.acceptingBookings}
              className={`w-full rounded-xl bg-blue-700 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50 transition cursor-pointer ${FOCUS_RING}`}
            >
              {bookingLoading ? 'Holding slot...' : 'Hold slot'}
            </button>

            <p className='mt-2.5 flex items-center justify-center gap-1.5 text-[11px] font-medium text-slate-600'>
              <ShieldCheck className='h-3.5 w-3.5 text-blue-700 shrink-0' aria-hidden='true' />
              Server-verified UTC slot reservation with idempotent retry safety.
            </p>
          </div>

          {doctor.acceptingBookings && (
            <div className='mt-5 rounded-xl border border-slate-300/80 bg-white p-4'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <ListChecks className='h-4 w-4 text-blue-700 shrink-0' aria-hidden='true' />
                  <p className='text-sm font-bold text-slate-900'>
                    {groupedDays.length === 0 ? 'Join waitlist for a date' : 'Need a fully booked date?'}
                  </p>
                </div>
                {groupedDays.length > 0 && (
                  <button
                    type='button'
                    onClick={() => setWaitlistOpen((prev) => !prev)}
                    aria-expanded={waitlistOpen}
                    className={`text-xs font-semibold text-blue-700 hover:underline cursor-pointer rounded ${FOCUS_RING}`}
                  >
                    {waitlistOpen ? 'Hide waitlist' : 'Join waitlist'}
                  </button>
                )}
              </div>

              {(groupedDays.length === 0 || waitlistOpen) && (
                <div className='mt-3 space-y-3'>
                  <p className='text-xs text-slate-600'>
                    Pick any date within the next 60 days (in{' '}
                    <strong className='text-slate-800'>{activeTimeZone}</strong>). If no open slots
                    exist on that date, you can join the FIFO waitlist.
                  </p>

                  <div className='flex flex-col sm:flex-row sm:items-end gap-3'>
                    <div className='flex-1'>
                      <label htmlFor='waitlist-date' className='block text-xs font-semibold text-slate-800'>
                        Date ({activeTimeZone})
                      </label>
                      <input
                        id='waitlist-date'
                        type='date'
                        min={minWaitlistDate}
                        max={maxWaitlistDate}
                        value={waitlistDate}
                        onChange={(e) => setWaitlistDate(e.target.value)}
                        className={`mt-1 w-full rounded-xl border border-slate-300/80 bg-white px-3 py-2 text-sm text-slate-900 tabular-nums ${FOCUS_RING}`}
                      />
                    </div>

                    {!waitlistChecking && !waitlistDateHasOpen && (
                      <button
                        type='button'
                        onClick={handleJoinWaitlist}
                        disabled={waitlistJoining || !waitlistDate}
                        className={`rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        {waitlistJoining ? 'Joining...' : 'Join waitlist for this date'}
                      </button>
                    )}
                  </div>

                  {waitlistChecking ? (
                    <p className='text-xs text-slate-600'>Checking open slots for {waitlistDate}...</p>
                  ) : waitlistDateHasOpen ? (
                    <p className='rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-900'>
                      Open slots exist on {waitlistDate}. Please select and book a slot directly above.
                    </p>
                  ) : (
                    <p className='rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950'>
                      All slots are currently booked on {waitlistDate}. Join the waitlist to receive a
                      time-limited offer if one opens.
                    </p>
                  )}

                  {waitlistSuccess && (
                    <div
                      role='status'
                      className='flex flex-wrap items-start justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-950'
                    >
                      <div className='flex items-start gap-2'>
                        <CheckCircle2 className='h-4 w-4 shrink-0 text-blue-700 mt-0.5' aria-hidden='true' />
                        <p>
                          You&apos;re on the waitlist for <strong>{waitlistSuccess.dateKey}</strong>. If a
                          slot opens, you&apos;ll get an in-app notification (and email when clinic SMTP
                          is configured) with a limited window to claim and pay.
                        </p>
                      </div>
                      <Link
                        to='/waitlist'
                        className={`font-semibold text-blue-700 underline rounded ${FOCUS_RING}`}
                      >
                        View my waitlist
                      </Link>
                    </div>
                  )}

                  {waitlistError && (
                    <div
                      role='alert'
                      className='flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs text-rose-900'
                    >
                      <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
                      <p>
                        {waitlistError.message}
                        {waitlistError.requestId ? ` (Ref: ${waitlistError.requestId})` : ''}
                      </p>
                    </div>
                  )}

                  {token && !waitlistSuccess && (
                    <p className='text-[11px] text-slate-600'>
                      Already waiting?{' '}
                      <Link to='/waitlist' className='font-semibold text-blue-700 hover:underline'>
                        View my waitlist
                      </Link>
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <RelatedDoctors docId={docId} speciality={doctor.speciality} />
    </div>
  )
}

export default Appointment
