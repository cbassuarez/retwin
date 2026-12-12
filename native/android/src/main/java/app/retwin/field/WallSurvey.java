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
import java.util.HashMap;
import java.util.List;
import java.util.Map;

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

    private final List<Plane> pending = new ArrayList<>();
    void reset() { walls.clear(); pending.clear(); }

    private void prune(long now) {
        walls.entrySet().removeIf(entry -> {
            if (!tracked(entry.getKey())) return true;
            entry.getValue().removeIf(sample -> now - sample.at > 15000 || now < sample.at);
            return entry.getValue().isEmpty();
        });
    }

    boolean supported() {
        return pending.size() >= 3 && pending.stream().allMatch(WallSurvey::tracked);
    }

    boolean current(long now) {
        prune(now);
        return pending.size() >= 3 && pending.stream().allMatch(p -> walls.containsKey(p) && walls.get(p).size() >= 3);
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

    JSONObject observations(long now) throws JSONException {
        prune(now);
        pending.clear();
        JSONArray list = new JSONArray();
        for (Map.Entry<Plane, List<Sample>> entry : walls.entrySet()) {
            List<Sample> samples = entry.getValue();
            if (!tracked(entry.getKey()) || samples.size() < 3) continue;
            pending.add(entry.getKey());
            Sample last = samples.get(samples.size()-1);
            double sum = 0, range = 0, incidence = 1;
            for (Sample s : samples) {
                double err = Math.max(s.distance(last.a[0], last.a[1]), s.distance(last.b[0], last.b[1]));
                sum += err * err;
                range = Math.max(range, s.range);
                incidence = Math.min(incidence, s.incidence);
            }
            list.put(new JSONObject().put("a", new JSONArray(last.a)).put("b", new JSONArray(last.b))
                .put("range", range).put("incidence", incidence).put("views", samples.size())
                .put("scatter", 1000*Math.sqrt(sum / (samples.size()-1))));
        }
        return new JSONObject().put("walls", list);
    }
}
