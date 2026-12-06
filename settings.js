"use strict";

(() => {

    const $ = id => document.getElementById(id);
    const api = window.SagipApi;

    let account;
    let active = "";
    let otpState = null;
    let busy = false;
    let deleting = false;
    const { get: getLanguage, set: setLanguage, translate } = window.SagipLanguage;

    const tr = (en, tl) => getLanguage() === "tl" ? tl : en;


    // =========================================
    // SETTINGS SVG ICONS
    // =========================================

    const icons = {
        person: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',

        location: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',

        mobile: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',

        lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4m-4 4v3"/>',

        mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',

        bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 10h18c0-2-3-3-3-10m-8 13a2 2 0 0 0 4 0"/>',

        message: '<path d="M4 4h16v13H9l-5 4z"/><path d="M8 8h8m-8 4h5"/>',

        language: '<path d="M3 5h12M9 2v3m4 0c-1 6-5 10-10 12m3-9c1 3 3 5 6 7m1 7 5-12 5 12m-8-4h6"/>',

        shield: '<path d="M12 2 3 6v6c0 5 5 9 9 11 4-2 9-6 9-11V6z"/><path d="m8 12 3 3 5-6"/>',

        file: '<path d="M6 3h8l5 5v13H6zM14 3v5h5m-10 4h7m-7 4h7"/>',

        trash: '<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7"/>',

        help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.01"/>',

        info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>'
    };

    const svg = name =>
        '<svg class="setting-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        icons[name] +
        '</svg>';

    const chevron =
        '<svg class="chevron" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="m9 5 7 7-7 7"/></svg>';

    const eye =
        '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/>' +
        '<circle cx="12" cy="12" r="3"/></svg>';


    // =========================================
    // SETTINGS SECTIONS
    // =========================================

    const groups = () => [

        [tr("Account and Security", "Account at Seguridad"), [

            ["personal", "person",
                tr("Personal Information", "Personal na Impormasyon")],

            ["address", "location",
                tr("Registered Address", "Nakarehistrong Address")],

            ["mobile", "mobile",
                tr("Change Mobile Number", "Palitan ang Numero ng Mobile")],

            ["passcode", "lock",
                tr("Change Passcode", "Palitan ang Passcode")],

            ["email", "mail",
                tr("Change Recovery Email", "Palitan ang Recovery Email")]

        ]],

        [tr("Notifications", "Mga Abiso"), [

            ["reportStatus", "bell",
                tr("Report Status Updates", "Mga Update sa Katayuan ng Ulat"), true],

            ["messages", "message",
                tr("Message Notifications", "Mga Abiso sa Mensahe"), true],

            ["sms", "mobile",
                tr("SMS Notifications", "Mga Abiso sa SMS"), true]

        ]],

        [tr("Preferences", "Mga Kagustuhan"), [

            ["language", "language",
                tr("Language", "Wika")]

        ]],

        [tr("Privacy and Security", "Privacy at Seguridad"), [

            ["privacy", "shield",
                tr("Privacy Policy", "Patakaran sa Privacy")],

            ["terms", "file",
                tr("Terms and Conditions", "Mga Tuntunin at Kondisyon")],

            ["permissions", "shield",
                tr("Data Privacy and Permissions", "Privacy ng Data at Mga Pahintulot")],

            ["delete", "trash",
                tr("Delete Account", "Burahin ang Account")]

        ]],

        [tr("Help and Support", "Tulong at Suporta"), [

            ["faq", "help",
                tr("Frequently Asked Questions", "Mga Madalas Itanong")],

            ["guide", "file",
                tr("How to Submit a Complaint", "Paano Magsumite ng Reklamo")],

            ["about", "info",
                tr("About SAGIP LOKAL", "Tungkol sa SAGIP LOKAL")],

            ["version", "info",
                tr("Application Version", "Bersyon ng Application")]

        ]]

    ];


    // =========================================
    // LANGUAGE PREFERENCE
    // =========================================

    // =========================================
    // RENDER SETTINGS LIST
    // =========================================

    function renderList() {

        $("settings-title").textContent =
            tr("Settings", "Mga Setting");

        $("settings-list").replaceChildren();

        for (const [heading, items] of groups()) {

            const group = document.createElement("section");
            group.className = "settings-group";

            const title = document.createElement("h2");
            title.textContent = heading;
            group.append(title);

            for (const [key, icon, label, toggle] of items) {

                const row = document.createElement(
                    toggle ? "label" : "button"
                );

                row.className =
                    "settings-row" +
                    (key === "delete" ? " danger" : "");

                row.innerHTML = svg(icon);

                const span = document.createElement("span");
                span.className = "row-label";
                span.textContent = label;

                row.append(span);

                if (toggle) {

                    const input =
                        document.createElement("input");

                    input.className = "settings-switch";
                    input.type = "checkbox";
                    input.checked = Boolean(account[key]);

                    input.setAttribute("role", "switch");

                    input.addEventListener(
                        "change",
                        async () => {

                            const previous = account[key];

                            if (busy) {
                                input.checked = previous;
                                return;
                            }

                            busy = true;

                            document
                                .querySelectorAll(".settings-switch")
                                .forEach(e => e.disabled = true);

                            try {

                                const next = await request(
                                    "/preferences",
                                    "PATCH",
                                    {
                                        ...preferences(),
                                        [key]: input.checked
                                    }
                                );

                                account = next.profile;

                                renderList();

                            } catch (error) {

                                input.checked = previous;

                                notice(error.message);

                            } finally {

                                busy = false;

                                document
                                    .querySelectorAll(".settings-switch")
                                    .forEach(e => e.disabled = false);

                            }

                        }
                    );

                    row.append(input);

                } else {

                    row.type = "button";

                    if (
                        key === "language" ||
                        key === "version"
                    ) {

                        const value =
                            document.createElement("span");

                        value.className = "row-value";

                        value.textContent =
                            key === "language"
                                ? (getLanguage() === "tl" ? "Filipino" : "English")
                                : "1.0.0";

                        row.append(value);

                    }

                    row.insertAdjacentHTML(
                        "beforeend",
                        chevron
                    );

                    row.addEventListener("click", () => {
                        if (!busy) open(key);
                    });

                }

                group.append(row);

            }

            $("settings-list").append(group);

        }

        const footer = document.createElement("footer");

        footer.className = "settings-footer";

        footer.innerHTML =
            '<img src="./images/Logoo.png" alt="SAGIP LOKAL">' +
            '<p></p><p></p>';

        footer.children[1].textContent = tr(
            "Make your complaints and reports easy.",
            "Padaliin ang iyong mga reklamo at ulat."
        );

        footer.children[2].textContent = tr(
            "Version 1.0.0",
            "Bersyon 1.0.0"
        );

        $("settings-list").append(footer);

    }


    // =========================================
    // API REQUEST
    // =========================================

    async function request(
        path = "",
        method = "GET",
        body
    ) {

        if (!api) {

            throw new Error(tr(
                "API connection is unavailable.",
                "Hindi available ang koneksyon sa API."
            ));

        }

        const response = await api.request(
            "/api/settings" + path,
            {
                method,
                requireSession: true,
                ...(body === undefined
                    ? {}
                    : { body: JSON.stringify(body) })
            }
        );

        let result;

        try {

            result = await response.json();

        } catch {

            throw new Error(tr(
                "The server returned an invalid response.",
                "Hindi wastong tugon mula sa server."
            ));

        }

        if (!response.ok || !result.success) {

            const error = new Error(
                translate(result.message) ||
                result.message ||
                tr(
                    "Unable to complete the request.",
                    "Hindi nakumpleto ang kahilingan."
                )
            );
            error.code = result.code;
            throw error;

        }

        return result;

    }


    const preferences = () => ({

        language: getLanguage(),
        reportStatus: account.reportStatus,
        messages: account.messages,
        sms: account.sms

    });


    // =========================================
    // LOAD ACCOUNT SETTINGS
    // =========================================

    let loadingAccount = false;

    async function load() {
        if (loadingAccount) return;
        loadingAccount = true;
        const status = $("settings-error");
        const retry = $("settings-retry");
        status.hidden = true;
        retry.hidden = true;

        try {
            await api.withLoading(async () => {
                account = (await request()).profile;
                setLanguage(account.language);
                renderList();
                $("settings-list").hidden = false;
                const url = new URL(location.href);
                if (url.searchParams.get("edit") === "email") {
                    url.searchParams.delete("edit");
                    history.replaceState(null, "", url);
                    open("email");
                }
            }, "Loading settings...");
        } catch (error) {
            status.textContent = error.message;
            status.hidden = false;
            retry.textContent = tr("Try again", "Subukan muli");
            retry.hidden = false;
        } finally {
            loadingAccount = false;
        }
    }


    // =========================================
    // PAGE NAVIGATION
    // =========================================

    function resetForm() {

        $("settings-form").reset();
        $("edit-fields").replaceChildren();
        $("edit-message").textContent = "";

    }

    function home() {

        active = "";
        otpState = null;

        resetForm();

        $("settings-edit").hidden = true;
        $("settings-home").hidden = false;

        renderList();

        window.scrollTo(0, 0);

    }

    function screen(title, description, button) {

        resetForm();

        $("edit-title").textContent = title;

        $("edit-description").textContent =
            description;

        $("edit-submit").textContent = button;

        $("settings-home").hidden = true;
        $("settings-edit").hidden = false;

        document.querySelector(".settings-panel-scroll").scrollTop = 0;

        $("edit-back").setAttribute(
            "aria-label",
            tr("Go back", "Bumalik")
        );

        window.scrollTo(0, 0);

    }


    // =========================================
    // CREATE REUSABLE INPUT FIELDS
    // =========================================

    function field(id, label, options = {}) {

        const div = document.createElement("div");
        div.className = "field";

        const labelElement =
            document.createElement("label");

        labelElement.htmlFor = id;
        labelElement.textContent = label;

        div.append(labelElement);

        const input = document.createElement(
            options.choices ? "select" : "input"
        );

        input.id = id;
        input.name = id;
        input.className = "full-input";

        if (options.choices) {

            for (const value of options.choices) {

                const option =
                    document.createElement("option");

                option.value = value;
                option.textContent = value;

                input.append(option);

            }

        } else {

            input.type = options.type || "text";

            input.placeholder =
                options.placeholder || label;

            if (options.max) {
                input.maxLength = options.max;
            }

            if (options.autocomplete) {

                input.autocomplete =
                    options.autocomplete;

            }

            if (options.numeric || options.numericKeyboard) input.inputMode = "numeric";

            if (options.numeric) {

                input.addEventListener("input", () => {

                    input.value = input.value
                        .replace(/\D/g, "")
                        .slice(0, options.max);

                });

            }

            if (options.readonly) {
                input.readOnly = true;
            }

            if (input.type === "date") {

                input.min = "1900-01-01";

                input.max =
                    new Date().toISOString().slice(0, 10);

            }

        }

        input.value = options.value ?? "";


        // Passcode eye icon

        if (options.type === "password") {

            const wrapper =
                document.createElement("div");

            wrapper.className =
                "passcode-input-wrapper";

            input.className = "";

            wrapper.append(input);

            const button =
                document.createElement("button");

            button.type = "button";
            button.className = "passcode-toggle";
            button.innerHTML = eye;

            button.setAttribute(
                "aria-pressed",
                "false"
            );

            button.setAttribute(
                "aria-label",
                tr("Show passcode", "Ipakita ang passcode")
            );

            button.addEventListener("click", () => {

                const visible =
                    input.type === "password";

                input.type =
                    visible ? "text" : "password";

                button.setAttribute(
                    "aria-pressed",
                    String(visible)
                );

                button.setAttribute(
                    "aria-label",
                    visible
                        ? tr("Hide passcode", "Itago ang passcode")
                        : tr("Show passcode", "Ipakita ang passcode")
                );

            });

            wrapper.append(button);

            div.append(wrapper);

        } else {

            div.append(input);

        }

        $("edit-fields").append(div);

        return input;

    }


    const current = () => field(

        "currentPasscode",

        tr("Current passcode", "Kasalukuyang passcode"),

        {
            type: "password",
            numeric: true,
            max: 6,
            autocomplete: "current-password"
        }

    );

    const save = () =>
        tr("Save Changes", "I-save ang mga Pagbabago");


    // =========================================
    // SETTINGS SUBPAGES
    // =========================================

    function open(key) {

        if (key === "delete") {
            confirmDelete();
            return;
        }

        if ([
            "privacy",
            "terms",
            "permissions",
            "faq",
            "guide",
            "about",
            "version"
        ].includes(key)) {

            showInfo(key);
            return;

        }

        active = key;
        otpState = null;


        // PERSONAL INFORMATION

        if (key === "personal") {

            screen(
                tr("Personal Information", "Personal na Impormasyon"),
                tr(
                    "Update your registered personal information.",
                    "I-update ang nakarehistrong personal na impormasyon."
                ),
                save()
            );

            field(
                "firstName",
                tr("First name", "Pangalan"),
                {
                    value: account.firstName,
                    max: 150,
                    autocomplete: "given-name"
                }
            );

            field(
                "lastName",
                tr("Last name", "Apelyido"),
                {
                    value: account.lastName,
                    max: 150,
                    autocomplete: "family-name"
                }
            );

            field(
                "birthday",
                tr("Birthday", "Kaarawan"),
                {
                    type: "date",
                    value: account.birthday
                }
            );

            current();


        // REGISTERED ADDRESS

        } else if (key === "address") {

            screen(
                tr("Registered Address", "Nakarehistrong Address"),
                tr(
                    "Update your street address within Phase III, Barangay Yakal, Silang, Cavite.",
                    "I-update ang address sa Phase III, Barangay Yakal, Silang, Cavite."
                ),
                save()
            );

            field(
                "barangay",
                "Barangay",
                {
                    value: "Yakal",
                    readonly: true
                }
            );

            field(
                "phase",
                "Phase",
                {
                    choices: ["Phase III"],
                    value: "Phase III"
                }
            );

            const homeAddress = /^Block (\d{1,12}) Lot (\d{1,12})$/.exec(account.streetNumber || "");
            if (homeAddress) {
                field("blockNumber", tr("Block Number", "Numero ng Block"), { value: homeAddress[1], numericKeyboard: true });
                field("lotNumber", tr("Lot Number", "Numero ng Lote"), { value: homeAddress[2], numericKeyboard: true });
            } else {
                field("streetNumber", tr("Street address", "Address ng kalsada"), {
                    value: account.streetNumber, max: 150, autocomplete: "street-address"
                });
            }

            current();


        // CHANGE PASSCODE

        } else if (key === "passcode") {

            screen(
                tr("Change Passcode", "Palitan ang Passcode"),
                tr(
                    "Enter your current passcode and create a new 6-digit passcode.",
                    "Ilagay ang kasalukuyang passcode at gumawa ng bagong 6-digit na passcode."
                ),
                save()
            );

            current();

            field(
                "newPasscode",
                tr("Enter new passcode", "Ilagay ang bagong passcode"),
                {
                    type: "password",
                    numeric: true,
                    max: 6,
                    autocomplete: "new-password"
                }
            );

            field(
                "confirmPasscode",
                tr("Confirm new passcode", "Kumpirmahin ang bagong passcode"),
                {
                    type: "password",
                    numeric: true,
                    max: 6,
                    autocomplete: "new-password"
                }
            );


        // CHANGE MOBILE NUMBER OR RECOVERY EMAIL

        } else if (key === "mobile" || key === "email") {

            const mobile = key === "mobile";

            screen(

                mobile
                    ? tr("Change Mobile Number", "Palitan ang Numero ng Mobile")
                    : tr("Change Recovery Email", "Palitan ang Recovery Email"),

                mobile
                    ? tr(
                        "Verify your new mobile number using SMS.",
                        "I-verify ang bagong numero gamit ang SMS."
                    )
                    : tr(
                        "Verify your new recovery email using an email code.",
                        "I-verify ang bagong recovery email gamit ang code sa email."
                    ),

                tr(
                    "Send Verification Code",
                    "Ipadala ang Verification Code"
                )

            );

            field(

                "old-contact",

                mobile
                    ? tr("Registered mobile number", "Nakarehistrong numero")
                    : tr("Registered recovery email", "Nakarehistrong recovery email"),

                {
                    value: (
                        mobile
                            ? account.mobileNumber
                            : account.recoveryEmail
                    ) || tr("Not set", "Hindi pa nakatakda"),

                    readonly: true
                }

            );

            field(

                "destination",

                mobile
                    ? tr("Enter new mobile number", "Ilagay ang bagong numero")
                    : tr("Enter new recovery email", "Ilagay ang bagong recovery email"),

                mobile
                    ? {
                        type: "tel",
                        numericKeyboard: true,
                        autocomplete: "tel"
                    }
                    : {
                        type: "email",
                        max: 254,
                        autocomplete: "email"
                    }

            );

            current();


        // LANGUAGE

        } else if (key === "language") {

            screen(
                tr("Language", "Wika"),
                tr(
                    "Choose your preferred language.",
                    "Piliin ang gusto mong wika."
                ),
                save()
            );

            const container =
                document.createElement("div");

            container.className = "language-choices";

            for (const [value, label] of [
                ["en", "English"],
                ["tl", "Filipino"]
            ]) {

                const choice =
                    document.createElement("label");

                choice.className = "language-choice";

                const radio =
                    document.createElement("input");

                radio.type = "radio";
                radio.name = "language";
                radio.value = value;
                radio.checked = value === getLanguage();

                choice.append(
                    radio,
                    document.createTextNode(label)
                );

                container.append(choice);

            }

            $("edit-fields").append(container);

        }

    }


    function value(id) {
        return $(id)?.value.trim() || "";
    }

    function errorMessage(message) {
        $("edit-message").textContent = message;
    }


    // =========================================
    // OTP VERIFICATION PAGE
    // =========================================

    function otpScreen(
        kind,
        contact,
        passcode,
        challengeId
    ) {

        otpState = {
            kind,
            contact,
            passcode,
            challengeId
        };

        active = "otp";

        screen(

            tr(
                "Verify Your Identity",
                "I-verify ang Iyong Pagkakakilanlan"
            ),

            tr(
                "Enter the 6-digit verification code sent to ",
                "Ilagay ang 6-digit na verification code na ipinadala sa "
            ) + contact + ".",

            tr("Verify Code", "I-verify ang Code")

        );

        const boxes = document.createElement("div");
        boxes.className = "otp-boxes";

        const digits = Array.from(

            { length: 6 },

            (_, i) => {

                const input =
                    document.createElement("input");

                input.type = "text";
                input.inputMode = "numeric";
                input.maxLength = 6;
                input.className = "otp-digit";

                input.setAttribute(
                    "aria-label",
                    "Digit " + (i + 1)
                );

                input.autocomplete =
                    i === 0 ? "one-time-code" : "off";

                boxes.append(input);

                return input;

            }

        );


        // Distribute pasted codes across six boxes.

        const distribute = (start, text) => {

            const characters = text
                .replace(/\D/g, "")
                .slice(0, 6 - start)
                .split("");

            characters.forEach((character, j) => {

                digits[start + j].value = character;

            });

            if (characters.length) {

                digits[
                    Math.min(start + characters.length, 5)
                ].focus();

            }

        };

        digits.forEach((input, i) => {

            input.addEventListener("input", () => {

                const text = input.value;

                input.value = "";

                distribute(i, text);

            });

            input.addEventListener("keydown", event => {

                if (
                    event.key === "Backspace" &&
                    !input.value &&
                    i > 0
                ) {
                    digits[i - 1].focus();
                }

            });

            input.addEventListener("paste", event => {

                event.preventDefault();

                distribute(
                    i,
                    event.clipboardData.getData("text")
                );

            });

        });

        $("edit-fields").append(boxes);


        // Resend verification code

        const resend = document.createElement("div");

        resend.className = "otp-instructions";

        resend.textContent = tr(
            "Didn't receive the code?",
            "Hindi natanggap ang code?"
        );

        const button = document.createElement("button");

        button.type = "button";
        button.className = "otp-resend";

        button.textContent =
            tr("Resend Code", "Ipadala Muli ang Code");

        button.addEventListener("click", async () => {

            if (busy) return;

            busy = true;

            button.disabled = true;
            $("edit-back").disabled = true;
            $("edit-submit").disabled = true;

            try {

                const result = await request(

                    "/send-otp",

                    "POST",

                    {
                        kind,
                        destination: contact,
                        currentPasscode: otpState.passcode
                    }

                );

                otpState.challengeId =
                    result.challengeId;

                digits.forEach(input => input.value = "");

                errorMessage(tr(
                    "A new code was sent.",
                    "Naipadala ang bagong code."
                ));

            } catch (error) {

                errorMessage(error.message);

            } finally {

                busy = false;

                button.disabled = false;
                $("edit-back").disabled = false;
                $("edit-submit").disabled = false;

            }

        });

        resend.append(
            document.createElement("br"),
            button
        );

        $("edit-fields").append(resend);

    }


    // =========================================
    // SAVE CHANGES / SUBMIT FORM
    // =========================================

    $("settings-form").addEventListener(
        "submit",
        async event => {

            event.preventDefault();

            if (busy) return;

            busy = true;

            $("edit-submit").disabled = true;
            $("edit-back").disabled = true;

            errorMessage("");

            try {

                let result;
                const rules = window.SagipValidation;
                const fields = active === "personal" ? ["firstName", "lastName"] :
                    active === "address" && $("blockNumber") ? ["blockNumber", "lotNumber"] :
                    ["mobile", "email"].includes(active) ? ["destination"] : [];
                for (const id of fields) {
                    const input = $(id);
                    const code = id === "blockNumber" ? (!rules.isAddressNumber(input.value) && "INVALID_BLOCK") :
                        id === "lotNumber" ? (!rules.isAddressNumber(input.value) && "INVALID_LOT") :
                        id === "destination" ? (active === "mobile" ? !rules.isMobile(input.value) && "INVALID_MOBILE" :
                            !rules.isEmail(input.value) && "INVALID_EMAIL") :
                            !rules.isName(input.value) && "INVALID_NAME";
                    if (code) {
                        const [title, message] = rules.errors[code];
                        notice(translate(message), false, title);
                        $("settings-alert").addEventListener("close", () => input.focus(), { once: true });
                        return;
                    }
                }

                if (active === "personal") {

                    result = await request(
                        "/personal",
                        "PATCH",
                        {
                            firstName: value("firstName"),
                            lastName: value("lastName"),
                            birthday: value("birthday"),
                            currentPasscode: value("currentPasscode")
                        }
                    );

                } else if (active === "address") {

                    result = await request(
                        "/address",
                        "PATCH",
                        {
                            barangay: value("barangay"),
                            phase: value("phase"),
                            ...($("blockNumber") ? {
                                blockNumber: value("blockNumber"), lotNumber: value("lotNumber")
                            } : { streetNumber: value("streetNumber") }),
                            currentPasscode: value("currentPasscode")
                        }
                    );

                } else if (active === "passcode") {

                    result = await request(
                        "/passcode",
                        "PATCH",
                        {
                            currentPasscode: value("currentPasscode"),
                            newPasscode: value("newPasscode"),
                            confirmPasscode: value("confirmPasscode")
                        }
                    );

                } else if (
                    active === "mobile" ||
                    active === "email"
                ) {

                    const kind = active;
                    const contact = value("destination");
                    const passcode = value("currentPasscode");

                    const sent = await request(
                        "/send-otp",
                        "POST",
                        {
                            kind,
                            destination: contact,
                            currentPasscode: passcode
                        }
                    );

                    otpScreen(
                        kind,
                        contact,
                        passcode,
                        sent.challengeId
                    );

                    return;

                } else if (active === "otp") {

                    const otp = [
                        ...document.querySelectorAll(".otp-digit")
                    ].map(input => input.value).join("");

                    result = await request(
                        "/verify-otp",
                        "POST",
                        {
                            kind: otpState.kind,
                            challengeId: otpState.challengeId,
                            otp
                        }
                    );

                } else if (active === "language") {

                    const selected =
                        document.querySelector(
                            'input[name="language"]:checked'
                        ).value;

                    result = await request(
                        "/preferences",
                        "PATCH",
                        {
                            ...preferences(),
                            language: selected
                        }
                    );

                    setLanguage(result.profile.language);

                } else {

                    return;

                }

                if (result.profile) {
                    account = result.profile;
                }

                home();

                notice(
                    tr(
                        "Your changes have been saved.",
                        "Na-save na ang iyong mga pagbabago."
                    ),
                    true
                );

            } catch (error) {

                const validation = window.SagipValidation.errors[error.code];
                notice(error.message, false, validation?.[0] || "Update Failed");

            } finally {

                busy = false;

                $("edit-submit").disabled = false;
                $("edit-back").disabled = false;

            }

        }
    );


    // Back arrow

    $("edit-back").addEventListener("click", () => {

        if (busy) return;

        if (active === "otp") {

            const kind = otpState.kind;

            open(kind);

        } else {

            home();

        }

    });


    // =========================================
    // NOTICE MODAL
    // =========================================

    function notice(message, success = false, title) {

        deleting = false;

        $("delete-form").hidden = true;
        $("alert-cancel").hidden = true;

        $("alert-icon").textContent =
            success ? "✓" : "!";

        $("alert-icon").style.color =
            success ? "#36870f" : "";

        $("alert-icon").style.background =
            success ? "#e7f6df" : "";

        $("app-alert-title").textContent =
            success
                ? tr("Success", "Tagumpay")
                : translate(title || "Update Failed");

        $("app-alert-message").textContent = message;

        $("app-alert-ok").textContent = "OK";

        if (!$("settings-alert").open) {

            $("settings-alert").showModal();

        }

    }


    // =========================================
    // DELETE ACCOUNT CONFIRMATION
    // =========================================

    function confirmDelete() {

        deleting = true;

        $("delete-form").hidden = false;
        $("delete-form").reset();

        $("delete-error").textContent = "";
        $("alert-cancel").hidden = false;

        $("alert-icon").textContent = "!";
        $("alert-icon").style.color = "";
        $("alert-icon").style.background = "";

        $("app-alert-title").textContent =
            tr("Delete Account?", "Burahin ang Account?");

        $("app-alert-message").textContent = tr(

            "This permanently deletes your login account and signs you out. Submitted complaints and conversations remain in the barangay's records. This cannot be undone.",

            "Permanenteng mabubura ang iyong login account at masa-sign out ka. Mananatili ang mga naisumiteng reklamo at pag-uusap sa mga rekord ng barangay. Hindi ito mababawi."

        );

        $("delete-label").textContent =
            tr("Current passcode", "Kasalukuyang passcode");

        $("delete-check-text").textContent = tr(

            "I understand and want to permanently delete my account.",

            "Nauunawaan ko at nais kong permanenteng burahin ang aking account."

        );

        $("alert-cancel").textContent =
            tr("Cancel", "Kanselahin");

        $("app-alert-ok").textContent =
            tr("Delete Account", "Burahin ang Account");

        $("settings-alert").showModal();

    }

    $("delete-passcode").addEventListener(
        "input",
        event => {

            event.target.value = event.target.value
                .replace(/\D/g, "")
                .slice(0, 6);

        }
    );

    $("delete-form").addEventListener(
        "submit",
        event => {

            event.preventDefault();

            $("app-alert-ok").click();

        }
    );

    $("alert-cancel").addEventListener("click", () => {

        if (!busy) {

            $("settings-alert").close();

        }

    });

    $("settings-alert").addEventListener(
        "cancel",
        event => {

            if (busy) event.preventDefault();

        }
    );

    $("settings-alert").addEventListener("close", () => {

        $("delete-form").reset();

        deleting = false;

    });

    $("app-alert-ok").addEventListener(
        "click",
        async () => {

            if (!deleting) {

                $("settings-alert").close();

                return;

            }

            if (busy) return;

            if (!$("delete-confirm").checked) {

                $("delete-error").textContent = tr(
                    "Please confirm that you understand.",
                    "Kumpirmahing nauunawaan mo ito."
                );

                return;

            }

            busy = true;

            $("app-alert-ok").disabled = true;
            $("alert-cancel").disabled = true;

            try {

                await request(
                    "/account",
                    "DELETE",
                    {
                        confirm: true,
                        currentPasscode: value("delete-passcode")
                    }
                );

                sessionStorage.clear();

                window.location.replace("login.html");

            } catch (error) {

                $("delete-error").textContent =
                    error.message;

            } finally {

                busy = false;

                $("app-alert-ok").disabled = false;
                $("alert-cancel").disabled = false;

            }

        }
    );


    // =========================================
    // PRIVACY AND HELP CONTENTS
    // =========================================

    const information = () => ({

        privacy: [

            tr("PRIVACY POLICY", "PATAKARAN SA PRIVACY"),

            [

                [
                    tr("INFORMATION WE COLLECT", "IMPORMASYONG KINOKOLEKTA"),

                    tr(
                        "SAGIP LOKAL stores your name, birthday, address, mobile number, verified recovery email, complaint records, messages and attachments provided through the app. Passcodes are stored as secure hashes, not readable text.",

                        "Iniimbak ng SAGIP LOKAL ang iyong pangalan, kaarawan, address, numero ng mobile, beripikadong recovery email, mga rekord ng reklamo, mensahe at attachment. Naka-hash ang passcode at hindi iniimbak bilang nababasang teksto."
                    )
                ],

                [
                    tr("HOW INFORMATION IS USED", "PAGGAMIT NG IMPORMASYON"),

                    tr(
                        "Your information supports account verification, communication with authorized barangay personnel, complaint handling and report follow-up. SMS and email providers process verification and update delivery.",

                        "Ginagamit ang impormasyon sa pag-verify ng account, pakikipag-ugnayan sa awtorisadong kawani, pagproseso ng reklamo at follow-up. Pinoproseso ng SMS at email provider ang pagpapadala ng mga code at update."
                    )
                ],

                [
                    tr("ACCOUNT AND RECORDS", "ACCOUNT AT MGA REKORD"),

                    tr(
                        "You can update your personal details in Settings. Deleting the account removes your login record; submitted reports and conversations remain as barangay records. Avoid including unnecessary personal information in complaints.",

                        "Maaaring i-update ang detalye sa Settings. Ang pagbura ng account ay nag-aalis ng login record; mananatili ang naisumiteng mga ulat at pag-uusap bilang rekord ng barangay. Iwasang isama ang hindi kailangang personal na impormasyon."
                    )
                ]

            ]

        ],


        terms: [
            tr("TERMS AND CONDITIONS", "MGA TUNTUNIN AT KONDISYON"),
            window.SagipTerms.sections.map(([heading, translatedHeading, body, translatedBody]) => [
                tr(heading, translatedHeading), tr(body, translatedBody)
            ])
        ],

        permissions: [

            tr(
                "DATA PRIVACY AND PERMISSIONS",
                "PRIVACY NG DATA AT MGA PAHINTULOT"
            ),

            [

                [
                    tr("LOCATION INFORMATION", "IMPORMASYON SA LOKASYON"),

                    tr(
                        "Your registered street address helps identify the area served by the barangay. You enter it yourself; this Settings page does not request GPS access.",

                        "Tumutulong ang nakarehistrong address na matukoy ang lugar na sakop ng barangay. Ikaw ang naglalagay nito; hindi humihingi ng GPS access ang Settings page."
                    )
                ],

                [
                    tr("MEDIA AND FILES", "MEDIA AT MGA FILE"),

                    tr(
                        "If you choose to attach evidence to a complaint, only attach relevant files that you are allowed to share. Avoid unnecessary sensitive information.",

                        "Kung mag-a-attach ng ebidensya sa reklamo, pumili lamang ng kaugnay na file na pinahihintulutan kang ibahagi. Iwasan ang hindi kailangang sensitibong impormasyon."
                    )
                ],

                [
                    tr("NOTIFICATIONS", "MGA ABISO"),

                    tr(
                        "Choose which report and message updates appear in the notification list and whether to receive optional SMS updates. Verification messages are separate and remain necessary for security.",

                        "Piliin ang mga update sa ulat at mensahe na lalabas sa listahan ng abiso at kung nais tumanggap ng SMS update. Hiwalay ang verification messages at kailangan pa rin para sa seguridad."
                    )
                ]

            ]

        ],


        faq: [

            tr("FREQUENTLY ASKED QUESTIONS", "MGA MADALAS ITANONG"),

            [

                [
                    tr("HOW DO I TRACK A REPORT?", "PAANO SUBAYBAYAN ANG ULAT?"),

                    tr(
                        "Open Reports and choose the reference number to view the receipt and status. Open Complaints to view the conversation.",

                        "Buksan ang Reports at piliin ang reference number para makita ang resibo at katayuan. Buksan ang Complaints para makita ang pag-uusap."
                    )
                ],

                [
                    tr("WHAT IF I FORGET MY PASSCODE?", "PAANO KUNG MAKALIMUTAN ANG PASSCODE?"),

                    tr(
                        "Use Forgot passcode on the login page and verify through your registered mobile number or recovery email.",

                        "Gamitin ang Forgot passcode sa login page at mag-verify gamit ang nakarehistrong numero o recovery email."
                    )
                ],

                [
                    tr("CAN I UPDATE MY ACCOUNT?", "MAAARI BANG I-UPDATE ANG ACCOUNT?"),

                    tr(
                        "Yes. Use Account and Security in Settings. Contact changes require verification.",

                        "Oo. Gamitin ang Account at Seguridad sa Settings. Kailangan ng verification sa pagbabago ng contact."
                    )
                ]

            ]

        ],


        guide: [

            tr("HOW TO SUBMIT A COMPLAINT", "PAANO MAGSUMITE NG REKLAMO"),

            [

                [
                    tr("1. CREATE A COMPLAINT", "1. GUMAWA NG REKLAMO"),

                    tr(
                        "Open Complaints and tap Create a Complaint.",

                        "Buksan ang Complaints at pindutin ang Create a Complaint."
                    )
                ],

                [
                    tr("2. COMPLETE THE DETAILS", "2. KUMPLETUHIN ANG DETALYE"),

                    tr(
                        "Select the report category, provide the description, street address and any relevant evidence if the upload field is available.",

                        "Piliin ang kategorya, ilagay ang paglalarawan, address at kaugnay na ebidensya kung available ang upload field."
                    )
                ],

                [
                    tr("3. REVIEW AND SUBMIT", "3. SURIIN AT ISUMITE"),

                    tr(
                        "Review your details, tap Submit, and keep the reference number. Check Reports or Complaints for updates.",

                        "Suriin ang detalye, pindutin ang Submit, at itago ang reference number. Tingnan ang Reports o Complaints para sa mga update."
                    )
                ]

            ]

        ],


        about: [

            tr("ABOUT SAGIP LOKAL", "TUNGKOL SA SAGIP LOKAL"),

            [

                [
                    tr("MISSION", "MISYON"),
                    tr(
                        "To provide Barangay Yakal residents and officials with an accessible, reliable, and transparent digital reporting channel that eliminates lost records, deters prank submissions, and accelerates local emergency response.",
                        "Magbigay sa mga residente at opisyal ng Barangay Yakal ng madaling ma-access, maaasahan, at transparent na digital na sistema ng pag-uulat na pumipigil sa pagkawala ng mga rekord at pagsusumite ng mga huwad na ulat, at nagpapabilis sa lokal na pagtugon sa mga emerhensiya."
                    )
                ],
                
                [
                    tr("VISION", "BISYON"),
                    tr(
                        "A safer, digitally connected Barangay Yakal where every community concern and emergency report is heard, properly documented with clear status updates, and acted upon promptly without bureaucratic delays.",
                        "Isang mas ligtas at digital na konektadong Barangay Yakal kung saan ang bawat suliranin ng komunidad at ulat ng emerhensiya ay pinakikinggan, maayos na dokumentado, may malinaw na mga update sa katayuan, at agad na tinutugunan nang walang hindi kinakailangang pagkaantala."
                    )
                ],

                [
                    tr("OBJECTIVE", "LAYUNIN"),

                    tr(
                        "Organize complaints, support follow-up and improve communication between residents and barangay authorities.",

                        "Ayusin ang mga reklamo, suportahan ang follow-up at pagbutihin ang komunikasyon sa mga awtoridad ng barangay."
                    )
                ]

            ]

        ],


        version: [

            tr("APPLICATION VERSION", "BERSYON NG APPLICATION"),

            [

                [
                    tr("CURRENT VERSION", "KASALUKUYANG BERSYON"),

                    "SAGIP LOKAL 1.0.0"
                ]

            ]

        ]

    });


    // =========================================
    // OPEN INFORMATION POP-UP
    // =========================================

    function showInfo(key) {

        const [title, sections] =
            information()[key];

        $("info-label").textContent = title;

        $("info-content").replaceChildren();

        for (const [heading, body] of sections) {

            const section =
                document.createElement("section");

            section.className = "info-item";

            const h = document.createElement("h3");
            const p = document.createElement("p");

            h.textContent = heading;
            p.textContent = body;

            section.append(h, p);

            $("info-content").append(section);

        }

        $("info-close").textContent =
            tr("Understood", "Nauunawaan");

        $("settings-info").showModal();

        $("info-content").scrollTop = 0;

    }


    // =========================================
    // INITIALIZE SETTINGS
    // =========================================

    $("info-close").addEventListener("click", () => {

        $("settings-info").close();

    });

    $("settings-retry").addEventListener(
        "click",
        load
    );

    load();

})();
