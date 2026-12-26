import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-toastify'

const PATIENT_TOKEN_KEY = 'token'
const RAW_API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')

// eslint-disable-next-line react-refresh/only-export-components
export const AppContext = createContext()

// eslint-disable-next-line react-refresh/only-export-components
export function extractApiError(error) {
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

  if (typeof error?.code === 'string' && typeof error?.message === 'string' && error?.normalized) {
    return {
      status: error.status ?? 0,
      code: error.code,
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

// eslint-disable-next-line react-refresh/only-export-components
export function formatMoneyMinor(amountMinor, currency = 'INR') {
  const safeMinor = typeof amountMinor === 'number' && Number.isFinite(amountMinor) ? amountMinor : 0
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: safeMinor % 100 === 0 ? 0 : 2,
  }).format(safeMinor / 100)
}

// eslint-disable-next-line react-refresh/only-export-components
export function formatUtcDateTime(isoString, timeZone = 'Asia/Kolkata') {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: timeZone || 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date)
  } catch {
    return date.toISOString()
  }
}

function mapDoctorWithAliases(doc) {
  const feeMinor = typeof doc.consultationFeeMinor === 'number' ? doc.consultationFeeMinor : 0
  const years = typeof doc.experienceYears === 'number' ? doc.experienceYears : 0
  return {
    ...doc,
    _id: doc.id,
    image: doc.profileImage || '',
    fees: Math.round(feeMinor / 100),
    available: Boolean(doc.acceptingBookings),
    degree: doc.qualifications || '',
    experience: `${years} ${years === 1 ? 'Year' : 'Years'}`,
  }
}

