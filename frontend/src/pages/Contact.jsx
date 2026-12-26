import { Clock, Info, ShieldAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { assets } from '../assets/assets'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const Contact = () => {
  return (
    <div className='py-10 sm:py-14'>
      <div className='max-w-2xl mb-10'>
        <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
          Demo information
        </p>
        <h1 className='mt-1.5 text-3xl sm:text-4xl font-bold tracking-tight text-slate-900'>
          Contact &amp; environment details
        </h1>
        <p className='mt-2.5 text-sm sm:text-base text-slate-700'>
          slotCare is a synthetic scheduling demo with no physical clinic front desk or live
          patient support line.
        </p>
      </div>

      <div className='grid grid-cols-1 md:grid-cols-12 gap-8 items-start'>
        <div className='md:col-span-5 overflow-hidden rounded-2xl border border-slate-300/80 bg-white shadow-sm'>
          <img
            className='w-full aspect-[4/3] object-cover object-top'
            src={assets.contact_image}
            alt='Clinician consulting with a patient'
          />
        </div>

        <div className='md:col-span-7 space-y-5'>
          <div className='rounded-xl border border-slate-300/80 bg-white p-6 shadow-sm space-y-4'>
            <div className='flex items-start gap-3'>
              <span className='flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 border border-blue-200'>
                <Info className='h-4 w-4' aria-hidden='true' />
              </span>
              <div>
                <h2 className='text-base font-bold text-slate-900'>Synthetic clinic portal</h2>
                <p className='mt-1 text-sm leading-relaxed text-slate-700'>
                  Doctor profiles, schedules, consultation fees, and prescriptions inside this
                  deployment are seeded synthetic records created solely to demonstrate end-to-end
                  scheduling workflows.
                </p>
              </div>
            </div>

            <div className='border-t border-slate-200 pt-4 flex items-start gap-3'>
              <span className='flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 border border-blue-200'>
                <Clock className='h-4 w-4' aria-hidden='true' />
              </span>
              <div>
                <h3 className='text-sm font-bold text-slate-900'>Scheduling policy (demo)</h3>
                <p className='mt-1 text-sm text-slate-700'>
                  Unpaid slot holds expire automatically after the configured hold window.
                  Cancellations and reschedules require at least 120 minutes lead time before the
                  appointment start.
                </p>
              </div>
            </div>

            <div className='border-t border-slate-200 pt-4 flex items-start gap-3'>
              <span className='flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-900 border border-amber-300'>
                <ShieldAlert className='h-4 w-4' aria-hidden='true' />
              </span>
              <div>
                <h3 className='text-sm font-bold text-slate-900'>Do not enter real medical data</h3>
                <p className='mt-1 text-sm text-slate-700'>
                  Please use placeholder names, synthetic email addresses, and test payment
                  credentials only. Do not submit real personal or health information.
                </p>
              </div>
            </div>
          </div>

          <div className='flex flex-wrap items-center gap-3'>
            <Link
              to='/doctors'
              className={`rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 transition ${FOCUS_RING}`}
            >
              Browse demo doctors
            </Link>
            <Link
              to='/about'
              className={`rounded-xl border border-slate-300/80 bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-50 transition ${FOCUS_RING}`}
            >
              Read about this demo
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}

export default Contact
