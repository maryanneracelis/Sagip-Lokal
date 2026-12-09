package com.sagiplokal.resident;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.FirebaseApp;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.MessageDigest;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "ResidentSession")
public class ResidentSessionPlugin extends Plugin {
    private static final String KEY_ALIAS = "sagip-resident-session";
    private static final String TOKEN = "encrypted-token";

    static final Object PUSH_SESSION_LOCK = new Object();

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("resident-session", Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(KEY_ALIAS, null);
        if (existing != null) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    @PluginMethod
    public void store(PluginCall call) {
        String token = call.getString("token");
        if (token == null || token.isEmpty()) {
            call.reject("Missing session.");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key());
            String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
            String encrypted = Base64.encodeToString(
                cipher.doFinal(token.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
            synchronized (PUSH_SESSION_LOCK) {
                String previous = readToken(getContext());

                if (!preferences(getContext()).edit()
                    .putString(TOKEN, iv + "." + encrypted).commit()) {
                    throw new GeneralSecurityException("Storage failed");
                }

                if (!token.equals(previous)) {
                    getContext()
                        .getSystemService(NotificationManager.class)
                        .cancelAll();
                }
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Unable to store the session.");
        }
    }

    @PluginMethod
    public void read(PluginCall call) {
        try {
            String token = readToken(getContext());
            call.resolve(token == null ? new JSObject() : new JSObject().put("token", token));
        } catch (Exception error) {
            call.reject("Unable to restore the session.");
        }
    }

    private static String readToken(Context context) throws Exception {
        String stored = preferences(context).getString(TOKEN, null);
        if (stored == null) return null;
        String[] parts = stored.split("\\.", 2);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    static boolean matchesPushSession(Context context, String binding) {
        if (binding == null) return false;
        try {
            String token = readToken(context);
            return token != null && MessageDigest.isEqual(
                binding.getBytes(StandardCharsets.UTF_8),
                sha256(sha256(token) + ":resident-push").getBytes(StandardCharsets.UTF_8));
        } catch (Exception error) {
            return false;
        }
    }

    private static String sha256(String value) throws GeneralSecurityException {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder(64);
        for (byte b : digest) {
            hex.append(Character.forDigit((b & 0xff) >>> 4, 16));
            hex.append(Character.forDigit(b & 0xf, 16));
        }
        return hex.toString();
    }

    @PluginMethod
    public void takePushTarget(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Intent intent = ((MainActivity) getActivity()).takeLaunchPushIntent();
            JSObject target = new JSObject();
            if (intent != null && matchesPushSession(getContext(),
                    intent.getStringExtra(ResidentMessagingService.SESSION_BINDING))) {
                target.put("reportId", intent.getStringExtra("reportId"));
                target.put("kind", intent.getStringExtra("kind"));
            }
            call.resolve(target);
        });
    }

    @PluginMethod
    public void pushConfigured(PluginCall call) {
        call.resolve(new JSObject().put("configured", !FirebaseApp.getApps(getContext()).isEmpty()));
    }

    @PluginMethod
    public void clear(PluginCall call) {
        synchronized (PUSH_SESSION_LOCK) {
            if (!preferences(getContext()).edit().remove(TOKEN).commit()) {
                call.reject("Unable to clear the session.");
                return;
            }
            getContext().getSystemService(NotificationManager.class).cancelAll();
        }
        call.resolve();
    }
}
