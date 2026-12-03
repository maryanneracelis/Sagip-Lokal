(function () {
    const baseUrl =
    window.SAGIP_API_BASE_URL ||
    "https://sagip-lokal-resident.onrender.com";
    const tokenKey = "sagip_session_token";

    async function request(path, options = {}) {
        const headers = new Headers(options.headers || {});
        const token = sessionStorage.getItem(tokenKey);

        if (token) headers.set("Authorization", `Bearer ${token}`);

        if (
            options.body !== undefined &&
            !(options.body instanceof FormData) &&
            !headers.has("Content-Type")
        ) {
            headers.set("Content-Type", "application/json");
        }

        const response = await fetch(`${baseUrl}${path}`, {
            ...options,
            headers
        });

        if (response.status === 401 && options.requireSession) {
            sessionStorage.removeItem(tokenKey);
            window.location.replace("login.html");
        }

        return response;
    }

    async function requireSession() {
        const token = sessionStorage.getItem(tokenKey);
        if (!token) {
            window.location.replace("login.html");
            return false;
        }

        try {
            const response = await request("/api/auth/me", { requireSession: true });
            if (response.status === 401 || response.status === 403) {
                sessionStorage.removeItem(tokenKey);
                window.location.replace("login.html");
                return false;
            }
            document.documentElement.classList.remove("auth-check-pending");
            return response.ok;
        } catch {
            document.documentElement.classList.remove("auth-check-pending");
            return false;
        }
    }

    function pollVisible(refresh) {
        let pending = false;
        let queued = false;

        async function run() {
            if (document.hidden || !sessionStorage.getItem(tokenKey)) return;
            if (pending) {
                queued = true;
                return;
            }

            pending = true;
            try {
                await refresh();
            } catch (error) {
                console.warn("Unable to refresh page data.", error);
            } finally {
                pending = false;
                if (queued) {
                    queued = false;
                    void run();
                }
            }
        }

        document.addEventListener("visibilitychange", run);
        window.addEventListener("online", run);
        window.addEventListener("pageshow", event => {
            if (event.persisted) void run();
        });
        window.setInterval(run, 15000);
        void run();
        return run;
    }

    const dispatcherName = name => name?.trim() || "Barangay Yakal Dispatch";
    window.SagipApi = { baseUrl, tokenKey, request, requireSession, pollVisible, dispatcherName };

    const complaints = document.querySelector('.home-bottom-nav a[href="index.html"]');
    const notifications = document.querySelector('.home-bottom-nav a[href="notification.html"]');

    if (complaints || notifications) {
        const refreshUnread = pollVisible(async () => {
            try {
                const response = await request("/api/resident/unread", { requireSession: true });
                if (!response.ok) return;
                const result = await response.json();
                complaints?.classList.toggle("has-unread", result.messages === true);
                notifications?.classList.toggle("has-unread", result.notifications === true);
            } catch (error) {
                console.warn("Unable to refresh unread indicators.", error);
            }
        });

        document.addEventListener("sagip:read-update", refreshUnread);
    }

    if (document.body?.dataset.requireAuth === "true") {
        document.documentElement.classList.add("auth-check-pending");
        document.addEventListener("DOMContentLoaded", requireSession, { once: true });
    }
})();
