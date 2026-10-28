
console.log("Sagip Lokal script loaded!");

// Registration data — kept temporarily while we build the backend.
let registeredFirstName = "";
let registeredLastName = "";
let registeredBirthday = "";
let registeredMobileNumber = "";

document.addEventListener("DOMContentLoaded", function () {
  // Get all pages
  const pages = {
    title: document.getElementById("title-page"),
    language: document.getElementById("language-page"),
    info: document.getElementById("info-page"),
    getStarted: document.getElementById("get-started-page"),
    registerName: document.getElementById("register-name-page"),
    registerBirthday: document.getElementById("register-birthday-page"),
    registerMobile: document.getElementById("register-mobile-page"),
    registerOtp: document.getElementById("register-otp-page"),
    login: document.getElementById("login-page")
  };

  let selectedLanguage = "en";

  // Show one page and hide all others
  function showPage(pageName) {
    Object.values(pages).forEach(function (page) {
      if (page) {
        page.classList.add("hidden");
      }
    });

    const selectedPage = pages[pageName];

    if (selectedPage) {
      selectedPage.classList.remove("hidden");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      console.error("Page not found:", pageName);
    }
  }

  // Show title page, then language selection
  showPage("title");

  setTimeout(function () {
    showPage("language");
  }, 5000);

  // Language selection elements
  const languageButtons = document.querySelectorAll(".language-button");
  const continueButton = document.getElementById("continue-button");
  const languageMessage = document.getElementById("language-message");

  // Mission, Vision, and Objectives
  const infoContent = {
    en: {
      label: "OVERVIEW",
      missionHeading: "MISSION",
      missionText:
        "Our mission is to provide an accessible and user-friendly app that allows community members to report complaints, disasters, and emergencies quickly and easily.",
      visionHeading: "VISION",
      visionText:
        "Our vision is to build a safer, more organized community with a faster emergency response system, where residents can easily communicate their concerns.",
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
        "Layunin naming magbigay ng madaling gamitin na app upang mabilis na maiulat ng mga residente ang mga reklamo, sakuna, at emerhensiya.",
      visionHeading: "BISYON",
      visionText:
        "Layunin naming bumuo ng mas ligtas at organisadong komunidad kung saan madaling maipaabot ng mga residente ang kanilang mga alalahanin.",
      objectiveHeading: "LAYUNIN",
      objectiveText:
        "Bumuo ng madaling gamitin na platform para sa pag-uulat ng mga reklamo at sakuna, pagbutihin ang komunikasyon, at suportahan ang mas mabilis na pagtugon.",
      back: "Bumalik",
      understood: "Nauunawaan"
    }
  };

  // Update content based on the selected language
  function updateLanguage(language) {
    const content = infoContent[language];

    document.getElementById("info-label").textContent = content.label;
    document.getElementById("mission-heading").textContent =
      content.missionHeading;
    document.getElementById("mission-text").textContent =
      content.missionText;
    document.getElementById("vision-heading").textContent =
      content.visionHeading;
    document.getElementById("vision-text").textContent =
      content.visionText;
    document.getElementById("objective-heading").textContent =
      content.objectiveHeading;
    document.getElementById("objective-text").textContent =
      content.objectiveText;
    document.getElementById("back-button").textContent = content.back;
    document.getElementById("info-continue").textContent =
      content.understood;
  }

  // Choose English or Tagalog
  languageButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      selectedLanguage = button.dataset.language;

      languageButtons.forEach(function (item) {
        item.classList.remove("selected");
        item.setAttribute("aria-pressed", "false");
      });

      button.classList.add("selected");
      button.setAttribute("aria-pressed", "true");

      sessionStorage.setItem("selectedLanguage", selectedLanguage);
      updateLanguage(selectedLanguage);

      if (continueButton) {
        continueButton.disabled = false;
      }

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

  // Registration back buttons
  document.querySelectorAll(".back-arrow").forEach(function (button) {
    button.addEventListener("click", function () {
      showPage(button.dataset.back);
    });
  });

  // Step 1: Name
  const nameNext = document.getElementById("name-next");

  if (nameNext) {
    nameNext.addEventListener("click", function () {
      const firstName =
        document.getElementById("first-name").value.trim();
      const lastName =
        document.getElementById("last-name").value.trim();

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

      if (year < 1900 || year > new Date().getFullYear()) {
        alert("Please enter a valid birth year.");
        birthdayInput.focus();
        return;
      }

      const checkDate = new Date(year, month - 1, day);

      if (
        checkDate.getFullYear() !== year ||
        checkDate.getMonth() !== month - 1 ||
        checkDate.getDate() !== day
      ) {
        alert("That date doesn't exist. Please enter a valid birthday.");
        birthdayInput.focus();
        return;
      }

      if (birthday > getTodayDate()) {
        alert("Birthday cannot be in the future.");
        birthdayInput.focus();
        return;
      }

      registeredBirthday = birthday;
      showPage("registerMobile");
    });
  }

  // Step 3: Mobile number
  const mobileInput = document.getElementById("mobile-number");
  const mobileNext = document.getElementById("mobile-next");
  const mobileMessage = document.getElementById("mobile-message");

  if (mobileInput && mobileMessage) {
    mobileInput.addEventListener("input", function () {
      this.value = this.value.replace(/\D/g, "").slice(0, 11);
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

    if (!registeredFirstName || !registeredLastName || !registeredBirthday) {
      mobileMessage.textContent =
        "Please complete your name and birthday first.";
      return;
      }

      registeredMobileNumber = mobileNumber;
      mobileNext.disabled = true;
      mobileMessage.textContent = "Requesting verification code...";

      try {
        const response = await fetch("http://127.0.0.1:3000/api/auth/send-otp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            firstName: registeredFirstName,
            lastName: registeredLastName,
            birthday: registeredBirthday,
            mobileNumber
          })
        });

        const result = await response.json();
        mobileMessage.textContent = result.message;

        if (response.ok && result.success) {
          showPage("registerOtp");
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

  // Close registration confirmation and return to login, if present
  const confirmationLoginButton =
    document.getElementById("confirmation-login");

  if (confirmationLoginButton) {
    confirmationLoginButton.addEventListener("click", function () {
      const confirmationOverlay =
        document.getElementById("confirmation-overlay");

      if (confirmationOverlay) {
        confirmationOverlay.classList.add("hidden");
      }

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

    
const verifyOtpButton = document.getElementById("verify-otp");

if (verifyOtpButton) {
    verifyOtpButton.addEventListener("click", async () => {
        const otpInputs = document.querySelectorAll("#otp-boxes .otp-digit");
        const otp = Array.from(otpInputs)
            .map((input) => input.value.trim())
            .join("");

        const message = document.getElementById("otp-message");

        if (otp.length !== 5 || !/^\d{5}$/.test(otp)) {
            message.textContent = "Please enter the 5-digit verification code.";
            return;
        }

        if (!registeredMobileNumber) {
            message.textContent = "Please enter your mobile number again.";
            return;
        }

        verifyOtpButton.disabled = true;
        message.textContent = "Verifying your code...";

        try {
            const response = await fetch("http://127.0.0.1:3000/api/auth/verify-otp", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    mobileNumber: registeredMobileNumber,
                    otp
                })
            });

            const result = await response.json();
            message.textContent = result.message;

            if (response.ok && result.success) {
                const overlay = document.getElementById("confirmation-overlay");

                if (overlay) {
                    overlay.classList.remove("hidden");
                }
            }
        } catch (error) {
            message.textContent =
                "Unable to verify the code. Please try again.";
            console.error("OTP verification request failed:", error);
        } finally {
            verifyOtpButton.disabled = false;
        }
    });
  }
  
  // Sign-In: check whether the mobile number belongs to an active account
  const loginSubmitButton = document.getElementById("login-submit");

  if (loginSubmitButton) {
    loginSubmitButton.addEventListener("click", async function () {
      const mobileInput = document.getElementById("login-mobile-number");
      const loginMessage = document.getElementById("login-message");
      const mobileNumber = mobileInput.value.trim();

      if (!/^09\d{9}$/.test(mobileNumber)) {
        loginMessage.textContent = "Please enter a valid 11-digit mobile number.";
        return;
      }

      loginSubmitButton.disabled = true;
      loginMessage.textContent = "Checking your account...";

      try {
        const response = await fetch(
          "http://localhost:3000/api/auth/check-account",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({ mobileNumber })
          }
        );

        const result = await response.json();

        if (response.ok && result.success) {
          loginMessage.textContent =
            "Account found. Identity verification is still required.";
        } else {
          loginMessage.textContent = result.message ||
            "Unable to find an eligible account.";
        }
      } catch (error) {
        console.error("Sign-In account check failed:", error);
        loginMessage.textContent =
          "Cannot connect to the server. Please try again.";
      } finally {
        loginSubmitButton.disabled = false;
      }
    });
  }
});