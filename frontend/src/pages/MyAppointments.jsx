import { useCallback, useContext, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  AlertCircle,
  Bell,
  Calendar,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FileText,
  Info,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react'
import { AppContext, extractApiError, formatMoneyMinor } from '../context/AppContext'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const STATUS_BADGE_MAP = {
  HELD: 'bg-amber-50 text-amber-950 border-amber-300',
  CONFIRMED: 'bg-blue-50 text-blue-950 border-blue-300',
  COMPLETED: 'bg-slate-100 text-slate-800 border-slate-300',
  CANCELLED: 'bg-rose-50 text-rose-900 border-rose-300',
  NO_SHOW: 'bg-rose-50 text-rose-900 border-rose-300',
}

const STATUS_DOT_MAP = {
  HELD: 'bg-amber-700',
  CONFIRMED: 'bg-blue-600',
  COMPLETED: 'bg-slate-500',
  CANCELLED: 'bg-rose-700',
  NO_SHOW: 'bg-rose-700',
}

const PAYMENT_BADGE_MAP = {
  NOT_REQUIRED: 'bg-slate-100 text-slate-800 border-slate-300/80',
  PENDING: 'bg-amber-50 text-amber-950 border-amber-300',
  PAID: 'bg-blue-50 text-blue-950 border-blue-300',
  REFUND_PENDING: 'bg-amber-50 text-amber-950 border-amber-300',
  REFUNDED: 'bg-slate-100 text-slate-800 border-slate-300/80',
}

const STATUS_LABELS = {
  HELD: 'Held',
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'No-Show',
}

function makeIdempotencyKey(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function formatDateTimeRange(startAt, endAt, timeZone) {
  const tz = timeZone || 'Asia/Kolkata'
  const dateLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(startAt))
  const startLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(startAt))
  const endLabel = new Intl.DateTimeFormat('en-IN', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(endAt))
  return `${dateLabel} · ${startLabel} – ${endLabel} (${tz})`
}

