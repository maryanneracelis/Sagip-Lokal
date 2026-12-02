const MOCK_CAPTURE_TTL_MS = 60 * 1000;
const MAX_CAPTURED_OTPS = 5000;
const ALLOWED_MOCK_ENVS = new Set(["development", "test"]);

function createSmsDelivery({ mode, nodeEnv, sendProvider, captureMockOtp = false }) {
    const normalizedMode = String(mode || "live").toLowerCase();
    const mockEnabled = normalizedMode === "mock" && ALLOWED_MOCK_ENVS.has(nodeEnv);
    const captureEnabled = mockEnabled && captureMockOtp === true;

    if (normalizedMode === "mock" && !mockEnabled) {
        throw new Error("Mock SMS mode is only available in explicit development or test environments.");
    }
    if (normalizedMode !== "mock" && normalizedMode !== "live") {
        throw new Error("SMS_MODE must be either live or mock.");
    }
    if (!mockEnabled && typeof sendProvider !== "function") {
        throw new Error("A live SMS provider is required.");
    }

    const capturedOtps = new Map();

    function pruneExpiredCaptures(now = Date.now()) {
        for (const [mobileNumber, capture] of capturedOtps) {
            if (capture.expiresAt <= now) capturedOtps.delete(mobileNumber);
        }
    }

    async function sendOtpSms(mobileNumber, otp) {
        if (mockEnabled) {
            if (captureEnabled) {
                const now = Date.now();
                pruneExpiredCaptures(now);
                if (!capturedOtps.has(mobileNumber) && capturedOtps.size >= MAX_CAPTURED_OTPS) {
                    capturedOtps.delete(capturedOtps.keys().next().value);
                }
                capturedOtps.set(mobileNumber, {
                    otp: String(otp),
                    expiresAt: now + MOCK_CAPTURE_TTL_MS
                });
            }
            return { accepted: true, provider: "mock" };
        }

        return sendProvider(mobileNumber, otp);
    }

    function consumeMockOtp(mobileNumber) {
        if (!captureEnabled) {
            throw new Error("Mock OTP retrieval is unavailable outside explicit development or test mock mode.");
        }

        const capture = capturedOtps.get(mobileNumber);
        capturedOtps.delete(mobileNumber);
        if (!capture || capture.expiresAt <= Date.now()) return null;
        return capture.otp;
    }

    return Object.freeze({ sendOtpSms, consumeMockOtp, mockEnabled, captureEnabled });
}

module.exports = { createSmsDelivery };
