(function () {
    const errors = {
        INVALID_NAME: ["Invalid Name", "Please enter a valid name without numbers or unsupported special characters."],
        INVALID_MOBILE: ["Invalid Mobile Number", "Please enter a valid 11-digit mobile number beginning with 09."],
        INVALID_BLOCK: ["Invalid Block Number", "Please enter a valid block number containing no more than 2 digits."],
        INVALID_LOT: ["Invalid Lot Number", "Please enter a valid lot number containing no more than 2 digits."],
        INVALID_ADDRESS: ["Invalid Home Address", "Please enter your home address as Block and Lot numbers."],
        INVALID_INCIDENT_LOCATION: ["Invalid Incident Location", "Enter the exact incident location using at most 300 characters."],
        INVALID_LANDMARK: ["Invalid Landmark", "Enter a landmark using at most 150 characters."],
        REQUIRED_COMPLAINT_DETAILS: ["Missing Complaint Details", "Specify your complaint when selecting Others."],
        INVALID_EMAIL: ["Invalid Email Address", "Please enter a valid email address."],
        INVALID_CHARACTERS: ["Invalid Characters", "Emojis are not allowed in this field. Please remove them and try again."],
        INVALID_DESCRIPTION: ["Invalid Report Description", "Please remove emojis from your report description before continuing."],
        REQUIRED_DESCRIPTION: ["Missing Report Description", "Please provide a description of your complaint before continuing."],
        DESCRIPTION_LIMIT: ["Character Limit Reached", "Your report description must not exceed 500 characters."],
        OUT_OF_SCOPE: ["Out of Scope", "The selected location is outside Barangay Yakal's area of responsibility. SAGIP LOKAL can only accommodate reports within its designated jurisdiction. Please select a valid location or contact the appropriate local authorities."],
        INVALID_FOLLOWUP: ["Submission Failed", "Select SMS or Email for report follow-up."],
        UNVERIFIED_EMAIL: ["Unverified Recovery Email", "Please verify your recovery email before continuing."],
        CONTACT_MISMATCH: ["Submission Failed", "Use the verified contact information from your account."]
    };
    const text = value => typeof value === "string" ? value : "";
    const locationKey = value => text(value).trim().toLowerCase().replace(/[,\s]+/g, " ").trim();
    const defaultLocation = { barangay: "Yakal", phase: "Phase III", municipality: "Silang", province: "Cavite", country: "Philippines" };
    const incidentLocation = config => {
        const { phase, barangay, municipality, province } = { ...defaultLocation, ...config };
        return `${phase}, Barangay ${barangay}, ${municipality} ${province}`;
    };
    const values = {
        errors, defaultLocation, incidentLocation,
        isName: value => text(value).trim().length <= 150 &&
            /^\p{L}[\p{L}\p{M}]*(?:(?: +|['’\u2010\u2011-])\p{L}[\p{L}\p{M}]*)*\.?$/u.test(text(value).trim()),
        isMobile: value => /^09[0-9]{9}$/.test(text(value)),
        isAddressNumber: value => /^[0-9]{1,2}$/.test(text(value)),
        parseHome: value => /^Block ([0-9]{1,2}) Lot ([0-9]{1,2})$/.exec(text(value)),
        parseRegisteredHome: value => /^(?:Block|Blk)\s+([0-9]{1,2})\s+Lot\s+([0-9]{1,2})$/i.exec(text(value).trim()),
        isEmail: value => text(value).length <= 254 && /^[^\s@,;<>:"\\]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(text(value)) && !values.hasEmoji(value),
        hasEmoji: value => /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u20E3\uFE0F]/u.test(text(value)),
        registrationBarangay: (value, config) =>
            locationKey(value).replace(/^barangay /, "") === locationKey(config.barangay),
        isIncidentLocation: (value, config) => {
            const expected = locationKey(incidentLocation(config));
            return [expected, expected + " " + locationKey(config.country)].includes(locationKey(value));
        },
        incidentLocationError(value, config) {
            const location = text(value).trim();
            if (!location || location.length > 300) return "INVALID_INCIDENT_LOCATION";
            if (values.hasEmoji(location)) return "INVALID_CHARACTERS";
            // Require a specific place followed by the configured jurisdiction in the same field.
            const parts = location.split(",");
            for (let separator = 1; separator < parts.length; separator++) {
                if (locationKey(parts.slice(0, separator).join(",")) &&
                    values.isIncidentLocation(parts.slice(separator).join(","), config)) return null;
            }
            return "OUT_OF_SCOPE";
        },
        landmarkError(value) {
            if (value === undefined) return null;
            if (typeof value !== "string" || value.trim().length > 150) return "INVALID_LANDMARK";
            return values.hasEmoji(value) ? "INVALID_CHARACTERS" : null;
        },
        descriptionLength: value => Array.from(text(value).replace(/\r\n?/g, "\n")).length,
        descriptionError(value) {
            if (values.hasEmoji(value)) return "INVALID_DESCRIPTION";
            if (!text(value).trim()) return "REQUIRED_DESCRIPTION";
            if (values.descriptionLength(value) > 500) return "DESCRIPTION_LIMIT";
            return null;
        }
    };
    if (typeof module === "object" && module.exports) module.exports = values;
    else window.SagipValidation = values;
})();
