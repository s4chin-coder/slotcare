import { useContext } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarCheck, RefreshCw } from 'lucide-react'
import { AppContext, formatMoneyMinor } from '../context/AppContext'
import DoctorPortrait from './DoctorPortrait'

const SKELETON_COUNT = 4
const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const TopDoctors = () => {
  const navigate = useNavigate()
  const { doctors, doctorsLoading, doctorsError, getDoctorsData } = useContext(AppContext)

  return (
    <section className='py-10'>
      <div className='flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>Clinicians</p>
          <h2 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            Available doctors
          </h2>
          <p className='mt-1 text-sm text-slate-700'>
            Synthetic demo profiles connected to live server-computed scheduling.
          </p>
        </div>
        <button
          type='button'
          onClick={() => {
            navigate('/doctors')
            window.scrollTo(0, 0)
          }}
          className={`inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 hover:text-slate-700 cursor-pointer rounded ${FOCUS_RING}`}
        >
          Browse directory
          <ArrowRight className='h-4 w-4' />
        </button>
      </div>

      {doctorsError && (
        <div
          role='alert'
          className='mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900'
        >
          <span>{doctorsError}</span>
          <button
            type='button'
            onClick={getDoctorsData}
            className='inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 cursor-pointer'
          >
            <RefreshCw className='h-3.5 w-3.5' />
            Retry
          </button>
        </div>
      )}

      {doctorsLoading ? (
        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5' aria-busy='true'>
          {Array.from({ length: SKELETON_COUNT }).map((_, idx) => (
            <div key={idx} className='rounded-xl border border-slate-300/80 bg-white overflow-hidden animate-pulse'>
              <div className='aspect-[4/3] bg-slate-100 border-b border-slate-200' />
              <div className='p-4 space-y-2.5'>
                <div className='h-4 w-24 rounded bg-slate-100' />
                <div className='h-5 w-40 rounded bg-slate-100' />
                <div className='h-4 w-28 rounded bg-slate-100' />
              </div>
            </div>
          ))}
        </div>
      ) : doctors.length === 0 && !doctorsError ? (
        <div className='rounded-xl border border-slate-300/80 bg-white p-10 text-center shadow-sm'>
          <CalendarCheck className='mx-auto h-8 w-8 text-slate-600' />
          <p className='mt-3 text-sm font-semibold text-slate-900'>No doctors available yet</p>
          <p className='mt-1 text-xs text-slate-600'>
            Run the local demo seed script to populate synthetic doctors and slots.
          </p>
        </div>
      ) : (
        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5'>
          {doctors.slice(0, 8).map((item) => {
            const id = item.id || item._id
            const isAvailable = Boolean(item.acceptingBookings ?? item.available)
            const years = item.experienceYears ?? 0
            return (
              <button
                type='button'
                key={id}
                onClick={() => {
                  navigate(`/appointment/${id}`)
                  window.scrollTo(0, 0)
                }}
                className={`group text-left rounded-xl border border-slate-300/80 bg-white overflow-hidden shadow-sm hover:border-blue-500 hover:shadow-md transition cursor-pointer flex flex-col ${FOCUS_RING}`}
              >
                <div className='aspect-[4/3] w-full overflow-hidden bg-slate-50 border-b border-slate-200'>
                  <DoctorPortrait
                    src={item.profileImage || item.image}
                    name={item.name}
                    imgClassName='group-hover:scale-[1.02] transition-transform duration-300'
                  />
                </div>

                <div className='p-4 flex flex-col flex-1 gap-2'>
                  <div className='flex items-center justify-between gap-2'>
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${isAvailable ? 'border-blue-200 bg-blue-50 text-blue-900' : 'border-slate-300 bg-slate-100 text-slate-800'}`}>
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isAvailable ? 'bg-blue-600' : 'bg-slate-500'
                        }`}
                      />
                      {isAvailable ? 'Accepting' : 'Paused'}
                    </span>
                  </div>

                  <div>
                    <p className='text-base font-semibold text-slate-900 truncate'>
                      {item.name}
                    </p>
                    <p className='text-xs font-medium text-slate-700 truncate'>{item.speciality}</p>
                  </div>

                  <div className='mt-auto pt-3 border-t border-slate-200 flex items-center justify-between text-xs'>
                    <span className='rounded-full bg-slate-100 border border-slate-300/80 px-2.5 py-0.5 font-medium text-slate-800 tabular-nums'>
                      {years} {years === 1 ? 'yr' : 'yrs'} exp
                    </span>
                    <span className='font-bold text-slate-900 tabular-nums'>
                      {formatMoneyMinor(item.consultationFeeMinor, item.currency)}
                    </span>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}

export default TopDoctors
