package app.retwin.field;

import java.util.Random;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class TwoMarksTest {
    private static final float[] ZERO = {0,0,0};

    private static JSONObject point(double x, double z) throws Exception {
        return new JSONObject().put("x", x).put("z", z);
    }

    private static TwoMarks frame(double span, boolean tall) throws Exception {
        double end = span - 1;
        String trace = tall ? "[[2,-1.5,-1],[2,-1.5," + end + "]]" :
            "[[-1,-1.5,2],[" + end + ",-1.5,2]]";
        FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN.replace("[[-1,-1.5,2],[2.25,-1.5,2]]",trace));
        return TwoMarks.read(new JSONObject().put("span", span).put("tall", tall).put("clearance", 0)
            .put("a", tall ? point(2,-1) : point(-1,2)).put("b", tall ? point(2,end) : point(end,2)), plan);
    }

    private static float[] p(double x, double z) { return new float[]{(float)x,0,(float)z}; }
    private static double x(float[] m, double x, double z) { return m[0]*x + m[8]*z + m[12]; }
    private static double z(float[] m, double x, double z) { return m[2]*x + m[10]*z + m[14]; }

    @Test public void retainQuickModeForSmallOrMalformedBaselines() throws Exception {
        FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN);
        assertNull(TwoMarks.read(null, plan));
        assertNull(TwoMarks.read(new JSONObject(), plan));
        assertNull(frame(.499, false));
        assertNull(TwoMarks.read(new JSONObject().put("span",3.25).put("tall",false).put("clearance",0)
            .put("a",point(2.25,2)).put("b",point(-1,2)), plan));
        assertTrue(Alignment.upright(plan.centredDirection(p(1,0))));
        TwoMarks shortRun = frame(.5, false);
        assertEquals(.005, shortRun.limit, 1e-10);
        assertFalse(shortRun.moved(p(.496,0), p(.496,0)));
        assertNotNull(shortRun.fit(p(.496,0), ZERO, p(.496,0)));
        assertNull(shortRun.fit(p(.494,0), ZERO, p(.494,0)));
        assertNull(shortRun.fit(p(.5,0), p(0,.006), p(.5,0)));
        assertTrue(shortRun.moved(p(.5,0), p(.5,.006)));
    }

    @Test public void honourOffsetSightAndDescribeWhichSideToLeaveClear() throws Exception {
        FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN.replace("[2.25,-1.5,2]", "[2.25,-1.5,2.1]"));
        JSONObject json = new JSONObject().put("span",3.25).put("tall",false).put("clearance",.4)
            .put("a",point(-1,2.5)).put("b",point(2.25,2.5));
        TwoMarks marks = TwoMarks.read(json, plan);
        assertTrue(marks.setup.contains("3250 mm"));
        assertTrue(marks.setup.contains("400 mm to 500 mm above"));
        float[] m = marks.fit(p(3.25,0), ZERO, p(3.25,0));
        assertEquals(-.5,z(m,-1,2),1e-6);
        assertEquals(-.4,z(m,2.25,2.1),1e-6);
        assertNull(TwoMarks.read(json.put("clearance",0),plan));
    }

    @Test public void bothPlanOrientationsKeepScaleAndHandednessAtEveryYaw() throws Exception {
        Random random = new Random(274592);
        for (boolean tall : new boolean[]{false,true}) {
            TwoMarks marks = frame(3.048, tall);
            assertTrue(marks.setup.contains(tall ? "top to bottom" : "left to right"));
            for (int i=0; i<500; i++) {
                double angle = 2 * Math.PI * random.nextDouble();
                double c = Math.cos(angle), s = Math.sin(angle);
                float[] b = p(3.048*c,3.048*s);
                float[] m = marks.fit(b,ZERO,b);
                assertTrue(Alignment.upright(m));
                assertEquals(0,x(m,marks.ax,marks.az),1e-6);
                assertEquals(0,z(m,marks.ax,marks.az),1e-6);
                assertEquals(b[0],x(m,marks.bx,marks.bz),1e-6);
                assertEquals(b[2],z(m,marks.bx,marks.bz),1e-6);
                // One metre towards plan +X from A checks the tall-plan axis too.
                assertEquals(tall ? s : c,x(m,marks.ax+1,marks.az),1e-6);
                assertEquals(tall ? -c : s,z(m,marks.ax+1,marks.az),1e-6);
            }
        }
    }

    @Test public void averageBothPairsAndSplitResidualAtMeasuredMidpoint() throws Exception {
        TwoMarks marks = frame(3.25,false);
        float[] m = marks.fit(p(.005,3.258), p(0,.004), p(-.005,3.252));
        assertTrue(Alignment.upright(m));
        // Mean A = .002, mean B = 3.255. Centre offset is .0035 after fitting the original 3.25 m.
        assertEquals(.0035,z(m,marks.ax,marks.az),1e-6);
        float[] floor = marks.fit(new float[]{3.25f,.004f,0},new float[]{0,.002f,0},new float[]{3.25f,.006f,0});
        assertEquals(.003,floor[13],1e-6);
        assertEquals(3.2535,z(m,marks.bx,marks.bz),1e-6);
        assertEquals(0,x(m,marks.ax,marks.az),1e-6);
        assertEquals(0,x(m,marks.bx,marks.bz),1e-6);
    }

    @Test public void rejectEveryIndividualSpanEvenWhenBothRepeatsAreClose() throws Exception {
        TwoMarks marks = frame(3.25,false);
        assertEquals(.015, marks.limit, 0);
        assertNull(marks.fit(p(3.27,0),p(.01,0),p(3.26,0)));
        assertNull(marks.fit(p(3.26,0),p(.01,0),p(3.27,0)));
        assertNull(marks.fit(p(3.26,0),p(-.01,0),p(3.25,0)));
        assertNull(marks.fit(p(3.25,0),p(-.01,0),p(3.26,0)));
        assertNull(marks.fit(p(3.25,0),ZERO,p(Double.NaN,0)));
    }

    @Test public void rejectTransverseSlipAndFull3dRepeatGaps() throws Exception {
        TwoMarks marks = frame(3.048,false);
        float[] b = p(3.048,.030), repeat = p(3.048,0);
        assertTrue(marks.spanError(ZERO,b) < .00015);
        assertTrue(marks.acceptsReturn(b,ZERO));
        assertNull(marks.fit(b,ZERO,repeat));
        assertNull(marks.fit(repeat,new float[]{0,.012f,.010f},repeat));
        assertNull(marks.fit(repeat,ZERO,new float[]{3.048f,.012f,.010f}));
        assertTrue(marks.moved(repeat,p(3.048,.016)));
    }
}
