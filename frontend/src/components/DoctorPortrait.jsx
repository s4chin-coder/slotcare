import { useState } from 'react'
import { Stethoscope } from 'lucide-react'

function getDoctorInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter((part) => part && !/^dr\.?$/i.test(part))
  if (parts.length === 0) return 'DR'
  return parts
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('')
}

const DoctorPortrait = ({ src = '', name = '', imgClassName = '', placeholderClassName = '' }) => {
  const [failedSrc, setFailedSrc] = useState('')
  const normalizedSrc = typeof src === 'string' ? src.trim() : ''
  const showImage = Boolean(normalizedSrc) && failedSrc !== normalizedSrc

  if (showImage) {
    return (
      <img
        src={normalizedSrc}
        alt={name ? `Portrait of ${name}` : 'Doctor portrait'}
        onError={() => setFailedSrc(normalizedSrc)}
        className={`h-full w-full object-cover object-top ${imgClassName}`}
      />
    )
  }

  const initials = getDoctorInitials(name)

  return (
    <div
      role='img'
      aria-label={name ? `${name} portrait placeholder` : 'Doctor portrait placeholder'}
      className={`flex h-full w-full flex-col items-center justify-center gap-2.5 bg-gradient-to-br from-blue-50 via-slate-50 to-slate-100 select-none ${placeholderClassName}`}
    >
      <div className='flex h-16 w-16 items-center justify-center rounded-2xl border border-blue-200 bg-white text-blue-800 shadow-sm'>
        <span className='text-xl font-bold tracking-tight'>{initials}</span>
      </div>
      <span className='inline-flex items-center gap-1 rounded-full border border-slate-200/90 bg-white/90 px-2.5 py-0.5 text-[11px] font-medium text-slate-600'>
        <Stethoscope className='h-3 w-3 text-blue-700' aria-hidden='true' />
        Clinician
      </span>
    </div>
  )
}

export default DoctorPortrait
