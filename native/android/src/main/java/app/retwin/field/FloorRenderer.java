package app.retwin.field;

import android.opengl.GLES20;
import android.opengl.GLSurfaceView;
import android.os.SystemClock;
import com.google.ar.core.*;
import com.google.ar.core.exceptions.CameraNotAvailableException;
import org.json.JSONException;
import org.json.JSONObject;

import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

/** All placement state and anchor access belongs to the GL thread. */
final class FloorRenderer implements GLSurfaceView.Renderer {
    enum Action {
        CENTRE("Set centre"), DIRECTION("Set direction"), ADJUST("Change direction"),
        MARK_A("Set A"), MARK_B("Set B"), AGAIN_A("Check A"), AGAIN_B("Check B"), RETAKE("Redo marks");
        final String label;
        Action(String label) { this.label = label; }
    }

    interface Callbacks {
        void status(int revision, String message, boolean canMatch, boolean canConfirm, boolean confirmed,
                    Action action, boolean ready);
        void infer(int generation, String walls);
        void measure(int revision, int guide, int index);
        void export(int revision, String observation);
        void interrupted(Alignment.Snapshot snapshot);
        void notice(String message);
        int rotation();
    }

    private final Callbacks ui;
    private final WallSurvey survey = new WallSurvey();
    private Session session;
    private FieldPlan plan;
    private TwoMarks marks;
    private float[] secondA;
    private FieldCanvas canvas;
    private final FloorAim aim = new FloorAim();
    private Anchor provisional, origin, direction;
    private Plane floor;
    private int width, height, rotation = -1;
    private float[] candidate, baseline, preview;
    private final Alignment state = new Alignment();
    private String instruction = "", hint = "", lastMessage;
    private final FrameClock clock = new FrameClock();
    private volatile int renderedRevision = -1;
    private volatile FieldCanvas.Projection projection;
    FieldCanvas.Projection projection() { return projection; }

    int revision() { return state.revision(); }
    boolean fresh() { return clock.visible(SystemClock.elapsedRealtime()); }
    boolean current(int revision) {
        return revision == renderedRevision && revision == state.revision() && state.tracking && state.interrupted() == null && state.stopped() == null && fresh();
    }

    FloorRenderer(Callbacks ui) { this.ui = ui; }

    void open(Session next, FieldPlan layout, boolean useMarks) {
        TwoMarks selected = useMarks ? layout.marks : null;
        if (session != next || plan != layout || marks != selected) reset();
        marks = selected;
        clock.restart();
        session = next;
        plan = layout;
        rotation = -1;
    }

    void reset() {
        releasePlacement();
        if (state.interrupted() != null) ui.interrupted(state.interrupted());
    }

    boolean holding(Alignment.Snapshot snapshot) { return state.interrupted() == snapshot; }

    /** Only called after GLSurfaceView.onPause has stopped frame processing. */
    Alignment.Snapshot pause() {
        releasePlacement();
        return state.takeInterrupted();
    }

    private void releasePlacement() {
        state.lost();
        clock.invalidate();
        renderedRevision = -1;
        projection = null;
        clearAim();
        releaseDirection();
        if (origin != null) origin.detach();
        origin = null;
        floor = null;
        survey.reset();
        lastMessage = null;
        instruction = "";
    }

    void tap(FieldCanvas.Projection frame, float x, float y, float radius) {
        if (!current(frame.revision) || !state.confirmed || state.waiting) return;
        int[] vertex = FieldCanvas.nearest(plan, frame, new float[]{x,y}, radius);
        if (vertex == null) ui.notice("Move closer and tap one distinct white floor point.");
        else ui.measure(state.revision(), vertex[0], vertex[1]);
    }

    void record(int revision, int guide, int index, double missMm) {
        if (!current(revision) || !state.record(revision, plan, guide, index, missMm, canvas.worldPose())) {
            if (state.interrupted() != null) reset();
            ui.notice("The point expired. Check the position again.");
            return;
        }
        if (state.stopped() != null) reset();
    }

    void report(int revision) {
        if (!current(revision) || origin == null || floor == null || floor.getTrackingState() != TrackingState.TRACKING ||
                (direction != null && direction.getTrackingState() != TrackingState.TRACKING) ||
                origin.getTrackingState() != TrackingState.TRACKING) {
            ui.notice("Check the position again.");
            return;
        }
        try { ui.export(revision, state.report(revision, canvas.worldPose())); }
        catch (JSONException ex) { ui.notice("Confirm the position again."); }
    }

    void confirm(int revision) {
        if (current(revision)) state.confirm(revision);
    }

