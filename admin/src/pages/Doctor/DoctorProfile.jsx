import { useContext, useEffect, useState } from 'react'
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Globe,
  Mail,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react'
import { DoctorContext } from '../../context/DoctorContext'
import { AppContext } from '../../context/AppContext'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

function getInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter((p) => p && !/^dr\.?$/i.test(p))
  if (parts.length === 0) return 'DR'
  return parts
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('')
}

const DoctorProfile = () => {
  const { dToken, profileData, getProfileData, updateMySchedule } = useContext(DoctorContext)
  const { formatMoneyMinor } = useContext(AppContext)

  const [timezone, setTimezone] = useState('Asia/Kolkata')
  const [startTime, setStartTime] = useState('09:00')
  const [endTime, setEndTime] = useState('17:00')
  const [breakStart, setBreakStart] = useState('')
  const [breakEnd, setBreakEnd] = useState('')
  const [slotDuration, setSlotDuration] = useState(30)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const [scheduleError, setScheduleError] = useState('')

  useEffect(() => {
    if (dToken) {
      getProfileData()
    }
  }, [dToken, getProfileData])

  useEffect(() => {
    if (profileData?.timezone) {
      setTimezone(profileData.timezone)
    }
  }, [profileData])

  const handleSaveSchedule = async (event) => {
    event.preventDefault()
    if (saving) return

    setSaveMessage('')
    setScheduleError('')

    if (endTime <= startTime) {
      setScheduleError('Shift end time must be after shift start time.')
      return
    }
    if ((breakStart && !breakEnd) || (!breakStart && breakEnd)) {
      setScheduleError('Provide both break start and break end times, or leave both empty.')
      return
    }
    if (breakStart && breakEnd && breakEnd <= breakStart) {
      setScheduleError('Break end time must be after break start time.')
      return
    }

    const breaks =
      breakStart && breakEnd
        ? [{ startTime: breakStart, endTime: breakEnd }]
        : []

    setSaving(true)
    try {
      const weeklyHours = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
        dayOfWeek,
        startTime,
        endTime,
        slotDurationMinutes: Number(slotDuration),
        breaks,
      }))
      const result = await updateMySchedule({
        timezone: timezone.trim(),
        schedule: {
          weeklyHours,
          leaveRanges: [],
        },
      })
      if (result) {
        setSaveMessage('Weekly schedule saved and open slots re-materialized.')
        await getProfileData()
      } else {
        setScheduleError(
          'Schedule could not be saved. Verify shift times do not conflict with existing bookings (409 SCHEDULE_CONFLICT).',
        )
      }
    } finally {
      setSaving(false)
    }
  }

  if (!profileData) {
    return (
      <div className='p-5 sm:p-8 max-w-6xl mx-auto animate-pulse'>
        <div className='grid grid-cols-1 lg:grid-cols-12 gap-6'>
          <div className='lg:col-span-5 h-72 rounded-xl border border-slate-300/80 bg-white' />
          <div className='lg:col-span-7 h-96 rounded-xl border border-slate-300/80 bg-white' />
        </div>
      </div>
    )
  }

  const inputClass = `mt-1.5 w-full rounded-xl border border-slate-300/80 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-600 ${FOCUS_RING}`

  return (
    <div className='p-5 sm:p-8 max-w-6xl mx-auto space-y-6'>
      <div className='border-b border-slate-300/80 pb-5'>
        <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
          Clinician account
        </p>
        <h1 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
          Profile &amp; Schedule
        </h1>
        <p className='mt-1 text-xs sm:text-sm text-slate-700'>
          Live account details from{' '}
          <code className='rounded border border-slate-300/80 bg-white px-1.5 py-0.5 text-slate-900'>
            GET /api/v1/auth/me
          </code>{' '}
          and weekly slot configuration.
        </p>
      </div>

      <div className='grid grid-cols-1 lg:grid-cols-12 gap-6 items-start'>
        {/* Left account card */}
        <section className='lg:col-span-5 rounded-xl border border-slate-300/80 bg-white p-6 shadow-sm space-y-5'>
          <div className='flex items-center gap-4'>
            {profileData.profileImage ? (
              <img
                className='h-20 w-20 rounded-xl object-cover border border-slate-300/80 bg-slate-50 shrink-0'
                src={profileData.profileImage}
                alt={profileData.name ? `Portrait of ${profileData.name}` : 'Doctor portrait'}
              />
            ) : (
              <span className='flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-slate-300/80 bg-slate-100 text-2xl font-bold text-slate-900'>
                {getInitials(profileData.name)}
              </span>
            )}
            <div className='min-w-0'>
              <span className='inline-flex items-center gap-1 rounded-full border border-slate-300/80 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-900'>
                <ShieldCheck className='h-3 w-3 text-blue-700' aria-hidden='true' />
                {profileData.role || 'DOCTOR'}
              </span>
              <h2 className='mt-1.5 text-xl font-bold text-slate-900 truncate'>
                {profileData.name}
              </h2>
              <p className='text-sm text-slate-700 truncate'>
                {profileData.qualifications ? `${profileData.qualifications} · ` : ''}
                {profileData.speciality || 'Clinician'}
              </p>
            </div>
          </div>

          <dl className='space-y-3 border-t border-slate-200 pt-4 text-sm'>
            {profileData.email && (
              <div className='flex items-center justify-between gap-2'>
                <dt className='inline-flex items-center gap-1.5 text-slate-600'>
                  <Mail className='h-4 w-4 text-slate-600' aria-hidden='true' />
                  Email
                </dt>
                <dd className='font-semibold text-slate-900 truncate'>{profileData.email}</dd>
              </div>
            )}

            <div className='flex items-center justify-between gap-2'>
              <dt className='inline-flex items-center gap-1.5 text-slate-600'>
                <Stethoscope className='h-4 w-4 text-slate-600' aria-hidden='true' />
                Consultation fee
              </dt>
              <dd className='font-bold text-slate-900 tabular-nums'>
                {formatMoneyMinor(profileData.consultationFeeMinor, profileData.currency)}
              </dd>
            </div>

            {typeof profileData.experienceYears === 'number' && (
              <div className='flex items-center justify-between gap-2'>
                <dt className='text-slate-600'>Experience</dt>
                <dd className='font-semibold text-slate-900 tabular-nums'>
                  {profileData.experienceYears}{' '}
                  {profileData.experienceYears === 1 ? 'year' : 'years'}
                </dd>
              </div>
            )}

            <div className='flex items-center justify-between gap-2'>
              <dt className='inline-flex items-center gap-1.5 text-slate-600'>
                <Globe className='h-4 w-4 text-slate-600' aria-hidden='true' />
                Timezone
              </dt>
              <dd className='font-semibold text-slate-900'>{profileData.timezone || 'Asia/Kolkata'}</dd>
            </div>

            <div className='flex items-center justify-between gap-2'>
              <dt className='text-slate-600'>Schedule version</dt>
              <dd className='rounded-full border border-slate-300/80 bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-900 tabular-nums'>
                v{profileData.scheduleVersion ?? 1}
              </dd>
            </div>
          </dl>

          {profileData.about && (
            <div className='border-t border-slate-200 pt-4'>
              <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>About</p>
              <p className='mt-1.5 text-xs leading-relaxed text-slate-700'>{profileData.about}</p>
            </div>
          )}
        </section>

        {/* Right schedule editor card */}
        <form
          onSubmit={handleSaveSchedule}
          className='lg:col-span-7 rounded-xl border border-slate-300/80 bg-white p-6 shadow-sm space-y-5'
        >
          <div className='flex items-start gap-3 border-b border-slate-200 pb-4'>
            <span className='flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-300/80 bg-blue-50 text-blue-700'>
              <CalendarClock className='h-5 w-5' aria-hidden='true' />
            </span>
            <div>
              <h2 className='text-base font-bold text-slate-900'>
                Weekly Schedule Editor (Mon–Fri)
              </h2>
              <p className='mt-0.5 text-xs text-slate-700'>
                Saves via{' '}
                <code className='rounded border border-slate-300/80 bg-slate-100 px-1 py-0.5 text-slate-900'>
                  PUT /api/v1/doctors/me/schedule
                </code>{' '}
                and re-materializes open UTC slots without touching booked appointments.
              </p>
            </div>
          </div>

          {saveMessage && (
            <div
              role='status'
              className='flex items-center gap-2 rounded-xl border border-blue-300 bg-blue-50 px-3.5 py-2.5 text-xs font-semibold text-blue-950'
            >
              <CheckCircle2 className='h-4 w-4 shrink-0 text-blue-700' aria-hidden='true' />
              <span>{saveMessage}</span>
            </div>
          )}

          {scheduleError && (
            <div
              role='alert'
              className='flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900'
            >
              <AlertCircle className='h-4 w-4 shrink-0 text-rose-800 mt-0.5' aria-hidden='true' />
              <span>{scheduleError}</span>
            </div>
          )}

          <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
            <div>
              <label htmlFor='doc-tz' className='block text-xs font-semibold text-slate-800'>
                IANA Timezone
              </label>
              <input
                id='doc-tz'
                type='text'
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className={inputClass}
                placeholder='Asia/Kolkata'
                required
              />
            </div>

            <div>
              <label htmlFor='doc-dur' className='block text-xs font-semibold text-slate-800'>
                Slot Duration (minutes)
              </label>
              <input
                id='doc-dur'
                type='number'
                min={15}
                max={120}
                value={slotDuration}
                onChange={(e) => setSlotDuration(e.target.value)}
                className={`${inputClass} tabular-nums`}
                required
              />
            </div>

            <div>
              <label htmlFor='doc-start' className='block text-xs font-semibold text-slate-800'>
                Shift Start (HH:mm)
              </label>
              <input
                id='doc-start'
                type='time'
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className={`${inputClass} tabular-nums`}
                required
              />
            </div>

            <div>
              <label htmlFor='doc-end' className='block text-xs font-semibold text-slate-800'>
                Shift End (HH:mm)
              </label>
              <input
                id='doc-end'
                type='time'
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className={`${inputClass} tabular-nums`}
                required
              />
            </div>

            <div>
              <label htmlFor='doc-break-start' className='block text-xs font-semibold text-slate-800'>
                Break Start (optional)
              </label>
              <input
                id='doc-break-start'
                type='time'
                value={breakStart}
                onChange={(e) => setBreakStart(e.target.value)}
                className={`${inputClass} tabular-nums`}
              />
            </div>

            <div>
              <label htmlFor='doc-break-end' className='block text-xs font-semibold text-slate-800'>
                Break End (optional)
              </label>
              <input
                id='doc-break-end'
                type='time'
                value={breakEnd}
                onChange={(e) => setBreakEnd(e.target.value)}
                className={`${inputClass} tabular-nums`}
              />
            </div>
          </div>

          <div className='flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4'>
            <p className='text-[11px] font-medium text-slate-600'>
              Conflicts with active holds or confirmed visits return <code>409</code>.
            </p>
            <button
              type='submit'
              disabled={saving}
              className={`rounded-xl bg-blue-700 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-60 transition cursor-pointer ${FOCUS_RING}`}
            >
              {saving ? 'Updating schedule...' : 'Save Schedule'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default DoctorProfile
