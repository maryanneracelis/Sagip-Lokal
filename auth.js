
console.log("Sagip Lokal script loaded!");

// Registration data kept temporarily while the user completes registration.
let registeredFirstName = "";
let registeredLastName = "";
let registeredBirthday = "";
let registeredBarangay = "";
let registeredPhase = "";
let registeredStreetNumber = "";
let registeredMobileNumber = "";
let registeredPasscode = "";
let registeredEmailToken = "";
let registrationEmailAddress = "";
let registrationMobileDetails = "";
let registrationProof = "";
let acceptedTermsVersion = "";

document.addEventListener("DOMContentLoaded", function () {

// All application pages
const pages = {

    // Introduction pages
    title: document.getElementById("title-page"),
    language: document.getElementById("language-page"),
    info: document.getElementById("info-page"),
    getStarted: document.getElementById("get-started-page"),

    // Registration pages
    registerName: document.getElementById("register-name-page"),
    registerBirthday: document.getElementById("register-birthday-page"),
    registerBarangay: document.getElementById("register-barangay-page"),
    registerCreatePasscode: document.getElementById("create-passcode-page"),
    registerConfirmPasscode: document.getElementById("confirm-passcode-page"),
    registerMobile: document.getElementById("register-mobile-page"),
    registerOtp: document.getElementById("register-otp-page"),
    registerEmail: document.getElementById("register-email-page"),

    // Forgot passcode pages
    forgotPasscode: document.getElementById("forgot-passcode-page"),
    recoveryOtp: document.getElementById("recovery-otp-page"),
    resetPasscode: document.getElementById("reset-passcode-page"),

    // Login page
    login: document.getElementById("login-page")

};


  // Show one page and hide the others
  function showPage(pageName) {
    Object.values(pages).forEach(function (page) {
      if (page) page.classList.add("hidden");
    });

    const selectedPage = pages[pageName];

    if (selectedPage) {
      selectedPage.classList.remove("hidden");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      console.error("Page not found:", pageName);
    }
  }

// =========================================
// INITIAL PAGE ROUTING
// =========================================

const requestedView =
    new URLSearchParams(
        window.location.search
    ).get("view");

const directViews = [
    "forgot-passcode",
    "register",
    "get-started",
    "recovery-email"
];

if (!directViews.includes(requestedView)) {
    showPage("title");
    const minimumLoading = new Promise(resolve => setTimeout(resolve, 2000));
    const api = window.SagipApi;
    const retry = document.getElementById("startup-retry");
    let checkingSession = false;
    async function initialize() {
        if (checkingSession) return;
        checkingSession = true;
        retry.hidden = true;
        let destination = "getStarted";
        let connectionError;
        try {
            if (await api.getSession()) {
                const response = await api.request("/api/auth/me", { timeoutMs: 65000 });
                if (response.ok) destination = "complaints";
                else if ([401, 403].includes(response.status)) await api.clearSession();
                else connectionError = "SAGIP LOKAL is temporarily unavailable. Please try again.";
            }
        } catch (error) {
            connectionError = error instanceof api.ConnectionError
                ? error.message : "Unable to check your session. Please try again.";
        } finally {
            await minimumLoading;
            checkingSession = false;
        }
        if (connectionError) {
            retry.querySelector("p").textContent = connectionError;
            retry.hidden = false;
        } else if (destination === "complaints") {
            window.location.replace("index.html");
        } else {
            showPage("getStarted");
        }
    }
    retry.querySelector("button").addEventListener("click", initialize);
    window.addEventListener("online", () => {
        if (!retry.hidden) void initialize();
    });
    void initialize();
}

  const validation = window.SagipValidation;
  function registrationError(code, field) {
    const [title, message] = validation.errors[code];
    showAppAlert(message, title);
    document.getElementById("app-alert-modal")?.addEventListener("close", () => field?.focus(), { once: true });
  }

  // Helpers
  function setMessage(elementId, message) {
    const element = document.getElementById(elementId);
    if (element) element.textContent = message;
  }

  function onlyDigits(input, maxLength) {
    input.value = input.value.replace(/\D/g, "").slice(0, maxLength);
  }

  function togglePassword(inputId, buttonId) {
    const input = document.getElementById(inputId);
    const button = document.getElementById(buttonId);

    if (!input || !button) {
      console.warn("Passcode toggle not found:", inputId, buttonId);
      return;
    }

    function updateToggle() {
      const isVisible = input.type === "text";

      button.setAttribute(
        "aria-label",
        isVisible ? "Hide passcode" : "Show passcode"
      );

      button.setAttribute("aria-pressed", String(isVisible));
    }

    button.addEventListener("click", function () {
      input.type = input.type === "password" ? "text" : "password";
      updateToggle();
      input.focus();
    });

    updateToggle();
  }

  function connectPasscodeInput(inputId, messageId) {
    const input = document.getElementById(inputId);

    if (!input) return;

    input.addEventListener("input", function () {
      onlyDigits(input, 6);
      setMessage(messageId, "");
    });
  }

  const registrationLanguage = document.querySelector("#language-page .language-choices");
  registrationLanguage?.addEventListener("click", event => {
    const option = event.target.closest("input[name='registration-language']");
    if (!option || !acceptedTermsVersion || pages.language.classList.contains("hidden")) return;
    window.SagipLanguage.set(option.value);
    showPage("registerName");
  });

  // Back to language selection
  const backButton = document.getElementById("back-button");

  if (backButton) {
    backButton.addEventListener("click", function () {
      showPage("language");
    });
  }

  // Continue to Get Started
  const infoContinue = document.getElementById("info-continue");

  if (infoContinue) {
    infoContinue.addEventListener("click", function () {
      showPage("getStarted");
    });
  }

  // Open registration
  const registerButton = document.getElementById("register-button");
  const residentBarangayInput = document.getElementById("resident-barangay");
  
  // Keep the designated barangay fixed to Barangay Yakal.
  if (residentBarangayInput) {
    residentBarangayInput.replaceChildren();

    const option = document.createElement("option");
    option.value = "Yakal";
    option.textContent = "Barangay Yakal";
    option.selected = true;

    residentBarangayInput.append(option);
  }

  // Keep the designated phase fixed to Phase III.
  const residentPhaseInput = document.getElementById("resident-phase");

  if (residentPhaseInput) {
    residentPhaseInput.replaceChildren();

    const option = document.createElement("option");
    option.value = "Phase III";
    option.textContent = "Phase III";
    option.selected = true;

    residentPhaseInput.append(option);
  }


  // Animated custom dropdowns for Barangay and Phase
  function createAnimatedDropdown(selectId) {
    const select = document.getElementById(selectId);
    if (!select) return;

    const wrapper = select.closest(".select-wrapper");
    if (!wrapper) return;

    // Prevent duplicate custom dropdowns
    if (wrapper.querySelector(".custom-dropdown")) return;

    const dropdown = document.createElement("div");
    dropdown.className = "custom-dropdown";

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "custom-dropdown-trigger";
    trigger.setAttribute("aria-expanded", "false");

    const menu = document.createElement("div");
    menu.className = "custom-dropdown-menu";

    function updateLabel() {
      trigger.textContent =
        select.options[select.selectedIndex]?.textContent || "";
    }

    updateLabel();

    Array.from(select.options).forEach(function (option) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "custom-dropdown-option";
      item.textContent = option.textContent;

      item.addEventListener("click", function () {
        select.value = option.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        updateLabel();
        closeDropdown();
      });

      menu.appendChild(item);
    });

    function openDropdown() {
      dropdown.classList.add("open");
      trigger.setAttribute("aria-expanded", "true");
    }

    function closeDropdown() {
      dropdown.classList.remove("open");
      trigger.setAttribute("aria-expanded", "false");
    }

    trigger.addEventListener("click", function () {
      if (dropdown.classList.contains("open")) {
        closeDropdown();
      } else {
        openDropdown();
      }
    });

    document.addEventListener("click", function (event) {
      if (!dropdown.contains(event.target)) {
        closeDropdown();
      }
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        closeDropdown();
      }
    });

    dropdown.appendChild(trigger);
    dropdown.appendChild(menu);
    wrapper.appendChild(dropdown);

    // Keep the original select available to the registration JavaScript.
    select.classList.add("custom-select-hidden");
  }

  createAnimatedDropdown("resident-barangay");
  createAnimatedDropdown("resident-phase");


  if (registerButton) {
    const termsDialog = document.getElementById("registration-terms");
    const agreement = document.getElementById("registration-terms-agreement");
    const proceed = document.getElementById("registration-terms-continue");
    const termsContent = document.getElementById("registration-terms-content");
    registerButton.addEventListener("click", () => {
      if (termsDialog.open || pages.getStarted.classList.contains("hidden")) return;
      acceptedTermsVersion = "";
      termsDialog.returnValue = "";
      agreement.checked = false;
      proceed.disabled = true;
      const offset = window.SagipLanguage.get() === "tl" ? 1 : 0;
      const sections = window.SagipTerms.sections.map(section => {
        const heading = document.createElement("h3");
        const body = document.createElement("p");
        heading.textContent = section[offset];
        body.textContent = section[2 + offset];
        return [heading, body];
      });
      termsContent.dataset.noTranslate = "";
      termsContent.replaceChildren(...sections.flat());
      termsDialog.showModal();
      termsContent.scrollTop = 0;
    });
    agreement.addEventListener("change", () => { proceed.disabled = !agreement.checked; });
    termsDialog.addEventListener("close", () => {
      if (termsDialog.returnValue !== "agree" || !agreement.checked) return;
      acceptedTermsVersion = window.SagipTerms.version;
      for (const input of registrationLanguage.querySelectorAll("input")) input.checked = false;
      showPage("language");
    });
  }

  // Registration back arrows
  document.querySelectorAll(".back-arrow").forEach(function (button) {
    button.addEventListener("click", function () {
      const destination = button.dataset.back;

      if (destination === "cancelRegistration") {
        acceptedTermsVersion = "";
        showPage("getStarted");
      } else if (button.id === "register-email-back" &&
                 emailEnrollmentOrigin === "registration" &&
                 !enrollmentVerifyButton.classList.contains("hidden")) {
        resetEmailForm(enrollmentEmailInput.value);
      } else if (destination === "registerEmail") {
        showEnrollmentOtp(Boolean(registeredEmailToken));
        showPage("registerEmail");
      } else if (destination === "registerOtp") {
        showRegistrationMobileOtp();
      } else if (destination && pages[destination]) {
        showPage(destination);
      }
    });
  });

  // Step 1: Name
  const nameNext = document.getElementById("name-next");
  const firstNameInput = document.getElementById("first-name");
  const lastNameInput = document.getElementById("last-name");

  if (nameNext && firstNameInput && lastNameInput) {
    nameNext.addEventListener("click", function () {
      const firstName = firstNameInput.value.trim();
      const lastName = lastNameInput.value.trim();

      if (!validation.isName(firstName)) return registrationError("INVALID_NAME", firstNameInput);
      if (!validation.isName(lastName)) return registrationError("INVALID_NAME", lastNameInput);

      registeredFirstName = firstName;
      registeredLastName = lastName;

      showPage("registerBirthday");
    });
  }

  // Login page -> Register
  const loginRegisterButton =
    document.getElementById("login-register-button");

  if (loginRegisterButton) {
    loginRegisterButton.addEventListener("click", function () {
      showPage("getStarted");
    });
  }


  // Step 2: Birthday
  const birthdayInput = document.getElementById("birthday");
  const birthdayNext = document.getElementById("birthday-next");
  const birthdayPicker = document.getElementById("birthday-picker");
  const birthdayCalendarButton = document.getElementById(
    "birthday-calendar-button"
  );

  // Open the calendar when its icon is clicked
  if (birthdayCalendarButton && birthdayPicker) {
    birthdayPicker.min = "1900-01-01";
    birthdayPicker.max = window.SagipBirthday.latestEligibleBirthday();
    birthdayCalendarButton.addEventListener("click", function () {
      birthdayPicker.max = window.SagipBirthday.latestEligibleBirthday();
      try {
        if (typeof birthdayPicker.showPicker === "function") {
          birthdayPicker.showPicker();
        } else {
          birthdayPicker.click();
        }
      } catch (error) {
        birthdayPicker.click();
      }
    });
  }

  // Display selected calendar date as MM/DD/YYYY
  if (birthdayPicker && birthdayInput) {
    birthdayPicker.addEventListener("change", function () {
      if (!birthdayPicker.value) return;

      const [year, month, day] = birthdayPicker.value.split("-");
      birthdayInput.value = `${month}/${day}/${year}`;
    });
  }

  // Validate birthday
  if (birthdayNext && birthdayInput) {
    birthdayNext.addEventListener("click", function () {
      const birthday = birthdayInput.value.trim();

      if (!birthday) {
        alert("Please enter your birthdate.");
        birthdayInput.focus();
        return;
      }

      // Convert to YYYY-MM-DD for consistent database storage
      const [month, day, year] = birthday.split("/");
      const isoBirthday = `${year}-${month}-${day}`;
      const status = window.SagipBirthday.validateBirthday(isoBirthday);
      if (status !== "eligible") {
        birthdayInput.focus();
        if (status === "underage") {
          showAppAlert("You must be at least 18 years old to create a SAGIP LOKAL account.", "Age Requirement");
        } else {
          showAppAlert("Please enter a valid birthdate.", "Invalid Birthdate");
        }
        return;
      }
      registeredBirthday = isoBirthday;

      showPage("registerBarangay");
    });
  }


    // Swipe to move only the white Location panel
    const locationPage = document.getElementById("register-barangay-page");
    const locationPanel = locationPage?.querySelector(".register-panel");

    if (locationPage && locationPanel) {
        let startY = 0;
        let currentY = 0;
        let panelY = 0;
        let isDragging = false;

        const maxUp = 80;

        locationPanel.addEventListener("touchstart", function (event) {
            startY = event.touches[0].clientY;
            currentY = panelY;
            isDragging = true;
        }, { passive: true });

        locationPanel.addEventListener("touchmove", function (event) {
            if (!isDragging) return;

            const difference = event.touches[0].clientY - startY;

            panelY = Math.max(-maxUp, Math.min(0, currentY + difference));

            locationPanel.style.transform = `translateY(${panelY}px)`;
        }, { passive: true });

        locationPanel.addEventListener("touchend", function () {
            isDragging = false;
        });
    }
  

  // Step 3: Barangay / Location
  const barangayInput = document.getElementById("resident-barangay");
  const phaseInput = document.getElementById("resident-phase");
  const blockNumberInput = document.getElementById("resident-block-number");
  const lotNumberInput = document.getElementById("resident-lot-number");
  const barangayNext = document.getElementById("barangay-next");

  if (barangayNext && barangayInput && phaseInput && blockNumberInput && lotNumberInput) {
    barangayNext.addEventListener("click", function () {
      const barangay = barangayInput.value.trim();
      const phase = phaseInput.value.trim();
      const block = blockNumberInput.value.trim();
      const lot = lotNumberInput.value.trim();

      if (!validation.isAddressNumber(blockNumberInput.value)) return registrationError("INVALID_BLOCK", blockNumberInput);
      if (!validation.isAddressNumber(lotNumberInput.value)) return registrationError("INVALID_LOT", lotNumberInput);
      if (!barangay || !phase) return registrationError("OUT_OF_SCOPE", barangayInput);

      registeredBarangay = barangay;
      registeredPhase = phase;
      registeredStreetNumber = `Block ${block} Lot ${lot}`;

      openEmailEnrollment(
        emailEnrollmentOrigin === "registration" ? emailEnrollmentToken : registeredEmailToken,
        "registration"
      );
    });
  } else {
    console.warn(
      "Location registration elements are missing. Check the location page IDs."
    );
  }

  function setupRegistrationPasscode(groupId, toggleId) {
    const boxes = Array.from(document.querySelectorAll("#" + groupId + " input"));
    const toggle = document.getElementById(toggleId);
    let activeBox = boxes[0];

    function setVisible(visible) {
      boxes.forEach(box => { box.type = visible ? "text" : "password"; });
      toggle.setAttribute("aria-pressed", String(visible));
      toggle.setAttribute("aria-label", visible ? "Hide passcode" : "Show passcode");
    }

    function fillCode(value) {
      boxes.forEach((box, index) => { box.value = value[index]; });
      boxes.at(-1).focus();
    }

    boxes.forEach((box, index) => {
      box.addEventListener("focus", () => {
        activeBox = box;
        box.select();
      });
      box.addEventListener("beforeinput", event => {
        if (event.data && !/^[0-9]+$/.test(event.data)) event.preventDefault();
      });
      box.addEventListener("input", () => {
        if (/^[0-9]{6}$/.test(box.value)) {
          fillCode(box.value);
          return;
        }
        if (!/^[0-9]$/.test(box.value)) {
          box.value = "";
          return;
        }
        boxes[index + 1]?.focus();
      });
      box.addEventListener("keydown", event => {
        if (event.key === "Backspace" && !box.value && index > 0) {
          event.preventDefault();
          boxes[index - 1].focus();
        }
      });
      box.addEventListener("paste", event => {
        const value = event.clipboardData?.getData("text/plain") || "";
        event.preventDefault();
        if (/^[0-9]{6}$/.test(value)) fillCode(value);
        else if (/^[0-9]$/.test(value)) {
          box.value = value;
          boxes[index + 1]?.focus();
        }
      });
    });
    toggle.addEventListener("click", () => {
      setVisible(toggle.getAttribute("aria-pressed") !== "true");
      activeBox.focus();
    });
    setVisible(false);

    return {
      value: () => boxes.map(box => box.value).join(""),
      focus: () => (boxes.find(box => !box.value) || boxes[0]).focus(),
      clear() {
        boxes.forEach(box => { box.value = ""; });
        activeBox = boxes[0];
        setVisible(false);
      }
    };
  }

  function showRegistrationWarning(title, message, focus) {
    const modal = document.getElementById("app-alert-modal");
    if (focus) modal.addEventListener("close", focus, { once: true });
    showAppAlert(message, title);
  }

  const createPasscodeInput = setupRegistrationPasscode("create-passcode-input", "toggle-create-passcode");
  const confirmPasscodeInput = setupRegistrationPasscode("confirm-passcode-input", "toggle-confirm-passcode");
  const createPasscodeNext = document.getElementById("create-passcode-next");
  const confirmPasscodeNext = document.getElementById("confirm-passcode-next");

  function readRegistrationPasscode(group) {
    const value = group.value();
    if (/^[0-9]{6}$/.test(value)) return value;
    showRegistrationWarning("Invalid Passcode", "Your passcode must contain exactly 6 digits.", group.focus);
    return null;
  }

  createPasscodeNext.addEventListener("click", () => {
    if (pages.registerCreatePasscode.classList.contains("hidden")) return;
    const passcode = readRegistrationPasscode(createPasscodeInput);
    if (!passcode) return;
    if (passcode !== registeredPasscode) confirmPasscodeInput.clear();
    registeredPasscode = passcode;
    showPage("registerConfirmPasscode");
  });

  confirmPasscodeNext.addEventListener("click", async () => {
    if (confirmPasscodeNext.disabled || pages.registerConfirmPasscode.classList.contains("hidden")) return;
    const passcode = readRegistrationPasscode(confirmPasscodeInput);
    if (!passcode) return;
    if (passcode !== registeredPasscode) {
      showRegistrationWarning("Passcodes Do Not Match", "Your passcodes do not match. Please try again.", confirmPasscodeInput.focus);
      return;
    }

    if (!registeredEmailToken) {
      openEmailEnrollment("", "registration");
      return;
    }
    if (!registrationProof || registrationMobileDetails !== registrationDetails()) {
      showPage("registerMobile");
      return;
    }

    confirmPasscodeNext.disabled = true;
    try {
      const response = await window.SagipApi.request("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mobileNumber: registeredMobileNumber,
          registrationProof,
          passcode,
          emailEnrollmentToken: registeredEmailToken,
          termsVersion: acceptedTermsVersion,
          language: window.SagipLanguage.get()
        })
      });

      if (response.status >= 500) {
        const unavailable = response.status !== 500;
        showRegistrationWarning(unavailable ? "Server Unavailable" : "Registration Failed",
          unavailable ? "Unable to create your account right now. Please try again later." :
            "Unable to create your account. Please try again.", confirmPasscodeInput.focus);
        return;
      }

      const result = await response.json();
      if (response.ok && result.success) {
        registrationProof = "";
        registeredEmailToken = "";
        emailEnrollmentToken = "";
        registeredPasscode = "";
        createPasscodeInput.clear();
        confirmPasscodeInput.clear();
        resetEmailForm();
        showPage("registerOtp");
        document.getElementById("confirmation-overlay")?.classList.remove("hidden");
      } else if (result.code === "EMAIL_VERIFICATION_REQUIRED") {
        registeredEmailToken = "";
        openEmailEnrollment("", "registration");
        showRegistrationWarning("Verification Expired", "Please verify your recovery email again.");
      } else if (result.code === "REGISTRATION_PROOF_REQUIRED" ||
          /^(No pending verification was found|Your code has expired|Too many attempts|Incorrect code\.)/.test(result.message || "")) {
        registrationProof = "";
        registrationMobileDetails = "";
        showPage("registerMobile");
        showRegistrationWarning("Verification Expired", "Your verification has expired. Please verify your mobile number again.", () => mobileInput.focus());
      } else {
        showRegistrationWarning("Registration Failed", result.message || "Unable to create your account. Please try again.", confirmPasscodeInput.focus);
      }
    } catch (error) {
      const offline = error instanceof window.SagipApi.ConnectionError;
      showRegistrationWarning(offline ? "Connection Unavailable" : "Registration Failed",
        offline ? error.message : "Unable to create your account. Please try again.", confirmPasscodeInput.focus);
    } finally {
      confirmPasscodeNext.disabled = false;
    }
  });

  function registrationDetails() {
    return JSON.stringify([
      registeredFirstName, registeredLastName, registeredBirthday,
      registeredBarangay, registeredPhase, registeredStreetNumber, acceptedTermsVersion
    ]);
  }

  // Mobile number
  const mobileInput = document.getElementById("mobile-number");
  const mobileNext = document.getElementById("mobile-next");
  const mobileMessage = document.getElementById("mobile-message");

  if (mobileInput && mobileMessage) {
    mobileInput.addEventListener("input", function () {
      mobileMessage.textContent = "";
    });
  }

  if (mobileNext && mobileInput && mobileMessage) {
    mobileNext.addEventListener("click", async function () {
      if (mobileNext.disabled) return;

      const mobileNumber = mobileInput.value;

      if (!validation.isMobile(mobileNumber)) return registrationError("INVALID_MOBILE", mobileInput);

      if (
        !registeredFirstName ||
        !registeredLastName ||
        !registeredBirthday ||
        !registeredBarangay ||
        !registeredPhase ||
        !registeredStreetNumber
      ) {
        mobileMessage.textContent =
          "Please complete all registration steps first.";
        return;
      }

      if (!registeredEmailToken) {
        openEmailEnrollment(emailEnrollmentToken, "registration");
        return;
      }

      const details = registrationDetails();
      if (mobileNumber === registeredMobileNumber && details === registrationMobileDetails) {
        showRegistrationMobileOtp();
        return;
      }

      registeredMobileNumber = mobileNumber;
      registrationMobileDetails = "";
      registrationProof = "";
      mobileNext.disabled = true;
      mobileMessage.textContent = "";

      try {
        const response = await window.SagipApi.request(
          `/api/auth/send-otp`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              firstName: registeredFirstName,
              lastName: registeredLastName,
              birthday: registeredBirthday,
              barangay: registeredBarangay,
              phase: registeredPhase,
              streetNumber: registeredStreetNumber,
              termsVersion: acceptedTermsVersion,
              mobileNumber: registeredMobileNumber
            })
          }
        );

        const result = await response.json();

        if (response.ok && result.success) {
          registrationMobileDetails = details;
          mobileMessage.textContent = result.message || "";
          resetOtpInputs();
          startOtpCountdown();
          showRegistrationMobileOtp();
        } else {
          mobileMessage.textContent = "";
          if (validation.errors[result.code]) return registrationError(result.code, mobileInput);
          showAppAlert(
            result.message || "Could not request a verification code.",
            result.code === "AGE_REQUIREMENT" ? "Age Requirement" : "Verification Failed"
          );
        }
      } catch (error) {
        console.error("Send OTP request failed:", error);
        mobileMessage.textContent =
          error instanceof window.SagipApi.ConnectionError
                    ? error.message
                    : "Could not request a verification code. Please try again.";
      } finally {
        mobileNext.disabled = false;
      }
    });
  }

  // OTP input helpers
  const otpInputs = Array.from(
    document.querySelectorAll("#otp-boxes .otp-digit")
  );

  function resetOtpInputs() {
    otpInputs.forEach(function (input) {
      input.value = "";
    });

    setMessage("otp-message", "");
    setMessage("otp-expired", "");
  }

  otpInputs.forEach(function (input, index) {
    input.addEventListener("input", function () {
      onlyDigits(input, 1);

      if (input.value && index < otpInputs.length - 1) {
        otpInputs[index + 1].focus();
      }
    });

    input.addEventListener("keydown", function (event) {
      if (
        event.key === "Backspace" &&
        !input.value &&
        index > 0
      ) {
        otpInputs[index - 1].focus();
      }
    });

    input.addEventListener("paste", function (event) {
      const pastedText = event.clipboardData
        ?.getData("text")
        .replace(/\D/g, "")
        .slice(0, otpInputs.length);

      if (!pastedText) return;

      event.preventDefault();

      pastedText.split("").forEach(function (digit, digitIndex) {
        if (otpInputs[digitIndex]) {
          otpInputs[digitIndex].value = digit;
        }
      });

      const focusIndex = Math.min(
        pastedText.length,
        otpInputs.length - 1
      );

      otpInputs[focusIndex].focus();
    });
  });

  // OTP countdown display
  let otpCountdownInterval = null;
  let otpSecondsRemaining = 60;

  function stopOtpCountdown() {
    if (otpCountdownInterval !== null) {
      window.clearInterval(otpCountdownInterval);
      otpCountdownInterval = null;
    }
  }

  function startOtpCountdown() {
    stopOtpCountdown();

    otpSecondsRemaining = 60;

    const countdownElement = document.getElementById("otp-countdown");
    const timerElement = document.getElementById("otp-timer");
    const expiredElement = document.getElementById("otp-expired");
    const resendButton = document.getElementById("resend-otp");

    if (countdownElement) countdownElement.textContent = "60";
    if (timerElement) timerElement.classList.remove("hidden");
    if (expiredElement) expiredElement.classList.add("hidden");
    if (resendButton) resendButton.disabled = true;

    otpCountdownInterval = window.setInterval(function () {
      otpSecondsRemaining -= 1;

      if (countdownElement) {
        countdownElement.textContent = String(
          Math.max(otpSecondsRemaining, 0)
        );
      }

      if (otpSecondsRemaining <= 0) {
        stopOtpCountdown();

        if (timerElement) timerElement.classList.add("hidden");
        if (expiredElement) expiredElement.classList.remove("hidden");
        if (resendButton) resendButton.disabled = false;

        setMessage(
          "otp-message",
          "Your verification code may have expired. You can request another code."
        );
      }
    }, 1000);
  }

  // Mobile OTP verification
  const verifyOtpButton = document.getElementById("verify-otp");

  function showRegistrationMobileOtp() {
    const verified = Boolean(registrationProof);
    const description = document.getElementById("registration-mobile-otp-description");
    description.textContent = verified ? registeredMobileNumber : "We sent a verification code to your mobile number.";
    document.getElementById("otp-boxes").classList.toggle("hidden", verified);
    document.getElementById("otp-timer").classList.toggle("hidden", verified || otpSecondsRemaining <= 0);
    document.getElementById("otp-expired").classList.toggle("hidden", verified || otpSecondsRemaining > 0);
    resendOtpButton.classList.toggle("hidden", verified);
    verifyOtpButton.textContent = verified ? "Next" : "Verify code";
    showPage("registerOtp");
  }

  if (verifyOtpButton) {
    verifyOtpButton.addEventListener("click", async function () {
      if (verifyOtpButton.disabled) return;
      if (registrationProof && registrationMobileDetails === registrationDetails()) {
        showPage("registerCreatePasscode");
        return;
      }

      const otp = otpInputs
        .map(function (input) {
          return input.value.trim();
        })
        .join("");

      if (!/^\d{5}$/.test(otp)) {
        setMessage(
          "otp-message",
          "Please enter the 5-digit verification code."
        );
        return;
      }

      if (
        !registeredEmailToken ||
        !registeredMobileNumber ||
        !registeredFirstName ||
        !registeredLastName ||
        !registeredBirthday ||
        !registeredBarangay ||
        !registeredPhase ||
        !registeredStreetNumber
      ) {
        setMessage(
          "otp-message",
          "Your registration information is incomplete. Please go back and try again."
        );
        return;
      }

      verifyOtpButton.disabled = true;
      setMessage("otp-message", "");

      try {
        const response = await window.SagipApi.request(
          `/api/auth/verify-otp`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              firstName: registeredFirstName,
              lastName: registeredLastName,
              birthday: registeredBirthday,
              barangay: registeredBarangay,
              phase: registeredPhase,
              streetNumber: registeredStreetNumber,
              mobileNumber: registeredMobileNumber,
              otp: otp,
              confirmOnly: true,
              termsVersion: acceptedTermsVersion,
              language: window.SagipLanguage.get()
            })
          }
        );

        const result = await response.json();

        if (response.ok && result.success && result.registrationProof) {

            stopOtpCountdown();

            registrationProof = result.registrationProof;
            showPage("registerCreatePasscode");

        } else {
          const message = result.message || "Unable to verify your code. Please try again.";
          const title = response.status >= 500 ? "Server Unavailable" :
            /expired/i.test(message) ? "Verification Expired" : "Verification Failed";
          showRegistrationWarning(title, message);
        }
      } catch (error) {
        const offline = error instanceof window.SagipApi.ConnectionError;
        showRegistrationWarning(offline ? "Connection Unavailable" : "Verification Failed",
          offline ? error.message : "Unable to verify your code. Please try again.");
      } finally {
        verifyOtpButton.disabled = false;
      }
    });
  }

  // Resend OTP
  const resendOtpButton = document.getElementById("resend-otp");

  if (resendOtpButton) {
    resendOtpButton.addEventListener("click", async function () {
      if (otpSecondsRemaining > 0 || !registeredMobileNumber || registrationProof) return;

      resendOtpButton.disabled = true;
      setMessage("otp-message", "");

      try {
        const response = await window.SagipApi.request(`/api/auth/send-otp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            firstName: registeredFirstName,
            lastName: registeredLastName,
            birthday: registeredBirthday,
            barangay: registeredBarangay,
            phase: registeredPhase,
            streetNumber: registeredStreetNumber,
            termsVersion: acceptedTermsVersion,
            mobileNumber: registeredMobileNumber
          })
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(
            result.message || "Could not resend the verification code."
          );
        }

        resetOtpInputs();
        startOtpCountdown();
        setMessage(
          "otp-message",
          result.message || "A new verification code was sent."
        );
      } catch (error) {
        setMessage(
          "otp-message",
          error.message || "Could not resend the verification code."
        );
        resendOtpButton.disabled = otpSecondsRemaining > 0;
      }
    });
  }

  // Registration confirmation -> Login
  const confirmationLoginButton =
    document.getElementById("confirmation-login");

  if (confirmationLoginButton) {
    confirmationLoginButton.addEventListener("click", function () {
      const overlay = document.getElementById("confirmation-overlay");

      if (overlay) overlay.classList.add("hidden");

      // Clear temporary registration state after successful registration.
      registeredFirstName = "";
      registeredLastName = "";
      registeredBirthday = "";
      registeredBarangay = "";
      registeredPhase = "";
      registeredStreetNumber = "";
      registeredMobileNumber = "";
      registeredPasscode = "";
      registrationEmailAddress = "";
      registrationMobileDetails = "";

      if (mobileInput) mobileInput.value = "";
      if (birthdayInput) birthdayInput.value = "";
      if (firstNameInput) firstNameInput.value = "";
      if (lastNameInput) lastNameInput.value = "";
      createPasscodeInput.clear();
      confirmPasscodeInput.clear();
      if (phaseInput) phaseInput.value = "Phase III";
      if (blockNumberInput) blockNumberInput.value = "";
      if (lotNumberInput) lotNumberInput.value = "";

      showPage("login");
    });
  }

  // "I already have an account" buttons
  document
      .querySelectorAll(
          ".login-button, .register-login:not(#register-email-skip)"
      )
      .forEach(function (button) {

          button.addEventListener("click", function () {

              showPage("login");

          });

      });

  // Login passcode show/hide
  togglePassword("login-passcode", "toggle-login-passcode");

  // Restrict login inputs to digits
  const loginMobileInput =
    document.getElementById("login-mobile-number");
  const loginPasscodeInput =
    document.getElementById("login-passcode");

  if (loginMobileInput) {
    loginMobileInput.addEventListener("input", function () {
      onlyDigits(loginMobileInput, 11);
      setMessage("login-message", "");
    });
  }

  if (loginPasscodeInput) {
    loginPasscodeInput.addEventListener("input", function () {
      onlyDigits(loginPasscodeInput, 6);
      setMessage("login-message", "");
    });
  }

// Sign in with mobile number and passcode
const loginSubmitButton = document.getElementById("login-submit");

if (loginSubmitButton) {
    loginSubmitButton.addEventListener("click", async function () {

        const mobileNumber = loginMobileInput
            ? loginMobileInput.value.trim()
            : "";

        const passcode = loginPasscodeInput
            ? loginPasscodeInput.value.trim()
            : "";

        // Empty fields
        if (!mobileNumber && !passcode) {
            showAppAlert("Please enter your mobile number and passcode.");
            return;
        }

        // Invalid mobile number
        if (!/^09\d{9}$/.test(mobileNumber)) {
            showAppAlert("Please enter a valid 11-digit mobile number and your passcode.");
            return;
        }

        // Invalid passcode
        if (!/^[0-9]{5,6}$/.test(passcode)) {
            showAppAlert("Please enter your passcode.");
            return;
        }

        loginSubmitButton.disabled = true;

        try {
            const fingerprintSetup = await window.SagipApi.withLoading(async () => {
                const response = await window.SagipApi.request(
                    "/api/auth/login",
                    {
                        method: "POST",
                        loading: false,
                        timeoutMs: 65000,
                        headers: {
                            "Content-Type": "application/json"
                        },
                        body: JSON.stringify({
                            mobileNumber: mobileNumber,
                            passcode: passcode
                        })
                    }
                );

                if (response.status >= 500) throw new window.SagipApi.ConnectionError(
                    "SAGIP LOKAL is temporarily unavailable. Please try again."
                );
                const result = await response.json();

                setMessage("login-message", "");

                if (response.status === 403 && result.code === "ACCOUNT_RESTRICTED") {
                    showAppAlert(result.message, "Account Restricted");
                    return;
                }

                if (response.ok && result.success) {

                    if (typeof result.token !== "string" || !result.token) {
                        throw new Error("The server did not issue a session token.");
                    }

                    await window.SagipApi.saveSession(result.token);
                    window.SagipLanguage.set(result.language);

                    if (result.enrollmentToken) {
                        openEmailEnrollment(result.enrollmentToken, "login");
                    } else {
                        if (result.fingerprintSetup && window.SagipFingerprint) return result.fingerprintSetup;
                        window.location.href = "index.html";
                    }
                } else {
                    showAppAlert(
                        response.status === 401 ? "The mobile number or passcode you entered is incorrect. Please try again." :
                            result.message || "Unable to sign in. Please try again.",
                        "Login Failed"
                    );
                }
            }, "Signing in...");
            if (fingerprintSetup) {
                await window.SagipFingerprint.offerSetup(fingerprintSetup, mobileNumber);
                window.location.href = "index.html";
            }

        } catch (error) {

            console.error("Login failed:", error);

            setMessage("login-message", "");

            showAppAlert(
                error instanceof window.SagipApi.ConnectionError
                    ? error.message
                    : "SAGIP LOKAL could not log you in. Please try again."
            );

        } finally {
            loginSubmitButton.disabled = false;
        }
    });
}

// =========================================
// FORGOT PASSCODE AND ACCOUNT RECOVERY
// =========================================

// Default verification method
let recoveryMethod = "sms";

// Temporary recovery information
let recoveryDestination = "";
let recoveryChallengeId = "";
let recoveryResetToken = "";
let recoveryBusy = false;
let recoveryVersion = 0;

// =========================================
// RECOVERY PAGE ELEMENTS
// =========================================

const forgotPasscodeButton =
    document.getElementById("forgot-passcode");

const resetMobileInput =
    document.getElementById("reset-mobile-number");

const resetEmailInput =
    document.getElementById("reset-email-address");

const recoveryLabel =
    document.getElementById("recovery-label");

const recoveryDescription =
    document.getElementById("recovery-description");

const switchVerificationButton =
    document.getElementById("switch-verification-method");

const sendRecoveryButton =
    document.getElementById("send-recovery-otp");

const recoveryOtpDescription =
    document.getElementById("recovery-otp-description");

const recoveryOtpInputs = Array.from(
    document.querySelectorAll(
        "#recovery-otp-page .recovery-otp-digit"
    )
);

const verifyRecoveryButton =
    document.getElementById("verify-recovery-otp");

const resendRecoveryButton =
    document.getElementById("resend-recovery-otp");

const resetNewPasscodeInput =
    document.getElementById("reset-new-passcode");

const resetConfirmPasscodeInput =
    document.getElementById("reset-confirm-passcode");

const submitResetPasscodeButton =
    document.getElementById("submit-reset-passcode");


// =========================================
// RECOVERY BUTTON STATES
// =========================================

function setRecoveryBusy(isBusy) {

    recoveryBusy = isBusy;

    [
        sendRecoveryButton,
        verifyRecoveryButton,
        resendRecoveryButton,
        submitResetPasscodeButton,
        switchVerificationButton
    ].forEach(function (button) {

        if (button) {
            button.disabled = isBusy;
        }

    });
}


// =========================================
// CLEAR RECOVERY OTP FIELDS
// =========================================

function clearRecoveryOtpInputs() {

    recoveryOtpInputs.forEach(function (input) {
        input.value = "";
    });

    setMessage("recovery-otp-message", "");
}


// =========================================
// CLEAR NEW PASSCODE FIELDS
// =========================================

function clearResetPasscodeInputs() {

    [
        resetNewPasscodeInput,
        resetConfirmPasscodeInput
    ].forEach(function (input) {

        if (input) {
            input.value = "";
            input.type = "password";
        }

    });

    [
        "toggle-reset-passcode",
        "toggle-reset-confirm-passcode"
    ].forEach(function (id) {

        const button = document.getElementById(id);

        if (button) {
            button.setAttribute("aria-pressed", "false");
            button.setAttribute("aria-label", "Show passcode");
        }

    });

    setMessage("reset-passcode-message", "");
}


// =========================================
// CLEAR TEMPORARY RECOVERY SESSION
// =========================================

function clearRecoverySession() {

    recoveryVersion += 1;

    recoveryDestination = "";
    recoveryChallengeId = "";
    recoveryResetToken = "";

    clearRecoveryOtpInputs();
    clearResetPasscodeInputs();

    setMessage("recovery-message", "");

    setRecoveryBusy(false);
}


// =========================================
// UPDATE VERIFICATION METHOD
// =========================================

function updateRecoveryMethod() {

    if (
        !resetMobileInput ||
        !resetEmailInput ||
        !recoveryLabel ||
        !recoveryDescription ||
        !switchVerificationButton
    ) {
        return;
    }

    if (recoveryMethod === "sms") {

        resetMobileInput.classList.remove("hidden");
        resetEmailInput.classList.add("hidden");

        recoveryLabel.textContent = "Mobile Number";

        recoveryLabel.setAttribute(
            "for",
            "reset-mobile-number"
        );

        recoveryDescription.textContent =
            "We will send a verification code to your registered mobile number.";

        switchVerificationButton.textContent =
            "Verify using email instead";

    } else {

        resetMobileInput.classList.add("hidden");
        resetEmailInput.classList.remove("hidden");

        recoveryLabel.textContent = "Email Address";

        recoveryLabel.setAttribute(
            "for",
            "reset-email-address"
        );

        recoveryDescription.textContent =
            "We will send a verification code to your registered email address.";

        switchVerificationButton.textContent =
            "Verify using SMS instead";

    }

    setMessage("recovery-message", "");
}


// =========================================
// OPEN FORGOT PASSCODE PAGE
// =========================================

if (
    forgotPasscodeButton &&
    pages.forgotPasscode &&
    pages.recoveryOtp &&
    pages.resetPasscode
) {

    forgotPasscodeButton.addEventListener(
        "click",
        function () {

            clearRecoverySession();

            // Always use SMS as the primary method
            recoveryMethod = "sms";

            if (resetMobileInput) {

                resetMobileInput.value = "";

                // Copy the mobile number from the login field
                if (
                    loginMobileInput &&
                    /^09\d{9}$/.test(
                        loginMobileInput.value.trim()
                    )
                ) {

                    resetMobileInput.value =
                        loginMobileInput.value.trim();

                }
            }

            if (resetEmailInput) {
                resetEmailInput.value = "";
            }

            updateRecoveryMethod();

            showPage("forgotPasscode");

        }
    );
}


// =========================================
// SWITCH BETWEEN SMS AND EMAIL
// =========================================

if (switchVerificationButton) {

    switchVerificationButton.addEventListener(
        "click",
        function () {

            if (recoveryBusy) return;

            clearRecoverySession();

            recoveryMethod =
                recoveryMethod === "sms"
                    ? "email"
                    : "sms";

            updateRecoveryMethod();

        }
    );
}


// =========================================
// MOBILE NUMBER INPUT VALIDATION
// =========================================

if (resetMobileInput) {

    resetMobileInput.addEventListener(
        "input",
        function () {

            onlyDigits(resetMobileInput, 11);

            setMessage("recovery-message", "");

        }
    );
}


// =========================================
// EMAIL INPUT VALIDATION
// =========================================

if (resetEmailInput) {

    resetEmailInput.addEventListener(
        "input",
        function () {

            setMessage("recovery-message", "");

        }
    );
}


// =========================================
// BACKEND API REQUEST HELPER
// =========================================

async function recoveryApiRequest(endpoint, data) {

    const response = await window.SagipApi.request(
        `/api/auth/recovery/${endpoint}`,
        {
            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify(data)
        }
    );

    if (response.status === 404) {

        throw new Error(
            "The account recovery service is not yet configured on the server."
        );

    }

    const result = await response.json().catch(function () {
        return null;
    });

    if (!response.ok || !result?.success) {

        throw new Error(
            result?.message ||
            "Unable to complete your request. Please try again."
        );

    }

    return result;
}


// =========================================
// SEND OR RESEND RECOVERY OTP
// =========================================

async function requestRecoveryOtp(isResend = false) {

    if (recoveryBusy) return;

    let destination = "";

    const selectedMethod = recoveryMethod;

    if (isResend) {

        destination = recoveryDestination;

        if (!destination || !recoveryChallengeId) {

            showAppAlert(
                "Please request a new verification code."
            );

            showPage("forgotPasscode");

            return;
        }

    } else if (selectedMethod === "sms") {

        destination =
            resetMobileInput?.value.trim() || "";

        if (!/^09\d{9}$/.test(destination)) {

            showAppAlert(
                "Please enter a valid 11-digit mobile number."
            );

            return;

        }

    } else {

        destination =
            resetEmailInput?.value.trim() || "";

        if (
            !destination ||
            !resetEmailInput ||
            !resetEmailInput.checkValidity()
        ) {

            showAppAlert(
                "Please enter a valid email address."
            );

            return;

        }

    }

    const requestVersion = recoveryVersion;

    const messageId = isResend
        ? "recovery-otp-message"
        : "recovery-message";

    const previousChallengeId = recoveryChallengeId;

    setRecoveryBusy(true);

    setMessage(
        messageId,
        ""
    );

    try {

        const requestData = {
            method: selectedMethod,
            destination: destination
        };

        if (isResend) {

            requestData.challengeId =
                previousChallengeId;

        }

        const result = await recoveryApiRequest(
            "send-otp",
            requestData
        );

        // Ignore responses from an abandoned recovery session
        if (requestVersion !== recoveryVersion) {
            return;
        }

        // The server must return a valid challenge ID
        if (
            typeof result.challengeId !== "string" ||
            !result.challengeId
        ) {

            throw new Error(
                "The server did not return a recovery session."
            );

        }

        recoveryDestination = destination;
        recoveryChallengeId = result.challengeId;
        recoveryResetToken = "";

        clearRecoveryOtpInputs();
        clearResetPasscodeInputs();

        setMessage("recovery-message", "");

        if (recoveryOtpDescription) {

            recoveryOtpDescription.textContent =
                selectedMethod === "sms"
                    ? "Enter the 6-digit verification code sent to your registered mobile number."
                    : "Enter the 6-digit verification code sent to your registered email address.";

        }

        showPage("recoveryOtp");

        if (isResend) {

            showAppAlert(
                "If your account details match, a new verification code will be sent."
            );

        }

    } catch (error) {

        if (requestVersion !== recoveryVersion) {
            return;
        }

        console.error(
            "Recovery OTP request failed:",
            error
        );

        setMessage(messageId, "");

        showAppAlert(
            error.message ||
            "Unable to request a verification code."
        );

    } finally {

        if (requestVersion === recoveryVersion) {

            setRecoveryBusy(false);

        }

    }

}


// Send Verification Code button
if (sendRecoveryButton) {

    sendRecoveryButton.addEventListener(
        "click",
        function () {

            requestRecoveryOtp(false);

        }
    );
}


// Resend Code button
if (resendRecoveryButton) {

    resendRecoveryButton.addEventListener(
        "click",
        function () {

            requestRecoveryOtp(true);

        }
    );
}


// =========================================
// RECOVERY OTP INPUT BEHAVIOR
// =========================================

recoveryOtpInputs.forEach(function (input, index) {

    // Accept digits only
    input.addEventListener(
        "input",
        function () {

            const digits = input.value
                .replace(/\D/g, "");

            // Handle multiple digits from OTP autofill
            if (digits.length > 1) {

                recoveryOtpInputs.forEach(
                    function (field, digitIndex) {

                        field.value =
                            digits[digitIndex] || "";

                    }
                );

                return;

            }

            onlyDigits(input, 1);

            setMessage("recovery-otp-message", "");

            // Automatically move to the next field
            if (
                input.value &&
                index < recoveryOtpInputs.length - 1
            ) {

                recoveryOtpInputs[index + 1].focus();

            }

        }
    );


    // Move to the previous field when pressing Backspace
    input.addEventListener(
        "keydown",
        function (event) {

            if (
                event.key === "Backspace" &&
                !input.value &&
                index > 0
            ) {

                recoveryOtpInputs[index - 1].focus();

            }

        }
    );


    // Allow the user to paste the entire OTP
    input.addEventListener(
        "paste",
        function (event) {

            const pastedOtp = (
                event.clipboardData?.getData("text") || ""
            )
                .replace(/\D/g, "")
                .slice(0, recoveryOtpInputs.length);

            if (!pastedOtp) return;

            event.preventDefault();

            recoveryOtpInputs.forEach(
                function (field, digitIndex) {

                    field.value =
                        pastedOtp[digitIndex] || "";

                }
            );

            setMessage("recovery-otp-message", "");

            const focusIndex = Math.min(
                pastedOtp.length,
                recoveryOtpInputs.length - 1
            );

            recoveryOtpInputs[focusIndex].focus();

        }
    );

});


// =========================================
// VERIFY RECOVERY OTP
// =========================================

if (verifyRecoveryButton) {

    verifyRecoveryButton.addEventListener(
        "click",
        async function () {

            if (recoveryBusy) return;

            const otp = recoveryOtpInputs
                .map(function (input) {

                    return input.value.trim();

                })
                .join("");

            if (!/^\d{6}$/.test(otp)) {

                showAppAlert(
                    "Please enter the 6-digit verification code."
                );

                return;

            }

            if (!recoveryChallengeId) {

                showAppAlert(
                    "Please request a new verification code."
                );

                showPage("forgotPasscode");

                return;

            }

            const requestVersion = recoveryVersion;

            setRecoveryBusy(true);

            setMessage(
                "recovery-otp-message",
                ""
            );

            try {

                const result = await recoveryApiRequest(
                    "verify-otp",
                    {
                        challengeId: recoveryChallengeId,
                        otp: otp
                    }
                );

                if (requestVersion !== recoveryVersion) {
                    return;
                }

                // Require a reset token issued by the server
                if (
                    typeof result.resetToken !== "string" ||
                    !result.resetToken
                ) {

                    throw new Error(
                        "The server did not authorize the passcode reset."
                    );

                }

                recoveryResetToken = result.resetToken;

                recoveryChallengeId = "";

                clearRecoveryOtpInputs();
                clearResetPasscodeInputs();

                // Redirect only after successful verification
                showPage("resetPasscode");

            } catch (error) {

                if (requestVersion !== recoveryVersion) {
                    return;
                }

                console.error(
                    "Recovery OTP verification failed:",
                    error
                );

                setMessage("recovery-otp-message", "");

                showAppAlert(
                    error.message ||
                    "Invalid verification code. Please try again."
                );

            } finally {

                if (requestVersion === recoveryVersion) {

                    setRecoveryBusy(false);

                }

            }

        }
    );
}


// =========================================
// NEW PASSCODE SHOW AND HIDE
// =========================================

togglePassword(
    "reset-new-passcode",
    "toggle-reset-passcode"
);

togglePassword(
    "reset-confirm-passcode",
    "toggle-reset-confirm-passcode"
);


// =========================================
// RESTRICT NEW PASSCODE INPUTS TO 6 DIGITS
// =========================================

connectPasscodeInput(
    "reset-new-passcode",
    "reset-passcode-message"
);

connectPasscodeInput(
    "reset-confirm-passcode",
    "reset-passcode-message"
);


// =========================================
// SUBMIT NEW PASSCODE
// =========================================

if (submitResetPasscodeButton) {

    submitResetPasscodeButton.addEventListener(
        "click",
        async function () {

            if (recoveryBusy) return;

            const newPasscode =
                resetNewPasscodeInput?.value.trim() || "";

            const confirmPasscode =
                resetConfirmPasscodeInput?.value.trim() || "";


            // Check if the user entered both passcodes
            if (!newPasscode || !confirmPasscode) {

                showAppAlert(
                    "Please enter and confirm your new passcode."
                );

                return;

            }


            // Check if the new passcode contains 6 digits
            if (!/^[0-9]{6}$/.test(newPasscode)) {

                showAppAlert(
                    "Your new passcode must contain 6 digits."
                );

                return;

            }


            // Check if both passcodes match
            if (newPasscode !== confirmPasscode) {

                showAppAlert(
                    "Your passcodes do not match."
                );

                return;

            }


            // Require successful identity verification
            if (!recoveryResetToken) {

                showAppAlert(
                    "Please verify your identity before resetting your passcode."
                );

                showPage("forgotPasscode");

                return;

            }

            const requestVersion = recoveryVersion;

            setRecoveryBusy(true);

            setMessage(
                "reset-passcode-message",
                ""
            );

            try {

                await recoveryApiRequest(
                    "reset-passcode",
                    {
                        resetToken: recoveryResetToken,
                        newPasscode: newPasscode
                    }
                );

                if (requestVersion !== recoveryVersion) {
                    return;
                }

                clearRecoverySession();

                if (resetMobileInput) {
                    resetMobileInput.value = "";
                }

                if (resetEmailInput) {
                    resetEmailInput.value = "";
                }

                if (loginPasscodeInput) {
                    loginPasscodeInput.value = "";
                }

                recoveryMethod = "sms";

                updateRecoveryMethod();

                showPage("login");

                showAppAlert(
                    "Your passcode has been successfully updated. You may now sign in using your new passcode.",
                    "Passcode Updated"
                );

            } catch (error) {

                if (requestVersion !== recoveryVersion) {
                    return;
                }

                console.error(
                    "Passcode reset failed:",
                    error
                );

                setMessage("reset-passcode-message", "");

                showAppAlert(
                    error.message ||
                    "Unable to reset your passcode. Please try again."
                );

            } finally {

                if (requestVersion === recoveryVersion) {

                    setRecoveryBusy(false);

                }

            }

        }
    );
}


// =========================================
// CLEAR RECOVERY SESSION WHEN GOING BACK
// =========================================

document.querySelectorAll(
    "#forgot-passcode-page .back-arrow, " +
    "#recovery-otp-page .back-arrow, " +
    "#reset-passcode-page .back-arrow, " +
    "#forgot-passcode-page .register-login, " +
    "#recovery-otp-page .register-login, " +
    "#reset-passcode-page .register-login"
).forEach(function (button) {

    button.addEventListener(
        "click",
        function () {

            clearRecoverySession();

        }
    );

});


// =========================================
// INITIALIZE RECOVERY METHOD
// =========================================

updateRecoveryMethod();


// =========================================
// RECOVERY EMAIL REGISTRATION
// =========================================

let emailEnrollmentToken = "";
let emailEnrollmentOrigin = "registration";
let emailEnrollmentBusy = false;

const enrollmentEmailInput =
    document.getElementById("register-email-address");

const enrollmentOtpInputs = Array.from(
    document.querySelectorAll(
        "#register-email-otp-boxes .recovery-otp-digit"
    )
);

const enrollmentOtpArea =
    document.getElementById("register-email-otp-area");

const enrollmentSendButton =
    document.getElementById("register-email-send");

const enrollmentVerifyButton =
    document.getElementById("register-email-verify");

const enrollmentResendButton =
    document.getElementById("register-email-resend");

const enrollmentSkipButton =
    document.getElementById("register-email-skip");

const enrollmentHeading =
    document.getElementById("register-email-heading");

const enrollmentDescription =
    document.getElementById("register-email-description");

const enrollmentBackButton =
    document.getElementById("register-email-back");


// =========================================
// LOADING STATE
// =========================================

function setEmailEnrollmentBusy(isBusy) {

    emailEnrollmentBusy = isBusy;

    [
        enrollmentEmailInput,
        ...enrollmentOtpInputs,
        enrollmentSendButton,
        enrollmentVerifyButton,
        enrollmentResendButton,
        enrollmentSkipButton,
        enrollmentBackButton

    ].forEach(function (element) {

        if (element) {
            element.disabled = isBusy;
        }

    });

}


// =========================================
// RESET EMAIL FORM
// =========================================

function resetEmailForm(email = "") {

    enrollmentHeading.textContent =
        "Add Your Recovery Email";

    enrollmentDescription.textContent =
        "Enter an active email address to help recover your account if you forget your passcode.";

    enrollmentEmailInput.value = email;
    enrollmentOtpInputs.forEach(function (input) {
    input.value = "";
    });

    enrollmentEmailInput.classList.remove("hidden");

    enrollmentOtpArea.classList.add("hidden");

    enrollmentVerifyButton.classList.add("hidden");

    enrollmentSendButton.classList.remove("hidden");

    setMessage("register-email-message", "");

}

function showEnrollmentOtp(verified = false) {
    enrollmentHeading.textContent = "Confirm Your Email Address";
    enrollmentDescription.textContent = verified
        ? registrationEmailAddress
        : "Enter the 6-digit verification code sent to your email address.";

    enrollmentEmailInput.classList.toggle("hidden", emailEnrollmentOrigin === "registration");
    enrollmentOtpArea.classList.toggle("hidden", verified);
    enrollmentSendButton.classList.add("hidden");
    enrollmentVerifyButton.classList.remove("hidden");
    enrollmentVerifyButton.textContent = verified ? "Next" : "Verify Code";
    setMessage("register-email-message", "");
}

// =========================================
// OPEN RECOVERY EMAIL PAGE
// =========================================

function openEmailEnrollment(token, origin) {

    const email = emailEnrollmentOrigin === "registration"
        ? enrollmentEmailInput.value
        : registrationEmailAddress;

    emailEnrollmentToken = token;

    emailEnrollmentOrigin = origin;

    resetEmailForm(origin === "registration" ? email : "");

    enrollmentBackButton.classList.toggle(
        "hidden",
        origin === "login"
    );

    enrollmentSkipButton.textContent =
        origin === "login"
            ? "Skip for Now"
            : "I already have an account";

    setEmailEnrollmentBusy(false);

    showPage("registerEmail");

}


// =========================================
// FINISH EMAIL ENROLLMENT AFTER LOGIN
// =========================================

function finishEmailEnrollment() {

    emailEnrollmentToken = "";

    resetEmailForm();

    window.location.href = "index.html";

}


// =========================================
// EMAIL VERIFICATION API REQUEST
// =========================================

async function emailEnrollmentRequest(endpoint, data) {

    const response = await window.SagipApi.request(

        `/api/auth/email/${endpoint}`,

        {

            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify(data)

        }

    );

    const result = await response.json().catch(
        function () {
            return null;
        }
    );

    if (!response.ok || !result?.success) {

        const error = new Error(result?.message || "Unable to complete your request.");
        error.status = response.status;
        throw error;

    }

    return result;

}


// =========================================
// SEND EMAIL VERIFICATION CODE
// =========================================

async function sendEnrollmentOtp(event) {

    if (emailEnrollmentBusy) return;

    const email =
        enrollmentEmailInput.value.trim();

    if (
        !email ||
        !enrollmentEmailInput.checkValidity()
    ) {

        showAppAlert(
            "Please enter a valid email address."
        );

        return;

    }

    if (
        emailEnrollmentOrigin === "login" &&
        !emailEnrollmentToken
    ) {

        showAppAlert(
            "Your email setup session has expired. Please sign in again."
        );

        return;

    }

    if (emailEnrollmentOrigin === "registration" && event.currentTarget === enrollmentSendButton) {
        if (emailEnrollmentToken && email.toLowerCase() === registrationEmailAddress.toLowerCase()) {
            if (registeredEmailToken === emailEnrollmentToken) {
                showPage("registerMobile");
            } else {
                showEnrollmentOtp();
            }
            return;
        }
        if (registeredEmailToken) {
            registeredEmailToken = "";
            emailEnrollmentToken = "";
        }
    }

    setEmailEnrollmentBusy(true);

    setMessage(
        "register-email-message",
        ""
    );

    try {

        const result = await emailEnrollmentRequest(

            "send-otp",

            {

                email: email,

                enrollmentToken:
                    emailEnrollmentToken,

                registration:
                    emailEnrollmentOrigin === "registration"

            }

        );

        emailEnrollmentToken =
            result.enrollmentToken || emailEnrollmentToken;

        if (!emailEnrollmentToken) {

            throw new Error(
                "Unable to start email verification."
            );

        }

        if (emailEnrollmentOrigin === "registration") {
            registrationEmailAddress = email;
        }

        enrollmentOtpInputs.forEach(function (input) {
            input.value = "";
        });

        showEnrollmentOtp();

        showAppAlert(

            "Verification code sent. Please check your inbox or spam folder.",

            "Code Sent"

        );

    } catch (error) {

        resetExpiredRegistrationEnrollment(error);
        setMessage("register-email-message", "");

        showAppAlert(error.message);

    } finally {

        setEmailEnrollmentBusy(false);

    }

}

function resetExpiredRegistrationEnrollment(error) {
    if (emailEnrollmentOrigin !== "registration" || error.status !== 401) return;

    const email = enrollmentEmailInput.value;
    emailEnrollmentToken = "";
    registeredEmailToken = "";
    resetEmailForm(email);
}

// =========================================
// SEND AND RESEND BUTTONS
// =========================================

enrollmentSendButton.addEventListener(

    "click",

    sendEnrollmentOtp

);

enrollmentResendButton.addEventListener(

    "click",

    sendEnrollmentOtp

);


// =========================================
// RESET OTP WHEN EMAIL IS CHANGED
// =========================================

enrollmentEmailInput.addEventListener(

    "input",

    function () {

        enrollmentHeading.textContent =
            "Add Your Recovery Email";

        enrollmentDescription.textContent =
            "Enter an active email address to help recover your account if you forget your passcode.";

        enrollmentOtpInputs.forEach(function (input) {
            input.value = "";
        });

        enrollmentOtpArea.classList.add("hidden");

        enrollmentVerifyButton.classList.add("hidden");

        enrollmentSendButton.classList.remove("hidden");

        setMessage("register-email-message", "");

    }

);

// =========================================
// EMAIL OTP INPUT BEHAVIOR
// =========================================

enrollmentOtpInputs.forEach(function (input, index) {

    // Accept digits only

    input.addEventListener("input", function () {

        const digits = input.value.replace(/\D/g, "");

        // Handle OTP autofill

        if (digits.length > 1) {

            enrollmentOtpInputs.forEach(
                function (field, digitIndex) {

                    field.value =
                        digits[digitIndex] || "";

                }
            );

            const focusIndex = Math.min(
                digits.length,
                enrollmentOtpInputs.length - 1
            );

            enrollmentOtpInputs[focusIndex].focus();

        } else {

            input.value = digits;

            // Automatically move to the next box

            if (
                input.value &&
                index < enrollmentOtpInputs.length - 1
            ) {

                enrollmentOtpInputs[index + 1].focus();

            }

        }

        setMessage("register-email-message", "");

    });


    // Move backward when pressing Backspace

    input.addEventListener("keydown", function (event) {

        if (
            event.key === "Backspace" &&
            !input.value &&
            index > 0
        ) {

            enrollmentOtpInputs[index - 1].focus();

        }

    });


    // Allow pasting the entire six-digit code

    input.addEventListener("paste", function (event) {

        const pastedOtp = (
            event.clipboardData?.getData("text") || ""
        )
            .replace(/\D/g, "")
            .slice(0, enrollmentOtpInputs.length);

        if (!pastedOtp) return;

        event.preventDefault();

        enrollmentOtpInputs.forEach(
            function (field, digitIndex) {

                field.value =
                    pastedOtp[digitIndex] || "";

            }
        );

        setMessage("register-email-message", "");

        const focusIndex = Math.min(
            pastedOtp.length,
            enrollmentOtpInputs.length - 1
        );

        enrollmentOtpInputs[focusIndex].focus();

    });

});

// =========================================
// VERIFY EMAIL OTP
// =========================================

enrollmentVerifyButton.addEventListener(

    "click",

    async function () {

        if (emailEnrollmentBusy) return;

        if (emailEnrollmentOrigin === "registration" &&
            registeredEmailToken && registeredEmailToken === emailEnrollmentToken) {
            showPage("registerMobile");
            return;
        }

    const otp = enrollmentOtpInputs
        .map(function (input) {
            return input.value.trim();
        })
        .join("");

        if (!/^\d{6}$/.test(otp)) {

            showAppAlert(
                "Please enter the 6-digit verification code."
            );

            return;

        }

        setEmailEnrollmentBusy(true);

        setMessage(

            "register-email-message",

            ""

        );

        try {

            await emailEnrollmentRequest("verify-otp", { enrollmentToken: emailEnrollmentToken, otp });

            setMessage("register-email-message", "");

            if (emailEnrollmentOrigin === "registration") {

                registeredEmailToken = emailEnrollmentToken;
                showPage("registerMobile");

            } else {

                finishEmailEnrollment();

            }

        } catch (error) {

            resetExpiredRegistrationEnrollment(error);
            setMessage("register-email-message", "");

            showAppAlert(error.message);

        } finally {

            setEmailEnrollmentBusy(false);

        }

    }

);


// =========================================
// SECONDARY BUTTON
// =========================================

enrollmentSkipButton.addEventListener(

    "click",

    function () {

        if (emailEnrollmentBusy) return;

        if (emailEnrollmentOrigin === "login") {

            finishEmailEnrollment();

        } else {

            registeredEmailToken = "";
            registrationEmailAddress = "";

            emailEnrollmentToken = "";

            resetEmailForm();

            showPage("login");

        }

    }

);

// =========================================
// DIRECT PAGE ROUTING FROM MANAGE PROFILE
// =========================================

if (requestedView === "forgot-passcode") {

    const forgotButton =
        document.getElementById("forgot-passcode");

    if (forgotButton) {

        forgotButton.click();

    } else {

        showPage("forgotPasscode");

    }

}

else if (requestedView === "register" || requestedView === "get-started") {

    showPage("getStarted");

}

else if (requestedView === "recovery-email") {

    const pendingEnrollmentToken =
        sessionStorage.getItem(
            "sagip_pending_email_enrollment"
        );

    sessionStorage.removeItem(
        "sagip_pending_email_enrollment"
    );

    if (pendingEnrollmentToken) {

        openEmailEnrollment(
            pendingEnrollmentToken,
            "login"
        );

    } else {

        showPage("login");

    }

}

});
