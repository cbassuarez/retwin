package app.retwin.field;

import org.junit.Test;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.HashMap;
import java.util.Map;
import static org.junit.Assert.*;

public class AlignmentTest {
    @Test public void requireFreshImageAndReconfirmAfterLoss() {
        assertFalse(Alignment.fresh(0, 0));
        assertTrue(Alignment.fresh(10, 499));
        assertFalse(Alignment.fresh(10, 500));
        Alignment a = new Alignment();
        a.tracking = true;
        a.confirm(a.revision());
        assertFalse(a.confirmed);
        a.propose(FieldPlan.direction(new float[]{2,0,1}), 0);
        a.confirm(a.revision());
        assertTrue(a.confirmed);
        a.lost();
        a.confirm(a.revision());
        assertFalse(a.tracking);
        assertFalse(a.confirmed);
        a.tracking = true;
        assertFalse(a.confirmed);
        a.confirm(a.revision());
        assertFalse(a.confirmed);
        a.propose(FieldPlan.direction(new float[]{2,0,1}), 0);
        a.confirm(a.revision());
        assertTrue(a.confirmed);
    }

    @Test public void delayedInferenceCannotCrossInterruption() {
        Alignment a = new Alignment();
        a.tracking = true;
        int first = a.request(10);
        a.lost();
        a.tracking = true;
        int second = a.request(10);
        assertFalse(a.accept(first, 11));
        assertTrue(a.accept(second, 12));
        assertFalse(a.accept(second, 12));
    }

    @Test public void extraWallCancelsOnlyPendingAndUnconfirmedSharedMatches() {
        Alignment a = new Alignment();
        a.tracking = true;
        int first = a.request(10);
        assertTrue(a.discardSharedMatch());
        assertFalse(a.accept(first, 12));
        int second = a.request(13);
        assertTrue(a.accept(second, 14));
        float[] pose = FieldPlan.placement(7, 0, 0);
        a.propose(pose, 6);
        int old = a.revision();
        assertTrue(a.discardSharedMatch());
        assertNull(a.placement);
        assertTrue(a.tracking);
        a.confirm(old);
        assertFalse(a.confirmed);
        a.propose(pose, 0);
        assertFalse(a.discardSharedMatch());
        assertNotNull(a.placement);
        a.propose(pose, 5);
        a.confirm(a.revision());
        assertFalse(a.discardSharedMatch());
        assertTrue(a.confirmed);
        assertNotNull(a.placement);
    }

    @Test public void wallLimitAndRangeOrderDoNotManufactureNewObservations() {
        WallSurvey.Snapshot<Integer> snapshot = new WallSurvey.Snapshot<>();
        Map<Integer, WallSurvey.Reading> readings = new HashMap<>();
        float[] start = {0,0}, end = {2,0};
        for (int i = 0; i < 41; i++) readings.put(i, new WallSurvey.Reading(start, end, 2 + .1*i, .8, 3, 2));
        readings.put(41, new WallSurvey.Reading(start, end, 2, .8, 2, 2));
        readings.put(42, new WallSurvey.Reading(start, end, 21, .8, 3, 2));
        snapshot.capture(readings);
        assertEquals(40, snapshot.selected.size());
        assertFalse(snapshot.selected.contains(40));
        assertEquals(41, snapshot.known.size());
        readings.put(40, new WallSurvey.Reading(start, end, 1, .8, 4, 2));
        assertTrue(snapshot.known.contains(40));
        readings.put(41, new WallSurvey.Reading(start, end, 1.5, .8, 3, 2));
        assertFalse(snapshot.known.contains(41));
        snapshot.capture(readings);
        assertTrue(snapshot.selected.contains(41));
        assertEquals(42, snapshot.known.size());
    }

