(function () {
    const localPattern = /^09[0-9]{9}$/;

    function isLocalMobile(value) {
        return typeof value === "string" && localPattern.test(value);
    }

    function normalizeRegistrationMobile(value) {
        if (typeof value !== "string") return null;

        const input = value.trim();
        const canonical = input.replace(/^(?:\+?63)?(9[0-9]{9})$/, "0$1");
        return isLocalMobile(canonical) ? canonical : null;
    }

    normalizeRegistrationMobile.isLocal = isLocalMobile;

    if (typeof module === "object" && module.exports) {
        module.exports = normalizeRegistrationMobile;
    } else {
        window.normalizeRegistrationMobile = normalizeRegistrationMobile;
    }
})();
