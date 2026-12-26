import { useContext } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogOut, Menu, ShieldCheck, Stethoscope, X } from 'lucide-react'
import { AdminContext } from '../context/AdminContext'
import { DoctorContext } from '../context/DoctorContext'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const Navbar = ({ mobileMenuOpen = false, onToggleMobileMenu }) => {
  const { aToken, logoutAdmin, adminAccount } = useContext(AdminContext)
  const { dToken, logoutDoctor, profileData } = useContext(DoctorContext)
  const navigate = useNavigate()

  const isAdmin = Boolean(aToken)
  const homePath = isAdmin ? '/admin-dashboard' : '/doctor-dashboard'
  const displayName = isAdmin ? adminAccount?.name : profileData?.name

  const logout = () => {
    navigate('/login')
    if (aToken) logoutAdmin()
    if (dToken) logoutDoctor()
  }

  return (
    <header className='sticky top-0 z-40 h-16 border-b border-slate-200 bg-white/95 backdrop-blur'>
      <div className='flex h-full items-center justify-between gap-4 px-4 sm:px-6'>
        <div className='flex items-center gap-3 min-w-0'>
          <button
            type='button'
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            onClick={onToggleMobileMenu}
            className={`inline-flex md:hidden h-9 w-9 items-center justify-center rounded-xl border border-slate-300/80 bg-white text-slate-800 hover:bg-slate-100 transition cursor-pointer ${FOCUS_RING}`}
          >
            {mobileMenuOpen ? (
              <X className='h-4 w-4' aria-hidden='true' />
            ) : (
              <Menu className='h-4 w-4' aria-hidden='true' />
            )}
          </button>

          <button
            type='button'
            onClick={() => {
              navigate(homePath)
              window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
            }}
            className={`inline-flex items-center gap-2.5 cursor-pointer rounded-lg p-0.5 ${FOCUS_RING}`}
            aria-label='slotCare dashboard home'
          >
            <span className='flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white shadow-sm'>
              <Stethoscope className='h-5 w-5' aria-hidden='true' />
            </span>
            <span className='text-base font-bold tracking-tight text-slate-900'>
              slotCare
            </span>
          </button>

          <span className='hidden sm:inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800'>
            <ShieldCheck className='h-3 w-3 text-blue-700' aria-hidden='true' />
            {isAdmin ? 'Admin' : 'Doctor'}
          </span>
        </div>

        <div className='flex items-center gap-3 shrink-0'>
          {displayName && (
            <span className='hidden sm:inline text-xs font-semibold text-slate-700 max-w-[180px] truncate'>
              {displayName}
            </span>
          )}
          <button
            type='button'
            onClick={logout}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 shadow-sm hover:border-blue-500 hover:bg-slate-100 transition cursor-pointer ${FOCUS_RING}`}
          >
            <LogOut className='h-3.5 w-3.5' aria-hidden='true' />
            Sign out
          </button>
        </div>
      </div>
    </header>
  )
}

export default Navbar
