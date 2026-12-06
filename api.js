(function () {
    const baseUrl =
    window.SAGIP_API_BASE_URL ||
    "https://sagip-lokal-resident.onrender.com";
    const tokenKey = "sagip_session_token";
    const nativeSession = window.Capacitor?.getPlatform() === "android"
        ? window.Capacitor.Plugins.ResidentSession
        : null;
    let restoredSession;
    const push = window.Capacitor?.getPlatform() === "android" && window.Capacitor.Plugins.PushNotifications;
    const desktopBrowser = window === window.top && !window.Capacitor?.isNativePlatform?.() &&
        window.Capacitor?.getPlatform?.() !== "android";
    const embeddedConversation = window.frameElement?.id === "desktop-conversation-frame";
    const desktopLayout = matchMedia("(min-width: 1024px) and (min-aspect-ratio: 1/1) and (hover: hover) and (pointer: fine)");
    if (desktopBrowser || embeddedConversation) {
        document.documentElement.classList.add(desktopBrowser ? "desktop-browser" : "desktop-embedded");
        const stylesheet = document.createElement("link");
        stylesheet.rel = "stylesheet";
        stylesheet.href = "desktop.css";
        document.head.append(stylesheet);
    }
    if (!embeddedConversation) {
        const stylesheet = document.createElement("link");
        stylesheet.rel = "stylesheet";
        stylesheet.href = "tablet.css";
        stylesheet.media = "(min-width: 600px) and (orientation: portrait)";
        document.head.append(stylesheet);
    }
    let registeringPush = false;
    let pendingPush;
    let pushReady = false;
    let validatingSession;
    let sessionRetry;
    let loadingDialog;
    let releaseLoadingPosition;
    const activeOperations = new Map();

    function positionInViewport(element) {
        const frame = document.querySelector("main") || document.body;
        const viewport = window.visualViewport;
        function position() {
            const rect = frame.getBoundingClientRect();
            const left = viewport?.offsetLeft ?? 0;
            const top = viewport?.offsetTop ?? 0;
            const right = left + (viewport?.width ?? innerWidth);
            const bottom = top + (viewport?.height ?? innerHeight);
            const startX = Math.max(left, Math.min(rect.left, right));
            const endX = Math.max(startX, Math.min(rect.right, right));
            const startY = Math.max(top, Math.min(rect.top, bottom));
            const endY = Math.max(startY, Math.min(rect.bottom, bottom));
            element.style.setProperty("--app-center-x", `${(startX + endX) / 2}px`);
            element.style.setProperty("--app-center-y", `${(startY + endY) / 2}px`);
            element.style.setProperty("--app-visible-width", `${endX - startX}px`);
            element.style.setProperty("--app-visible-height", `${endY - startY}px`);
            element.style.setProperty("--app-bottom-gap", `${Math.max(0, innerHeight - endY)}px`);
        }
        position();
        window.addEventListener("resize", position);
        viewport?.addEventListener("resize", position);
        viewport?.addEventListener("scroll", position);
        return () => {
            window.removeEventListener("resize", position);
            viewport?.removeEventListener("resize", position);
            viewport?.removeEventListener("scroll", position);
        };
    }

    function handleAndroidBack() {
        const startup = document.getElementById("title-page");
        if (loadingDialog?.open || (startup && !startup.classList.contains("hidden"))) return true;
        const sheet = document.querySelector("dialog[data-android-back][open]");
        if (!sheet) return false;
        sheet.requestClose ? sheet.requestClose() : sheet.close();
        return true;
    }

    function updateLoadingText() {
        const message = Array.from(activeOperations.values()).at(-1);
        loadingDialog.querySelector(".heartbeat-loading-text").textContent =
            window.SagipLanguage?.translate(message) ?? message;
    }

    async function withLoading(operation, message = "Saving changes...") {
        if (!loadingDialog) {
            loadingDialog = document.createElement("dialog");
            loadingDialog.className = "sagip-loading";
            loadingDialog.setAttribute("aria-labelledby", "heartbeat-text");
            loadingDialog.innerHTML = `
                <div class="heartbeat-loader" role="status" aria-live="polite">
                    <svg width="110" height="46" viewBox="0 0 110 46" aria-hidden="true">
                        <defs><linearGradient id="ecg-gradient">
                            <stop offset="0%" stop-color="#f4511e"/>
                            <stop offset="100%" stop-color="#c91f2b"/>
                        </linearGradient></defs>
                        <g fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M3 25 H25 L34 16 L43 37 L54 5 L65 25 H107" stroke="#eeeeee"/>
                            <path class="ecg-trace" d="M3 25 H25 L34 16 L43 37 L54 5 L65 25 H107"
                                  stroke="url(#ecg-gradient)" pathLength="100"/>
                        </g>
                    </svg>
                    <p id="heartbeat-text" class="heartbeat-loading-text"></p>
                </div>`;
            loadingDialog.addEventListener("cancel", event => event.preventDefault());
            document.body.append(loadingDialog);
        }
        const operationId = Symbol();
        activeOperations.set(operationId, message);
        try {
            updateLoadingText();
            if (!loadingDialog.open) {
                releaseLoadingPosition = positionInViewport(loadingDialog);
                loadingDialog.showModal();
            }
            if (!document.hidden) {
                await new Promise(resolve => {
                    const fallback = setTimeout(resolve, 100);
                    requestAnimationFrame(() => requestAnimationFrame(() => {
                        clearTimeout(fallback);
                        resolve();
                    }));
                });
            }
            return await operation();
        } finally {
            activeOperations.delete(operationId);
            if (activeOperations.size) updateLoadingText();
            else {
                releaseLoadingPosition?.();
                releaseLoadingPosition = undefined;
                loadingDialog.close();
            }
        }
    }

    for (const list of document.querySelectorAll("[data-list-skeleton]")) {
        const row = `<div class="list-skeleton-row" aria-hidden="true">
            <span class="conversation-avatar skeleton-block skeleton-avatar"></span>
            <span class="conversation-copy">
                <span class="skeleton-block skeleton-line short"></span>
                <span class="skeleton-block skeleton-line"></span>
            </span>
            <span class="skeleton-block skeleton-time"></span>
        </div>`;
        list.innerHTML = row.repeat(2);
    }

    if (!document.querySelector('link[href="loading.css"]')) {
        const stylesheet = document.createElement("link");
        stylesheet.rel = "stylesheet";
        stylesheet.href = "loading.css";
        document.head.append(stylesheet);
    }

    class ConnectionError extends Error {}

    async function openPushTarget() {
        const session = await getSession();
        if (!session || !pendingPush) return;
        const target = pendingPush;
        pendingPush = undefined;
        const conversation = target.kind === "message";
        const path = "/api/reports/" + target.reportId + (conversation ? "?view=conversation" : "");
        try {
            const response = await request(path, { requireSession: true });
            if (session !== await getSession()) return;
            if (response.ok) window.location.assign((conversation ? "chat.html?id=" : "reports.html?id=") + target.reportId);
            else if (response.status === 429 || response.status >= 500) pendingPush ??= target;
        } catch {
            if (session === await getSession()) pendingPush ??= target;
        }
    }

    if (push) {
        // Capacitor may return a listener handle with .then() but no .catch().
        const listen = (event, callback) => {
            void Promise.resolve().then(() => push.addListener(event, callback)).catch(() => {});
        };
        function queuePushTarget({ reportId, kind } = {}) {
            if (!/^\d{1,19}$/.test(reportId) || !["message", "status"].includes(kind)) return;
            pendingPush = { reportId, kind };
            if (document.body?.dataset.requireAuth === "true") void openPushTarget();
            else sessionStorage.setItem("sagip_push_target", JSON.stringify(pendingPush));
        }
        listen("pushNotificationActionPerformed", ({ notification }) => queuePushTarget(notification.data));
        if (nativeSession?.takePushTarget) {
            void nativeSession.takePushTarget().then(queuePushTarget).catch(() => {});
        }

        listen("registration", async ({ value }) => {
            try {
                const session = await getSession();
                if (!session) return;
                const previousToken = localStorage.getItem("sagip_push_token");
                const response = await request("/api/resident/push-device", {
                    method: "PUT", expectedSession: session, requireSession: true,
                    body: JSON.stringify({ token: value, previousToken })
                });
                if (response.ok && session === await getSession()) {
                    localStorage.setItem("sagip_push_token", value);
                    pushReady = true;
                }
            } catch {
                // The next authenticated launch retries association.
            } finally {
                registeringPush = false;
            }
        });
        listen("registrationError", () => { registeringPush = false; });
        window.addEventListener("online", () => {
            void getSession().then(token => { if (token) void setupPush(); });
            void openPushTarget();
        });
        document.addEventListener("visibilitychange", () => {
            if (!document.hidden) {
                void getSession().then(token => { if (token) void setupPush(); });
                void openPushTarget();
            }
        });
    }

    async function setupPush() {
        if (!push || registeringPush || pushReady) return;
        registeringPush = true;
        try {
            if (nativeSession && !(await nativeSession.pushConfigured()).configured) {
                registeringPush = false;
                return;
            }
            let { receive } = await push.checkPermissions();
            if (["prompt", "prompt-with-rationale"].includes(receive) && !localStorage.getItem("sagip_push_prompted")) {
                localStorage.setItem("sagip_push_prompted", "1");
                ({ receive } = await push.requestPermissions());
            }
            if (receive === "granted") {
                await push.createChannel({
                    id: "resident-updates", name: "SAGIP LOKAL updates",
                    importance: 4, visibility: 0, vibration: true
                });
                await push.register();
                return;
            }
        } catch {
            // Firebase is optional in local Android builds.
        }
        registeringPush = false;
    }

    async function getSession() {
        const token = sessionStorage.getItem(tokenKey);
        if (token || !nativeSession) return token;
        restoredSession ??= nativeSession.read().then(result => result.token || null).catch(() => null);
        return restoredSession;
    }

    async function saveSession(token) {
        await nativeSession?.store({ token });
        restoredSession = Promise.resolve(token);
        sessionStorage.setItem(tokenKey, token);
    }

    async function clearSession() {
        restoredSession = Promise.resolve(null);
        pendingPush = undefined;
        pushReady = false;
        sessionStorage.clear();
        if (push) void push.removeAllDeliveredNotifications().catch(() => {});
        await nativeSession?.clear();
    }

    function loadingMessage(path, { method, body }) {
        const route = path.split("?")[0];
        if (route.endsWith("/logout")) return "Signing out...";
        if (route.endsWith("/read-all")) return "Marking notifications as read...";
        if (route.endsWith("/check-account")) return "Checking account availability...";
        if (route.endsWith("/login")) return "Signing in...";
        if (route.endsWith("/reset-passcode")) return "Updating your passcode...";
        if (route.endsWith("/send-otp")) return "Sending verification code...";
        if (route.endsWith("/verify-otp")) {
            if (route === "/api/settings/verify-otp" && typeof body === "string") {
                const kind = JSON.parse(body).kind;
                if (kind === "mobile") return "Updating your mobile number...";
                if (kind === "email") return "Updating your recovery email...";
            }
            if (route === "/api/auth/verify-otp" && typeof body === "string" && !body.includes('"confirmOnly":true')) {
                return "Creating your account...";
            }
            return "Verifying your code...";
        }
        if (route.includes("/recovery/")) return "Verifying your account...";
        if (route.endsWith("/restore")) return "Restoring report...";
        if (route.endsWith("/archive")) return "Moving to archive...";
        if (route === "/api/resident/profile-picture") {
            return method === "DELETE" ? "Removing profile picture..." : "Updating profile picture...";
        }
        if (method === "DELETE") return "Deleting report...";
        if (route === "/api/settings/passcode") return "Updating your passcode...";
        if (route.endsWith("/preferences")) return "Saving changes...";
        if (route === "/api/reports") return "Submitting your report...";
        if (route.endsWith("/messages")) return body instanceof FormData ? "Uploading attachment..." : "Sending message...";
        return "Saving changes...";
    }

    function request(path, { loading, ...options } = {}) {
        const mutation = /^(POST|PUT|PATCH|DELETE)$/i.test(options.method || "");
        const background = /\/push-device$|\/messages\/(seen|delivered)$|\/notifications\/[^/]+\/[^/]+\/read$/.test(path);
        const send = () => sendRequest(path, options);
        return (loading ?? (mutation && !background))
            ? withLoading(send, typeof loading === "string" ? loading : loadingMessage(path, options))
            : send();
    }

    async function sendRequest(path, { signal, expectedSession, timeoutMs = 45000, ...options }) {
        if (navigator.onLine === false) throw new ConnectionError("You’re offline. Reconnect and try again.");
        const headers = new Headers(options.headers || {});
        const token = await getSession();

        if (expectedSession && token !== expectedSession) throw new ConnectionError("The session has changed.");
        if (token) headers.set("Authorization", `Bearer ${token}`);

        if (
            options.body !== undefined &&
            !(options.body instanceof FormData) &&
            !headers.has("Content-Type")
        ) {
            headers.set("Content-Type", "application/json");
        }

        const controller = new AbortController();
        const abort = () => controller.abort();
        if (signal?.aborted) abort();
        else signal?.addEventListener("abort", abort, { once: true });
        const timeout = setTimeout(abort, timeoutMs);
        let response;
        try {
            const result = await fetch(`${baseUrl}${path}`, { ...options, headers, signal: controller.signal });
            // Read the body under the same deadline as the headers.
            const body = result.body ? await result.arrayBuffer() : null;
            response = new Response(body, { status: result.status, statusText: result.statusText, headers: result.headers });
        } catch {
            throw new ConnectionError(controller.signal.aborted
                ? "The request took too long. Check your connection and try again."
                : "Unable to reach SAGIP LOKAL. Check your connection and try again.");
        } finally {
            clearTimeout(timeout);
            signal?.removeEventListener("abort", abort);
        }

        if ((response.status === 401 || (response.status === 403 && path === "/api/auth/me")) &&
            options.requireSession && token && token === await getSession()) {
            await clearSession();
            (embeddedConversation ? window.parent : window).location.replace("login.html");
        }

        return response;
    }

    function requireSession() {
        validatingSession ??= validateSession().finally(() => { validatingSession = undefined; });
        return validatingSession;
    }

    async function validateSession() {
        const token = await getSession();
        if (!token) {
            (embeddedConversation ? window.parent : window).location.replace("login.html");
            return false;
        }

        try {
            const response = await request("/api/auth/me", { requireSession: true });
            if (response.status === 401 || response.status === 403) return false;
            if (response.ok && token === await getSession()) {
                sessionRetry?.remove();
                sessionRetry = undefined;
                document.documentElement.classList.remove("auth-check-pending");
                void setupPush();
                const storedTarget = sessionStorage.getItem("sagip_push_target");
                if (storedTarget) {
                    sessionStorage.removeItem("sagip_push_target");
                    pendingPush = JSON.parse(storedTarget);
                }
                void openPushTarget();
                document.dispatchEvent(new Event("sagip:session-ready"));
                return true;
            }
            throw new ConnectionError("SAGIP LOKAL is temporarily unavailable. Please try again.");
        } catch (error) {
            if (!sessionRetry) {
                sessionRetry = document.createElement("dialog");
                sessionRetry.className = "app-alert-modal sagip-connection";
                const message = document.createElement("p");
                const retry = document.createElement("button");
                retry.type = "button";
                retry.textContent = "Retry";
                retry.addEventListener("click", () => void requireSession());
                sessionRetry.addEventListener("cancel", event => event.preventDefault());
                sessionRetry.append(message, retry);
                document.body.append(sessionRetry);
                sessionRetry.showModal();
            }
            sessionRetry.firstChild.textContent = error.message;
            return false;
        }
    }

    function pollVisible(refresh) {
        let pending = false;
        let queued = false;

        async function run() {
            if (document.hidden || document.documentElement.classList.contains("auth-check-pending") ||
                !await getSession()) return;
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
        document.addEventListener("sagip:session-ready", run);
        window.addEventListener("pageshow", event => {
            if (event.persisted) void run();
        });
        window.setInterval(run, 15000);
        void run();
        return run;
    }

    const dispatcherName = name => name?.trim() || "Barangay Yakal Dispatch";
    const defaultAvatar = "images/User.png";
    function dispatcherAvatar(avatar) {
        if (typeof avatar !== "string" || !avatar) return defaultAvatar;
        if (/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(avatar)) return avatar;
        try {
            const url = new URL(avatar);
            if (url.protocol !== "https:" || url.username || url.password) return defaultAvatar;
            if (!url.search) url.searchParams.set("sagip-avatar", String(Math.floor(Date.now() / 60000)));
            return url.href;
        } catch {
            return defaultAvatar;
        }
    }
    document.addEventListener("error", event => {
        const image = event.target;
        if (image.matches?.("img[data-dispatcher-avatar]") && image.getAttribute("src") !== defaultAvatar) {
            image.src = defaultAvatar;
        }
    }, true);
    window.SagipApi = { baseUrl, tokenKey, request, requireSession, pollVisible, desktopLayout, dispatcherName, dispatcherAvatar, getSession, saveSession, clearSession, withLoading, positionInViewport, handleAndroidBack, setNotificationBadge, ConnectionError };

    const complaints = document.querySelector('.home-bottom-nav a[href="index.html"]');
    const notifications = document.querySelector('.home-bottom-nav a[href="notification.html"]');
    let badgeRevision = 0;

    function setNotificationBadge(unread) {
        badgeRevision++;
        notifications?.classList.toggle("has-unread", unread);
    }

    if (complaints || notifications) {
        const refreshUnread = pollVisible(async () => {
            try {
                const revision = badgeRevision;
                const response = await request("/api/resident/unread", { requireSession: true });
                if (!response.ok) return;
                const result = await response.json();
                complaints?.classList.toggle("has-unread", result.messages === true);
                if (revision === badgeRevision) setNotificationBadge(result.notifications === true);
            } catch (error) {
                console.warn("Unable to refresh unread indicators.", error);
            }
        });

        document.addEventListener("sagip:read-update", refreshUnread);
    }

    if (document.body?.dataset.requireAuth === "true") {
        document.documentElement.classList.add("auth-check-pending");
        document.addEventListener("DOMContentLoaded", requireSession, { once: true });
        // A page restored from history must check the current session before showing old data.
        window.addEventListener("pagehide", () => {
            document.documentElement.classList.add("auth-check-pending");
        });
        window.addEventListener("pageshow", event => {
            if (!event.persisted) return;
            restoredSession = undefined;
            void requireSession();
        });
        window.addEventListener("online", () => {
            if (document.documentElement.classList.contains("auth-check-pending")) void requireSession();
        });
    }
})();
