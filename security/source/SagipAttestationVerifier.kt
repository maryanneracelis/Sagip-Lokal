package com.android.keyattestation.verifier

import com.google.protobuf.ByteString
import java.math.BigInteger
import java.security.cert.X509Certificate
import java.security.cert.TrustAnchor
import java.time.Instant
import com.android.keyattestation.verifier.challengecheckers.ChallengeMatcher

object SagipAttestationVerifier {

    fun verifyEnrollment(
        chain: List<X509Certificate>,
        trustedRoots: Set<TrustAnchor>,
        revokedSerials: Set<String>,
        challenge: ByteArray,
        expectedPublicKey: ByteArray,
        packageName: String,
        signingDigest: ByteArray
    ): Boolean {

        return try {

            require(chain.size in 3..10)

            val expectedApp = AttestationApplicationId(
                setOf(
                    AttestationPackageInfo(
                        packageName,
                        BigInteger.ZERO
                    )
                ),
                setOf(ByteString.copyFrom(signingDigest))
            )

            var description: KeyDescription? = null

            val logHook = object : LogHook {
                override fun createRequestLog(): VerifyRequestLog {
                    return object : VerifyRequestLog {
                        override fun logKeyDescription(
                            keyDescription: KeyDescription
                        ) {
                            description = keyDescription
                        }
                    }
                }
            }

            val verifier = Verifier(
                trustAnchorsSource = { trustedRoots },
                revokedSerialsSource = { revokedSerials },
                instantSource = { Instant.now() },
                expectedAttestationApplicationId = expectedApp
            )

            val result = verifier.verify(
                chain,
                ChallengeMatcher(
                    ByteString.copyFrom(challenge)
                ),
                log = logHook
            )

            if (result !is VerificationResult.Success) {
                return false
            }

            val key = description ?: return false
            val hardware = key.hardwareEnforced
            val software = key.softwareEnforced

val appId = software.attestationApplicationId
    ?: return false

if (appId.packages.map { it.name }.toSet() != setOf(packageName)) {
    return false
}

if (appId.signatures != setOf(ByteString.copyFrom(signingDigest))) {
    return false
}

            result.publicKey.encoded.contentEquals(
                expectedPublicKey
            ) &&
            result.challenge == ByteString.copyFrom(challenge) &&
            result.securityLevel != SecurityLevel.SOFTWARE &&
            result.deviceLocked &&
            result.verifiedBootState == VerifiedBootState.VERIFIED &&
            hardware.noAuthRequired != true &&
            software.noAuthRequired != true &&
            hardware.userAuthType == BigInteger.valueOf(2) &&
            software.userAuthType == null &&
            hardware.authTimeout == null &&
            software.authTimeout == null &&
            hardware.purposes == setOf(BigInteger.valueOf(2)) &&
            hardware.origin == Origin.GENERATED

        } catch (e: Exception) {
            false
        }
    }
}