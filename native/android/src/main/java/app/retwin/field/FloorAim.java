package app.retwin.field;

import java.util.Arrays;

/** Short stationary observations in a tracked anchor's local frame. Distances are metres.
 * Repeatability and relative drift are useful rejection tests, never a survey grade. */
final class FloorAim {
    private static final int WINDOW = 12, MIN_INLIERS = 8;
    private static final long MIN_STEP = 28_000_000L, MAX_GAP = 200_000_000L;
    private final float[][] samples = new float[WINDOW][3];
    private final long[] times = new long[WINDOW];
    private final float[] values = new float[WINDOW];
    private int next, size;
    private long last;
    private float[] point;

    void clear() {
        next = size = 0;
        last = 0;
        point = null;
    }

    /** Ignore duplicated frames. Even a high-rate camera needs at least 308 ms. */
    float[] add(long ns, float[] sample) {
        if (ns <= 0 || !finite(sample)) { clear(); return null; }
        if (ns < last || ns - last > MAX_GAP) clear();
        if (size > 0 && ns == last) return point;
        if (size > 0 && ns - last < MIN_STEP) {
            if (point != null && !close(sample, point)) point = null;
            return point;
        }
        last = ns;
        times[next] = ns;
        System.arraycopy(sample, 0, samples[next], 0, 3);
        next = (next + 1) % WINDOW;
        size = Math.min(WINDOW, size + 1);
        point = null;
        if (size < WINDOW || ns - times[next] > 1_000_000_000L) return null;

        float[] median = new float[3];
        for (int axis = 0; axis < 3; axis++) {
            for (int i = 0; i < WINDOW; i++) values[i] = samples[i][axis];
            Arrays.sort(values);
            median[axis] = (values[WINDOW/2-1] + values[WINDOW/2]) * .5f;
        }
        if (!close(sample, median)) return null;
        int count = 0;
        float[] mean = new float[3];
        for (float[] v : samples) if (close(v, median)) {
            for (int k = 0; k < 3; k++) mean[k] += v[k];
            count++;
        }
        if (count < MIN_INLIERS) return null;
        for (int k = 0; k < 3; k++) mean[k] /= count;
        point = mean;
        return point;
    }

    private static boolean finite(float[] p) {
        return p != null && Float.isFinite(p[0]) && Float.isFinite(p[1]) && Float.isFinite(p[2]);
    }

    private static boolean close(float[] a, float[] b) {
        double x = a[0]-b[0], y = a[1]-b[1], z = a[2]-b[2];
        return x*x + y*y + z*z <= .012*.012;
    }

    static boolean supported(float drop, float distance, float width, float length) {
        return drop >= .7f && distance > 0 && distance <= 4.5f && drop >= .35f * distance &&
            broad(width, length);
    }

    private static boolean broad(float width, float length) {
        return width >= .45f && length >= .45f && width * length >= 1f;
    }

    static boolean likelyRaised(float eye, float target, float lower, float width, float length) {
        return target - lower >= .2f && eye - lower <= 2.4f && broad(width, length);
    }

    static boolean fresh(long timestamp, long ageMs) {
        return Alignment.fresh(timestamp, ageMs) && ageMs <= 150;
    }

    static boolean drifted(float[] baseline, float[] current, double radius) {
        return drifted(baseline, current, radius, .5);
    }

    static boolean drifted(float[] baseline, float[] current, double radius, double minimum) {
        if (!finite(baseline) || !finite(current)) return true;
        double a = Math.hypot(baseline[0], baseline[2]), b = Math.hypot(current[0], current[2]);
        if (a < minimum || b == 0 || Math.abs(current[1] - baseline[1]) > .02 ||
                Math.hypot(current[0] - baseline[0], current[2] - baseline[2]) > .02) return true;
        // Angular movement matters more on long plans. Compare the arc chord at the furthest guide.
        return radius * Math.hypot(current[0]/b - baseline[0]/a, current[2]/b - baseline[2]/a) > .012;
    }
}
