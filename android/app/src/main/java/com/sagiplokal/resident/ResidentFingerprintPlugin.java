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
    private String pendingSetupAlias;
    private String pendingSetupMobile;
    private String pendingSetupResident;

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences("sagip-resident-fingerprint", Context.MODE_PRIVATE);
    }

    private void migrateLegacyCredential() {
        SharedPreferences prefs = preferences();

        String mobile = prefs.getString("mobileNumber", null);
        String id = prefs.getString("credentialId", null);
        String alias = prefs.getString("keyAlias", ACTIVE_KEY);

        if (mobile == null || !mobile.matches("09[0-9]{9}") ||
            id == null) return;

        String prefix = "account." + mobile + ".";

        SharedPreferences.Editor editor = prefs.edit();

        if (!prefs.contains(prefix + "credentialId")) {
            editor.putString(prefix + "credentialId", id);
            editor.putString(prefix + "keyAlias", alias);
        } else if (!id.equals(prefs.getString(
                prefix + "credentialId", null))) {
            throw new IllegalStateException(
                "Conflicting fingerprint credentials.");
        }

        if (!editor.remove("credentialId")
            .remove("mobileNumber")
            .remove("keyAlias").commit()) {
            throw new IllegalStateException(
                "Unable to migrate fingerprint credential.");
        }
    }

    private String accountPrefix(String mobile) {
        return "account." + mobile + ".";
    }

    private String selectMobile(PluginCall call) {
        migrateLegacyCredential();

        String mobile = call.getString("mobileNumber");
        String residentId = call.getString("residentId");
        String credentialId = call.getString("credentialId");

        if (mobile == null || mobile.isEmpty()) {
            String selected = null;

            for (String key : preferences().getAll().keySet()) {
                if (!key.matches(
                    "account\\.09[0-9]{9}\\.credentialId")) continue;

                String candidate = key.split("\\.")[1];
                String prefix = accountPrefix(candidate);

                if (credentialId != null && !credentialId.equals(
                    preferences().getString(
                        prefix + "credentialId", null))) continue;

                if (residentId != null && !residentId.equals(
                    preferences().getString(
                        prefix + "residentId", null))) continue;

                if (selected != null) return null;

                selected = candidate;
            }

            mobile = selected;
        }

        if (mobile == null ||
            !mobile.matches("09[0-9]{9}")) return null;

        String prefix = accountPrefix(mobile);

        String storedResident = preferences().getString(
            prefix + "residentId", null);

        String storedCredential = preferences().getString(
            prefix + "credentialId", null);

        if (residentId != null && storedResident != null &&
            !residentId.equals(storedResident)) return null;

        if (credentialId != null &&
            !credentialId.equals(storedCredential)) return null;

        return mobile;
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
        try {
            String mobile = selectMobile(call);

            JSObject result = new JSObject()
                .put("availability", availability());

            if (mobile != null) {
                String prefix = accountPrefix(mobile);

                result.put("mobileNumber", mobile);
                result.put("credentialId", preferences()
                    .getString(prefix + "credentialId", null));
                result.put("residentId", preferences()
                    .getString(prefix + "residentId", null));
            } else {
                int count = 0;

                for (String key : preferences().getAll().keySet()) {
                    if (key.matches(
                        "account\\.09[0-9]{9}\\.credentialId")) {
                        count++;
                    }
                }

                result.put("requiresMobileNumber",
                    call.getString("mobileNumber") == null &&
                    count > 1);
            }

            call.resolve(result);

        } catch (Exception error) {
            call.reject("Unable to read fingerprint settings.");
        }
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
            String credentialId = call.getString("credentialId");
            String mobile = selectMobile(call);

            if (credentialId == null || mobile == null) {
                call.reject("No matching fingerprint credential.");
                return;
            }

            String prefix = accountPrefix(mobile);

            String alias = preferences().getString(
                prefix + "keyAlias", null);

            if (!credentialId.equals(preferences().getString(
                prefix + "credentialId", null))) {
                call.reject("Fingerprint credential does not match.");
                return;
            }

            if (!preferences().edit()
                .remove(prefix + "credentialId")
                .remove(prefix + "residentId")
                .remove(prefix + "keyAlias")
                .commit()) {
                throw new IllegalStateException(
                    "Unable to remove fingerprint settings.");
            }

            if (alias != null) {
                keys().deleteEntry(alias);
            }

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
            final String keyAlias;

            try {
                String mobile = selectMobile(call);

                if (mobile == null) {
                    call.reject("Select a valid fingerprint account.");
                    return;
                }

                String prefix = accountPrefix(mobile);

                if (enroll) {
                    String resident = call.getString("residentId");

                    if (resident == null ||
                        !resident.matches("[0-9]+")) {
                        call.reject("Invalid resident account.");
                        return;
                    }

                    if (preferences().contains(
                        prefix + "credentialId")) {
                        call.reject("Fingerprint is already enabled.");
                        return;
                    }

                    if (pendingSetupAlias != null) {
                        call.reject("Another fingerprint setup is pending.");
                        return;
                    }

                    keyAlias = "sagip-fingerprint-" +
                        java.util.UUID.randomUUID().toString();

                    pendingSetupAlias = keyAlias;
                    pendingSetupMobile = mobile;
                    pendingSetupResident = resident;
                    setupVerified = false;

                } else {
                    String credentialId =
                        call.getString("credentialId");

                    if (credentialId == null ||
                        !credentialId.equals(preferences()
                            .getString(prefix + "credentialId", null))) {
                        call.reject("Fingerprint credential does not match.");
                        return;
                    }

                    keyAlias = preferences().getString(
                        prefix + "keyAlias", null);

                    if (keyAlias == null) {
                        call.reject("Fingerprint key is unavailable.",
                            "FINGERPRINT_KEY");
                        return;
                    }
                }

            } catch (Exception error) {
                call.reject("Unable to select fingerprint account.");
                return;
            }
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
        String resident = call.getString("residentId");

        if (!enabled() || !setupVerified ||
            pendingSetupAlias == null ||
            id == null ||
            !id.matches("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}") ||
            mobile == null ||
            !mobile.equals(pendingSetupMobile) ||
            resident == null ||
            !resident.equals(pendingSetupResident)) {

            call.reject("Fingerprint setup did not complete.");
            return;
        }

        String prefix = accountPrefix(mobile);

        if (preferences().contains(prefix + "credentialId")) {
            call.reject("Fingerprint is already enabled.");
            return;
        }

        if (!preferences().edit()
            .putString(prefix + "credentialId", id)
            .putString(prefix + "residentId", resident)
            .putString(prefix + "keyAlias", pendingSetupAlias)
            .commit()) {

            call.reject("Unable to save fingerprint setup.");
            return;
        }

        setupVerified = false;
        pendingSetupAlias = null;
        pendingSetupMobile = null;
        pendingSetupResident = null;

        call.resolve();
    }

    @PluginMethod
    public void discardSetup(PluginCall call) {
        String mobile = call.getString("mobileNumber");
        String resident = call.getString("residentId");

        if (pendingSetupAlias == null) {
            call.resolve();
            return;
        }

        if (prompt != null ||
            mobile == null ||
            !mobile.equals(pendingSetupMobile) ||
            resident == null ||
            !resident.equals(pendingSetupResident)) {

            call.reject("Fingerprint setup does not match.");
            return;
        }

        try {
            keys().deleteEntry(pendingSetupAlias);

            setupVerified = false;
            pendingSetupAlias = null;
            pendingSetupMobile = null;
            pendingSetupResident = null;

            call.resolve();

        } catch (Exception error) {
            call.reject("Unable to discard fingerprint setup.");
        }
    }
}
