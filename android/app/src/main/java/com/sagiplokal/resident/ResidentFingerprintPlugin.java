package com.sagiplokal.resident;

import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.hardware.fingerprint.FingerprintManager;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyInfo;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;

@SuppressWarnings("deprecation")
@CapacitorPlugin(name = "ResidentFingerprint")
public class ResidentFingerprintPlugin extends Plugin {
    private static final String ACTIVE_KEY = "sagip-fingerprint-active";
    private static final String SETUP_KEY = "sagip-fingerprint-setup";
    private AlertDialog prompt;
    private CancellationSignal cancellation;
    private PluginCall verification;
    private boolean setupVerified;

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences("sagip-resident-fingerprint", Context.MODE_PRIVATE);
    }

    private KeyStore keys() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    private boolean enabled() {
        return (BuildConfig.DEBUG && BuildConfig.RESIDENT_FINGERPRINT_DEBUG)
            || (!BuildConfig.DEBUG && BuildConfig.RESIDENT_FINGERPRINT_ENABLED);
    }

    private FingerprintManager fingerprints() {
        return getContext().getSystemService(FingerprintManager.class);
    }

    private String availability() {
        if (!enabled()) return "disabled";
        FingerprintManager manager = fingerprints();
        if (manager == null || !manager.isHardwareDetected()) return "unsupported";
        return manager.hasEnrolledFingerprints() ? "ready" : "not-enrolled";
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(new JSObject().put("availability", availability())
            .put("credentialId", preferences().getString("credentialId", null))
            .put("mobileNumber", preferences().getString("mobileNumber", null)));
    }

    @PluginMethod
    public void create(PluginCall call) {
        authenticate(call, true);
    }

    @PluginMethod
    public void sign(PluginCall call) {
        authenticate(call, false);
    }

    @PluginMethod
    public void forget(PluginCall call) {
        if (!enabled() || prompt != null) {
            call.reject("Fingerprint settings are unavailable.");
            return;
        }
        try {
            keys().deleteEntry(preferences().getString("keyAlias", ACTIVE_KEY));
            preferences().edit().clear().commit();
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to clear fingerprint setup.");
        }
    }

    private void authenticate(PluginCall call, boolean enroll) {
        String challenge = call.getString("challenge");
        if (challenge == null || !challenge.matches("[a-f0-9]{64}")) {
            call.reject("Invalid fingerprint challenge.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (!"ready".equals(availability()) || prompt != null) {
                call.reject("Fingerprint verification is unavailable.");
                return;
            }
            String alias = enroll ? SETUP_KEY : preferences().getString("keyAlias", ACTIVE_KEY);
            if (enroll && alias.equals(preferences().getString("keyAlias", ACTIVE_KEY))) alias = ACTIVE_KEY;
            final String keyAlias = alias;
            try {
                KeyStore store = keys();
                if (enroll) {
                    setupVerified = false;
                    store.deleteEntry(keyAlias);
                    KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(keyAlias, KeyProperties.PURPOSE_SIGN)
                        .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                        .setDigests(KeyProperties.DIGEST_SHA256)
                        .setUserAuthenticationRequired(true)
                        .setInvalidatedByBiometricEnrollment(true)
                            .setAttestationChallenge(
                                challenge.getBytes(StandardCharsets.UTF_8)
                            );
                    if (Build.VERSION.SDK_INT >= 30) {
                        spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
                    } else {
                        spec.setUserAuthenticationValidityDurationSeconds(-1);
                    }
                    KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", "AndroidKeyStore");
                    generator.initialize(spec.build());
                    generator.generateKeyPair();
                }
                PrivateKey privateKey = (PrivateKey) store.getKey(keyAlias, null);
                if (privateKey == null) throw new IllegalStateException("Missing key");
                KeyInfo info = KeyFactory.getInstance("EC", "AndroidKeyStore").getKeySpec(privateKey, KeyInfo.class);
                if (!info.isInsideSecureHardware() || !info.isUserAuthenticationRequirementEnforcedBySecureHardware()) {
                    throw new IllegalStateException("Secure fingerprint-bound key unavailable");
                }
                Signature signature = Signature.getInstance("SHA256withECDSA");
                signature.initSign(privateKey);
                String publicKey = enroll
                    ? Base64.encodeToString(store.getCertificate(keyAlias).getPublicKey().getEncoded(), Base64.NO_WRAP)
                    : null;
                CancellationSignal signal = new CancellationSignal();
                cancellation = signal;
                AlertDialog dialog = new AlertDialog.Builder(getActivity())
                    .setTitle(enroll ? "Confirm your fingerprint" : "Sign in with fingerprint")
                    .setMessage("Touch your phone’s fingerprint sensor.")
                    .setNegativeButton("Cancel", (view, which) -> cancel(call))
                    .setOnCancelListener(view -> cancel(call))
                    .create();
                prompt = dialog;
                verification = call;
                dialog.show();

                // This API invokes the fingerprint sensor only. No generic biometric or device credential prompt.
                fingerprints().authenticate(new FingerprintManager.CryptoObject(signature), signal, 0,
                    new FingerprintManager.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationFailed() {
                            if (prompt == dialog) dialog.setMessage("Fingerprint not recognized. Try again or cancel.");
                        }

                        @Override
                        public void onAuthenticationError(int code, CharSequence message) {
                            if (prompt != dialog) return;
                            finish();
                            call.reject("Fingerprint verification did not complete.", "FINGERPRINT_FAILED");
                        }

                        @Override
                        public void onAuthenticationSucceeded(FingerprintManager.AuthenticationResult result) {
                            if (prompt != dialog) return;
                            finish();
                            try {
                                Signature authorized = result.getCryptoObject().getSignature();
                                authorized.update(challenge.getBytes(StandardCharsets.UTF_8));
                                JSObject response = new JSObject().put("signature",
                                    Base64.encodeToString(authorized.sign(), Base64.NO_WRAP));
                                if (enroll) {
                                    setupVerified = true;
                                    response.put("publicKey", publicKey);

                                    org.json.JSONArray attestationChain =
                                        new org.json.JSONArray();

                                    for (java.security.cert.Certificate certificate :
                                            keys().getCertificateChain(keyAlias)) {

                                        attestationChain.put(
                                            Base64.encodeToString(
                                                certificate.getEncoded(),
                                                Base64.NO_WRAP
                                            )
                                        );
                                    }

                                    response.put("attestationChain", attestationChain);
                                }
                                call.resolve(response);
                            } catch (Exception error) {
                                call.reject("Fingerprint key could not sign the challenge.", "FINGERPRINT_KEY");
                            }
                        }
                    }, null);
            } catch (Exception error) {
                finish();
                call.reject("Secure fingerprint verification is unavailable. Use your SagipLokal passcode.", "FINGERPRINT_KEY");
            }
        });
    }

    private void finish() {
        AlertDialog dialog = prompt;
        prompt = null;
        cancellation = null;
        verification = null;
        if (dialog != null) dialog.dismiss();
    }

    private void cancel(PluginCall call) {
        if (prompt == null) return;
        CancellationSignal signal = cancellation;
        finish();
        if (signal != null) signal.cancel();
        call.reject("Fingerprint verification canceled.", "FINGERPRINT_CANCELED");
    }

    @Override
    protected void handleOnPause() {
        if (verification != null) cancel(verification);
    }

    @PluginMethod
    public void completeSetup(PluginCall call) {
        String id = call.getString("credentialId");
        String mobile = call.getString("mobileNumber");
        if (!enabled() || !setupVerified || id == null || !id.matches("[a-f0-9-]{36}") ||
            mobile == null || !mobile.matches("09[0-9]{9}")) {
            call.reject("Fingerprint setup did not complete.");
            return;
        }
        String previous = preferences().getString("keyAlias", ACTIVE_KEY);
        String next = previous.equals(SETUP_KEY) ? ACTIVE_KEY : SETUP_KEY;
        setupVerified = false;
        if (!preferences().edit().putString("credentialId", id).putString("mobileNumber", mobile)
            .putString("keyAlias", next).commit()) {
            call.reject("Unable to save fingerprint setup.");
            return;
        }
        try { keys().deleteEntry(previous); } catch (Exception ignored) {}
        call.resolve();
    }
}
