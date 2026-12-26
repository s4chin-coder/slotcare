// Responsibility: Translate validated waitlist HTTP requests into waitlistService calls and envelope responses.
// Input/Output: req.validated / req.auth / req.idempotencyKey -> 201 (join/claim) or 200 (list/leave) JSON payloads.
// Invariant: Thin HTTP adapter only — server enforces actor identity, TTL, fee, and atomic offer state.

// HTTP contract:
// - joinWaitlist: 201 Created | 404 | 409 SLOTS_AVAILABLE / WAITLIST_ALREADY_JOINED / ALREADY_BOOKED_FOR_DATE / DOCTOR_NOT_ACCEPTING_BOOKINGS | 422
// - listMyWaitlist: 200 OK
// - leaveWaitlist: 200 OK | 404 | 409 WAITLIST_ENTRY_NOT_ACTIVE
// - claimWaitlistOffer: 201 Created | 404 | 409 WAITLIST_OFFER_EXPIRED / WAITLIST_ALREADY_CLAIMED / WAITLIST_OFFER_NOT_ACTIVE / IDEMPOTENCY_KEY_* | 422
export function createWaitlistController({ waitlistService, config = {} }) {
  async function joinWaitlist(req, res) {
    const { doctorId, date } = req.validated.body;
    const entry = await waitlistService.joinWaitlist({
      patientId: req.auth.userId,
      doctorId,
      dateKey: date,
      requestId: req.id,
    });
    res.status(201).json({ data: { waitlistEntry: entry }, requestId: req.id });
  }

  async function listMyWaitlist(req, res) {
    const { status, page, limit } = req.validated.query;
    const result = await waitlistService.listMyWaitlist({
      patientId: req.auth.userId,
      status,
      page,
      limit,
    });
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function leaveWaitlist(req, res) {
    const { entryId } = req.validated.params;
    const entry = await waitlistService.leaveWaitlist({
      patientId: req.auth.userId,
      entryId,
      offerTtlMinutes: config.WAITLIST_OFFER_TTL_MINUTES ?? 30,
      requestId: req.id,
    });
    res.status(200).json({ data: { waitlistEntry: entry }, requestId: req.id });
  }

  async function claimWaitlistOffer(req, res) {
    const { entryId } = req.validated.params;
    const result = await waitlistService.claimWaitlistOffer({
      patientId: req.auth.userId,
      entryId,
      idempotencyKey: req.idempotencyKey,
      holdMinutes: config.HOLD_MINUTES ?? 10,
      offerTtlMinutes: config.WAITLIST_OFFER_TTL_MINUTES ?? 30,
      requestId: req.id,
    });

    res.status(result.statusCode).json({
      data: {
        appointment: result.appointment,
        waitlistEntry: result.waitlistEntry,
        payment: result.payment,
        order: result.order,
        keyId: result.keyId,
        replayed: result.replayed,
      },
      requestId: req.id,
    });
  }

  return {
    joinWaitlist,
    listMyWaitlist,
    leaveWaitlist,
    claimWaitlistOffer,
  };
}
