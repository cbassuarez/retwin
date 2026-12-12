package app.retwin.field;

import com.google.ar.core.Camera;
import com.google.ar.core.Frame;
import com.google.ar.core.Plane;
import com.google.ar.core.Pose;
import com.google.ar.core.Session;

/** The ordinary camera workflow. No survey, mark or report is created here. */
final class SpatialGuide {
    enum Stage { FIND, PLACE, TAPE, CHECK }
    final RoomSensing room = new RoomSensing();
    private final TapeSight sight=new TapeSight();
    private final boolean depth;
    private FieldPlan plan;
    private SpatialLayout layout;
    Stage stage=Stage.FIND;
    int focus;
    boolean dragging, animate;
    private boolean clear, onFloor, adjusted;
    private double initialHeading;
    private long lastSearch;
    private long lastRead;
    private long lastImage;
    private String guidance="", direction="";
    private SpatialLayout.Station station;
    private double offset=Double.NaN;

    SpatialGuide(FieldPlan plan, boolean depth) {
        this.plan=plan;
        this.depth=depth;
        reset();
    }

    void reset() {
        stage=Stage.FIND;
        focus=SpatialLayout.adjacent(plan,-1,1);
        layout=null;
        dragging=clear=onFloor=adjusted=false;
        lastSearch=0;
        direction="";
        room.reset();
        clearSight();
    }

    void clearSight() {
        sight.clear();
        station=null;
        offset=Double.NaN;
        lastRead=lastImage=0;
        guidance=FieldText.AIM_TAPE.text();
    }

    float[] start(Pose floor, Camera camera, Pose aim) {
        Pose inverse=floor.inverse();
        float[] right=inverse.rotateVector(camera.getDisplayOrientedPose().getXAxis());
        float[] target=inverse.transformPoint(aim.getTranslation());
        layout=new SpatialLayout(plan);
        layout.floor=room.floor;
        initialHeading=Math.atan2(right[2],right[0]);
        layout.suggest(initialHeading,room.walls,target[0],target[2]);
        stage=Stage.PLACE;
        return layout.transform();
    }

    float[] start(double heading) {
        layout=new SpatialLayout(plan);
        layout.suggest(heading,room.walls);
        stage=Stage.PLACE;
        return layout.transform();
    }

    float[] observe(Session session, Pose floor, Plane plane, Frame frame, long now) {
        room.scan(session,floor.inverse(),plane,frame,now,depth);
        if (layout==null) return null;
        boolean changed=false;
        if (stage==Stage.PLACE && !dragging && now-lastSearch>=250 &&
                (!clear || !onFloor || !adjusted && !layout.keyed() && layout.canAlign(room.walls))) {
            lastSearch=now;
            changed=layout.refine(adjusted?layout.angle:initialHeading,room.walls);
        }
        support(layout.supported(), !room.saturated() && layout.clear(room.walls) && layout.keySupported(room.walls));
        if (!clear || !onFloor) clearSight();
        return changed ? layout.transform() : null;
    }

    boolean showFootprint() { return stage!=Stage.PLACE || clear; }

    void support(boolean supported,boolean open) {
        onFloor=supported;
        clear=open;
    }

    boolean advance(Stage expected,int step) {
        if (expected!=stage || stage==Stage.FIND || !onFloor || !clear) return false;
        if (stage==Stage.PLACE) {
            if (!ready() || step!=0) return false;
            stage=Stage.TAPE;
        } else if (step==0) {
            stage=stage==Stage.TAPE ? Stage.CHECK : Stage.TAPE;
        } else {
            if (Math.abs(step)!=1) return false;
            int i=SpatialLayout.adjacent(plan,focus,step);
            if (i==focus) return false;
            focus=i;
        }
        direction="";
        clearSight();
        return true;
    }

    boolean lostSupport() { return (stage==Stage.TAPE || stage==Stage.CHECK) && (!onFloor || !clear); }

    boolean locked() {
        return (stage==Stage.TAPE || stage==Stage.CHECK) && onFloor && clear && layout!=null;
    }

    /** Called only after the new footprint fits this lock. Keep the snapped
     * key, strip index and stage. Old edge samples apply to the old roll. */
    void replaceRoll(FieldPlan next, FloorFootprint footprint) {
        layout.replaceFootprint(footprint);
        plan=next;
        direction="";
        clearSight();
    }

    boolean canAlign() {
        return stage==Stage.PLACE && !dragging && layout!=null && layout.canAlign(room.walls);
    }

