// Responsibility: Translate validated auth HTTP requests into authService calls and consistent status/envelope responses.
// Input/Output: req.validated.body / req.account -> 201 (register) or 200 (login/me) JSON { data, requestId }; errors propagate to middleware.
// Invariant: Thin HTTP adapter only — no database queries, no token/password logging, and no HTTP 200 error envelopes.

// HTTP contract:
// - registerPatient: 201 Created | 409 EMAIL_ALREADY_EXISTS | 422 VALIDATION_FAILED
// - loginPatient / loginDoctor / loginAdmin: 200 OK | 401 INVALID_CREDENTIALS | 422 VALIDATION_FAILED
// - getDemoConfig: 200 OK
// - demoLogin: 200 OK | 403 DEMO_LOGIN_DISABLED | 404 DEMO_ACCOUNT_UNAVAILABLE | 422 VALIDATION_FAILED
// - getMe / updateMe: 200 OK | 401 AUTH_REQUIRED / INVALID_TOKEN | 403 FORBIDDEN | 422 VALIDATION_FAILED
// - updateMyAvatar: 200 OK | 400 BAD_REQUEST | 401 | 403 | 413 PAYLOAD_TOO_LARGE | 422 VALIDATION_FAILED | 503
export function createAuthController({ authService }) {
  async function registerPatient(req, res) {
    const { name, email, password, phone } = req.validated.body;
    const result = await authService.registerPatient({ name, email, password, phone });
    res.status(201).json({ data: result, requestId: req.id });
  }

  async function loginPatient(req, res) {
    const { email, password } = req.validated.body;
    const result = await authService.loginUser({ email, password, requiredRole: 'PATIENT' });
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function loginDoctor(req, res) {
    const { email, password } = req.validated.body;
    const result = await authService.loginDoctor({ email, password });
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function loginAdmin(req, res) {
    const { email, password } = req.validated.body;
    const result = await authService.loginUser({ email, password, requiredRole: 'ADMIN' });
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function getMe(req, res) {
    res.status(200).json({ data: { account: req.account }, requestId: req.id });
  }

  async function updateMe(req, res) {
    const account = await authService.updatePatientProfile({
      userId: req.auth.userId,
      updates: req.validated.body,
    });
    res.status(200).json({ data: { account }, requestId: req.id });
  }

  async function updateMyAvatar(req, res) {
    const account = await authService.updatePatientAvatar({
      userId: req.auth.userId,
      file: req.file,
      requestId: req.id,
    });
    res.status(200).json({ data: { account }, requestId: req.id });
  }

  async function getDemoConfig(req, res) {
    res.status(200).json({ data: authService.getDemoConfig(), requestId: req.id });
  }

  async function demoLogin(req, res) {
    const { role } = req.validated.body;
    const result = await authService.loginDemoAccount({ role, requestId: req.id });
    res.status(200).json({ data: result, requestId: req.id });
  }

  return {
    registerPatient,
    loginPatient,
    loginDoctor,
    loginAdmin,
    getDemoConfig,
    demoLogin,
    getMe,
    updateMe,
    updateMyAvatar,
  };
}
