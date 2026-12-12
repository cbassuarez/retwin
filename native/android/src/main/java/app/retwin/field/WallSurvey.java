package app.retwin.field;

import com.google.ar.core.Frame;
import com.google.ar.core.Plane;
import com.google.ar.core.Pose;
import com.google.ar.core.TrackingState;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Use measured vertical supports in the coordinate system of the floor anchor.
 * Multiple render frames from the same viewpoint are one observation. */
final class WallSurvey {
    private static final class Sample {
        final long at;
        final float[] camera;
        final float nx, nz, d;
        final float[] a, b;
        final double range, incidence;

        Sample(Pose wall, float[] eye, float min, float max, long now) {
            at = now;
            camera = eye;
            float[] n = wall.getYAxis();
            nx = n[0];
            nz = n[2];
            d = nx * wall.tx() + nz * wall.tz();
            a = new float[]{wall.tx()+min*nz, wall.tz()-min*nx};
            b = new float[]{wall.tx()+max*nz, wall.tz()-max*nx};
            range = Math.hypot(wall.tx() - eye[0], wall.tz() - eye[2]);
            incidence = Math.min(1, distance(eye[0], eye[2]) / Math.max(.001, range));
        }

        double distance(float x, float z) { return Math.abs(nx*x + nz*z - d); }
    }

    private final Map<Plane, List<Sample>> walls = new HashMap<>();

    // Keep all eligible identities even when the solver only sees the closest 40.
    // A different ranking of the same walls is not new evidence.
    static final class Snapshot<T> {
        final Set<T> known = new HashSet<>();
        final List<T> selected = new ArrayList<>();

        void capture(Map<T, Reading> readings) {
            known.clear();
            selected.clear();
            readings.forEach((id, r) -> { if (r.eligible()) known.add(id); });
            known.stream().sorted(Comparator.comparingDouble(id -> readings.get(id).range))
                .limit(40).forEachOrdered(selected::add);
        }
    }

    private final Snapshot<Plane> pending = new Snapshot<>();
    void reset() { walls.clear(); pending.known.clear(); pending.selected.clear(); }

    private void prune(long now) {
        walls.entrySet().removeIf(entry -> {
            if (!tracked(entry.getKey())) return true;
            entry.getValue().removeIf(sample -> now - sample.at > 15000 || now < sample.at);
            return entry.getValue().isEmpty();
        });
    }

    boolean supported() {
        return pending.selected.size() >= 3 && pending.selected.stream().allMatch(WallSurvey::tracked);
    }

    boolean current(long now) {
        prune(now);
        return pending.selected.size() >= 3 && pending.selected.stream().allMatch(p -> walls.containsKey(p) && walls.get(p).size() >= 3);
    }

    boolean expanded() {
        if (pending.selected.isEmpty()) return false;
        for (Map.Entry<Plane, List<Sample>> entry : walls.entrySet()) {
            if (!pending.known.contains(entry.getKey()) && entry.getValue().size() >= 3 &&
                    measure(entry.getValue()).eligible()) return true;
        }
        return false;
    }

    void update(Frame frame, Pose worldToFloor, long now) {
        float[] eye = worldToFloor.transformPoint(frame.getCamera().getPose().getTranslation());
        prune(now);
        for (Plane plane : frame.getUpdatedTrackables(Plane.class)) {
            if (plane.getType() != Plane.Type.VERTICAL || !tracked(plane)) continue;
            Pose wall = worldToFloor.compose(plane.getCenterPose());
            float[] normal = wall.getYAxis();
            if (Math.abs(normal[1]) > .05) continue;
            List<Sample> samples = walls.computeIfAbsent(plane, ignored -> new ArrayList<>());
            boolean newView = true;
            for (Sample prior : samples) {
                if (Math.hypot(eye[0]-prior.camera[0], eye[2]-prior.camera[2]) < .15) newView = false;
            }
            if (!newView) continue;
            // Project the measured polygon, never the unbounded plane.
            FloatBuffer polygon = plane.getPolygon();
            float left = Float.POSITIVE_INFINITY, right = Float.NEGATIVE_INFINITY;
            for (int i = 0; i + 1 < polygon.limit(); i += 2) {
                float[] pt = wall.rotateVector(new float[]{polygon.get(i), 0, polygon.get(i+1)});
                float along = pt[0]*normal[2] - pt[2]*normal[0];
                left = Math.min(left, along);
                right = Math.max(right, along);
            }
            if (right - left < .25) continue;
            if (samples.size() >= 12) samples.remove(0);
            samples.add(new Sample(wall, eye, left, right, now));
        }
    }

    private static boolean tracked(Plane p) {
        return p.getSubsumedBy() == null && p.getTrackingState() == TrackingState.TRACKING;
    }

    record Reading(float[] a, float[] b, double range, double incidence, int views, double scatter) {
        // Keep the wall gate in sync with registration.ts.
        boolean eligible() {
            return views >= 3 && range > 0 && range <= 20 && incidence > .05 && incidence <= 1 &&
                scatter >= 0 && scatter <= 100 && Math.hypot(a[0]-b[0], a[1]-b[1]) > .25 &&
                Math.max(Math.abs(a[0]), Math.abs(a[1])) < 1000 && Math.max(Math.abs(b[0]), Math.abs(b[1])) < 1000;
        }
    }

    private static Reading measure(List<Sample> samples) {
        Sample last = samples.get(samples.size()-1);
        double sum = 0, range = 0, incidence = 1;
        for (Sample s : samples) {
            double err = Math.max(s.distance(last.a[0], last.a[1]), s.distance(last.b[0], last.b[1]));
            sum += err * err;
            range = Math.max(range, s.range);
            incidence = Math.min(incidence, s.incidence);
        }
        return new Reading(last.a, last.b, range, incidence, samples.size(), 1000*Math.sqrt(sum / (samples.size()-1)));
    }

    JSONObject observations(long now) throws JSONException {
        prune(now);
        Map<Plane, Reading> readings = new HashMap<>();
        walls.forEach((plane, samples) -> {
            if (samples.size() >= 3) readings.put(plane, measure(samples));
        });
        pending.capture(readings);
        JSONArray list = new JSONArray();
        for (Plane id : pending.selected) {
            Reading r = readings.get(id);
            list.put(new JSONObject().put("a", new JSONArray(r.a)).put("b", new JSONArray(r.b))
                .put("range", r.range).put("incidence", r.incidence).put("views", r.views).put("scatter", r.scatter));
        }
        return new JSONObject().put("walls", list);
    }
}
