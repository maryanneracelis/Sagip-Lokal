import { auth, db } from "./firebase.js";

import {
  RecaptchaVerifier,
  signInWithPhoneNumber
} from "https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js";

import {
  doc,
  getDoc,
  setDoc
} from "https://www.gstatic.com/firebasejs/13.0.0/firebase-firestore.js";


let recaptchaVerifier = null;
let confirmationResult = null;
let lastPhoneNumber = "";
let registeredFirstName = "";
let registeredLastName = "";
let registeredBirthday = "";
let loginRecaptchaVerifier = null;
let loginConfirmationResult = null;
let otpPurpose = "register";

console.log("Firebase connected:", !!auth, !!db);
console.log("Sagip Lokal script loaded!");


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

  // Show one page and hide all the others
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

  // Show title page, then language selection after 1 second
  showPage("title");

  setTimeout(function () {
    showPage("language");
  }, 5000);

  // Language selection elements
  const languageButtons = document.querySelectorAll(".language-button");
  const continueButton = document.getElementById("continue-button");
  const languageMessage = document.getElementById("language-message");

  // Mission, Vision, and Objectives content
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
        "Layunin naming bumuo ng mas ligtas at organisadong komunidad kung saan madaling maipapaabot ng mga residente ang kanilang mga alalahanin.",
      objectiveHeading: "LAYUNIN",
      objectiveText:
        "Bumuo ng madaling gamitin na platform para sa pag-uulat ng mga reklamo at sakuna, pagbutihin ang komunikasyon, at suportahan ang mas mabilis na pagtugon.",
      back: "Bumalik",
      understood: "Nauunawaan"
    }
  };

  // Update text based on the selected language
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

      // Open Mission, Vision, and Objectives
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
  
  // Open registration when Register is clicked
  const registerButton = document.getElementById("register-button");

  if (registerButton) {
    registerButton.addEventListener("click", function () {
      showPage("registerName");
    });
  }


  // Registration navigation
  document.querySelectorAll(".back-arrow").forEach(function (button) {
    button.addEventListener("click", function () {
      showPage(button.dataset.back);
    });
  });

 
  // Step 1: Name
  document.getElementById("name-next").addEventListener("click", function () {
    const firstName = document.getElementById("first-name").value.trim();
    const lastName = document.getElementById("last-name").value.trim();

    if (!firstName || !lastName) {
      alert("Please enter your first and last name.");
      return;
    }

    registeredFirstName = firstName;
    registeredLastName = lastName;

    showPage("registerBirthday");
  });



  // Login Page -> Register
  const loginRegisterButton =
      document.getElementById("login-register-button");

  if (loginRegisterButton) {
      loginRegisterButton.addEventListener("click", function () {
          showPage("getStarted");
      });
  }


/* Step 2: Birthday */
const birthdayInput = document.getElementById("birthday");
const birthdayNext = document.getElementById("birthday-next");

// Get today's date in YYYY-MM-DD format
function getTodayDate() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

// Prevent selecting future dates
birthdayInput.max = getTodayDate();

// Set a reasonable earliest birthday
birthdayInput.min = "1900-01-01";

birthdayNext.addEventListener("click", function () {
  const birthday = birthdayInput.value;

  if (!birthday) {
    alert("Please enter your birthday.");
    birthdayInput.focus();
    return;
  }

  // Check that the date follows YYYY-MM-DD
  const dateParts = birthday.split("-");

  if (dateParts.length !== 3 || dateParts[0].length !== 4) {
    alert("Please enter a valid birthday.");
    birthdayInput.focus();
    return;
  }

  const year = Number(dateParts[0]);
  const month = Number(dateParts[1]);
  const day = Number(dateParts[2]);

  // Check the year range
  if (year < 1900 || year > new Date().getFullYear()) {
    alert("Please enter a valid birth year.");
    birthdayInput.focus();
    return;
  }

  // Check whether the date actually exists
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

  // Reject future birthdays
  if (birthday > getTodayDate()) {
    alert("Birthday cannot be in the future.");
    birthdayInput.focus();
    return;
  }


  // Birthday is valid
  registeredBirthday = birthday;

  showPage("registerMobile");
});



// Step 3: Mobile number
const mobileInput = document.getElementById("mobile-number");
const mobileNext = document.getElementById("mobile-next");
const mobileMessage = document.getElementById("mobile-message");