    @Test public void exportOnlyConfirmedPoseAndSeparateOldMarksAfterEditingOrLoss() throws Exception {
        Alignment a = new Alignment();
        a.tracking = true;
        FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN);
        float[] world = FieldPlan.placement(3, -1, .7);
        world[13] = -.87f;
        a.propose(FieldPlan.placement(0, 0, .3), 5);
        assertThrows(JSONException.class, () -> a.observation(a.revision(), world));
        a.confirm(a.revision());
        int initial = a.revision();
        assertTrue(a.record(initial, plan, 0, 1, 4.2, world));
        assertFalse(a.record(initial, plan, 0, 1, -1, world));
        JSONObject result = new JSONObject(a.observation(a.revision(), world));
        assertEquals("match", result.getString("method"));
        assertEquals(5, result.getInt("count"));
        assertEquals(3, result.getDouble("x"), 1e-5);
        assertEquals(-1, result.getDouble("z"), 1e-5);
        assertEquals(.7, result.getDouble("angle"), 1e-5);
        assertEquals(-.87, result.getDouble("floorY"), 1e-5);
        assertEquals(4.2, result.getJSONArray("marks").getJSONObject(0).getDouble("missMm"), 1e-5);
        a.propose(FieldPlan.direction(new float[]{2,0,1}), 0);
        assertEquals(0, a.markCount());
        assertFalse(a.confirmed);
        assertNotNull(a.takeInterrupted());
        a.tracking = true;
        a.propose(FieldPlan.direction(new float[]{2,0,1}),0);
        a.confirm(a.revision());
        assertFalse(a.record(initial, plan, 0, 1, 4.2, world));
        assertEquals("manual", new JSONObject(a.observation(a.revision(), world)).getString("method"));
        assertTrue(a.record(a.revision(), plan, 0, 1, 4.2, world));
        a.lost();
        assertEquals(0, a.markCount());
        assertThrows(JSONException.class, () -> a.observation(a.revision(), world));
    }

    @Test public void duplicateRollbackAndGapInvalidateUntilNewEvidence() {
        FrameClock clock = new FrameClock();
        assertFalse(clock.advance(0, 100));
        assertTrue(clock.advance(1_000_000_000, 100));
        assertFalse(clock.visible(100)); // not yet drawn
        clock.presented();
        assertTrue(clock.visible(101));
        assertTrue(clock.steady(250));
        assertFalse(clock.steady(251));
        assertTrue(clock.advance(1_000_000_000, 590));
        clock.presented();
        assertFalse(clock.visible(600));
        assertFalse(clock.advance(1_000_000_000, 600));
        assertFalse(clock.advance(1_040_000_000, 620));
        assertFalse(clock.advance(1_040_000_000, 621));
        assertTrue(clock.advance(1_080_000_000, 660));
        assertFalse(clock.advance(1_590_000_000, 700)); // sensor time jumped
        assertFalse(clock.advance(1_090_000_000, 740)); // sensor time went backwards
        assertTrue(clock.advance(1_120_000_000, 780));
        assertFalse(clock.advance(1_160_000_000, 1300)); // GL thread froze
        clock.presented();
        assertFalse(clock.visible(1301));
        clock.restart();
        assertTrue(clock.advance(10, 1500));
    }

    @Test public void delayedAnswerOrConfirmationCannotAffectNextPlacement() {
        Alignment a = new Alignment();
        a.tracking = true;
        int request = a.request(2);
        assertFalse(a.accept(request, 753));
        assertFalse(a.waiting);
        a.propose(FieldPlan.placement(0,0,0), 0);
        int first = a.revision();
        a.propose(FieldPlan.placement(1,0,0), 0);
        a.confirm(first);
        assertFalse(a.confirmed);
        a.confirm(a.revision());
        assertTrue(a.confirmed);
    }

    @Test public void rejectOldOrMalformedPoseAndPreserveRepeatedMisses() throws Exception {
        Alignment a = new Alignment();
        a.tracking = true;
        FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN);
        float[] pose = FieldPlan.placement(1,2,.5);
        a.propose(pose, 0);
        a.confirm(a.revision());
        int before = a.revision();
        assertTrue(a.record(before,plan,0,1,5,pose));
        assertFalse(a.record(before,plan,0,1,0,pose));
        assertThrows(JSONException.class, () -> a.observation(before, pose));
        assertTrue(a.record(a.revision(),plan,0,1,0,pose));
        var marks = new JSONObject(a.observation(a.revision(),pose)).getJSONArray("marks");
        assertEquals(2, marks.length());
        assertEquals(5, marks.getJSONObject(0).getDouble("missMm"), 0);
        assertEquals(0, marks.getJSONObject(1).getDouble("missMm"), 0);
        for (int index : new int[]{0,5,6,10,13,15}) {
            float[] bad = pose.clone();
            bad[index] = index == 13 ? Float.NaN : 2;
            assertThrows(JSONException.class, () -> a.observation(a.revision(), bad));
        }
        a.propose(pose,2);
        a.confirm(a.revision());
        assertFalse(a.confirmed);
    }

    @Test public void excessiveMissStopsAndPreservesEveryReadingAcrossLossAndRecovery() throws Exception {
        for (String target : new String[]{"0.003", "0.00635", "0.025"}) {
            FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN.replace("0.00635", target));
            double limit = target.equals("0.003") ? 3 : 6.35;
            assertEquals(limit, plan.stopLimitMm, 1e-10);
            Alignment a = new Alignment();
            float[] pose = FieldPlan.placement(1,2,.5);
            a.tracking = true;
            a.propose(pose,0);
            a.confirm(a.revision());
            assertTrue(a.record(a.revision(), plan, 0,0,1, pose));
            assertTrue(a.record(a.revision(), plan, 0,1,limit, pose));
            assertNull(a.stopped()); // equality does not exceed the target
            assertTrue(a.record(a.revision(), plan, 0,1,limit+.01, pose));
            Alignment.Snapshot frozen = a.stopped();
            assertNotNull(frozen);
            assertSame(plan, frozen.plan);
            assertTrue(frozen.explanation().contains("Correct the position"));
            int blocked = a.revision();
            assertFalse(a.record(blocked, plan, 0,1,0, pose));
            assertSame(frozen, a.stopped());
            a.lost(); // closing the camera cannot erase the frozen report
            assertSame(frozen, a.takeInterrupted());
            a.tracking = true;
            a.confirm(a.revision());
            assertFalse(a.confirmed);
            float[] corrected = FieldPlan.placement(5,2,.5);
            a.propose(corrected,0);
            a.confirm(a.revision());
            assertTrue(a.confirmed);
            assertNull(a.stopped());
            assertFalse(a.record(blocked,plan,0,1,0,corrected));
            assertTrue(a.record(a.revision(),plan,0,1,0,corrected));
            assertEquals(1,a.markCount());
            JSONObject old = new JSONObject(frozen.observation);
            assertEquals(1,old.getDouble("x"),1e-6);
            var marks = old.getJSONArray("marks");
            assertEquals(3, marks.length());
            assertEquals(1, marks.getJSONObject(0).getDouble("missMm"), 0);
            assertEquals(limit, marks.getJSONObject(1).getDouble("missMm"), 0);
            assertEquals(limit+.01, marks.getJSONObject(2).getDouble("missMm"), 1e-8);
            assertFalse(old.has("grade"));
        }
    }

    @Test public void stopAtCapacityInsteadOfContinuingWithoutSpaceForTheNextMiss() throws Exception {
        FieldPlan plan = new FieldPlan(FieldPlanTest.PLAN);
        Alignment a = new Alignment();
        float[] pose = FieldPlan.placement(1,2,.5);
        a.tracking = true;
        a.propose(pose,0);
        a.confirm(a.revision());
        for (int i = 0; i < 500; i++) assertTrue(a.record(a.revision(),plan,0,0,1,pose));
        assertNotNull(a.stopped());
        assertEquals(500,new JSONObject(a.stopped().observation).getJSONArray("marks").length());
        assertFalse(a.record(a.revision(),plan,0,0,18,pose));
    }
}
