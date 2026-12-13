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
        CENTRE(FieldText.SET_CENTER), DIRECTION(FieldText.SET_DIRECTION), ADJUST(FieldText.CHANGE_DIRECTION),
        MARK_A(FieldText.SET_A), MARK_B(FieldText.SET_B), AGAIN_A(FieldText.CHECK_A), AGAIN_B(FieldText.CHECK_B), RETAKE(FieldText.REDO_MARKS);
        final FieldText label;
        Action(FieldText label) { this.label = label; }
    }

    interface Callbacks {
        void status(int revision, String message, boolean canMatch, boolean canConfirm, boolean confirmed,
                    Action action, boolean ready);
        void changedRoll(RollChange change, boolean applied);
        void spatial(int revision, String prompt, SpatialGuide.Stage stage, boolean ready, boolean previous, boolean next, boolean align);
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
    private SpatialGuide spatial;
    private final RoomSensing measuredRoom = new RoomSensing();
    private boolean senseDepth;
    private RollChange pendingRoll;
    private float[] secondA;
    private FieldCanvas canvas;
    private FloorGrid grid;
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

    void open(Session next, FieldPlan layout, boolean useMarks, boolean quick, boolean depth, boolean animate) {
        TwoMarks selected = useMarks ? layout.marks : null;
        if (session != next || plan != layout || marks != selected) reset();
        marks = selected;
        spatial = quick && selected==null ? new SpatialGuide(layout,depth) : null;
        senseDepth = depth;
        if (spatial!=null) spatial.animate=animate;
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
        pendingRoll = null;
        measuredRoom.reset();
        if (grid!=null) grid.clear();
        if (spatial!=null) spatial.reset();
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

    void drag(FieldCanvas.Projection frame, boolean begin, float x, float y, boolean two, float x2, float y2) {
        if (spatial==null || !current(frame.revision) || !clock.steady(SystemClock.elapsedRealtime()) ||
            SystemClock.uptimeMillis()-frame.at>180) return;
        if (begin) spatial.release();
        float[] placement=spatial.drag(begin,frame.hit(x,y,true),two ? frame.hit(x2,y2,true) : null,two);
        // Keep one revision during a gesture. No delayed confirmation may
        // carry across the release, which proposes the final transform.
        if (Alignment.upright(placement)) state.placement=placement;
    }

    void release(int revision) {
        if (spatial==null || !spatial.dragging || revision!=state.revision()) return;
        spatial.release();
        state.propose(state.placement,0);
    }

    void align(int revision) {
        if (spatial==null || !current(revision) || !clock.steady(SystemClock.elapsedRealtime())) return;
        float[] proposal=spatial.align();
        if (Alignment.upright(proposal)) state.propose(proposal,0);
    }

    void guide(int revision, SpatialGuide.Stage expected, int step) {
        if (spatial==null || !current(revision) || spatial.stage!=expected ||
            !clock.steady(SystemClock.elapsedRealtime()) || state.placement==null) return;
        if (spatial.advance(expected,step)) state.propose(state.placement,0);
    }

    // Commit on the next tracked frame so a stale wall or missing floor can
    // never be hidden by a picker that stayed open during a camera move.
    void changeRoll(RollChange change) {
        if (!current(change.revision) || pendingRoll!=null || plan!=change.before) {
            ui.changedRoll(change,false);
            return;
        }
        pendingRoll=change;
    }

    void tap(FieldCanvas.Projection frame, float x, float y, float radius) {
        if (spatial!=null) {
            if (current(frame.revision) && spatial.select(frame.hit(x,y,false))) state.propose(state.placement,0);
            return;
        }
        if (!current(frame.revision) || !state.confirmed || state.waiting) return;
        int[] vertex = FieldCanvas.nearest(plan, frame, new float[]{x,y}, radius);
        if (vertex == null) ui.notice(FieldText.APPROACH_POINT.text());
        else ui.measure(state.revision(), vertex[0], vertex[1]);
    }

    void record(int revision, int guide, int index, double missMm) {
        if (!current(revision) || !state.record(revision, plan, guide, index, missMm, canvas.worldPose(), measuredRoom)) {
            if (state.interrupted() != null) reset();
            ui.notice(FieldText.EXPIRED_CHECK.text());
            return;
        }
        if (state.stopped() != null) reset();
    }

    void report(int revision) {
        if (!current(revision) || origin == null || floor == null || floor.getTrackingState() != TrackingState.TRACKING ||
                (direction != null && direction.getTrackingState() != TrackingState.TRACKING) ||
                origin.getTrackingState() != TrackingState.TRACKING) {
            ui.notice(FieldText.CHECK_POSITION.text());
            return;
        }
        try { ui.export(revision, spatial==null ? state.report(revision, canvas.worldPose(), measuredRoom) :
            state.quickReport(revision, canvas.worldPose(), spatial)); }
        catch (JSONException ex) { ui.notice(FieldText.RECONFIRM_POSITION.text()); }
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
                ui.notice(FieldText.SHOW_WALLS.text());
                return;
            }
            releaseDirection();
            clearAim();
            ui.infer(state.request(now), observations.toString());
        } catch (JSONException e) {
            ui.notice(FieldText.RECHECK_WALLS.text());
        }
    }

    void answer(int request, JSONObject candidate) {
        long now = SystemClock.elapsedRealtime();
        if (!fresh() || !state.accept(request, now)) return;
        if (!survey.current(now) || survey.expanded()) {
            ui.notice(FieldText.EXPIRED_WALLS.text());
            return;
        }
        if (candidate != null && "match".equals(candidate.optString("state")) && candidate.optInt("count") >= 3) {
            state.propose(FieldPlan.placement(candidate.optDouble("x"), candidate.optDouble("z"), candidate.optDouble("angle")),
                candidate.optInt("count"));
            if (state.placement != null) {
                instruction = FieldText.SHARED_CORNERS.format(candidate.optInt("count"));
                return;
            }
        }
        ui.notice(candidate == null ? FieldText.NO_MATCH.text() : FieldText.registrationReason(candidate.optString("reason", FieldText.RECHECK_WALLS.text())));
    }

    @Override public void onSurfaceCreated(GL10 unused, EGLConfig config) {
        try {
            reset();
            canvas = new FieldCanvas();
            grid = new FloorGrid();
            rotation = -1;
        } catch (RuntimeException ex) {
            canvas = null;
            message(FieldText.NO_CAMERA_IMAGE.text());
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
                loss(FieldText.NO_FRAME.text());
                return;
            }
            canvas.camera(frame);
            Camera camera = frame.getCamera();
            if (camera.getTrackingState() != TrackingState.TRACKING) {
                loss(switch (camera.getTrackingFailureReason()) {
                    case EXCESSIVE_MOTION -> FieldText.SLOW_DOWN.text();
                    case INSUFFICIENT_LIGHT -> FieldText.MORE_LIGHT.text();
                    case INSUFFICIENT_FEATURES -> FieldText.SHOW_TEXTURE.text();
                    default -> FieldText.KNOWN_CORNER.text();
                });
                return;
            }
            if (floor != null) floor = activePlane(floor);
            if (origin != null && (origin.getTrackingState() != TrackingState.TRACKING ||
                    floor == null || floor.getTrackingState() != TrackingState.TRACKING ||
                    floor.getType() != Plane.Type.HORIZONTAL_UPWARD_FACING ||
                    !floor.isPoseInPolygon(origin.getPose()) ||
                    raisedSurface(camera.getPose().ty(), origin.getPose().ty()) ||
                    Math.abs(floor.getCenterPose().ty() - origin.getPose().ty()) > .02f)) {
                loss(FieldText.FLOOR_LOST.text());
                return;
            }
            state.tracking = true;
            if (state.expire(now)) ui.notice(FieldText.EXPIRED_MATCH.text());
            if (!state.waiting && state.placement == null) findFloor(frame, camera);
            if (spatial!=null && origin==null && provisional!=null && candidate!=null && clock.steady(now)) {
                Pose at=provisional.getPose().compose(Pose.makeTranslation(candidate));
                if (floor.isPoseInPolygon(at)) {
                    origin=grid.acquire(floor,at);
                    Pose base=origin.getPose();
                    spatial.observe(session,base,floor,frame,now);
                    float[] placement=spatial.start(base,camera,at);
                    // This independent world anchor monitors map distortion,
                    // never an external check of the requested location.
                    baseline=new float[]{1.5f*placement[0],0,1.5f*placement[2]};
                    direction=session.createAnchor(base.compose(Pose.makeTranslation(baseline)));
                    state.propose(placement,0);
                    clearAim();
                }
            }
            if (spatial!=null && FloorGrid.visible(spatial.stage)) drawGrid(camera,now);
            else if (grid.plane()!=null) grid.clear();
            if (origin != null) {
                Pose pose = origin.getPose();
                if (direction != null && directionLost(pose)) {
                    loss(marks == null ? FieldText.DIRECTION_CHANGED.text() : FieldText.MARKS_MOVED.text());
                    return;
                }
                if (spatial!=null) {
                    float[] refined=spatial.observe(session,pose,floor,frame,now);
                    if (refined!=null) state.propose(refined,0);
                }
                else if (!state.confirmed && marks == null) {
                    survey.update(frame, pose.inverse(), now);
                    if (survey.expanded() && state.discardSharedMatch()) {
                        // Keep the origin and observations for a fresh shared-wall solve.
                        instruction = "";
                        ui.notice(FieldText.RECHECK_WALLS.text());
                    }
                }
                if (state.placement != null && direction == null &&
                        (!survey.supported() || (!state.confirmed && !survey.current(now)))) {
                    loss(FieldText.WALLS_LOST.text());
                    return;
                }
                if (spatial==null && state.confirmed)
                    measuredRoom.scan(session,pose.inverse(),floor,frame,now,senseDepth);
                if (pendingRoll!=null) {
                    RollChange change=pendingRoll;
                    pendingRoll=null;
                    boolean applied=current(change.revision) && change.apply(plan,state,spatial,measuredRoom);
                    if (applied) plan=change.after;
                    ui.changedRoll(change,applied);
                }
                // Keep all virtual cues off the physical marks until both independent repeats are complete.
                if (marks == null || state.placement != null)
                    canvas.overlay(camera, pose, state.placement, plan, state.confirmed, direction != null, preview, marks == null, spatial);
                if (spatial!=null && spatial.lostSupport()) {
                    loss(FieldText.CLEARANCE_CHANGED.text());
                    return;
                }
                if (spatial!=null) spatial.orient(canvas);
                if (spatial!=null && spatial.stage==SpatialGuide.Stage.CHECK)
                    spatial.inspect(frame,canvas,canvas.aim(0,1-2*aimY(width,height)/height),now);
                if (state.placement != null && !Alignment.upright(canvas.worldPose())) {
                    loss(FieldText.POSE_CHANGED.text());
                    return;
                }
            }
            if (GLES20.glGetError() != GLES20.GL_NO_ERROR) {
                loss(FieldText.GUIDES_FAILED.text());
                return;
            }
            clock.presented();
            renderedRevision = state.revision();
            projection = (state.confirmed || spatial!=null && state.placement!=null) ? canvas.projection(renderedRevision, width, height, SystemClock.uptimeMillis()) : null;
            if (spatial!=null && origin!=null) message(spatial.prompt());
            else if (state.confirmed) message(FieldText.POSITION_CONFIRMED.format(state.markCount()));
            else if (state.waiting) message(FieldText.FIND_CORNERS.text());
            else if (state.placement != null) message(instruction);
            else message(hint);
        } catch (CameraNotAvailableException | RuntimeException ex) {
            loss(FieldText.CAMERA_INTERRUPTED.text());
        }
    }

    // Keep previously acquired floor in view as the aim moves away. The
    // preview uses the same plane as placement and excludes raised surfaces.
    private void drawGrid(Camera camera,long now) {
        Plane p=floor;
        if (p==null && grid.plane()!=null) p=activePlane(grid.plane());
        float eye=camera.getPose().ty();
        if (p==null || p.getTrackingState()!=TrackingState.TRACKING ||
                (origin==null && raisedSurface(eye,p.getCenterPose().ty()))) {
            grid.clear();
            return;
        }
        Pose seed=origin!=null ? origin.getPose() :
            provisional!=null ? provisional.getPose() : p.getCenterPose();
        grid.draw(camera,p,seed,origin!=null,now,spatial.animate);
    }

    private boolean directionLost(Pose pose) {
        if (direction.getTrackingState() != TrackingState.TRACKING) return true;
        Pose endpoint = direction.getPose();
        float[] live = pose.inverse().transformPoint(endpoint.getTranslation());
        if (marks == null) return FloorAim.drifted(baseline, live, spatial==null ? plan.radius : spatial.driftRadius());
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
        hint = origin == null ? FieldText.SHOW_FLOOR.text() :
            marks != null ? FieldText.SAME_FLOOR.text() :
            FieldText.RIGHT_AXIS.text();
        for (HitResult hit : frame.hitTest(width * .5f, aimY(width, height))) {
            if (!(hit.getTrackable() instanceof Plane)) continue;
            Plane p = activePlane((Plane)hit.getTrackable());
            Pose at = hit.getHitPose();
            if (p.getTrackingState() != TrackingState.TRACKING || !p.isPoseInPolygon(at)) continue;
            // Do not aim through the nearest surface at a hidden floor.
            if (p.getType() != Plane.Type.HORIZONTAL_UPWARD_FACING ||
                !FloorAim.supported(camera.getPose().ty() - at.ty(), hit.getDistance(), p.getExtentX(), p.getExtentZ())) {
                hint = FieldText.LARGER_FLOOR.text();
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
                hint = FieldText.MINIMUM_SPAN.text();
                break;
            }
            candidate = aim.add(frame.getTimestamp(), point);
            if (origin == null && candidate != null && raisedSurface(camera.getPose().ty(), at.ty())) {
                hint = FieldText.RAISED_SURFACE.text();
                candidate = null;
                return;
            }
            if (spatial!=null) {
                hint=FieldText.HOLD_FOR_OUTLINE.text();
                return;
            }
            if (marks != null) {
                String go = switch (action()) {
                    case MARK_A -> FieldText.AIM_A.format(TwoMarks.mm(marks.span));
                    case MARK_B -> FieldText.AIM_B.format(TwoMarks.mm(marks.span));
                    case AGAIN_A -> FieldText.REPEAT_A.text();
                    default -> FieldText.REPEAT_B.text();
                };
                hint = go + (candidate == null ? " " + FieldText.HOLD_STILL.text() : "");
                return;
            }
            if (origin != null) preview = point;
            if (candidate != null && origin != null && FieldPlan.direction(candidate) == null) candidate = null;
            if (origin == null) hint = candidate == null ? FieldText.AIM_CENTER.text() :
                FieldText.VERIFY_CENTER.text();
            else {
                double metres = Math.round(10 * Math.hypot(point[0], point[2])) / 10.0;
                hint = FieldText.DISTANCE_RIGHT.format(FieldText.decimal(metres)) + " " + (metres < 2 ? FieldText.TRY_TWO_METERS.text() + " " : "") +
                    (candidate == null ? FieldText.HOLD_STILL.text() : FieldText.APPLY_DIRECTION.text());
            }
            return;
        }
        clearAim();
    }

    private static String span(float[] point) {
        return FieldText.decimal(Math.round(100 * Math.hypot(point[0],point[2])) / 100.0) + " m";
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
            ui.notice(FieldText.RETRY_STILL.text());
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
                instruction = FieldText.SPAN.format(span(baseline)) + " " + (Math.hypot(baseline[0],baseline[2]) < 2 ?
                    FieldText.SPAN_ADVICE.text() + " " : "") + FieldText.AMBER_GUIDES.text();
            }
            clearAim();
        } catch (RuntimeException ex) {
            loss(FieldText.HOLD_FAILED.text());
        }
    }

    private void captureMark(Action requested, Pose target) {
        if (!floor.isPoseInPolygon(target)) {
            loss(FieldText.OFF_FLOOR.text());
            return;
        }
        if (requested == Action.MARK_B) {
            if (!marks.acceptsB(candidate)) {
                ui.notice(FieldText.BAD_SPACING.format(TwoMarks.mm(marks.span)));
                return;
            }
            direction = session.createAnchor(target);
            baseline = candidate;
            state.propose(null, 0);
        } else if (requested == Action.AGAIN_A) {
            if (!marks.acceptsReturn(baseline, candidate)) {
                loss(FieldText.BAD_A.text());
                return;
            }
            secondA = candidate;
            state.propose(null, 0);
        } else if (requested == Action.AGAIN_B) {
            float[] fit = marks.fit(baseline, secondA, candidate);
            if (fit == null || !Alignment.upright(fit)) {
                loss(FieldText.BAD_B.text());
                return;
            }
            state.propose(fit, 0);
            instruction = plan.diamonds.isEmpty() ? FieldText.CONFIRM_SEPARATE.text() :
                FieldText.CONFIRM_DIAMONDS.text();
        }
    }

    private void loss(String reason) {
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
        if (origin != null) ui.notice(reason);
        if (state.tracking) reset();
        message(reason);
    }

    private void message(String text) {
        if (spatial!=null) {
            boolean ready=spatial.stage!=SpatialGuide.Stage.FIND &&
                (spatial.stage!=SpatialGuide.Stage.PLACE || spatial.ready());
            boolean align=spatial.canAlign();
            String key=state.revision()+text+spatial.stage+ready+align;
            if (!key.equals(lastMessage)) {
                lastMessage=key;
                ui.spatial(state.revision(),text,spatial.stage,ready,spatial.previous(),spatial.next(),align);
            }
            return;
        }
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