mobileInput.addEventListener("input", function () {
  this.value = this.value.replace(/\D/g, "").slice(0, 11);
  mobileMessage.textContent = "";
});

mobileNext.addEventListener("click", async function () {
  const mobileNumber = mobileInput.value.trim();

  if (!/^09\d{9}$/.test(mobileNumber)) {
    mobileMessage.textContent =
      "Enter a valid 11-digit Philippine mobile number starting with 09.";
    mobileInput.focus();
    return;
  }

  // Convert 09XXXXXXXXX to +639XXXXXXXXX
  const phoneNumber = "+63" + mobileNumber.slice(1);
  lastPhoneNumber = phoneNumber;

  mobileMessage.textContent = "Preparing phone verification...";
  mobileNext.disabled = true;

  try {
    if (!recaptchaVerifier) {
      recaptchaVerifier = new RecaptchaVerifier(
        auth,
        "recaptcha-container",
        { size: "invisible" }
      );
    }

    await recaptchaVerifier.render();

    otpPurpose = "register";

    confirmationResult = await signInWithPhoneNumber(
      auth,
      phoneNumber,
      recaptchaVerifier
    );

    mobileMessage.textContent = "Verification code sent! Check your SMS.";
    showPage("registerOtp");
  } catch (error) {
    console.error("Phone verification error:", error);
    mobileMessage.textContent =
      error.code === "auth/invalid-phone-number"
        ? "Please check your mobile number."
        : "Could not send the code. Please try again.";
  } finally {
    mobileNext.disabled = false;
  }
});


/* Step 4: Verify the real Firebase SMS code */
const otpInputs = document.querySelectorAll(
  "#register-otp-page .otp-digit"
);
const otpMessage = document.getElementById("otp-message");
const verifyOtpButton = document.getElementById("verify-otp");

otpInputs.forEach((input, index) => {
  input.addEventListener("input", function () {
    this.value = this.value.replace(/\D/g, "").slice(0, 1);
    otpMessage.textContent = "";

    if (this.value && index < otpInputs.length - 1) {
      otpInputs[index + 1].focus();
    }
  });
});


verifyOtpButton.addEventListener("click", async function () {
  const otp = Array.from(otpInputs)
    .map(input => input.value)
    .join("");

  if (!/^\d{6}$/.test(otp)) {
    otpMessage.textContent = "Please enter all six digits.";
    return;
  }

  const activeConfirmationResult =
    otpPurpose === "login"
      ? loginConfirmationResult
      : confirmationResult;

  if (!activeConfirmationResult) {
    console.error("Missing confirmation result:", {
      otpPurpose,
      hasLoginResult: !!loginConfirmationResult,
      hasRegistrationResult: !!confirmationResult
    });

    otpMessage.textContent =
      "Please request a verification code first.";
    return;
  }

  verifyOtpButton.disabled = true;
  otpMessage.textContent = "Verifying your code...";

  
try {
  const result = await activeConfirmationResult.confirm(otp);
  const user = result.user;

  console.log("Phone verified:", user.uid);

  if (otpPurpose === "login") {
    // Check whether this user has a registered profile.
    const profileSnapshot = await getDoc(
      doc(db, "users", user.uid)
    );

    if (!profileSnapshot.exists()) {
      otpMessage.textContent =
        "Your phone is verified, but no profile was found. Please register first.";
      return;
    }

    console.log("Existing user profile found.");

    otpMessage.textContent =
      "Login successful! Homepage navigation will be connected when the page is ready.";

    // We'll connect the homepage redirect once its page ID is available.
    return;
  }

  // Registration flow: save the new user's profile.
  await setDoc(doc(db, "users", user.uid), {
    firstName: registeredFirstName,
    lastName: registeredLastName,
    birthday: registeredBirthday,
    phoneNumber: user.phoneNumber,
    createdAt: new Date().toISOString()
  });

    console.log("User profile saved successfully.");

    otpMessage.textContent = "";
    document
      .getElementById("confirmation-overlay")
      .classList.remove("hidden");

  } catch (error) {
    console.error("OTP verification or profile error:", error);

    otpMessage.textContent =
      "Verification or profile lookup failed. Please check the code and try again.";

  } finally {
    verifyOtpButton.disabled = false;
  }

});




/* Resend Code */
const clearOtpButton = document.getElementById("resend-otp");

