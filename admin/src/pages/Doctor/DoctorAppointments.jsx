import { useCallback, useContext, useEffect, useState } from 'react'
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  FileText,
  Plus,
  RefreshCw,
  Trash2,
  UserX,
  X,
  XCircle,
} from 'lucide-react'
import { DoctorContext } from '../../context/DoctorContext'
import { AppContext } from '../../context/AppContext'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const STATUS_FILTERS = [
  { key: '', label: 'All' },
  { key: 'HELD', label: 'Held' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'CANCELLED', label: 'Cancelled' },
  { key: 'NO_SHOW', label: 'No-Show' },
]

const STATUS_BADGE_MAP = {
  HELD: 'border-amber-300 bg-amber-50 text-amber-950',
  CONFIRMED: 'border-blue-300 bg-blue-50 text-blue-950',
  COMPLETED: 'border-slate-300/80 bg-slate-100 text-slate-800',
  CANCELLED: 'border-rose-300 bg-rose-50 text-rose-900',
  NO_SHOW: 'border-rose-300 bg-rose-50 text-rose-900',
}

const STATUS_DOT_MAP = {
  HELD: 'bg-amber-700',
  CONFIRMED: 'bg-blue-600',
  COMPLETED: 'bg-slate-500',
  CANCELLED: 'bg-rose-700',
  NO_SHOW: 'bg-rose-700',
}

const PAYMENT_BADGE_MAP = {
  NOT_REQUIRED: 'border-slate-300/80 bg-slate-100 text-slate-800',
  PENDING: 'border-amber-300 bg-amber-50 text-amber-950',
  PAID: 'border-blue-300 bg-blue-50 text-blue-950',
  REFUND_PENDING: 'border-amber-300 bg-amber-50 text-amber-950',
  REFUNDED: 'border-slate-300/80 bg-slate-100 text-slate-800',
}

function emptyMedicineRow() {
  return { name: '', dosage: '', frequency: '', duration: '', instructions: '' }
}

