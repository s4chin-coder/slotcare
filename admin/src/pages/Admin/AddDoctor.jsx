import { useContext, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  RotateCcw,
  Trash2,
  UserPlus,
} from 'lucide-react'
import { AdminContext } from '../../context/AdminContext'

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

function emptyForm() {
  return {
    name: '',
    email: '',
    password: '',
    speciality: SPECIALITIES[0],
    qualifications: '',
    experienceYears: '0',
    feeInr: '',
    timezone: 'Asia/Kolkata',
    line1: '',
    line2: '',
    city: '',
    state: '',
    postalCode: '',
    about: '',
  }
}

const AddDoctor = () => {
  const { createDoctor } = useContext(AdminContext)
  const navigate = useNavigate()
  const fileInputRef = useRef(null)

  const [form, setForm] = useState(emptyForm)
  const [imageFile, setImageFile] = useState(null)
  const [imagePreview, setImagePreview] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [requestId, setRequestId] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})

  useEffect(() => {
    return () => {
      if (imagePreview) {
        URL.revokeObjectURL(imagePreview)
      }
    }
  }, [imagePreview])

  const setField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const clearImage = () => {
    if (imagePreview) {
      URL.revokeObjectURL(imagePreview)
    }
    setImageFile(null)
    setImagePreview('')
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handleImageChange = (event) => {
    const file = event.target.files?.[0]
    if (!file) return

    setFieldErrors((prev) => {
      const next = { ...prev }
      delete next.image
      return next
    })

    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      clearImage()
      setFieldErrors((prev) => ({
        ...prev,
        image: ['Only JPEG, PNG, and WebP images are allowed.'],
      }))
      return
    }

    if (file.size > MAX_IMAGE_BYTES) {
      clearImage()
      setFieldErrors((prev) => ({
        ...prev,
        image: ['Image must be 2 MB or smaller.'],
      }))
      return
    }

    if (imagePreview) {
      URL.revokeObjectURL(imagePreview)
    }
    setImageFile(file)
    setImagePreview(URL.createObjectURL(file))
  }

  const handleReset = () => {
    setForm(emptyForm())
    clearImage()
    setFormError('')
    setRequestId('')
    setFieldErrors({})
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (submitting) return

    setFormError('')
    setRequestId('')
    const localErrors = {}

    if (!imageFile) {
      localErrors.image = ['Please select a JPEG, PNG, or WebP profile image (max 2 MB).']
    }

    const feeNumeric = Number(form.feeInr)
    if (!Number.isFinite(feeNumeric) || feeNumeric <= 0) {
      localErrors.consultationFeeMinor = ['Enter a valid consultation fee greater than 0 INR.']
    }

    const expNumeric = Number(form.experienceYears)
    if (!Number.isInteger(expNumeric) || expNumeric < 0 || expNumeric > 80) {
      localErrors.experienceYears = ['Experience years must be a whole number from 0 to 80.']
    }

    if (form.password.length < 8 || form.password.length > 72) {
      localErrors.password = ['Password must be between 8 and 72 characters.']
    }

    if (Object.keys(localErrors).length > 0) {
      setFieldErrors(localErrors)
      setFormError('Review the highlighted fields.')
      return
    }

    setFieldErrors({})
    setSubmitting(true)

    try {
      const feeMinor = Math.round(feeNumeric * 100)
      const fd = new FormData()
      fd.append('image', imageFile)
      fd.append('name', form.name.trim())
      fd.append('email', form.email.trim())
      fd.append('password', form.password)
      fd.append('speciality', form.speciality.trim())
      fd.append('qualifications', form.qualifications.trim())
      fd.append('experienceYears', String(expNumeric))
      fd.append('consultationFeeMinor', String(feeMinor))
      fd.append('currency', 'INR')
      fd.append('timezone', form.timezone.trim())
      fd.append('about', form.about.trim())
      fd.append(
        'address',
        JSON.stringify({
          line1: form.line1.trim(),
          line2: form.line2.trim(),
          city: form.city.trim(),
          state: form.state.trim(),
          postalCode: form.postalCode.trim(),
        }),
      )

      const result = await createDoctor(fd)
      if (!result.ok) {
        setFormError(result.error?.message || 'Unable to add doctor.')
        setRequestId(result.error?.requestId || '')
        setFieldErrors(result.error?.fieldErrors || {})
        return
      }

      handleReset()
      navigate('/doctor-list')
    } finally {
      setSubmitting(false)
    }
  }

  const inputClass = (hasErr) =>
    `mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 ${FOCUS_RING} ${
      hasErr ? 'border-rose-400' : 'border-slate-300/80'
    }`

  return (
    <div className='p-5 sm:p-8 max-w-4xl mx-auto space-y-6'>
      <div className='flex flex-wrap items-end justify-between gap-4 border-b border-slate-300/80 pb-5'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Clinic onboarding
          </p>
          <h1 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            Add Doctor
          </h1>
          <p className='mt-1 text-xs sm:text-sm text-slate-700'>
            Creates the doctor login account, validated profile image, and initial Mon–Fri UTC
            availability slots atomically.
          </p>
        </div>

        <button
          type='button'
          onClick={handleReset}
          disabled={submitting}
          className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:bg-slate-50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
        >
          <RotateCcw className='h-3.5 w-3.5' aria-hidden='true' />
          Reset form
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className='rounded-2xl border border-slate-300/80 bg-white p-6 sm:p-8 shadow-sm space-y-6'
      >
        {formError && (
          <div
            role='alert'
            className='flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900'
          >
            <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
            <div>
              <p className='font-semibold'>{formError}</p>
              {requestId && (
                <p className='mt-0.5 font-mono text-[11px] text-rose-800'>
                  Reference ID: {requestId}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Image Upload */}
        <div className='border-b border-slate-200 pb-6'>
          <p className='text-xs font-semibold uppercase tracking-wider text-slate-600 mb-3'>
            Profile photo (required)
          </p>
          <div className='flex flex-wrap items-center gap-4'>
            <div className='h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-slate-300/80 bg-slate-50 flex items-center justify-center'>
              {imagePreview ? (
                <img
                  src={imagePreview}
                  alt='Selected doctor preview'
                  className='h-full w-full object-cover object-top'
                />
              ) : (
                <ImagePlus className='h-7 w-7 text-slate-400' aria-hidden='true' />
              )}
            </div>

            <div className='space-y-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <label
                  htmlFor='add-doctor-image'
                  className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-4 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-blue-50/40 transition cursor-pointer ${FOCUS_RING}`}
                >
                  <ImagePlus className='h-3.5 w-3.5 text-blue-700' aria-hidden='true' />
                  {imageFile ? 'Replace image' : 'Upload image'}
                </label>
                <input
                  ref={fileInputRef}
                  id='add-doctor-image'
                  type='file'
                  accept='image/jpeg,image/png,image/webp'
                  onChange={handleImageChange}
                  className='sr-only'
                />
                {imageFile && (
                  <button
                    type='button'
                    onClick={clearImage}
                    className={`inline-flex items-center gap-1 rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs font-semibold text-rose-900 hover:bg-rose-50 transition cursor-pointer ${FOCUS_RING}`}
                  >
                    <Trash2 className='h-3.5 w-3.5' aria-hidden='true' />
                    Remove
                  </button>
                )}
              </div>
              <p className='text-xs text-slate-600'>
                JPEG, PNG, or WebP · Max 2 MB · Verified server-side by magic bytes.
              </p>
              {fieldErrors.image?.[0] && (
                <p className='text-xs font-medium text-rose-800'>{fieldErrors.image[0]}</p>
              )}
            </div>
          </div>
        </div>

        {/* Account & Clinical Details */}
        <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
          <div>
            <label htmlFor='doc-name' className='block text-xs font-semibold text-slate-800'>
              Full name
            </label>
            <input
              id='doc-name'
              type='text'
              value={form.name}
              onChange={(e) => setField('name', e.target.value)}
              placeholder='Dr. Meera Nair'
              className={inputClass(Boolean(fieldErrors.name?.length))}
              required
            />
            {fieldErrors.name?.[0] && (
              <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.name[0]}</p>
            )}
          </div>

          <div>
            <label htmlFor='doc-email' className='block text-xs font-semibold text-slate-800'>
              Login email
            </label>
            <input
              id='doc-email'
              type='email'
              autoComplete='off'
              value={form.email}
              onChange={(e) => setField('email', e.target.value)}
              placeholder='doctor@clinic.example'
              className={inputClass(Boolean(fieldErrors.email?.length))}
              required
            />
            {fieldErrors.email?.[0] && (
              <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.email[0]}</p>
            )}
          </div>

          <div>
            <label htmlFor='doc-password' className='block text-xs font-semibold text-slate-800'>
              Initial password
            </label>
            <div className='relative mt-1.5'>
              <input
                id='doc-password'
                type={showPassword ? 'text' : 'password'}
                autoComplete='new-password'
                value={form.password}
                onChange={(e) => setField('password', e.target.value)}
                placeholder='8–72 characters'
                className={`w-full rounded-xl border bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 ${FOCUS_RING} ${
                  fieldErrors.password?.length ? 'border-rose-400' : 'border-slate-300/80'
                }`}
                required
              />
              <button
                type='button'
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className={`absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-600 hover:text-slate-900 cursor-pointer ${FOCUS_RING}`}
              >
                {showPassword ? (
                  <EyeOff className='h-4 w-4' aria-hidden='true' />
                ) : (
                  <Eye className='h-4 w-4' aria-hidden='true' />
                )}
              </button>
            </div>
            <p className='mt-1 text-[11px] text-slate-600'>
              Hashed with bcrypt (8–72 UTF-8 bytes). Never logged or returned.
            </p>
            {fieldErrors.password?.[0] && (
              <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.password[0]}</p>
            )}
          </div>

          <div>
            <label htmlFor='doc-speciality' className='block text-xs font-semibold text-slate-800'>
              Speciality
            </label>
            <select
              id='doc-speciality'
              value={form.speciality}
              onChange={(e) => setField('speciality', e.target.value)}
              className={inputClass(Boolean(fieldErrors.speciality?.length))}
            >
              {SPECIALITIES.map((spec) => (
                <option key={spec} value={spec}>
                  {spec}
                </option>
              ))}
            </select>
            {fieldErrors.speciality?.[0] && (
              <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.speciality[0]}</p>
            )}
          </div>

          <div>
            <label htmlFor='doc-qualifications' className='block text-xs font-semibold text-slate-800'>
              Qualifications
            </label>
            <input
              id='doc-qualifications'
              type='text'
              value={form.qualifications}
              onChange={(e) => setField('qualifications', e.target.value)}
              placeholder='MBBS, MD (General Medicine)'
              className={inputClass(Boolean(fieldErrors.qualifications?.length))}
              required
            />
            {fieldErrors.qualifications?.[0] && (
              <p className='mt-1 text-xs font-medium text-rose-800'>
                {fieldErrors.qualifications[0]}
              </p>
            )}
          </div>

          <div>
            <label htmlFor='doc-experience' className='block text-xs font-semibold text-slate-800'>
              Experience (years)
            </label>
            <input
              id='doc-experience'
              type='number'
              min={0}
              max={80}
              step={1}
              value={form.experienceYears}
              onChange={(e) => setField('experienceYears', e.target.value)}
              className={`${inputClass(Boolean(fieldErrors.experienceYears?.length))} tabular-nums`}
              required
            />
            {fieldErrors.experienceYears?.[0] && (
              <p className='mt-1 text-xs font-medium text-rose-800'>
                {fieldErrors.experienceYears[0]}
              </p>
            )}
          </div>

          <div>
            <label htmlFor='doc-fee' className='block text-xs font-semibold text-slate-800'>
              Consultation fee (INR)
            </label>
            <input
              id='doc-fee'
              type='number'
              min={1}
              step='0.01'
              value={form.feeInr}
              onChange={(e) => setField('feeInr', e.target.value)}
              placeholder='500'
              className={`${inputClass(Boolean(fieldErrors.consultationFeeMinor?.length))} tabular-nums`}
              required
            />
            {fieldErrors.consultationFeeMinor?.[0] && (
              <p className='mt-1 text-xs font-medium text-rose-800'>
                {fieldErrors.consultationFeeMinor[0]}
              </p>
            )}
          </div>

          <div>
            <label htmlFor='doc-timezone' className='block text-xs font-semibold text-slate-800'>
              IANA Timezone
            </label>
            <input
              id='doc-timezone'
              type='text'
              value={form.timezone}
              onChange={(e) => setField('timezone', e.target.value)}
              placeholder='Asia/Kolkata'
              className={inputClass(Boolean(fieldErrors.timezone?.length))}
              required
            />
            {fieldErrors.timezone?.[0] && (
              <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.timezone[0]}</p>
            )}
          </div>
        </div>

        {/* Address */}
        <div className='border-t border-slate-200 pt-5 space-y-3'>
          <p className='text-xs font-semibold uppercase tracking-wider text-slate-600'>
            Clinic address (optional)
          </p>
          <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
            <input
              aria-label='Address line 1'
              type='text'
              value={form.line1}
              onChange={(e) => setField('line1', e.target.value)}
              placeholder='Address line 1'
              className={inputClass(false)}
            />
            <input
              aria-label='Address line 2'
              type='text'
              value={form.line2}
              onChange={(e) => setField('line2', e.target.value)}
              placeholder='Address line 2'
              className={inputClass(false)}
            />
            <input
              aria-label='City'
              type='text'
              value={form.city}
              onChange={(e) => setField('city', e.target.value)}
              placeholder='City'
              className={inputClass(false)}
            />
            <div className='grid grid-cols-2 gap-3'>
              <input
                aria-label='State'
                type='text'
                value={form.state}
                onChange={(e) => setField('state', e.target.value)}
                placeholder='State'
                className={inputClass(false)}
              />
              <input
                aria-label='Postal code'
                type='text'
                value={form.postalCode}
                onChange={(e) => setField('postalCode', e.target.value)}
                placeholder='Postal code'
                className={inputClass(false)}
              />
            </div>
          </div>
        </div>

        {/* About */}
        <div>
          <label htmlFor='doc-about' className='block text-xs font-semibold text-slate-800'>
            About clinician
          </label>
          <textarea
            id='doc-about'
            rows={4}
            maxLength={2000}
            value={form.about}
            onChange={(e) => setField('about', e.target.value)}
            placeholder='Brief clinical bio and consultation focus (at least 10 characters)...'
            className={inputClass(Boolean(fieldErrors.about?.length))}
            required
          />
          {fieldErrors.about?.[0] && (
            <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.about[0]}</p>
          )}
        </div>

        <div className='flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-5'>
          <p className='text-xs text-slate-600'>
            Default schedule: Mon–Fri, 09:00–17:00 (30-min slots, 13:00–14:00 break).
          </p>
          <button
            type='submit'
            disabled={submitting}
            className={`inline-flex items-center gap-2 rounded-xl bg-blue-700 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
          >
            {submitting ? (
              <Loader2 className='h-4 w-4 animate-spin' aria-hidden='true' />
            ) : (
              <UserPlus className='h-4 w-4' aria-hidden='true' />
            )}
            {submitting ? 'Creating doctor...' : 'Add doctor'}
          </button>
        </div>
      </form>
    </div>
  )
}

export default AddDoctor
