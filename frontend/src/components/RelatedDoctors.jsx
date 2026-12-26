import { useContext, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { AppContext, formatMoneyMinor } from '../context/AppContext'
import DoctorPortrait from './DoctorPortrait'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const RelatedDoctors = ({ speciality, docId }) => {
  const { doctors } = useContext(AppContext)
  const navigate = useNavigate()

  const relDoc = useMemo(() => {
    if (!Array.isArray(doctors) || !speciality) return []
    return doctors.filter((doc) => doc.speciality === speciality && (doc.id || doc._id) !== docId)
  }, [doctors, speciality, docId])

  if (relDoc.length === 0) {
    return null
  }

  return (
    <section className='py-12 border-t border-slate-300/80 mt-12'>
      <div className='flex items-end justify-between gap-3 mb-6'>
        <div>
          <h2 className='text-xl sm:text-2xl font-bold tracking-tight text-slate-900'>
            Related doctors
          </h2>
          <p className='mt-1 text-sm text-slate-700'>Other specialists in {speciality}.</p>
        </div>
        <button
          type='button'
          onClick={() => {
            navigate('/doctors')
            window.scrollTo(0, 0)
          }}
          className={`inline-flex items-center gap-1 text-sm font-semibold text-slate-900 hover:text-slate-700 cursor-pointer rounded ${FOCUS_RING}`}
        >
          View all
          <ArrowRight className='h-4 w-4' />
        </button>
      </div>

      <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5'>
        {relDoc.slice(0, 4).map((item) => {
          const id = item.id || item._id
          const isAvailable = Boolean(item.acceptingBookings ?? item.available)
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
              <div className='aspect-[4/3] bg-slate-50 border-b border-slate-200 overflow-hidden'>
                <DoctorPortrait
                  src={item.profileImage || item.image}
                  name={item.name}
                  imgClassName='group-hover:scale-[1.02] transition-transform duration-300'
                />
              </div>
              <div className='p-4 space-y-2'>
                <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${isAvailable ? 'border-blue-200 bg-blue-50 text-blue-900' : 'border-slate-300 bg-slate-100 text-slate-800'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${isAvailable ? 'bg-blue-600' : 'bg-slate-500'}`} />
                  {isAvailable ? 'Accepting' : 'Paused'}
                </span>
                <div>
                  <p className='text-sm font-semibold text-slate-900 truncate'>{item.name}</p>
                  <p className='text-xs text-slate-700 mt-0.5 truncate'>{item.speciality}</p>
                </div>
                <p className='text-xs font-bold text-slate-900 pt-1 tabular-nums'>
                  {formatMoneyMinor(item.consultationFeeMinor, item.currency)}
                </p>
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}

export default RelatedDoctors