const DoctorAppointments = () => {
  const {
    dToken,
    appointments,
    getAppointments,
    completeAppointment,
    issuePrescription,
    markNoShow,
    cancelAppointment,
  } = useContext(DoctorContext)
  const { formatMoneyMinor, formatUtcDateTime } = useContext(AppContext)

  const [statusFilter, setStatusFilter] = useState('')
  const [loading, setLoading] = useState(false)
  const [actionState, setActionState] = useState({ id: '', type: '' })
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [diagnosisFreeText, setDiagnosisFreeText] = useState('')
  const [medicines, setMedicines] = useState([emptyMedicineRow()])
  const [overrideEarly, setOverrideEarly] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [inlineError, setInlineError] = useState('')

  const loadList = useCallback(
    async (filter) => {
      if (!dToken) return
      setLoading(true)
      try {
        await getAppointments(filter ? { status: filter } : {})
      } finally {
        setLoading(false)
      }
    },
    [dToken, getAppointments],
  )

  useEffect(() => {
    if (dToken) {
      loadList(statusFilter)
    }
  }, [dToken, statusFilter, loadList])

  const resetPanel = () => {
    setActionState({ id: '', type: '' })
    setReason('')
    setNotes('')
    setDiagnosisFreeText('')
    setMedicines([emptyMedicineRow()])
    setOverrideEarly(false)
    setInlineError('')
  }

  const openPanel = (id, type) => {
    if (actionState.id === id && actionState.type === type) {
      resetPanel()
      return
    }
    setActionState({ id, type })
    setReason('')
    setNotes('')
    setDiagnosisFreeText('')
    setMedicines([emptyMedicineRow()])
    setOverrideEarly(false)
    setInlineError('')
  }

  const updateMedicine = (index, field, value) => {
    setMedicines((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row)))
  }

  const addMedicineRow = () => {
    setMedicines((prev) => (prev.length >= 25 ? prev : [...prev, emptyMedicineRow()]))
  }

  const removeMedicineRow = (index) => {
    setMedicines((prev) => (prev.length <= 1 ? [emptyMedicineRow()] : prev.filter((_, idx) => idx !== index)))
  }

  const buildMedicinesPayload = () =>
    medicines
      .filter((row) => row.name.trim())
      .map((row) => ({
        name: row.name.trim(),
        dosage: row.dosage.trim() || 'As directed',
        frequency: row.frequency.trim() || 'Once daily',
        duration: row.duration.trim() || '3 days',
        ...(row.instructions.trim() ? { instructions: row.instructions.trim() } : {}),
      }))

  const handleActionSubmit = async (apptId) => {
    if (submitting) return
    setInlineError('')

    if ((actionState.type === 'cancel' || actionState.type === 'no-show') && !reason.trim()) {
      setInlineError(
        actionState.type === 'no-show'
          ? 'Please enter a reason to record this no-show.'
          : 'Please enter a cancellation reason.',
      )
      return
    }

    setSubmitting(true)
    try {
      let ok = false
      if (actionState.type === 'cancel') {
        ok = await cancelAppointment(apptId, reason)
      } else if (actionState.type === 'no-show') {
        ok = await markNoShow(apptId, reason)
      } else if (actionState.type === 'complete') {
        ok = await completeAppointment(apptId, {
          diagnosisFreeText: diagnosisFreeText.trim(),
          notes: notes.trim(),
          medicines: buildMedicinesPayload(),
          overrideEarlyCompletion: overrideEarly,
        })
      } else if (actionState.type === 'rx') {
        const rx = await issuePrescription(apptId, {
          diagnosisFreeText: diagnosisFreeText.trim(),
          notes: notes.trim(),
          medicines: buildMedicinesPayload(),
        })
        ok = Boolean(rx)
      }
      if (ok) {
        resetPanel()
        if (statusFilter) {
          await loadList(statusFilter)
        }
      }
    } finally {
      setSubmitting(false)
    }
  }

  const inputClass = `w-full rounded-xl border border-slate-300/80 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-600 ${FOCUS_RING}`

  return (
    <div className='p-5 sm:p-8 max-w-6xl mx-auto space-y-6'>
      {/* Header */}
      <div className='flex flex-wrap items-end justify-between gap-4 border-b border-slate-300/80 pb-5'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Clinical queue
          </p>
          <h1 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            Assigned Appointments
          </h1>
          <p className='mt-1 text-xs sm:text-sm text-slate-700'>
            Complete visits, issue versioned prescriptions, or record cancellations and no-shows.
          </p>
        </div>

        <button
          type='button'
          onClick={() => loadList(statusFilter)}
          disabled={loading}
          className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-slate-50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden='true' />
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {/* Status filter pills */}
      <div className='flex flex-wrap items-center gap-2' role='group' aria-label='Filter by status'>
        {STATUS_FILTERS.map((opt) => {
          const active = statusFilter === opt.key
          return (
            <button
              key={opt.key || 'all'}
              type='button'
              aria-pressed={active}
              onClick={() => setStatusFilter(opt.key)}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${FOCUS_RING} ${
                active
                  ? 'border-blue-700 bg-blue-700 text-white shadow-sm'
                  : 'border-slate-300/80 bg-white text-slate-800 hover:border-blue-500 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          )
        })}
      </div>

      {/* Appointment list */}
      {loading && appointments.length === 0 ? (
        <div className='space-y-4 animate-pulse'>
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className='h-28 rounded-xl border border-slate-300/80 bg-white' />
          ))}
        </div>
      ) : appointments.length === 0 ? (
        <div className='rounded-xl border border-slate-300/80 bg-white p-12 text-center shadow-sm'>
          <CalendarClock className='mx-auto h-10 w-10 text-slate-600' aria-hidden='true' />
          <p className='mt-3 text-base font-bold text-slate-900'>No appointments found</p>
          <p className='mt-1 text-sm text-slate-600'>
            {statusFilter
              ? `No ${statusFilter.toLowerCase().replace('_', '-')} visits assigned to your account.`
              : 'New patient bookings will appear here automatically.'}
          </p>
        </div>
      ) : (
        <div className='space-y-4'>
          {appointments.map((item) => {
            const isExpanded = actionState.id === item.id
            const statusClass =
              STATUS_BADGE_MAP[item.status] || 'border-slate-300/80 bg-slate-100 text-slate-800'
            const statusDot = STATUS_DOT_MAP[item.status] || 'bg-slate-500'
            const payClass =
              PAYMENT_BADGE_MAP[item.paymentStatus] || 'border-slate-300/80 bg-slate-100 text-slate-800'

            return (
              <article
                key={item.id}
                className='rounded-xl border border-slate-300/80 bg-white p-5 shadow-sm transition hover:border-blue-400'
              >
                <div className='flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4'>
                  <div className='space-y-2 min-w-0'>
                    <div className='flex flex-wrap items-center gap-2.5'>
                      <h2 className='text-base font-bold text-slate-900'>
                        {item.snapshots?.patientName || 'Patient'}
                      </h2>
                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusClass}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} aria-hidden='true' />
                        {item.status.replace('_', '-')}
                      </span>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${payClass}`}>
                        Payment: {item.paymentStatus.replace('_', ' ')}
                      </span>
                    </div>

                    <div className='flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700 tabular-nums'>
                      <span>{formatUtcDateTime(item.startAt, item.timezone)}</span>
                      <span className='font-bold text-slate-900'>
                        {formatMoneyMinor(item.feeMinor, item.currency)}
                      </span>
                      <span className='font-mono text-[11px] text-slate-600'>
                        #{String(item.id).slice(-6)}
                      </span>
                    </div>
                  </div>

                  <div className='flex flex-wrap gap-2 shrink-0'>
                    {item.status === 'CONFIRMED' && (
                      <>
                        <button
                          type='button'
                          onClick={() => openPanel(item.id, 'complete')}
                          className={`inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-800 transition cursor-pointer ${FOCUS_RING}`}
                        >
                          <CheckCircle2 className='h-3.5 w-3.5' aria-hidden='true' />
                          Complete Visit
                        </button>
                        <button
                          type='button'
                          onClick={() => openPanel(item.id, 'no-show')}
                          className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 transition cursor-pointer ${FOCUS_RING}`}
                        >
                          <UserX className='h-3.5 w-3.5' aria-hidden='true' />
                          No-Show
                        </button>
                      </>
                    )}

                    {item.status === 'COMPLETED' && (
                      <button
                        type='button'
                        onClick={() => openPanel(item.id, 'rx')}
                        className={`inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-900 hover:bg-blue-100 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        <FileText className='h-3.5 w-3.5' aria-hidden='true' />
                        Issue Prescription
                      </button>
                    )}

                    {(item.status === 'HELD' || item.status === 'CONFIRMED') && (
                      <button
                        type='button'
                        onClick={() => openPanel(item.id, 'cancel')}
                        className='inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs font-semibold text-rose-900 hover:bg-rose-800 hover:text-white transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2'
                      >
                        <XCircle className='h-3.5 w-3.5' aria-hidden='true' />
                        Cancel
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className='mt-4 rounded-xl border border-slate-300/80 bg-slate-100 p-4 space-y-4'>
                    <div className='flex items-center justify-between gap-2 border-b border-slate-300/80 pb-2.5'>
                      <h3 className='text-xs font-bold uppercase tracking-wider text-slate-900'>
                        {actionState.type === 'complete'
                          ? 'Complete Consultation & Optional Prescription'
                          : actionState.type === 'rx'
                            ? 'Issue Revised Prescription'
                            : actionState.type === 'no-show'
                              ? 'Mark Appointment as No-Show'
                              : 'Cancel Appointment'}
                      </h3>
                      <button
                        type='button'
                        aria-label='Close action drawer'
                        onClick={resetPanel}
                        className={`rounded-lg p-1 text-slate-700 hover:bg-slate-200 hover:text-slate-900 cursor-pointer ${FOCUS_RING}`}
                      >
                        <X className='h-4 w-4' aria-hidden='true' />
                      </button>
                    </div>

                    {inlineError && (
                      <div
                        role='alert'
                        className='flex items-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900'
                      >
                        <AlertCircle className='h-4 w-4 shrink-0 text-rose-800' aria-hidden='true' />
                        {inlineError}
                      </div>
                    )}

                    {(actionState.type === 'cancel' || actionState.type === 'no-show') && (
                      <div>
                        <label
                          htmlFor={`reason-${item.id}`}
                          className='block text-xs font-semibold text-slate-800 mb-1'
                        >
                          {actionState.type === 'no-show'
                            ? 'Required reason (allowed after 15-minute grace period)'
                            : 'Required cancellation reason'}
                        </label>
                        <input
                          id={`reason-${item.id}`}
                          type='text'
                          maxLength={300}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          className={inputClass}
                          placeholder={
                            actionState.type === 'no-show'
                              ? 'Patient did not arrive within 15 min of start time'
                              : 'Enter cancellation reason'
                          }
                        />
                      </div>
                    )}

                    {(actionState.type === 'complete' || actionState.type === 'rx') && (
                      <div className='space-y-3'>
                        <div className='grid grid-cols-1 md:grid-cols-2 gap-3'>
                          <div>
                            <label
                              htmlFor={`diag-${item.id}`}
                              className='block text-xs font-semibold text-slate-800 mb-1'
                            >
                              Visit summary / free-text note (optional)
                            </label>
                            <input
                              id={`diag-${item.id}`}
                              type='text'
                              maxLength={1000}
                              value={diagnosisFreeText}
                              onChange={(e) => setDiagnosisFreeText(e.target.value)}
                              className={inputClass}
                              placeholder='Brief summary note'
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`notes-${item.id}`}
                              className='block text-xs font-semibold text-slate-800 mb-1'
                            >
                              Consultation notes (optional)
                            </label>
                            <textarea
                              id={`notes-${item.id}`}
                              rows={2}
                              maxLength={2000}
                              value={notes}
                              onChange={(e) => setNotes(e.target.value)}
                              className={inputClass}
                              placeholder='Follow-up advice or remarks'
                            />
                          </div>
                        </div>

                        <div className='space-y-2'>
                          <div className='flex items-center justify-between'>
                            <p className='text-xs font-semibold text-slate-900'>
                              Medicines (optional)
                            </p>
                            <button
                              type='button'
                              onClick={addMedicineRow}
                              disabled={medicines.length >= 25}
                              className={`inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50 cursor-pointer ${FOCUS_RING}`}
                            >
                              <Plus className='h-3 w-3' aria-hidden='true' />
                              Add row
                            </button>
                          </div>

                          {medicines.map((row, idx) => (
                            <div
                              key={idx}
                              className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1.3fr_auto] gap-2 items-center'
                            >
                              <input
                                aria-label={`Medicine ${idx + 1} name`}
                                placeholder='Medicine name'
                                value={row.name}
                                onChange={(e) => updateMedicine(idx, 'name', e.target.value)}
                                className={inputClass}
                              />
                              <input
                                aria-label={`Medicine ${idx + 1} dosage`}
                                placeholder='Dosage'
                                value={row.dosage}
                                onChange={(e) => updateMedicine(idx, 'dosage', e.target.value)}
                                className={inputClass}
                              />
                              <input
                                aria-label={`Medicine ${idx + 1} frequency`}
                                placeholder='Frequency'
                                value={row.frequency}
                                onChange={(e) => updateMedicine(idx, 'frequency', e.target.value)}
                                className={inputClass}
                              />
                              <input
                                aria-label={`Medicine ${idx + 1} duration`}
                                placeholder='Duration'
                                value={row.duration}
                                onChange={(e) => updateMedicine(idx, 'duration', e.target.value)}
                                className={inputClass}
                              />
                              <input
                                aria-label={`Medicine ${idx + 1} instructions`}
                                placeholder='Instructions (opt)'
                                value={row.instructions}
                                onChange={(e) => updateMedicine(idx, 'instructions', e.target.value)}
                                className={inputClass}
                              />
                              <button
                                type='button'
                                aria-label={`Remove medicine row ${idx + 1}`}
                                onClick={() => removeMedicineRow(idx)}
                                className='inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300/80 bg-white text-slate-700 hover:border-rose-300 hover:text-rose-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700'
                              >
                                <Trash2 className='h-3.5 w-3.5' aria-hidden='true' />
                              </button>
                            </div>
                          ))}
                        </div>

                        {actionState.type === 'complete' && (
                          <label className='inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer'>
                            <input
                              type='checkbox'
                              checked={overrideEarly}
                              onChange={(e) => setOverrideEarly(e.target.checked)}
                              className='rounded border-slate-400 text-slate-900 accent-blue-700'
                            />
                            <span>Allow early completion override (recorded in audit log)</span>
                          </label>
                        )}
                      </div>
                    )}

                    <div className='flex flex-wrap gap-2 pt-1'>
                      <button
                        type='button'
                        disabled={submitting}
                        onClick={() => handleActionSubmit(item.id)}
                        className={`rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-60 transition cursor-pointer ${
                          actionState.type === 'cancel'
                            ? 'bg-rose-800 hover:bg-rose-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700 focus-visible:ring-offset-2'
                            : `bg-blue-700 hover:bg-blue-800 ${FOCUS_RING}`
                        }`}
                      >
                        {submitting ? 'Submitting...' : 'Confirm'}
                      </button>
                      <button
                        type='button'
                        onClick={resetPanel}
                        className={`rounded-xl border border-slate-300/80 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-200 transition cursor-pointer ${FOCUS_RING}`}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default DoctorAppointments
