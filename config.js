const LOCATION_SETTINGS = Object.freeze({
    phase: "Phase III",
    barangay: (process.env.DESIGNATED_BARANGAY || "Yakal").trim(),
    municipality: (process.env.DESIGNATED_MUNICIPALITY || "Silang").trim(),
    province: (process.env.DESIGNATED_PROVINCE || "Cavite").trim(),
    country: (process.env.DESIGNATED_COUNTRY || "Philippines").trim()
});

module.exports = { LOCATION_SETTINGS };