    void match(int revision) {
        if (!current(revision) || action() != Action.DIRECTION) return;
        try {
            long now = SystemClock.elapsedRealtime();
            JSONObject observations = survey.observations(now);
            if (observations.getJSONArray("walls").length() < 3) {
                ui.notice("Walk sideways to show three walls, or set the direction by hand.");
                return;
            }
            releaseDirection();
            clearAim();
            ui.infer(state.request(now), observations.toString());
        } catch (JSONException e) {
            ui.notice("Check the walls again.");
        }
    }

    void answer(int request, JSONObject candidate) {
        long now = SystemClock.elapsedRealtime();
        if (!fresh() || !state.accept(request, now)) return;
        if (!survey.current(now)) {
            ui.notice("The wall views expired. Show the walls again.");
            return;
        }
        if (candidate != null && "match".equals(candidate.optString("state")) && candidate.optInt("count") >= 3) {
            state.propose(FieldPlan.placement(candidate.optDouble("x"), candidate.optDouble("z"), candidate.optDouble("angle")),
                candidate.optInt("count"));
            if (state.placement != null) {
                instruction = candidate.optInt("count") + " shared corners. Check the position and direction against independent marks.";
                return;
            }
        }
        ui.notice(candidate == null ? "No result. Set the direction by hand." : candidate.optString("reason", "Check the walls again."));
    }

    @Override public void onSurfaceCreated(GL10 unused, EGLConfig config) {
        try {
            reset();
            canvas = new FieldCanvas();
            rotation = -1;
        } catch (RuntimeException ex) {
            canvas = null;
            message("This device cannot draw the camera image.");
        }
    }

    @Override public void onSurfaceChanged(GL10 unused, int w, int h) {
        if (state.tracking) reset();
        width = w;
        height = h;
        GLES20.glViewport(0, 0, w, h);
        rotation = -1;
        clearAim();
    }

