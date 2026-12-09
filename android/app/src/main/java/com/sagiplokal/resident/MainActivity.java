package com.sagiplokal.resident;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SaveDocumentPlugin.class);
        registerPlugin(ResidentSessionPlugin.class);
        registerPlugin(EmergencyDialerPlugin.class);
        if ((BuildConfig.DEBUG && BuildConfig.RESIDENT_FINGERPRINT_DEBUG)
                || (!BuildConfig.DEBUG && BuildConfig.RESIDENT_FINGERPRINT_ENABLED)) {
            registerPlugin(ResidentFingerprintPlugin.class);
        }
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript(
                    "window.SagipApi?.handleAndroidBack() === true",
                    handled -> {
                        if ("true".equals(handled) || isFinishing()) return;
                        setEnabled(false);
                        try {
                            getOnBackPressedDispatcher().onBackPressed();
                        } finally {
                            setEnabled(true);
                        }
                    }
                );
            }
        });
    }

    Intent takeLaunchPushIntent() {
        Intent intent = getIntent();
        if (intent == null || !intent.hasExtra(ResidentMessagingService.SESSION_BINDING)) return null;
        Intent notification = new Intent(intent);
        intent.removeExtra(ResidentMessagingService.SESSION_BINDING);
        intent.removeExtra("google.message_id");
        return notification;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        String key = ResidentMessagingService.SESSION_BINDING;
        if (intent != null && intent.hasExtra(key) &&
            !ResidentSessionPlugin.matchesPushSession(this, intent.getStringExtra(key))) {
            intent.removeExtra("google.message_id");
        }
        super.onNewIntent(intent);
    }
}
