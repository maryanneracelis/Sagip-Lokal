
console.log("Sagip Lokal script loaded!");

// Registration data kept temporarily while the user completes registration.
let registeredFirstName = "";
let registeredLastName = "";
let registeredBirthday = "";
let registeredMobileNumber = "";
let registeredPasscode = "";

document.addEventListener("DOMContentLoaded", function () {
  // All application pages
  const pages = {
    title: document.getElementById("title-page"),
    language: document.getElementById("language-page"),
    info: document.getElementById("info-page"),
    getStarted: document.getElementById("get-started-page"),
    registerName: document.getElementById("register-name-page"),
    registerBirthday: document.getElementById("register-birthday-page"),
    registerCreatePasscode: document.getElementById("create-passcode-page"),
    registerConfirmPasscode: document.getElementById("confirm-passcode-page"),
    registerMobile: document.getElementById("register-mobile-page"),
    registerOtp: document.getElementById("register-otp-page"),
    login: document.getElementById("login-page")
  };

  let selectedLanguage = "en";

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

  // Show the title page, then language selection
  showPage("title");

  window.setTimeout(function () {
    showPage("language");
  }, 5000);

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
      onlyDigits(input, 5);
      setMessage(messageId, "");
    });
  }

  // Language selection
  const languageButtons = document.querySelectorAll(".language-button");
  const continueButton = document.getElementById("continue-button");
  const languageMessage = document.getElementById("language-message");

  const infoContent = {
    en: {
      label: "OVERVIEW",
      missionHeading: "MISSION",

    missionText:
      "To provide Barangay Yakal residents and officials with an accessible, reliable, and transparent digital reporting channel that eliminates lost records, deters prank submissions, and accelerates local emergency response.",

    visionText:
      "A safer, digitally connected Barangay Yakal where every community concern and emergency report is heard, properly documented with clear status updates, and acted upon promptly without bureaucratic delays.",

      objectiveHeading: "OBJECTIVE",
      objectiveText:
        "The objective of Sagip Lokal is to develop a user-friendly platform for reporting community complaints and disasters, improving communication, and supporting faster responses.",

      back: "Back",
      understood: "Understood"
    },

    tl: {
      label: "PANGKALAHATANG-IDEYA",
      missionHeading: "MISYON",

    missionText:
        "Magbigay sa mga residente at opisyal ng Barangay Yakal ng madaling ma-access, maaasahan, at transparent na digital na sistema ng pag-uulat na pumipigil sa pagkawala ng mga rekord at pagsusumite ng mga huwad na ulat, at nagpapabilis sa lokal na pagtugon sa mga emerhensiya.",

    visionText:
        "Isang mas ligtas at digital na konektadong Barangay Yakal kung saan ang bawat suliranin ng komunidad at ulat ng emerhensiya ay pinakikinggan, maayos na dokumentado, may malinaw na mga update sa katayuan, at agad na tinutugunan nang walang hindi kinakailangang pagkaantala.",

      objectiveHeading: "LAYUNIN",
      objectiveText:
        "Bumuo ng madaling gamitin na platform para sa pag-uulat ng mga reklamo at sakuna, pagbutihin ang komunikasyon, at suportahan ang mas mabilis na pagtugon.",
      back: "Bumalik",
      understood: "Nauunawaan"
    }
  };

  function updateLanguage(language) {
    const content = infoContent[language];
    if (!content) return;

    const textMap = {
      "info-label": content.label,
      "mission-heading": content.missionHeading,
      "mission-text": content.missionText,
      "vision-heading": content.visionHeading,
      "vision-text": content.visionText,
      "objective-heading": content.objectiveHeading,
      "objective-text": content.objectiveText,
      "back-button": content.back,
      "info-continue": content.understood
    };

    Object.entries(textMap).forEach(function ([id, text]) {
      const element = document.getElementById(id);
      if (element) element.textContent = text;
    });
  }

  languageButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      selectedLanguage = button.dataset.language;
      sessionStorage.setItem("selectedLanguage", selectedLanguage);
      window.SagipLanguage?.set(selectedLanguage);

      languageButtons.forEach(function (item) {
        item.classList.remove("selected");
        item.setAttribute("aria-pressed", "false");
      });

      button.classList.add("selected");
      button.setAttribute("aria-pressed", "true");

      try {
        sessionStorage.setItem("selectedLanguage", selectedLanguage);
      } catch (error) {
        console.warn("Could not save language preference.", error);
      }

      updateLanguage(selectedLanguage);

      if (continueButton) continueButton.disabled = false;

      if (languageMessage) {
        languageMessage.textContent =
          selectedLanguage === "en"
            ? "English selected."
            : "Tagalog ang napili mo.";
      }

      showPage("info");
    });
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

  if (registerButton) {
    registerButton.addEventListener("click", function () {
      showPage("registerName");
    });
  }

  // Registration back arrows
  document.querySelectorAll(".back-arrow").forEach(function (button) {
    button.addEventListener("click", function () {
      const destination = button.dataset.back;
      if (destination && pages[destination]) showPage(destination);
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

      if (!firstName || !lastName) {
        alert("Please enter your first and last name.");
        return;
      }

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

  function getTodayDate() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const day = String(today.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
  }

  if (birthdayInput) {
    birthdayInput.max = getTodayDate();
    birthdayInput.min = "1900-01-01";
  }

  if (birthdayNext && birthdayInput) {
    birthdayNext.addEventListener("click", function () {
      const birthday = birthdayInput.value;

      if (!birthday) {
        alert("Please enter your birthday.");
        birthdayInput.focus();
        return;
      }

      const dateParts = birthday.split("-");

      if (dateParts.length !== 3 || dateParts[0].length !== 4) {
        alert("Please enter a valid birthday.");
        birthdayInput.focus();
        return;
      }

      const year = Number(dateParts[0]);
      const month = Number(dateParts[1]);
      const day = Number(dateParts[2]);

      const checkDate = new Date(year, month - 1, day);

      if (
        year < 1900 ||
        year > new Date().getFullYear() ||
        checkDate.getFullYear() !== year ||
        checkDate.getMonth() !== month - 1 ||
        checkDate.getDate() !== day ||
        birthday > getTodayDate()
      ) {
        alert("Please enter a valid birthday that is not in the future.");
        birthdayInput.focus();
        return;
      }

      registeredBirthday = birthday;
      showPage("registerCreatePasscode");
    });
  }

  // Step 3: Create passcode
  const createPasscodeInput =
    document.getElementById("create-passcode-input");
  const createPasscodeNext =
    document.getElementById("create-passcode-next");

  connectPasscodeInput(
    "create-passcode-input",
    "create-passcode-message"
  );

  togglePassword(
    "create-passcode-input",
    "toggle-create-passcode"
  );

  if (createPasscodeNext && createPasscodeInput) {
    createPasscodeNext.addEventListener("click", function () {
      const passcode = createPasscodeInput.value;

      if (!/^\d{5}$/.test(passcode)) {
        setMessage(
          "create-passcode-message",
          "Please enter exactly five digits."
        );
        createPasscodeInput.focus();
        return;
      }

      // Keep the passcode temporarily while moving through registration.
      registeredPasscode = passcode;

      const confirmInput =
        document.getElementById("confirm-passcode-input");

      if (confirmInput) confirmInput.value = "";

      setMessage("confirm-passcode-message", "");
      showPage("registerConfirmPasscode");
    });
  }

  // Step 4: Confirm passcode
  const confirmPasscodeInput =
    document.getElementById("confirm-passcode-input");
  const confirmPasscodeNext =
    document.getElementById("confirm-passcode-next");

  connectPasscodeInput(
    "confirm-passcode-input",
    "confirm-passcode-message"
  );

  togglePassword(
    "confirm-passcode-input",
    "toggle-confirm-passcode"
  );

  if (confirmPasscodeNext && confirmPasscodeInput) {
    confirmPasscodeNext.addEventListener("click", function () {
      const confirmPasscode = confirmPasscodeInput.value;

      if (!/^\d{5}$/.test(confirmPasscode)) {
        setMessage(
          "confirm-passcode-message",
          "Please enter exactly five digits."
        );
        confirmPasscodeInput.focus();
        return;
      }

      if (confirmPasscode !== registeredPasscode) {
        setMessage(
          "confirm-passcode-message",
          "The passcodes do not match. Please try again."
        );
        confirmPasscodeInput.focus();
        return;
      }

      setMessage("confirm-passcode-message", "");
      showPage("registerMobile");
    });
  }

  // Step 5: Mobile number
  const mobileInput = document.getElementById("mobile-number");
  const mobileNext = document.getElementById("mobile-next");
  const mobileMessage = document.getElementById("mobile-message");

  if (mobileInput && mobileMessage) {
    mobileInput.addEventListener("input", function () {
      onlyDigits(mobileInput, 11);
      mobileMessage.textContent = "";
    });
  }

  if (mobileNext && mobileInput && mobileMessage) {
    mobileNext.addEventListener("click", async function () {
      const mobileNumber = mobileInput.value.trim();

      if (!/^09\d{9}$/.test(mobileNumber)) {
        mobileMessage.textContent =
          "Enter a valid 11-digit Philippine mobile number starting with 09.";
        mobileInput.focus();
        return;
      }

      if (
        !registeredFirstName ||
        !registeredLastName ||
        !registeredBirthday ||
        !/^\d{5}$/.test(registeredPasscode)
      ) {
        mobileMessage.textContent =
          "Please complete all registration steps first.";
        return;
      }

      registeredMobileNumber = mobileNumber;
      mobileNext.disabled = true;
      mobileMessage.textContent = "Requesting verification code...";

      try {
        const response = await fetch(
          "http://127.0.0.1:3000/api/auth/send-otp",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              firstName: registeredFirstName,
              lastName: registeredLastName,
              birthday: registeredBirthday,
              mobileNumber: registeredMobileNumber
            })
          }
        );

        const result = await response.json();

        if (response.ok && result.success) {
          mobileMessage.textContent = result.message || "";
          resetOtpInputs();
          startOtpCountdown();
          showPage("registerOtp");
        } else {
          mobileMessage.textContent =
            result.message || "Could not request a verification code.";
        }
      } catch (error) {
        console.error("Send OTP request failed:", error);
        mobileMessage.textContent =
          "Cannot connect to the server. Check that the backend is running.";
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

  // OTP verification
  const verifyOtpButton = document.getElementById("verify-otp");

  if (verifyOtpButton) {
    verifyOtpButton.addEventListener("click", async function () {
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
        !registeredMobileNumber ||
        !registeredFirstName ||
        !registeredLastName ||
        !registeredBirthday ||
        !/^\d{5}$/.test(registeredPasscode)
      ) {
        setMessage(
          "otp-message",
          "Your registration information is incomplete. Please go back and try again."
        );
        return;
      }

      verifyOtpButton.disabled = true;
      setMessage("otp-message", "Verifying your code...");

      try {
        const response = await fetch(
          "http://127.0.0.1:3000/api/auth/verify-otp",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              firstName: registeredFirstName,
              lastName: registeredLastName,
              birthday: registeredBirthday,
              mobileNumber: registeredMobileNumber,
              otp: otp,
              passcode: registeredPasscode
            })
          }
        );

        const result = await response.json();

        if (response.ok && result.success) {
          stopOtpCountdown();

          const overlay = document.getElementById("confirmation-overlay");

          if (overlay) {
            overlay.classList.remove("hidden");
          }
        } else {
          setMessage(
            "otp-message",
            result.message || "The verification code could not be verified."
          );
        }
      } catch (error) {
        console.error("OTP verification request failed:", error);
        setMessage(
          "otp-message",
          "Unable to verify the code. Check your connection and try again."
        );
      } finally {
        verifyOtpButton.disabled = false;
      }
    });
  }

  // Resend OTP
  // This deliberately does not call the SMS endpoint automatically.
  // SMS requests may use paid provider credits.
  const resendOtpButton = document.getElementById("resend-otp");

  if (resendOtpButton) {
    resendOtpButton.addEventListener("click", function () {
      setMessage(
        "otp-message",
        "To avoid using SMS credits during development, resend is not enabled yet."
      );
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
      registeredMobileNumber = "";
      registeredPasscode = "";

      if (mobileInput) mobileInput.value = "";
      if (birthdayInput) birthdayInput.value = "";
      if (firstNameInput) firstNameInput.value = "";
      if (lastNameInput) lastNameInput.value = "";
      if (createPasscodeInput) createPasscodeInput.value = "";
      if (confirmPasscodeInput) confirmPasscodeInput.value = "";

      showPage("login");
    });
  }

  // "I already have an account" buttons
  document
    .querySelectorAll(".login-button, .register-login")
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
      onlyDigits(loginPasscodeInput, 5);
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

      if (!/^09\d{9}$/.test(mobileNumber)) {
        setMessage(
          "login-message",
          "Please enter a valid 11-digit mobile number."
        );
        if (loginMobileInput) loginMobileInput.focus();
        return;
      }

      if (!/^\d{5}$/.test(passcode)) {
        setMessage(
          "login-message",
          "Please enter your five-digit passcode."
        );
        if (loginPasscodeInput) loginPasscodeInput.focus();
        return;
      }

      loginSubmitButton.disabled = true;
      setMessage("login-message", "Verifying your credentials...");

      try {
        const response = await fetch(
          "http://127.0.0.1:3000/api/auth/login",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              mobileNumber: mobileNumber,
              passcode: passcode
            })
          }
        );

        const result = await response.json();

        if (response.ok && result.success) {
          setMessage("login-message", "Login successful!");

           window.location.href = "http://127.0.0.1:5501/index.html"; 

        } else {
          setMessage(
            "login-message",
            result.message || "Invalid mobile number or passcode."
          );
        }
      } catch (error) {
        console.error("Login failed:", error);
        setMessage(
          "login-message",
          "Cannot connect to the server. Check that the backend is running."
        );
      } finally {
        loginSubmitButton.disabled = false;
      }
    });
  }
});