function LifecycleSteps({ status }) {
  if (status === 'CANCELLED' || status === 'NO_SHOW') {
    return (
      <div className='inline-flex items-center gap-1.5 text-xs text-slate-600'>
        <span className='h-1.5 w-1.5 rounded-full bg-rose-700' aria-hidden='true' />
        <span>Held</span>
        <span aria-hidden='true'>→</span>
        <span className='font-semibold text-slate-900'>
          {status === 'CANCELLED' ? 'Cancelled' : 'No-Show'}
        </span>
      </div>
    )
  }

  const steps = ['HELD', 'CONFIRMED', 'COMPLETED']
  const currentIdx = Math.max(0, steps.indexOf(status))

  return (
    <div className='flex flex-wrap items-center gap-2 text-xs' aria-label='Appointment lifecycle'>
      {steps.map((step, idx) => {
        const isDone = idx < currentIdx
        const isCurrent = idx === currentIdx
        return (
          <div key={step} className='flex items-center gap-2'>
            <span
              className={`inline-flex items-center gap-1.5 ${
                isCurrent
                  ? 'font-bold text-slate-900'
                  : isDone
                    ? 'font-semibold text-slate-700'
                    : 'font-medium text-slate-600'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  isCurrent
                    ? 'bg-blue-700 ring-2 ring-blue-200'
                    : isDone
                      ? 'bg-slate-500'
                      : 'bg-slate-300'
                }`}
                aria-hidden='true'
              />
              {STATUS_LABELS[step]}
            </span>
            {idx < steps.length - 1 && (
              <span
                className={`h-px w-5 ${idx < currentIdx ? 'bg-blue-700' : 'bg-slate-300'}`}
                aria-hidden='true'
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

const MyAppointments = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const loginRedirectUrl = `/login?mode=signin&next=${encodeURIComponent(`${location.pathname}${location.search}`)}`
  const {
    apiClient,
    backendUrl,
    configError,
    token,
    formatMoneyMinor: fmtMoney,
    notifications,
    unreadCount,
    notificationsLoading,
    loadNotifications,
    markNotificationRead,
  } = useContext(AppContext)

  const formatMoney = fmtMoney || formatMoneyMinor

  const [appointments, setAppointments] = useState([])
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [showNotifications, setShowNotifications] = useState(false)
  const [infoBanner, setInfoBanner] = useState('')

  const [payingId, setPayingId] = useState('')
  const [verifyingId, setVerifyingId] = useState('')

  const [cancelTargetId, setCancelTargetId] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  const [cancellingId, setCancellingId] = useState('')

  const [rescheduleAppt, setRescheduleAppt] = useState(null)
  const [rescheduleSlots, setRescheduleSlots] = useState([])
  const [rescheduleSlotsLoading, setRescheduleSlotsLoading] = useState(false)
  const [rescheduleTargetStart, setRescheduleTargetStart] = useState('')
  const [reschedulingId, setReschedulingId] = useState('')

  const [rxModal, setRxModal] = useState({ open: false, loading: false, error: '', data: null, doctorName: '' })

  const loadAppointments = useCallback(async () => {
    if (!backendUrl || !token) return
    setLoading(true)
    setErrorMsg('')
    try {
      const { data } = await apiClient.get('/api/v1/appointments/mine', {
        params: { page: 1, limit: 20 },
      })
      const items = Array.isArray(data?.data?.items) ? data.data.items : []
      setAppointments(items)
    } catch (err) {
      const parsed = extractApiError(err)
      if (parsed.status === 401) {
        navigate(loginRedirectUrl, { replace: true })
        return
      }
      setErrorMsg(parsed.requestId ? `${parsed.message} (Ref: ${parsed.requestId})` : parsed.message)
      toast.error(parsed.message)
    } finally {
      setLoading(false)
    }
  }, [apiClient, backendUrl, loginRedirectUrl, navigate, token])

  useEffect(() => {
    if (!configError && !token) {
      navigate(loginRedirectUrl, { replace: true })
    }
  }, [configError, token, loginRedirectUrl, navigate])

  useEffect(() => {
    if (!rxModal.open) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setRxModal({ open: false, loading: false, error: '', data: null, doctorName: '' })
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [rxModal.open])

  useEffect(() => {
    if (!token) {
      setAppointments([])
      return
    }
    loadAppointments()
    loadNotifications()
  }, [token, loadAppointments, loadNotifications])

  const handleRefreshAll = async () => {
    await Promise.all([loadAppointments(), loadNotifications()])
  }

  const handlePayOnline = async (appt) => {
    if (payingId) return
    setPayingId(appt.id)
    setInfoBanner('')

    try {
      const { data } = await apiClient.post('/api/v1/payments/orders', {
        appointmentId: appt.id,
      })

      const order = data?.data?.order
      const keyId = data?.data?.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID

      if (!order?.id || !keyId) {
        toast.error('Payment configuration is incomplete. Please contact support.')
        return
      }

      if (typeof window === 'undefined' || typeof window.Razorpay !== 'function') {
        toast.error('Razorpay Checkout script is unavailable. Please refresh and try again.')
        return
      }

      const options = {
        key: keyId,
        amount: order.amountMinor,
        currency: order.currency,
        name: 'slotCare Demo Clinic',
        description: `Appointment with ${appt.snapshots?.doctorName || 'Doctor'}`,
        order_id: order.id,
        handler: async (response) => {
          if (verifyingId === appt.id) return
          setVerifyingId(appt.id)
          try {
            const verifyRes = await apiClient.post('/api/v1/payments/razorpay/verify', {
              razorpay_order_id: response?.razorpay_order_id || order.id,
              razorpay_payment_id: response?.razorpay_payment_id || '',
              razorpay_signature: response?.razorpay_signature || '',
            })
            const verifyData = verifyRes?.data?.data ?? {}

            if (verifyRes.status === 202 || verifyData.status === 'pending_capture') {
              const message = 'Payment authorized — awaiting final confirmation.'
              setInfoBanner(message)
              toast.info(message)
            } else if (verifyData.status === 'late_payment_refund_pending') {
              const message =
                'Payment received after hold expired. A refund review has been queued.'
              setInfoBanner(message)
              toast.warn(message)
            } else if (verifyData.status === 'confirmed' || verifyData.appointmentConfirmed) {
              const message = 'Payment confirmed! Your appointment is booked.'
              setInfoBanner(message)
              toast.success(message)
            } else {
              const message =
                'Payment submitted — awaiting server verification. Click Refresh Status in a moment.'
              setInfoBanner(message)
              toast.info(message)
            }
          } catch (verifyErr) {
            const parsed = extractApiError(verifyErr)
            const refSuffix = parsed.requestId ? ` (Ref: ${parsed.requestId})` : ''
            const message = `Payment submitted — awaiting server verification. Click Refresh Status in a moment.${refSuffix}`
            setInfoBanner(message)
            toast.info(message)
          } finally {
            setVerifyingId('')
            await handleRefreshAll()
          }
        },
        modal: {
          ondismiss: () => {
            toast.info('Checkout closed. If you completed payment, click Refresh Status in a moment.')
          },
        },
      }

      const rzp = new window.Razorpay(options)
      rzp.on('payment.failed', () => {
        toast.error('Payment attempt failed. You may retry while your hold is active.')
      })
      rzp.open()
    } catch (err) {
      const parsed = extractApiError(err)
      toast.error(parsed.requestId ? `${parsed.message} (Ref: ${parsed.requestId})` : parsed.message)
      if (parsed.status === 409) {
        await loadAppointments()
      }
    } finally {
      setPayingId('')
    }
  }

  const handleConfirmCancel = async (appt) => {
    if (cancellingId) return
    setCancellingId(appt.id)
    try {
      await apiClient.post(
        `/api/v1/appointments/${appt.id}/cancel`,
        { reason: cancelReason.trim() },
        { headers: { 'Idempotency-Key': makeIdempotencyKey('cancel') } },
      )
      toast.success('Appointment cancelled.')
      setCancelTargetId('')
      setCancelReason('')
      await handleRefreshAll()
    } catch (err) {
      const parsed = extractApiError(err)
      const text = parsed.requestId ? `${parsed.message} (Ref: ${parsed.requestId})` : parsed.message
      toast.error(text)
      if (parsed.status === 409) {
        await loadAppointments()
      }
    } finally {
      setCancellingId('')
    }
  }

  const fetchRescheduleSlots = useCallback(
    async (doctorId) => {
      setRescheduleSlotsLoading(true)
      try {
        const now = new Date()
        const { data } = await apiClient.get(`/api/v1/doctors/${doctorId}/slots`, {
          params: {
            from: now.toISOString(),
            to: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
          },
        })
        setRescheduleSlots(Array.isArray(data?.data?.slots) ? data.data.slots : [])
      } catch (err) {
        const parsed = extractApiError(err)
        toast.error(parsed.message)
        setRescheduleSlots([])
      } finally {
        setRescheduleSlotsLoading(false)
      }
    },
    [apiClient],
  )

  const handleOpenReschedule = async (appt) => {
    setRescheduleAppt(appt)
    setRescheduleTargetStart('')
    setCancelTargetId('')
    await fetchRescheduleSlots(appt.doctorId)
  }

  const handleConfirmReschedule = async () => {
    if (!rescheduleAppt || !rescheduleTargetStart || reschedulingId) return
    setReschedulingId(rescheduleAppt.id)
    try {
      await apiClient.post(
        `/api/v1/appointments/${rescheduleAppt.id}/reschedule`,
        { targetStartAt: rescheduleTargetStart },
        { headers: { 'Idempotency-Key': makeIdempotencyKey('resched') } },
      )
      toast.success('Appointment rescheduled.')
      setRescheduleAppt(null)
      setRescheduleTargetStart('')
      setRescheduleSlots([])
      await handleRefreshAll()
    } catch (err) {
      const parsed = extractApiError(err)
      if (parsed.status === 409 && parsed.code === 'SLOT_UNAVAILABLE') {
        toast.error('Selected slot is no longer available. Your original appointment is unchanged.')
        setRescheduleTargetStart('')
        await fetchRescheduleSlots(rescheduleAppt.doctorId)
      } else {
        toast.error(parsed.requestId ? `${parsed.message} (Ref: ${parsed.requestId})` : parsed.message)
      }
    } finally {
      setReschedulingId('')
    }
  }

  const handleViewPrescription = async (appt) => {
    setRxModal({
      open: true,
      loading: true,
      error: '',
      data: null,
      doctorName: appt.snapshots?.doctorName || 'Doctor',
    })

    try {
      const { data } = await apiClient.get(`/api/v1/clinic/appointments/${appt.id}/prescription`)
      setRxModal((prev) => ({
        ...prev,
        loading: false,
        data: data?.data?.prescription ?? null,
      }))
    } catch (err) {
      const parsed = extractApiError(err)
      setRxModal((prev) => ({
        ...prev,
        loading: false,
        error:
          parsed.status === 404
            ? 'No prescription has been issued for this visit yet.'
            : parsed.requestId
              ? `${parsed.message} (Ref: ${parsed.requestId})`
              : parsed.message,
      }))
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

  if (!token) {
    return null
  }

  return (
    <div className='py-8 sm:py-10'>
      <div className='flex flex-wrap items-end justify-between gap-4 border-b border-slate-300/80 pb-6'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Patient dashboard
          </p>
          <h1 className='mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            My Appointments
          </h1>
          <p className='mt-1 text-xs sm:text-sm text-slate-600'>
            Demo cancellation &amp; reschedule window: at least 120 minutes before appointment start.
          </p>
        </div>

        <div className='flex flex-wrap items-center gap-2.5'>
          <button
            type='button'
            aria-expanded={showNotifications}
            onClick={() => setShowNotifications((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
              showNotifications
                ? 'border-blue-700 bg-blue-700 text-white'
                : 'border-slate-300/80 bg-white text-slate-900 hover:bg-slate-50'
            }`}
          >
            <Bell className='h-3.5 w-3.5' aria-hidden='true' />
            Notifications
            {unreadCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  showNotifications ? 'bg-white text-slate-900' : 'bg-blue-700 text-white'
                }`}
              >
                {unreadCount}
              </span>
            )}
          </button>

          <button
            type='button'
            onClick={handleRefreshAll}
            disabled={loading}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden='true' />
            {loading ? 'Refreshing...' : 'Refresh Status'}
          </button>
        </div>
      </div>

      {infoBanner && (
        <div
          role='status'
          className='mt-5 flex items-center gap-2.5 rounded-xl border border-slate-300/80 bg-white px-4 py-3 text-sm font-medium text-slate-900 shadow-sm'
        >
          <Info className='h-4 w-4 shrink-0 text-blue-700' aria-hidden='true' />
          <p>{infoBanner}</p>
        </div>
      )}

      {showNotifications && (
        <section
          className='mt-5 rounded-xl border border-slate-300/80 bg-white p-5 shadow-sm'
          aria-label='Notifications'
        >
          <div className='flex items-center justify-between pb-3 mb-3 border-b border-slate-200'>
            <p className='text-sm font-bold text-slate-900'>Recent Notifications</p>
            <button
              type='button'
              onClick={loadNotifications}
              disabled={notificationsLoading}
              className={`text-xs font-semibold text-slate-900 hover:underline disabled:opacity-60 cursor-pointer rounded ${FOCUS_RING}`}
            >
              {notificationsLoading ? 'Loading...' : 'Refresh'}
            </button>
          </div>
          {notifications.length === 0 ? (
            <p className='text-sm text-slate-600'>No notifications yet.</p>
          ) : (
            <ul className='space-y-2.5'>
              {notifications.map((note) => {
                const isUnread = note.deliveryStatus !== 'READ' && !note.readAt
                return (
                  <li
                    key={note.id}
                    className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3.5 text-xs ${
                      isUnread
                        ? 'border-blue-300 bg-blue-50/40'
                        : 'border-slate-200 bg-slate-100 text-slate-600'
                    }`}
                  >
                    <div>
                      <p className={`font-semibold ${isUnread ? 'text-slate-900' : 'text-slate-800'}`}>
                        {note.title}
                      </p>
                      <p className='mt-0.5 text-slate-700'>{note.body}</p>
                    </div>
                    {isUnread && (
                      <button
                        type='button'
                        onClick={() => markNotificationRead(note.id)}
                        className={`inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-900 hover:bg-slate-100 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        <CheckCircle2 className='h-3 w-3' aria-hidden='true' />
                        Mark as read
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {errorMsg && (
        <div
          role='alert'
          className='mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900'
        >
          <div className='flex items-center gap-2.5'>
            <AlertCircle className='h-4 w-4 shrink-0 text-rose-800' aria-hidden='true' />
            <p>{errorMsg}</p>
          </div>
          <button
            type='button'
            onClick={loadAppointments}
            className={`rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 cursor-pointer ${FOCUS_RING}`}
          >
            Retry
          </button>
        </div>
      )}

      {loading && appointments.length === 0 ? (
        <div className='mt-6 space-y-4 animate-pulse'>
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className='rounded-xl border border-slate-300/80 bg-white p-5 space-y-3'>
              <div className='h-5 w-48 rounded bg-slate-100' />
              <div className='h-4 w-64 rounded bg-slate-100' />
              <div className='flex gap-2'>
                <div className='h-5 w-24 rounded-full bg-slate-100' />
                <div className='h-5 w-28 rounded-full bg-slate-100' />
              </div>
            </div>
          ))}
        </div>
      ) : appointments.length === 0 && !errorMsg ? (
        <div className='mt-6 rounded-xl border border-slate-300/80 bg-white p-12 text-center shadow-sm'>
          <Calendar className='mx-auto h-10 w-10 text-slate-600' aria-hidden='true' />
          <p className='mt-3 text-base font-bold text-slate-900'>No appointments yet</p>
          <p className='mt-1 text-sm text-slate-600'>
            Pick a specialist and hold a live UTC slot to get started.
          </p>
          <button
            type='button'
            onClick={() => navigate('/doctors')}
            className={`mt-5 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 transition cursor-pointer ${FOCUS_RING}`}
          >
            Find a doctor
          </button>
        </div>
      ) : (
        <div className='mt-6 space-y-4'>
          {appointments.map((appt) => {
            const statusClass = STATUS_BADGE_MAP[appt.status] || 'bg-slate-100 text-slate-800 border-slate-300/80'
            const statusDot = STATUS_DOT_MAP[appt.status] || 'bg-slate-500'
            const payClass = PAYMENT_BADGE_MAP[appt.paymentStatus] || 'bg-slate-100 text-slate-800 border-slate-300/80'
            const canPay = appt.status === 'HELD' && appt.paymentStatus === 'PENDING' && appt.feeMinor > 0
            const canCancel = appt.status === 'HELD' || appt.status === 'CONFIRMED'
            const canReschedule = appt.status === 'CONFIRMED'
            const canViewRx = appt.status === 'COMPLETED'

            return (
              <article
                key={appt.id}
                className='rounded-xl border border-slate-300/80 bg-white p-5 sm:p-6 shadow-sm transition hover:border-blue-400'
              >
                <div className='flex flex-col sm:flex-row sm:items-start sm:justify-between gap-5'>
                  <div className='space-y-2.5 min-w-0'>
                    <div>
                      <h2 className='text-lg font-bold text-slate-900'>
                        {appt.snapshots?.doctorName || 'Doctor'}
                      </h2>
                      {appt.snapshots?.doctorSpeciality && (
                        <p className='text-sm text-slate-700'>{appt.snapshots.doctorSpeciality}</p>
                      )}
                    </div>

                    <div className='flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-700 tabular-nums'>
                      <span>{formatDateTimeRange(appt.startAt, appt.endAt, appt.timezone)}</span>
                      <span className='font-bold text-slate-900'>
                        {formatMoney(appt.feeMinor, appt.currency)}
                      </span>
                    </div>

                    <div className='flex flex-wrap gap-2 pt-0.5'>
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusClass}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} aria-hidden='true' />
                        {STATUS_LABELS[appt.status] || appt.status}
                      </span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${payClass}`}>
                        Payment: {appt.paymentStatus.replace('_', ' ')}
                      </span>
                    </div>

                    <div className='pt-1'>
                      <LifecycleSteps status={appt.status} />
                    </div>

                    {appt.cancellation && (
                      <p className='flex items-start gap-1.5 text-xs font-medium text-rose-900 pt-1'>
                        <XCircle className='h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-800' aria-hidden='true' />
                        <span>
                          Cancelled by {appt.cancellation.cancelledByRole}
                          {appt.cancellation.reason ? ` — ${appt.cancellation.reason}` : ''}
                        </span>
                      </p>
                    )}

                    {appt.noShowReason && (
                      <p className='text-xs font-medium text-slate-700 pt-1'>No-show reason: {appt.noShowReason}</p>
                    )}
                  </div>

                  <div className='flex flex-col gap-2 sm:min-w-44 shrink-0'>
                    {canPay && (
                      <button
                        type='button'
                        disabled={payingId === appt.id || verifyingId === appt.id}
                        onClick={() => handlePayOnline(appt)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        <CreditCard className='h-3.5 w-3.5' aria-hidden='true' />
                        {verifyingId === appt.id
                          ? 'Verifying Payment...'
                          : payingId === appt.id
                            ? 'Opening Checkout...'
                            : 'Pay Online'}
                      </button>
                    )}

                    {canReschedule && (
                      <button
                        type='button'
                        onClick={() => handleOpenReschedule(appt)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 hover:border-blue-500 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        <CalendarClock className='h-3.5 w-3.5' aria-hidden='true' />
                        Reschedule
                      </button>
                    )}

                    {canCancel && (
                      <button
                        type='button'
                        onClick={() => {
                          setRescheduleAppt(null)
                          setCancelTargetId(cancelTargetId === appt.id ? '' : appt.id)
                          setCancelReason('')
                        }}
                        className='inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-900 hover:bg-rose-800 hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2'
                      >
                        Cancel
                      </button>
                    )}

                    {canViewRx && (
                      <button
                        type='button'
                        onClick={() => handleViewPrescription(appt)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-900 hover:bg-blue-100 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        <FileText className='h-3.5 w-3.5' aria-hidden='true' />
                        View Prescription
                      </button>
                    )}
                  </div>
                </div>

                {cancelTargetId === appt.id && (
                  <div className='mt-4 rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs'>
                    <label htmlFor={`cancel-reason-${appt.id}`} className='font-semibold text-rose-950'>
                      Optional cancellation reason
                    </label>
                    <input
                      id={`cancel-reason-${appt.id}`}
                      type='text'
                      maxLength={300}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder='Reason (optional)'
                      className={`mt-1.5 w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-600 ${FOCUS_RING}`}
                    />
                    <div className='mt-3 flex flex-wrap gap-2'>
                      <button
                        type='button'
                        disabled={cancellingId === appt.id}
                        onClick={() => handleConfirmCancel(appt)}
                        className='rounded-lg bg-rose-800 px-3.5 py-2 font-semibold text-white hover:bg-rose-900 disabled:opacity-60 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2'
                      >
                        {cancellingId === appt.id ? 'Cancelling...' : 'Confirm Cancel'}
                      </button>
                      <button
                        type='button'
                        onClick={() => {
                          setCancelTargetId('')
                          setCancelReason('')
                        }}
                        className={`rounded-lg border border-slate-300/80 bg-white px-3.5 py-2 font-semibold text-slate-900 hover:bg-slate-100 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        Keep Appointment
                      </button>
                    </div>
                  </div>
                )}

                {rescheduleAppt?.id === appt.id && (
                  <div className='mt-4 rounded-xl border border-slate-300/80 bg-slate-100 p-4 text-xs'>
                    <div className='flex items-center justify-between gap-2'>
                      <p className='font-semibold text-slate-900'>
                        Choose a new slot ({appt.timezone || 'Asia/Kolkata'})
                      </p>
                      <button
                        type='button'
                        onClick={() => {
                          setRescheduleAppt(null)
                          setRescheduleTargetStart('')
                          setRescheduleSlots([])
                        }}
                        className={`inline-flex items-center gap-1 font-semibold text-slate-800 hover:text-slate-900 cursor-pointer rounded ${FOCUS_RING}`}
                      >
                        <X className='h-3.5 w-3.5' aria-hidden='true' />
                        Close
                      </button>
                    </div>

                    {rescheduleSlotsLoading ? (
                      <p className='mt-3 text-slate-700'>Loading available slots...</p>
                    ) : rescheduleSlots.length === 0 ? (
                      <p className='mt-3 text-slate-700'>No alternate slots available in the next 7 days.</p>
                    ) : (
                      <div className='mt-3 flex flex-wrap gap-2'>
                        {rescheduleSlots
                          .filter((slot) => slot.startAt !== appt.startAt)
                          .slice(0, 24)
                          .map((slot) => {
                            const selected = rescheduleTargetStart === slot.startAt
                            const label = formatDateTimeRange(slot.startAt, slot.endAt, slot.timezone || appt.timezone)
                            return (
                              <button
                                key={slot.slotId || slot.startAt}
                                type='button'
                                aria-pressed={selected}
                                onClick={() => setRescheduleTargetStart(slot.startAt)}
                                className={`rounded-lg border px-2.5 py-1.5 tabular-nums transition cursor-pointer ${FOCUS_RING} ${
                                  selected
                                    ? 'border-blue-700 bg-blue-700 text-white font-semibold'
                                    : 'border-slate-300/80 bg-white text-slate-900 font-medium hover:border-blue-500'
                                }`}
                              >
                                {label}
                              </button>
                            )
                          })}
                      </div>
                    )}

                    <div className='mt-4 flex gap-2'>
                      <button
                        type='button'
                        disabled={!rescheduleTargetStart || reschedulingId === appt.id}
                        onClick={handleConfirmReschedule}
                        className={`rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        {reschedulingId === appt.id ? 'Rescheduling...' : 'Confirm Reschedule'}
                      </button>
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}

      {rxModal.open && (
        <div
          role='dialog'
          aria-modal='true'
          aria-label='Prescription Summary'
          className='fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4'
        >
          <div className='w-full max-w-lg rounded-2xl border border-slate-300/80 bg-white p-6 shadow-xl'>
            <div className='flex items-center justify-between border-b border-slate-200 pb-3'>
              <div className='flex items-center gap-2'>
                <FileText className='h-5 w-5 text-blue-700' aria-hidden='true' />
                <h2 className='text-base font-bold text-slate-900'>
                  Visit Summary — {rxModal.doctorName}
                </h2>
              </div>
              <button
                type='button'
                aria-label='Close prescription summary'
                onClick={() => setRxModal({ open: false, loading: false, error: '', data: null, doctorName: '' })}
                className={`rounded-lg p-1.5 text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition cursor-pointer ${FOCUS_RING}`}
              >
                <X className='h-4 w-4' aria-hidden='true' />
              </button>
            </div>

            {rxModal.loading ? (
              <p className='py-8 text-center text-sm text-slate-600'>Loading prescription...</p>
            ) : rxModal.error ? (
              <p className='py-8 text-center text-sm text-slate-700'>{rxModal.error}</p>
            ) : rxModal.data ? (
              <div className='mt-4 space-y-4 text-sm text-slate-800'>
                <p className='text-xs font-medium text-slate-600 tabular-nums'>
                  Revision {rxModal.data.revision} · Issued{' '}
                  {new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
                    new Date(rxModal.data.issuedAt),
                  )}
                </p>

                {rxModal.data.diagnosisFreeText && (
                  <div className='rounded-xl border border-slate-300/80 bg-slate-100 p-3.5'>
                    <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
                      Summary Note
                    </p>
                    <p className='mt-1 whitespace-pre-line text-slate-900'>{rxModal.data.diagnosisFreeText}</p>
                  </div>
                )}

                {rxModal.data.notes && (
                  <div>
                    <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
                      Doctor Notes
                    </p>
                    <p className='mt-1 whitespace-pre-line text-slate-800'>{rxModal.data.notes}</p>
                  </div>
                )}

                {Array.isArray(rxModal.data.medicines) && rxModal.data.medicines.length > 0 && (
                  <div>
                    <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
                      Medicines
                    </p>
                    <ul className='mt-2 space-y-2'>
                      {rxModal.data.medicines.map((med, idx) => (
                        <li
                          key={`${med.name}-${idx}`}
                          className='rounded-xl border border-slate-300/80 bg-white p-3 text-xs'
                        >
                          <p className='font-bold text-slate-900'>{med.name}</p>
                          <p className='mt-0.5 text-slate-700 tabular-nums'>
                            {med.dosage} · {med.frequency} · {med.duration}
                          </p>
                          {med.instructions && <p className='mt-0.5 text-slate-600'>{med.instructions}</p>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}

export default MyAppointments
