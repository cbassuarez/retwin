package app.retwin.field;

import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import static org.junit.Assert.*;

public class PendingReportTest {
    static Alignment place() {
        Alignment a = new Alignment();
        a.tracking = true;
        a.propose(FieldPlan.placement(0,0,0),0);
        a.confirm(a.revision());
        return a;
    }

    @Test public void lossThenPauseTransfersOnlyLastAcceptedReadingsAndNeverRestoresPose() throws Exception {
        FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN);
        Alignment a = place();
        float[] first = FieldPlan.placement(1,2,0);
        float[] last = FieldPlan.placement(3,4,.1);
        int firstRevision = a.revision();
        assertTrue(a.record(firstRevision,plan,0,0,2,first));
        assertTrue(a.record(a.revision(),plan,0,1,3,last));
        int revision = a.revision();
        assertFalse(a.record(firstRevision,plan,0,0,0,first));
        assertFalse(a.record(revision,new FieldPlan(FieldPlanTest.PLAN),0,0,0,first));
        assertFalse(a.record(revision,plan,0,2,0,first));
        String atLastReading = a.report(revision,first);
        last[12] = 9;
        a.lost(); // tracking interruption on the GL thread
        Alignment.Snapshot observed = a.interrupted();
        a.lost(); // pause on UI thread
        a.tracking = true;
        a.propose(first,0);
        a.confirm(a.revision());
        assertFalse(a.confirmed);
        assertFalse(a.tracking);
        assertNull(a.placement);
        assertEquals(0,a.markCount());
        assertThrows(JSONException.class, () -> a.report(revision,first));
        Alignment.Snapshot frozen = a.takeInterrupted();
        assertSame(observed,frozen);
        assertNull(a.takeInterrupted());
        assertSame(plan,frozen.plan);
        assertFalse(frozen.stopsGuidance());
        assertEquals(atLastReading,frozen.observation);
        JSONObject saved = new JSONObject(frozen.observation);
        assertEquals(3,saved.getDouble("x"),0);
        assertEquals(4,saved.getDouble("z"),0);
        assertEquals(2,saved.getJSONArray("marks").length());
        assertEquals(3,saved.getJSONArray("marks").getJSONObject(1).getDouble("missMm"),0);
        assertFalse(saved.has("grade"));
        a.tracking = true;
        a.confirm(a.revision());
        assertFalse(a.confirmed);
    }

    private Alignment.Snapshot interrupt(double mm) throws Exception {
        Alignment a = place();
        assertTrue(a.record(a.revision(),new FieldPlan(FieldPlanTest.PLAN),0,1,mm,FieldPlan.placement(1,2,0)));
        a.lost();
        return a.takeInterrupted();
    }

    @Test public void onlyMatchingSaveOrExplicitDiscardReleasesReadings() throws Exception {
        PendingReport pending = new PendingReport();
        Alignment.Snapshot first = interrupt(2);
        Alignment.Snapshot next = interrupt(12);
        assertTrue(pending.hold(first));
        assertFalse(pending.hold(next));
        assertFalse(pending.prepare(next, next.observation));
        assertFalse(pending.prepare(first, ""));
        assertTrue(pending.pending());
        assertSame(first, pending.readings());
        assertTrue(pending.prepare(first,first.observation));
        assertFalse(pending.saved(null)); // cancelled picker
        assertSame(first.observation, pending.file());
        assertFalse(pending.saved(new String(first.observation))); // stale completion
        assertTrue(pending.saved(first.observation));
        assertFalse(pending.pending());
        assertTrue(pending.hold(next));
        assertTrue(pending.readings().stopsGuidance());
        assertFalse(pending.saved(first.observation));
        assertFalse(pending.prepare(first,first.observation));
        pending.discard();
        assertFalse(pending.pending());
        assertNull(pending.file());
        assertNull(pending.readings());
    }

    @Test public void explicitExportSurvivesCameraCloseAndEmptyPlacementHasNoReport() throws Exception {
        Alignment empty = place();
        empty.lost();
        PendingReport pending = new PendingReport();
        assertFalse(pending.hold(empty.takeInterrupted()));
        assertFalse(pending.pending());
        String report = "already prepared";
        assertTrue(pending.prepare(null,report));
        assertFalse(pending.hold(interrupt(2)));
        assertFalse(pending.prepare(null,"other file"));
        assertSame(report,pending.file());
        assertTrue(pending.saved(report));
        assertFalse(pending.pending());
    }
}
