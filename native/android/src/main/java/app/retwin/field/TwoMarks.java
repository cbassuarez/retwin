package app.retwin.field;

import org.json.JSONException;
import org.json.JSONObject;

/** Plan sights in absolute XZ coordinates. Captures use the floor anchor at the first A as zero. */
final class TwoMarks {
    private static final float[] ORIGIN = {0,0,0};
    final double ax, az, bx, bz, span, limit, reach;
    final boolean tall;
    final String setup;

    private TwoMarks(double ax, double az, double bx, double bz, double span, boolean tall, FieldPlan plan) {
        this.ax = ax;
        this.az = az;
        this.bx = bx;
        this.bz = bz;
        this.span = span;
        this.tall = tall;
        limit = Math.min(.015, .01 * span);
        // Rotation error is now about A, which may be outside the outline.
        reach = plan.radius + Math.hypot(plan.centreX - ax, plan.centreZ - az);
        double lo = tall ? plan.left - ax : plan.top - az;
        double hi = tall ? plan.right - ax : plan.bottom - az;
        String before = tall ? "left of" : "above", after = tall ? "right of" : "below";
        String side;
        if (Math.abs(lo) < 1e-6 && Math.abs(hi) < 1e-6) side = "The guide runs along A–B.";
        else if (hi <= 1e-6) side = "The layout runs " + mm(-hi) + " to " + mm(-lo) + " " + before + " A–B.";
        else if (lo >= -1e-6) side = "The layout runs " + mm(lo) + " to " + mm(hi) + " " + after + " A–B.";
        else side = "Allow " + mm(-lo) + " " + before + " and " + mm(hi) + " " + after + " A–B.";
        setup = "Measure " + mm(span) + " from A to B, " + (tall ? "top to bottom" : "left to right") +
            " on the plan. " + side + " Mark both spots on the floor. Aim at A, B, then repeat both from a different viewpoint.";
    }

    /** A missing or inconsistent optional span cannot change quick placement. */
    static TwoMarks read(JSONObject data, FieldPlan plan) {
        if (data == null) return null;
        try {
            JSONObject a = data.getJSONObject("a"), b = data.getJSONObject("b");
            double ax = a.getDouble("x"), az = a.getDouble("z"), bx = b.getDouble("x"), bz = b.getDouble("z");
            double span = data.getDouble("span"), clearance = data.getDouble("clearance");
            boolean tall = data.getBoolean("tall");
            if (!Double.isFinite(ax + az + bx + bz + span + clearance) || span < .5 || clearance < 0) return null;
            double start = tall ? plan.top : plan.left, end = tall ? plan.bottom : plan.right;
            double across = tall ? ax : az;
            // The web outline drops a closing vertex within 1 mm of the first.
            if (Math.abs(span - (tall ? bz - az : bx - ax)) > 1e-6 ||
                    Math.abs((tall ? bx : bz) - across) > 1e-6 ||
                    Math.abs((tall ? az : ax) - start) > .001 || Math.abs((tall ? bz : bx) - end) > .001 ||
                    (tall ? plan.right - plan.left : plan.bottom - plan.top) > span + .001 ||
                    across < (tall ? plan.left : plan.top) - .001 ||
                    Math.abs(Math.max(0, across - (tall ? plan.right : plan.bottom)) - clearance) > .001) return null;
            return new TwoMarks(ax, az, bx, bz, span, tall, plan);
        } catch (JSONException invalid) { return null; }
    }

    static String mm(double distance) { return Math.round(1000 * distance) + " mm"; }

    static double gap(float[] a, float[] b) {
        return Math.hypot(Math.hypot(a[0] - b[0], a[2] - b[2]), a[1] - b[1]);
    }

    double spanError(float[] a, float[] b) {
        return Math.max(Math.abs(Math.hypot(b[0] - a[0], b[2] - a[2]) - span), Math.abs(b[1] - a[1]));
    }

    boolean acceptsB(float[] b) { return spanError(ORIGIN, b) <= limit; }

    boolean acceptsReturn(float[] b, float[] a2) {
        return gap(ORIGIN, a2) <= limit && spanError(a2, b) <= limit;
    }

    boolean moved(float[] b, float[] live) {
        return !acceptsB(live) || gap(b, live) > limit || FloorAim.drifted(b, live, reach, span - limit);
    }

    /** Mean each pair independently, then split the span residual evenly without scaling. */
    float[] fit(float[] b, float[] a2, float[] b2) {
        if (!acceptsB(b) || !acceptsB(b2) || !acceptsReturn(b, a2) || !acceptsReturn(b2, a2) ||
                !(gap(b, b2) <= limit)) return null;
        double x = a2[0] * .5, z = a2[2] * .5;
        double endX = (b[0] + b2[0]) * .5, endZ = (b[2] + b2[2]) * .5;
        double yaw = Math.atan2(endZ - z, endX - x) - Math.atan2(bz - az, bx - ax);
        double mx = (ax + bx) * .5, mz = (az + bz) * .5;
        double c = Math.cos(yaw), s = Math.sin(yaw);
        float[] fit = FieldPlan.placement((x + endX) * .5 - c * mx + s * mz,
                                          (z + endZ) * .5 - s * mx - c * mz, yaw);
        fit[13] = (b[1] + a2[1] + b2[1]) * .25f;
        return fit;
    }
}
