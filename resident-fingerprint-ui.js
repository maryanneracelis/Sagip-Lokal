(() => {
    const fingerprint = window.Capacitor?.getPlatform?.() === "android"
        ? window.Capacitor.Plugins?.ResidentFingerprint : null;
    if (!fingerprint) return;

    const button = document.getElementById("login-fingerprint");
    const fallback = "Sign in with your SagipLokal passcode.";
    const message = text => window.showAppAlert(text, "Fingerprint sign-in");
    const request = async (action, payload, authenticated = false) => {
        const response = await window.SagipApi.request("/api/auth/fingerprint/" + action, {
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

    async function confirmSetup() {
        const dialog = document.getElementById("fingerprint-setup");
        dialog.returnValue = "";
        dialog.showModal();
        await new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
        return dialog.returnValue === "enable";
    }

    window.SagipFingerprint = {
        async offerSetup(proof, mobileNumber) {
            try {
                const state = await fingerprint.status();
                if (state.availability !== "ready" ||
                    (state.credentialId && state.mobileNumber === mobileNumber) || !await confirmSetup()) return;
                const credential = await fingerprint.create({ challenge: proof });
                const result = await request("enroll", { proof, ...credential }, true);
                await fingerprint.completeSetup({ credentialId: result.credentialId, mobileNumber });
            } catch (error) {
                if (error.code !== "FINGERPRINT_CANCELED") {
                    const dialog = document.getElementById("app-alert-modal");
                    const closed = new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
                    message("Fingerprint setup could not be completed. You can try again after your next passcode sign-in.");
                    await closed;
                }
            }
        }
    };

    fingerprint.status().then(state => { button.hidden = state.availability === "disabled"; }).catch(() => {});
    button.addEventListener("click", async () => {
        if (button.disabled) return;
        button.disabled = true;
        let challengeIssued = false;
        try {
            const state = await fingerprint.status();
            if (state.availability === "not-enrolled") {
                return message("No fingerprint is enrolled on this phone. " + fallback);
            }
            if (state.availability !== "ready") return message("Fingerprint-only verification is unavailable on this phone. " + fallback);
            if (!state.credentialId) return message("Sign in with your passcode to enable fingerprint sign-in.");

            const { challenge } = await request("challenge", { credentialId: state.credentialId });
            challengeIssued = true;
            const { signature } = await fingerprint.sign({ challenge });
            const result = await request("login", { credentialId: state.credentialId, challenge, signature });
            if (typeof result.token !== "string" || !result.token) throw new Error("No session received");
            await window.SagipApi.saveSession(result.token);
            window.SagipLanguage.set(result.language);
            window.location.href = "index.html";
        } catch (error) {
            if ((!challengeIssued && error.status === 401) || error.code === "FINGERPRINT_KEY") {
                await fingerprint.forget().catch(() => {});
            }
            if (error.code !== "FINGERPRINT_CANCELED") message("Fingerprint sign-in could not be completed. " + fallback);
        } finally {
            button.disabled = false;
        }
    });
})();
