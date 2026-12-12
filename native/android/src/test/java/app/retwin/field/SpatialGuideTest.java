package app.retwin.field;

import org.junit.Test;
import java.nio.FloatBuffer;
import static app.retwin.field.SpatialGuide.Stage.*;
import static org.junit.Assert.*;

public class SpatialGuideTest {
    @Test public void quickPathTakesOnlyIntentThenChecksWithoutAnyReportOrPointEntry() throws Exception {
        FieldPlan plan=new FieldPlan(FieldPlanTest.PLAN);
        SpatialGuide guide=new SpatialGuide(plan,false);
        assertEquals(FIND,guide.stage);
        assertFalse(guide.advance(FIND,0));
        assertTrue(Alignment.upright(guide.start(.3)));
        assertEquals(PLACE,guide.stage);
        assertFalse(guide.ready());
        guide.support(true,false);
        assertTrue(guide.prompt().contains("obstacle"));
        assertFalse(guide.showFootprint());
        assertFalse(guide.ready());
        assertFalse(guide.advance(PLACE,0));
        guide.support(true,true);
        assertTrue(guide.ready());
        assertNull(guide.drag(true,new double[]{0,0},null,false));
        assertFalse(guide.ready());
        assertTrue(Alignment.upright(guide.drag(false,new double[]{.25,.5},null,false)));
        assertFalse(guide.advance(PLACE,0));
        guide.release();
        assertTrue(guide.advance(PLACE,0));
        assertEquals(TAPE,guide.stage);
        assertFalse(guide.advance(PLACE,0));
        assertNull(guide.drag(true,new double[]{0,0},null,false));
        assertFalse(guide.next());
        assertTrue(guide.advance(TAPE,0));
        assertEquals(CHECK,guide.stage);
        assertTrue(guide.prompt().contains("straight"));
        assertTrue(guide.advance(CHECK,0));
        guide.support(false,false);
        assertTrue(guide.lostSupport());
        assertFalse(guide.advance(TAPE,0));
        guide.reset();
        assertFalse(guide.advance(CHECK,0));
        assertEquals(FIND,guide.stage);
        assertFalse(guide.ready());
        assertFalse(guide.dragging);
    }

    @Test public void wallSeenLaterNeedsIntentAndCannotChangeLockedPosition() throws Exception {
        SpatialGuide guide=new SpatialGuide(new FieldPlan(FieldPlanTest.PLAN),false);
        float[] initial=guide.start(.42);
        guide.support(true,true);
        assertFalse(guide.canAlign());
        guide.room.walls.add(new SpatialLayout.Wall(0,-1,0,1,2));
        assertTrue(guide.canAlign());
        float[] aligned=guide.align();
        assertEquals(0,initial[2],1e-6);
        assertEquals(0,aligned[2],1e-6);
        assertTrue(guide.advance(PLACE,0));
        guide.room.walls.add(new SpatialLayout.Wall(0,.1,.5,.866,2));
        assertFalse(guide.canAlign());
        assertNull(guide.align());
        guide.support(true,false);
        assertTrue(guide.lostSupport());
        assertFalse(guide.advance(TAPE,0));
    }

    @Test public void aTapOrNextSelectsOnlyFloorRuns() throws Exception {
        FieldPlan p=new FieldPlan(FieldPlanTest.PLAN);
        p.bands.add(FloatBuffer.wrap(new float[]{0,0,0,0,0,.05f, 1,0,0,1,0,.05f}));
        p.bands.add(FloatBuffer.allocate(0)); // wall
        p.bands.add(FloatBuffer.wrap(new float[]{0,0,1,0,0,1.05f, 1,0,1,1,0,1.05f}));
        p.floors.add(true);
        SpatialGuide g=new SpatialGuide(p,true);
        g.start(0);
        g.support(true,true);
        assertTrue(g.advance(PLACE,0));
        assertTrue(g.next());
        assertTrue(g.advance(TAPE,1));
        assertEquals(2,g.focus);
        assertFalse(g.advance(TAPE,1));
        assertTrue(g.advance(TAPE,0));
        assertTrue(g.select(new double[]{.5,.01}));
        assertEquals(0,g.focus);
        assertFalse(g.select(new double[]{3,3}));
        assertFalse(g.previous());
        assertFalse(g.advance(CHECK,99));
    }
}
