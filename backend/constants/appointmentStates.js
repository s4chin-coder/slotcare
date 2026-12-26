// Responsibility: Define canonical slot/appointment/payment state enums, transition matrix, and booking-window constants.
// Input/Output: ({ from, to, actorRole }) -> boolean indicating whether a lifecycle transition is permitted.
// Invariant: Terminal statuses (COMPLETED, CANCELLED, NO_SHOW) allow zero outgoing transitions.

export const SLOT_STATUSES = Object.freeze(['AVAILABLE', 'HELD', 'OFFERED', 'BOOKED', 'BLOCKED']);

export const WAITLIST_STATUSES = Object.freeze([
  'WAITING',
  'OFFERED',
  'CLAIMED',
  'LEFT',
  'EXPIRED',
  'CANCELLED_DOCTOR_REMOVED',
]);

export const APPOINTMENT_STATUSES = Object.freeze([
  'HELD',
  'CONFIRMED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);

export const PAYMENT_STATUSES = Object.freeze([
  'NOT_REQUIRED',
  'PENDING',
  'PAID',
  'REFUND_PENDING',
  'REFUNDED',
]);

export const TERMINAL_APPOINTMENT_STATUSES = Object.freeze([
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);

export const ALLOWED_TRANSITIONS = Object.freeze({
  HELD: Object.freeze({
    CONFIRMED: Object.freeze(['SYSTEM']),
    CANCELLED: Object.freeze(['PATIENT', 'DOCTOR', 'ADMIN', 'SYSTEM']),
  }),
  CONFIRMED: Object.freeze({
    CANCELLED: Object.freeze(['PATIENT', 'DOCTOR', 'ADMIN']),
    COMPLETED: Object.freeze(['DOCTOR']),
    NO_SHOW: Object.freeze(['DOCTOR']),
  }),
  COMPLETED: Object.freeze({}),
  CANCELLED: Object.freeze({}),
  NO_SHOW: Object.freeze({}),
});

export function canTransitionAppointment({ from, to, actorRole }) {
  const fromTransitions = ALLOWED_TRANSITIONS[from];
  if (!fromTransitions) {
    return false;
  }
  const permittedActors = fromTransitions[to];
  if (!permittedActors) {
    return false;
  }
  return permittedActors.includes(actorRole);
}

export const DEFAULT_HORIZON_DAYS = 60;
export const MAX_BROWSE_WINDOW_DAYS = 30;
