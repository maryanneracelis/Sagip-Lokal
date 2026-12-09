package com.android.keyattestation.verifier

import java.io.ByteArrayInputStream
import java.security.cert.CertificateFactory
import java.security.cert.TrustAnchor
import java.security.cert.X509Certificate
import java.util.Base64
import kotlin.system.exitProcess

object SagipAttestationBridge {

    @JvmStatic
    fun main(args: Array<String>) {
        try {
            val reader = System.`in`.bufferedReader()
            val decoder = Base64.getDecoder()
            val factory = CertificateFactory.getInstance("X.509")

            fun readValue(): String =
                reader.readLine() ?: error("Missing input")

            fun certificate(): X509Certificate =
                factory.generateCertificate(
                    ByteArrayInputStream(
                        decoder.decode(readValue())
                    )
                ) as X509Certificate

            val packageName = readValue()
            val signingDigest = decoder.decode(readValue())
            val challenge = decoder.decode(readValue())
            val publicKey = decoder.decode(readValue())

            val rootCount = readValue().toInt()
            require(rootCount in 1..10)

            val roots = (1..rootCount).map {
                TrustAnchor(certificate(), null)
            }.toSet()

            val revokedCount = readValue().toInt()
            require(revokedCount in 0..1000000)

            val revoked = (1..revokedCount).map {
                readValue()
            }.toSet()

            val chainCount = readValue().toInt()
            require(chainCount in 3..10)

            val chain = (1..chainCount).map {
                certificate()
            }

            val verified =
                SagipAttestationVerifier.verifyEnrollment(
                    chain,
                    roots,
                    revoked,
                    challenge,
                    publicKey,
                    packageName,
                    signingDigest
                )

            println(if (verified) "VERIFIED" else "REJECTED")
            exitProcess(if (verified) 0 else 1)

        } catch (e: Exception) {
            println("REJECTED")
            exitProcess(1)
        }
    }
}