if (clearOtpButton) {
  clearOtpButton.addEventListener("click", async function () {
    const isLogin = otpPurpose === "login";

    // Choose the correct phone number and reCAPTCHA verifier.
    const rawPhoneNumber = isLogin
    ? document.getElementById("login-mobile-number").value.trim()
    : lastPhoneNumber;

    let phoneNumber = rawPhoneNumber.replace(/[\s()-]/g, "");

    if (/^09\d{9}$/.test(phoneNumber)) {
      phoneNumber = "+63" + phoneNumber.substring(1);
    } else if (/^639\d{9}$/.test(phoneNumber)) {
      phoneNumber = "+" + phoneNumber;
    }

    const verifier = isLogin
      ? loginRecaptchaVerifier
      : recaptchaVerifier;

    if (!phoneNumber || !verifier) {
      otpMessage.textContent =
        "Please return to the mobile number step and try again.";
      return;
    }

    clearOtpButton.disabled = true;
    otpMessage.textContent = "Requesting a new verification code...";

    try {
      const newConfirmationResult = await signInWithPhoneNumber(
        auth,
        phoneNumber,
        verifier
      );

      // Save the result in the correct variable.
      if (isLogin) {
        loginConfirmationResult = newConfirmationResult;
      } else {
        confirmationResult = newConfirmationResult;
      }

      otpInputs.forEach((input) => {
        input.value = "";
      });

      otpMessage.textContent =
        "A new verification session is ready. Check your SMS if using a real number.";

      otpInputs[0].focus();
    } catch (error) {
      console.error("Resend verification error:", error.code, error.message);

      otpMessage.textContent =
        `Could not resend: ${error.code || error.message}`;
      } finally {
      clearOtpButton.disabled = false;
    }
  });
}


  // Close confirmation and redirect to login page
  document
    .getElementById("confirmation-login")
    .addEventListener("click", function () {
      document
        .getElementById("confirmation-overlay")
        .classList.add("hidden");

      showPage("login");
    });

/* Redirect "I already have an account" buttons to Login */
document
  .querySelectorAll(".login-button, .register-login")
  .forEach(function (button) {
    button.addEventListener("click", function () {
      showPage("login");
    });
  });

  
  // Login: request a verification code
  const loginMobileInput = document.getElementById("login-mobile-number");
  const loginSubmit = document.getElementById("login-submit");
  const loginMessage = document.getElementById("login-message");

  if (loginMobileInput && loginSubmit && loginMessage) {
    loginSubmit.addEventListener("click", async function () {
      const mobileNumber = loginMobileInput.value.trim();

      if (!/^09\d{9}$/.test(mobileNumber)) {
        loginMessage.textContent =
          "Enter a valid 11-digit Philippine mobile number starting with 09.";
        loginMobileInput.focus();
        return;
      }

      const phoneNumber = "+63" + mobileNumber.slice(1);

      loginSubmit.disabled = true;
      loginMessage.textContent = "Preparing phone verification...";

      try {
        if (!loginRecaptchaVerifier) {
          loginRecaptchaVerifier = new RecaptchaVerifier(
            auth,
            "login-recaptcha-container",
            { size: "invisible" }
          );
        }

        await loginRecaptchaVerifier.render();

      otpPurpose = "login";
      
      loginConfirmationResult = await signInWithPhoneNumber(
        auth,
        phoneNumber,
        loginRecaptchaVerifier
      );

      updateOtpHeader();

      // Clear any digits left from a previous registration.
      otpInputs.forEach(input => {
        input.value = "";
      });

      loginMessage.textContent = "Verification code sent! Check your SMS.";
      showPage("registerOtp");
      otpInputs[0].focus();


      } catch (error) {
        console.error("Login phone verification error:", error);

        loginMessage.textContent =
          "Could not start verification. Please check the number and try again.";
      } finally {
        loginSubmit.disabled = false;
      }
    });
  }

  function updateOtpHeader() {
  const otpPage = document.getElementById("register-otp-page");

  if (!otpPage) return;

  const isLogin = otpPurpose === "login";
  const backButton = otpPage.querySelector(".back-arrow");
  const headerBanner = otpPage.querySelector(".register-banner");

  otpPage.classList.toggle("login-otp-mode", isLogin);

  if (backButton) {
    backButton.style.display = isLogin ? "none" : "";
  }

  if (headerBanner) {
    headerBanner.style.display = isLogin ? "none" : "";
  }
}

});