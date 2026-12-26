import { useContext } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { AppContext } from '../context/AppContext'
import { assets } from '../assets/assets'

const BANNER_FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900'

const Banner = () => {
  const { token, userData } = useContext(AppContext)
  const isLoggedIn = Boolean(token)
  const firstName =
    typeof userData?.name === 'string' ? userData.name.trim().split(/\s+/)[0] : ''

  return (
    <section className='my-14 rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden shadow-sm'>
      <div className='grid grid-cols-1 md:grid-cols-12 items-stretch gap-6 md:gap-8'>
        <div className='md:col-span-7 flex flex-col justify-center space-y-4 px-6 py-10 sm:px-10 lg:px-14 lg:py-12'>
          <span className='inline-flex w-fit items-center rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-300'>
            {isLoggedIn
              ? firstName
                ? `Welcome back, ${firstName}`
                : 'Signed in'
              : 'Ready to get started?'}
          </span>
          <h2 className='text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-white leading-tight'>
            {isLoggedIn
              ? 'Book your next appointment or check your waitlist'
              : 'Create a patient account and reserve a live slot in seconds'}
          </h2>
          <p className='text-sm text-slate-300 max-w-lg leading-relaxed'>
            {isLoggedIn
              ? 'View live doctor schedules, manage upcoming visits, and claim waitlist offers as soon as slots open.'
              : 'Every booking uses server-validated UTC slots, atomic hold protection, and idempotent retries—using synthetic demo data only.'}
          </p>
          <div className='flex flex-wrap items-center gap-3 pt-2'>
            {isLoggedIn ? (
              <>
                <Link
                  to='/doctors'
                  className={`inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-500 transition ${BANNER_FOCUS_RING}`}
                >
                  Browse doctors
                  <ArrowRight className='h-4 w-4' aria-hidden='true' />
                </Link>
                <Link
                  to='/my-appointments'
                  className={`inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-700 transition ${BANNER_FOCUS_RING}`}
                >
                  My appointments
                </Link>
                <Link
                  to='/waitlist'
                  className={`px-2 py-1 text-sm font-medium text-blue-300 hover:text-white underline-offset-4 hover:underline transition rounded-lg ${BANNER_FOCUS_RING}`}
                >
                  Check waitlist
                </Link>
              </>
            ) : (
              <>
                <Link
                  to='/login?mode=signup'
                  className={`inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-500 transition ${BANNER_FOCUS_RING}`}
                >
                  Create account
                  <ArrowRight className='h-4 w-4' aria-hidden='true' />
                </Link>
                <Link
                  to='/doctors'
                  className={`inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-700 transition ${BANNER_FOCUS_RING}`}
                >
                  Browse doctors
                </Link>
              </>
            )}
          </div>
        </div>

        <div className='hidden md:flex md:col-span-5 items-end justify-end pt-6 pr-6 lg:pr-12'>
          <img
            className='block w-full max-w-[290px] lg:max-w-[330px] max-h-[290px] lg:max-h-[330px] object-contain object-bottom'
            src={assets.appointment_img}
            alt='Doctor consulting on outpatient schedule'
          />
        </div>
      </div>
    </section>
  )
}

export default Banner
