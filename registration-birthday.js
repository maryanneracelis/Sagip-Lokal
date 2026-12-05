(function () {
    const manilaCalendar = new Intl.DateTimeFormat("en", {
        timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit"
    });

    function calendarDate(now) {
        const parts = Object.fromEntries(manilaCalendar.formatToParts(now).map(part => [part.type, part.value]));
        return { date: `${parts.year}-${parts.month}-${parts.day}`, year: Number(parts.year) };
    }

    function latestEligibleBirthday(now = new Date()) {
        const { date, year } = calendarDate(now);
        const cutoff = `${year - 18}${date.slice(4)}`;
        return cutoff.endsWith("-02-29") ? cutoff.slice(0, -2) + "28" : cutoff;
    }

    function validateBirthday(value, now = new Date()) {
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1900-01-01") return "invalid";
        const date = new Date(value + "T00:00:00Z");
        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value || value > calendarDate(now).date) return "invalid";
        return value > latestEligibleBirthday(now) ? "underage" : "eligible";
    }

    const rules = { latestEligibleBirthday, validateBirthday };
    if (typeof module === "object" && module.exports) module.exports = rules;
    else window.SagipBirthday = rules;
})();
