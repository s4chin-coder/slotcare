import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Globe,
  ImagePlus,
  Loader2,
  Mail,
  Pencil,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { AdminContext } from '../../context/AdminContext'
import { AppContext } from '../../context/AppContext'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_IMAGE_BYTES = 2 * 1024 * 1024
const SPECIALITIES = [
  'General physician',
  'Gynecologist',
  'Dermatologist',
  'Pediatricians',
  'Neurologist',
  'Gastroenterologist',
]

function getInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter((p) => p && !/^dr\.?$/i.test(p))
  if (parts.length === 0) return 'DR'
  return parts
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('')
}

function DoctorAvatar({ src, name }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <span className='flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 border border-blue-200 text-xl font-bold text-blue-800'>
        {getInitials(name)}
      </span>
    )
  }
  return (
    <img
      className='h-full w-full object-cover object-top'
      src={src}
      alt={name ? `Portrait of ${name}` : 'Doctor portrait'}
      onError={() => setFailed(true)}
    />
  )
}

const DoctorsList = () => {
  const { aToken, getAdminDoctors, updateDoctor, updateDoctorAvailability, removeDoctor } =
    useContext(AdminContext)
  const { formatMoneyMinor } = useContext(AppContext)

  const [items, setItems] = useState([])
  const [pagination, setPagination] = useState({ page: 1, limit: 12, total: 0, totalPages: 0 })
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [includeDeleted, setIncludeDeleted] = useState(false)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [listError, setListError] = useState('')

  // Edit modal state
  const [editTarget, setEditTarget] = useState(null)
  const [editDraft, setEditDraft] = useState(null)
  const [editImageFile, setEditImageFile] = useState(null)
  const [editImagePreview, setEditImagePreview] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState('')
  const [editRequestId, setEditRequestId] = useState('')
  const [editFieldErrors, setEditFieldErrors] = useState({})
  const editFileRef = useRef(null)

  // Availability toggle state
  const [togglingId, setTogglingId] = useState('')
  const [toggleError, setToggleError] = useState(null)

  // Remove modal state
  const [removeTarget, setRemoveTarget] = useState(null)
  const [removeReason, setRemoveReason] = useState('')
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState('')
  const [lastRemovalSummary, setLastRemovalSummary] = useState(null)

  const loadDoctors = useCallback(
    async ({ targetPage = page, targetQuery = query, showRemoved = includeDeleted } = {}) => {
      if (!aToken) return
      setLoading(true)
      setListError('')
      const res = await getAdminDoctors({
        page: targetPage,
        limit: 12,
        q: targetQuery,
        includeDeleted: showRemoved,
      })
      if (res.ok) {
        setItems(res.items)
        setPagination(res.pagination)
      } else {
        setListError(
          res.error?.requestId
            ? `${res.error.message} (Ref: ${res.error.requestId})`
            : res.error?.message || 'Unable to load doctors.',
        )
      }
      setLoading(false)
    },
    [aToken, getAdminDoctors, includeDeleted, page, query],
  )

  useEffect(() => {
    loadDoctors({ targetPage: page, targetQuery: query, showRemoved: includeDeleted })
  }, [page, query, includeDeleted, loadDoctors])

  useEffect(() => {
    return () => {
      if (editImagePreview) {
        URL.revokeObjectURL(editImagePreview)
      }
    }
  }, [editImagePreview])

  const handleSearchSubmit = (event) => {
    event.preventDefault()
    setPage(1)
    setQuery(searchInput.trim())
  }

  const openEditModal = (doc) => {
    setEditTarget(doc)
    setEditDraft({
      name: doc.name || '',
      speciality: doc.speciality || SPECIALITIES[0],
      qualifications: doc.qualifications || '',
      experienceYears: String(doc.experienceYears ?? 0),
      feeInr: String((doc.consultationFeeMinor ?? 0) / 100),
      timezone: doc.timezone || 'Asia/Kolkata',
      line1: doc.address?.line1 || '',
      line2: doc.address?.line2 || '',
      city: doc.address?.city || '',
      state: doc.address?.state || '',
      postalCode: doc.address?.postalCode || '',
      about: doc.about || '',
    })
    setEditImageFile(null)
    if (editImagePreview) URL.revokeObjectURL(editImagePreview)
    setEditImagePreview('')
    setEditError('')
    setEditRequestId('')
    setEditFieldErrors({})
  }

  const closeEditModal = () => {
    if (editImagePreview) URL.revokeObjectURL(editImagePreview)
    setEditTarget(null)
    setEditDraft(null)
    setEditImageFile(null)
    setEditImagePreview('')
    setEditError('')
    setEditRequestId('')
    setEditFieldErrors({})
  }

  const handleEditImageChange = (event) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setEditFieldErrors((prev) => ({
        ...prev,
        image: ['Only JPEG, PNG, and WebP images are allowed.'],
      }))
      return
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setEditFieldErrors((prev) => ({
        ...prev,
        image: ['Image must be 2 MB or smaller.'],
      }))
      return
    }
    if (editImagePreview) URL.revokeObjectURL(editImagePreview)
    setEditFieldErrors((prev) => {
      const next = { ...prev }
      delete next.image
      return next
    })
    setEditImageFile(file)
    setEditImagePreview(URL.createObjectURL(file))
  }

  const handleSaveEdit = async (event) => {
    event.preventDefault()
    if (!editTarget || !editDraft || editSaving) return

    setEditError('')
    setEditRequestId('')
    setEditFieldErrors({})

    const feeNumeric = Number(editDraft.feeInr)
    if (!Number.isFinite(feeNumeric) || feeNumeric <= 0) {
      setEditFieldErrors({ consultationFeeMinor: ['Enter a valid fee greater than 0 INR.'] })
      setEditError('Review the highlighted fields.')
      return
    }

    const expNumeric = Number(editDraft.experienceYears)
    if (!Number.isInteger(expNumeric) || expNumeric < 0 || expNumeric > 80) {
      setEditFieldErrors({ experienceYears: ['Experience must be a whole number 0–80.'] })
      setEditError('Review the highlighted fields.')
      return
    }

    setEditSaving(true)
    try {
      const feeMinor = Math.round(feeNumeric * 100)
      const addressObj = {
        line1: editDraft.line1.trim(),
        line2: editDraft.line2.trim(),
        city: editDraft.city.trim(),
        state: editDraft.state.trim(),
        postalCode: editDraft.postalCode.trim(),
      }

      let payload
      if (editImageFile) {
        const fd = new FormData()
        fd.append('image', editImageFile)
        fd.append('name', editDraft.name.trim())
        fd.append('speciality', editDraft.speciality.trim())
        fd.append('qualifications', editDraft.qualifications.trim())
        fd.append('experienceYears', String(expNumeric))
        fd.append('consultationFeeMinor', String(feeMinor))
        fd.append('timezone', editDraft.timezone.trim())
        fd.append('about', editDraft.about.trim())
        fd.append('address', JSON.stringify(addressObj))
        payload = fd
      } else {
        payload = {
          name: editDraft.name.trim(),
          speciality: editDraft.speciality.trim(),
          qualifications: editDraft.qualifications.trim(),
          experienceYears: expNumeric,
          consultationFeeMinor: feeMinor,
          timezone: editDraft.timezone.trim(),
          about: editDraft.about.trim(),
          address: addressObj,
        }
      }

      const res = await updateDoctor(editTarget.id, payload)
      if (!res.ok) {
        setEditError(res.error?.message || 'Unable to update doctor.')
        setEditRequestId(res.error?.requestId || '')
        setEditFieldErrors(res.error?.fieldErrors || {})
        return
      }

      closeEditModal()
      await loadDoctors()
    } finally {
      setEditSaving(false)
    }
  }

  const handleToggleAvailability = async (doc) => {
    if (!doc || doc.deletedAt || togglingId) return
    const nextValue = !doc.acceptingBookings
    setTogglingId(doc.id)
    setToggleError(null)
    try {
      const res = await updateDoctorAvailability(doc.id, nextValue)
      if (!res.ok) {
        setToggleError({
          doctorName: doc.name,
          message: res.error?.message || 'Unable to update availability.',
          requestId: res.error?.requestId || '',
        })
        return
      }
      if (res.doctor) {
        setItems((prev) => prev.map((row) => (row.id === doc.id ? res.doctor : row)))
      }
    } finally {
      setTogglingId('')
    }
  }

  const openRemoveModal = (doc) => {
    setRemoveTarget(doc)
    setRemoveReason('')
    setRemoveError('')
  }

  const handleConfirmRemove = async () => {
    if (!removeTarget || removing) return
    setRemoving(true)
    setRemoveError('')
    try {
      const res = await removeDoctor(removeTarget.id, removeReason)
      if (!res.ok) {
        setRemoveError(
          res.error?.requestId
            ? `${res.error.message} (Ref: ${res.error.requestId})`
            : res.error?.message || 'Unable to remove doctor.',
        )
        return
      }
      setLastRemovalSummary({
        doctorName: removeTarget.name,
        ...(res.data?.summary || {}),
      })
      setRemoveTarget(null)
      setRemoveReason('')
      await loadDoctors()
    } finally {
      setRemoving(false)
    }
  }

  const modalInputClass =
    `mt-1 w-full rounded-xl border border-slate-300/80 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 ${FOCUS_RING}`

  return (
    <div className='p-5 sm:p-8 max-w-7xl mx-auto space-y-6'>
      {/* Header */}
      <div className='flex flex-wrap items-end justify-between gap-4 border-b border-slate-300/80 pb-5'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Clinician directory
          </p>
          <h1 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            Doctor Directory
          </h1>
          <p className='mt-1 text-xs sm:text-sm text-slate-700'>
            Manage clinician profiles, booking availability, and soft-deletes. Pausing blocks new
            bookings while keeping existing appointments and doctor login active.
          </p>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Link
            to='/add-doctor'
            className={`inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-800 transition ${FOCUS_RING}`}
          >
            <UserPlus className='h-3.5 w-3.5' aria-hidden='true' />
            Add Doctor
          </Link>
          <button
            type='button'
            onClick={() => loadDoctors()}
            disabled={loading}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-slate-50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden='true' />
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className='flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-300/80 bg-white p-3.5 shadow-sm'>
        <form onSubmit={handleSearchSubmit} className='flex flex-wrap items-center gap-2 flex-1 min-w-[220px]'>
          <div className='relative flex-1 max-w-sm'>
            <Search
              aria-hidden='true'
              className='pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500'
            />
            <input
              aria-label='Search doctors by name, email, or speciality'
              type='search'
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder='Search name, email, or speciality...'
              className={`w-full rounded-xl border border-slate-300/80 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 ${FOCUS_RING}`}
            />
          </div>
          <button
            type='submit'
            className={`rounded-xl border border-slate-300/80 bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-200 transition cursor-pointer ${FOCUS_RING}`}
          >
            Search
          </button>
          {query && (
            <button
              type='button'
              onClick={() => {
                setSearchInput('')
                setQuery('')
                setPage(1)
              }}
              className='text-xs font-semibold text-blue-700 hover:underline cursor-pointer px-1'
            >
              Clear
            </button>
          )}
        </form>

        <label className='inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer'>
          <input
            type='checkbox'
            checked={includeDeleted}
            onChange={(e) => {
              setIncludeDeleted(e.target.checked)
              setPage(1)
            }}
            className='rounded border-slate-400 accent-blue-700'
          />
          Show removed doctors
        </label>
      </div>

      {/* Removal summary banner */}
      {lastRemovalSummary && (
        <div
          role='status'
          className='flex flex-wrap items-start justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-950'
        >
          <div className='flex items-start gap-2.5'>
            <CheckCircle2 className='h-4 w-4 shrink-0 text-blue-700 mt-0.5' aria-hidden='true' />
            <div>
              <p className='font-semibold'>
                {lastRemovalSummary.doctorName} was soft-deleted and removed from bookings.
              </p>
              <p className='mt-1 tabular-nums text-blue-900'>
                Cancelled HELD: <strong>{lastRemovalSummary.cancelledHeldCount ?? 0}</strong> ·
                Cancelled CONFIRMED:{' '}
                <strong>{lastRemovalSummary.cancelledConfirmedCount ?? 0}</strong> · Refund
                Pending: <strong>{lastRemovalSummary.refundPendingCount ?? 0}</strong> · Blocked
                Slots: <strong>{lastRemovalSummary.blockedSlotsCount ?? 0}</strong> · Unresolved
                Past Confirmed:{' '}
                <strong>{lastRemovalSummary.unresolvedPastConfirmedCount ?? 0}</strong>
              </p>
            </div>
          </div>
          <button
            type='button'
            onClick={() => setLastRemovalSummary(null)}
            aria-label='Dismiss summary'
            className='rounded p-1 text-blue-800 hover:bg-blue-100 cursor-pointer'
          >
            <X className='h-4 w-4' aria-hidden='true' />
          </button>
        </div>
      )}

      {toggleError && (
        <div
          role='alert'
          className='flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900'
        >
          <div className='flex items-start gap-2.5'>
            <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
            <div>
              <p className='font-semibold'>
                Could not update availability for {toggleError.doctorName}: {toggleError.message}
              </p>
              {toggleError.requestId && (
                <p className='mt-0.5 font-mono text-[11px]'>Ref: {toggleError.requestId}</p>
              )}
            </div>
          </div>
          <button
            type='button'
            onClick={() => setToggleError(null)}
            aria-label='Dismiss availability error'
            className='rounded p-1 text-rose-800 hover:bg-rose-100 cursor-pointer'
          >
            <X className='h-4 w-4' aria-hidden='true' />
          </button>
        </div>
      )}

      {listError && (
        <div
          role='alert'
          className='flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900'
        >
          <span className='inline-flex items-center gap-2'>
            <AlertCircle className='h-4 w-4 shrink-0 text-rose-800' aria-hidden='true' />
            {listError}
          </span>
          <button
            type='button'
            onClick={() => loadDoctors()}
            className='rounded-lg border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-900 hover:bg-rose-100 cursor-pointer'
          >
            Retry
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5 animate-pulse'>
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className='h-80 rounded-xl border border-slate-300/80 bg-white' />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className='rounded-xl border border-slate-300/80 bg-white p-12 text-center shadow-sm'>
          <Users className='mx-auto h-10 w-10 text-slate-500' aria-hidden='true' />
          <p className='mt-3 text-base font-bold text-slate-900'>No doctors found</p>
          <p className='mt-1 text-sm text-slate-600'>
            Try another search query or add a new clinician.
          </p>
        </div>
      ) : (
        <>
          <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5'>
            {items.map((item) => {
              const isRemoved = Boolean(item.deletedAt)
              const accepting = Boolean(item.acceptingBookings)
              return (
                <article
                  key={item.id}
                  className={`overflow-hidden rounded-xl border bg-white shadow-sm flex flex-col transition ${
                    isRemoved
                      ? 'border-rose-200 opacity-90'
                      : 'border-slate-300/80 hover:border-blue-500 hover:shadow-md'
                  }`}
                >
                  <div className='aspect-[4/3] w-full bg-slate-50 border-b border-slate-200 overflow-hidden flex items-center justify-center'>
                    <DoctorAvatar src={item.profileImage} name={item.name} />
                  </div>

                  <div className='p-4 space-y-2.5 flex-1 flex flex-col'>
                    <div className='flex items-center justify-between gap-2'>
                      {isRemoved ? (
                        <span
                          title='Removed doctors cannot be re-enabled.'
                          className='inline-flex items-center gap-1.5 rounded-full border border-rose-300 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-900'
                        >
                          <span className='h-1.5 w-1.5 rounded-full bg-rose-700' />
                          Removed
                        </span>
                      ) : (
                        <>
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              accepting
                                ? 'border-blue-200 bg-blue-50 text-blue-900'
                                : 'border-slate-300 bg-slate-100 text-slate-800'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                accepting ? 'bg-blue-600' : 'bg-slate-500'
                              }`}
                            />
                            {accepting ? 'Accepting bookings' : 'Bookings paused'}
                          </span>
                          <button
                            type='button'
                            role='switch'
                            aria-checked={accepting}
                            aria-label={`${accepting ? 'Pause' : 'Enable'} bookings for ${item.name}`}
                            disabled={togglingId === item.id}
                            onClick={() => handleToggleAvailability(item)}
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition cursor-pointer disabled:opacity-60 disabled:cursor-wait ${FOCUS_RING} ${
                              accepting
                                ? 'border-blue-700 bg-blue-700'
                                : 'border-slate-300 bg-slate-300'
                            }`}
                          >
                            {togglingId === item.id ? (
                              <Loader2
                                className='mx-auto h-3 w-3 animate-spin text-white'
                                aria-hidden='true'
                              />
                            ) : (
                              <span
                                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                                  accepting ? 'translate-x-4' : 'translate-x-0.5'
                                }`}
                              />
                            )}
                          </button>
                        </>
                      )}
                    </div>

                    <div>
                      <h2 className='text-base font-semibold text-slate-900 truncate'>
                        {item.name}
                      </h2>
                      <p className='text-xs text-slate-700 truncate'>{item.speciality}</p>
                      <p className='mt-1 flex items-center gap-1 text-[11px] text-slate-600 truncate'>
                        <Mail className='h-3 w-3 shrink-0 text-slate-500' aria-hidden='true' />
                        <span className='truncate'>{item.email}</span>
                      </p>
                    </div>

                    <div className='flex items-center justify-between border-t border-slate-200 pt-2.5 text-xs'>
                      <span className='rounded-full bg-slate-100 border border-slate-300/80 px-2.5 py-0.5 font-medium text-slate-800 tabular-nums'>
                        {item.experienceYears ?? 0} yrs exp
                      </span>
                      <span className='font-bold text-slate-900 tabular-nums'>
                        {formatMoneyMinor(item.consultationFeeMinor, item.currency)}
                      </span>
                    </div>

                    <p className='flex items-center gap-1.5 text-[11px] font-medium text-slate-600'>
                      <Globe className='h-3 w-3 shrink-0 text-slate-500' aria-hidden='true' />
                      <span className='truncate'>{item.timezone || 'Asia/Kolkata'}</span>
                    </p>

                    <div className='mt-auto flex items-center gap-2 pt-2 border-t border-slate-200'>
                      <button
                        type='button'
                        disabled={isRemoved}
                        onClick={() => openEditModal(item)}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300/80 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 hover:border-blue-500 hover:bg-blue-50/40 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer ${FOCUS_RING}`}
                      >
                        <Pencil className='h-3 w-3' aria-hidden='true' />
                        Edit
                      </button>
                      <button
                        type='button'
                        disabled={isRemoved}
                        onClick={() => openRemoveModal(item)}
                        className='inline-flex items-center justify-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-800 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700'
                      >
                        <Trash2 className='h-3 w-3' aria-hidden='true' />
                        Remove
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>

          {pagination.totalPages > 1 && (
            <div className='flex items-center justify-between border-t border-slate-300/80 pt-4 text-xs text-slate-700'>
              <span className='tabular-nums'>
                Page <strong>{pagination.page}</strong> of <strong>{pagination.totalPages}</strong>{' '}
                ({pagination.total} doctors)
              </span>
              <div className='flex items-center gap-2'>
                <button
                  type='button'
                  disabled={pagination.page <= 1 || loading}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  className={`inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white px-3 py-1.5 font-semibold text-slate-900 disabled:opacity-40 cursor-pointer ${FOCUS_RING}`}
                >
                  <ChevronLeft className='h-3.5 w-3.5' aria-hidden='true' />
                  Prev
                </button>
                <button
                  type='button'
                  disabled={pagination.page >= pagination.totalPages || loading}
                  onClick={() => setPage((prev) => prev + 1)}
                  className={`inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white px-3 py-1.5 font-semibold text-slate-900 disabled:opacity-40 cursor-pointer ${FOCUS_RING}`}
                >
                  Next
                  <ChevronRight className='h-3.5 w-3.5' aria-hidden='true' />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Edit Doctor Modal */}
      {editTarget && editDraft && (
        <div
          role='dialog'
          aria-modal='true'
          aria-label={`Edit ${editTarget.name}`}
          className='fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4'
        >
          <form
            onSubmit={handleSaveEdit}
            noValidate
            className='w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-300/80 bg-white p-6 shadow-xl space-y-5'
          >
            <div className='flex items-center justify-between border-b border-slate-200 pb-3'>
              <h2 className='text-lg font-bold text-slate-900'>Edit Doctor Profile</h2>
              <button
                type='button'
                onClick={closeEditModal}
                aria-label='Close edit dialog'
                className={`rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                <X className='h-4 w-4' aria-hidden='true' />
              </button>
            </div>

            {editError && (
              <div
                role='alert'
                className='flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900'
              >
                <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
                <div>
                  <p className='font-semibold'>{editError}</p>
                  {editRequestId && (
                    <p className='mt-0.5 font-mono text-[11px]'>Ref: {editRequestId}</p>
                  )}
                </div>
              </div>
            )}

            <div className='flex flex-wrap items-center gap-4'>
              <div className='h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-slate-300/80 bg-slate-50 flex items-center justify-center'>
                {editImagePreview ? (
                  <img
                    src={editImagePreview}
                    alt='Replacement preview'
                    className='h-full w-full object-cover object-top'
                  />
                ) : (
                  <DoctorAvatar src={editTarget.profileImage} name={editTarget.name} />
                )}
              </div>
              <div className='space-y-1'>
                <label
                  htmlFor='edit-doc-image'
                  className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-300/80 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 hover:border-blue-500 cursor-pointer ${FOCUS_RING}`}
                >
                  <ImagePlus className='h-3.5 w-3.5 text-blue-700' aria-hidden='true' />
                  Replace photo (optional)
                </label>
                <input
                  ref={editFileRef}
                  id='edit-doc-image'
                  type='file'
                  accept='image/jpeg,image/png,image/webp'
                  onChange={handleEditImageChange}
                  className='sr-only'
                />
                {editFieldErrors.image?.[0] && (
                  <p className='text-xs font-medium text-rose-800'>{editFieldErrors.image[0]}</p>
                )}
              </div>
            </div>

            <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
              <div>
                <label htmlFor='edit-name' className='block text-xs font-semibold text-slate-800'>
                  Full name
                </label>
                <input
                  id='edit-name'
                  type='text'
                  value={editDraft.name}
                  onChange={(e) => setEditDraft((p) => ({ ...p, name: e.target.value }))}
                  className={modalInputClass}
                />
                {editFieldErrors.name?.[0] && (
                  <p className='mt-1 text-xs text-rose-800'>{editFieldErrors.name[0]}</p>
                )}
              </div>
              <div>
                <label htmlFor='edit-spec' className='block text-xs font-semibold text-slate-800'>
                  Speciality
                </label>
                <select
                  id='edit-spec'
                  value={editDraft.speciality}
                  onChange={(e) => setEditDraft((p) => ({ ...p, speciality: e.target.value }))}
                  className={modalInputClass}
                >
                  {SPECIALITIES.map((spec) => (
                    <option key={spec} value={spec}>
                      {spec}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor='edit-qual' className='block text-xs font-semibold text-slate-800'>
                  Qualifications
                </label>
                <input
                  id='edit-qual'
                  type='text'
                  value={editDraft.qualifications}
                  onChange={(e) => setEditDraft((p) => ({ ...p, qualifications: e.target.value }))}
                  className={modalInputClass}
                />
              </div>
              <div>
                <label htmlFor='edit-exp' className='block text-xs font-semibold text-slate-800'>
                  Experience (years)
                </label>
                <input
                  id='edit-exp'
                  type='number'
                  min={0}
                  max={80}
                  value={editDraft.experienceYears}
                  onChange={(e) => setEditDraft((p) => ({ ...p, experienceYears: e.target.value }))}
                  className={`${modalInputClass} tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor='edit-fee' className='block text-xs font-semibold text-slate-800'>
                  Fee (INR)
                </label>
                <input
                  id='edit-fee'
                  type='number'
                  min={1}
                  step='0.01'
                  value={editDraft.feeInr}
                  onChange={(e) => setEditDraft((p) => ({ ...p, feeInr: e.target.value }))}
                  className={`${modalInputClass} tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor='edit-tz' className='block text-xs font-semibold text-slate-800'>
                  Timezone
                </label>
                <input
                  id='edit-tz'
                  type='text'
                  value={editDraft.timezone}
                  onChange={(e) => setEditDraft((p) => ({ ...p, timezone: e.target.value }))}
                  className={modalInputClass}
                />
              </div>
              <input
                aria-label='Address line 1'
                placeholder='Address line 1'
                value={editDraft.line1}
                onChange={(e) => setEditDraft((p) => ({ ...p, line1: e.target.value }))}
                className={modalInputClass}
              />
              <input
                aria-label='Address line 2'
                placeholder='Address line 2'
                value={editDraft.line2}
                onChange={(e) => setEditDraft((p) => ({ ...p, line2: e.target.value }))}
                className={modalInputClass}
              />
              <input
                aria-label='City'
                placeholder='City'
                value={editDraft.city}
                onChange={(e) => setEditDraft((p) => ({ ...p, city: e.target.value }))}
                className={modalInputClass}
              />
              <div className='grid grid-cols-2 gap-2'>
                <input
                  aria-label='State'
                  placeholder='State'
                  value={editDraft.state}
                  onChange={(e) => setEditDraft((p) => ({ ...p, state: e.target.value }))}
                  className={modalInputClass}
                />
                <input
                  aria-label='Postal code'
                  placeholder='Postal code'
                  value={editDraft.postalCode}
                  onChange={(e) => setEditDraft((p) => ({ ...p, postalCode: e.target.value }))}
                  className={modalInputClass}
                />
              </div>
            </div>

            <div>
              <label htmlFor='edit-about' className='block text-xs font-semibold text-slate-800'>
                About
              </label>
              <textarea
                id='edit-about'
                rows={3}
                value={editDraft.about}
                onChange={(e) => setEditDraft((p) => ({ ...p, about: e.target.value }))}
                className={modalInputClass}
              />
            </div>

            <div className='flex justify-end gap-2 border-t border-slate-200 pt-4'>
              <button
                type='button'
                disabled={editSaving}
                onClick={closeEditModal}
                className={`rounded-xl border border-slate-300/80 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
              >
                Cancel
              </button>
              <button
                type='submit'
                disabled={editSaving}
                className={`inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 cursor-pointer ${FOCUS_RING}`}
              >
                {editSaving && <Loader2 className='h-3.5 w-3.5 animate-spin' aria-hidden='true' />}
                {editSaving ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Soft Delete Confirmation Modal */}
      {removeTarget && (
        <div
          role='dialog'
          aria-modal='true'
          aria-label={`Remove ${removeTarget.name}`}
          className='fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4'
        >
          <div className='w-full max-w-lg rounded-2xl border border-rose-300 bg-white p-6 shadow-xl space-y-4'>
            <div className='flex items-start gap-3'>
              <span className='flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-300 bg-rose-50 text-rose-800'>
                <ShieldAlert className='h-5 w-5' aria-hidden='true' />
              </span>
              <div>
                <h2 className='text-base font-bold text-slate-900'>
                  Remove {removeTarget.name}?
                </h2>
                <p className='mt-1 text-xs leading-relaxed text-slate-700'>
                  This soft-deletes the doctor atomically: preserves all appointment history,
                  disables login immediately, blocks future slots, cancels future{' '}
                  <strong>HELD</strong> &amp; <strong>CONFIRMED</strong> appointments, queues paid
                  appointments as <strong>REFUND_PENDING</strong>, and notifies affected patients.
                </p>
              </div>
            </div>

            {removeError && (
              <div
                role='alert'
                className='rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900'
              >
                {removeError}
              </div>
            )}

            <div>
              <label htmlFor='remove-reason' className='block text-xs font-semibold text-slate-800'>
                Reason (optional)
              </label>
              <input
                id='remove-reason'
                type='text'
                maxLength={300}
                value={removeReason}
                onChange={(e) => setRemoveReason(e.target.value)}
                placeholder='e.g. Left clinic schedule'
                className={modalInputClass}
              />
            </div>

            <div className='flex justify-end gap-2 border-t border-slate-200 pt-4'>
              <button
                type='button'
                disabled={removing}
                onClick={() => {
                  setRemoveTarget(null)
                  setRemoveReason('')
                  setRemoveError('')
                }}
                className={`rounded-xl border border-slate-300/80 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
              >
                Keep doctor
              </button>
              <button
                type='button'
                disabled={removing}
                onClick={handleConfirmRemove}
                className='inline-flex items-center gap-1.5 rounded-xl bg-rose-800 px-5 py-2 text-xs font-semibold text-white hover:bg-rose-900 disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700'
              >
                {removing && <Loader2 className='h-3.5 w-3.5 animate-spin' aria-hidden='true' />}
                {removing ? 'Removing...' : 'Confirm removal'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default DoctorsList
