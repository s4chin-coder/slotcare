import { useCallback, useContext, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Eye,
  Info,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react'
import { AdminContext } from '../../context/AdminContext'
import { AppContext } from '../../context/AppContext'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const APPOINTMENT_STATUS_OPTIONS = [
  { value: 'HELD', label: 'Held' },
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'NO_SHOW', label: 'No-Show' },
]

const PAYMENT_STATUS_OPTIONS = [
  { value: 'NOT_REQUIRED', label: 'Not Required' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'PAID', label: 'Paid' },
  { value: 'REFUND_PENDING', label: 'Refund Pending (Action Queue)' },
  { value: 'REFUNDED', label: 'Refunded' },
]

const SORT_OPTIONS = [
  { value: 'slot_desc', label: 'Slot: Latest first' },
  { value: 'slot_asc', label: 'Slot: Earliest first' },
  { value: 'newest', label: 'Booked: Newest' },
  { value: 'oldest', label: 'Booked: Oldest' },
]

const STATUS_BADGE_MAP = {
  HELD: 'border-amber-300 bg-amber-50 text-amber-950',
  CONFIRMED: 'border-blue-300 bg-blue-50 text-blue-950',
  COMPLETED: 'border-slate-300 bg-slate-100 text-slate-800',
  CANCELLED: 'border-rose-300 bg-rose-50 text-rose-900',
  NO_SHOW: 'border-rose-300 bg-rose-50 text-rose-900',
}

const STATUS_DOT_MAP = {
  HELD: 'bg-amber-700',
  CONFIRMED: 'bg-blue-700',
  COMPLETED: 'bg-slate-500',
  CANCELLED: 'bg-rose-700',
  NO_SHOW: 'bg-rose-700',
}

const PAYMENT_BADGE_MAP = {
  NOT_REQUIRED: 'border-slate-300 bg-slate-100 text-slate-800',
  PENDING: 'border-amber-300 bg-amber-50 text-amber-950',
  PAID: 'border-blue-300 bg-blue-50 text-blue-950',
  REFUND_PENDING: 'border-amber-400 bg-amber-100 text-amber-950',
  REFUNDED: 'border-slate-300 bg-slate-100 text-slate-800',
}

const MAX_DOCTOR_PAGES = 5

