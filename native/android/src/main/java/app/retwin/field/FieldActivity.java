package app.retwin.field;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.net.Uri;
import android.opengl.GLSurfaceView;
import android.os.Bundle;
import android.text.Html;
import android.text.InputType;
import android.text.method.LinkMovementMethod;
import android.view.*;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.*;
import com.google.ar.core.ArCoreApk;
import com.google.ar.core.Config;
import com.google.ar.core.Session;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class FieldActivity extends Activity implements FloorRenderer.Callbacks {
    private static final int PICK = 1, CAMERA = 2, SAVE_REPORT = 3;
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private final FloorRenderer renderer = new FloorRenderer(this);
    private GLSurfaceView surface;
    private WebView engine;
    private View intro, controls, cover;
    private Uri source, frozenSource;
    private int shownRevision = -1, exporting = -1;
    private Button start, pick, match, confirm, save, retry, reference;
    private CheckBox useMarks;
    private TextView marksSetup;
    private AimReticle reticle;
    private FieldCanvas.Projection touched;
    private float downX, downY;
    private FloorRenderer.Action captureAction;
    private AlertDialog measurement, approval;
    private final PendingReport report = new PendingReport();
    private static final String UNSAVED = "Save before exiting. Unsaved readings are held in memory and will be lost if you exit or Android closes this app.";
    private TextView reportNotice;
    private TextView summary, status;
    private FieldPlan plan;
    private Session session;
    private boolean active, live, installing, requested, checking;
    private int fileGeneration;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        setContentView(root);
        if (android.os.Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        surface = new GLSurfaceView(this);
        surface.setEGLContextClientVersion(2);
        surface.setRenderer(renderer);
        surface.setOnTouchListener((v, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                downX = event.getX();
                downY = event.getY();
                touched = renderer.projection();
                if (touched != null && !touched.accepts(shownRevision, event.getEventTime())) touched = null;
            } else if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                FieldCanvas.Projection frame = touched;
                touched = null;
                float x = downX, y = downY, radius = dp(24);
                if (frame != null && exporting == -1 && live && renderer.current(frame.revision) &&
                        event.getEventTime() - frame.at < 500 && Math.hypot(x-event.getX(), y-event.getY()) <= dp(10))
                    surface.queueEvent(() -> renderer.tap(frame, x, y, radius));
                v.performClick();
            } else if (event.getActionMasked() != MotionEvent.ACTION_MOVE) touched = null;
            return true;
        });
        root.addView(surface);
        reticle = new AimReticle();
        reticle.setVisibility(View.GONE);
        root.addView(reticle);
        // Independent of the GL render thread, including a blocked Session.update().
        cover = new View(this);
        cover.setBackgroundColor(0xff10151a);
        cover.setClickable(true);
        root.addView(cover);
        surface.onPause();
        LinearLayout field = column();
        field.setBackgroundColor(0xe610151a);
        status = text(field, "Move slowly over the floor.", 16, Color.WHITE);
        text(field, "AR preview · Verify dimensions on site. Save before exit or readings will be lost.", 13, 0xffcbd4e0);
        LinearLayout actions = new LinearLayout(this);
        field.addView(actions);
        reference = action(actions, FloorRenderer.Action.CENTRE.label, () -> {
            FloorRenderer.Action target = captureAction;
            int revision = shownRevision;
            surface.queueEvent(() -> renderer.choose(revision, target));
        });
        match = action(actions, "Find shared walls", () -> {
            int revision = shownRevision;
            surface.queueEvent(() -> renderer.match(revision));
        });
        confirm = action(actions, "Confirm position", this::askToConfirm);
        save = action(actions, "Return field report", () -> {
            int revision = shownRevision;
            surface.queueEvent(() -> renderer.report(revision));
        });
        save.setVisibility(View.GONE);
        LinearLayout extra = new LinearLayout(this);
        field.addView(extra);
        action(extra, "Reset", () -> surface.queueEvent(renderer::reset));
        action(extra, "Close camera", this::closeCamera);
        controls = field;
        controls.setVisibility(View.GONE);
        root.addView(field, new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.WHITE);
        LinearLayout panel = column();
        scroll.addView(panel);
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.return_mark);
        mark.setContentDescription("Retwin Field");
        LinearLayout.LayoutParams markLayout = new LinearLayout.LayoutParams(dp(44), dp(44));
        markLayout.setMargins(dp(6), dp(10), dp(6), dp(10));
        panel.addView(mark, markLayout);
        text(panel, "Place a plan", 32, 0xff17212b);
        text(panel, "On the computer, select Export for phone. Open the .plan.retwin.json file here.", 17, 0xff48525f);
        summary = text(panel, "Please wait for the layout tools.", 16, 0xff154a99);
        reportNotice = text(panel, "", 17, 0xff9b281c);
        reportNotice.setVisibility(View.GONE);
        retry = action(panel, "Save previous report again", this::chooseDestination);
        retry.setVisibility(View.GONE);
        pick = action(panel, "Open plan", () -> startActivityForResult(
            new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK));
        useMarks = new CheckBox(this);
        useMarks.setText("Use two marks");
        useMarks.setTextSize(16);
        useMarks.setTextColor(0xff17212b);
        useMarks.setMinHeight(dp(48));
        useMarks.setVisibility(View.GONE);
        panel.addView(useMarks);
        marksSetup = text(panel, "", 16, 0xff154a99);
        marksSetup.setVisibility(View.GONE);
        start = action(panel, "Start camera", () -> protectReadings(false));
        pick.setEnabled(false);
        start.setEnabled(false);
        TextView quickGuide = text(panel, "Aim at the floor where the centre of the plan belongs. Hold still and set the centre. Then aim along the plan’s right axis (+X). A span of 2 m or more helps. Check the guides before confirming.", 16, 0xff48525f);
        TextView wallGuide = text(panel, "For the same room, show the walls from several positions. Select Find shared walls after you set the floor.", 16, 0xff48525f);
        useMarks.setOnCheckedChangeListener((view, checked) -> {
            marksSetup.setVisibility(checked ? View.VISIBLE : View.GONE);
            quickGuide.setVisibility(checked ? View.GONE : View.VISIBLE);
            wallGuide.setVisibility(checked ? View.GONE : View.VISIBLE);
        });
        text(panel, "The solid line marks the guide. The shaded tape follows the width and side in the plan. Verify positions with independent marks.", 16, 0xff48525f);
        text(panel, "Tap white points to record misses. A miss over the plan target or 6.35 mm stops guidance. A pause, reset or loss of tracking ends the placement and keeps a report ready to save. " + UNSAVED, 16, 0xff48525f);
        TextView notice = text(panel, "", 14, 0xff48525f);
        notice.setText(Html.fromHtml("Retwin uses <a href=\"https://play.google.com/store/apps/details?id=com.google.ar.core\">Google Play Services for AR</a> (ARCore). The <a href=\"https://policies.google.com/privacy\">Google Privacy Policy</a> applies to data that Google collects and processes.", Html.FROM_HTML_MODE_LEGACY));
        notice.setMovementMethod(LinkMovementMethod.getInstance());
        intro = scroll;
        root.addView(scroll);
        loadEngine(root);
    }

    // No JavaScript bridge, remote pages, navigation from imported files or network access.
    // The app bundles the same validator and learned corner matcher as the other clients.
    private void loadEngine(FrameLayout root) {
        engine = new WebView(this);
        engine.getSettings().setAllowFileAccess(false);
        engine.getSettings().setAllowContentAccess(false);
        engine.getSettings().setBlockNetworkLoads(true);
        engine.getSettings().setJavaScriptEnabled(true);
        engine.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        root.addView(engine, new FrameLayout.LayoutParams(1,1));
        engine.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                try {
                    String script = read(getAssets().open("registration.js"));
                    view.evaluateJavascript(script + "\n;['planBinding','recommend','nativeLanes','nativeReport'].every(k=>typeof RetwinRegistration[k]==='function')", value -> {
                        if (!"true".equals(value)) { summary.setText("The layout tools did not start."); return; }
                        pick.setEnabled(true);
                        summary.setText("Choose a plan with floor lines.");
                        if (Intent.ACTION_VIEW.equals(getIntent().getAction())) openFile(getIntent().getData());
                    });
                } catch (IOException ex) {
                    summary.setText("The layout tools are absent. Reinstall Retwin.");
                }
            }
        });
        engine.loadData("<html></html>", "text/html", "utf-8");
    }

    private static String read(InputStream input) throws IOException {
        if (input == null) throw new IOException();
        try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            int len;
            while ((len = in.read(buffer)) != -1) {
                if (out.size() + len > 8*1024*1024) throw new IOException("Plan too large");
                out.write(buffer, 0, len);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private void openFile(Uri uri) {
        if (uri == null || !"content".equals(uri.getScheme())) return;
        int request = ++fileGeneration;
        plan = null;
        source = null;
        summary.setText("Check plan…");
        useMarks.setChecked(false);
        useMarks.setVisibility(View.GONE);
        start.setEnabled(false);
        files.execute(() -> {
            try {
                String text = read(getContentResolver().openInputStream(uri));
                FieldPlan incoming = new FieldPlan(text);
                runOnUiThread(() -> {
                    if (isDestroyed() || request != fileGeneration) return;
                    engine.evaluateJavascript("(p=>[RetwinRegistration.planBinding(p),RetwinRegistration.nativeLanes(p)])(" +
                        JSONObject.quote(text) + ")", lanes -> {
                            if (isDestroyed() || request != fileGeneration) return;
                            files.execute(() -> {
                                try {
                                    JSONArray result = new JSONArray(lanes);
                                    incoming.applyLanes(result.getString(0), result.getString(1));
                                    runOnUiThread(() -> {
                                        if (isDestroyed() || request != fileGeneration) return;
                                        plan = incoming;
                                        if (incoming.marks != null) {
                                            marksSetup.setText(incoming.marks.setup);
                                            useMarks.setVisibility(View.VISIBLE);
                                        }
                                        source = uri;
                                        summary.setText(incoming.name + " · " + incoming.guides.size() + " tape lines");
                                        start.setEnabled(true);
                                    });
                                } catch (Exception ex) {
                                    runOnUiThread(() -> { if (!isDestroyed() && request == fileGeneration) failedImport(); });
                                }
                            });
                        });
                });
            } catch (Exception ex) {
                runOnUiThread(() -> { if (!isDestroyed() && request == fileGeneration) failedImport(); });
            }
        });
    }

    private void failedImport() {
        summary.setText("Cannot open that file. Export a new plan with floor lines under 8 MB.");
        plan = null;
        start.setEnabled(false);
    }

    @Override public void infer(int generation, String walls) {
        runOnUiThread(() -> {
            FieldPlan snapshot = plan;
            if (!live || generation != renderer.revision() || snapshot == null) return;
            engine.evaluateJavascript("RetwinRegistration.recommend(" + JSONObject.quote(snapshot.text) +
                "," + JSONObject.quote(walls) + ")", value -> {
                JSONObject result = null;
                try { result = new JSONObject((String)new JSONTokener(value).nextValue()); }
                catch (Exception ignored) { }
                JSONObject proposal = result;
                if (live && plan == snapshot && generation == renderer.revision())
                    surface.queueEvent(() -> renderer.answer(generation, proposal));
            });
        });
    }

    private final class AimReticle extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);

        AimReticle() {
            super(FieldActivity.this);
            paint.setStyle(Paint.Style.STROKE);
        }

        @Override protected void onDraw(Canvas canvas) {
            float x = getWidth() * .5f, y = FloorRenderer.aimY(getWidth(), getHeight());
            for (int pass = 0; pass < 2; pass++) {
                paint.setStrokeWidth(dp(pass == 0 ? 4 : 2));
                paint.setColor(pass == 0 ? 0xcc10151a : isActivated() ? 0xff70ccff : Color.WHITE);
                canvas.drawCircle(x, y, dp(17), paint);
                canvas.drawLine(x - dp(7), y, x + dp(7), y, paint);
                canvas.drawLine(x, y - dp(7), x, y + dp(7), paint);
            }
        }
    }

    private void dismissInputs() {
        if (measurement != null) measurement.dismiss();
        if (approval != null) approval.dismiss();
    }

    private void askToConfirm() {
        int revision = shownRevision;
        if (!live || !renderer.current(revision) || approval != null) return;
        FieldPlan snapshot = plan;
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("Check " + snapshot.name)
            .setMessage("Is this the actual floor? Check the position and direction against independent marks. " +
                (snapshot.diamonds.isEmpty() ? "" : "Use the centre of each amber diamond. ") +
                "AR gives no accuracy grade.")
            .setNegativeButton("Go back", null)
            .setPositiveButton("I checked both", (d, which) -> {
                if (live && plan == snapshot && renderer.current(revision))
                    surface.queueEvent(() -> renderer.confirm(revision));
            }).create();
        approval = dialog;
        dialog.setOnDismissListener(d -> { if (approval == dialog) approval = null; });
        dialog.show();
    }

    private final Runnable guard = new Runnable() {
        @Override public void run() {
            if (!live) return;
            boolean fresh = renderer.fresh();
            if (!fresh && cover.getVisibility() != View.VISIBLE) {
                dismissInputs();
                cover.setVisibility(View.VISIBLE);
                status.setText("No fresh camera image. Check tracking and place the plan again.");
                reference.setEnabled(false);
                confirm.setEnabled(false);
                match.setEnabled(false);
                save.setEnabled(false);
            }
            if (fresh && renderer.current(shownRevision)) cover.setVisibility(View.GONE);
            controls.postDelayed(this, 75);
        }
    };

    @Override public void status(int revision, String message, boolean canMatch, boolean canConfirm, boolean confirmed,
                                 FloorRenderer.Action action, boolean ready) {
        runOnUiThread(() -> {
            if (!live || renderer.revision() != revision) return;
            if (revision != shownRevision) {
                dismissInputs();
                exporting = -1;
            }
            shownRevision = revision;
            status.setText(message);
            cover.setVisibility(renderer.current(revision) ? View.GONE : View.VISIBLE);
            save.setEnabled(confirmed && exporting == -1);
            reticle.setVisibility(action != null && !canConfirm ? View.VISIBLE : View.GONE);
            reticle.setActivated(ready);
            reticle.invalidate();
            reference.setVisibility(action == null ? View.GONE : View.VISIBLE);
            reference.setEnabled(ready);
            captureAction = action;
            if (action != null) reference.setText(action.label);
            match.setVisibility(canMatch && !canConfirm ? View.VISIBLE : View.GONE);
            confirm.setVisibility(canConfirm ? View.VISIBLE : View.GONE);
            save.setVisibility(confirmed ? View.VISIBLE : View.GONE);
            match.setEnabled(canMatch);
            confirm.setEnabled(canConfirm);
        });
    }

    @Override public int rotation() { return getWindowManager().getDefaultDisplay().getRotation(); }

    @Override public void notice(String message) {
        runOnUiThread(() -> { if (!isDestroyed()) Toast.makeText(this, message, Toast.LENGTH_LONG).show(); });
    }

    @Override public void measure(int revision, int guide, int index) {
        runOnUiThread(() -> {
            if (!live || exporting != -1 || measurement != null || !renderer.current(revision) || !plan.hasPoint(guide,index)) return;
            FieldPlan snapshot = plan;
            EditText input = new EditText(this);
            input.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
            input.setHint("Miss in mm");
            AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(plan.captions.get(guide) + " · Point " + (index + 1))
                .setMessage("Guide " + plan.ids.get(guide) + ". Measure the distance to an independent mark. This observation has no accuracy grade.")
                .setView(input).setNegativeButton("Cancel", null).setPositiveButton("Record", null).create();
            measurement = dialog;
            dialog.setOnDismissListener(d -> { if (measurement == dialog) measurement = null; });
            dialog.show();
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                try {
                    String value = input.getText().toString().trim().replace(',', '.');
                    if (!value.matches("(?:[0-9]+(?:[.][0-9]+)?|[.][0-9]+)")) throw new NumberFormatException();
                    double mm = Double.parseDouble(value);
                    if (!Double.isFinite(mm) || mm < 0 || mm > 1e6) throw new NumberFormatException();
                    if (live && plan == snapshot && renderer.current(revision) && exporting == -1)
                        surface.queueEvent(() -> renderer.record(revision, guide, index, mm));
                    else notice("Point expired. Check tracking again.");
                    dialog.dismiss();
                } catch (NumberFormatException e) { input.setError("Enter a non-negative distance in mm."); }
            });
        });
    }

    private static String reportScript(FieldPlan snapshot, String observation) {
        return "RetwinRegistration.nativeReport(" + JSONObject.quote(snapshot.text) + "," +
            JSONObject.quote(observation) + "," + JSONObject.quote(snapshot.binding()) + ")";
    }

    private static String readReport(FieldPlan snapshot, String value) throws Exception {
        String report = (String)new JSONTokener(value).nextValue();
        if (report == null || report.isEmpty() || !snapshot.ownsReport(report)) throw new IOException();
        return report;
    }

    @Override public void interrupted(Alignment.Snapshot snapshot) {
        runOnUiThread(() -> {
            if (live && !isDestroyed() && renderer.holding(snapshot)) closeCamera();
        });
    }

    private void showReport(FieldPlan snapshot, String label, String message) {
        frozenSource = source;
        reportNotice.setText(message + " " + UNSAVED);
        reportNotice.setVisibility(View.VISIBLE);
        retry.setText(label + " · " + snapshot.name + " · " + snapshot.revision.substring(0,8));
        retry.setVisibility(View.VISIBLE);
        intro.scrollTo(0, 0);
        if (active) reportNotice.announceForAccessibility(reportNotice.getText());
    }

    @Override public void export(int revision, String observation) {
        runOnUiThread(() -> {
            if (!live || !save.isEnabled() || !renderer.current(revision) || measurement != null || exporting != -1) return;
            FieldPlan snapshot = plan;
            exporting = revision;
            save.setEnabled(false);
            engine.evaluateJavascript(reportScript(snapshot, observation), value -> {
                if (exporting != revision || !live || plan != snapshot) return;
                exporting = -1;
                save.setEnabled(renderer.current(revision));
                if (!renderer.current(revision)) return;
                try {
                    String file = readReport(snapshot, value);
                    if (!renderer.current(revision) || !report.prepare(null, file)) return;
                    closeCamera();
                    showReport(snapshot, "Save previous report again", "Ungraded report ready to save.");
                    chooseDestination();
                } catch (Exception e) {
                    notice("Cannot create the report. Check the plan and position.");
                }
            });
        });
    }

    private void hideReport() {
        frozenSource = null;
        retry.setVisibility(View.GONE);
        reportNotice.setVisibility(View.GONE);
    }

    private void chooseDestination() {
        if (!retry.isEnabled()) return;
        if (report.file() == null && report.readings() != null) {
            Alignment.Snapshot snapshot = report.readings();
            retry.setEnabled(false);
            start.setEnabled(false);
            pick.setEnabled(false);
            engine.evaluateJavascript(reportScript(snapshot.plan, snapshot.observation), value -> {
                if (isDestroyed() || snapshot != report.readings()) return;
                finishSaving();
                try {
                    if (report.prepare(snapshot, readReport(snapshot.plan, value)) && active) chooseDestination();
                } catch (Exception ex) {
                    notice("The report is still held in memory. Try saving again before exiting.");
                }
            });
            return;
        }
        if (report.file() == null) return;
        retry.setVisibility(View.VISIBLE);
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                .putExtra(Intent.EXTRA_TITLE, "Retwin-android.report.retwin.json"), SAVE_REPORT);
        } catch (Exception e) { notice("This device cannot open the file picker."); }
    }

    @Override protected void onActivityResult(int id, int result, Intent data) {
        super.onActivityResult(id, result, data);
        if (id == PICK && result == RESULT_OK && data != null) openFile(data.getData());
        if (id == SAVE_REPORT && report.file() != null) {
            String snapshot = report.file();
            Uri uri = data == null ? null : data.getData();
            if (result != RESULT_OK || uri == null) { notice("Report unsaved. Try again before exiting."); return; }
            if (!"content".equals(uri.getScheme()) || uri.equals(frozenSource)) {
                notice("Choose a new file for the report.");
                return;
            }
            retry.setEnabled(false);
            start.setEnabled(false);
            pick.setEnabled(false);
            files.execute(() -> {
                try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                    if (out == null) throw new IOException();
                    out.write(snapshot.getBytes(StandardCharsets.UTF_8));
                } catch (Exception e) {
                    runOnUiThread(this::finishSaving);
                    notice("The report did not save. Check available storage.");
                    return;
                }
                runOnUiThread(() -> {
                    if (report.saved(snapshot)) hideReport();
                    finishSaving();
                });
                notice("Report saved. On the computer, select Import session.");
            });
        }
    }

    private void finishSaving() {
        retry.setEnabled(true);
        pick.setEnabled(!report.pending());
        start.setEnabled(plan != null);
    }

    @Override public void onBackPressed() { handleBack(); }

    private void handleBack() {
        // Back from the camera first ends guidance. The next Back asks
        // before dropping the only in-memory copy.
        if (live) { closeCamera(); return; }
        protectReadings(true);
    }

    private void protectReadings(boolean exit) {
        if (!report.pending()) {
            if (exit) finish();
            else { requested = true; installAndOpen(); }
            return;
        }
        if (!retry.isEnabled()) {
            notice("Wait for the report to finish saving.");
            return;
        }
        new AlertDialog.Builder(this)
            .setTitle(exit ? "Exit with an unsaved report?" : "Start over with an unsaved report?")
            .setMessage(UNSAVED)
            .setNegativeButton("Cancel", null)
            .setNeutralButton("Save", (dialog,which) -> chooseDestination())
            .setPositiveButton(exit ? "Discard and exit" : "Discard and restart", (dialog,which) -> {
                report.discard();
                hideReport();
                if (exit) finish();
                else { requested = true; installAndOpen(); }
            }).show();
    }

    @Override public void onRequestPermissionsResult(int request, String[] names, int[] grants) {
        super.onRequestPermissionsResult(request, names, grants);
        if (request != CAMERA) return;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) installAndOpen();
        else error("Allow camera access in Settings to use the AR preview.");
    }

    @Override protected void onResume() {
        super.onResume();
        active = true;
        if (requested) installAndOpen();
    }

    private void installAndOpen() {
        if (!active || live || checking || plan == null || !requested || report.pending()) return;
        if (session != null) { resumeCamera(); return; }
        checking = true;
        start.setEnabled(false);
        pick.setEnabled(false);
        ArCoreApk.getInstance().checkAvailabilityAsync(this, availability -> runOnUiThread(() -> {
            checking = false;
            if (!requested || !active || isDestroyed()) return;
            if (!availability.isSupported()) {
                error(availability.isUnknown() ? "Cannot check AR support. Try again." : "This device does not support ARCore.");
                return;
            }
            try {
                if (ArCoreApk.getInstance().requestInstall(this, !installing) == ArCoreApk.InstallStatus.INSTALL_REQUESTED) {
                    installing = true;
                    return;
                }
                installing = false;
                if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA);
                    return;
                }
                session = new Session(this);
                Config config = new Config(session);
                config.setPlaneFindingMode(Config.PlaneFindingMode.HORIZONTAL_AND_VERTICAL);
                config.setFocusMode(Config.FocusMode.AUTO);
                session.configure(config);
                resumeCamera();
            } catch (Exception e) { error("Check Google Play Services for AR and camera permission. Try again."); }
        }));
    }

    private void resumeCamera() {
        try {
            session.resume();
            live = true;
            intro.setVisibility(View.GONE);
            controls.setVisibility(View.VISIBLE);
            boolean measured = useMarks.isChecked() && plan.marks != null;
            renderer.open(session, plan, measured);
            status(renderer.revision(), "Move slowly over the floor.", false, false, false,
                measured ? FloorRenderer.Action.MARK_A : FloorRenderer.Action.CENTRE, false);
            surface.onResume();
            controls.post(guard);
            surface.setKeepScreenOn(true);
        } catch (Exception e) { error("The camera is unavailable. Close other camera apps and try again."); }
    }

    private void pauseCamera() {
        if (!live) return;
        live = false;
        exporting = -1;
        cover.setVisibility(View.VISIBLE);
        controls.removeCallbacks(guard);
        dismissInputs();
        surface.onPause();
        // Collect on the UI thread after GL has stopped. A concurrent loss
        // may already have detached the placement before onPause ran.
        Alignment.Snapshot snapshot = renderer.pause();
        session.pause();
        surface.setKeepScreenOn(false);
        if (report.hold(snapshot)) {
            requested = installing = false;
            showLobby();
            showReport(snapshot.plan, snapshot.stopsGuidance() ? "Save stopped report" : "Save field report", snapshot.explanation());
        }
    }

    private void closeCamera() {
        requested = installing = false;
        pauseCamera();
        if (session != null) {
            session.close();
            session = null;
        }
        showLobby();
    }

    private void showLobby() {
        intro.setVisibility(View.VISIBLE);
        controls.setVisibility(View.GONE);
        reticle.setVisibility(View.GONE);
        pick.setEnabled(!report.pending());
        start.setEnabled(plan != null);
    }

    private void error(String message) { closeCamera(); summary.setText(message); }

    @Override protected void onPause() {
        active = false;
        pauseCamera();
        super.onPause();
    }

    @Override protected void onDestroy() {
        closeCamera();
        files.shutdownNow();
        ((ViewGroup)engine.getParent()).removeView(engine);
        engine.destroy();
        super.onDestroy();
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(14),dp(10),dp(14),dp(10));
        return layout;
    }

    private TextView text(LinearLayout parent, String value, int size, int color) {
        TextView view = new TextView(this);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setText(value);
        view.setPadding(dp(6),dp(5),dp(6),dp(5));
        parent.addView(view, new LinearLayout.LayoutParams(-1,-2));
        return view;
    }

    private Button action(LinearLayout parent, String title, Runnable callback) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(title);
        button.setMinHeight(dp(48));
        button.setOnClickListener(v -> callback.run());
        parent.addView(button, parent.getOrientation() == LinearLayout.HORIZONTAL ?
            new LinearLayout.LayoutParams(0,-2,1f) : new LinearLayout.LayoutParams(-1,-2));
        return button;
    }
}
