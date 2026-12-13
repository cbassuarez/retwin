package app.retwin.field;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** One revision identifies exactly one proposal, confirmation or set of
 * measurements. Every delayed action must carry the revision it saw. */
final class Alignment {
    /** Each accepted reading freezes the complete trace and the exact pose
     * used for it. No callback needs the AR session to assemble this report. */
    static final class Snapshot {
        final FieldPlan plan;
        final String observation;
        final double missMm;
        final int count;

        Snapshot(FieldPlan plan, String observation, double missMm, int count) {
            this.plan = plan;
            this.observation = observation;
            this.missMm = missMm;
            this.count = count;
        }

        boolean stopsGuidance() { return missMm > plan.stopLimitMm || count == 500; }

        String explanation() {
            String reason = FieldText.PLACEMENT_ENDED.text();
            if (missMm > plan.stopLimitMm)
                reason = FieldText.LIMIT_EXCEEDED.format(FieldText.decimal(missMm), FieldText.decimal(plan.stopLimitMm));
            else if (count == 500) reason = FieldText.COUNT_LIMIT.text();
            FieldText readings = count == 1 ? FieldText.ONE_READING : FieldText.MANY_READINGS;
            return reason + " " + readings.format(count, plan.name);
        }
    }

    private volatile int generation;
    private volatile Snapshot latest;
    private volatile Snapshot interrupted;
    private int matched;
    private long requestedAt;
    private JSONArray marks = new JSONArray();
    boolean waiting, confirmed;
    volatile boolean tracking;
    float[] placement;

    int request(long now) {
        propose(null, 0);
        waiting = true;
        requestedAt = now;
        return generation;
    }

    boolean expire(long now) {
        if (!waiting || (now >= requestedAt && now - requestedAt <= 750)) return false;
        propose(null, 0);
        return true;
    }

    boolean accept(int pending, long now) {
        if (pending != generation || !waiting || !tracking || expire(now)) return false;
        waiting = false;
        return true;
    }

    boolean discardSharedMatch() {
        if (confirmed || (!waiting && matched == 0)) return false;
        propose(null, 0);
        return true;
    }

    void lost() {
        tracking = false;
        propose(null, 0);
    }

    void propose(float[] transform, int sharedCount) {
        waiting = confirmed = false;
        // Never replace a marked placement. The UI must collect the report
        // after the GL thread has paused, even when reset was called twice.
        if (latest != null && interrupted == null) interrupted = latest;
        latest = null;
        if (interrupted != null) tracking = false;
        boolean supported = interrupted == null && (sharedCount == 0 || (sharedCount >= 3 && sharedCount <= 24));
        placement = supported && upright(transform) ? transform.clone() : null;
        matched = placement == null ? 0 : sharedCount;
        marks = new JSONArray();
        generation++;
    }

    void confirm(int revision) {
        if (revision == generation && tracking && placement != null && !waiting && !confirmed) {
            confirmed = true;
            generation++;
        }
    }

    int revision() { return generation; }
    int markCount() { return marks.length(); }

    /** Invalidate old taps and report requests without touching either anchor,
     * the placement, matched wall count or operator confirmation. */
    boolean changeRoll(int revision, FieldPlan before, FieldPlan after) {
        if (revision != generation || !tracking || waiting || !upright(placement) ||
                interrupted != null || stopped()!=null || (latest!=null && latest.plan!=before)) return false;
        // Each mark already records its own roll. Preserve the frozen pose and
        // observation bytes while switching the report's current stock.
        if (latest!=null) latest=new Snapshot(after,latest.observation,latest.missMm,latest.count);
        generation++;
        return true;
    }

    Snapshot stopped() {
        Snapshot s = latest;
        return s != null && s.stopsGuidance() ? s : null;
    }

    Snapshot interrupted() { return interrupted; }

    /** Transfer ownership once, after the renderer has released the anchors. */
    Snapshot takeInterrupted() {
        Snapshot s = interrupted;
        interrupted = null;
        return s;
    }

    boolean record(int revision, FieldPlan plan, int guide, int index, double missMm, float[] world) {
        return record(revision,plan,guide,index,missMm,world,null);
    }

    boolean record(int revision, FieldPlan plan, int guide, int index, double missMm, float[] world, RoomSensing room) {
        if (revision != generation || interrupted != null || stopped() != null || !confirmed || !tracking ||
                (latest != null && latest.plan != plan) || !Double.isFinite(missMm) ||
                !plan.hasPoint(guide,index) || !upright(world) ||
                missMm < 0 || missMm > 1e6 || marks.length() >= 500) return false;
        try {
            marks.put(new JSONObject().put("lineId", plan.ids.get(guide)).put("index", index)
                .put("missMm", missMm).put("rollId", plan.rollId));
            generation++;
            latest = new Snapshot(plan, observation(generation, world, room), missMm, marks.length());
            return true;
        } catch (JSONException ex) { lost(); return false; }
    }

    String report(int revision, float[] world) throws JSONException {
        return report(revision,world,null);
    }

    String report(int revision, float[] world, RoomSensing room) throws JSONException {
        // A camera move after a reading cannot relabel it with a later pose.
        if (latest != null && revision == generation && tracking && confirmed && upright(world))
            return latest.observation;
        return observation(revision,world,room);
    }

    String observation(int revision, float[] world) throws JSONException {
        return observation(revision,world,null);
    }

    private String observation(int revision, float[] world, RoomSensing room) throws JSONException {
        if (revision != generation || !confirmed || !tracking || placement == null || !upright(world))
            throw new JSONException(FieldText.RECONFIRM_POSITION.text());
        return encode(world,room);
    }

    /** A locked quick placement may export geometry, but never carries a
     * camera comparison into the independent readings or confirms a survey. */
    String quickReport(int revision, float[] world, SpatialGuide guide) throws JSONException {
        if (revision != generation || !tracking || !guide.locked() || !upright(placement) || !upright(world) ||
                waiting || confirmed || matched!=0 || marks.length()!=0 || interrupted!=null)
            throw new JSONException(FieldText.RECONFIRM_POSITION.text());
        return encode(world,guide.room);
    }

    private String encode(float[] world, RoomSensing room) throws JSONException {
        JSONObject record = new JSONObject().put("platform","android").put("x",world[12]).put("z",world[14])
            .put("angle",Math.atan2(world[2],world[0])).put("floorY",world[13])
            .put("method",matched > 0 ? "match" : "manual").put("count",matched).put("marks",marks);
        if (room!=null) record.put("room",room.drawing(placement));
        return record.toString();
    }

    // The report represents only a translation and yaw. Do not flatten scale,
    // reflection or a tilted guide into an apparently valid placement.
    static boolean upright(float[] m) {
        if (m == null || m.length != 16) return false;
        for (float x : m) if (!Float.isFinite(x) || Math.abs(x) >= 1000) return false;
        double eps = 1e-4;
        return Math.abs(Math.hypot(m[0],m[2]) - 1) < eps &&
            Math.abs(m[8]+m[2]) < eps && Math.abs(m[10]-m[0]) < eps &&
            Math.abs(m[5]-1) < eps && Math.abs(m[15]-1) < eps &&
            Math.abs(m[1])+Math.abs(m[3])+Math.abs(m[4])+Math.abs(m[6])+
            Math.abs(m[7])+Math.abs(m[9])+Math.abs(m[11]) < eps;
    }

    static boolean fresh(long timestamp, long ageMs) {
        return timestamp > 0 && ageMs >= 0 && ageMs < 500;
    }
}
