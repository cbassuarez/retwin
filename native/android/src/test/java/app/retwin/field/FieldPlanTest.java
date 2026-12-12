package app.retwin.field;

import java.nio.FloatBuffer;
import org.json.JSONException;
import org.junit.Test;
import static org.junit.Assert.*;

public class FieldPlanTest {
    static final String BINDING = "[\"retwin:source\",\"1234567890abcdef\",\"retwin:job\"]";
    static final String PLAN = """
        {"definition":"retwin:session:1.0.0","thingId":"retwin:job","attributes":{"name":"Room","profileId":"wall","handoff":{"kind":"plan","planId":"retwin:source","revision":"1234567890abcdef"}},
         "features":{"site":{"properties":{"floorToCenter":1.5}},"key":{"properties":{"tolerance":{"green":0.00635}}},
            "checks":{"properties":{"entries":[]}},
            "layout":{"properties":{"lines":[
            {"id":"f","plane":"floor","pts":[[-1,-1.5,2],[2.25,-1.5,2]]},
            {"id":"w","plane":"wall","pts":[[0,0,0],[1,0,0]]}]}}}}
        """;

    @Test public void preserveMetresAndShiftTheWallOrigin() throws Exception {
        FieldPlan plan = new FieldPlan(PLAN);
        assertEquals(2, plan.guides.size());
        assertEquals(0f, plan.guides.get(0).get(1), 0);
        assertEquals(3.25f, plan.guides.get(0).get(3)-plan.guides.get(0).get(0), 0);
        assertEquals(1.5f, plan.guides.get(1).get(1), 0);
    }

