import { createContext, useCallback, useMemo, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-toastify'

const DOCTOR_TOKEN_KEY = 'dToken'
const RAW_API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')

// eslint-disable-next-line react-refresh/only-export-components
export const DoctorContext = createContext()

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

function readInitialDoctorToken() {
  try {
    localStorage.removeItem(DOCTOR_TOKEN_KEY)
    return sessionStorage.getItem(DOCTOR_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

function readStoredDoctorToken() {
  try {
    return sessionStorage.getItem(DOCTOR_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

function clearStoredDoctorToken() {
  try {
    sessionStorage.removeItem(DOCTOR_TOKEN_KEY)
    localStorage.removeItem(DOCTOR_TOKEN_KEY)
  } catch {
    // Ignore storage errors during forced sign-out.
  }
}

const DoctorContextProvider = (props) => {
  const backendUrl = RAW_API_BASE_URL
  const configError = backendUrl ? '' : 'API base URL (VITE_API_BASE_URL) is not configured.'

  const [dToken, setDTokenState] = useState(readInitialDoctorToken)
  const [appointments, setAppointments] = useState([])
  const [dashData, setDashData] = useState(false)
  const [profileData, setProfileData] = useState(false)

  const setDToken = useCallback((nextToken) => {
    const normalized = typeof nextToken === 'string' ? nextToken.trim() : ''
    try {
      localStorage.removeItem(DOCTOR_TOKEN_KEY)
      if (normalized) {
        sessionStorage.setItem(DOCTOR_TOKEN_KEY, normalized)
      } else {
        sessionStorage.removeItem(DOCTOR_TOKEN_KEY)
      }
    } catch {
      // Ignore storage access errors in restricted browsers.
    }
    setDTokenState(normalized)
    if (!normalized) {
      setAppointments([])
      setDashData(false)
      setProfileData(false)
    }
  }, [])

  const logoutDoctor = useCallback(() => {
    setDToken('')
  }, [setDToken])

  const doctorApi = useMemo(() => {
    const client = axios.create({
      baseURL: backendUrl || undefined,
      timeout: 15000,
    })

    client.interceptors.request.use((reqConfig) => {
      const activeToken = dToken || readStoredDoctorToken()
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
        const hadToken = Boolean(dToken || readStoredDoctorToken())

        if (normalized.status === 401 && hadToken) {
          clearStoredDoctorToken()
          setDTokenState('')
          setAppointments([])
          setDashData(false)
          setProfileData(false)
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
  }, [backendUrl, dToken])

  const getProfileData = useCallback(async () => {
    if (!backendUrl || !dToken) return null
    try {
      const { data } = await doctorApi.get('/api/v1/auth/me')
      const account = data?.data?.account
      if (!account || account.role !== 'DOCTOR') {
        logoutDoctor()
        toast.error('Doctor session verification failed. Please sign in again.')
        return null
      }
      setProfileData(account)
      return account
    } catch (error) {
      const parsed = extractApiError(error)
      if (parsed.status !== 401) {
        toast.error(parsed.message)
      }
      return null
    }
  }, [backendUrl, dToken, doctorApi, logoutDoctor])

  const getAppointments = useCallback(
    async ({ status, page = 1, limit = 50 } = {}) => {
      if (!backendUrl || !dToken) return
      const params = { page, limit }
      if (status) {
        params.status = status
      }
      try {
        const { data } = await doctorApi.get('/api/v1/appointments/doctor', { params })
        const items = Array.isArray(data?.data?.items) ? data.data.items : []
        setAppointments(items)
      } catch (error) {
        const parsed = extractApiError(error)
        if (parsed.status !== 401) {
          toast.error(parsed.message)
        }
      }
    },
    [backendUrl, dToken, doctorApi],
  )

  const getDashData = useCallback(
    async ({ from, to } = {}) => {
      if (!backendUrl || !dToken) return
      const defaults = getDefaultAnalyticsRange()
      try {
        const { data } = await doctorApi.get('/api/v1/clinic/doctor/analytics', {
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
    [backendUrl, dToken, doctorApi],
  )

  const completeAppointment = useCallback(
    async (appointmentId, payload = {}) => {
      try {
        await doctorApi.post(`/api/v1/clinic/appointments/${appointmentId}/complete`, payload)
        toast.success('Consultation marked completed.')
        await Promise.all([getAppointments(), getDashData()])
        return true
      } catch (error) {
        const parsed = extractApiError(error)
        toast.error(parsed.message)
        return false
      }
    },
    [doctorApi, getAppointments, getDashData],
  )

  const issuePrescription = useCallback(
    async (appointmentId, payload) => {
      try {
        const { data } = await doctorApi.post(
          `/api/v1/clinic/appointments/${appointmentId}/prescription`,
          payload,
        )
        toast.success('Prescription issued.')
        return data?.data?.prescription ?? null
      } catch (error) {
        const parsed = extractApiError(error)
        toast.error(parsed.message)
        return null
      }
    },
    [doctorApi],
  )

  const markNoShow = useCallback(
    async (appointmentId, reason) => {
      const trimmedReason = typeof reason === 'string' ? reason.trim() : ''
      if (!trimmedReason) {
        toast.error('A reason is required to mark an appointment as no-show.')
        return false
      }
      try {
        await doctorApi.post(`/api/v1/clinic/appointments/${appointmentId}/no-show`, {
          reason: trimmedReason,
        })
        toast.success('Appointment marked as no-show.')
        await Promise.all([getAppointments(), getDashData()])
        return true
      } catch (error) {
        const parsed = extractApiError(error)
        toast.error(parsed.message)
        return false
      }
    },
    [doctorApi, getAppointments, getDashData],
  )

  const cancelAppointment = useCallback(
    async (appointmentId, reason) => {
      const trimmedReason = typeof reason === 'string' ? reason.trim() : ''
      if (!trimmedReason) {
        toast.error('A reason is required to cancel an appointment.')
        return false
      }
      try {
        await doctorApi.post(
          `/api/v1/appointments/${appointmentId}/cancel`,
          { reason: trimmedReason },
          { headers: { 'Idempotency-Key': makeIdempotencyKey('doc-cancel') } },
        )
        toast.success('Appointment cancelled.')
        await Promise.all([getAppointments(), getDashData()])
        return true
      } catch (error) {
        const parsed = extractApiError(error)
        toast.error(parsed.message)
        return false
      }
    },
    [doctorApi, getAppointments, getDashData],
  )

  const updateMySchedule = useCallback(
    async (payload) => {
      try {
        const { data } = await doctorApi.put('/api/v1/doctors/me/schedule', payload)
        toast.success('Schedule updated.')
        return data?.data ?? null
      } catch (error) {
        const parsed = extractApiError(error)
        toast.error(parsed.message)
        return null
      }
    },
    [doctorApi],
  )

  const value = useMemo(
    () => ({
      dToken,
      setDToken,
      logoutDoctor,
      backendUrl,
      configError,
      doctorApi,
      appointments,
      setAppointments,
      getAppointments,
      completeAppointment,
      issuePrescription,
      markNoShow,
      cancelAppointment,
      updateMySchedule,
      dashData,
      setDashData,
      getDashData,
      profileData,
      setProfileData,
      getProfileData,
    }),
    [
      dToken,
      setDToken,
      logoutDoctor,
      backendUrl,
      configError,
      doctorApi,
      appointments,
      getAppointments,
      completeAppointment,
      issuePrescription,
      markNoShow,
      cancelAppointment,
      updateMySchedule,
      dashData,
      getDashData,
      profileData,
      getProfileData,
    ],
  )

  return <DoctorContext.Provider value={value}>{props.children}</DoctorContext.Provider>
}

export default DoctorContextProvider
