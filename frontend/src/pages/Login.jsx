import { useContext, useEffect, useState } from 'react'
import { AppContext } from '../context/AppContext'
import axios from 'axios'
import { toast } from 'react-toastify'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { getSafeRelativePath } from '../utils/safeRedirect'
import {
  AlertCircle,
  CalendarCheck2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  Stethoscope,
} from 'lucide-react'

const PATIENT_TOKEN_KEY = 'token'
const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'
const DARK_FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900'

const normalizeBaseUrl = (value) => String(value || '').replace(/\/+$/, '')

function resolveAuthMode(searchParams, locationState) {
  const queryMode = String(searchParams.get('mode') || '').trim().toLowerCase()
  if (queryMode === 'signup') return 'signup'
  if (queryMode === 'signin') return 'signin'
  const stateMode = String(locationState?.mode || '').trim().toLowerCase()
  if (stateMode === 'signup') return 'signup'
  if (stateMode === 'signin') return 'signin'
  return 'signin'
}

const extractApiError = (error) => {
  const payload = error?.response?.data
  if (payload && typeof payload === 'object') {
    return {
      message: typeof payload.message === 'string' ? payload.message : 'Unable to complete request. Please try again.',
      requestId: typeof payload.requestId === 'string' ? payload.requestId : '',
      fieldErrors: payload.fieldErrors && typeof payload.fieldErrors === 'object' ? payload.fieldErrors : {},
    }
  }
  return {
    message: 'Unable to reach the server. Please try again.',
    requestId: '',
    fieldErrors: {},
  }
}