    @Test public void rejectReportsAndBadFloors() {
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN.replace("handoff", "missing")));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN.replace("1234567890abcdef", "bad")));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN.replace("plan\"", "report\"")));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN.replace("-1.5", "-1.4")));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN.replace("\"floor\"", "\"wall\"")));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN.replace("2.25", "2000")));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN.replace("entries", "missing")));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN.replace("[]", "[{}]")));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN.replace("tolerance", "missing")));
    }

    @Test public void interleaveComputedEdgesAndPreserveTheGuide() throws Exception {
        FieldPlan plan = new FieldPlan(PLAN);
        String bands = """
           [{"id":"f","plane":"floor","pts":[[-1,-1.5,2],[2.25,-1.5,2]],"label":"Pass","side":"right","width":0.048,
             "band":[[[-1,-1.5,2],[2.25,-1.5,2]],[[-1,-1.5,2.048],[2.25,-1.5,2.048]]]},
            {"id":"w","plane":"wall","pts":[[0,0,0],[1,0,0]],"label":"Wall","side":"center","width":0.020,
             "band":[[[0,0.01,0],[1,0.01,0]],[[0,-0.01,0],[1,-0.01,0]]]}]
            """;
        assertThrows(JSONException.class, () -> plan.applyLanes(BINDING.replace("job","other"), bands));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN).applyLanes(BINDING, bands.replace("2.25","2.5")));
        plan.applyLanes(BINDING, bands);
        assertTrue(plan.reviewNote.isEmpty());
        FieldPlan caution = new FieldPlan(PLAN);
        caution.applyLanes(BINDING, bands.replace("\"id\":\"f\"", "\"reviewNote\":\"Source floor missing. Preview only.\",\"id\":\"f\""));
        assertEquals("Source floor missing. Preview only.", caution.reviewNote);
        assertEquals(plan.binding(), caution.binding());
        assertNull(plan.marks);
        assertEquals(BINDING, plan.binding());
        assertThrows(JSONException.class, () -> plan.applyLanes(BINDING, bands));
        assertEquals(2, plan.bands.size());
        assertFalse(plan.channels.get(0).color);
        FieldPlan dyed = new FieldPlan(PLAN);
        dyed.applyLanes(BINDING,bands.replace("\"width\":0.048","\"color\":[78,141,208],\"width\":0.048"));
        assertTrue(dyed.channels.get(0).color);
        assertEquals(141./255,dyed.colors.get(0)[1],1e-6);
        assertEquals(.048,dyed.widths.get(0),1e-6);
        FieldPlan measured = new FieldPlan(PLAN);
        String withMarks = """
            [{"baseline":{"a":{"x":-1,"z":2},"b":{"x":2.25,"z":2},"span":3.25,"tall":false,"clearance":0,
                "spots":[{"x":-1,"z":2},{"x":2.25,"z":2}]},
            """ + bands.substring(bands.indexOf('{')+1);
        measured.applyLanes(BINDING, withMarks);
        assertNotNull(measured.marks);
        assertEquals(3.25, measured.marks.span, 1e-6);
        assertEquals(BINDING, measured.binding());
        assertTrue(plan.diamonds.isEmpty());
        assertEquals(3, measured.diamonds.size());
        assertDiamond(measured.diamonds.get(0),-1,2,.05);
        assertDiamond(measured.diamonds.get(1),2.25,2,.05);
        assertDiamond(measured.diamonds.get(2),2.25,2,.032);
        assertFalse(measured.hasPoint(0,2));
        assertFalse(measured.hasPoint(2,0));
        assertTrue(plan.hasPoint(0,1));
        assertFalse(plan.hasPoint(-1,1));
        assertFalse(plan.hasPoint(1,0));
        assertFalse(plan.hasPoint(0,2));
        String report = """
            {"attributes":{"handoff":{"kind":"report","planId":"retwin:source","jobId":"retwin:job",
                "revision":"1234567890abcdef","reportRevision":"1234567890abcdef"}}}
            """;
        assertTrue(plan.ownsReport(report));
        assertFalse(plan.ownsReport(report.replace("1234567890abcdef", "a234567890abcdef")));
        assertFalse(plan.ownsReport(report.replace(
            "\"reportRevision\":\"1234567890abcdef\"", "\"reportRevision\":\"a234567890abcdef\"")));
        assertFalse(plan.ownsReport(report.replace("retwin:job","retwin:another")));
        assertFalse(plan.ownsReport(report.replace("retwin:source","retwin:different")));
        assertEquals(2f, plan.guides.get(0).get(2), 0f);
        assertEquals(.048f, plan.bands.get(0).get(5) - plan.bands.get(0).get(2), 1e-6f);
        assertEquals(1.51f, plan.bands.get(1).get(1), 1e-6f);
        assertEquals(1.49f, plan.bands.get(1).get(4), 1e-6f);
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN).applyLanes(BINDING, "[]"));
        assertThrows(JSONException.class, () -> new FieldPlan(PLAN).applyLanes(BINDING, bands.replace("0.048", "-0.048")));
    }

    private static void assertDiamond(FloatBuffer strip, double x, double z, double radius) {
        assertEquals(30, strip.limit());
        for (int i=0; i<30; i+=6) {
            double outer = Math.hypot(strip.get(i)-x, strip.get(i+2)-z);
            double inner = Math.hypot(strip.get(i+3)-x, strip.get(i+5)-z);
            assertEquals(0, strip.get(i+1), 0);
            assertEquals(0, strip.get(i+4), 0);
            assertEquals(radius, outer, 1e-6);
            assertEquals(.007, (outer-inner)/Math.sqrt(2), 1e-6);
        }
        for (int k=0; k<6; k++) assertEquals(strip.get(k),strip.get(k+24),0);
    }

    @Test public void putFootprintCentreAtTheAnchorWithoutUsingWallExtents() throws Exception {
        FieldPlan plan = new FieldPlan(PLAN);
        assertEquals(.625, plan.centreX, 1e-6);
        assertEquals(2, plan.centreZ, 1e-6);
        assertEquals(Math.hypot(.625, 2), plan.radius, 1e-6);
        float[] m = plan.centredDirection(new float[]{0,0,2});
        assertEquals(0, m[0]*plan.centreX + m[8]*plan.centreZ + m[12], 1e-6);
        assertEquals(0, m[2]*plan.centreX + m[10]*plan.centreZ + m[14], 1e-6);
        assertEquals(3.25, m[2] * 3.25, 1e-6);
        assertArrayEquals(m, plan.centredDirection(new float[]{0,0,.5f}), 1e-6f);
        assertNull(plan.centredDirection(new float[]{Float.POSITIVE_INFINITY,0,2}));
        assertNull(plan.centredDirection(new float[]{0,Float.NaN,2}));
    }

    @Test public void secondTapControlsOnlyDirection() {
        assertNull(FieldPlan.direction(new float[]{0,0,.25f}));
        assertNull(FieldPlan.direction(new float[]{0,.2f,1}));
        float[] a = FieldPlan.direction(new float[]{0,0,1});
        float[] b = FieldPlan.direction(new float[]{0,0,10});
        assertArrayEquals(a, b, 1e-5f);
        assertEquals(1f, a[2], 1e-5f);
        assertEquals(-1f, a[8], 1e-5f);
    }

    @Test public void sharedTransformMatchesSolverConventionWithoutMirroring() {
        float[] m = FieldPlan.placement(2, -3, Math.PI/3);
        assertEquals(1, m[0]*m[10] - m[2]*m[8], 1e-5f);
        assertEquals(2 + .5 - 2*Math.sqrt(.75), m[0] + 2*m[8] + m[12], 1e-5);
        assertEquals(-3 + Math.sqrt(.75) + 1, m[2] + 2*m[10] + m[14], 1e-5);
        assertNull(FieldPlan.placement(0, 0, Double.NaN));
    }

    @Test public void rejectOverlappingOrAmbiguousProjectedPoints() {
        PointSelection hit = new PointSelection(24);
        hit.consider(0,1,25);
        assertNull(hit.result());
        hit.consider(0,2,8);
        assertArrayEquals(new int[]{0,2}, hit.result());
        hit.consider(1,0,7);
        assertNull(hit.result());
        hit.consider(2,0,1);
        assertArrayEquals(new int[]{2,0}, hit.result());
        hit.consider(3,1,1);
        assertNull(hit.result());
    }

    @Test public void tapsCannotCrossAPlacementOrUseAStaleView() {
        FieldCanvas.Projection frame = new FieldCanvas.Projection(4,200,300,new float[16],100);
        assertTrue(frame.accepts(4,150));
        assertFalse(frame.accepts(5,150));
        assertFalse(frame.accepts(4,251));
        assertFalse(frame.accepts(4,99));
    }
}
