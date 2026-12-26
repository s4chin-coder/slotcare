import { createElement, useCallback, useContext, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  IndianRupee,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react'
import { DoctorContext } from '../../context/DoctorContext'
import { AppContext } from '../../context/AppContext'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const RANGE_OPTIONS = [
  { label: '7D', days: 7 },
  { label: '30D', days: 30 },
  { label: '90D', days: 90 },
]

function buildIsoRange(days) {
  const now = new Date()
  return {
    from: new Date(now.getTime() - days * 86_400_000).toISOString(),
    to: now.toISOString(),
  }
}

function RateBarCard({ label, icon, rate, barClass, count }) {
  const pct = Math.max(0, Math.min(100, (rate ?? 0) * 100))
  return (
    <div className='rounded-xl border border-slate-300/80 bg-white p-5 shadow-sm'>
      <div className='flex items-center justify-between gap-2'>
        <span className='text-xs font-semibold text-slate-700'>{label}</span>
        <span className='inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300/80 bg-blue-50 text-blue-700'>
          {createElement(icon, { className: 'h-4 w-4', 'aria-hidden': true })}
        </span>
      </div>
      <div className='mt-2 flex items-baseline justify-between gap-2'>
        <p className='text-2xl font-bold text-slate-900 tabular-nums'>{pct.toFixed(1)}%</p>
        {typeof count === 'number' && (
          <span className='text-xs font-medium text-slate-600 tabular-nums'>{count} visits</span>
        )}
      </div>
      <div className='mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200'>
        <div
          className={`h-full rounded-full transition-all duration-300 ${barClass}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

const DoctorDashboard = () => {
  const { dToken, dashData, getDashData } = useContext(DoctorContext)
  const { formatMoneyMinor } = useContext(AppContext)

  const [rangeDays, setRangeDays] = useState(30)
  const [refreshing, setRefreshing] = useState(false)

  const loadMetrics = useCallback(
    async (days) => {
      if (!dToken) return
      setRefreshing(true)
      try {
        await getDashData(buildIsoRange(days))
      } finally {
        setRefreshing(false)
      }
    },
    [dToken, getDashData],
  )

  useEffect(() => {
    if (dToken) {
      loadMetrics(rangeDays)
    }
  }, [dToken, rangeDays, loadMetrics])

  const appointments = dashData?.appointments
  const revenue = dashData?.appointmentRevenue
  const currency = dashData?.currency || 'INR'

  return (
    <div className='p-5 sm:p-8 max-w-7xl mx-auto space-y-6'>
      <div className='flex flex-wrap items-end justify-between gap-4 border-b border-slate-300/80 pb-5'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Clinical workspace
          </p>
          <h1 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            Doctor Dashboard
          </h1>
          <p className='mt-1 text-xs sm:text-sm text-slate-700'>
            Last {rangeDays} days scoped strictly to your account (server-computed MongoDB
            aggregates).
          </p>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <div
            role='group'
            aria-label='Date range'
            className='inline-flex rounded-xl border border-slate-300/80 bg-white p-1 shadow-sm'
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = rangeDays === opt.days
              return (
                <button
                  key={opt.days}
                  type='button'
                  aria-pressed={active}
                  onClick={() => setRangeDays(opt.days)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
                    active
                      ? 'bg-blue-700 text-white shadow-sm'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>

          <button
            type='button'
            onClick={() => loadMetrics(rangeDays)}
            disabled={refreshing}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-slate-50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden='true' />
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {!dashData ? (
        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse'>
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className='h-28 rounded-xl border border-slate-300/80 bg-white p-5' />
          ))}
        </div>
      ) : (
        <>
          <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4'>
            <div className='rounded-xl border border-slate-300/80 bg-white p-5 shadow-sm'>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-xs font-semibold text-slate-700'>Total Appointments</span>
                <span className='flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300/80 bg-blue-50 text-blue-700'>
                  <CalendarDays className='h-4 w-4' aria-hidden='true' />
                </span>
              </div>
              <p className='mt-2 text-3xl font-bold text-slate-900 tabular-nums'>
                {appointments?.total ?? 0}
              </p>
              <p className='mt-1 text-xs text-slate-600'>Last {rangeDays} days</p>
            </div>

            <div className='rounded-xl border border-slate-300/80 bg-white p-5 shadow-sm'>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-xs font-semibold text-slate-700'>Upcoming Load</span>
                <span className='flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300/80 bg-blue-50 text-blue-700'>
                  <Clock className='h-4 w-4' aria-hidden='true' />
                </span>
              </div>
              <p className='mt-2 text-3xl font-bold text-slate-900 tabular-nums'>
                {dashData.upcomingLoad ?? 0}
              </p>
              <p className='mt-1 text-xs text-slate-600'>Held &amp; confirmed visits</p>
            </div>

            <div className='rounded-xl border border-slate-300/80 bg-white p-5 shadow-sm'>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-xs font-semibold text-slate-700'>Paid Appointment Revenue</span>
                <span className='flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300/80 bg-blue-50 text-blue-700'>
                  <IndianRupee className='h-4 w-4' aria-hidden='true' />
                </span>
              </div>
              <p className='mt-2 text-3xl font-bold text-slate-900 tabular-nums'>
                {formatMoneyMinor(revenue?.paidMinor ?? 0, currency)}
              </p>
              <p className='mt-1 text-xs text-slate-600'>Webhook-verified bookings</p>
            </div>

            <RateBarCard
              label='Completion Rate'
              icon={CheckCircle2}
              rate={appointments?.completionRate}
              count={appointments?.byStatus?.COMPLETED}
              barClass='bg-blue-700'
            />
            <RateBarCard
              label='Cancellation Rate'
              icon={XCircle}
              rate={appointments?.cancellationRate}
              count={appointments?.byStatus?.CANCELLED}
              barClass='bg-rose-700'
            />
            <RateBarCard
              label='No-Show Rate'
              icon={Activity}
              rate={appointments?.noShowRate}
              count={appointments?.byStatus?.NO_SHOW}
              barClass='bg-slate-500'
            />
          </div>

          {typeof revenue?.refundPendingMinor === 'number' && revenue.refundPendingMinor > 0 && (
            <div className='flex items-center justify-between gap-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950'>
              <div className='flex items-center gap-3'>
                <RotateCcw className='h-4 w-4 shrink-0 text-amber-900' aria-hidden='true' />
                <span>
                  Refund Pending:{' '}
                  <strong className='tabular-nums'>
                    {formatMoneyMinor(revenue.refundPendingMinor, currency)}
                  </strong>
                </span>
              </div>
              <span className='text-xs font-medium text-amber-900'>Awaiting reconciliation</span>
            </div>
          )}

          {/* Quick link card */}
          <div className='flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-300/80 bg-white p-5 shadow-sm'>
            <div className='flex items-center gap-3'>
              <span className='flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300/80 bg-blue-50 text-blue-700'>
                <CalendarClock className='h-5 w-5' aria-hidden='true' />
              </span>
              <div>
                <p className='text-sm font-bold text-slate-900'>Manage assigned appointments</p>
                <p className='text-xs text-slate-600'>
                  Complete consultations, issue revised prescriptions, or record no-shows.
                </p>
              </div>
            </div>
            <Link
              to='/doctor-appointments'
              className={`inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-800 transition ${FOCUS_RING}`}
            >
              View appointments
              <ArrowRight className='h-3.5 w-3.5' aria-hidden='true' />
            </Link>
          </div>
        </>
      )}
    </div>
  )
}

export default DoctorDashboard
