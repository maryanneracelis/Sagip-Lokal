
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

    // ========================================
    // CREATE SOS BUTTONS FOR EVERY SCREEN
    // ========================================

    for (const selector of screens) {
        const screen = document.querySelector(selector);

        if (!screen) continue;

        const trigger = template.content.firstElementChild.cloneNode(true);

        screen.prepend(trigger);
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
