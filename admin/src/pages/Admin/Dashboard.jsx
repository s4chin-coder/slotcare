import { createElement, useCallback, useContext, useEffect, useState } from 'react'
import {
  Activity,
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Clock,
  IndianRupee,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react'
import { AdminContext } from '../../context/AdminContext'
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

const ROLE_BADGE_MAP = {
  ADMIN: 'border-blue-700 bg-blue-700 text-white',
  DOCTOR: 'border-blue-200 bg-blue-50 text-blue-900',
  PATIENT: 'border-slate-300/80 bg-slate-100 text-slate-800',
  SYSTEM: 'border-amber-300 bg-amber-50 text-amber-950',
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

const Dashboard = () => {
  const { aToken, dashData, getDashData, auditEvents, getAuditEvents } = useContext(AdminContext)
  const { formatMoneyMinor, formatUtcDateTime } = useContext(AppContext)

  const [rangeDays, setRangeDays] = useState(30)
  const [refreshing, setRefreshing] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)

  const loadAll = useCallback(
    async (days) => {
      if (!aToken) return
      setRefreshing(true)
      setLoadFailed(false)
      const range = buildIsoRange(days)
      try {
        await Promise.all([
          getDashData(range),
          getAuditEvents({ page: 1, limit: 15, ...range }),
        ])
      } catch {
        setLoadFailed(true)
      } finally {
        setRefreshing(false)
      }
    },
    [aToken, getAuditEvents, getDashData],
  )

  useEffect(() => {
    if (aToken) {
      loadAll(rangeDays)
    }
  }, [aToken, rangeDays, loadAll])

  const appointments = dashData?.appointments
  const revenue = dashData?.appointmentRevenue
  const payments = dashData?.providerPayments
  const recentEvents = auditEvents?.length > 0 ? auditEvents : dashData?.recentEvents || []
  const currency = dashData?.currency || 'INR'

  return (
    <div className='p-5 sm:p-8 max-w-7xl mx-auto space-y-6'>
      {/* Header */}
      <div className='flex flex-wrap items-end justify-between gap-4 border-b border-slate-300/80 pb-5'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Admin operations
          </p>
          <h1 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            Clinic Dashboard
          </h1>
          <p className='mt-1 text-xs sm:text-sm text-slate-700'>
            Server-computed MongoDB aggregation metrics over the last {rangeDays} days (synthetic
            demo data).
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
            onClick={() => loadAll(rangeDays)}
            disabled={refreshing}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-slate-50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden='true' />
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {loadFailed && (
        <div
          role='alert'
          className='flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900'
        >
          <span className='inline-flex items-center gap-2'>
            <AlertCircle className='h-4 w-4 shrink-0 text-rose-800' aria-hidden='true' />
            Unable to refresh dashboard metrics right now.
          </span>
          <button
            type='button'
            onClick={() => loadAll(rangeDays)}
            className={`rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-900 hover:bg-rose-100 cursor-pointer ${FOCUS_RING}`}
          >
            Retry
          </button>
        </div>
      )}

      {!dashData ? (
        <div className='space-y-6 animate-pulse'>
          <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4'>
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className='h-28 rounded-xl border border-slate-300/80 bg-white p-5' />
            ))}
          </div>
          <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4'>
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className='h-28 rounded-xl border border-slate-300/80 bg-white p-5' />
            ))}
          </div>
          <div className='h-64 rounded-xl border border-slate-300/80 bg-white' />
        </div>
      ) : (
        <>
          {/* Primary KPIs */}
          <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4'>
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
              <p className='mt-1 text-xs text-slate-600'>Active held &amp; confirmed</p>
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
              <p className='mt-1 text-xs text-slate-600'>Appointment ledger total</p>
            </div>

            <div className='rounded-xl border border-slate-300/80 bg-white p-5 shadow-sm'>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-xs font-semibold text-slate-700'>Provider Captured</span>
                <span className='flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300/80 bg-blue-50 text-blue-700'>
                  <Wallet className='h-4 w-4' aria-hidden='true' />
                </span>
              </div>
              <p className='mt-2 text-3xl font-bold text-slate-900 tabular-nums'>
                {formatMoneyMinor(payments?.capturedMinor ?? 0, currency)}
              </p>
              <p className='mt-1 text-xs text-slate-600'>Verified Razorpay webhooks</p>
            </div>
          </div>

          {/* Rates + Refund Pending */}
          <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4'>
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

            <div className='rounded-xl border border-amber-300 bg-amber-50 p-5 shadow-sm'>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-xs font-semibold text-amber-950'>Refund Pending</span>
                <span className='flex h-8 w-8 items-center justify-center rounded-lg border border-amber-300 bg-white text-amber-900'>
                  <RotateCcw className='h-4 w-4' aria-hidden='true' />
                </span>
              </div>
              <p className='mt-2 text-2xl font-bold text-amber-950 tabular-nums'>
                {formatMoneyMinor(payments?.refundPendingMinor ?? 0, currency)}
              </p>
              <p className='mt-2 text-xs text-amber-900'>
                Late payments &amp; eligible cancellations awaiting reconciliation.
              </p>
            </div>
          </div>

          {/* Recent Audit Events Table */}
          <section className='overflow-hidden rounded-xl border border-slate-300/80 bg-white shadow-sm'>
            <div className='flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4'>
              <div className='flex items-center gap-2'>
                <ShieldCheck className='h-4 w-4 text-blue-700' aria-hidden='true' />
                <h2 className='text-sm font-bold text-slate-900'>
                  Recent Audit Events (Append-Only)
                </h2>
              </div>
              <span className='rounded-full border border-slate-300/80 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-800 tabular-nums'>
                {recentEvents.length} {recentEvents.length === 1 ? 'event' : 'events'}
              </span>
            </div>

            {recentEvents.length === 0 ? (
              <div className='p-10 text-center'>
                <p className='text-sm font-semibold text-slate-900'>No audit events recorded</p>
                <p className='mt-1 text-xs text-slate-600'>
                  State changes inside the selected window will appear here automatically.
                </p>
              </div>
            ) : (
              <div className='overflow-x-auto'>
                <table className='w-full min-w-[680px] text-left text-xs'>
                  <thead className='border-b border-slate-300/80 bg-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-800'>
                    <tr>
                      <th className='px-5 py-3'>Action</th>
                      <th className='px-4 py-3'>Actor Role</th>
                      <th className='px-4 py-3'>Entity</th>
                      <th className='px-4 py-3'>Request ID</th>
                      <th className='px-5 py-3'>Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className='divide-y divide-slate-200 text-slate-700'>
                    {recentEvents.map((evt) => {
                      const roleBadge =
                        ROLE_BADGE_MAP[evt.actorRole] ||
                        'border-slate-300/80 bg-slate-100 text-slate-800'
                      return (
                        <tr key={evt.id} className='hover:bg-slate-50 transition'>
                          <td className='px-5 py-3 font-semibold text-slate-900 whitespace-nowrap'>
                            {evt.action}
                          </td>
                          <td className='px-4 py-3 whitespace-nowrap'>
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${roleBadge}`}
                            >
                              {evt.actorRole}
                            </span>
                          </td>
                          <td className='px-4 py-3 whitespace-nowrap'>
                            <span className='font-semibold text-slate-900'>{evt.entityType}</span>
                            {evt.entityId && (
                              <span className='ml-1.5 font-mono text-[11px] text-slate-600'>
                                #{String(evt.entityId).slice(-6)}
                              </span>
                            )}
                          </td>
                          <td className='px-4 py-3 font-mono text-[11px] text-slate-600 whitespace-nowrap'>
                            {evt.requestId || '—'}
                          </td>
                          <td className='px-5 py-3 text-slate-700 tabular-nums whitespace-nowrap'>
                            {formatUtcDateTime(evt.createdAt)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

export default Dashboard
