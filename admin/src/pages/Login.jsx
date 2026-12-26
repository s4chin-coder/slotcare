import { useContext, useEffect, useState } from 'react'
import { AdminContext } from '../context/AdminContext'
import { DoctorContext } from '../context/DoctorContext'
import axios from 'axios'
import { toast } from 'react-toastify'
import {
  AlertCircle,
  ClipboardCheck,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  ShieldCheck,
  Sparkles,
  Stethoscope,
} from 'lucide-react'

const ADMIN_TOKEN_KEY = 'aToken'
const DOCTOR_TOKEN_KEY = 'dToken'
const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const normalizeBaseUrl = (value) => String(value || '').replace(/\/+$/, '')

const extractApiError = (error) => {
  const payload = error?.response?.data
  if (payload && typeof payload === 'object') {
    return {
      message:
        typeof payload.message === 'string'
          ? payload.message
          : 'Unable to sign in. Please check your credentials.',
      requestId: typeof payload.requestId === 'string' ? payload.requestId : '',
      fieldErrors:
        payload.fieldErrors && typeof payload.fieldErrors === 'object' ? payload.fieldErrors : {},
    }
  }
  return {
    message: 'Unable to reach the server. Please try again.',
    requestId: '',
    fieldErrors: {},
  }
}

const Login = () => {
  const [state, setState] = useState('Admin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [formRequestId, setFormRequestId] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [demoRoles, setDemoRoles] = useState([])
  const [demoLoadingRole, setDemoLoadingRole] = useState('')

  const { setAToken, backendUrl } = useContext(AdminContext)
  const { setDToken } = useContext(DoctorContext)

  useEffect(() => {
    const baseUrl = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL || backendUrl)
    if (!baseUrl) return undefined

    let active = true
    axios
      .get(`${baseUrl}/api/v1/auth/demo-config`, { timeout: 8000 })
      .then(({ data }) => {
        if (!active) return
        const enabled = Boolean(data?.data?.enabled)
        const roles = Array.isArray(data?.data?.roles) ? data.data.roles : []
        setDemoRoles(enabled ? roles : [])
      })
      .catch(() => {
        if (active) setDemoRoles([])
      })

    return () => {
      active = false
    }
  }, [backendUrl])

  const switchRole = (nextRole) => {
    setState(nextRole)
    setFormError('')
    setFormRequestId('')
    setFieldErrors({})
  }

  const persistRoleToken = (expectedRole, accessToken) => {
    localStorage.removeItem(ADMIN_TOKEN_KEY)
    localStorage.removeItem(DOCTOR_TOKEN_KEY)

    if (expectedRole === 'ADMIN') {
      sessionStorage.removeItem(DOCTOR_TOKEN_KEY)
      sessionStorage.setItem(ADMIN_TOKEN_KEY, accessToken)
      setDToken('')
      setAToken(accessToken)
    } else {
      sessionStorage.removeItem(ADMIN_TOKEN_KEY)
      sessionStorage.setItem(DOCTOR_TOKEN_KEY, accessToken)
      setAToken('')
      setDToken(accessToken)
    }
  }

  const handleDemoLogin = async (role) => {
    if (isSubmitting || demoLoadingRole) return
    const baseUrl = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL || backendUrl)
    if (!baseUrl) {
      const msg = 'API base URL is not configured.'
      setFormError(msg)
      toast.error(msg)
      return
    }

    setDemoLoadingRole(role)
    setFormError('')
    setFormRequestId('')
    setFieldErrors({})

    try {
      const { data } = await axios.post(`${baseUrl}/api/v1/auth/demo-login`, { role })
      const accessToken = data?.data?.accessToken
      const accountRole = data?.data?.account?.role

      if (
        typeof accessToken !== 'string' ||
        accessToken.length === 0 ||
        accountRole !== role
      ) {
        const msg = 'Demo sign-in response was incomplete. Please try again.'
        setFormError(msg)
        toast.error(msg)
        return
      }

      persistRoleToken(role, accessToken)
    } catch (error) {
      const parsed = extractApiError(error)
      setFormError(parsed.message)
      setFormRequestId(parsed.requestId)
      toast.error(parsed.message)
    } finally {
      setDemoLoadingRole('')
    }
  }

  const onSubmitHandler = async (event) => {
    event.preventDefault()
    if (isSubmitting || demoLoadingRole) return

    const baseUrl = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL || backendUrl)
    if (!baseUrl) {
      const msg = 'API base URL is not configured.'
      setFormError(msg)
      toast.error(msg)
      return
    }

    setIsSubmitting(true)
    setFormError('')
    setFormRequestId('')
    setFieldErrors({})

    try {
      const isAdmin = state === 'Admin'
      const endpoint = isAdmin ? '/api/v1/auth/admin/login' : '/api/v1/auth/doctor/login'
      const expectedRole = isAdmin ? 'ADMIN' : 'DOCTOR'

      const { data } = await axios.post(`${baseUrl}${endpoint}`, {
        email: email.trim(),
        password,
      })

      const accessToken = data?.data?.accessToken
      const accountRole = data?.data?.account?.role

      if (
        typeof accessToken !== 'string' ||
        accessToken.length === 0 ||
        accountRole !== expectedRole
      ) {
        const msg = 'Invalid credentials or unexpected account role.'
        setFormError(msg)
        toast.error(msg)
        return
      }

      persistRoleToken(expectedRole, accessToken)
    } catch (error) {
      const parsed = extractApiError(error)
      setFormError(parsed.message)
      setFormRequestId(parsed.requestId)
      setFieldErrors(parsed.fieldErrors)
      toast.error(parsed.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const isAdmin = state === 'Admin'
  const showDemoAdmin = demoRoles.includes('ADMIN')
  const showDemoDoctor = demoRoles.includes('DOCTOR')
  const showDemoBox = showDemoAdmin || showDemoDoctor
  const isBusy = isSubmitting || Boolean(demoLoadingRole)

  return (
    <div className='min-h-screen px-4 py-10 sm:py-16 flex items-center justify-center'>
      <div className='w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 overflow-hidden rounded-2xl border border-slate-300/80 bg-white shadow-sm'>
        {/* Left charcoal brand panel */}
        <div className='md:col-span-5 bg-slate-900 text-white p-7 sm:p-9 flex flex-col justify-between gap-8'>
          <div>
            <div className='inline-flex items-center gap-2.5'>
              <span className='flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm'>
                <Stethoscope className='h-5 w-5' aria-hidden='true' />
              </span>
              <span className='text-lg font-bold tracking-tight'>slotCare</span>
            </div>

            <p className='mt-6 inline-flex items-center rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-blue-300'>
              Staff Portal
            </p>
            <h1 className='mt-3 text-2xl font-bold tracking-tight leading-snug'>
              Operations &amp; clinical workspace.
            </h1>
            <p className='mt-3 text-sm leading-relaxed text-slate-300'>
              Dedicated sign-in for clinic administrators and physicians with strict backend
              role verification.
            </p>
          </div>

          <ul className='space-y-3 text-xs text-slate-300'>
            <li className='flex items-start gap-2.5'>
              <ShieldCheck className='h-4 w-4 shrink-0 text-blue-300 mt-0.5' aria-hidden='true' />
              <span>Role-isolated Admin &amp; Doctor views</span>
            </li>
            <li className='flex items-start gap-2.5'>
              <ClipboardCheck className='h-4 w-4 shrink-0 text-blue-300 mt-0.5' aria-hidden='true' />
              <span>Audited state changes &amp; prescription revisions</span>
            </li>
            <li className='flex items-start gap-2.5'>
              <Globe className='h-4 w-4 shrink-0 text-blue-300 mt-0.5' aria-hidden='true' />
              <span>Timezone-synced schedules &amp; UTC slot safety</span>
            </li>
          </ul>
        </div>

        {/* Right form panel */}
        <form onSubmit={onSubmitHandler} className='md:col-span-7 p-7 sm:p-9 flex flex-col gap-5'>
          <div>
            <div
              role='tablist'
              aria-label='Staff role'
              className='inline-flex w-full rounded-xl border border-slate-300/80 bg-slate-100 p-1 text-sm font-semibold'
            >
              <button
                type='button'
                role='tab'
                aria-selected={isAdmin}
                onClick={() => switchRole('Admin')}
                className={`flex-1 rounded-lg py-2 transition cursor-pointer ${FOCUS_RING} ${
                  isAdmin
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Admin
              </button>
              <button
                type='button'
                role='tab'
                aria-selected={!isAdmin}
                onClick={() => switchRole('Doctor')}
                className={`flex-1 rounded-lg py-2 transition cursor-pointer ${FOCUS_RING} ${
                  !isAdmin
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Doctor
              </button>
            </div>

            <h2 className='mt-6 text-xl font-bold text-slate-900'>
              {isAdmin ? 'Admin sign in' : 'Doctor sign in'}
            </h2>
            <p className='mt-1 text-sm text-slate-700'>
              {isAdmin
                ? 'Manage doctors, appointments, analytics, and append-only audit logs.'
                : 'Manage assigned appointments, prescriptions, and your weekly schedule.'}
            </p>
          </div>

          {formError && (
            <div
              role='alert'
              className='flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900'
            >
              <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
              <div>
                <p>{formError}</p>
                {formRequestId && (
                  <p className='mt-0.5 text-[11px] text-rose-800 tabular-nums'>
                    Ref: {formRequestId}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className='space-y-4'>
            <div>
              <label htmlFor='staff-email' className='block text-xs font-semibold text-slate-800'>
                Staff email
              </label>
              <input
                id='staff-email'
                onChange={(e) => setEmail(e.target.value)}
                value={email}
                placeholder={isAdmin ? 'admin.demo@slotcare.example' : 'doctor@example.test'}
                className={`mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-600 ${FOCUS_RING} ${
                  fieldErrors.email?.length ? 'border-rose-400' : 'border-slate-300/80'
                }`}
                type='email'
                autoComplete='email'
                aria-invalid={Boolean(fieldErrors.email?.length)}
                required
              />
              {fieldErrors.email?.[0] && (
                <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.email[0]}</p>
              )}
            </div>

            <div>
              <label htmlFor='staff-password' className='block text-xs font-semibold text-slate-800'>
                Password
              </label>
              <div className='relative mt-1.5'>
                <input
                  id='staff-password'
                  onChange={(e) => setPassword(e.target.value)}
                  value={password}
                  placeholder='Enter your password'
                  className={`w-full rounded-xl border bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-600 ${FOCUS_RING} ${
                    fieldErrors.password?.length ? 'border-rose-400' : 'border-slate-300/80'
                  }`}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete='current-password'
                  aria-invalid={Boolean(fieldErrors.password?.length)}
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
              {fieldErrors.password?.[0] && (
                <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.password[0]}</p>
              )}
            </div>
          </div>

          <button
            type='submit'
            disabled={isBusy}
            className={`mt-1 w-full rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
          >
            {isSubmitting ? 'Signing in...' : `Sign in as ${state}`}
          </button>

          {showDemoBox && (
            <div className='rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3'>
              <div className='flex items-center justify-between gap-2'>
                <span className='inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800'>
                  <Sparkles className='h-3.5 w-3.5 text-blue-700' aria-hidden='true' />
                  Public demo access
                </span>
                <span className='text-[11px] font-medium text-slate-500'>One-click sign in</span>
              </div>
              <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
                {showDemoAdmin && (
                  <button
                    type='button'
                    disabled={isBusy}
                    onClick={() => handleDemoLogin('ADMIN')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300/80 bg-white px-3 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-blue-50/50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
                  >
                    {demoLoadingRole === 'ADMIN' ? (
                      <Loader2 className='h-3.5 w-3.5 animate-spin text-blue-700' aria-hidden='true' />
                    ) : (
                      <ShieldCheck className='h-3.5 w-3.5 text-blue-700' aria-hidden='true' />
                    )}
                    {demoLoadingRole === 'ADMIN' ? 'Signing in...' : 'Try Demo Admin'}
                  </button>
                )}
                {showDemoDoctor && (
                  <button
                    type='button'
                    disabled={isBusy}
                    onClick={() => handleDemoLogin('DOCTOR')}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300/80 bg-white px-3 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-blue-50/50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
                  >
                    {demoLoadingRole === 'DOCTOR' ? (
                      <Loader2 className='h-3.5 w-3.5 animate-spin text-blue-700' aria-hidden='true' />
                    ) : (
                      <Stethoscope className='h-3.5 w-3.5 text-blue-700' aria-hidden='true' />
                    )}
                    {demoLoadingRole === 'DOCTOR' ? 'Signing in...' : 'Try Demo Doctor'}
                  </button>
                )}
              </div>
              <p className='text-[11px] text-slate-500 text-center'>
                Synthetic sandbox data · Real JWT session
              </p>
            </div>
          )}

          <p className='text-center text-xs text-slate-600'>
            Signing in clears any opposite staff role token from this browser tab.
          </p>
        </form>
      </div>
    </div>
  )
}

export default Login
