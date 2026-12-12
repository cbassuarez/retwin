package app.retwin.field;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.List;

/** Retwin and ARCore both use right-handed coordinates and metres.
 * The exported XZ coordinates are already in the planner's selected frame. */
final class FieldPlan {
    final String name, text, planId, revision, jobId, rollId;
    private String binding, reportRevision;
    String reviewNote = "";
    final List<FloatBuffer> guides = new ArrayList<>();
    final List<FloatBuffer> lengths = new ArrayList<>();
    final List<FloatBuffer> bands = new ArrayList<>();
    final List<FloatBuffer> diamonds = new ArrayList<>(3);
    final List<Float> widths = new ArrayList<>();
    final List<TapeSight.Channel> channels = new ArrayList<>();
    final List<float[]> colors = new ArrayList<>();
    final List<String> ids = new ArrayList<>();
    final List<String> captions = new ArrayList<>();
    final List<Boolean> floors = new ArrayList<>();
    final double floor, centreX, centreZ, radius, stopLimitMm, left, right, top, bottom;
    TwoMarks marks;

    FieldPlan(String text) throws JSONException { this(text, ""); }

    private FieldPlan(String text, String rollId) throws JSONException {
        this.text = text;
        this.rollId = rollId;
        JSONObject s = new JSONObject(text);
        JSONObject attributes = s.getJSONObject("attributes");
        JSONObject handoff = attributes.optJSONObject("handoff");
        if (!"retwin:session:1.0.0".equals(s.getString("definition")) || s.getString("thingId").isEmpty() ||
                attributes.getString("profileId").isEmpty() ||
                handoff == null || !"plan".equals(handoff.optString("kind")))
            throw new JSONException("Choose a plan.");
        jobId = s.getString("thingId");
        planId = handoff.getString("planId");
        revision = handoff.getString("revision");
        if (planId.trim().isEmpty() || jobId.equals(planId) || !revision.matches("[a-f0-9]{16}"))
            throw new JSONException("Choose an issued phone plan.");
        name = attributes.getString("name");
        JSONObject features = s.getJSONObject("features");
        double tolerance = features.getJSONObject("key").getJSONObject("properties").getJSONObject("tolerance").getDouble("green");
        if (!Double.isFinite(tolerance) || tolerance <= 0 ||
                features.getJSONObject("checks").getJSONObject("properties").getJSONArray("entries").length() != 0)
            throw new JSONException("Choose a new plan.");
        stopLimitMm = Math.min(6.35, tolerance * 1000);
        floor = features.getJSONObject("site").getJSONObject("properties").getDouble("floorToCenter");
        if (!Double.isFinite(floor) || floor <= 0 || floor > 1000) throw new JSONException("Check the floor.");
        JSONArray lines = features.getJSONObject("layout").getJSONObject("properties").getJSONArray("lines");
        boolean hasFloor = false;
        double lowX = 1000, lowZ = 1000, highX = -1000, highZ = -1000;
        int vertices = 0;
        for (int i = 0; i < lines.length(); i++) {
            JSONObject guide = lines.getJSONObject(i);
            String id = guide.getString("id");
            if (id.isEmpty() || ids.contains(id)) throw new JSONException("Check the line IDs.");
            ids.add(id);
            boolean onFloor = "floor".equals(guide.getString("plane"));
            floors.add(onFloor);
            if (!onFloor && !"wall".equals(guide.getString("plane"))) throw new JSONException("Unknown plane.");
            hasFloor |= onFloor;
            JSONArray points = guide.getJSONArray("pts");
            vertices += points.length();
            if (points.length() < 2 || vertices > 100000 || i >= 2048) throw new JSONException("Check plan size.");
            FloatBuffer coords = floats(points.length() * 3);
            for (int j = 0; j < points.length(); j++) {
                JSONArray p = points.getJSONArray(j);
                if (p.length() != 3) throw new JSONException("Check the coordinates.");
                double x = metric(p, 0), y = metric(p, 1) + floor, z = metric(p, 2);
                if (onFloor && Math.abs(y) > .001) throw new JSONException("Check the floor height.");
                if (onFloor) {
                    lowX = Math.min(lowX, x);
                    highX = Math.max(highX, x);
                    lowZ = Math.min(lowZ, z);
                    highZ = Math.max(highZ, z);
                }
                coords.put((float)x).put(onFloor ? 0f : (float)y).put((float)z);
            }
            coords.rewind();
            guides.add(coords);
            FloatBuffer distance=floats(points.length());
            double path=0;
            distance.put(0);
            for (int j=3;j<coords.limit();j+=3) {
                path+=Math.hypot(coords.get(j)-coords.get(j-3),coords.get(j+2)-coords.get(j-1));
                distance.put((float)path);
            }
            distance.rewind();
            lengths.add(distance);
        }
        if (!hasFloor) throw new JSONException("Include at least one floor line.");
        left = lowX;
        right = highX;
        top = lowZ;
        bottom = highZ;
        centreX = (lowX + highX) / 2;
        centreZ = (lowZ + highZ) / 2;
        double reach = 0;
        for (FloatBuffer line : guides) {
            for (int i = 0; i < line.limit(); i += 3)
                reach = Math.max(reach, Math.hypot(line.get(i) - centreX, line.get(i+2) - centreZ));
        }
        radius = reach;
    }

