package app.retwin.field;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.opengl.GLSurfaceView;
import android.os.Bundle;
import android.text.Html;
import android.text.InputType;
import android.text.method.LinkMovementMethod;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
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
    private LinearLayout settings;
    private Button settingsButton;
    private Uri source, frozenSource;
    private int shownRevision = -1, exporting = -1;
    private Button start, pick, match, confirm, save, retry, reference;
    private CheckBox useMarks, surveyMode, floorTools;
    private View surveyActions, spatialActions;
    private Button primary, previous, next, align, close, reset;
    private Button roll;
    private TapeOptions tapeOptions;
    private TapePicker tapePicker;
    private TextView disclosure;
    private SpatialGuide.Stage stage;
    private boolean spatialMode, depth;
    private int gesture=-1;
    private TextView marksSetup;
    private AimReticle reticle;
    private FieldCanvas.Projection touched;
    private float downX, downY;
    private FloorRenderer.Action captureAction;
    private AlertDialog measurement, approval;
    private final PendingReport report = new PendingReport();
    private TextView reportNotice;
    private TextView summary, status, sourceWarning;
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
            if (spatialMode && stage==SpatialGuide.Stage.PLACE) {
                position(event);
                return true;
            }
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
        status = text(field, FieldText.MOVE_SLOWLY.text(), 16, Color.WHITE);
        disclosure=text(field, "", 13, 0xffcbd4e0);
        LinearLayout direct = new LinearLayout(this);
        spatialActions=direct;
        direct.setGravity(Gravity.CENTER_VERTICAL);
        field.addView(direct);
        previous=action(direct, FieldText.PREVIOUS.text(), ()->guide(-1));
        align=action(direct,FieldText.ALIGN_WALL.text(),()->{
            int revision=shownRevision;
            surface.queueEvent(()->renderer.align(revision));
        });
        primary=action(direct, FieldText.PLACE_HERE.text(), ()->guide(0));
        primary.setLayoutParams(new LinearLayout.LayoutParams(0,-2,1.65f));
        primary.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xff0059bd));
        primary.setTextColor(Color.WHITE);
        next=action(direct, FieldText.NEXT.text(), ()->guide(1));
        LinearLayout actions = new LinearLayout(this);
        surveyActions=actions;
        field.addView(actions);
        reference = action(actions, FloorRenderer.Action.CENTRE.label.text(), () -> {
            FloorRenderer.Action target = captureAction;
            int revision = shownRevision;
            surface.queueEvent(() -> renderer.choose(revision, target));
        });
        match = action(actions, FieldText.FIND_WALLS.text(), () -> {
            int revision = shownRevision;
            surface.queueEvent(() -> renderer.match(revision));
        });
        confirm = action(actions, FieldText.CONFIRM_POSITION.text(), this::askToConfirm);
        save = action(field, FieldText.RETURN_REPORT.text(), () -> {
            int revision = shownRevision;
            surface.queueEvent(() -> renderer.report(revision));
        });
        save.setVisibility(View.GONE);
        LinearLayout extra = new LinearLayout(this);
        field.addView(extra);
        reset=action(extra, FieldText.RESET.text(), () -> surface.queueEvent(renderer::reset));
        close=action(extra, FieldText.CLOSE_CAMERA.text(), this::closeCamera);
        controls = field;
        controls.setVisibility(View.GONE);
        root.addView(field, new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));

        // Keep the active roll within reach in both tape and visual check.
        // It floats separately from the placement and navigation actions.
        roll = new Button(this);
        roll.setText(FieldText.CHANGE_TAPE.text());
        roll.setAllCaps(false);
        roll.setMinHeight(dp(48));
        roll.setTextColor(0xff142435);
        roll.setBackgroundTintList(android.content.res.ColorStateList.valueOf(Color.WHITE));
        roll.setCompoundDrawablePadding(dp(8));
        roll.setOnClickListener(v->openRolls());
        roll.setVisibility(View.GONE);
        FrameLayout.LayoutParams position=new FrameLayout.LayoutParams(-2,-2,Gravity.TOP|Gravity.END);
        position.setMargins(dp(12),dp(8),dp(12),0);
        root.addView(roll,position);

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.WHITE);
        LinearLayout panel = column();
        scroll.addView(panel);
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.return_mark);
        mark.setContentDescription("retwin");
        LinearLayout.LayoutParams markLayout = new LinearLayout.LayoutParams(dp(44), dp(44));
        markLayout.setMargins(dp(6), dp(10), dp(6), dp(10));
        panel.addView(mark, markLayout);
        text(panel, "retwin", 32, 0xff17212b);
        text(panel, FieldText.START_INTRO.text(), 17, 0xff48525f);
        summary = text(panel, FieldText.LOADING_TOOLS.text(), 16, 0xff154a99);
        sourceWarning = text(panel, "", 16, 0xff8c4200);
        sourceWarning.setVisibility(View.GONE);
        reportNotice = text(panel, "", 17, 0xff9b281c);
        reportNotice.setVisibility(View.GONE);
        retry = action(panel, FieldText.RESAVE_REPORT.text(), this::chooseDestination);
        retry.setVisibility(View.GONE);
        pick = action(panel, FieldText.OPEN_PLAN.text(), () -> startActivityForResult(
            new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK));
        start = action(panel, FieldText.START_CAMERA.text(), () -> protectReadings(false));
        start.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xff0059bd));
        start.setTextColor(Color.WHITE);
        text(panel, FieldText.FULL_SIZE_PREVIEW.text(), 16, 0xff48525f);
        settings = column();
        settingsButton = disclosure(panel, FieldText.SETTINGS.text(), settings, null);
        LinearLayout advanced = column();
        Button options = disclosure(settings, FieldText.ADVANCED_CHECKS.text(), advanced,
                () -> surveyMode.setChecked(false));
        // Pro floor plan tools stay off by default: quick placement uses what the
        // camera saw. They are free in the preview. A paid build checks its
        // entitlement here. Independent checks and their stops are never Pro.
        floorTools = new CheckBox(this);
        floorTools.setText(FieldText.FLOOR_PLAN_TOOLS.text());
        floorTools.setTextSize(16);
        floorTools.setTextColor(0xff17212b);
        floorTools.setMinHeight(dp(48));
        floorTools.setChecked(getSharedPreferences("retwin", MODE_PRIVATE).getBoolean("floorPlanTools", false));
        advanced.addView(floorTools);
        text(advanced, FieldText.FLOOR_PLAN_HELP.text(), 14, 0xff48525f);
        text(advanced, FieldText.PLACE_IN_ROOM.text(), 20, 0xff17212b);
        surveyMode=new CheckBox(this);
        surveyMode.setText(FieldText.MANUAL_POSITION.text());
        surveyMode.setMinHeight(dp(48));
        advanced.addView(surveyMode);
        useMarks = new CheckBox(this);
        useMarks.setText(FieldText.USE_TWO_MARKS.text());
        useMarks.setTextSize(16);
        useMarks.setTextColor(0xff17212b);
        useMarks.setMinHeight(dp(48));
        useMarks.setVisibility(View.GONE);
        advanced.addView(useMarks);
        marksSetup = text(advanced, "", 16, 0xff154a99);
        marksSetup.setVisibility(View.GONE);
        pick.setEnabled(false);
        start.setEnabled(false);
        TextView quickGuide = text(advanced, FieldText.MANUAL_HELP.text(), 16, 0xff48525f);
        TextView wallGuide = text(advanced, FieldText.WALL_HELP.text(), 16, 0xff48525f);
        wallGuide.setVisibility(floorTools.isChecked() ? View.VISIBLE : View.GONE);
        floorTools.setOnCheckedChangeListener((view, checked) -> {
            getSharedPreferences("retwin", MODE_PRIVATE).edit().putBoolean("floorPlanTools", checked).apply();
            if (!checked) useMarks.setChecked(false);
            useMarks.setVisibility(checked && plan != null && plan.marks != null ? View.VISIBLE : View.GONE);
            wallGuide.setVisibility(checked && !useMarks.isChecked() ? View.VISIBLE : View.GONE);
        });
        surveyMode.setOnCheckedChangeListener((view,checked)->{
            if (!checked) useMarks.setChecked(false);
            options.setText(checked ? FieldText.ADVANCED_CHECKS_ON.text() : FieldText.ADVANCED_CHECKS.text());
            start.setText(checked ? FieldText.START_MEASURED.text() : FieldText.START_CAMERA.text());
        });
        useMarks.setOnCheckedChangeListener((view, checked) -> {
            if (checked) surveyMode.setChecked(true);
            marksSetup.setVisibility(checked ? View.VISIBLE : View.GONE);
            quickGuide.setVisibility(checked ? View.GONE : View.VISIBLE);
            wallGuide.setVisibility(!checked && floorTools.isChecked() ? View.VISIBLE : View.GONE);
        });
        text(advanced, FieldText.GUIDE_HELP.text(), 16, 0xff48525f);
        text(advanced, FieldText.CHECKS_HELP.text() + " " + FieldText.UNSAVED_WARNING.text(), 16, 0xff48525f);
        TextView notice = text(panel, "", 14, 0xff48525f);
        notice.setText(Html.fromHtml(FieldText.GOOGLE_NOTICE.format(
            "<a href=\"https://play.google.com/store/apps/details?id=com.google.ar.core\">",
            "<a href=\"https://policies.google.com/privacy\">", "</a>"), Html.FROM_HTML_MODE_LEGACY));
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
                    view.evaluateJavascript(script + "\n;['planBinding','recommend','nativeLanes','nativeReport','nativeTapeOptions'].every(k=>typeof RetwinRegistration[k]==='function')", value -> {
                        if (!"true".equals(value)) { summary.setText(FieldText.TOOLS_FAILED.text()); return; }
                        pick.setEnabled(true);
                        summary.setText(FieldText.CHOOSE_PLAN.text());
                        Intent intent=getIntent();
                        if (Intent.ACTION_VIEW.equals(intent.getAction())) openFile(intent.getData());
                        else if (Intent.ACTION_SEND.equals(intent.getAction())) {
                            Object stream=intent.getParcelableExtra(Intent.EXTRA_STREAM);
                            if (stream instanceof Uri) openFile((Uri)stream);
                            else failedImport();
                        }
                    });
                } catch (IOException ex) {
                    summary.setText(FieldText.TOOLS_MISSING.text());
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
        tapeOptions = null;
        source = null;
        sourceWarning.setVisibility(View.GONE);
        summary.setText(FieldText.CHECK_PLAN.text());
        surveyMode.setChecked(false);
        useMarks.setChecked(false);
        useMarks.setVisibility(View.GONE);
        start.setEnabled(false);
        files.execute(() -> {
            try {
                String text = read(getContentResolver().openInputStream(uri));
                FieldPlan incoming = new FieldPlan(text);
                runOnUiThread(() -> {
                    if (isDestroyed() || request != fileGeneration) return;
                    engine.evaluateJavascript("(p=>[RetwinRegistration.planBinding(p),RetwinRegistration.nativeLanes(p),RetwinRegistration.nativeTapeOptions(p)])(" +
                        JSONObject.quote(text) + ")", lanes -> {
                            if (isDestroyed() || request != fileGeneration) return;
                            files.execute(() -> {
                                try {
                                    JSONArray result = new JSONArray(lanes);
                                    incoming.applyLanes(result.getString(0), result.getString(1));
                                    TapeOptions catalog = new TapeOptions(result.getString(2));
                                    runOnUiThread(() -> {
                                        if (isDestroyed() || request != fileGeneration) return;
                                        plan = incoming;
                                        tapeOptions = catalog;
                                        rollInk();
                                        if (incoming.marks != null) {
                                            marksSetup.setText(incoming.marks.setup);
                                            if (floorTools.isChecked()) useMarks.setVisibility(View.VISIBLE);
                                        }
                                        source = uri;
                                        summary.setText(incoming.name);
                                        if (!incoming.reviewNote.isEmpty()) {
                                            sourceWarning.setText(FieldText.SCAN_NOTE.format(incoming.reviewNote));
                                            sourceWarning.setVisibility(View.VISIBLE);
                                        }
                                        start.setEnabled(true);
                                        // Only a fully validated import may request the camera.
                                        // Keep permission, AR availability and unsaved report guards.
                                        if (!isFinishing() && !report.pending() && !surveyMode.isChecked())
                                            protectReadings(false);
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
        summary.setText(FieldText.INVALID_PLAN.text());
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
        if (tapePicker != null) tapePicker.dialog.dismiss();
    }

    private void rollInk() {
        TapeOptions.Roll selected=tapeOptions.find(plan.rollId);
        if (selected==null) return;
        GradientDrawable dot = new GradientDrawable();
        dot.setShape(GradientDrawable.OVAL);
        dot.setColor(selected.rgb);
        dot.setStroke(dp(1),0x600e2034);
        dot.setBounds(0,0,dp(20),dp(20));
        roll.setCompoundDrawablesRelative(dot,null,null,null);
        roll.setContentDescription(FieldText.CHANGE_TAPE.text()+", "+selected.name+", "+
                tapeOptions.width(selected.width)+", "+selected.colorName);
    }

    private void rollButton(boolean locked) {
        roll.setVisibility(locked && tapeOptions!=null && !tapeOptions.models.isEmpty() ? View.VISIBLE : View.GONE);
        roll.setEnabled(locked && exporting==-1 && renderer.current(shownRevision));
    }

    private void openRolls() {
        if (!live || exporting!=-1 || tapePicker!=null || measurement!=null || report.pending() ||
                !renderer.current(shownRevision) || tapeOptions==null || tapeOptions.find(plan.rollId)==null) return;
        int revision=shownRevision;
        FieldPlan before=plan;
        TapePicker picker=new TapePicker(this,tapeOptions,plan.rollId,choice->prepareRoll(before,revision,choice));
        tapePicker=picker;
        picker.dialog.setOnDismissListener(d->{if(tapePicker==picker) tapePicker=null;});
        picker.dialog.show();
    }

    private boolean editing(TapePicker picker, FieldPlan before, int revision) {
        if (picker==null || tapePicker!=picker || !picker.dialog.isShowing()) return false;
        if (live && plan==before && shownRevision==revision && renderer.current(revision) &&
                exporting==-1 && !report.pending()) return true;
        picker.dialog.dismiss();
        return false;
    }

    private void prepareRoll(FieldPlan before, int revision, TapeOptions.Roll choice) {
        TapePicker picker=tapePicker;
        if (!editing(picker,before,revision)) return;
        engine.evaluateJavascript("RetwinRegistration.nativeLanes("+JSONObject.quote(before.text)+","+
                JSONObject.quote(choice.id)+")", value->{
            if (!editing(picker,before,revision)) return;
            files.execute(()->{
                try {
                    String lanes=(String)new JSONTokener(value).nextValue();
                    RollChange change=new RollChange(revision,before,choice,lanes);
                    runOnUiThread(()->{
                        if (editing(picker,before,revision)) surface.queueEvent(()->renderer.changeRoll(change));
                    });
                } catch (Exception ex) {
                    runOnUiThread(()->{
                        if (editing(picker,before,revision)) picker.failed(FieldText.TAPE_RETRY);
                    });
                }
            });
        });
    }

    @Override public void changedRoll(RollChange change, boolean applied) {
        runOnUiThread(()->{
            if (isDestroyed() || plan!=change.before) return;
            if (applied) {
                plan=change.after;
                rollInk();
                if (tapePicker!=null) tapePicker.dialog.dismiss();
                if (live) roll.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            } else if (editing(tapePicker,change.before,change.revision)) {
                tapePicker.failed(FieldText.TAPE_CLEARANCE);
            }
        });
    }

    private void askToConfirm() {
        int revision = shownRevision;
        if (!live || !renderer.current(revision) || approval != null) return;
        FieldPlan snapshot = plan;
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(FieldText.CHECK_NAME.format(snapshot.name))
            .setMessage(FieldText.CONFIRM_FLOOR.text() + " " +
                (snapshot.diamonds.isEmpty() ? "" : FieldText.AMBER_DIAMONDS.text() + " ") +
                FieldText.AR_UNGRADED.text())
            .setNegativeButton(FieldText.BACK.text(), null)
            .setPositiveButton(FieldText.BOTH_CHECKED.text(), (d, which) -> {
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
                status.setText(FieldText.STALE_FRAME.text());
                reference.setEnabled(false);
                confirm.setEnabled(false);
                match.setEnabled(false);
                save.setEnabled(false);
                primary.setEnabled(false);
                align.setEnabled(false);
                previous.setEnabled(false);
                next.setEnabled(false);
                roll.setEnabled(false);
            }
            if (fresh && renderer.current(shownRevision)) cover.setVisibility(View.GONE);
            controls.postDelayed(this, 75);
        }
    };

    private void position(MotionEvent e) {
        int action=e.getActionMasked();
        if (action==MotionEvent.ACTION_UP || action==MotionEvent.ACTION_CANCEL ||
                action==MotionEvent.ACTION_POINTER_UP || e.getPointerCount()>2) {
            int captured=gesture;
            gesture=-1;
            surface.queueEvent(()->renderer.release(captured));
            return;
        }
        boolean begin=action==MotionEvent.ACTION_DOWN || action==MotionEvent.ACTION_POINTER_DOWN;
        if (!begin && action!=MotionEvent.ACTION_MOVE) return;
        FieldCanvas.Projection p=renderer.projection();
        if (p==null || !renderer.current(p.revision) || p.revision!=shownRevision ||
            android.os.SystemClock.uptimeMillis()-p.at>150) return;
        if (begin) gesture=shownRevision;
        if (gesture!=shownRevision) return;
        boolean two=e.getPointerCount()==2;
        float x=e.getX(), y=e.getY(), x2=two ? e.getX(1) : x, y2=two ? e.getY(1) : y;
        surface.queueEvent(()->renderer.drag(p,begin,x,y,two,x2,y2));
    }

    private void guide(int step) {
        int revision=shownRevision;
        SpatialGuide.Stage current=stage;
        if (live && spatialMode && current!=null && renderer.current(revision))
            surface.queueEvent(()->renderer.guide(revision,current,step));
    }

    @Override public void spatial(int revision,String prompt,SpatialGuide.Stage current,
                                  boolean ready,boolean hasPrevious,boolean hasNext,boolean canAlign) {
        runOnUiThread(()->{
            if (!live || !spatialMode || renderer.revision()!=revision) return;
            if (revision!=shownRevision) dismissInputs();
            if (stage!=current && current!=SpatialGuide.Stage.FIND)
                controls.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
            stage=current;
            if (shownRevision!=revision) exporting=-1;
            boolean locked=stage==SpatialGuide.Stage.CHECK || stage==SpatialGuide.Stage.TAPE;
            save.setVisibility(locked ? View.VISIBLE : View.GONE);
            save.setEnabled(locked && ready && exporting==-1);
            shownRevision=revision;
            boolean placing=stage==SpatialGuide.Stage.PLACE;
            boolean finding=stage==SpatialGuide.Stage.FIND;
            boolean inspecting=stage==SpatialGuide.Stage.CHECK;
            rollButton(!finding && !placing);
            if (finding) gesture=-1;
            status.setText(prompt);
            cover.setVisibility(renderer.current(revision) ? View.GONE : View.VISIBLE);
            reticle.setVisibility(finding || inspecting ? View.VISIBLE : View.GONE);
            reticle.setActivated(false);
            reticle.invalidate();
            spatialActions.setVisibility(finding ? View.GONE : View.VISIBLE);
            align.setVisibility(placing && canAlign ? View.VISIBLE : View.GONE);
            align.setEnabled(placing && canAlign);
            close.setText(inspecting ? FieldText.FINISH.text() : FieldText.CLOSE_CAMERA.text());
            reset.setText(placing || finding ? FieldText.RESET.text() : FieldText.PLACE_AGAIN.text());
            primary.setText(placing ? FieldText.PLACE_HERE.text() : inspecting ? FieldText.BACK_TO_TAPE.text() : FieldText.CHECK_TAPE.text());
            primary.setEnabled(ready);
            primary.setAlpha(ready ? 1f : .55f);
            disclosure.setText(!plan.reviewNote.isEmpty() ? FieldText.VERIFY_SOURCE.text() :
                inspecting ? FieldText.VISUAL_ONLY.text() :
                placing || finding ? FieldText.FULL_SCALE.text() : FieldText.CHECK_REAL_MARKS.text());
            boolean step=!placing && (hasPrevious || hasNext);
            previous.setVisibility(step ? View.VISIBLE : View.GONE);
            previous.setEnabled(ready && hasPrevious);
            next.setVisibility(step ? View.VISIBLE : View.GONE);
            next.setEnabled(ready && hasNext);
        });
    }

    @Override public void status(int revision, String message, boolean canMatch, boolean canConfirm, boolean confirmed,
                                 FloorRenderer.Action action, boolean ready) {
        runOnUiThread(() -> {
            if (!live || renderer.revision() != revision) return;
            if (revision != shownRevision) {
                dismissInputs();
                exporting = -1;
            }
            shownRevision = revision;
            rollButton(confirmed);
            status.setText(message);
            cover.setVisibility(renderer.current(revision) ? View.GONE : View.VISIBLE);
            save.setEnabled(confirmed && exporting == -1);
            reticle.setVisibility(action != null && !canConfirm ? View.VISIBLE : View.GONE);
            reticle.setActivated(ready);
            reticle.invalidate();
            reference.setVisibility(action == null ? View.GONE : View.VISIBLE);
            reference.setEnabled(ready);
            captureAction = action;
            if (action != null) reference.setText(action.label.text());
            match.setVisibility(canMatch && !canConfirm && floorTools.isChecked() ? View.VISIBLE : View.GONE);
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
            if (!live || exporting != -1 || measurement != null || tapePicker!=null || !renderer.current(revision) || !plan.hasPoint(guide,index)) return;
            FieldPlan snapshot = plan;
            EditText input = new EditText(this);
            input.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
            input.setHint(FieldText.MISS_MM.text());
            AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(FieldText.POINT_TITLE.format(plan.captions.get(guide), index + 1))
                .setMessage(FieldText.CHECK_INSTRUCTION.format(plan.ids.get(guide)))
                .setView(input).setNegativeButton(FieldText.CANCEL.text(), null).setPositiveButton(FieldText.RECORD.text(), null).create();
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
                    else notice(FieldText.POINT_EXPIRED.text());
                    dialog.dismiss();
                } catch (NumberFormatException e) { input.setError(FieldText.INVALID_READING.text()); }
            });
        });
    }

    private static String reportScript(FieldPlan snapshot, String observation) {
        return "RetwinRegistration.nativeReport(" + JSONObject.quote(snapshot.text) + "," +
            JSONObject.quote(observation) + "," + JSONObject.quote(snapshot.binding()) + "," +
            JSONObject.quote(snapshot.rollId) + ")";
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
        reportNotice.setText(message + " " + FieldText.UNSAVED_WARNING.text());
        reportNotice.setVisibility(View.VISIBLE);
        retry.setText(label + " · " + snapshot.name + " · " + snapshot.revision.substring(0,8));
        retry.setVisibility(View.VISIBLE);
        intro.scrollTo(0, 0);
        if (active) reportNotice.announceForAccessibility(reportNotice.getText());
    }

    @Override public void export(int revision, String observation) {
        runOnUiThread(() -> {
            if (!live || !save.isEnabled() || !renderer.current(revision) || measurement != null || tapePicker!=null || exporting != -1) return;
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
                    showReport(snapshot, FieldText.RESAVE_REPORT.text(), FieldText.REPORT_READY.text());
                    chooseDestination();
                } catch (Exception e) {
                    notice(FieldText.REPORT_FAILED.text());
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
                    notice(FieldText.REPORT_MEMORY.text());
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
        } catch (Exception e) { notice(FieldText.FILE_PICKER_FAILED.text()); }
    }

    @Override protected void onActivityResult(int id, int result, Intent data) {
        super.onActivityResult(id, result, data);
        if (id == PICK && result == RESULT_OK && data != null) openFile(data.getData());
        if (id == SAVE_REPORT && report.file() != null) {
            String snapshot = report.file();
            Uri uri = data == null ? null : data.getData();
            if (result != RESULT_OK || uri == null) { notice(FieldText.REPORT_UNSAVED.text()); return; }
            if (!"content".equals(uri.getScheme()) || uri.equals(frozenSource)) {
                notice(FieldText.NEW_REPORT_FILE.text());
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
                    notice(FieldText.REPORT_STORAGE.text());
                    return;
                }
                runOnUiThread(() -> {
                    if (report.saved(snapshot)) hideReport();
                    finishSaving();
                });
                notice(FieldText.REPORT_SAVED.text());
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
        if (settings.getVisibility() == View.VISIBLE) { settingsButton.performClick(); return; }
        protectReadings(true);
    }

    private void protectReadings(boolean exit) {
        if (!report.pending()) {
            if (exit) finish();
            else { requested = true; installAndOpen(); }
            return;
        }
        if (!retry.isEnabled()) {
            notice(FieldText.WAIT_SAVE.text());
            return;
        }
        new AlertDialog.Builder(this)
            .setTitle(exit ? FieldText.UNSAVED_EXIT.text() : FieldText.UNSAVED_RESTART.text())
            .setMessage(FieldText.UNSAVED_WARNING.text())
            .setNegativeButton(FieldText.CANCEL.text(), null)
            .setNeutralButton(FieldText.SAVE.text(), (dialog,which) -> chooseDestination())
            .setPositiveButton(exit ? FieldText.DISCARD_EXIT.text() : FieldText.DISCARD_RESTART.text(), (dialog,which) -> {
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
        else error(FieldText.ALLOW_CAMERA.text());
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
                error(availability.isUnknown() ? FieldText.AR_CHECK_FAILED.text() : FieldText.NO_ARCORE.text());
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
                depth=session.isDepthModeSupported(Config.DepthMode.RAW_DEPTH_ONLY);
                if (depth) config.setDepthMode(Config.DepthMode.RAW_DEPTH_ONLY);
                session.configure(config);
                resumeCamera();
            } catch (Exception e) { error(FieldText.ARCORE_ERROR.text()); }
        }));
    }

    private void resumeCamera() {
        try {
            session.resume();
            live = true;
            intro.setVisibility(View.GONE);
            controls.setVisibility(View.VISIBLE);
            boolean measured = useMarks.isChecked() && plan.marks != null;
            spatialMode=!surveyMode.isChecked() && !measured;
            stage=null;
            touched=null;
            gesture=-1;
            surveyActions.setVisibility(spatialMode ? View.GONE : View.VISIBLE);
            spatialActions.setVisibility(View.GONE);
            reset.setText(FieldText.RESET.text());
            close.setText(FieldText.CLOSE_CAMERA.text());
            disclosure.setText(plan.reviewNote.isEmpty() ? FieldText.SAVE_FIRST.text() :
                FieldText.VERIFY_AND_SAVE.text());
            boolean animate=android.os.Build.VERSION.SDK_INT>=26 && android.animation.ValueAnimator.areAnimatorsEnabled();
            renderer.open(session,plan,measured,spatialMode,depth,animate);
            if (spatialMode) spatial(renderer.revision(),FieldText.LOOK_AROUND.text(),
                SpatialGuide.Stage.FIND,false,false,false,false);
            else status(renderer.revision(), FieldText.MOVE_SLOWLY.text(), false, false, false,
                measured ? FloorRenderer.Action.MARK_A : FloorRenderer.Action.CENTRE, false);
            surface.onResume();
            controls.post(guard);
            surface.setKeepScreenOn(true);
        } catch (Exception e) { error(FieldText.CAMERA_UNAVAILABLE.text()); }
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
            showReport(snapshot.plan, snapshot.stopsGuidance() ? FieldText.SAVE_STOPPED.text() : FieldText.SAVE_FIELD_REPORT.text(), snapshot.explanation());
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
        roll.setVisibility(View.GONE);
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

    private Button disclosure(LinearLayout parent, String title, View content, Runnable onCollapse) {
        Button button = button(parent, title);
        button.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        button.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, android.R.drawable.arrow_down_float, 0);
        button.setOnClickListener(v -> {
            boolean expand = content.getVisibility() != View.VISIBLE;
            content.setVisibility(expand ? View.VISIBLE : View.GONE);
            button.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0,
                    expand ? android.R.drawable.arrow_up_float : android.R.drawable.arrow_down_float, 0);
            if (!expand && onCollapse != null) onCollapse.run();
        });
        button.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            private int toggle() {
                return content.getVisibility() == View.VISIBLE
                        ? AccessibilityNodeInfo.ACTION_COLLAPSE : AccessibilityNodeInfo.ACTION_EXPAND;
            }
            @Override public void onInitializeAccessibilityNodeInfo(View view, AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(view, info);
                info.addAction(toggle());
            }
            @Override public boolean performAccessibilityAction(View view, int action, Bundle arguments) {
                if (action == toggle()) return view.performClick();
                return super.performAccessibilityAction(view, action, arguments);
            }
        });
        content.setVisibility(View.GONE);
        parent.addView(content);
        return button;
    }

    private Button action(LinearLayout parent, String title, Runnable callback) {
        Button button = button(parent, title);
        button.setOnClickListener(v -> callback.run());
        return button;
    }

    private Button button(LinearLayout parent, String title) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(title);
        button.setMinHeight(dp(48));
        parent.addView(button, parent.getOrientation() == LinearLayout.HORIZONTAL ?
            new LinearLayout.LayoutParams(0,-2,1f) : new LinearLayout.LayoutParams(-1,-2));
        return button;
    }
}
