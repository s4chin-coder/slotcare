import { createContext, useCallback, useMemo, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-toastify'

const ADMIN_TOKEN_KEY = 'aToken'
const RAW_API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')

// eslint-disable-next-line react-refresh/only-export-components
export const AdminContext = createContext()

function makeIdempotencyKey(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function getDefaultAnalyticsRange() {
  const now = new Date()
  const from = new Date(now.getTime() - 30 * 86_400_000)
  return {
    from: from.toISOString(),
    to: now.toISOString(),
  }
}

function extractApiError(error) {
  const status = error?.response?.status ?? error?.status ?? 0
  const payload = error?.response?.data

  if (payload && typeof payload === 'object' && typeof payload.message === 'string') {
    return {
      status,
      code: typeof payload.code === 'string' ? payload.code : 'REQUEST_FAILED',
      message: payload.message,
      requestId: typeof payload.requestId === 'string' ? payload.requestId : '',
      fieldErrors:
        payload.fieldErrors && typeof payload.fieldErrors === 'object' ? payload.fieldErrors : {},
    }
  }

  if (error?.normalized) {
    return {
      status: error.status ?? 0,
      code: error.code ?? 'REQUEST_FAILED',
      message: error.message,
      requestId: error.requestId ?? '',
      fieldErrors: error.fieldErrors ?? {},
    }
  }

  return {
    status,
    code: 'NETWORK_ERROR',
    message: 'Unable to reach the server. Please try again.',
    requestId: '',
    fieldErrors: {},
  }
}

function mapDoctorWithAliases(doc) {
  const feeMinor = typeof doc.consultationFeeMinor === 'number' ? doc.consultationFeeMinor : 0
  return {
    ...doc,
    _id: doc.id,
    image: doc.profileImage || '',
    fees: Math.round(feeMinor / 100),
    available: Boolean(doc.acceptingBookings),
  }
}

function readInitialAdminToken() {
  try {
    localStorage.removeItem(ADMIN_TOKEN_KEY)
    return sessionStorage.getItem(ADMIN_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

function readStoredAdminToken() {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

function clearStoredAdminToken() {
  try {
    sessionStorage.removeItem(ADMIN_TOKEN_KEY)
    localStorage.removeItem(ADMIN_TOKEN_KEY)
  } catch {
    // Ignore storage errors during forced sign-out.
  }
}

const AdminContextProvider = (props) => {
  const backendUrl = RAW_API_BASE_URL
  const configError = backendUrl ? '' : 'API base URL (VITE_API_BASE_URL) is not configured.'

  const [aToken, setATokenState] = useState(readInitialAdminToken)
  const [adminAccount, setAdminAccount] = useState(null)
  const [doctors, setDoctors] = useState([])
  const [appointments, setAppointments] = useState([])
  const [dashData, setDashData] = useState(false)
  const [auditEvents, setAuditEvents] = useState([])

  const setAToken = useCallback((nextToken) => {
    const normalized = typeof nextToken === 'string' ? nextToken.trim() : ''
    try {
      localStorage.removeItem(ADMIN_TOKEN_KEY)
      if (normalized) {
        sessionStorage.setItem(ADMIN_TOKEN_KEY, normalized)
      } else {
        sessionStorage.removeItem(ADMIN_TOKEN_KEY)
      }
    } catch {
      // Ignore storage access errors in restricted browsers.
    }
    setATokenState(normalized)
    if (!normalized) {
      setAdminAccount(null)
      setDoctors([])
      setAppointments([])
      setDashData(false)
      setAuditEvents([])
    }
  }, [])

  const logoutAdmin = useCallback(() => {
    setAToken('')
  }, [setAToken])

  const adminApi = useMemo(() => {
    const client = axios.create({
      baseURL: backendUrl || undefined,
      timeout: 15000,
    })

    client.interceptors.request.use((reqConfig) => {
      const activeToken = aToken || readStoredAdminToken()
      if (activeToken) {
        reqConfig.headers = reqConfig.headers ?? {}
        reqConfig.headers.Authorization = `Bearer ${activeToken}`
      }
      return reqConfig
    })

    client.interceptors.response.use(
      (response) => response,
      (error) => {
        const normalized = extractApiError(error)
        const hadToken = Boolean(aToken || readStoredAdminToken())

        if (normalized.status === 401 && hadToken) {
          clearStoredAdminToken()
          setATokenState('')
          setAdminAccount(null)
          setDoctors([])
          setAppointments([])
          setDashData(false)
          setAuditEvents([])
          toast.error('Session expired. Please sign in again.')
        }

        const wrapped = new Error(normalized.message)
        wrapped.normalized = true
        wrapped.status = normalized.status
        wrapped.code = normalized.code
        wrapped.requestId = normalized.requestId
        wrapped.fieldErrors = normalized.fieldErrors
        return Promise.reject(wrapped)
      },
    )

    return client
  }, [backendUrl, aToken])

  const verifyAdminSession = useCallback(async () => {
    if (!backendUrl || !aToken) return null
    try {
      const { data } = await adminApi.get('/api/v1/auth/me')
      const account = data?.data?.account
      if (!account || account.role !== 'ADMIN') {
        logoutAdmin()
        toast.error('Admin session verification failed. Please sign in again.')
        return null
      }
      setAdminAccount(account)
      return account
    } catch (error) {
      const parsed = extractApiError(error)
      if (parsed.status !== 401) {
        toast.error(parsed.message)
      }
      return null
    }
  }, [aToken, adminApi, backendUrl, logoutAdmin])

  const getAllDoctors = useCallback(async () => {
    if (!backendUrl) {
      toast.error('API base URL (VITE_API_BASE_URL) is not configured.')
      return
    }
    try {
      const { data } = await adminApi.get('/api/v1/doctors', {
        params: { page: 1, limit: 50 },
      })
      const items = Array.isArray(data?.data?.items) ? data.data.items : []
      setDoctors(items.map(mapDoctorWithAliases))
    } catch (error) {
      const parsed = extractApiError(error)
      toast.error(parsed.message)
    }
  }, [adminApi, backendUrl])

  const getDashData = useCallback(
    async ({ from, to } = {}) => {
      if (!backendUrl || !aToken) return
      const defaults = getDefaultAnalyticsRange()
      try {
        const { data } = await adminApi.get('/api/v1/clinic/admin/analytics', {
          params: {
            from: from || defaults.from,
            to: to || defaults.to,
          },
        })
        setDashData(data?.data ?? false)
      } catch (error) {
        const parsed = extractApiError(error)
        if (parsed.status !== 401) {
          toast.error(parsed.message)
        }
      }
    },
    [aToken, adminApi, backendUrl],
  )

  const getAuditEvents = useCallback(
    async (params = {}) => {
      if (!backendUrl || !aToken) return
      const query = {}
      for (const key of ['entityType', 'entityId', 'actorRole', 'action', 'from', 'to', 'page', 'limit']) {
        if (params[key] !== undefined && params[key] !== '') {
          query[key] = params[key]
        }
      }
      try {
        const { data } = await adminApi.get('/api/v1/clinic/admin/audit-events', { params: query })
        setAuditEvents(Array.isArray(data?.data?.items) ? data.data.items : [])
      } catch (error) {
        const parsed = extractApiError(error)
        if (parsed.status !== 401) {
          toast.error(parsed.message)
        }
      }
    },
    [aToken, adminApi, backendUrl],
  )

  const cancelAppointment = useCallback(
    async (appointmentId, reason) => {
      const trimmedReason = typeof reason === 'string' ? reason.trim() : ''
      if (!trimmedReason) {
        toast.error('A cancellation reason is required for admin overrides.')
        return false
      }
      try {
        await adminApi.post(
          `/api/v1/appointments/${appointmentId}/cancel`,
          { reason: trimmedReason },
          { headers: { 'Idempotency-Key': makeIdempotencyKey('admin-cancel') } },
        )
        toast.success('Appointment cancelled.')
        if (dashData) {
          await getDashData()
        }
        return true
      } catch (error) {
        const parsed = extractApiError(error)
        toast.error(parsed.message)
        return false
      }
    },
    [adminApi, dashData, getDashData],
  )

  const changeAvailability = useCallback(() => {
    toast.info('This legacy admin action is queued for a post-MVP v1 endpoint.')
  }, [])

  const getAllAppointments = useCallback(() => {
    toast.info('This legacy admin action is queued for a post-MVP v1 endpoint.')
  }, [])

  const getAdminAppointments = useCallback(
    async (params = {}) => {
      if (!backendUrl || !aToken) {
        return {
          ok: false,
          error: { message: 'Admin session is not active.', requestId: '', fieldErrors: {} },
        }
      }
      const query = {}
      for (const key of [
        'page',
        'limit',
        'status',
        'paymentStatus',
        'doctorId',
        'patientId',
        'from',
        'to',
        'q',
        'sort',
      ]) {
        if (params[key] !== undefined && params[key] !== null && String(params[key]).trim() !== '') {
          query[key] = typeof params[key] === 'string' ? params[key].trim() : params[key]
        }
      }
      try {
        const { data } = await adminApi.get('/api/v1/clinic/admin/appointments', { params: query })
        const items = Array.isArray(data?.data?.items) ? data.data.items : []
        const pagination = data?.data?.pagination ?? {
          page: Number(query.page) || 1,
          limit: Number(query.limit) || 20,
          total: items.length,
          totalPages: 0,
        }
        return { ok: true, items, pagination }
      } catch (error) {
        return { ok: false, error: extractApiError(error) }
      }
    },
    [aToken, adminApi, backendUrl],
  )

  const getAdminDoctors = useCallback(
    async ({ page = 1, limit = 20, q = '', speciality = '', includeDeleted = false } = {}) => {
      if (!backendUrl || !aToken) {
        return { ok: false, error: { message: 'Admin session is not active.', requestId: '', fieldErrors: {} } }
      }
      const params = { page, limit, includeDeleted: includeDeleted ? 'true' : 'false' }
      if (q && q.trim()) params.q = q.trim()
      if (speciality && speciality.trim()) params.speciality = speciality.trim()
      try {
        const { data } = await adminApi.get('/api/v1/clinic/admin/doctors', { params })
        const items = Array.isArray(data?.data?.items) ? data.data.items : []
        const pagination = data?.data?.pagination ?? { page: 1, limit, total: items.length, totalPages: 1 }
        setDoctors(items.map(mapDoctorWithAliases))
        return { ok: true, items, pagination }
      } catch (error) {
        return { ok: false, error: extractApiError(error) }
      }
    },
    [aToken, adminApi, backendUrl],
  )

  const createDoctor = useCallback(
    async (formData) => {
      if (!backendUrl || !aToken) {
        return { ok: false, error: { message: 'Admin session is not active.', requestId: '', fieldErrors: {} } }
      }
      try {
        const { data } = await adminApi.post('/api/v1/clinic/admin/doctors', formData, {
          timeout: 30000,
        })
        toast.success('Doctor added successfully.')
        return { ok: true, data: data?.data ?? null }
      } catch (error) {
        const parsed = extractApiError(error)
        if (parsed.status !== 401) {
          toast.error(parsed.message)
        }
        return { ok: false, error: parsed }
      }
    },
    [aToken, adminApi, backendUrl],
  )

  const updateDoctor = useCallback(
    async (doctorId, payload) => {
      if (!backendUrl || !aToken) {
        return { ok: false, error: { message: 'Admin session is not active.', requestId: '', fieldErrors: {} } }
      }
      try {
        const { data } = await adminApi.patch(
          `/api/v1/clinic/admin/doctors/${doctorId}`,
          payload,
          { timeout: 30000 },
        )
        toast.success('Doctor profile updated.')
        return { ok: true, data: data?.data ?? null }
      } catch (error) {
        const parsed = extractApiError(error)
        if (parsed.status !== 401) {
          toast.error(parsed.message)
        }
        return { ok: false, error: parsed }
      }
    },
    [aToken, adminApi, backendUrl],
  )

  const updateDoctorAvailability = useCallback(
    async (doctorId, acceptingBookings) => {
      if (!backendUrl || !aToken) {
        return {
          ok: false,
          error: { message: 'Admin session is not active.', requestId: '', fieldErrors: {} },
        }
      }
      try {
        const { data } = await adminApi.patch(
          `/api/v1/clinic/admin/doctors/${doctorId}/availability`,
          { acceptingBookings: Boolean(acceptingBookings) },
        )
        const updatedDoctor = data?.data?.doctor ?? null
        const changed = Boolean(data?.data?.changed)
        if (updatedDoctor) {
          const name = updatedDoctor.name || 'Doctor'
          if (changed) {
            toast.success(
              updatedDoctor.acceptingBookings
                ? `${name} is now accepting bookings.`
                : `Bookings paused for ${name}.`,
            )
          }
        }
        return { ok: true, doctor: updatedDoctor, changed }
      } catch (error) {
        const parsed = extractApiError(error)
        if (parsed.status !== 401) {
          toast.error(parsed.message)
        }
        return { ok: false, error: parsed }
      }
    },
    [aToken, adminApi, backendUrl],
  )

  const removeDoctor = useCallback(
    async (doctorId, reason = '') => {
      if (!backendUrl || !aToken) {
        return { ok: false, error: { message: 'Admin session is not active.', requestId: '', fieldErrors: {} } }
      }
      try {
        const { data } = await adminApi.delete(`/api/v1/clinic/admin/doctors/${doctorId}`, {
          data: { reason: typeof reason === 'string' ? reason.trim() : '' },
        })
        toast.success('Doctor removed from clinic.')
        return { ok: true, data: data?.data ?? null }
      } catch (error) {
        const parsed = extractApiError(error)
        if (parsed.status !== 401) {
          toast.error(parsed.message)
        }
        return { ok: false, error: parsed }
      }
    },
    [aToken, adminApi, backendUrl],
  )

  const value = useMemo(
    () => ({
      aToken,
      setAToken,
      logoutAdmin,
      verifyAdminSession,
      adminAccount,
      backendUrl,
      configError,
      adminApi,
      doctors,
      getAllDoctors,
      getAdminDoctors,
      getAdminAppointments,
      createDoctor,
      updateDoctor,
      updateDoctorAvailability,
      removeDoctor,
      changeAvailability,
      appointments,
      setAppointments,
      getAllAppointments,
      cancelAppointment,
      dashData,
      getDashData,
      auditEvents,
      getAuditEvents,
    }),
    [
      aToken,
      setAToken,
      logoutAdmin,
      verifyAdminSession,
      adminAccount,
      backendUrl,
      configError,
      adminApi,
      doctors,
      getAllDoctors,
      getAdminDoctors,
      getAdminAppointments,
      createDoctor,
      updateDoctor,
      updateDoctorAvailability,
      removeDoctor,
      changeAvailability,
      appointments,
      getAllAppointments,
      cancelAppointment,
      dashData,
      getDashData,
      auditEvents,
      getAuditEvents,
    ],
  )

  return <AdminContext.Provider value={value}>{props.children}</AdminContext.Provider>
}

export default AdminContextProvider
