package app.retwin.field;

import java.util.Arrays;
import java.util.Locale;
import java.util.Random;
import org.junit.Test;
import static org.junit.Assert.*;

public class FloorAimTest {
    private static final long FRAME = 33_333_333L;
    private static final float[] HERE = {0,0,0};
    private static final float[] RIGHT = {2,0,0};

    @Test public void requireDistinctRecentFramesAndClearAfterMotionOrLoss() {
        FloorAim aim = new FloorAim();
        for (int i = 0; i < 24; i++) assertNull(aim.add(FRAME, HERE));
        for (int i = 2; i < 12; i++) assertNull(aim.add(i * FRAME, HERE));
        assertArrayEquals(HERE, aim.add(12 * FRAME, HERE), 0);
        assertNull(aim.add(12 * FRAME + 1_000_000L, RIGHT));
        assertNull(aim.add(13 * FRAME, RIGHT));
        assertNull(aim.add(20 * FRAME, RIGHT));
        for (int i = 21; i < 31; i++) assertNull(aim.add(i * FRAME, RIGHT));
        assertArrayEquals(RIGHT, aim.add(31 * FRAME, RIGHT), 0);
        aim.clear();
        assertNull(aim.add(32 * FRAME, RIGHT));
        assertNull(aim.add(33 * FRAME, new float[]{0,0,Float.NaN}));
        for (int i = 34; i < 45; i++) assertNull(aim.add(i * FRAME, RIGHT));
        assertArrayEquals(RIGHT, aim.add(45 * FRAME, RIGHT), 0);
        assertNull(aim.add(FRAME, RIGHT));
    }

    @Test public void requireDwellAndRejectOutliersAndSplitTargets() {
        FloorAim aim = new FloorAim();
        for (int i = 1; i <= 17; i++) assertNull(aim.add(i * 16_666_666L, HERE));
        aim.clear();
        for (int i = 1; i <= 12; i++) assertNull(aim.add(i * FRAME, i <= 5 ? RIGHT : HERE));
        assertArrayEquals(HERE, aim.add(13 * FRAME, HERE), 0);
        assertNull(aim.add(14 * FRAME, RIGHT));
        aim.clear();
        for (int i = 1; i <= 24; i++)
            assertNull(aim.add(i * FRAME, new float[]{.01f*i, 0, 0}));
    }

    @Test public void rejectSmallPlanesShallowRaysAndHighSurfaces() {
        assertTrue(FloorAim.supported(1.4f, 2.7f, 2, 3));
        assertFalse(FloorAim.supported(.3f, 1, 2, 3));
        assertFalse(FloorAim.supported(1, 4, 2, 3));
        assertFalse(FloorAim.supported(2, 5, 2, 3));
        assertFalse(FloorAim.supported(1, 1, .4f, 4));
        assertFalse(FloorAim.supported(1, 1, .7f, 1));
    }

    @Test public void requireRecentCaptureAndFlagLikelyTabletops() {
        assertTrue(FloorAim.fresh(FRAME, 150));
        assertFalse(FloorAim.fresh(FRAME, 151));
        assertFalse(FloorAim.fresh(FRAME, -1));
        assertFalse(FloorAim.fresh(0, 0));
        assertTrue(FloorAim.likelyRaised(1.6f, .75f, 0, 2, 3));
        assertFalse(FloorAim.likelyRaised(1.6f, .05f, 0, 2, 3));
        assertFalse(FloorAim.likelyRaised(1.6f, .75f, 0, 1, .35f));
        assertFalse(FloorAim.likelyRaised(1.6f, .75f, -2.2f, 2, 3));
    }

    @Test public void headingDriftUsesPlanReachAndCannotRescale() {
        assertFalse(FloorAim.drifted(RIGHT, new float[]{2,0,.005f}, 3));
        assertTrue(FloorAim.drifted(RIGHT, new float[]{2,0,.005f}, 6));
        assertTrue(FloorAim.drifted(RIGHT, new float[]{2.03f,0,0}, 1));
        assertTrue(FloorAim.drifted(RIGHT, new float[]{2,.025f,0}, 1));
        assertTrue(FloorAim.drifted(RIGHT, new float[]{2,0,Float.NaN}, 1));
        assertTrue(FloorAim.drifted(RIGHT, HERE, 3));
        assertFalse(FloorAim.drifted(RIGHT, new float[]{2.01f,0,0}, 8));
    }

    /** A repeatable bias common to all observations passes both guards. Never infer absolute accuracy. */
    @Test public void repeatabilityCannotDetectCommonMapBias() {
        FloorAim aim = new FloorAim();
        float[] bias = {0,0,.05f};
        for (int i = 1; i < 12; i++) assertNull(aim.add(i * FRAME, bias));
        assertEquals(50, aim.add(12 * FRAME, bias)[2]*1000, 1e-4);
        assertFalse(FloorAim.drifted(RIGHT, RIGHT, 2));
    }

