import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Info,
  ListChecks,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react'
import { AppContext, extractApiError, formatMoneyMinor, formatUtcDateTime } from '../context/AppContext'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'OFFERED', label: 'Offered' },
  { value: 'WAITING', label: 'Waiting' },
  { value: 'CLAIMED', label: 'Claimed' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'LEFT', label: 'Left' },
  { value: 'CANCELLED_DOCTOR_REMOVED', label: 'Doctor removed' },
]

const STATUS_LABELS = {
  WAITING: 'Waiting',
  OFFERED: 'Offered',
  CLAIMED: 'Claimed',
  LEFT: 'Left',
  EXPIRED: 'Expired',
  CANCELLED_DOCTOR_REMOVED: 'Doctor removed',
}

const STATUS_BADGES = {
  OFFERED: 'border-amber-300 bg-amber-50 text-amber-950',
  WAITING: 'border-blue-200 bg-blue-50 text-blue-900',
  CLAIMED: 'border-blue-300 bg-blue-50 text-blue-950',
  EXPIRED: 'border-slate-300 bg-slate-100 text-slate-700',
  LEFT: 'border-slate-300 bg-slate-100 text-slate-700',
  CANCELLED_DOCTOR_REMOVED: 'border-rose-300 bg-rose-50 text-rose-900',
}

const STATUS_DOTS = {
  OFFERED: 'bg-amber-700',
  WAITING: 'bg-blue-600',
  CLAIMED: 'bg-blue-700',
  EXPIRED: 'bg-slate-500',
  LEFT: 'bg-slate-500',
  CANCELLED_DOCTOR_REMOVED: 'bg-rose-700',
}

function generateIdempotencyKey(entryId) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `wl-${String(entryId).slice(-8)}-${crypto.randomUUID()}`
  }
  return `wl-${String(entryId).slice(-8)}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function formatCountdown(offerExpiresAt, nowMs) {
  if (!offerExpiresAt) return { label: '', expired: true }
  const targetMs = new Date(offerExpiresAt).getTime()
  if (Number.isNaN(targetMs)) return { label: '', expired: true }
  const remainingSec = Math.floor((targetMs - nowMs) / 1000)
  if (remainingSec <= 0) {
    return { label: 'Offer expired — refreshing...', expired: true }
  }
  const hours = Math.floor(remainingSec / 3600)
  const mins = Math.floor((remainingSec % 3600) / 60)
  const secs = remainingSec % 60
  const pad = (n) => String(n).padStart(2, '0')
  return {
    label: hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)} left` : `${pad(mins)}:${pad(secs)} left`,
    expired: false,
  }
}

