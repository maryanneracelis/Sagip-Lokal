package com.sagiplokal.resident;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "EmergencyDialer")
public class EmergencyDialerPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String number = call.getString("number");
        if (number == null || !number.matches("911|\\+?[0-9]{7,15}")) {
            call.reject("Invalid dialer number.");
            return;
        }

        try {
            getActivity().startActivity(new Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null)));
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException error) {
            call.reject("No dialer is available.", error);
        }
    }
}