    // All three arms receive identical synthetic noise. Each aim has a persistent
    // Gaussian 2 mm offset and independent 4 mm frame jitter on both floor axes.
    private static float[][] observation(Random random) {
        float[][] points = new float[12][3];
        for (int axis : new int[]{0,2}) {
            double bias = .002 * random.nextGaussian();
            for (float[] p : points) p[axis] = (float)(bias + .004 * random.nextGaussian());
        }
        return points;
    }

    private static float[] stable(float[][] values) {
        FloorAim aim = new FloorAim();
        float[] result = null;
        for (int i = 0; i < values.length; i++) result = aim.add((i+1)*FRAME, values[i]);
        return result;
    }

    // Held-out left endpoint (-1,2) is 1.625 m from the plan centre. Test the
    // actual matrix including its centre offset against the analytic rotated target.
    private static double miss(FieldPlan plan, double yaw, double span, float[] centre, float[] right) {
        double c = Math.cos(yaw), s = Math.sin(yaw);
        float[] heading = {(float)(span*c + right[0] - centre[0]), 0, (float)(span*s + right[2] - centre[2])};
        float[] m = plan.centredDirection(heading);
        double x = centre[0] - m[0] + 2*m[8] + m[12], z = centre[2] - m[2] + 2*m[10] + m[14];
        return 1000 * Math.hypot(x + 1.625*c, z + 1.625*s);
    }

    // Correlated error makes an apparently stable target much less reliable.
    // This deliberately harder case is separate from the paired geometry test.
    private static float[] settle(Random random, int[] frames, int index) {
        double rho = .9, step = .008 * Math.sqrt(1-rho*rho);
        double bx = .004 * random.nextGaussian(), bz = .004 * random.nextGaussian();
        double dx = .008 * random.nextGaussian(), dz = .008 * random.nextGaussian();
        FloorAim aim = new FloorAim();
        for (int i = 1; i <= 90; i++) {
            dx = rho*dx + step*random.nextGaussian();
            dz = rho*dz + step*random.nextGaussian();
            float[] target = {(float)(bx+dx), 0, (float)(bz+dz)};
            float[] point = aim.add(i*FRAME, target);
            if (point != null) {
                frames[index] = i;
                return point;
            }
        }
        return null;
    }

    @Test public void correlatedJitterStressReportsWaitingTimeAndBlindSpots() throws Exception {
        FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN);
        Random random = new Random(836120);
        int attempts = 5000, n = 0;
        int[] frames = new int[2*attempts];
        double[] errors = new double[attempts];
        for (int i = 0; i < attempts; i++) {
            double yaw = random.nextDouble()*2*Math.PI;
            float[] a = settle(random, frames, 2*n);
            float[] b = settle(random, frames, 2*n+1);
            if (a == null || b == null) continue;
            errors[n++] = miss(plan, yaw, 2, a, b);
        }
        assertTrue(n > 4500);
        Arrays.sort(frames, 0, 2*n);
        Arrays.sort(errors, 0, n);
        double p95 = errors[(int)Math.ceil(.95*n)-1];
        System.out.printf(Locale.ROOT,
            "Correlated jitter %d/%d pairs up to 3 s each, p95 wait %d frames per point, median %.2f mm p95 %.2f mm%n",
            n, attempts, frames[(int)Math.ceil(.95*2*n)-1], errors[n/2], p95);
        assertTrue(p95 > 15);
    }

    @Test public void pairedPlacementBenchmarkReportsYieldAndHeldOutErrors() throws Exception {
        FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN);
        Random random = new Random(160927);
        int attempts = 5000, n = 0;
        double[][] errors = new double[3][attempts];
        for (int i = 0; i < attempts; i++) {
            double yaw = random.nextDouble()*2*Math.PI;
            float[][] centre = observation(random), right = observation(random);
            float[] a = stable(centre), b = stable(right);
            if (a == null || b == null) continue;
            errors[0][n] = miss(plan, yaw, .55, centre[11], right[11]);
            errors[1][n] = miss(plan, yaw, 2, centre[11], right[11]);
            errors[2][n] = miss(plan, yaw, 2, a, b);
            n++;
        }
        System.out.printf(Locale.ROOT, "Synthetic first-window acceptance %d/%d%n", n, attempts);
        assertTrue(n > 4500);
        String[] labels = {"single 0.55 m", "single 2 m", "filtered 2 m"};
        int p95 = (int)Math.ceil(.95*n)-1;
        for (int i = 0; i < 3; i++) {
            Arrays.sort(errors[i], 0, n);
            System.out.printf(Locale.ROOT, "%s median %.2f mm p95 %.2f mm%n", labels[i], errors[i][n/2], errors[i][p95]);
        }
        assertTrue(errors[2][p95] < .7*errors[1][p95]);
        assertTrue(errors[1][p95] < .6*errors[0][p95]);
    }
}