const Waitlist = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const {
    token,
    configError,
    getMyWaitlist,
    leaveWaitlist,
    claimWaitlistOffer,
    loadNotifications,
  } = useContext(AppContext)

  const activeStatus = STATUS_FILTERS.some((f) => f.value === (searchParams.get('status') || ''))
    ? searchParams.get('status') || ''
    : ''
  const page = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1)
  const highlightedOfferId = (searchParams.get('offer') || '').trim()

  const [items, setItems] = useState([])
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 0 })
  const [loading, setLoading] = useState(false)
  const [errorInfo, setErrorInfo] = useState(null)
  const [infoBanner, setInfoBanner] = useState('')
  const [offerHiddenNotice, setOfferHiddenNotice] = useState(false)

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [claimingId, setClaimingId] = useState('')
  const [leavingId, setLeavingId] = useState('')
  const [confirmLeaveEntry, setConfirmLeaveEntry] = useState(null)

  const claimKeysRef = useRef({})
  const expiryRefreshedRef = useRef(new Set())
  const cardRefs = useRef({})
  const scrolledRef = useRef('')

  useEffect(() => {
    if (!configError && !token) {
      const target = `${location.pathname}${location.search}`
      navigate(`/login?mode=signin&next=${encodeURIComponent(target)}`, { replace: true })
    }
  }, [configError, token, location.pathname, location.search, navigate])

  const loadWaitlist = useCallback(async () => {
    if (!token) return
    setLoading(true)
    setErrorInfo(null)
    setOfferHiddenNotice(false)
    try {
      const res = await getMyWaitlist({ status: activeStatus || undefined, page, limit: 10 })
      const loadedItems = Array.isArray(res?.items) ? res.items : []
      setItems(loadedItems)
      setPagination(res?.pagination ?? { page, limit: 10, total: loadedItems.length, totalPages: 1 })
      if (
        highlightedOfferId &&
        (activeStatus || page > 1) &&
        !loadedItems.some((item) => item.id === highlightedOfferId)
      ) {
        setOfferHiddenNotice(true)
      }
    } catch (err) {
      const parsed = extractApiError(err)
      if (parsed.status === 401) {
        const target = `${location.pathname}${location.search}`
        navigate(`/login?mode=signin&next=${encodeURIComponent(target)}`, { replace: true })
        return
      }
      setErrorInfo(parsed)
    } finally {
      setLoading(false)
    }
  }, [token, getMyWaitlist, activeStatus, page, highlightedOfferId, location.pathname, location.search, navigate])

  useEffect(() => {
    loadWaitlist()
  }, [loadWaitlist])

  const hasActiveOffers = items.some((item) => item.status === 'OFFERED' && item.offerExpiresAt)

  useEffect(() => {
    if (!hasActiveOffers) return undefined
    const timer = setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [hasActiveOffers])

  useEffect(() => {
    if (!hasActiveOffers || loading) return
    let shouldRefresh = false
    for (const item of items) {
      if (item.status === 'OFFERED' && item.offerExpiresAt) {
        const expiresMs = new Date(item.offerExpiresAt).getTime()
        if (!Number.isNaN(expiresMs) && expiresMs <= nowMs && !expiryRefreshedRef.current.has(item.id)) {
          expiryRefreshedRef.current.add(item.id)
          shouldRefresh = true
        }
      }
    }
    if (shouldRefresh) {
      loadWaitlist()
      loadNotifications()
    }
  }, [hasActiveOffers, loading, items, nowMs, loadWaitlist, loadNotifications])

  useEffect(() => {
    if (!highlightedOfferId || loading || scrolledRef.current === highlightedOfferId) return
    const targetEl = cardRefs.current[highlightedOfferId]
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      scrolledRef.current = highlightedOfferId
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [highlightedOfferId, loading, items])

  useEffect(() => {
    if (!confirmLeaveEntry) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !leavingId) {
        setConfirmLeaveEntry(null)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [confirmLeaveEntry, leavingId])

  const updateFilter = (nextStatus) => {
    const next = new URLSearchParams(searchParams)
    next.set('page', '1')
    if (nextStatus) {
      next.set('status', nextStatus)
    } else {
      next.delete('status')
    }
    setSearchParams(next, { replace: true })
  }

  const updatePage = (nextPage) => {
    const next = new URLSearchParams(searchParams)
    next.set('page', String(nextPage))
    setSearchParams(next, { replace: true })
  }

  const showAllForHighlightedOffer = () => {
    const next = new URLSearchParams()
    if (highlightedOfferId) {
      next.set('offer', highlightedOfferId)
    }
    setSearchParams(next, { replace: true })
  }

  const handleClaimAndPay = async (entry) => {
    if (claimingId) return
    setClaimingId(entry.id)
    setErrorInfo(null)
    setInfoBanner('')

    if (!claimKeysRef.current[entry.id]) {
      claimKeysRef.current[entry.id] = generateIdempotencyKey(entry.id)
    }

    try {
      const result = await claimWaitlistOffer(entry.id, claimKeysRef.current[entry.id])
      delete claimKeysRef.current[entry.id]

      const order = result?.order
      const keyId = result?.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID
      const appointment = result?.appointment
      const doctorName = entry.doctor?.name || 'Doctor'

      await Promise.all([loadWaitlist(), loadNotifications()])

      if (appointment?.paymentStatus === 'NOT_REQUIRED') {
        toast.success('Slot claimed and confirmed.')
        navigate('/my-appointments')
        return
      }

      if (!order?.id || !keyId) {
        const msg = 'Slot claimed and held! Complete payment in My Appointments before the hold expires.'
        setInfoBanner(msg)
        toast.info(msg)
        return
      }

      if (typeof window === 'undefined' || typeof window.Razorpay !== 'function') {
        const msg = 'Slot held, but Razorpay Checkout is unavailable. Open My Appointments to complete payment.'
        setInfoBanner(msg)
        toast.warn(msg)
        return
      }

      const rzp = new window.Razorpay({
        key: keyId,
        amount: order.amountMinor,
        currency: order.currency,
        name: 'slotCare Demo Clinic',
        description: `Waitlist slot with ${doctorName}`,
        order_id: order.id,
        handler: async () => {
          const msg = 'Payment submitted — awaiting server verification. Check My Appointments for live confirmation.'
          setInfoBanner(msg)
          toast.info(msg)
          await Promise.all([loadWaitlist(), loadNotifications()])
          navigate('/my-appointments')
        },
        modal: {
          ondismiss: () => {
            const msg = 'Checkout closed. Your slot is temporarily held — complete payment in My Appointments before the hold expires.'
            setInfoBanner(msg)
            toast.info(msg)
          },
        },
      })

      rzp.on('payment.failed', () => {
        toast.error('Payment attempt failed. Retry from My Appointments while your hold is active.')
      })

      rzp.open()
    } catch (err) {
      const parsed = extractApiError(err)
      setErrorInfo(parsed)
      toast.error(parsed.message)
      if (
        parsed.status === 409 &&
        ['WAITLIST_OFFER_EXPIRED', 'WAITLIST_ALREADY_CLAIMED', 'WAITLIST_OFFER_NOT_ACTIVE', 'DOCTOR_NOT_ACCEPTING_BOOKINGS'].includes(parsed.code)
      ) {
        delete claimKeysRef.current[entry.id]
        await Promise.all([loadWaitlist(), loadNotifications()])
      }
    } finally {
      setClaimingId('')
    }
  }

  const executeLeave = async (entry) => {
    if (leavingId) return
    setLeavingId(entry.id)
    setErrorInfo(null)
    setInfoBanner('')

    try {
      await leaveWaitlist(entry.id)
      delete claimKeysRef.current[entry.id]
      setConfirmLeaveEntry(null)
      toast.success('Left waitlist.')
      await Promise.all([loadWaitlist(), loadNotifications()])
    } catch (err) {
      const parsed = extractApiError(err)
      setErrorInfo(parsed)
      toast.error(parsed.message)
      if (parsed.status === 409) {
        setConfirmLeaveEntry(null)
        await loadWaitlist()
      }
    } finally {
      setLeavingId('')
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

  const startIndex = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1
  const endIndex = Math.min(pagination.page * pagination.limit, pagination.total)

  return (
    <div className='py-8 sm:py-10'>
      <div className='flex flex-wrap items-end justify-between gap-4 border-b border-slate-300/80 pb-6'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Patient dashboard
          </p>
          <h1 className='mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            My Waitlist
          </h1>
          <p className='mt-1 max-w-2xl text-xs sm:text-sm text-slate-600'>
            Waitlist offers are assigned first come, first served and reserved temporarily for you to
            claim and pay. Email alerts depend on clinic SMTP setup, so status here and your
            notification bell are always authoritative.
          </p>
        </div>

        <div className='flex flex-wrap items-center gap-2.5'>
          <Link
            to='/doctors'
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:border-blue-500 hover:bg-slate-50 transition ${FOCUS_RING}`}
          >
            Browse doctors
          </Link>
          <button
            type='button'
            onClick={() => Promise.all([loadWaitlist(), loadNotifications()])}
            disabled={loading}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden='true' />
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Filter pills */}
      <div
        role='tablist'
        aria-label='Filter waitlist by status'
        className='mt-5 flex flex-wrap gap-2'
      >
        {STATUS_FILTERS.map((filter) => {
          const active = activeStatus === filter.value
          return (
            <button
              key={filter.value || 'ALL'}
              type='button'
              role='tab'
              aria-selected={active}
              onClick={() => updateFilter(filter.value)}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
                active
                  ? 'border-blue-700 bg-blue-700 text-white shadow-sm'
                  : 'border-slate-300/80 bg-white text-slate-700 hover:border-blue-400 hover:text-slate-900'
              }`}
            >
              {filter.label}
            </button>
          )
        })}
      </div>

      {offerHiddenNotice && (
        <div
          role='status'
          className='mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900'
        >
          <div className='flex items-center gap-2'>
            <Info className='h-4 w-4 shrink-0 text-blue-700' aria-hidden='true' />
            <p>The highlighted waitlist offer isn&apos;t on the current filter or page.</p>
          </div>
          <button
            type='button'
            onClick={showAllForHighlightedOffer}
            className={`rounded-lg border border-blue-300 bg-white px-3 py-1 font-semibold text-blue-900 hover:bg-blue-100 cursor-pointer ${FOCUS_RING}`}
          >
            Show all entries
          </button>
        </div>
      )}

      {infoBanner && (
        <div
          role='status'
          className='mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-950'
        >
          <div className='flex items-center gap-2.5'>
            <Info className='h-4 w-4 shrink-0 text-blue-700' aria-hidden='true' />
            <p>{infoBanner}</p>
          </div>
          <Link
            to='/my-appointments'
            className={`inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 ${FOCUS_RING}`}
          >
            My Appointments
            <ArrowRight className='h-3.5 w-3.5' aria-hidden='true' />
          </Link>
        </div>
      )}

      {errorInfo && (
        <div
          role='alert'
          className='mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900'
        >
          <div className='flex items-start gap-2.5'>
            <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
            <div>
              <p className='font-medium'>{errorInfo.message}</p>
              {errorInfo.requestId && (
                <p className='text-xs text-rose-800 tabular-nums mt-0.5'>Ref: {errorInfo.requestId}</p>
              )}
            </div>
          </div>
          <button
            type='button'
            onClick={loadWaitlist}
            className={`rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 cursor-pointer ${FOCUS_RING}`}
          >
            Retry
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className='mt-6 space-y-4 animate-pulse'>
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className='rounded-xl border border-slate-300/80 bg-white p-5 space-y-3'>
              <div className='h-5 w-48 rounded bg-slate-100' />
              <div className='h-4 w-72 rounded bg-slate-100' />
              <div className='h-8 w-36 rounded-lg bg-slate-100' />
            </div>
          ))}
        </div>
      ) : items.length === 0 && !errorInfo ? (
        <div className='mt-6 rounded-xl border border-slate-300/80 bg-white p-12 text-center shadow-sm'>
          <ListChecks className='mx-auto h-10 w-10 text-slate-600' aria-hidden='true' />
          <p className='mt-3 text-base font-bold text-slate-900'>
            {activeStatus ? 'No matching waitlist entries' : "You aren't on any waitlists"}
          </p>
          <p className='mt-1 text-sm text-slate-600'>
            {activeStatus
              ? 'Try switching status filters or checking all entries.'
              : 'When a doctor has a fully booked date, you can join their waitlist from their profile page.'}
          </p>
          <div className='mt-5 flex flex-wrap justify-center gap-2.5'>
            {activeStatus ? (
              <button
                type='button'
                onClick={() => updateFilter('')}
                className={`rounded-xl border border-slate-300/80 bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
              >
                Show all entries
              </button>
            ) : (
              <Link
                to='/doctors'
                className={`rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 ${FOCUS_RING}`}
              >
                Find a doctor
              </Link>
            )}
          </div>
        </div>
      ) : (
        <div className='mt-6 space-y-4'>
          {items.map((entry) => {
            const isHighlighted = highlightedOfferId && entry.id === highlightedOfferId
            const badgeClass = STATUS_BADGES[entry.status] || 'border-slate-300 bg-slate-100 text-slate-800'
            const dotClass = STATUS_DOTS[entry.status] || 'bg-slate-500'
            const tz = entry.timezone || entry.doctor?.timezone || 'Asia/Kolkata'
            const isOffered = entry.status === 'OFFERED'
            const isWaiting = entry.status === 'WAITING'
            const isClaimed = entry.status === 'CLAIMED'
            const countdown = isOffered ? formatCountdown(entry.offerExpiresAt, nowMs) : null

            return (
              <article
                key={entry.id}
                ref={(el) => {
                  if (el) cardRefs.current[entry.id] = el
                }}
                className={`rounded-xl border bg-white p-5 sm:p-6 shadow-sm transition ${
                  isHighlighted
                    ? 'border-blue-600 ring-2 ring-blue-600/30'
                    : isOffered
                      ? 'border-amber-300'
                      : 'border-slate-300/80'
                }`}
              >
                <div className='flex flex-col sm:flex-row sm:items-start sm:justify-between gap-5'>
                  <div className='space-y-2.5 min-w-0'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <h2 className='text-lg font-bold text-slate-900'>
                        {entry.doctor?.name || 'Doctor'}
                      </h2>
                      {entry.doctor?.removed && (
                        <span className='rounded-full border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-900'>
                          Removed
                        </span>
                      )}
                      {isHighlighted && (
                        <span className='rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-900'>
                          Selected offer
                        </span>
                      )}
                    </div>

                    {entry.doctor?.speciality && (
                      <p className='text-sm text-slate-700'>{entry.doctor.speciality}</p>
                    )}

                    <div className='flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-700 tabular-nums'>
                      <span>
                        Date: <strong className='text-slate-900'>{entry.dateKey}</strong> ({tz})
                      </span>
                      {entry.doctor && (
                        <span className='font-bold text-slate-900'>
                          {formatMoneyMinor(entry.doctor.consultationFeeMinor, entry.doctor.currency)}
                        </span>
                      )}
                    </div>

                    <div className='flex flex-wrap items-center gap-2 pt-0.5'>
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badgeClass}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} aria-hidden='true' />
                        {STATUS_LABELS[entry.status] || entry.status}
                      </span>

                      {isOffered && countdown && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                            countdown.expired
                              ? 'border-rose-300 bg-rose-50 text-rose-900'
                              : 'border-amber-300 bg-amber-50 text-amber-950'
                          }`}
                        >
                          <Clock className='h-3 w-3' aria-hidden='true' />
                          {countdown.label}
                        </span>
                      )}
                    </div>

                    {isOffered && entry.offeredSlotStartAt && (
                      <div className='mt-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-slate-900'>
                        <p className='font-semibold text-blue-950 flex items-center gap-1.5'>
                          <CalendarClock className='h-4 w-4 text-blue-700 shrink-0' aria-hidden='true' />
                          Reserved slot: {formatUtcDateTime(entry.offeredSlotStartAt, tz)} ({tz})
                        </p>
                        {entry.offerExpiresAt && (
                          <p className='mt-0.5 text-slate-700 tabular-nums'>
                            Offer expires: {formatUtcDateTime(entry.offerExpiresAt, tz)} ({tz}).
                            Expiry is strictly verified on the server.
                          </p>
                        )}
                      </div>
                    )}

                    {isClaimed && (
                      <p className='inline-flex items-center gap-1.5 text-xs font-medium text-blue-900'>
                        <CheckCircle2 className='h-3.5 w-3.5 text-blue-700' aria-hidden='true' />
                        Claimed into an appointment.
                      </p>
                    )}

                    {entry.status === 'CANCELLED_DOCTOR_REMOVED' && (
                      <p className='text-xs font-medium text-rose-900'>
                        This waitlist entry was cancelled because the doctor is no longer with the clinic.
                      </p>
                    )}
                  </div>

                  <div className='flex flex-col gap-2 sm:min-w-44 shrink-0'>
                    {isOffered && (
                      <button
                        type='button'
                        disabled={claimingId === entry.id || Boolean(countdown?.expired)}
                        onClick={() => handleClaimAndPay(entry)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-50 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        {claimingId === entry.id ? (
                          <Loader2 className='h-3.5 w-3.5 animate-spin' aria-hidden='true' />
                        ) : (
                          <CreditCard className='h-3.5 w-3.5' aria-hidden='true' />
                        )}
                        {claimingId === entry.id ? 'Claiming...' : 'Claim & pay'}
                      </button>
                    )}

                    {isClaimed && (
                      <Link
                        to='/my-appointments'
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-900 hover:bg-blue-100 transition ${FOCUS_RING}`}
                      >
                        View appointment
                        <ArrowRight className='h-3.5 w-3.5' aria-hidden='true' />
                      </Link>
                    )}

                    {(isWaiting || isOffered) && (
                      <button
                        type='button'
                        disabled={leavingId === entry.id || claimingId === entry.id}
                        onClick={() => {
                          if (isOffered) {
                            setConfirmLeaveEntry(entry)
                          } else {
                            executeLeave(entry)
                          }
                        }}
                        className='inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-900 hover:bg-rose-800 hover:text-white disabled:opacity-50 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2'
                      >
                        <Trash2 className='h-3.5 w-3.5' aria-hidden='true' />
                        {leavingId === entry.id ? 'Leaving...' : 'Leave waitlist'}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {pagination.totalPages > 1 && (
        <div className='mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-300/80 bg-white px-4 py-3 text-xs text-slate-700 shadow-sm'>
          <p className='tabular-nums'>
            Showing <strong className='text-slate-900'>{startIndex}</strong>–
            <strong className='text-slate-900'>{endIndex}</strong> of{' '}
            <strong className='text-slate-900'>{pagination.total}</strong>
          </p>
          <div className='flex items-center gap-2'>
            <button
              type='button'
              disabled={pagination.page <= 1 || loading}
              onClick={() => updatePage(pagination.page - 1)}
              className={`inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white px-3 py-1.5 font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              <ChevronLeft className='h-3.5 w-3.5' aria-hidden='true' />
              Previous
            </button>
            <button
              type='button'
              disabled={pagination.page >= pagination.totalPages || loading}
              onClick={() => updatePage(pagination.page + 1)}
              className={`inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white px-3 py-1.5 font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
            >
              Next
              <ChevronRight className='h-3.5 w-3.5' aria-hidden='true' />
            </button>
          </div>
        </div>
      )}

      {confirmLeaveEntry && (
        <div
          role='dialog'
          aria-modal='true'
          aria-labelledby='leave-offer-title'
          className='fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs'
        >
          <div className='w-full max-w-md rounded-2xl border border-slate-300/80 bg-white p-6 shadow-xl'>
            <div className='flex items-start justify-between gap-3'>
              <h2 id='leave-offer-title' className='text-lg font-bold text-slate-900'>
                Release this reserved slot?
              </h2>
              <button
                type='button'
                disabled={Boolean(leavingId)}
                onClick={() => setConfirmLeaveEntry(null)}
                aria-label='Close dialog'
                className={`rounded-lg p-1 text-slate-600 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                <X className='h-4 w-4' aria-hidden='true' />
              </button>
            </div>
            <p className='mt-2.5 text-sm leading-relaxed text-slate-700'>
              You currently hold an active offer for{' '}
              <strong className='text-slate-900'>
                {confirmLeaveEntry.doctor?.name || 'this doctor'}
              </strong>{' '}
              on <strong className='text-slate-900 tabular-nums'>{confirmLeaveEntry.dateKey}</strong>.
              Leaving releases this slot immediately to the next eligible waitlisted patient (or back
              to public booking).
            </p>
            <div className='mt-5 flex flex-wrap justify-end gap-2.5'>
              <button
                type='button'
                disabled={Boolean(leavingId)}
                onClick={() => setConfirmLeaveEntry(null)}
                className={`rounded-xl border border-slate-300/80 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                Keep offer
              </button>
              <button
                type='button'
                disabled={Boolean(leavingId)}
                onClick={() => executeLeave(confirmLeaveEntry)}
                className='rounded-xl bg-rose-800 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-900 disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2'
              >
                {leavingId ? 'Releasing...' : 'Release & leave'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Waitlist