    float[] align() {
        if (!canAlign()) return null;
        adjusted=true;
        return layout.align(room.walls) ? layout.transform() : null;
    }

    boolean ready() { return stage==Stage.PLACE && !dragging && onFloor && clear; }

    String prompt() {
        if (stage==Stage.PLACE) {
            if (room.saturated()) return FieldText.TOO_MANY_OBSTACLES.text();
            if (!clear) return FieldText.WALL_OR_OBSTACLE.text();
            if (!onFloor) return FieldText.SCAN_BELOW.text();
            return (layout.keyed() ? FieldText.SNAP_WALL.text() : FieldText.SNAP_GRID.text()) + " " +
                FieldText.QUARTER_TURNS.text();
        }
        if (!direction.isEmpty()) return direction;
        if (stage==Stage.TAPE) return FieldText.FOLLOW_STRIP.text();
        return guidance;
    }

    void orient(FieldCanvas canvas) {
        if (stage!=Stage.TAPE && stage!=Stage.CHECK) return;
        direction=canvas.direction(plan.bands.get(focus));
    }

    boolean previous() { return SpatialLayout.adjacent(plan,focus,-1)!=focus; }
    boolean next() { return SpatialLayout.adjacent(plan,focus,1)!=focus; }

    boolean select(double[] point) {
        if (point==null || (stage!=Stage.TAPE && stage!=Stage.CHECK)) return false;
        double distance=.12;
        int best=-1;
        for (int i=0;i<plan.bands.size();i++) if (plan.floors.get(i)) {
            SpatialLayout.Station spot=SpatialLayout.closest(plan.bands.get(i),point[0],point[1]);
            if (spot!=null && spot.distance<distance) {
                best=i;
                distance=spot.distance;
            }
        }
        if (best<0 || best==focus) return false;
        focus=best;
        clearSight();
        return true;
    }

    float[] drag(boolean start, double[] a, double[] b, boolean two) {
        if (stage!=Stage.PLACE || a==null || two && b==null) return null;
        double angle=0;
        if (two) {
            if (Math.hypot(a[0]-b[0],a[1]-b[1])<.06) return null;
            angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
        }
        double x=two ? (a[0]+b[0])*.5 : a[0], z=two ? (a[1]+b[1])*.5 : a[1];
        if (start) {
            dragging=adjusted=true;
            layout.begin(x,z,angle,room.walls);
            return null;
        }
        return layout.move(x,z,angle,two) ? layout.transform() : null;
    }

    void release() {
        dragging=false;
        if (layout!=null) layout.end();
    }

    double driftRadius() { return layout==null ? plan.radius : plan.radius+Math.hypot(layout.x,layout.z); }

    /** Scan an isolated patch at the target, never a screenshot containing the guide. */
    void inspect(Frame frame, FieldCanvas canvas, double[] aim, long now) {
        if (stage!=Stage.CHECK) return;
        SpatialLayout.Station spot=aim==null ? null :
            SpatialLayout.profile(plan.bands.get(focus),aim[0],aim[1]);
        if (spot==null || spot.distance>.09 || station!=null && (Math.hypot(spot.x-station.x,spot.z-station.z)>.09 ||
            spot.dx*station.dx+spot.dz*station.dz<.98)) {
            clearSight();
            return;
        }
        if (now-lastRead>350) clearSight();
        if (now-lastRead>=90 && frame.getTimestamp()!=lastImage) {
            lastRead=now;
            lastImage=frame.getTimestamp();
            station=spot;
            double value=RoomSensing.readTape(frame,canvas.worldPose(),spot,plan.widths.get(focus),plan.channels.get(focus));
            float[] eye=frame.getCamera().getPose().getTranslation();
            float[] w=canvas.worldPose();
            double ex=eye[0]-w[12], ez=eye[2]-w[14];
            offset=sight.observe(spot,value,now,ex*w[0]+ez*w[2],ex*w[8]+ez*w[10]);
            if (!sight.seen()) guidance=FieldText.EDGES_MISSING.text();
            else if (!Double.isFinite(offset)) guidance=FieldText.STEP_SIDEWAYS.text();
            else if (Math.abs(offset)<=plan.stopLimitMm*.001) guidance=FieldText.LOCAL_MATCH.text();
            else guidance=FieldText.POSSIBLE_SHIFT.text();
        }
        if (Double.isFinite(offset) && Math.abs(offset)>plan.stopLimitMm*.001)
            canvas.correction(station,offset);
    }
}
