import { createContext } from 'react'

// eslint-disable-next-line react-refresh/only-export-components
export const AppContext = createContext()

const MONTHS = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function formatMoneyMinor(amountMinor, currency = 'INR') {
  const safeMinor = typeof amountMinor === 'number' && Number.isFinite(amountMinor) ? amountMinor : 0
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: safeMinor % 100 === 0 ? 0 : 2,
  }).format(safeMinor / 100)
}

function formatUtcDateTime(isoString, timeZone = 'Asia/Kolkata') {
  if (!isoString) return '—'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date)
}

function calculateAge(dob) {
  if (!dob) return '—'
  const birthDate = new Date(dob)
  if (Number.isNaN(birthDate.getTime())) return '—'
  const today = new Date()
  let age = today.getFullYear() - birthDate.getFullYear()
  const monthDiff = today.getMonth() - birthDate.getMonth()
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
    age -= 1
  }
  return age >= 0 ? age : '—'
}

function slotDateFormate(slotDate) {
  if (typeof slotDate !== 'string' || !slotDate.includes('_')) return formatUtcDateTime(slotDate)
  const dateArray = slotDate.split('_')
  return `${dateArray[0]} ${MONTHS[Number(dateArray[1])] || ''} ${dateArray[2]}`
}

function formatTime(time) {
  if (!time) return '—'
  const date = new Date(`2000-01-01 ${time}`)
  if (Number.isNaN(date.getTime())) return String(time)
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
}

const AppContextProvider = (props) => {
  const currency = '₹'

  const value = {
    calculateAge,
    slotDateFormate,
    formatTime,
    formatMoneyMinor,
    formatUtcDateTime,
    currency,
    cuurency: currency,
  }

  return <AppContext.Provider value={value}>{props.children}</AppContext.Provider>
}

export default AppContextProvider
