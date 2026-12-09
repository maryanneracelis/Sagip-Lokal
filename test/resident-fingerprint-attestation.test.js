const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const {
    verifyAndroidAttestation
} = require("../resident-fingerprint-attestation");

const { publicKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1"
});

const credential = {
    proof: crypto.randomBytes(32).toString("hex"),
    publicKey: publicKey.export({
        type: "spki",
        format: "der"
    }).toString("base64")
};

test("rejects missing attestation", async () => {
    assert.equal(
        await verifyAndroidAttestation(credential),
        false
    );
});

test("rejects empty certificate chain", async () => {
    assert.equal(
        await verifyAndroidAttestation({
            ...credential,
            attestationChain: []
        }),
        false
    );
});

test("rejects forged certificate chain", async () => {
    assert.equal(
        await verifyAndroidAttestation({
            ...credential,
            attestationChain: ["AAAA", "BBBB", "CCCC"]
        }),
        false
    );
});

test("rejects malformed enrollment challenge", async () => {
    assert.equal(
        await verifyAndroidAttestation({
            ...credential,
            proof: "invalid",
            attestationChain: ["AAAA", "BBBB", "CCCC"]
        }),
        false
    );
});

test("rejects oversized certificate chain", async () => {
    assert.equal(
        await verifyAndroidAttestation({
            ...credential,
            attestationChain: Array(11).fill("AAAA")
        }),
        false
    );
});