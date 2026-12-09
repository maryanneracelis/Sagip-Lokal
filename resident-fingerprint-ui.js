(() => {
    const fingerprint = window.Capacitor?.getPlatform?.() === "android"
        ? window.Capacitor.Plugins?.ResidentFingerprint : null;
    if (!fingerprint) return;

    const api = window.SagipApi;
    const fallback = "Sign in with your SagipLokal passcode.";
    const message = text => window.showAppAlert(text, "Fingerprint sign-in");
    const request = async (action, payload, authenticated = false) => {
        const response = await api.request("/api/auth/fingerprint/" + action, {
            method: "POST", requireSession: authenticated, loading: false, body: JSON.stringify(payload)
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            const failure = new Error(result.message || fallback);
            failure.status = response.status;
            throw failure;
        }
        return result;
    };

    async function offerSetup(proof, mobileNumber, verifiedUser) {
        let selector;
        let setupStarted = false;
        try {
            const user = verifiedUser || await api.candidateAccount(await api.getSession(), { mobileNumber });
            selector = { residentId: String(user.id), mobileNumber: user.mobileNumber };
            const state = await fingerprint.status(selector);
            if (state.availability !== "ready" || state.credentialId) return;

            const dialog = document.getElementById("fingerprint-setup");
            dialog.returnValue = "";
            dialog.showModal();
            await new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
            if (dialog.returnValue !== "enable") return;

            setupStarted = true;
            const credential = await fingerprint.create({ ...selector, challenge: proof });
            const result = await request("enroll", { proof, ...credential }, true);
            await fingerprint.completeSetup({ ...selector, credentialId: result.credentialId });
            setupStarted = false;
        } catch (error) {
            if (error.code !== "FINGERPRINT_CANCELED") {
                await message("Fingerprint setup could not be completed. You can try again after your next passcode sign-in.");
            }
        } finally {
            if (setupStarted) await fingerprint.discardSetup?.(selector).catch(() => {});
        }
    }

    async function signIn({ account, mobileNumber, stillCurrent, onVerified } = {}) {
        const previous = await api.getSession();
        const selection = account
            ? { residentId: account.id, mobileNumber: account.mobileNumber }
            : mobileNumber ? { mobileNumber } : {};
        const state = await fingerprint.status(selection);
        if (state.availability === "not-enrolled") {
            throw new Error("No fingerprint is enrolled on this phone. " + fallback);
        }
        if (state.availability !== "ready") {
            throw new Error("Fingerprint-only verification is unavailable on this phone. " + fallback);
        }
        if (state.requiresMobileNumber) {
            throw new Error("Enter your mobile number to choose a fingerprint account.");
        }
        if (!state.credentialId) throw new Error("Sign in with your passcode to enable fingerprint sign-in.");

        const selector = { ...selection, credentialId: state.credentialId };
        let challengeIssued = false;
        let candidateToken;
        try {
            const { challenge } = await request("challenge", { credentialId: state.credentialId });
            challengeIssued = true;
            const { signature } = await fingerprint.sign({ ...selector, challenge });
            onVerified?.();

            await api.withLoading(async () => {
                const result = await request("login", { credentialId: state.credentialId, challenge, signature });
                candidateToken = result.token;
                const verifiedUser = await api.candidateAccount(result.token, {
                    id: account?.id ?? state.residentId,
                    mobileNumber: account?.mobileNumber || mobileNumber || state.mobileNumber
                });

                stillCurrent?.();

                await api.activateCandidate(result.token, previous, {
                    user: verifiedUser,
                    saveAccount: false
                });
                window.SagipLanguage.set(result.language);
            }, "Signing in...");
            location.replace("index.html");
        } catch (error) {
            await api.discardCandidate(candidateToken);
            if ((!challengeIssued && error.status === 401) || error.code === "FINGERPRINT_KEY") {
                await fingerprint.forget(selector).catch(() => {});
            }
            if (error.code === "FINGERPRINT_CANCELED") throw error;
            throw new Error("Fingerprint sign-in could not be completed. " + fallback);
        }
    }

    window.SagipFingerprint = { offerSetup, signIn };

    const button = document.getElementById("login-fingerprint");
    if (!button) return;
    fingerprint.status().then(state => { button.hidden = state.availability === "disabled"; }).catch(() => {});
    button.addEventListener("click", async () => {
        if (button.disabled) return;
        const mobileNumber = document.getElementById("login-mobile-number").value.trim();
        if (mobileNumber && !/^09\d{9}$/.test(mobileNumber)) {
            message("Please enter a valid 11-digit mobile number.");
            return;
        }
        button.disabled = true;
        try {
            await signIn({ mobileNumber });
        } catch (error) {
            if (error.code !== "FINGERPRINT_CANCELED") message(error.message);
        } finally {
            button.disabled = false;
        }
    });
})();
