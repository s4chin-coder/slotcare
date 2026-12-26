import { useContext, useEffect } from 'react'
import { NavLink } from 'react-router-dom'
import {
  CalendarCheck,
  CalendarClock,
  LayoutDashboard,
  ShieldCheck,
  Stethoscope,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { AdminContext } from '../context/AdminContext'
import { DoctorContext } from '../context/DoctorContext'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const ADMIN_ITEMS = [
  { to: '/admin-dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/all-appointments', label: 'Appointments', icon: CalendarCheck },
  { to: '/add-doctor', label: 'Add Doctor', icon: UserPlus },
  { to: '/doctor-list', label: 'Doctor Directory', icon: Users },
]

const DOCTOR_ITEMS = [
  { to: '/doctor-dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/doctor-appointments', label: 'Appointments', icon: CalendarClock },
  { to: '/doctor-profile', label: 'Profile & Schedule', icon: Stethoscope },
]

const Sidebar = ({ mobileOpen = false, onClose }) => {
  const { aToken } = useContext(AdminContext)
  const { dToken } = useContext(DoctorContext)

  useEffect(() => {
    if (!mobileOpen) return
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && onClose) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [mobileOpen, onClose])

  const isAdmin = Boolean(aToken)
  const items = isAdmin ? ADMIN_ITEMS : dToken ? DOCTOR_ITEMS : []
  const sectionLabel = isAdmin ? 'Admin workspace' : 'Clinical workspace'

  const renderLinks = (onItemClick) => (
    <nav aria-label={sectionLabel} className='flex flex-col h-full'>
      <div className='px-4 pt-5 pb-2'>
        <p className='text-[11px] font-semibold uppercase tracking-wider text-slate-600'>
          {sectionLabel}
        </p>
      </div>

      <ul className='flex-1 space-y-1 px-2.5'>
        {items.map((item) => {
          const Icon = item.icon
          return (
            <li key={item.to}>
              <NavLink
                to={item.to}
                onClick={onItemClick}
                className={({ isActive }) =>
                  `relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${FOCUS_RING} ${
                    isActive
                      ? 'bg-blue-50 text-blue-800 font-semibold border-l-2 border-blue-700 rounded-l-none'
                      : 'text-slate-700 font-medium hover:bg-slate-100 hover:text-slate-900 border-l-2 border-transparent'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={`h-4 w-4 shrink-0 ${isActive ? 'text-blue-700' : 'text-slate-500'}`}
                      aria-hidden='true'
                    />
                    <span className='truncate'>{item.label}</span>
                  </>
                )}
              </NavLink>
            </li>
          )
        })}
      </ul>

      <div className='m-3 rounded-xl border border-slate-300/80 bg-slate-100 p-3'>
        <div className='flex items-center gap-2 text-xs font-semibold text-slate-900'>
          <ShieldCheck className='h-3.5 w-3.5 shrink-0 text-blue-700' aria-hidden='true' />
          <span>Backend RBAC enforced</span>
        </div>
        <p className='mt-1 text-[11px] leading-relaxed text-slate-600'>
          Role-scoped 15-min tab session.
        </p>
      </div>
    </nav>
  )

  return (
    <>
      {/* Desktop sidebar */}
      <aside className='hidden md:block w-60 shrink-0 border-r border-slate-300/80 bg-white sticky top-16 h-[calc(100vh-4rem)]'>
        {renderLinks(undefined)}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className='fixed inset-0 z-50 md:hidden' role='dialog' aria-modal='true' aria-label='Staff navigation'>
          <div
            className='fixed inset-0 bg-slate-900/50 backdrop-blur-sm'
            onClick={onClose}
            aria-hidden='true'
          />
          <aside className='fixed inset-y-0 left-0 flex w-64 max-w-[82vw] flex-col bg-white border-r border-slate-300/80 shadow-xl'>
            <div className='flex h-16 items-center justify-between border-b border-slate-200 px-4'>
              <span className='inline-flex items-center gap-2 text-sm font-bold text-slate-900'>
                <span className='flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-white'>
                  <Stethoscope className='h-4 w-4' aria-hidden='true' />
                </span>
                slotCare
              </span>
              <button
                type='button'
                aria-label='Close navigation menu'
                onClick={onClose}
                className={`rounded-lg p-1.5 text-slate-700 hover:bg-slate-100 hover:text-slate-900 cursor-pointer ${FOCUS_RING}`}
              >
                <X className='h-4 w-4' aria-hidden='true' />
              </button>
            </div>
            <div className='flex-1 overflow-y-auto'>{renderLinks(onClose)}</div>
          </aside>
        </div>
      )}
    </>
  )
}

export default Sidebar
