package com.example.template;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.widget.Button;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Minimal test GUI: shows a label, device info and a button.
 * Each tap increments the counter and shows a toast — enough to
 * prove the activity, layout and resources all work.
 */
public class MainActivity extends Activity {

    private int clickCount = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        final TextView status = findViewById(R.id.status_text);
        final TextView info = findViewById(R.id.info_text);
        Button testButton = findViewById(R.id.test_button);

        info.setText(getString(R.string.device_info,
                Build.VERSION.RELEASE, Build.VERSION.SDK_INT));

        testButton.setOnClickListener(v -> {
            clickCount++;
            status.setText(getString(R.string.clicks_format, clickCount));
            Toast.makeText(this, R.string.toast_ok, Toast.LENGTH_SHORT).show();
        });
    }
}