const Login = () => {
  const { backendUrl, token, setToken } = useContext(AppContext)
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const rawNext = searchParams.get('next')
  const safeNextPath = getSafeRelativePath(
    rawNext || location.state?.from || '/',
    '/',
  )

  const resolvedMode = resolveAuthMode(searchParams, location.state)
  const [mode, setMode] = useState(resolvedMode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const [formRequestId, setFormRequestId] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [demoPatientEnabled, setDemoPatientEnabled] = useState(false)
  const [demoLoading, setDemoLoading] = useState(false)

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
        setDemoPatientEnabled(enabled && roles.includes('PATIENT'))
      })
      .catch(() => {
        if (active) setDemoPatientEnabled(false)
      })

    return () => {
      active = false
    }
  }, [backendUrl])

  useEffect(() => {
    setMode((prev) => {
      if (prev === resolvedMode) return prev
      setFormError('')
      setFormRequestId('')
      setFieldErrors({})
      setPassword('')
      setShowPassword(false)
      return resolvedMode
    })
  }, [resolvedMode])

  const switchMode = (nextMode) => {
    const normalized = nextMode === 'signup' ? 'signup' : 'signin'
    setMode(normalized)
    setFormError('')
    setFormRequestId('')
    setFieldErrors({})
    setPassword('')
    setShowPassword(false)

    const nextParams = new URLSearchParams()
    nextParams.set('mode', normalized)
    if (rawNext) {
      const validatedNext = getSafeRelativePath(rawNext, '')
      if (validatedNext) {
        nextParams.set('next', validatedNext)
      }
    }
    setSearchParams(nextParams, { replace: true })
  }

  const handleDemoPatientLogin = async () => {
    if (isSubmitting || demoLoading) return
    const baseUrl = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL || backendUrl)
    if (!baseUrl) {
      const msg = 'API base URL is not configured.'
      setFormError(msg)
      toast.error(msg)
      return
    }

    setDemoLoading(true)
    setFormError('')
    setFormRequestId('')
    setFieldErrors({})
    setPassword('')

    try {
      const { data } = await axios.post(`${baseUrl}/api/v1/auth/demo-login`, { role: 'PATIENT' })
      const accessToken = data?.data?.accessToken
      const accountRole = data?.data?.account?.role

      if (typeof accessToken !== 'string' || accessToken.length === 0 || accountRole !== 'PATIENT') {
        const msg = 'Demo sign-in response was incomplete. Please try again.'
        setFormError(msg)
        toast.error(msg)
        return
      }

      localStorage.removeItem(PATIENT_TOKEN_KEY)
      sessionStorage.setItem(PATIENT_TOKEN_KEY, accessToken)
      setToken(accessToken)
    } catch (error) {
      const parsed = extractApiError(error)
      setFormError(parsed.message)
      setFormRequestId(parsed.requestId)
      toast.error(parsed.message)
    } finally {
      setDemoLoading(false)
    }
  }

  const onSubmitHandler = async (event) => {
    event.preventDefault()
    if (isSubmitting || demoLoading) return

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
      const isSignUp = mode === 'signup'
      const endpoint = isSignUp ? '/api/v1/auth/register' : '/api/v1/auth/login'
      const payload = isSignUp
        ? { name: name.trim(), email: email.trim(), password }
        : { email: email.trim(), password }

      const { data } = await axios.post(`${baseUrl}${endpoint}`, payload)
      const accessToken = data?.data?.accessToken

      if (typeof accessToken !== 'string' || accessToken.length === 0) {
        const msg = 'Authentication response was incomplete. Please try again.'
        setFormError(msg)
        toast.error(msg)
        return
      }

      localStorage.removeItem(PATIENT_TOKEN_KEY)
      sessionStorage.setItem(PATIENT_TOKEN_KEY, accessToken)
      setToken(accessToken)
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

  useEffect(() => {
    if (token) {
      navigate(safeNextPath, { replace: true })
    }
  }, [token, navigate, safeNextPath])

  if (token) {
    return null
  }

  const isSignUp = mode === 'signup'

  return (
    <div className='py-6 sm:py-8 lg:py-10 flex items-center justify-center'>
      <div className='w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 overflow-hidden rounded-2xl border border-slate-300/80 bg-white shadow-sm'>
        {/* Left charcoal brand panel */}
        <div className='md:col-span-5 bg-slate-900 text-white p-6 sm:p-7 flex flex-col justify-between gap-6'>
          <div>
            <Link
              to='/'
              onClick={() => window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })}
              className={`inline-flex items-center gap-2.5 rounded-lg py-1 px-1 -ml-1 ${DARK_FOCUS_RING}`}
              aria-label='slotCare home'
            >
              <span className='flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white'>
                <Stethoscope className='h-5 w-5' aria-hidden='true' />
              </span>
              <span className='text-lg font-bold tracking-tight'>slotCare</span>
            </Link>

            <h1 className='mt-5 text-xl sm:text-2xl font-bold tracking-tight leading-snug'>
              Appointment scheduling built for clarity.
            </h1>
            <p className='mt-2.5 text-sm leading-relaxed text-slate-300'>
              Sign in to hold live UTC slots, track server-verified payments, and review completed
              visit prescriptions.
            </p>
          </div>

          <ul className='space-y-2.5 text-xs text-slate-300'>
            <li className='flex items-start gap-2.5'>
              <CalendarCheck2 className='h-4 w-4 text-blue-300 shrink-0 mt-0.5' aria-hidden='true' />
              <span>Atomic slot holds prevent double bookings</span>
            </li>
            <li className='flex items-start gap-2.5'>
              <ShieldCheck className='h-4 w-4 text-blue-300 shrink-0 mt-0.5' aria-hidden='true' />
              <span>Short-lived session tokens stored per browser tab</span>
            </li>
            <li className='flex items-start gap-2.5'>
              <Lock className='h-4 w-4 text-blue-300 shrink-0 mt-0.5' aria-hidden='true' />
              <span>Synthetic demo clinic data only</span>
            </li>
          </ul>
        </div>

        {/* Right form panel */}
        <form onSubmit={onSubmitHandler} className='md:col-span-7 p-6 sm:p-7 flex flex-col gap-4'>
          <div>
            <div
              role='tablist'
              aria-label='Authentication mode'
              className='inline-flex w-full rounded-xl border border-slate-300/80 bg-slate-100 p-1 text-sm font-semibold'
            >
              <button
                type='button'
                role='tab'
                aria-selected={!isSignUp}
                onClick={() => switchMode('signin')}
                className={`flex-1 rounded-lg py-2 transition cursor-pointer ${FOCUS_RING} ${
                  !isSignUp
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Sign in
              </button>
              <button
                type='button'
                role='tab'
                aria-selected={isSignUp}
                onClick={() => switchMode('signup')}
                className={`flex-1 rounded-lg py-2 transition cursor-pointer ${FOCUS_RING} ${
                  isSignUp
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Create account
              </button>
            </div>

            <h2 className='mt-5 text-xl font-bold text-slate-900'>
              {isSignUp ? 'Create your patient account' : 'Welcome back'}
            </h2>
            <p className='mt-1 text-sm text-slate-700'>
              {isSignUp
                ? 'Register with synthetic details to test live appointment scheduling.'
                : 'Sign in with your email and password to manage bookings.'}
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

          <div className='space-y-3.5'>
            {isSignUp && (
              <div>
                <label htmlFor='patient-name' className='block text-xs font-semibold text-slate-800'>
                  Full name
                </label>
                <input
                  id='patient-name'
                  className={`mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-600 ${FOCUS_RING} ${
                    fieldErrors.name?.length ? 'border-rose-400' : 'border-slate-300/80'
                  }`}
                  type='text'
                  autoComplete='name'
                  placeholder='Asha Demo'
                  aria-invalid={Boolean(fieldErrors.name?.length)}
                  onChange={(e) => setName(e.target.value)}
                  value={name}
                  required
                />
                {fieldErrors.name?.[0] && (
                  <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.name[0]}</p>
                )}
              </div>
            )}

            <div>
              <label htmlFor='patient-email' className='block text-xs font-semibold text-slate-800'>
                Email address
              </label>
              <input
                id='patient-email'
                className={`mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-600 ${FOCUS_RING} ${
                  fieldErrors.email?.length ? 'border-rose-400' : 'border-slate-300/80'
                }`}
                type='email'
                autoComplete='email'
                placeholder='you@example.test'
                aria-invalid={Boolean(fieldErrors.email?.length)}
                onChange={(e) => setEmail(e.target.value)}
                value={email}
                required
              />
              {fieldErrors.email?.[0] && (
                <p className='mt-1 text-xs font-medium text-rose-800'>{fieldErrors.email[0]}</p>
              )}
            </div>

            <div>
              <label htmlFor='patient-password' className='block text-xs font-semibold text-slate-800'>
                Password
              </label>
              <div className='relative mt-1.5'>
                <input
                  id='patient-password'
                  className={`w-full rounded-xl border bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-600 ${FOCUS_RING} ${
                    fieldErrors.password?.length ? 'border-rose-400' : 'border-slate-300/80'
                  }`}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isSignUp ? 'new-password' : 'current-password'}
                  placeholder={isSignUp ? 'At least 8 characters' : 'Enter your password'}
                  aria-invalid={Boolean(fieldErrors.password?.length)}
                  onChange={(e) => setPassword(e.target.value)}
                  value={password}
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
            disabled={isSubmitting || demoLoading}
            className={`mt-1 w-full rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
          >
            {isSubmitting ? 'Please wait...' : isSignUp ? 'Create account' : 'Sign in'}
          </button>

          {demoPatientEnabled && (
            <div className='rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2'>
              <button
                type='button'
                disabled={isSubmitting || demoLoading}
                onClick={handleDemoPatientLogin}
                className={`w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300/80 bg-white px-4 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-blue-50/50 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
              >
                {demoLoading ? (
                  <Loader2 className='h-3.5 w-3.5 animate-spin text-blue-700' aria-hidden='true' />
                ) : (
                  <Sparkles className='h-3.5 w-3.5 text-blue-700' aria-hidden='true' />
                )}
                {demoLoading ? 'Signing in...' : 'Try Demo Patient'}
              </button>
              <p className='text-center text-[11px] text-slate-500'>
                Synthetic sandbox data · Real JWT session
              </p>
            </div>
          )}

          <p className='text-center text-xs text-slate-700'>
            {isSignUp ? 'Already have an account? ' : "Don't have an account yet? "}
            <button
              type='button'
              onClick={() => switchMode(isSignUp ? 'signin' : 'signup')}
              className={`font-semibold text-slate-900 underline hover:text-slate-700 cursor-pointer rounded ${FOCUS_RING}`}
            >
              {isSignUp ? 'Sign in' : 'Create one'}
            </button>
          </p>
        </form>
      </div>
    </div>
  )
}

export default Login
