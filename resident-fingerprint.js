const crypto = require("node:crypto");

const {
    verifyAndroidAttestation
} = require("./resident-fingerprint-attestation");

const enabled = () => {
    if (process.env.NODE_ENV === "production") {
        return process.env.RESIDENT_FINGERPRINT_ENABLED === "1";
    }

    return process.env.RESIDENT_FINGERPRINT_DEBUG === "1";
};

const setupProof = token => crypto.createHmac("sha256", process.env.OTP_SECRET)
    .update("resident-fingerprint-setup:" + token).digest("hex");
const validId = id => typeof id === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const validProof = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const validSignature = value => typeof value === "string" && /^[A-Za-z0-9+/]{1,112}={0,2}$/.test(value);

function verify(publicKey, challenge, signature) {
    if (typeof publicKey !== "string" || !/^[A-Za-z0-9+/]{1,128}={0,2}$/.test(publicKey) ||
        !validProof(challenge) || !validSignature(signature)) return false;
    try {
        const key = crypto.createPublicKey({ key: Buffer.from(publicKey, "base64"), type: "spki", format: "der" });
        return key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails.namedCurve === "prime256v1" &&
            crypto.verify("sha256", Buffer.from(challenge), key, Buffer.from(signature, "base64"));
    } catch {
        return false;
    }
}

function registerResidentFingerprint(app, { pool, requireAuth, requireResident, rateLimit, hashSessionToken,
    createSessionToken, sessionTtl }) {
    const unavailable = (res, status = 401) => res.status(status).json({
        success: false, message: "Fingerprint sign-in is unavailable. Sign in with your SagipLokal passcode."
    });
    const guard = (_req, res, next) => {
        res.set("Cache-Control", "no-store");
        if (!enabled()) return unavailable(res, 404);
        next();
    };
    const limit = rateLimit({
        windowMs: 60_000, max: 30, keyForRequest: req => "resident-fingerprint:" + req.ip,
        message: "Too many fingerprint attempts. Try again later or use your passcode."
    });
    const handle = fn => async (req, res) => {
        try { await fn(req, res); } catch (error) {
            console.error("Fingerprint request failed:", error.code || "authentication error");
            unavailable(res, 503);
        }
    };

    app.post("/api/auth/fingerprint/enroll", guard, limit, requireAuth, requireResident, handle(async (req, res) => {
const {
    proof,
    publicKey,
    signature,
    attestationChain
} = req.body || {};
        const token = req.get("authorization").slice(7);
        if (!validProof(proof) || !crypto.timingSafeEqual(Buffer.from(proof), Buffer.from(setupProof(token))) ||
            !verify(publicKey, proof, signature)) return unavailable(res, 403);

const attestationVerified =
    await verifyAndroidAttestation({
        proof,
        publicKey,
        attestationChain
    });

if (!attestationVerified) {
    return unavailable(res, 403);
}

        const id = crypto.randomUUID();
        const result = await pool.query(`
            WITH account AS (
                SELECT id FROM public.users WHERE id = $1 AND role = 'resident'
                    AND account_status = 'active' AND is_mobile_verified FOR UPDATE
            )
            INSERT INTO public.resident_fingerprint_credentials (id, resident_id, public_key, enrollment_session_hash)
            SELECT $2, id, $3, $4::text FROM account WHERE EXISTS (
                SELECT 1 FROM public.account_sessions s WHERE s.user_id = account.id
                    AND s.token_hash = $4::text AND s.expires_at > NOW()
                    AND s.created_at > NOW() - interval '5 minutes'
            ) ON CONFLICT (enrollment_session_hash) DO NOTHING RETURNING id
        `, [req.auth.userId, id, publicKey, hashSessionToken(token)]);
        if (!result.rowCount) return unavailable(res, 403);
        res.status(201).json({ success: true, credentialId: id });
    }));

    app.post("/api/auth/fingerprint/challenge", guard, limit, handle(async (req, res) => {
        const { credentialId } = req.body || {};
        if (!validId(credentialId)) return unavailable(res);
        const challenge = crypto.randomBytes(32).toString("hex");
        const result = await pool.query(`
            UPDATE public.resident_fingerprint_credentials c
            SET challenge = $2, challenge_expires_at = NOW() + interval '90 seconds'
            FROM public.users u WHERE c.id = $1 AND u.id = c.resident_id AND u.role = 'resident'
                AND u.account_status = 'active' AND u.is_mobile_verified RETURNING c.id
        `, [credentialId, challenge]);
        if (!result.rowCount) return unavailable(res);
        res.json({ success: true, challenge });
    }));

    app.post("/api/auth/fingerprint/login", guard, limit, handle(async (req, res) => {
        const { credentialId, challenge, signature } = req.body || {};
        if (!validId(credentialId) || !validProof(challenge) || !validSignature(signature)) return unavailable(res);
        const { rows: [credential] } = await pool.query(`
            SELECT resident_id, public_key FROM public.resident_fingerprint_credentials
            WHERE id = $1 AND challenge = $2 AND challenge_expires_at > NOW()
        `, [credentialId, challenge]);
        if (!credential || !verify(credential.public_key, challenge, signature)) return unavailable(res);

        const token = createSessionToken();
        const expiresAt = new Date(Date.now() + sessionTtl);
        const { rows: [session] } = await pool.query(`
            WITH account AS (
                SELECT id, settings_language AS language FROM public.users WHERE id = $1
                    AND role = 'resident' AND account_status = 'active' AND is_mobile_verified FOR UPDATE
            ), consumed AS (
                UPDATE public.resident_fingerprint_credentials c SET challenge = NULL, challenge_expires_at = NULL
                FROM account WHERE c.id = $2 AND c.resident_id = account.id AND c.public_key = $3
                    AND c.challenge = $4 AND c.challenge_expires_at > NOW() RETURNING c.resident_id
            ), created AS (
                INSERT INTO public.account_sessions (token_hash, user_id, expires_at)
                SELECT $5, resident_id, $6 FROM consumed RETURNING user_id
            )
            SELECT account.language FROM account JOIN created ON created.user_id = account.id
        `, [credential.resident_id, credentialId, credential.public_key, challenge, hashSessionToken(token), expiresAt]);
        if (!session) return unavailable(res);
        res.json({ success: true, token, language: session.language, expiresAt: expiresAt.toISOString() });
    }));

    app.delete("/api/auth/fingerprint/:credentialId", guard, limit, requireAuth, requireResident, handle(async (req, res) => {
        if (!validId(req.params.credentialId)) return unavailable(res, 400);
        await pool.query("DELETE FROM public.resident_fingerprint_credentials WHERE id = $1 AND resident_id = $2",
            [req.params.credentialId, req.auth.userId]);
        res.status(204).end();
    }));
}

module.exports = { registerResidentFingerprint, fingerprintEnabled: enabled, fingerprintSetupProof: setupProof };