    /** Use the web planner's mitres and inside/outside convention, including closed paths. */
    void applyLanes(String token, String json) throws JSONException {
        JSONArray idsFromEngine = new JSONArray(token);
        if (binding != null || idsFromEngine.length() != 3 || !planId.equals(idsFromEngine.getString(0)) ||
                !revision.equals(idsFromEngine.getString(1)) || !jobId.equals(idsFromEngine.getString(2)))
            throw new JSONException("Choose a new plan.");
        JSONArray lanes = new JSONArray(json);
        if (lanes.length() != guides.size()) throw new JSONException("Check the tape lines.");
        String expected = lanes.getJSONObject(0).optString("reportRevision", rollId.isEmpty() ? revision : "");
        if (!expected.matches("[a-f0-9]{16}") || (rollId.isEmpty() && !revision.equals(expected)))
            throw new JSONException("Check the tape revision.");
        for (int i = 0; i < lanes.length(); i++) {
            JSONObject lane = lanes.getJSONObject(i);
            double width = lane.getDouble("width");
            if (!ids.get(i).equals(lane.getString("id")) || !(width > 0 && width <= 1))
                throw new JSONException("Check the tape width.");
            JSONArray points = lane.getJSONArray("pts");
            if (points.length() * 3 != guides.get(i).limit() ||
                    !(floors.get(i) ? "floor" : "wall").equals(lane.getString("plane")))
                throw new JSONException("Check the tape guides.");
            for (int j = 0; j < points.length(); j++) {
                JSONArray p = points.getJSONArray(j);
                for (int k = 0; k < 3; k++) {
                    float v = (float)(metric(p,k) + (k == 1 ? floor : 0));
                    if (Math.abs(v - guides.get(i).get(3*j + k)) > 1e-6)
                        throw new JSONException("Check the guide positions.");
                }
            }
            JSONArray band = lane.getJSONArray("band");
            JSONArray a = band.getJSONArray(0), b = band.getJSONArray(1);
            if (a.length() * 3 != guides.get(i).limit() || b.length() != a.length())
                throw new JSONException("Check the tape edges.");
            FloatBuffer triangles = floats(a.length() * 6);
            for (int j = 0; j < a.length(); j++) {
                for (int edge = 0; edge < 2; edge++) {
                    JSONArray p = (edge == 0 ? a : b).getJSONArray(j);
                    triangles.put((float)metric(p,0)).put((float)(metric(p,1)+floor)).put((float)metric(p,2));
                }
            }
            triangles.rewind();
            bands.add(triangles);
            widths.add((float)width);
            JSONArray rgb = lane.optJSONArray("color");
            float[] color = {.24f,.51f,.85f};
            if (rgb != null && rgb.length() == 3) {
                for (int k = 0; k < 3; k++) {
                    double component = rgb.getDouble(k);
                    if (!(component >= 0 && component <= 255)) throw new JSONException("Check the tape color.");
                    color[k] = (float)(component / 255);
                }
            }
            colors.add(color);
            channels.add(new TapeSight.Channel(rgb!=null && rgb.length()==3 ? color : new float[3]));
            captions.add(lane.getString("label") + " · " + FieldText.decimal(Math.round(width*10000)/10.0) + " mm · " + FieldText.side(lane.getString("side")));
        }
        // Advisory text comes from the validated plan. It can only add a caution.
        reviewNote = lanes.getJSONObject(0).optString("reviewNote", "").trim();
        JSONObject baseline = lanes.getJSONObject(0).optJSONObject("baseline");
        marks = TwoMarks.read(baseline, this);
        if (baseline != null) loadDiamonds(baseline.optJSONArray("spots"));
        reportRevision = expected;
        binding = token;
    }

