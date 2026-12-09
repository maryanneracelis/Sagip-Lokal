"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { X509Certificate } = require("node:crypto");

const securityDir = path.join(__dirname, "security");

let revocationCache;
let revocationRequest;
let activeChecks = 0;

async function getRevokedSerials() {
    if (
        revocationCache &&
        Date.now() < revocationCache.expires
    ) {
        return revocationCache.serials;
    }

    if (!revocationRequest) {
        revocationRequest = (async () => {
            const response = await fetch(
                "https://android.googleapis.com/attestation/status",
                {
                    signal: AbortSignal.timeout(10000),
                    redirect: "error"
                }
            );

            if (!response.ok) {
                throw new Error("Revocation list unavailable");
            }

            const data = await response.json();

            if (
                !data.entries ||
                typeof data.entries !== "object" ||
                Array.isArray(data.entries)
            ) {
                throw new Error("Invalid revocation list");
            }

            const serials = Object.keys(data.entries);

            if (
                serials.length > 1000000 ||
                serials.some(s => !/^[a-f0-9]+$/i.test(s))
            ) {
                throw new Error("Invalid certificate serials");
            }

            revocationCache = {
                serials: serials.map(s =>
                    BigInt("0x" + s).toString(16)
                ),
                expires: Date.now() + 15 * 60 * 1000
            };

            return revocationCache.serials;
        })().finally(() => {
            revocationRequest = null;
        });
    }

    return revocationRequest;
}

function runVerifier(input) {
    return new Promise(resolve => {
        const classpath = [
            path.join(securityDir, "keyattestation.jar"),
            path.join(securityDir, "lib", "*")
        ].join(path.delimiter);

        const java = process.env.JAVA_HOME
            ? path.join(
                process.env.JAVA_HOME,
                "bin",
                process.platform === "win32"
                    ? "java.exe"
                    : "java"
            )
            : "java";

        const child = spawn(java, [
            "-Xmx128m",
            "-cp",
            classpath,
            "com.android.keyattestation.verifier.SagipAttestationBridge"
        ], {
            shell: false,
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"]
        });

        let output = "";
        let failed = false;

        const timeout = setTimeout(() => {
            failed = true;
            child.kill();
            resolve(false);
        }, 15000);

        child.stdout.on("data", chunk => {
            output += chunk.toString();

            if (output.length > 1024) {
                failed = true;
                child.kill();
            }
        });

        child.stderr.resume();

        child.on("error", () => {
            clearTimeout(timeout);
            resolve(false);
        });

        child.stdin.on("error", () => {
            failed = true;
            child.kill();
        });

        child.on("close", code => {
            clearTimeout(timeout);

            resolve(
                !failed &&
                code === 0 &&
                output.trim() === "VERIFIED"
            );
        });

        child.stdin.end(input);
    });
}

async function verifyAndroidAttestation({
    proof,
    publicKey,
    attestationChain
}) {
    if (activeChecks >= 2) return false;

    activeChecks++;

    try {
        const packageName =
            process.env.RESIDENT_ANDROID_PACKAGE;

        const signingDigest =
            process.env.RESIDENT_ANDROID_SIGNING_SHA256;

        if (
            !packageName ||
            !/^[a-zA-Z0-9_.]+$/.test(packageName) ||
            !/^[a-f0-9]{64}$/i.test(signingDigest || "") ||
            !/^[a-f0-9]{64}$/.test(proof || "") ||
            typeof publicKey !== "string" ||
            !/^[A-Za-z0-9+/]{1,128}={0,2}$/.test(publicKey) ||
            !Array.isArray(attestationChain) ||
            attestationChain.length < 3 ||
            attestationChain.length > 10
        ) {
            return false;
        }

        const chain = attestationChain.map(cert => {
            if (
                typeof cert !== "string" ||
                cert.length > 32768 ||
                !/^[A-Za-z0-9+/]+={0,2}$/.test(cert)
            ) {
                throw new Error("Invalid certificate");
            }

            return new X509Certificate(
                Buffer.from(cert, "base64")
            ).raw.toString("base64");
        });

        const rootsJson = JSON.parse(
            await fs.readFile(
                path.join(
                    securityDir,
                    "android-attestation-roots.json"
                ),
                "utf8"
            )
        );

        const roots = rootsJson.map(cert =>
            new X509Certificate(cert)
                .raw.toString("base64")
        );

        const revoked = await getRevokedSerials();

        const input = [
            packageName,
            Buffer.from(signingDigest, "hex")
                .toString("base64"),
            Buffer.from(proof, "utf8")
                .toString("base64"),
            publicKey,
            String(roots.length),
            ...roots,
            String(revoked.length),
            ...revoked,
            String(chain.length),
            ...chain
        ].join("\n") + "\n";

        return await runVerifier(input);

    } catch {
        return false;
    } finally {
        activeChecks--;
    }
}

module.exports = { verifyAndroidAttestation };