    @Override public void onDrawFrame(GL10 unused) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
        if (session == null || canvas == null || plan == null || state.interrupted() != null || state.stopped() != null) return;
        try {
            int current = ui.rotation();
            if (rotation != current) {
                if (state.tracking) reset();
                if (state.interrupted() != null) return;
                session.setDisplayGeometry(current, width, height);
                session.setCameraTextureName(canvas.texture);
                rotation = current;
            }
            Frame frame = session.update();
            long now = SystemClock.elapsedRealtime();
            if (!clock.advance(frame.getTimestamp(), now)) {
                loss("No fresh camera image. Hold still.");
                return;
            }
            canvas.camera(frame);
            Camera camera = frame.getCamera();
            if (camera.getTrackingState() != TrackingState.TRACKING) {
                loss("Tracking unavailable. Move slowly over a textured floor.");
                return;
            }
            if (floor != null) floor = activePlane(floor);
            if (origin != null && (origin.getTrackingState() != TrackingState.TRACKING ||
                    floor == null || floor.getTrackingState() != TrackingState.TRACKING ||
                    floor.getType() != Plane.Type.HORIZONTAL_UPWARD_FACING ||
                    !floor.isPoseInPolygon(origin.getPose()) ||
                    raisedSurface(camera.getPose().ty(), origin.getPose().ty()) ||
                    Math.abs(floor.getCenterPose().ty() - origin.getPose().ty()) > .02f)) {
                loss("Floor alignment lost. Place the plan again.");
                return;
            }
            state.tracking = true;
            if (state.expire(now)) ui.notice("Match expired. Show the walls again or set the direction.");
            if (!state.waiting && state.placement == null) findFloor(frame, camera);
            if (origin != null) {
                Pose pose = origin.getPose();
                if (direction != null && directionLost(pose)) {
                    loss(marks == null ? "The direction moved. Place the plan again." : "The marks moved. Start again at A.");
                    return;
                }
                if (!state.confirmed && marks == null) survey.update(frame, pose.inverse(), now);
                if (state.placement != null && direction == null &&
                        (!survey.supported() || (!state.confirmed && !survey.current(now)))) {
                    loss("Shared walls lost. Place the plan again.");
                    return;
                }
                // Keep all virtual cues off the physical marks until both independent repeats are complete.
                if (marks == null || state.placement != null)
                    canvas.overlay(camera, pose, state.placement, plan, state.confirmed, direction != null, preview, marks == null);
                if (state.placement != null && !Alignment.upright(canvas.worldPose())) {
                    loss("The floor pose changed. Place the plan again.");
                    return;
                }
            }
            if (GLES20.glGetError() != GLES20.GL_NO_ERROR) {
                loss("Cannot draw the guides. Close and restart the camera.");
                return;
            }
            clock.presented();
            renderedRevision = state.revision();
            projection = state.confirmed ? canvas.projection(renderedRevision, width, height, SystemClock.uptimeMillis()) : null;
            if (state.confirmed) message("Position confirmed. Tap a white floor point to record a miss. Marks · " + state.markCount());
            else if (state.waiting) message("Checking for shared corners…");
            else if (state.placement != null) message(instruction);
            else message(hint);
        } catch (CameraNotAvailableException | RuntimeException ex) {
            loss("Camera interrupted. Close the camera and try again.");
        }
    }

    private boolean directionLost(Pose pose) {
        if (direction.getTrackingState() != TrackingState.TRACKING) return true;
        Pose endpoint = direction.getPose();
        float[] live = pose.inverse().transformPoint(endpoint.getTranslation());
        if (marks == null) return FloorAim.drifted(baseline, live, plan.radius);
        return !floor.isPoseInPolygon(endpoint) || marks.moved(baseline, live);
    }

    private static Plane activePlane(Plane plane) {
        Plane parent;
        while ((parent = plane.getSubsumedBy()) != null) plane = parent;
        return plane;
    }

    static float aimY(int width, int height) { return height * (width > height ? .2f : .34f); }

    private void clearAim() {
        if (provisional != null) provisional.detach();
        provisional = null;
        if (origin == null) floor = null;
        candidate = preview = null;
        aim.clear();
    }

    private void releaseDirection() {
        if (direction != null) direction.detach();
        direction = null;
        baseline = secondA = null;
    }

    // ARCore also returns desks and counters. If we have already observed a
    // broad lower plane at plausible standing height, avoid the raised patch.
    private boolean raisedSurface(float eye, float target) {
        for (Plane p : session.getAllTrackables(Plane.class)) {
            if (p.getSubsumedBy() == null && p.getTrackingState() == TrackingState.TRACKING &&
                    p.getType() == Plane.Type.HORIZONTAL_UPWARD_FACING && FloorAim.likelyRaised(
                    eye, target, p.getCenterPose().ty(), p.getExtentX(), p.getExtentZ())) return true;
        }
        return false;
    }

    private void findFloor(Frame frame, Camera camera) {
        hint = origin == null ? "Move slowly to reveal a clear patch of floor." :
            marks != null ? "Keep both marks on the same clear floor. Move slowly." :
            "Follow the same floor toward the right side of the plan (+X).";
        for (HitResult hit : frame.hitTest(width * .5f, aimY(width, height))) {
            if (!(hit.getTrackable() instanceof Plane)) continue;
            Plane p = activePlane((Plane)hit.getTrackable());
            Pose at = hit.getHitPose();
            if (p.getTrackingState() != TrackingState.TRACKING || !p.isPoseInPolygon(at)) continue;
            // Do not aim through the nearest surface at a hidden floor.
            if (p.getType() != Plane.Type.HORIZONTAL_UPWARD_FACING ||
                !FloorAim.supported(camera.getPose().ty() - at.ty(), hit.getDistance(), p.getExtentX(), p.getExtentZ())) {
                hint = "Stand over the floor. Aim down at a larger clear patch.";
                break;
            }
            if (origin != null && !floor.equals(p)) break;
            if (origin == null && (provisional == null || !floor.equals(p) ||
                    provisional.getTrackingState() != TrackingState.TRACKING)) {
                clearAim();
                floor = p;
                provisional = hit.createAnchor();
            }
            // An anchor follows map refinements between frames. Raw world coordinates do not.
            Anchor base = origin == null ? provisional : origin;
            if (base.getTrackingState() != TrackingState.TRACKING) break;
            float[] point = base.getPose().inverse().transformPoint(at.getTranslation());
            if (marks == null && origin != null && FieldPlan.direction(point) == null) {
                hint = "Aim at least 0.5 m along the floor to the right (+X). Try for 2 m.";
                break;
            }
            candidate = aim.add(frame.getTimestamp(), point);
            if (origin == null && candidate != null && raisedSurface(camera.getPose().ty(), at.ty())) {
                hint = "That surface looks raised. Aim at the lower floor.";
                candidate = null;
                return;
            }
            if (marks != null) {
                String go = switch (action()) {
                    case MARK_A -> "1/4 · Aim at A. B should be " + TwoMarks.mm(marks.span) + " away.";
                    case MARK_B -> "2/4 · Aim at B, " + TwoMarks.mm(marks.span) + " from A.";
                    case AGAIN_A -> "3/4 · Move to a new viewpoint. Aim at A again.";
                    default -> "4/4 · Aim at B again from your new viewpoint.";
                };
                hint = go + (candidate == null ? " Hold still." : "");
                return;
            }
            if (origin != null) preview = point;
            if (candidate != null && origin != null && FieldPlan.direction(candidate) == null) candidate = null;
            if (origin == null) hint = candidate == null ? "Aim at the centre of the footprint. Hold still." :
                "Check the target is on the floor at the centre of the plan.";
            else {
                double metres = Math.round(10 * Math.hypot(point[0], point[2])) / 10.0;
                hint = metres + " m to the right (+X). " + (metres < 2 ? "Try for 2 m. " : "") +
                    (candidate == null ? "Hold still." : "Set the direction.");
            }
            return;
        }
        clearAim();
    }

    private static String span(float[] point) {
        return Math.round(100 * Math.hypot(point[0],point[2])) / 100.0 + " m";
    }

    private Action action() {
        if (state.confirmed || state.waiting) return null;
        if (marks != null) {
            if (state.placement != null) return Action.RETAKE;
            if (origin == null) return Action.MARK_A;
            if (direction == null) return Action.MARK_B;
            return secondA == null ? Action.AGAIN_A : Action.AGAIN_B;
        }
        if (state.placement != null) return Action.ADJUST;
        return origin == null ? Action.CENTRE : Action.DIRECTION;
    }

    void choose(int revision, Action requested) {
        // Do not reinterpret a double press as an immediate adjustment.
        if (!current(revision) || requested == null || requested != action()) return;
        if (requested == Action.RETAKE) { reset(); return; }
        if (state.placement != null) {
            releaseDirection();
            state.propose(null, 0);
            instruction = "";
            return;
        }
        if (candidate == null || !clock.steady(SystemClock.elapsedRealtime())) {
            ui.notice("Hold the target still and try again.");
            return;
        }
        Anchor base = origin == null ? provisional : origin;
        try {
            Pose target = base.getPose().compose(Pose.makeTranslation(candidate));
            if (origin == null) {
                origin = floor.createAnchor(target);
                state.propose(null, 0);
                instruction = "";
            } else if (marks != null) {
                captureMark(requested, target);
            } else {
                // Use a world anchor for validation so it can disagree with the
                // plane anchor. Keep all the drawn geometry on the floor anchor.
                direction = session.createAnchor(target);
                baseline = candidate;
                state.propose(plan.centredDirection(baseline), 0);
                instruction = span(baseline) + " span. " + (Math.hypot(baseline[0],baseline[2]) < 2 ?
                    "A longer span improves direction. " : "") + "Check the amber guides before confirming.";
            }
            clearAim();
        } catch (RuntimeException ex) {
            loss("Cannot hold this floor point. Scan the floor again.");
        }
    }

    private void captureMark(Action requested, Pose target) {
        if (!floor.isPoseInPolygon(target)) {
            loss("The target left the floor. Start again at A.");
            return;
        }
        if (requested == Action.MARK_B) {
            if (!marks.acceptsB(candidate)) {
                ui.notice("Spacing disagrees. Measure " + TwoMarks.mm(marks.span) + " and aim at B again.");
                return;
            }
            direction = session.createAnchor(target);
            baseline = candidate;
            state.propose(null, 0);
        } else if (requested == Action.AGAIN_A) {
            if (!marks.acceptsReturn(baseline, candidate)) {
                loss("A did not repeat. Check both physical marks and start again.");
                return;
            }
            secondA = candidate;
            state.propose(null, 0);
        } else if (requested == Action.AGAIN_B) {
            float[] fit = marks.fit(baseline, secondA, candidate);
            if (fit == null || !Alignment.upright(fit)) {
                loss("B or the spacing changed. Check both marks and start again.");
                return;
            }
            state.propose(fit, 0);
            instruction = plan.diamonds.isEmpty() ? "Both marks repeated. Check a separate point." :
                "Both marks repeated. Use the web plan to check the amber diamond centres.";
        }
    }

    private void loss(String reason) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
        if (origin != null) ui.notice(reason);
        if (state.tracking) reset();
        message(reason);
    }

    private void message(String text) {
        boolean placing = state.tracking && origin != null && !state.waiting && !state.confirmed;
        boolean canMatch = placing && marks == null;
        boolean canConfirm = placing && state.placement != null;
        Action action = action();
        boolean ready = canConfirm || (candidate != null && clock.steady(SystemClock.elapsedRealtime()));
        String key = state.revision() + text + canMatch + canConfirm + state.confirmed + action + ready;
        if (!key.equals(lastMessage)) {
            lastMessage = key;
            ui.status(state.revision(), text, canMatch, canConfirm, state.confirmed, action, ready);
        }
    }
}
