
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
    // DRAGGABLE SOS BUTTON
    // ========================================

    const triggers = [];
    const storageKey = "sagip-sos-position";

    let savedPosition = null;

    try {
        savedPosition = JSON.parse(
            localStorage.getItem(storageKey)
        );

        if (
            !Number.isFinite(savedPosition?.x) ||
            !Number.isFinite(savedPosition?.y)
        ) {
            savedPosition = null;
        }
    } catch {
        savedPosition = null;
    }

    function constrainPosition(x, y) {
        const margin = 12;
        const buttonSize = 48;

        return {
            x: Math.max(
                margin,
                Math.min(
                    x,
                    window.innerWidth - buttonSize - margin
                )
            ),
            y: Math.max(
                margin,
                Math.min(
                    y,
                    window.innerHeight - buttonSize - margin
                )
            )
        };
    }

    function applyPosition(trigger, position) {
        trigger.style.position = "fixed";
        trigger.style.inset = "auto";
        trigger.style.left = `${position.x}px`;
        trigger.style.top = `${position.y}px`;
    }

    function updateAllPositions(position) {
        savedPosition = constrainPosition(
            position.x,
            position.y
        );

        triggers.forEach(trigger => {
            applyPosition(trigger, savedPosition);
        });
    }

    function savePosition() {
        try {
            localStorage.setItem(
                storageKey,
                JSON.stringify(savedPosition)
            );
        } catch {
            // Dragging remains available without storage.
        }
    }

    function makeDraggable(trigger) {
        let pointerId = null;
        let startX = 0;
        let startY = 0;
        let initialX = 0;
        let initialY = 0;
        let dragging = false;
        let suppressClick = false;

        trigger.addEventListener("pointerdown", event => {
            if (!event.isPrimary || event.button !== 0) return;

            const bounds = trigger.getBoundingClientRect();

            pointerId = event.pointerId;
            startX = event.clientX;
            startY = event.clientY;
            initialX = bounds.left;
            initialY = bounds.top;

            dragging = false;
            suppressClick = false;

            trigger.setPointerCapture(event.pointerId);
        });

        trigger.addEventListener("pointermove", event => {
            if (event.pointerId !== pointerId) return;

            const dx = event.clientX - startX;
            const dy = event.clientY - startY;

            // Prevent accidental dragging during a tap.
            if (Math.hypot(dx, dy) > 6) {
                dragging = true;
            }

            if (!dragging) return;

            trigger.classList.add("is-dragging");

            updateAllPositions({
                x: initialX + dx,
                y: initialY + dy
            });
        });

        trigger.addEventListener("pointerup", event => {
            if (event.pointerId !== pointerId) return;

            suppressClick = dragging;

            if (dragging) {
                savePosition();
            }

            pointerId = null;
            dragging = false;

            trigger.classList.remove("is-dragging");
        });

        function cancelDrag() {
            if (pointerId === null) return;

            suppressClick = true;
            pointerId = null;
            dragging = false;

            trigger.classList.remove("is-dragging");
        }

        trigger.addEventListener("pointercancel", cancelDrag);
        trigger.addEventListener("lostpointercapture", cancelDrag);

        // Prevent the emergency sheet from opening after dragging.
        trigger.addEventListener("click", event => {
            if (suppressClick && event.detail !== 0) {
                event.preventDefault();
                event.stopImmediatePropagation();
            }

            suppressClick = false;
        }, true);
    }

    // ========================================
    // CREATE SOS BUTTONS FOR EVERY SCREEN
    // ========================================

    for (const selector of screens) {
        const screen = document.querySelector(selector);

        if (!screen) continue;

        const trigger = template.content.firstElementChild.cloneNode(true);

        screen.prepend(trigger);
        triggers.push(trigger);

        makeDraggable(trigger);

        if (savedPosition) {
            applyPosition(
                trigger,
                constrainPosition(
                    savedPosition.x,
                    savedPosition.y
                )
            );
        }

        trigger.addEventListener("click", () => {
            if (sheet.open) return;

            opener = trigger;
            status.hidden = true;
            sheet.showModal();
        });
    }

    // Keep SOS buttons within the screen after resizing.
    window.addEventListener("resize", () => {
        if (!savedPosition) return;

        updateAllPositions(savedPosition);
    });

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
