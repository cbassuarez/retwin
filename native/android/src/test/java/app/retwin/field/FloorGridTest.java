package app.retwin.field;

import java.nio.FloatBuffer;
import org.junit.Test;
import static org.junit.Assert.*;
import static app.retwin.field.SpatialGuide.Stage.*;

public class FloorGridTest {
    @Test public void revealsQuarterMeterPatchOnlyDuringAcquisitionAndPlacement() {
        assertEquals(1f,4*FloorGrid.STEP,0);
        assertTrue(FloorGrid.visible(FIND));
        assertTrue(FloorGrid.visible(PLACE));
        assertFalse(FloorGrid.visible(TAPE));
        assertFalse(FloorGrid.visible(CHECK));
        assertFalse(FloorGrid.visible(null));
        assertTrue(FloorGrid.reveal(0,true)<FloorGrid.reveal(300,true));
        assertEquals(FloorGrid.reveal(2000,true),FloorGrid.reveal(0,false),0);
    }

    @Test public void movingPlaneCenterAndAxesLeaveSameWorldPatchInPlace() {
        // The same patch described before and after a quarter turn plus
        // translation of the provider's plane coordinates.
        float[] a={1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1};
        float[] b={0,0,1,0, 0,1,0,0, -1,0,0,0, 1,0,2,1};
        FloatBuffer before=FloatBuffer.allocate(8),after=FloatBuffer.allocate(8);
        assertTrue(FloorGrid.patch(FloatBuffer.wrap(new float[]{0,0,2,0,2,3,0,3}),a,before));
        FloatBuffer local=FloatBuffer.wrap(new float[]{-2,1,-2,-1,1,-1,1,1}).asReadOnlyBuffer();
        assertTrue(FloorGrid.patch(local,b,after));
        assertEquals(before,after);
        assertEquals(0,local.position());
        assertFalse(FloorGrid.patch(FloatBuffer.allocate(4),a,after));
        assertFalse(FloorGrid.patch(FloatBuffer.allocate(7),a,after));
        assertFalse(FloorGrid.patch(FloatBuffer.wrap(new float[]{0,0,1,0,Float.NaN,1}),a,after));
    }
}