    /** Rebuild buffers off the GL thread. All coordinates must still match the
     * original phone export, even when returning to the as-issued roll. */
    FieldPlan withRoll(TapeOptions.Roll roll, String lanes) throws JSONException {
        FieldPlan next = new FieldPlan(text, roll.id);
        next.applyLanes(binding, lanes);
        for (int i=0; i<next.widths.size(); i++) {
            if (!roll.matches(next.widths.get(i), next.colors.get(i))) throw new JSONException("Check the roll.");
        }
        return next;
    }

    // Checkpoints are overlays only. They cannot add evidence or become tappable vertices.
    private void loadDiamonds(JSONArray spots) {
        if (spots == null || spots.length() > 2) return;
        for (int i = 0; i < spots.length(); i++) {
            JSONObject spot = spots.optJSONObject(i);
            if (spot == null) return;
            double x = spot.optDouble("x"), z = spot.optDouble("z");
            if (!(x >= left - .001 && x <= right + .001 && z >= top - .001 && z <= bottom + .001)) return;
            diamonds.add(diamond(x, z, .05));
            if (i == 1) diamonds.add(diamond(x, z, .032));
        }
    }

    private static FloatBuffer diamond(double x, double z, double radius) {
        // Moving inwards 7 mm perpendicular to a 45° edge reduces the radius by 7√2 mm.
        double inner = radius - .007 * Math.sqrt(2);
        int[] cardinal = {1, 0, -1, 0, 1, 0};
        FloatBuffer strip = floats(5 * 2 * 3);
        for (int i = 0; i <= 4; i++) {
            int dx = cardinal[i], dz = cardinal[i+1];
            strip.put((float)(x + dx * radius)).put(0).put((float)(z + dz * radius));
            strip.put((float)(x + dx * inner)).put(0).put((float)(z + dz * inner));
        }
        strip.rewind();
        return strip;
    }

    String binding() { return binding; }

    boolean hasPoint(int guide, int index) {
        return guide >= 0 && guide < guides.size() && floors.get(guide) &&
               index >= 0 && index < guides.get(guide).limit()/3;
    }

    boolean ownsReport(String report) throws JSONException {
        JSONObject row = new JSONObject(report);
        JSONObject h = row.getJSONObject("attributes").getJSONObject("handoff");
        return binding != null && "report".equals(h.getString("kind")) &&
            planId.equals(h.getString("planId")) && revision.equals(h.getString("revision")) &&
            reportRevision.equals(h.getString("reportRevision")) && jobId.equals(h.getString("jobId"));
    }

    private static double metric(JSONArray p, int i) throws JSONException {
        double value = p.getDouble(i);
        if (!Double.isFinite(value) || Math.abs(value) >= 1000) throw new JSONException("Check the coordinates.");
        return value;
    }

    static FloatBuffer floats(int count) {
        return ByteBuffer.allocateDirect(count * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
    }

    /** Rigid transform only. The second point gives positive X, never a scale factor. */
    static float[] direction(float[] point) {
        if (point == null || !Float.isFinite(point[0]) || !Float.isFinite(point[1]) || !Float.isFinite(point[2]) ||
                Math.abs(point[1]) > .04 || Math.hypot(point[0], point[2]) < .5) return null;
        return placement(0, 0, Math.atan2(point[2], point[0]));
    }

    /** The user's first floor point is the centre of the footprint, even for offset plans. */
    float[] centredDirection(float[] point) {
        float[] m = direction(point);
        if (m == null) return null;
        m[12] = (float)-(m[0]*centreX + m[8]*centreZ);
        m[14] = (float)-(m[2]*centreX + m[10]*centreZ);
        return m;
    }

    static float[] placement(double x, double z, double angle) {
        if (!Double.isFinite(x) || !Double.isFinite(z) || !Double.isFinite(angle)) return null;
        float c = (float)Math.cos(angle), s = (float)Math.sin(angle);
        return new float[]{c,0,s,0, 0,1,0,0, -s,0,c,0, (float)x,0,(float)z,1};
    }
}