function readInitialToken() {
  try {
    localStorage.removeItem(PATIENT_TOKEN_KEY)
    return sessionStorage.getItem(PATIENT_TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

const AppContextProvider = (props) => {
  const currencySymbol = '₹'
  const backendUrl = RAW_API_BASE_URL
  const configError = backendUrl ? '' : 'API base URL (VITE_API_BASE_URL) is not configured.'

  const [doctors, setDoctors] = useState([])
  const [doctorsLoading, setDoctorsLoading] = useState(false)
  const [doctorsError, setDoctorsError] = useState(configError)

  const [token, setTokenState] = useState(readInitialToken)
  const tokenRef = useRef(token)

  const [userData, setUserData] = useState(false)
  const [notifications, setNotifications] = useState([])
  const notificationsRef = useRef(notifications)
  const [unreadCount, setUnreadCount] = useState(0)
  const [notificationsLoading, setNotificationsLoading] = useState(false)

  useEffect(() => {
    tokenRef.current = token
  }, [token])

  useEffect(() => {
    notificationsRef.current = notifications
  }, [notifications])

  const setToken = useCallback((nextToken) => {
    const normalized = typeof nextToken === 'string' ? nextToken.trim() : ''
    try {
      localStorage.removeItem(PATIENT_TOKEN_KEY)
      if (normalized) {
        sessionStorage.setItem(PATIENT_TOKEN_KEY, normalized)
      } else {
        sessionStorage.removeItem(PATIENT_TOKEN_KEY)
      }
    } catch {
      // Storage may be blocked in restricted browser contexts; state update still proceeds.
    }
    tokenRef.current = normalized
    setTokenState(normalized)
  }, [])

  const logout = useCallback(() => {
    setToken('')
    setUserData(false)
    setNotifications([])
    setUnreadCount(0)
  }, [setToken])

  const apiClient = useMemo(() => {
    const client = axios.create({
      baseURL: backendUrl || undefined,
      timeout: 15000,
    })

    client.interceptors.request.use((reqConfig) => {
      const activeToken =
        tokenRef.current ||
        (() => {
          try {
            return sessionStorage.getItem(PATIENT_TOKEN_KEY) || ''
          } catch {
            return ''
          }
        })()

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
        const hadToken = Boolean(tokenRef.current)

        if (normalized.status === 401 && hadToken) {
          try {
            sessionStorage.removeItem(PATIENT_TOKEN_KEY)
            localStorage.removeItem(PATIENT_TOKEN_KEY)
          } catch {
            // Ignore storage errors during forced sign-out.
          }
          tokenRef.current = ''
          setTokenState('')
          setUserData(false)
          setNotifications([])
          setUnreadCount(0)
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
  }, [backendUrl])

  const getDoctorsData = useCallback(async () => {
    if (!backendUrl) {
      setDoctorsError('API base URL (VITE_API_BASE_URL) is not configured.')
      return
    }

    setDoctorsLoading(true)
    setDoctorsError('')
    try {
      const { data } = await apiClient.get('/api/v1/doctors', {
        params: { page: 1, limit: 50 },
      })
      const items = Array.isArray(data?.data?.items) ? data.data.items : []
      setDoctors(items.map(mapDoctorWithAliases))
    } catch (error) {
      const parsed = extractApiError(error)
      setDoctorsError(parsed.message)
      toast.error(parsed.message)
    } finally {
      setDoctorsLoading(false)
    }
  }, [apiClient, backendUrl])

  const loadUserProfileData = useCallback(async () => {
    if (!backendUrl || !tokenRef.current) return
    try {
      const { data } = await apiClient.get('/api/v1/auth/me')
      const account = data?.data?.account
      if (account) {
        setUserData({
          ...account,
          image: account.profileImage || '',
        })
      }
    } catch (error) {
      const parsed = extractApiError(error)
      if (parsed.status !== 401) {
        toast.error(parsed.message)
      }
    }
  }, [apiClient, backendUrl])

  const uploadProfilePhoto = useCallback(
    async (file) => {
      if (!backendUrl || !tokenRef.current) {
        const error = new Error('Please sign in to upload a profile photo.')
        error.normalized = true
        error.status = 401
        error.code = 'AUTH_REQUIRED'
        error.requestId = ''
        error.fieldErrors = {}
        throw error
      }

      const formData = new FormData()
      formData.append('image', file)

      const { data } = await apiClient.patch('/api/v1/auth/me/avatar', formData)
      const account = data?.data?.account
      if (account) {
        setUserData({
          ...account,
          image: account.profileImage || '',
        })
      }
      return account
    },
    [apiClient, backendUrl],
  )

  const loadNotifications = useCallback(async () => {
    if (!backendUrl || !tokenRef.current) return
    setNotificationsLoading(true)
    try {
      const { data } = await apiClient.get('/api/v1/notifications', {
        params: { page: 1, limit: 20 },
      })
      const items = Array.isArray(data?.data?.items) ? data.data.items : []
      setNotifications(items)
      setUnreadCount(typeof data?.data?.unreadCount === 'number' ? data.data.unreadCount : 0)
    } catch (error) {
      const parsed = extractApiError(error)
      if (parsed.status !== 401) {
        toast.error(parsed.message)
      }
    } finally {
      setNotificationsLoading(false)
    }
  }, [apiClient, backendUrl])

  const markNotificationRead = useCallback(
    async (notificationId) => {
      if (!backendUrl || !tokenRef.current || !notificationId) return
      try {
        const { data } = await apiClient.patch(`/api/v1/notifications/${notificationId}/read`)
        const updated = data?.data?.notification
        if (updated) {
          const existing = notificationsRef.current.find((item) => item.id === notificationId)
          const wasUnread = existing
            ? existing.deliveryStatus !== 'READ' && !existing.readAt
            : false
          const nextList = notificationsRef.current.map((item) =>
            item.id === notificationId ? { ...item, ...updated } : item,
          )
          notificationsRef.current = nextList
          setNotifications(nextList)
          if (wasUnread) {
            setUnreadCount((prev) => Math.max(0, prev - 1))
          }
        }
      } catch (error) {
        const parsed = extractApiError(error)
        toast.error(parsed.message)
      }
    },
    [apiClient, backendUrl],
  )

  const joinWaitlist = useCallback(
    async ({ doctorId, date }) => {
      const { data } = await apiClient.post('/api/v1/waitlist', { doctorId, date })
      return data?.data?.waitlistEntry ?? null
    },
    [apiClient],
  )

  const getMyWaitlist = useCallback(
    async ({ status, page = 1, limit = 10 } = {}) => {
      const params = { page, limit }
      if (status) {
        params.status = status
      }
      const { data } = await apiClient.get('/api/v1/waitlist/me', { params })
      return data?.data ?? { items: [], pagination: { page, limit, total: 0, totalPages: 0 } }
    },
    [apiClient],
  )

  const leaveWaitlist = useCallback(
    async (entryId) => {
      const { data } = await apiClient.delete(`/api/v1/waitlist/${entryId}`)
      return data?.data?.waitlistEntry ?? null
    },
    [apiClient],
  )

  const claimWaitlistOffer = useCallback(
    async (entryId, idempotencyKey) => {
      const { data } = await apiClient.post(
        `/api/v1/waitlist/${entryId}/claim`,
        {},
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
      return data?.data ?? null
    },
    [apiClient],
  )

  useEffect(() => {
    getDoctorsData()
  }, [getDoctorsData])

  useEffect(() => {
    if (token) {
      loadUserProfileData()
      loadNotifications()
    } else {
      setUserData(false)
      setNotifications([])
      setUnreadCount(0)
    }
  }, [token, loadUserProfileData, loadNotifications])

  const value = useMemo(
    () => ({
      doctors,
      doctorsLoading,
      doctorsError,
      getDoctorsData,
      currencySymbol,
      formatMoneyMinor,
      formatUtcDateTime,
      token,
      setToken,
      logout,
      backendUrl,
      configError,
      apiClient,
      userData,
      setUserData,
      loadUserProfileData,
      uploadProfilePhoto,
      notifications,
      unreadCount,
      notificationsLoading,
      loadNotifications,
      markNotificationRead,
      joinWaitlist,
      getMyWaitlist,
      leaveWaitlist,
      claimWaitlistOffer,
    }),
    [
      doctors,
      doctorsLoading,
      doctorsError,
      getDoctorsData,
      currencySymbol,
      token,
      setToken,
      logout,
      backendUrl,
      configError,
      apiClient,
      userData,
      loadUserProfileData,
      uploadProfilePhoto,
      notifications,
      unreadCount,
      notificationsLoading,
      loadNotifications,
      markNotificationRead,
      joinWaitlist,
      getMyWaitlist,
      leaveWaitlist,
      claimWaitlistOffer,
    ],
  )

  return <AppContext.Provider value={value}>{props.children}</AppContext.Provider>
}

export default AppContextProvider
