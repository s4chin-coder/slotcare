import { useContext, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'react-toastify'
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Loader2,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Upload,
} from 'lucide-react'
import { AppContext, extractApiError } from '../context/AppContext'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const MAX_AVATAR_BYTES = 2 * 1024 * 1024

function getInitials(name) {
  if (!name || typeof name !== 'string') return 'P'
  const parts = name.trim().split(/\s+/).slice(0, 2)
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || 'P'
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatDobInput(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

function toDraft(account) {
  return {
    name: account?.name || '',
    phone: account?.phone || '',
    gender: account?.gender || 'NOT_SPECIFIED',
    dateOfBirth: formatDobInput(account?.dateOfBirth),
    address: {
      line1: account?.address?.line1 || '',
      line2: account?.address?.line2 || '',
      city: account?.address?.city || '',
      state: account?.address?.state || '',
      postalCode: account?.address?.postalCode || '',
    },
  }
}

const MyProfile = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const loginRedirectUrl = `/login?mode=signin&next=${encodeURIComponent(`${location.pathname}${location.search}`)}`
  const {
    apiClient,
    configError,
    token,
    userData,
    setUserData,
    loadUserProfileData,
    uploadProfilePhoto,
  } = useContext(AppContext)

  const [isEdit, setIsEdit] = useState(false)
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [formError, setFormError] = useState('')

  const fileInputRef = useRef(null)
  const [selectedPhoto, setSelectedPhoto] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [uploadingPhoto, setUploadingPhoto] = useState(false)
  const [photoError, setPhotoError] = useState(null)
  const [photoSuccess, setPhotoSuccess] = useState('')
  const [savedAvatarFailed, setSavedAvatarFailed] = useState(false)

  const savedAvatarSrc = userData?.profileImage || userData?.image || ''

  useEffect(() => {
    if (!configError && !token) {
      navigate(loginRedirectUrl, { replace: true })
    }
  }, [configError, token, loginRedirectUrl, navigate])

  useEffect(() => {
    setSavedAvatarFailed(false)
  }, [savedAvatarSrc])

  useEffect(() => {
    if (!selectedPhoto) {
      setPreviewUrl('')
      return undefined
    }
    const objectUrl = URL.createObjectURL(selectedPhoto)
    setPreviewUrl(objectUrl)
    return () => {
      URL.revokeObjectURL(objectUrl)
    }
  }, [selectedPhoto])

  const resetFileInput = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handlePhotoSelect = (event) => {
    const file = event.target.files?.[0]
    setPhotoSuccess('')
    if (!file) return

    if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
      setSelectedPhoto(null)
      resetFileInput()
      setPhotoError({
        message: 'Only JPEG, PNG, and WebP images are allowed.',
        fieldErrors: { image: ['Choose a JPEG, PNG, or WebP file.'] },
        requestId: '',
      })
      return
    }

    if (file.size <= 0) {
      setSelectedPhoto(null)
      resetFileInput()
      setPhotoError({
        message: 'Selected image file is empty.',
        fieldErrors: { image: ['Choose a non-empty image file.'] },
        requestId: '',
      })
      return
    }

    if (file.size > MAX_AVATAR_BYTES) {
      setSelectedPhoto(null)
      resetFileInput()
      setPhotoError({
        message: 'Image must be 2 MB or smaller.',
        fieldErrors: { image: ['Selected file exceeds the 2 MB size limit.'] },
        requestId: '',
      })
      return
    }

    setPhotoError(null)
    setSelectedPhoto(file)
  }

  const handleCancelPhoto = () => {
    setSelectedPhoto(null)
    setPhotoError(null)
    resetFileInput()
  }

  const handleUploadPhoto = async () => {
    if (!selectedPhoto || uploadingPhoto) return
    setUploadingPhoto(true)
    setPhotoError(null)
    setPhotoSuccess('')

    try {
      await uploadProfilePhoto(selectedPhoto)
      setSelectedPhoto(null)
      resetFileInput()
      setPhotoSuccess('Profile photo updated.')
      toast.success('Profile photo updated.')
    } catch (error) {
      const parsed = extractApiError(error)
      setPhotoError({
        message: parsed.message,
        fieldErrors: parsed.fieldErrors || {},
        requestId: parsed.requestId || '',
      })
      toast.error(parsed.message)
    } finally {
      setUploadingPhoto(false)
    }
  }

  const startEdit = () => {
    setDraft(toDraft(userData))
    setFieldErrors({})
    setFormError('')
    setIsEdit(true)
  }

  const cancelEdit = () => {
    setDraft(null)
    setFieldErrors({})
    setFormError('')
    setIsEdit(false)
  }

  const saveProfile = async (event) => {
    event.preventDefault()
    if (!draft || saving) return

    setSaving(true)
    setFieldErrors({})
    setFormError('')

    try {
      const { data } = await apiClient.patch('/api/v1/auth/me', {
        name: draft.name.trim(),
        phone: draft.phone.trim(),
        gender: draft.gender,
        dateOfBirth: draft.dateOfBirth || null,
        address: {
          line1: draft.address.line1.trim(),
          line2: draft.address.line2.trim(),
          city: draft.address.city.trim(),
          state: draft.address.state.trim(),
          postalCode: draft.address.postalCode.trim(),
        },
      })

      const updated = data?.data?.account
      if (updated) {
        setUserData({ ...updated, image: updated.profileImage || '' })
      } else {
        await loadUserProfileData()
      }
      toast.success('Profile updated.')
      setIsEdit(false)
      setDraft(null)
    } catch (error) {
      const parsed = extractApiError(error)
      setFormError(parsed.requestId ? `${parsed.message} (Ref: ${parsed.requestId})` : parsed.message)
      setFieldErrors(parsed.fieldErrors)
      toast.error(parsed.message)
    } finally {
      setSaving(false)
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

  if (!userData) {
    return (
      <div className='py-10 max-w-2xl mx-auto animate-pulse'>
        <div className='rounded-xl border border-slate-300/80 bg-white p-6 space-y-4'>
          <div className='flex items-center gap-4'>
            <div className='h-20 w-20 rounded-xl bg-slate-100' />
            <div className='space-y-2 flex-1'>
              <div className='h-6 w-48 rounded bg-slate-100' />
              <div className='h-4 w-32 rounded bg-slate-100' />
            </div>
          </div>
          <div className='h-32 w-full rounded-xl bg-slate-100' />
        </div>
      </div>
    )
  }

  const view = isEdit && draft ? draft : toDraft(userData)
  const inputClass = `w-full rounded-xl border border-slate-300/80 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-600 ${FOCUS_RING}`

  return (
    <div className='py-8 sm:py-10 max-w-2xl mx-auto'>
      <div className='flex flex-wrap items-end justify-between gap-4 border-b border-slate-300/80 pb-5'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>Account</p>
          <h1 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            My Profile
          </h1>
        </div>

        {!isEdit && (
          <button
            type='button'
            onClick={startEdit}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-4 py-2 text-sm font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-slate-50 transition cursor-pointer ${FOCUS_RING}`}
          >
            <Pencil className='h-4 w-4' aria-hidden='true' />
            Edit profile
          </button>
        )}
      </div>

      <div className='mt-6 rounded-xl border border-slate-300/80 bg-white p-6 sm:p-8 shadow-sm space-y-6'>
        {/* Profile photo uploader — independent from text profile form */}
        <section
          aria-label='Profile photo'
          className='border-b border-slate-200 pb-6 space-y-4'
        >
          <div className='flex flex-col sm:flex-row sm:items-center gap-5'>
            <div className='relative shrink-0'>
              {previewUrl ? (
                <img
                  className='h-20 w-20 rounded-xl object-cover border-2 border-blue-500 bg-slate-50'
                  src={previewUrl}
                  alt='Selected profile photo preview'
                />
              ) : savedAvatarSrc && !savedAvatarFailed ? (
                <img
                  className='h-20 w-20 rounded-xl object-cover border border-slate-300/80 bg-slate-50'
                  src={savedAvatarSrc}
                  onError={() => setSavedAvatarFailed(true)}
                  alt={userData.name ? `${userData.name} avatar` : 'User avatar'}
                />
              ) : (
                <span
                  aria-label={userData.name ? `${userData.name} initials` : 'User initials'}
                  className='flex h-20 w-20 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-xl font-bold text-blue-800'
                >
                  {getInitials(userData.name)}
                </span>
              )}
            </div>

            <div className='min-w-0 flex-1 space-y-2'>
              {!isEdit && (
                <div>
                  <h2 className='text-xl font-bold text-slate-900 truncate'>{userData.name}</h2>
                  <p className='mt-0.5 text-sm text-slate-600 break-all'>{userData.email}</p>
                </div>
              )}

              <div className='flex flex-wrap items-center gap-2.5 pt-0.5'>
                <input
                  ref={fileInputRef}
                  id='profile-photo-input'
                  type='file'
                  accept='image/jpeg,image/png,image/webp'
                  onChange={handlePhotoSelect}
                  disabled={uploadingPhoto}
                  className='sr-only'
                />
                <label
                  htmlFor='profile-photo-input'
                  className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-slate-50 transition cursor-pointer ${
                    uploadingPhoto ? 'opacity-60 pointer-events-none' : ''
                  } ${FOCUS_RING}`}
                >
                  <Camera className='h-3.5 w-3.5 text-blue-700' aria-hidden='true' />
                  {selectedPhoto ? 'Change photo' : savedAvatarSrc ? 'Replace photo' : 'Choose photo'}
                </label>

                {selectedPhoto && (
                  <>
                    <button
                      type='button'
                      onClick={handleUploadPhoto}
                      disabled={uploadingPhoto}
                      className={`inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
                    >
                      {uploadingPhoto ? (
                        <Loader2 className='h-3.5 w-3.5 animate-spin' aria-hidden='true' />
                      ) : (
                        <Upload className='h-3.5 w-3.5' aria-hidden='true' />
                      )}
                      {uploadingPhoto ? 'Uploading...' : 'Upload photo'}
                    </button>
                    <button
                      type='button'
                      onClick={handleCancelPhoto}
                      disabled={uploadingPhoto}
                      className={`inline-flex items-center rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
                    >
                      Cancel
                    </button>
                  </>
                )}
              </div>

              <p className='text-xs text-slate-600'>
                JPEG, PNG, or WebP · Max 2 MB
                {selectedPhoto ? ` · Selected: ${selectedPhoto.name} (${formatFileSize(selectedPhoto.size)})` : ''}
              </p>
            </div>
          </div>

          {photoSuccess && (
            <div
              role='status'
              className='flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-medium text-blue-900'
            >
              <CheckCircle2 className='h-4 w-4 shrink-0 text-blue-700' aria-hidden='true' />
              <p>{photoSuccess}</p>
            </div>
          )}

          {photoError && (
            <div
              role='alert'
              className='flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900'
            >
              <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
              <div className='space-y-0.5'>
                <p className='font-medium'>
                  {photoError.message}
                  {photoError.requestId ? ` (Ref: ${photoError.requestId})` : ''}
                </p>
                {photoError.fieldErrors?.image?.[0] &&
                  photoError.fieldErrors.image[0] !== photoError.message && (
                    <p>{photoError.fieldErrors.image[0]}</p>
                  )}
              </div>
            </div>
          )}
        </section>

        <form onSubmit={saveProfile} className='space-y-6'>
          {isEdit && (
            <div>
              <label htmlFor='profile-name' className='block text-xs font-semibold text-slate-700'>
                Full name
              </label>
              <input
                id='profile-name'
                className={`${inputClass} mt-1 text-base font-semibold`}
                type='text'
                value={view.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                required
              />
              {fieldErrors.name?.[0] && (
                <p className='text-xs font-medium text-rose-800 mt-1'>{fieldErrors.name[0]}</p>
              )}
            </div>
          )}

        {formError && (
          <div
            role='alert'
            className='flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900'
          >
            <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
            <p>{formError}</p>
          </div>
        )}

        {/* Contact Information */}
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700 mb-3'>
            Contact information
          </p>
          <div className='grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-y-3.5 gap-x-4 text-sm items-start'>
            <span className='inline-flex items-center gap-1.5 font-semibold text-slate-800'>
              <Mail className='h-4 w-4 text-slate-600' aria-hidden='true' />
              Email
            </span>
            <p className='font-medium text-blue-800 break-all'>{userData.email}</p>

            <label
              htmlFor='profile-phone'
              className='inline-flex items-center gap-1.5 font-semibold text-slate-800 sm:pt-1.5'
            >
              <Phone className='h-4 w-4 text-slate-600' aria-hidden='true' />
              Phone
            </label>
            {isEdit ? (
              <input
                id='profile-phone'
                className={inputClass}
                type='text'
                value={view.phone}
                onChange={(e) => setDraft((prev) => ({ ...prev, phone: e.target.value }))}
              />
            ) : (
              <p className='text-slate-700 tabular-nums sm:pt-1.5'>
                {view.phone || 'Not provided'}
              </p>
            )}

            <span className='inline-flex items-center gap-1.5 font-semibold text-slate-800 sm:pt-1.5'>
              <MapPin className='h-4 w-4 text-slate-600' aria-hidden='true' />
              Address
            </span>
            {isEdit ? (
              <div className='flex flex-col gap-2'>
                <input
                  aria-label='Address line 1'
                  placeholder='Address line 1'
                  className={inputClass}
                  value={view.address.line1}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      address: { ...prev.address, line1: e.target.value },
                    }))
                  }
                  type='text'
                />
                <input
                  aria-label='Address line 2'
                  placeholder='Address line 2'
                  className={inputClass}
                  value={view.address.line2}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      address: { ...prev.address, line2: e.target.value },
                    }))
                  }
                  type='text'
                />
                <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
                  <input
                    aria-label='City'
                    placeholder='City'
                    className={inputClass}
                    value={view.address.city}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        address: { ...prev.address, city: e.target.value },
                      }))
                    }
                    type='text'
                  />
                  <input
                    aria-label='State'
                    placeholder='State'
                    className={inputClass}
                    value={view.address.state}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        address: { ...prev.address, state: e.target.value },
                      }))
                    }
                    type='text'
                  />
                </div>
                <input
                  aria-label='Postal code'
                  placeholder='Postal code'
                  className={inputClass}
                  value={view.address.postalCode}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      address: { ...prev.address, postalCode: e.target.value },
                    }))
                  }
                  type='text'
                />
              </div>
            ) : (
              <p className='text-slate-700 sm:pt-1.5'>
                {[
                  view.address.line1,
                  view.address.line2,
                  view.address.city,
                  view.address.state,
                  view.address.postalCode,
                ]
                  .filter(Boolean)
                  .join(', ') || 'Not provided'}
              </p>
            )}
          </div>
        </div>

        {/* Basic Information */}
        <div className='border-t border-slate-200 pt-6'>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700 mb-3'>
            Basic information
          </p>
          <div className='grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-y-3.5 gap-x-4 text-sm items-center'>
            <label htmlFor='profile-gender' className='font-semibold text-slate-800'>
              Gender
            </label>
            {isEdit ? (
              <select
                id='profile-gender'
                className={`${inputClass} sm:max-w-52`}
                onChange={(e) => setDraft((prev) => ({ ...prev, gender: e.target.value }))}
                value={view.gender}
              >
                <option value='NOT_SPECIFIED'>Not specified</option>
                <option value='MALE'>Male</option>
                <option value='FEMALE'>Female</option>
                <option value='OTHER'>Other</option>
              </select>
            ) : (
              <p className='text-slate-700'>{view.gender.replace('_', ' ')}</p>
            )}

            <label htmlFor='profile-dob' className='font-semibold text-slate-800'>
              Date of birth
            </label>
            {isEdit ? (
              <input
                id='profile-dob'
                className={`${inputClass} sm:max-w-52 tabular-nums`}
                type='date'
                onChange={(e) => setDraft((prev) => ({ ...prev, dateOfBirth: e.target.value }))}
                value={view.dateOfBirth}
              />
            ) : (
              <p className='text-slate-700 tabular-nums'>{view.dateOfBirth || 'Not provided'}</p>
            )}
          </div>
        </div>

        {isEdit && (
          <div className='flex flex-wrap gap-3 border-t border-slate-200 pt-6'>
            <button
              type='submit'
              disabled={saving}
              className={`rounded-xl bg-blue-700 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
            >
              {saving ? 'Saving...' : 'Save changes'}
            </button>
            <button
              type='button'
              disabled={saving}
              onClick={cancelEdit}
              className={`rounded-xl border border-slate-300/80 bg-white px-6 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-100 transition cursor-pointer ${FOCUS_RING}`}
            >
              Cancel
            </button>
          </div>
        )}
        </form>
      </div>
    </div>
  )
}

export default MyProfile