const AllAppointments = () => {
  const { aToken, getAdminAppointments, getAdminDoctors } = useContext(AdminContext)
  const { formatMoneyMinor, formatUtcDateTime } = useContext(AppContext)
  const [searchParams, setSearchParams] = useSearchParams()

  const page = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1)
  const limitRaw = Number.parseInt(searchParams.get('limit') || '20', 10)
  const limit = [10, 20, 50].includes(limitRaw) ? limitRaw : 20
  const status = searchParams.get('status') || ''
  const paymentStatus = searchParams.get('paymentStatus') || ''
  const doctorId = searchParams.get('doctorId') || ''
  const from = searchParams.get('from') || ''
  const to = searchParams.get('to') || ''
  const q = searchParams.get('q') || ''
  const sort = SORT_OPTIONS.some((o) => o.value === searchParams.get('sort'))
    ? searchParams.get('sort')
    : 'slot_desc'

  const [searchInput, setSearchInput] = useState(q)
  const [items, setItems] = useState([])
  const [pagination, setPagination] = useState({ page: 1, limit, total: 0, totalPages: 0 })
  const [loading, setLoading] = useState(false)
  const [errorInfo, setErrorInfo] = useState(null)

  const [doctorOptions, setDoctorOptions] = useState([])
  const [doctorsCapped, setDoctorsCapped] = useState(false)
  const [selectedAppt, setSelectedAppt] = useState(null)

  const updateParams = useCallback(
    (patch, { resetPage = true } = {}) => {
      const next = new URLSearchParams(searchParams)
      if (resetPage) {
        next.set('page', '1')
      }
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === null || String(v).trim() === '') {
          next.delete(k)
        } else {
          next.set(k, String(v).trim())
        }
      }
      setSearchParams(next, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  useEffect(() => {
    setSearchInput(q)
  }, [q])

  // Debounce search input updates
  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === q) return undefined
    const timer = setTimeout(() => {
      updateParams({ q: trimmed }, { resetPage: true })
    }, 300)
    return () => clearTimeout(timer)
  }, [searchInput, q, updateParams])

  // Load doctor filter dropdown (including soft-deleted doctors)
  useEffect(() => {
    if (!aToken) return
    let cancelled = false

    const loadAllDoctorOptions = async () => {
      const collected = []
      let currentPage = 1
      let totalPages = 1

      while (currentPage <= totalPages && currentPage <= MAX_DOCTOR_PAGES) {
        const res = await getAdminDoctors({
          page: currentPage,
          limit: 50,
          includeDeleted: true,
        })
        if (!res.ok || cancelled) return
        collected.push(...res.items)
        totalPages = res.pagination?.totalPages ?? 1
        currentPage += 1
      }

      if (!cancelled) {
        setDoctorOptions(collected)
        setDoctorsCapped(totalPages > MAX_DOCTOR_PAGES)
      }
    }

    loadAllDoctorOptions()
    return () => {
      cancelled = true
    }
  }, [aToken, getAdminDoctors])

  const loadAppointments = useCallback(async () => {
    if (!aToken) return
    setLoading(true)
    setErrorInfo(null)
    const res = await getAdminAppointments({
      page,
      limit,
      status,
      paymentStatus,
      doctorId,
      from,
      to,
      q,
      sort,
    })
    if (res.ok) {
      setItems(res.items)
      setPagination(res.pagination)
    } else {
      setErrorInfo(res.error || { message: 'Unable to load appointments.', requestId: '', fieldErrors: {} })
    }
    setLoading(false)
  }, [aToken, doctorId, from, getAdminAppointments, limit, page, paymentStatus, q, sort, status, to])

  useEffect(() => {
    loadAppointments()
  }, [loadAppointments])

  useEffect(() => {
    if (!selectedAppt) return undefined
    const handleKey = (event) => {
      if (event.key === 'Escape') setSelectedAppt(null)
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [selectedAppt])

  const hasActiveFilters = Boolean(
    status || paymentStatus || doctorId || from || to || q || sort !== 'slot_desc',
  )

  const clearAllFilters = () => {
    setSearchInput('')
    setSearchParams({ page: '1', limit: String(limit) }, { replace: true })
  }

  const startIndex = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1
  const endIndex = Math.min(pagination.total, pagination.page * pagination.limit)

  const controlClass =
    `rounded-xl border border-slate-300/80 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 ${FOCUS_RING}`

  return (
    <div className='p-5 sm:p-8 max-w-7xl mx-auto space-y-6'>
      {/* Header */}
      <div className='flex flex-wrap items-end justify-between gap-4 border-b border-slate-300/80 pb-5'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Clinic operations
          </p>
          <h1 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            All Appointments
          </h1>
          <p className='mt-1 text-xs sm:text-sm text-slate-700'>
            Read-only clinic-wide ledger including soft-deleted doctors and{' '}
            <strong>REFUND_PENDING</strong> tracking. Clinical notes &amp; prescriptions are
            restricted.
          </p>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Link
            to='/admin-dashboard'
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-slate-50 transition ${FOCUS_RING}`}
          >
            <ArrowLeft className='h-3.5 w-3.5' aria-hidden='true' />
            Dashboard
          </Link>
          <button
            type='button'
            onClick={loadAppointments}
            disabled={loading}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-slate-50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden='true' />
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Filter bar */}
      <section
        aria-label='Filter appointments'
        className='rounded-xl border border-slate-300/80 bg-white p-4 shadow-sm space-y-3'
      >
        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3'>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              updateParams({ q: searchInput.trim() }, { resetPage: true })
            }}
            className='relative sm:col-span-2 lg:col-span-2'
          >
            <Search
              aria-hidden='true'
              className='pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500'
            />
            <label htmlFor='appt-search' className='sr-only'>
              Search appointments
            </label>
            <input
              id='appt-search'
              type='search'
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder='Search patient, doctor, speciality, or 24-char ID...'
              className={`w-full rounded-xl border border-slate-300/80 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 ${FOCUS_RING}`}
            />
          </form>

          <div>
            <label htmlFor='appt-status' className='sr-only'>
              Appointment status
            </label>
            <select
              id='appt-status'
              value={status}
              onChange={(e) => updateParams({ status: e.target.value })}
              className={`w-full ${controlClass}`}
            >
              <option value=''>All statuses</option>
              {APPOINTMENT_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor='appt-payment' className='sr-only'>
              Payment status
            </label>
            <select
              id='appt-payment'
              value={paymentStatus}
              onChange={(e) => updateParams({ paymentStatus: e.target.value })}
              className={`w-full ${controlClass}`}
            >
              <option value=''>All payment states</option>
              {PAYMENT_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-center'>
          <div className='lg:col-span-2'>
            <label htmlFor='appt-doctor' className='sr-only'>
              Doctor filter
            </label>
            <select
              id='appt-doctor'
              value={doctorId}
              onChange={(e) => updateParams({ doctorId: e.target.value })}
              className={`w-full ${controlClass}`}
            >
              <option value=''>All doctors (incl. removed)</option>
              {doctorOptions.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.name}
                  {doc.deletedAt ? ' (Removed)' : ''}
                </option>
              ))}
            </select>
            {doctorsCapped && (
              <p className='mt-1 text-[11px] text-slate-600'>
                Showing first {MAX_DOCTOR_PAGES * 50} doctors; use search for others.
              </p>
            )}
          </div>

          <div>
            <label htmlFor='appt-from' className='sr-only'>
              From date
            </label>
            <input
              id='appt-from'
              type='date'
              aria-label='From date'
              value={from}
              onChange={(e) => updateParams({ from: e.target.value })}
              className={`w-full ${controlClass} tabular-nums`}
            />
          </div>

          <div>
            <label htmlFor='appt-to' className='sr-only'>
              To date
            </label>
            <input
              id='appt-to'
              type='date'
              aria-label='To date'
              value={to}
              onChange={(e) => updateParams({ to: e.target.value })}
              className={`w-full ${controlClass} tabular-nums`}
            />
          </div>

          <div>
            <label htmlFor='appt-sort' className='sr-only'>
              Sort order
            </label>
            <select
              id='appt-sort'
              value={sort}
              onChange={(e) => updateParams({ sort: e.target.value })}
              className={`w-full ${controlClass}`}
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {hasActiveFilters && (
          <div className='flex items-center justify-end border-t border-slate-200 pt-2.5'>
            <button
              type='button'
              onClick={clearAllFilters}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer ${FOCUS_RING}`}
            >
              <RotateCcw className='h-3 w-3' aria-hidden='true' />
              Clear filters
            </button>
          </div>
        )}
      </section>

      {/* Error banner */}
      {errorInfo && (
        <div
          role='alert'
          className='flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900'
        >
          <div className='flex items-start gap-2.5'>
            <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
            <div>
              <p className='font-semibold'>{errorInfo.message}</p>
              {errorInfo.requestId && (
                <p className='mt-0.5 font-mono text-[11px]'>Ref: {errorInfo.requestId}</p>
              )}
              {errorInfo.fieldErrors && Object.keys(errorInfo.fieldErrors).length > 0 && (
                <ul className='mt-1 list-disc list-inside space-y-0.5'>
                  {Object.entries(errorInfo.fieldErrors).map(([field, msgs]) => (
                    <li key={field}>
                      <strong>{field}:</strong> {Array.isArray(msgs) ? msgs[0] : String(msgs)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <button
            type='button'
            onClick={loadAppointments}
            className='rounded-lg border border-rose-300 bg-white px-3 py-1 font-semibold text-rose-900 hover:bg-rose-100 cursor-pointer'
          >
            Retry
          </button>
        </div>
      )}

      {/* Table Card */}
      <section className='overflow-hidden rounded-xl border border-slate-300/80 bg-white shadow-sm'>
        {loading && items.length === 0 ? (
          <div className='p-6 space-y-3 animate-pulse'>
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className='h-12 rounded-lg bg-slate-100' />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className='p-12 text-center'>
            <CalendarCheck className='mx-auto h-10 w-10 text-slate-500' aria-hidden='true' />
            <p className='mt-3 text-base font-bold text-slate-900'>
              {hasActiveFilters ? 'No appointments match the active filters' : 'No appointments yet'}
            </p>
            <p className='mt-1 text-sm text-slate-600'>
              {hasActiveFilters
                ? 'Try adjusting the date range, status, doctor, or search query.'
                : 'Patient bookings will appear here as soon as appointments are created.'}
            </p>
            {hasActiveFilters && (
              <button
                type='button'
                onClick={clearAllFilters}
                className={`mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 cursor-pointer ${FOCUS_RING}`}
              >
                <RotateCcw className='h-3.5 w-3.5' aria-hidden='true' />
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div className='overflow-x-auto'>
              <table className='w-full min-w-[920px] text-left text-xs'>
                <thead className='border-b border-slate-300/80 bg-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-800'>
                  <tr>
                    <th className='px-4 py-3'>Reference</th>
                    <th className='px-4 py-3'>Patient</th>
                    <th className='px-4 py-3'>Doctor</th>
                    <th className='px-4 py-3'>Scheduled Slot</th>
                    <th className='px-4 py-3'>Fee</th>
                    <th className='px-4 py-3'>Status</th>
                    <th className='px-4 py-3'>Payment</th>
                    <th className='px-4 py-3 text-right'>Details</th>
                  </tr>
                </thead>
                <tbody className='divide-y divide-slate-200 text-slate-700'>
                  {items.map((appt) => {
                    const statusClass =
                      STATUS_BADGE_MAP[appt.status] || 'border-slate-300 bg-slate-100 text-slate-800'
                    const statusDot = STATUS_DOT_MAP[appt.status] || 'bg-slate-500'
                    const payClass =
                      PAYMENT_BADGE_MAP[appt.paymentStatus] ||
                      'border-slate-300 bg-slate-100 text-slate-800'
                    return (
                      <tr key={appt.id} className='hover:bg-slate-50 transition'>
                        <td className='px-4 py-3 font-mono text-[11px] text-slate-600 whitespace-nowrap'>
                          #{String(appt.id).slice(-8)}
                        </td>
                        <td className='px-4 py-3 font-semibold text-slate-900 whitespace-nowrap'>
                          {appt.patient?.name || 'Unknown Patient'}
                        </td>
                        <td className='px-4 py-3 whitespace-nowrap'>
                          <div className='flex items-center gap-1.5'>
                            <span className='font-semibold text-slate-900'>
                              {appt.doctor?.name || 'Unknown Doctor'}
                            </span>
                            {appt.doctor?.doctorRemoved && (
                              <span className='rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700'>
                                Removed
                              </span>
                            )}
                          </div>
                          {appt.doctor?.speciality && (
                            <p className='text-[11px] text-slate-600'>{appt.doctor.speciality}</p>
                          )}
                        </td>
                        <td className='px-4 py-3 whitespace-nowrap tabular-nums'>
                          <p className='font-medium text-slate-900'>
                            {formatUtcDateTime(appt.startAt, appt.timezone)}
                          </p>
                          <p className='text-[11px] text-slate-600'>{appt.timezone}</p>
                        </td>
                        <td className='px-4 py-3 font-bold text-slate-900 whitespace-nowrap tabular-nums'>
                          {formatMoneyMinor(appt.feeMinor, appt.currency)}
                        </td>
                        <td className='px-4 py-3 whitespace-nowrap'>
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusClass}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
                            {appt.status.replace('_', '-')}
                          </span>
                        </td>
                        <td className='px-4 py-3 whitespace-nowrap'>
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${payClass}`}
                          >
                            {appt.paymentStatus.replace('_', ' ')}
                          </span>
                        </td>
                        <td className='px-4 py-3 text-right whitespace-nowrap'>
                          <button
                            type='button'
                            onClick={() => setSelectedAppt(appt)}
                            className={`inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-900 hover:border-blue-500 hover:bg-blue-50/40 cursor-pointer ${FOCUS_RING}`}
                          >
                            <Eye className='h-3 w-3' aria-hidden='true' />
                            View
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className='flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700'>
              <div className='flex flex-wrap items-center gap-3'>
                <span className='tabular-nums'>
                  Showing <strong>{startIndex}</strong>–<strong>{endIndex}</strong> of{' '}
                  <strong>{pagination.total}</strong>
                </span>
                <label className='inline-flex items-center gap-1.5'>
                  <span>Rows:</span>
                  <select
                    aria-label='Rows per page'
                    value={limit}
                    onChange={(e) => updateParams({ limit: e.target.value }, { resetPage: true })}
                    className={`rounded-lg border border-slate-300/80 bg-white px-2 py-1 text-xs font-medium text-slate-900 ${FOCUS_RING}`}
                  >
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                  </select>
                </label>
              </div>

              <div className='flex items-center gap-2'>
                <button
                  type='button'
                  disabled={pagination.page <= 1 || loading}
                  onClick={() =>
                    updateParams({ page: String(Math.max(1, pagination.page - 1)) }, { resetPage: false })
                  }
                  className={`inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white px-3 py-1.5 font-semibold text-slate-900 disabled:opacity-40 cursor-pointer ${FOCUS_RING}`}
                >
                  <ChevronLeft className='h-3.5 w-3.5' aria-hidden='true' />
                  Prev
                </button>
                <span className='tabular-nums font-medium'>
                  {pagination.page} / {Math.max(1, pagination.totalPages)}
                </span>
                <button
                  type='button'
                  disabled={pagination.page >= pagination.totalPages || loading}
                  onClick={() =>
                    updateParams({ page: String(pagination.page + 1) }, { resetPage: false })
                  }
                  className={`inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white px-3 py-1.5 font-semibold text-slate-900 disabled:opacity-40 cursor-pointer ${FOCUS_RING}`}
                >
                  Next
                  <ChevronRight className='h-3.5 w-3.5' aria-hidden='true' />
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Appointment Detail Modal */}
      {selectedAppt && (
        <div
          role='dialog'
          aria-modal='true'
          aria-label='Appointment Details'
          className='fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4'
        >
          <div className='w-full max-w-lg rounded-2xl border border-slate-300/80 bg-white p-6 shadow-xl space-y-4'>
            <div className='flex items-start justify-between border-b border-slate-200 pb-3'>
              <div>
                <h2 className='text-base font-bold text-slate-900'>Appointment Details</h2>
                <p className='mt-0.5 font-mono text-[11px] text-slate-600 break-all'>
                  {selectedAppt.id}
                </p>
              </div>
              <button
                type='button'
                onClick={() => setSelectedAppt(null)}
                aria-label='Close details'
                className={`rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                <X className='h-4 w-4' aria-hidden='true' />
              </button>
            </div>

            <dl className='grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs'>
              <div>
                <dt className='text-slate-600'>Patient</dt>
                <dd className='mt-0.5 font-semibold text-slate-900'>
                  {selectedAppt.patient?.name || 'Unknown Patient'}
                </dd>
              </div>
              <div>
                <dt className='text-slate-600'>Doctor</dt>
                <dd className='mt-0.5 font-semibold text-slate-900'>
                  {selectedAppt.doctor?.name || 'Unknown Doctor'}
                  {selectedAppt.doctor?.doctorRemoved ? ' (Removed)' : ''}
                </dd>
              </div>
              <div>
                <dt className='text-slate-600'>Scheduled Slot</dt>
                <dd className='mt-0.5 font-semibold text-slate-900 tabular-nums'>
                  {formatUtcDateTime(selectedAppt.startAt, selectedAppt.timezone)} ({selectedAppt.timezone})
                </dd>
              </div>
              <div>
                <dt className='text-slate-600'>Fee</dt>
                <dd className='mt-0.5 font-bold text-slate-900 tabular-nums'>
                  {formatMoneyMinor(selectedAppt.feeMinor, selectedAppt.currency)}
                </dd>
              </div>
              <div>
                <dt className='text-slate-600'>Status</dt>
                <dd className='mt-0.5 font-semibold text-slate-900'>
                  {selectedAppt.status.replace('_', '-')}
                </dd>
              </div>
              <div>
                <dt className='text-slate-600'>Payment Status</dt>
                <dd className='mt-0.5 font-semibold text-slate-900'>
                  {selectedAppt.paymentStatus.replace('_', ' ')}
                </dd>
              </div>
              {selectedAppt.status === 'HELD' && selectedAppt.holdExpiresAt && (
                <div className='sm:col-span-2'>
                  <dt className='text-slate-600'>Hold Expires At</dt>
                  <dd className='mt-0.5 font-semibold text-amber-900 tabular-nums'>
                    {formatUtcDateTime(selectedAppt.holdExpiresAt, selectedAppt.timezone)}
                  </dd>
                </div>
              )}
              <div>
                <dt className='text-slate-600'>Booked At</dt>
                <dd className='mt-0.5 font-medium text-slate-800 tabular-nums'>
                  {formatUtcDateTime(selectedAppt.createdAt, selectedAppt.timezone)}
                </dd>
              </div>
              <div>
                <dt className='text-slate-600'>Last Updated</dt>
                <dd className='mt-0.5 font-medium text-slate-800 tabular-nums'>
                  {formatUtcDateTime(selectedAppt.updatedAt, selectedAppt.timezone)}
                </dd>
              </div>
            </dl>

            {selectedAppt.cancellation && (
              <div className='rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900'>
                <p className='font-semibold'>
                  Cancelled by {selectedAppt.cancellation.cancelledByRole}
                </p>
                {selectedAppt.cancellation.reason && (
                  <p className='mt-0.5'>{selectedAppt.cancellation.reason}</p>
                )}
                <p className='mt-1 text-[11px] tabular-nums'>
                  {formatUtcDateTime(selectedAppt.cancellation.cancelledAt, selectedAppt.timezone)}
                </p>
              </div>
            )}

            {selectedAppt.noShowReason && (
              <div className='rounded-xl border border-slate-300 bg-slate-100 p-3 text-xs text-slate-800'>
                <p className='font-semibold'>No-Show Reason</p>
                <p className='mt-0.5'>{selectedAppt.noShowReason}</p>
              </div>
            )}

            {selectedAppt.paymentStatus === 'REFUND_PENDING' && (
              <div className='flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950'>
                <ShieldAlert className='h-4 w-4 shrink-0 text-amber-800 mt-0.5' aria-hidden='true' />
                <p>
                  This payment is marked <strong>REFUND_PENDING</strong> and awaits automated
                  Razorpay refund API / webhook reconciliation. It has not been marked refunded yet.
                </p>
              </div>
            )}

            <div className='flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-700'>
              <Info className='h-3.5 w-3.5 shrink-0 text-slate-600 mt-0.5' aria-hidden='true' />
              <p>
                Clinical notes and prescriptions are excluded from the clinic-wide admin listing for
                privacy.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default AllAppointments
