(function () {
    function normalizeRegistrationMobile(value) {
        if (typeof value !== "string") return null;

        const match = /^(?:0|\+?63)?(9\d{9})$/.exec(value.trim());
        return match ? `0${match[1]}` : null;
    }

    if (typeof module === "object" && module.exports) {
        module.exports = normalizeRegistrationMobile;
    } else {
        window.normalizeRegistrationMobile = normalizeRegistrationMobile;
    }
})();
