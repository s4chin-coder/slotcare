// Responsibility: Translate validated appointment HTTP requests into appointmentService operations and envelope responses.
// Input/Output: req.validated / req.auth / req.idempotencyKey -> 201 (book) or 200 (list/detail/cancel/reschedule) JSON payloads.
// Invariant: Thin HTTP adapter only — server determines actor identity, fee, hold duration, and cancellation window.

// HTTP contract:
// - bookAppointment: 201 Created | 409 SLOT_UNAVAILABLE / IDEMPOTENCY_KEY_* | 422 VALIDATION_FAILED
// - cancelAppointment: 200 OK | 403 FORBIDDEN | 404 NOT_FOUND | 409 INVALID_STATE_TRANSITION | 422 CANCELLATION_WINDOW_PASSED
// - rescheduleAppointment: 200 OK | 403 FORBIDDEN | 404 NOT_FOUND | 409 SLOT_UNAVAILABLE / INVALID_STATE_TRANSITION | 422
// - listMyAppointments / listDoctorAppointments / getAppointmentDetail: 200 OK | 403 / 404
export function createAppointmentController({ appointmentService, config = {} }) {
  async function bookAppointment(req, res) {
    const { doctorId, startAt } = req.validated.body;
    const result = await appointmentService.reserveSlotAtomically({
      patientId: req.auth.userId,
      doctorId,
      startAt,
      idempotencyKey: req.idempotencyKey,
      requestId: req.id,
      holdMinutes: config.HOLD_MINUTES ?? 10,
    });

    res.status(result.statusCode).json({
      data: {
        appointment: result.appointment,
        replayed: result.replayed,
      },
      requestId: req.id,
    });
  }

  async function cancelAppointment(req, res) {
    const { appointmentId } = req.validated.params;
    const { reason } = req.validated.body;
    const result = await appointmentService.cancelAppointment({
      actorId: req.auth.userId,
      actorRole: req.auth.role,
      appointmentId,
      reason,
      idempotencyKey: req.idempotencyKey,
      requestId: req.id,
      cancellationWindowMinutes: config.CANCELLATION_WINDOW_MINUTES ?? 120,
      offerTtlMinutes: config.WAITLIST_OFFER_TTL_MINUTES ?? 30,
    });

    res.status(200).json({
      data: {
        appointment: result.appointment,
        replayed: result.replayed,
      },
      requestId: req.id,
    });
  }

  async function rescheduleAppointment(req, res) {
    const { appointmentId } = req.validated.params;
    const { targetStartAt } = req.validated.body;
    const result = await appointmentService.rescheduleAppointment({
      patientId: req.auth.userId,
      appointmentId,
      targetStartAt,
      idempotencyKey: req.idempotencyKey,
      requestId: req.id,
      cancellationWindowMinutes: config.CANCELLATION_WINDOW_MINUTES ?? 120,
      offerTtlMinutes: config.WAITLIST_OFFER_TTL_MINUTES ?? 30,
    });

    res.status(200).json({
      data: {
        appointment: result.appointment,
        replayed: result.replayed,
      },
      requestId: req.id,
    });
  }

  async function listMyAppointments(req, res) {
    const { status, page, limit } = req.validated.query;
    const result = await appointmentService.listPatientAppointments({
      patientId: req.auth.userId,
      status,
      page,
      limit,
    });

    res.status(200).json({ data: result, requestId: req.id });
  }

  async function listDoctorAppointments(req, res) {
    const { status, page, limit } = req.validated.query;
    const result = await appointmentService.listDoctorAppointments({
      doctorId: req.auth.userId,
      status,
      page,
      limit,
    });

    res.status(200).json({ data: result, requestId: req.id });
  }

  async function getAppointmentDetail(req, res) {
    const { appointmentId } = req.validated.params;
    const appointment = await appointmentService.getAppointmentDetail({
      actorId: req.auth.userId,
      actorRole: req.auth.role,
      appointmentId,
    });

    res.status(200).json({ data: { appointment }, requestId: req.id });
  }

  return {
    bookAppointment,
    cancelAppointment,
    rescheduleAppointment,
    listMyAppointments,
    listDoctorAppointments,
    getAppointmentDetail,
  };
}
