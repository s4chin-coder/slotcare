import { useContext, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Search, SlidersHorizontal, RotateCcw, AlertCircle, ArrowUpRight } from 'lucide-react'
import { AppContext, formatMoneyMinor } from '../context/AppContext'
import DoctorPortrait from '../components/DoctorPortrait'

const SPECIALITIES = [
  'General physician',
  'Gynecologist',
  'Dermatologist',
  'Pediatricians',
  'Neurologist',
  'Gastroenterologist',
]

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

const Doctors = () => {
  const { speciality } = useParams()
  const navigate = useNavigate()
  const { doctors, doctorsLoading, doctorsError, getDoctorsData } = useContext(AppContext)

  const [showFilter, setShowFilter] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const [sortBy, setSortBy] = useState('name_asc')

  const filteredDoctors = useMemo(() => {
    const query = searchTerm.trim().toLowerCase()
    const base = doctors.filter((doc) => {
      if (speciality && doc.speciality !== speciality) return false
      if (query && !String(doc.name || '').toLowerCase().includes(query)) return false
      return true
    })

    const sorted = [...base]
    sorted.sort((a, b) => {
      if (sortBy === 'fee_asc') return (a.consultationFeeMinor ?? 0) - (b.consultationFeeMinor ?? 0)
      if (sortBy === 'fee_desc') return (b.consultationFeeMinor ?? 0) - (a.consultationFeeMinor ?? 0)
      if (sortBy === 'experience_desc') return (b.experienceYears ?? 0) - (a.experienceYears ?? 0)
      return String(a.name || '').localeCompare(String(b.name || ''))
    })
    return sorted
  }, [doctors, speciality, searchTerm, sortBy])

  const hasActiveFilters = Boolean(speciality || searchTerm.trim() || sortBy !== 'name_asc')

  const resetFilters = () => {
    setSearchTerm('')
    setSortBy('name_asc')
    if (speciality) {
      navigate('/doctors')
    }
  }

  return (
    <div className='py-8 sm:py-10'>
      <div className='flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between border-b border-slate-300/80 pb-6'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Specialist directory
          </p>
          <h1 className='mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            {speciality ? speciality : 'Find a doctor'}
          </h1>
          <p className='mt-1.5 text-sm text-slate-700'>
            Browse clinicians by speciality and open live UTC availability to hold a slot.
          </p>
        </div>

        <div className='flex flex-wrap items-center gap-2.5'>
          <div className='relative flex-1 sm:flex-none min-w-[200px]'>
            <Search
              aria-hidden='true'
              className='pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-600'
            />
            <label htmlFor='doctor-search' className='sr-only'>
              Search doctors by name
            </label>
            <input
              id='doctor-search'
              type='search'
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder='Search by doctor name...'
              className={`w-full sm:w-56 rounded-xl border border-slate-300/80 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-600 shadow-sm ${FOCUS_RING}`}
            />
          </div>

          <div className='relative'>
            <label htmlFor='doctor-sort' className='sr-only'>
              Sort doctors
            </label>
            <select
              id='doctor-sort'
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className={`rounded-xl border border-slate-300/80 bg-white px-3 py-2 text-sm font-medium text-slate-900 shadow-sm ${FOCUS_RING}`}
            >
              <option value='name_asc'>Name (A–Z)</option>
              <option value='fee_asc'>Fee (Low–High)</option>
              <option value='fee_desc'>Fee (High–Low)</option>
              <option value='experience_desc'>Experience (High–Low)</option>
            </select>
          </div>
        </div>
      </div>

      <div className='mt-6 flex flex-col lg:flex-row items-start gap-6'>
        <div className='w-full lg:w-60 shrink-0'>
          <button
            type='button'
            aria-expanded={showFilter}
            onClick={() => setShowFilter((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-semibold transition lg:hidden cursor-pointer ${FOCUS_RING} ${
              showFilter
                ? 'border-blue-700 bg-blue-700 text-white'
                : 'border-slate-300/80 bg-white text-slate-900 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className='h-4 w-4' aria-hidden='true' />
            Specialities
          </button>

          <aside
            aria-label='Filter by speciality'
            className={`${showFilter ? 'block' : 'hidden'} lg:block mt-3 lg:mt-0 rounded-xl border border-slate-300/80 bg-white p-3 shadow-sm`}
          >
            <div className='flex items-center justify-between px-2 pb-2 mb-1.5 border-b border-slate-200'>
              <span className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
                Speciality
              </span>
              {hasActiveFilters && (
                <button
                  type='button'
                  onClick={resetFilters}
                  className={`inline-flex items-center gap-1 text-xs font-semibold text-slate-900 hover:underline cursor-pointer rounded ${FOCUS_RING}`}
                >
                  <RotateCcw className='h-3 w-3' aria-hidden='true' />
                  Reset
                </button>
              )}
            </div>

            <div className='flex flex-wrap lg:flex-col gap-1'>
              <button
                type='button'
                aria-pressed={!speciality}
                onClick={() => {
                  navigate('/doctors')
                  setShowFilter(false)
                }}
                className={`text-left rounded-lg px-3 py-2 text-sm transition cursor-pointer ${FOCUS_RING} ${
                  !speciality
                    ? 'bg-blue-50 text-blue-800 font-semibold border border-blue-200'
                    : 'text-slate-700 font-medium border border-transparent hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                All specialities
              </button>

              {SPECIALITIES.map((spec) => {
                const active = speciality === spec
                return (
                  <button
                    type='button'
                    key={spec}
                    aria-pressed={active}
                    onClick={() => {
                      navigate(active ? '/doctors' : `/doctors/${spec}`)
                      setShowFilter(false)
                    }}
                    className={`text-left rounded-lg px-3 py-2 text-sm transition cursor-pointer ${FOCUS_RING} ${
                      active
                        ? 'bg-blue-50 text-blue-800 font-semibold border border-blue-200'
                        : 'text-slate-700 font-medium border border-transparent hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {spec}
                  </button>
                )
              })}
            </div>
          </aside>
        </div>

        <div className='w-full min-w-0 flex-1'>
          {doctorsError && (
            <div
              role='alert'
              className='mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900'
            >
              <div className='flex items-center gap-2.5'>
                <AlertCircle className='h-4 w-4 shrink-0 text-rose-800' aria-hidden='true' />
                <p>{doctorsError}</p>
              </div>
              <button
                type='button'
                onClick={getDoctorsData}
                className={`rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 transition cursor-pointer ${FOCUS_RING}`}
              >
                Retry
              </button>
            </div>
          )}

          {doctorsLoading ? (
            <div className='grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5'>
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className='overflow-hidden rounded-xl border border-slate-300/80 bg-white shadow-sm animate-pulse'
                >
                  <div className='aspect-[4/3] w-full bg-slate-100 border-b border-slate-200' />
                  <div className='p-4 space-y-2.5'>
                    <div className='h-5 w-24 rounded-full bg-slate-100' />
                    <div className='h-5 w-3/4 rounded bg-slate-100' />
                    <div className='h-4 w-1/2 rounded bg-slate-100' />
                    <div className='h-4 w-2/3 rounded bg-slate-100 pt-2' />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredDoctors.length === 0 ? (
            <div className='rounded-xl border border-slate-300/80 bg-white px-6 py-12 text-center shadow-sm'>
              <p className='text-base font-semibold text-slate-900'>No doctors match these filters</p>
              <p className='mt-1.5 text-sm text-slate-600'>
                Try another speciality or clear your search query.
              </p>
              {hasActiveFilters && (
                <button
                  type='button'
                  onClick={resetFilters}
                  className={`mt-5 inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 transition cursor-pointer ${FOCUS_RING}`}
                >
                  <RotateCcw className='h-4 w-4' aria-hidden='true' />
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <>
              <p className='mb-4 text-xs font-semibold text-slate-600 tabular-nums'>
                Showing {filteredDoctors.length}{' '}
                {filteredDoctors.length === 1 ? 'clinician' : 'clinicians'}
              </p>
              <div className='grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5'>
                {filteredDoctors.map((item) => {
                  const id = item.id || item._id
                  const isAvailable = Boolean(item.acceptingBookings ?? item.available)
                  return (
                    <button
                      type='button'
                      key={id}
                      onClick={() => navigate(`/appointment/${id}`)}
                      className={`group text-left overflow-hidden rounded-xl border border-slate-300/80 bg-white shadow-sm transition hover:border-blue-500 hover:shadow-md cursor-pointer flex flex-col ${FOCUS_RING}`}
                    >
                      <div className='aspect-[4/3] w-full overflow-hidden bg-slate-50 border-b border-slate-200'>
                        <DoctorPortrait
                          src={item.profileImage || item.image}
                          name={item.name}
                          imgClassName='transition duration-300 group-hover:scale-[1.03]'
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
                          <ArrowUpRight
                            aria-hidden='true'
                            className='h-4 w-4 shrink-0 text-slate-600 transition group-hover:text-slate-900 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                          />
                        </div>

                        <div className='min-w-0'>
                          <p className='truncate text-base font-semibold text-slate-900'>
                            {item.name}
                          </p>
                          <p className='text-sm text-slate-700 truncate'>{item.speciality}</p>
                        </div>

                        <div className='mt-auto pt-3 border-t border-slate-200 flex items-center justify-between text-xs'>
                          <span className='rounded-full bg-slate-100 border border-slate-300/80 px-2.5 py-0.5 font-medium text-slate-800 tabular-nums'>
                            {item.experienceYears ?? 0} yrs exp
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
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default Doctors
