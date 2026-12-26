import { useContext, useEffect, useRef, useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import {
  Bell,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ListChecks,
  LogOut,
  Menu,
  Stethoscope,
  User,
  X,
} from 'lucide-react'
import { AppContext } from '../context/AppContext'
import { isSafeWaitlistLinkPath } from '../utils/safeRedirect'

function getInitials(name) {
  if (!name || typeof name !== 'string') return 'P'
  const parts = name.trim().split(/\s+/).slice(0, 2)
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || 'P'
}

const NAV_LINKS = [
  { to: '/', label: 'Home' },
  { to: '/doctors', label: 'Doctors' },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
]

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const Navbar = () => {
  const navigate = useNavigate()
  const {
    token,
    logout,
    userData,
    notifications,
    unreadCount,
    loadNotifications,
    markNotificationRead,
  } = useContext(AppContext)
  const [showMenu, setShowMenu] = useState(false)
  const [showAccountMenu, setShowAccountMenu] = useState(false)
  const [showNotifMenu, setShowNotifMenu] = useState(false)
  const [avatarLoadError, setAvatarLoadError] = useState(false)
  const dropdownRef = useRef(null)
  const notifRef = useRef(null)

  const handleLogout = () => {
    setShowAccountMenu(false)
    setShowNotifMenu(false)
    setShowMenu(false)
    logout()
    navigate('/')
  }

  const handleNotificationClick = async (note) => {
    const isUnread = note.deliveryStatus !== 'READ' && !note.readAt
    if (isUnread) {
      await markNotificationRead(note.id)
    }
    setShowNotifMenu(false)
    const linkPath = note.metadata?.linkPath
    if (note.type === 'WAITLIST_OFFERED' && isSafeWaitlistLinkPath(linkPath)) {
      navigate(linkPath)
    } else if (note.appointmentId) {
      navigate('/my-appointments')
    }
  }

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setShowMenu(false)
        setShowAccountMenu(false)
        setShowNotifMenu(false)
      }
    }
    const onClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setShowAccountMenu(false)
      }
      if (notifRef.current && !notifRef.current.contains(event.target)) {
        setShowNotifMenu(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onClickOutside)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onClickOutside)
    }
  }, [])

  const avatarSrc = userData?.profileImage || userData?.image || ''

  useEffect(() => {
    setAvatarLoadError(false)
  }, [avatarSrc])

  const handleLogoClick = () => {
    setShowMenu(false)
    setShowAccountMenu(false)
    setShowNotifMenu(false)
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
  }

  return (
    <header className='sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200'>
      <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16'>
        <Link
          to='/'
          onClick={handleLogoClick}
          className={`flex items-center gap-2.5 rounded-lg py-1 px-1 cursor-pointer ${FOCUS_RING}`}
          aria-label='slotCare home'
        >
          <span className='flex h-9 w-9 items-center justify-center rounded-xl bg-blue-700 text-white shadow-sm'>
            <Stethoscope className='h-5 w-5' strokeWidth={2.2} />
          </span>
          <span className='text-lg font-bold tracking-tight text-slate-900'>
            slotCare
          </span>
        </Link>

        <nav className='hidden md:flex items-center gap-1' aria-label='Main navigation'>
          {NAV_LINKS.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.to === '/'}
              className={({ isActive }) =>
                `px-3.5 py-1.5 rounded-lg text-sm transition-colors ${FOCUS_RING} ${
                  isActive
                    ? 'bg-blue-50 text-blue-800 border border-blue-200 font-semibold'
                    : 'border border-transparent text-slate-700 font-medium hover:text-slate-900 hover:bg-slate-100'
                }`
              }
            >
              {link.label}
            </NavLink>
          ))}
        </nav>

        <div className='flex items-center gap-2.5'>
          {token ? (
            <div className='hidden md:flex items-center gap-2'>
              <div className='relative' ref={notifRef}>
                <button
                  type='button'
                  onClick={() => {
                    const nextOpen = !showNotifMenu
                    setShowAccountMenu(false)
                    setShowNotifMenu(nextOpen)
                    if (nextOpen) loadNotifications()
                  }}
                  aria-expanded={showNotifMenu}
                  aria-haspopup='menu'
                  aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
                  className={`relative inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-300/80 bg-white text-slate-700 hover:border-blue-400 hover:bg-slate-50 hover:text-slate-900 transition cursor-pointer ${FOCUS_RING}`}
                >
                  <Bell className='h-4 w-4' aria-hidden='true' />
                  {unreadCount > 0 && (
                    <span className='absolute -right-1 -top-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-blue-700 px-1 py-0.5 text-[10px] font-bold leading-none text-white tabular-nums'>
                      {unreadCount}
                    </span>
                  )}
                </button>

                {showNotifMenu && (
                  <div
                    role='menu'
                    aria-label='Notifications menu'
                    className='absolute right-0 mt-2 w-80 rounded-xl border border-slate-300/80 bg-white p-2 shadow-lg'
                  >
                    <div className='flex items-center justify-between px-2.5 py-2 border-b border-slate-200'>
                      <p className='text-xs font-bold text-slate-900'>Notifications</p>
                      <button
                        type='button'
                        onClick={() => {
                          setShowNotifMenu(false)
                          navigate('/waitlist')
                        }}
                        className={`text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer rounded ${FOCUS_RING}`}
                      >
                        Open Waitlist
                      </button>
                    </div>
                    {notifications.length === 0 ? (
                      <p className='px-3 py-5 text-center text-xs text-slate-600'>
                        No notifications yet.
                      </p>
                    ) : (
                      <ul className='max-h-72 overflow-y-auto divide-y divide-slate-100'>
                        {notifications.slice(0, 8).map((note) => {
                          const isUnread = note.deliveryStatus !== 'READ' && !note.readAt
                          const hasWaitlistLink =
                            note.type === 'WAITLIST_OFFERED' &&
                            isSafeWaitlistLinkPath(note.metadata?.linkPath)
                          return (
                            <li key={note.id}>
                              <button
                                type='button'
                                role='menuitem'
                                onClick={() => handleNotificationClick(note)}
                                className={`w-full text-left rounded-lg px-2.5 py-2.5 text-xs hover:bg-slate-50 transition cursor-pointer ${FOCUS_RING} ${
                                  isUnread ? 'bg-blue-50/50' : ''
                                }`}
                              >
                                <div className='flex items-start justify-between gap-2'>
                                  <p className={`font-semibold ${isUnread ? 'text-slate-900' : 'text-slate-700'}`}>
                                    {note.title}
                                  </p>
                                  {isUnread ? (
                                    <span className='mt-1 h-2 w-2 shrink-0 rounded-full bg-blue-700' aria-hidden='true' />
                                  ) : (
                                    <CheckCircle2 className='h-3.5 w-3.5 shrink-0 text-slate-400' aria-hidden='true' />
                                  )}
                                </div>
                                <p className='mt-0.5 text-slate-600 line-clamp-2'>{note.body}</p>
                                {hasWaitlistLink && (
                                  <span className='mt-1 inline-block text-[11px] font-semibold text-blue-700'>
                                    View waitlist offer →
                                  </span>
                                )}
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className='relative' ref={dropdownRef}>
                <button
                  type='button'
                  onClick={() => {
                    setShowNotifMenu(false)
                    setShowAccountMenu((prev) => !prev)
                  }}
                  aria-expanded={showAccountMenu}
                  aria-haspopup='menu'
                  className={`flex items-center gap-2.5 rounded-xl border border-slate-300/80 bg-white pl-1.5 pr-3 py-1 text-sm font-medium text-slate-900 hover:border-blue-400 hover:bg-slate-50 transition cursor-pointer ${FOCUS_RING}`}
                >
                  {avatarSrc && !avatarLoadError ? (
                    <img
                      src={avatarSrc}
                      onError={() => setAvatarLoadError(true)}
                      alt={userData?.name ? `${userData.name} avatar` : 'Patient avatar'}
                      className='h-7 w-7 rounded-lg object-cover bg-slate-100'
                    />
                  ) : (
                    <span className='flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-800'>
                      {getInitials(userData?.name)}
                    </span>
                  )}
                  <span className='max-w-[120px] truncate'>{userData?.name || 'Account'}</span>
                  <ChevronDown className='h-4 w-4 text-slate-600' />
                </button>

                {showAccountMenu && (
                  <div
                    role='menu'
                    className='absolute right-0 mt-2 w-56 rounded-xl border border-slate-300/80 bg-white p-1.5 shadow-lg'
                  >
                    <div className='px-3 py-2 border-b border-slate-200 mb-1'>
                      <p className='text-xs font-semibold text-slate-900 truncate'>{userData?.name || 'Account'}</p>
                      {userData?.email && (
                        <p className='text-[11px] text-slate-600 truncate'>{userData.email}</p>
                      )}
                    </div>
                    <button
                      type='button'
                      role='menuitem'
                      onClick={() => {
                        setShowAccountMenu(false)
                        navigate('/my-profile')
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-800 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
                    >
                      <User className='h-4 w-4 text-slate-600' />
                      My Profile
                    </button>
                    <button
                      type='button'
                      role='menuitem'
                      onClick={() => {
                        setShowAccountMenu(false)
                        navigate('/my-appointments')
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-800 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
                    >
                      <Calendar className='h-4 w-4 text-slate-600' />
                      My Appointments
                    </button>
                    <button
                      type='button'
                      role='menuitem'
                      onClick={() => {
                        setShowAccountMenu(false)
                        navigate('/waitlist')
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-slate-800 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
                    >
                      <ListChecks className='h-4 w-4 text-slate-600' />
                      Waitlist
                    </button>
                    <div className='my-1 border-t border-slate-200' />
                    <button
                      type='button'
                      role='menuitem'
                      onClick={handleLogout}
                      className='flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-rose-800 hover:bg-rose-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-700'
                    >
                      <LogOut className='h-4 w-4' />
                      Sign out
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className='hidden md:flex items-center gap-2'>
              <Link
                to='/login?mode=signin'
                className={`rounded-lg border border-slate-300/80 bg-white px-3.5 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 hover:border-blue-400 transition cursor-pointer ${FOCUS_RING}`}
              >
                Sign in
              </Link>
              <Link
                to='/login?mode=signup'
                className={`rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 transition cursor-pointer ${FOCUS_RING}`}
              >
                Create account
              </Link>
            </div>
          )}

          <button
            type='button'
            onClick={() => setShowMenu(true)}
            className={`md:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300/80 bg-white text-slate-800 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
            aria-label='Open menu'
          >
            <Menu className='h-5 w-5' />
          </button>
        </div>
      </div>

      {showMenu && (
        <div className='fixed inset-0 z-50 md:hidden'>
          <div
            className='absolute inset-0 bg-slate-900/50 backdrop-blur-xs'
            onClick={() => setShowMenu(false)}
            aria-hidden='true'
          />
          <aside
            role='dialog'
            aria-modal='true'
            aria-label='Mobile navigation'
            className='absolute right-0 top-0 bottom-0 w-72 max-w-[85vw] bg-white border-l border-slate-300/80 shadow-xl flex flex-col'
          >
            <div className='flex items-center justify-between h-16 px-5 border-b border-slate-200'>
              <Link
                to='/'
                onClick={handleLogoClick}
                className={`flex items-center gap-2 font-bold text-slate-900 rounded-lg py-1 px-1 ${FOCUS_RING}`}
                aria-label='slotCare home'
              >
                <Stethoscope className='h-5 w-5 text-blue-700' />
                slotCare
              </Link>
              <button
                type='button'
                onClick={() => setShowMenu(false)}
                aria-label='Close menu'
                className={`inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 cursor-pointer ${FOCUS_RING}`}
              >
                <X className='h-5 w-5' />
              </button>
            </div>

            <nav className='flex-1 overflow-y-auto p-4 space-y-1'>
              {NAV_LINKS.map((link) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  end={link.to === '/'}
                  onClick={() => setShowMenu(false)}
                  className={({ isActive }) =>
                    `block rounded-xl px-4 py-2.5 text-sm transition ${FOCUS_RING} ${
                      isActive
                        ? 'bg-blue-50 text-blue-800 border border-blue-200 font-semibold'
                        : 'border border-transparent text-slate-700 font-medium hover:bg-slate-100'
                    }`
                  }
                >
                  {link.label}
                </NavLink>
              ))}

              <div className='my-3 border-t border-slate-200' />

              {token ? (
                <>
                  <NavLink
                    to='/my-profile'
                    onClick={() => setShowMenu(false)}
                    className={`flex items-center gap-2.5 rounded-xl px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-100 ${FOCUS_RING}`}
                  >
                    <User className='h-4 w-4 text-slate-600' />
                    My Profile
                  </NavLink>
                  <NavLink
                    to='/my-appointments'
                    onClick={() => setShowMenu(false)}
                    className={`flex items-center justify-between rounded-xl px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-100 ${FOCUS_RING}`}
                  >
                    <span className='flex items-center gap-2.5'>
                      <Calendar className='h-4 w-4 text-slate-600' />
                      My Appointments
                    </span>
                    {unreadCount > 0 && (
                      <span className='rounded-full bg-blue-700 px-2 py-0.5 text-[10px] font-semibold text-white tabular-nums'>
                        {unreadCount}
                      </span>
                    )}
                  </NavLink>
                  <NavLink
                    to='/waitlist'
                    onClick={() => setShowMenu(false)}
                    className={`flex items-center gap-2.5 rounded-xl px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-100 ${FOCUS_RING}`}
                  >
                    <ListChecks className='h-4 w-4 text-slate-600' />
                    Waitlist
                  </NavLink>
                  <button
                    type='button'
                    onClick={handleLogout}
                    className='flex w-full items-center gap-2.5 rounded-xl px-4 py-2.5 text-sm font-medium text-rose-800 hover:bg-rose-50 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-700'
                  >
                    <LogOut className='h-4 w-4' />
                    Sign out
                  </button>
                </>
              ) : (
                <div className='flex flex-col gap-2 pt-1'>
                  <Link
                    to='/login?mode=signup'
                    onClick={() => setShowMenu(false)}
                    className={`w-full text-center rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 cursor-pointer ${FOCUS_RING}`}
                  >
                    Create account
                  </Link>
                  <Link
                    to='/login?mode=signin'
                    onClick={() => setShowMenu(false)}
                    className={`w-full text-center rounded-xl border border-slate-300/80 bg-white px-4 py-2.5 text-sm font-medium text-slate-900 hover:bg-slate-50 cursor-pointer ${FOCUS_RING}`}
                  >
                    Sign in
                  </Link>
                </div>
              )}
            </nav>
          </aside>
        </div>
      )}
    </header>
  )
}

export default Navbar
