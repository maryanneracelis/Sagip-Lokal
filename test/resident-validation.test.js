const assert = require("node:assert/strict");
const { test } = require("node:test");
const rules = require("../resident-validation");

test("accepts Filipino and international names and rejects unsupported characters", () => {
    for (const name of ["Maria", " Mary Anne ", "Juan Carlos", "Dela Cruz", "De Los Santos", "Ni\u00f1o",
        "Pe\u00f1a", "Jos\u00e9", "Anne-Marie", "O'Connor", "O\u2019Connor", "Jose\u0301", "Juan Cruz Jr."]) {
        assert.equal(rules.isName(name), true, name);
    }
    for (const name of ["12345", "Maria123", "123Maria", "Mar1a", "Mary4Anne", "Juan 123",
        "Anne2", "Maria@", "John#", "Maria\u00b2", "Juan\u{1f642}", "---", "   "]) {
        assert.equal(rules.isName(name), false, name);
    }
});

test("applies strict local phone, home address and jurisdiction formats", () => {
    for (const value of ["09123456789", "09912345678"]) assert.equal(rules.isMobile(value), true);
    for (const value of ["0912345678", "091234567890", "08123456789", "09123ABCDE", "+639123456789", "09123456789 "]) {
        assert.equal(rules.isMobile(value), false, value);
    }
    for (const value of ["1", "12", "00", "99"]) assert.equal(rules.isAddressNumber(value), true);
    for (const value of ["123", "4567", "A1", "2B", "1.5", "-5", " 1", "1 2", "", "2\uFE0F\u20E3", 12]) {
        assert.equal(rules.isAddressNumber(value), false, String(value));
    }
    assert.deepEqual(rules.parseHome("Block 03 Lot 7").slice(1), ["03", "7"]);
    const location = rules.defaultLocation;
    assert.equal(rules.isIncidentLocation(rules.incidentLocation(location), location), true);
    for (const value of ["Yakal", "Phase III, Barangay Yakal, Tanza Cavite", "Phase III, Barangay Yakal, Silang Cebu",
        "Phase III, Barangay Yakal, Silang Cavite Canada", "Phase III, Barangay San Jose, Silang Cavite", ""]) {
        assert.equal(rules.isIncidentLocation(value, location), false, value);
    }
});

test("parses registered Block and Blk addresses without losing leading zeros", () => {
    for (const address of ["Block 05 Lot 08", "Blk 05 Lot 08", "  bLK\t05   lOt  08  ", "BLOCK 05 LOT 08"]) {
        assert.deepEqual(rules.parseRegisteredHome(address)?.slice(1), ["05", "08"], address);
    }
    for (const address of [null, "", "Blk 05", "Lot 08", "Blk 05 Lot", "Blk 123 Lot 08",
        "Blk 05 Lot 123", "Blk 05A Lot 08", "Block05 Lot 08", "Blk 05 Lot 08 Annex"]) {
        assert.equal(rules.parseRegisteredHome(address), null, String(address));
    }
});

test("requires an exact place and the configured jurisdiction in the free-text incident location", () => {
    const jurisdiction = rules.defaultLocation;
    const area = rules.incidentLocation(jurisdiction);
    assert.equal(rules.incidentLocationError(`Court, north entrance, ${area}`, jurisdiction), null);
    assert.equal(rules.incidentLocationError(`Court, ${area} Philippines`, jurisdiction), null);
    assert.equal(rules.incidentLocationError(area, jurisdiction), "OUT_OF_SCOPE");
    assert.equal(rules.incidentLocationError(`, , ${area}`, jurisdiction), "OUT_OF_SCOPE");
    assert.equal(rules.incidentLocationError(`Court, ${area.replace("Cavite", "Cebu")}`, jurisdiction), "OUT_OF_SCOPE");
    assert.equal(rules.incidentLocationError("", jurisdiction), "INVALID_INCIDENT_LOCATION");
    assert.equal(rules.landmarkError(""), null);
    assert.equal(rules.landmarkError("x".repeat(151)), "INVALID_LANDMARK");
});

test("counts description characters consistently and detects emoji sequences", () => {
    for (const length of [1, 499, 500]) assert.equal(rules.descriptionError("é".repeat(length)), null);
    assert.equal(rules.descriptionError("x".repeat(501)), "DESCRIPTION_LIMIT");
    assert.equal(rules.descriptionError(" \r\n "), "REQUIRED_DESCRIPTION");
    assert.equal(rules.descriptionLength("n\r\nñ"), 3);
    assert.equal(rules.descriptionError("Near Block 4, after 8 p.m. - please check!"), null);
    for (const emoji of ["\u{1f600}", "\u{1f1f5}\u{1f1ed}", "\u{1f44d}\u{1f3fd}", "1\uFE0F\u20E3",
        "\u{1f469}\u200d\u{1f4bb}"]) {
        assert.equal(rules.descriptionError("Noise " + emoji), "INVALID_DESCRIPTION");
    }
});
