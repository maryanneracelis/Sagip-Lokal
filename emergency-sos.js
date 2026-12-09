
(() => {
    const sheet = document.getElementById("emergency-assistance");
    const template = document.getElementById("sos-trigger-template");
    const status = document.getElementById("sos-dialer-status");
    const dispatchCall = document.getElementById("sos-dispatch-call");
    const dispatchUnavailable = document.getElementById("sos-dispatch-unavailable");

    const configuredNumber = document.querySelector(
        'meta[name="sagip-barangay-dispatch-number"]'
    )?.content || "";

    const dispatchNumber = configuredNumber.replace(/[\s().-]/g, "");

    if (/^\+?[0-9]{7,15}$/.test(dispatchNumber)) {
        dispatchCall.href = `tel:${dispatchNumber}`;
        dispatchCall.hidden = false;
        dispatchUnavailable.hidden = true;
    }

    const screens = [
        "#get-started-page",
        "#registration-terms",
        "#language-page",
        "#register-name-page",
        "#register-birthday-page",
        "#register-barangay-page",
        "#register-email-page",
        "#register-mobile-page",
        "#register-otp-page",
        "#create-passcode-page",
        "#confirm-passcode-page"
    ];

    let opener;

    const triggers = [];
    const storageKey = "sagip-sos-position";
    let savedPosition = null;

    try {
        const stored = JSON.parse(localStorage.getItem(storageKey));
        if (stored && Number.isFinite(stored.x) && Number.isFinite(stored.y)) {
            savedPosition = stored;
        }
    } catch {}

    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    function limits(trigger) {
        return {
            x: Math.max(0, window.innerWidth - (trigger.offsetWidth || 48) - 12),
            y: Math.max(0, window.innerHeight - (trigger.offsetHeight || 48) - 12)
        };
    }

    function applyPosition(trigger) {
        if (!savedPosition) return;

        const max = limits(trigger);
        const x = clamp(savedPosition.x, 0, 1) * max.x;
        const y = clamp(savedPosition.y, 0, 1) * max.y;

        trigger.style.setProperty("--sos-left", `${x}px`);
        trigger.style.setProperty("--sos-top", `${y}px`);
        trigger.classList.add("sos-positioned");
    }

    function updatePositions() {
        triggers.forEach(applyPosition);
    }

    function enableDrag(trigger) {
        let pointerId = null;
        let startX = 0;
        let startY = 0;
        let originX = 0;
        let originY = 0;
        let dragging = false;
        let suppressClick = false;

        trigger.addEventListener("pointerdown", event => {
            if (!event.isPrimary || event.button !== 0) return;

            const bounds = trigger.getBoundingClientRect();
            pointerId = event.pointerId;
            startX = event.clientX;
            startY = event.clientY;
            originX = bounds.left;
            originY = bounds.top;
            dragging = false;
            suppressClick = false;

            trigger.setPointerCapture(pointerId);
        });

        trigger.addEventListener("pointermove", event => {
            if (event.pointerId !== pointerId) return;

            const dx = event.clientX - startX;
            const dy = event.clientY - startY;

            if (!dragging && Math.hypot(dx, dy) < 8) return;

            dragging = true;
            suppressClick = true;
            trigger.classList.add("is-dragging");

            const max = limits(trigger);
            savedPosition = {
                x: clamp(originX + dx, 0, max.x) / (max.x || 1),
                y: clamp(originY + dy, 0, max.y) / (max.y || 1)
            };

            updatePositions();
        });

        function finishDrag(event) {
            if (event.pointerId !== pointerId) return;

            if (dragging) {
                try {
                    localStorage.setItem(storageKey, JSON.stringify(savedPosition));
                } catch {}
            }

            pointerId = null;
            dragging = false;
            trigger.classList.remove("is-dragging");
        }

        trigger.addEventListener("pointerup", finishDrag);
        trigger.addEventListener("pointercancel", finishDrag);
        trigger.addEventListener("lostpointercapture", finishDrag);

        trigger.addEventListener("click", event => {
            if (!suppressClick || event.detail === 0) return;

            suppressClick = false;
            event.preventDefault();
            event.stopImmediatePropagation();
        }, true);
    }

    window.addEventListener("resize", updatePositions);


    // ========================================
    // CREATE SOS BUTTONS FOR EVERY SCREEN
    // ========================================

    for (const selector of screens) {
        const screen = document.querySelector(selector);

        if (!screen) continue;

        const trigger = template.content.firstElementChild.cloneNode(true);

        screen.prepend(trigger);
        triggers.push(trigger);
        applyPosition(trigger);
        enableDrag(trigger);
        trigger.addEventListener("click", () => {
            if (sheet.open) return;

            opener = trigger;
            status.hidden = true;
            sheet.showModal();
        });
    }

    // ========================================
    // EMERGENCY BOTTOM SHEET
    // ========================================

    sheet.addEventListener("close", () => {
        opener?.focus({ preventScroll: true });
    });

    sheet.addEventListener("click", event => {
        if (event.target !== sheet) return;

        const bounds = sheet.getBoundingClientRect();

        if (
            event.clientY < bounds.top ||
            event.clientX < bounds.left ||
            event.clientX > bounds.right
        ) {
            sheet.close();
        }
    });

    // ========================================
    // SWIPE DOWN TO CLOSE
    // ========================================

    const handle = sheet.querySelector(".sos-handle");
    let dragStart;

    handle.addEventListener("pointerdown", event => {
        if (!event.isPrimary || event.button !== 0) return;

        dragStart = event.clientY;
        handle.setPointerCapture(event.pointerId);
    });

    handle.addEventListener("pointerup", event => {
        if (
            dragStart !== undefined &&
            event.clientY - dragStart > 48
        ) {
            sheet.close();
        }

        dragStart = undefined;
    });

    handle.addEventListener("lostpointercapture", () => {
        dragStart = undefined;
    });

    // ========================================
    // EMERGENCY DIALER
    // ========================================

    sheet.querySelectorAll(".sos-call").forEach(link => {
        link.addEventListener("click", async event => {
            if (!link.hasAttribute("href")) return;

            const dialer =
                window.Capacitor?.getPlatform?.() === "android"
                    ? window.Capacitor.Plugins?.EmergencyDialer
                    : null;

            if (!dialer) return;

            event.preventDefault();

            const number = link.getAttribute("href").slice(4);

            status.hidden = true;

            try {
                await dialer.open({ number });
            } catch {
                status.textContent =
                    `Could not open the dialer. Dial ${number} on your phone.`;

                status.hidden = false;
            }
        });
    });
})();
