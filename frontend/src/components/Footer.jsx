import { useContext } from 'react'
import { Link } from 'react-router-dom'
import { CreditCard, Database, ShieldAlert, Stethoscope, UserCheck } from 'lucide-react'
import { AppContext } from '../context/AppContext'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const LINK_CLASS = `inline-block rounded text-slate-600 hover:text-blue-700 hover:underline underline-offset-4 transition-colors ${FOCUS_RING}`

const scrollSmoothTop = () => {
  window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
}

const Footer = () => {
  const { token, userData } = useContext(AppContext)
  const isLoggedIn = Boolean(token)
  const firstName =
    typeof userData?.name === 'string' ? userData.name.trim().split(/\s+/)[0] : ''

  return (
    <footer className='mt-20 border-t border-slate-300/80 bg-white'>
      <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8'>
        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-10 py-12 text-sm'>
          {/* Brand column */}
          <div className='lg:col-span-4 space-y-3.5'>
            <Link
              to='/'
              onClick={scrollSmoothTop}
              className={`inline-flex items-center gap-2.5 rounded-lg py-1 px-1 -ml-1 ${FOCUS_RING}`}
              aria-label='slotCare home'
            >
              <span className='flex h-8 w-8 items-center justify-center rounded-lg bg-blue-700 text-white shadow-sm'>
                <Stethoscope className='h-4 w-4' strokeWidth={2.2} aria-hidden='true' />
              </span>
              <span className='text-base font-bold tracking-tight text-slate-900'>slotCare</span>
            </Link>
            <p className='max-w-sm text-slate-600 leading-relaxed'>
              Online outpatient booking with live doctor availability, waitlist offers, and
              verified visit confirmations.
            </p>
            <p className='inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600'>
              Demo clinic portal · Synthetic data only
            </p>
          </div>

          {/* Patient links */}
          <div className='lg:col-span-2 space-y-3'>
            <p className='text-xs font-semibold uppercase tracking-wider text-slate-900'>Patient</p>
            <ul className='space-y-2.5'>
              <li>
                <Link to='/' onClick={scrollSmoothTop} className={LINK_CLASS}>
                  Home
                </Link>
              </li>
              <li>
                <Link to='/doctors' onClick={scrollSmoothTop} className={LINK_CLASS}>
                  Find a doctor
                </Link>
              </li>
              <li>
                <Link to='/my-appointments' onClick={scrollSmoothTop} className={LINK_CLASS}>
                  My appointments
                </Link>
              </li>
              <li>
                <Link to='/waitlist' onClick={scrollSmoothTop} className={LINK_CLASS}>
                  Waitlist
                </Link>
              </li>
              <li>
                <Link to='/my-profile' onClick={scrollSmoothTop} className={LINK_CLASS}>
                  My profile
                </Link>
              </li>
            </ul>
          </div>

          {/* Clinic & account */}
          <div className='lg:col-span-3 space-y-3'>
            <p className='text-xs font-semibold uppercase tracking-wider text-slate-900'>
              Clinic &amp; Account
            </p>
            <ul className='space-y-2.5'>
              <li>
                <Link to='/about' onClick={scrollSmoothTop} className={LINK_CLASS}>
                  About
                </Link>
              </li>
              <li>
                <Link to='/contact' onClick={scrollSmoothTop} className={LINK_CLASS}>
                  Contact
                </Link>
              </li>
              {isLoggedIn ? (
                <li className='pt-1'>
                  <span className='inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-900'>
                    <UserCheck className='h-3.5 w-3.5 text-blue-700 shrink-0' aria-hidden='true' />
                    {firstName ? `Signed in as ${firstName}` : 'Signed in'}
                  </span>
                </li>
              ) : (
                <>
                  <li>
                    <Link to='/login?mode=signin' onClick={scrollSmoothTop} className={LINK_CLASS}>
                      Sign in
                    </Link>
                  </li>
                  <li>
                    <Link to='/login?mode=signup' onClick={scrollSmoothTop} className={LINK_CLASS}>
                      Create account
                    </Link>
                  </li>
                </>
              )}
            </ul>
          </div>

          {/* Non-clickable informational demo notices */}
          <div className='lg:col-span-3'>
            <div className='rounded-xl border border-slate-200/80 bg-slate-50 p-4 space-y-3'>
              <p className='text-xs font-semibold uppercase tracking-wider text-slate-700'>
                Demo notices
              </p>
              <ul className='space-y-2.5 text-xs text-slate-500'>
                <li className='flex items-start gap-2.5'>
                  <CreditCard className='h-4 w-4 text-slate-400 shrink-0 mt-0.5' aria-hidden='true' />
                  <span>Razorpay test mode (no real charges)</span>
                </li>
                <li className='flex items-start gap-2.5'>
                  <Database className='h-4 w-4 text-slate-400 shrink-0 mt-0.5' aria-hidden='true' />
                  <span>Synthetic demo doctors &amp; visits</span>
                </li>
                <li className='flex items-start gap-2.5'>
                  <ShieldAlert className='h-4 w-4 text-slate-400 shrink-0 mt-0.5' aria-hidden='true' />
                  <span>Not a medical or diagnostic device</span>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className='border-t border-slate-200 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500'>
          <p>© 2026 slotCare. Demo portal using synthetic data only.</p>
          <p>Built with React, Express 5 &amp; MongoDB.</p>
        </div>
      </div>
    </footer>
  )
}

export default Footer
