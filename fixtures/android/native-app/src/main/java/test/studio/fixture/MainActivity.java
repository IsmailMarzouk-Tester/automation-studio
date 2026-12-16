package test.studio.fixture;

import android.app.Activity;
import android.os.Bundle;
import android.text.InputType;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

public class MainActivity extends Activity {
    private LinearLayout layout;
    private String screen;
    private String savedName = "Original";

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        home();
    }

    private void page(String title) {
        screen = title;
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        int padding = (int) (24 * getResources().getDisplayMetrics().density);
        layout.setPadding(padding, padding * 2, padding, padding);
        setContentView(layout);
        TextView heading = new TextView(this);
        heading.setText(title);
        heading.setTextSize(24);
        layout.addView(heading);
    }

    private void button(String label, String id, Runnable action) {
        Button button = new Button(this);
        button.setText(label);
        button.setContentDescription(id);
        button.setOnClickListener(view -> action.run());
        layout.addView(button);
    }

    private EditText field(int id, String hint, String value) {
        EditText field = new EditText(this);
        field.setId(id);
        field.setSingleLine(true);
        field.setInputType(InputType.TYPE_CLASS_TEXT);
        field.setHint(hint);
        field.setText(value);
        layout.addView(field);
        return field;
    }

    private void home() {
        page("Studio QA Fixture");
        button("Profile", "profile", this::profile);
        button("Sign in", "login", this::login);
        button("About", "about", this::about);
    }

    private void profile() {
        page("Profile");
        EditText name = field(R.id.name, "Display name", savedName);
        button("Save", "save", () -> {
            if (BuildConfig.PERSISTS_NAME) savedName = name.getText().toString();
            home();
        });
    }

    private void login() {
        page("Sign in");
        field(R.id.username, "Username", "");
        TextView status = new TextView(this);
        status.setContentDescription("status");
        button("Submit", "submit", () -> status.setText("Sign-in required"));
        layout.addView(status);
    }

    private void about() {
        page("About");
        TextView version = new TextView(this);
        version.setText("1.0");
        version.setContentDescription("version");
        layout.addView(version);
    }

    @Override public void onBackPressed() {
        if ("Studio QA Fixture".equals(screen)) super.onBackPressed();
        else home();
    }
}
