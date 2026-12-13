package app.retwin.field;

import java.nio.FloatBuffer;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class RoomDrawingTest {
    private static void point(JSONArray shape,int index,double x,double z) throws Exception {
        JSONArray p=shape.getJSONArray(index);
        assertEquals(2,p.length());
        assertEquals(x,p.getDouble(0),1e-6);
        assertEquals(z,p.getDouble(1),1e-6);
    }

    @Test public void floorAndFiniteWallsFollowTheSameInverseAndExcludeBlockers() throws Exception {
        FloatBuffer patch=FloatBuffer.wrap(new float[]{99,99, 6,5, 6,7, 3,7, 3,5});
        patch.position(2);
        List<SpatialLayout.Wall> walls=List.of(
            new SpatialLayout.Wall(6,6,1,0,1),
            new SpatialLayout.Wall(4,4,0,1,2,false,.12),
            new SpatialLayout.Wall(3,3,1,0,.3),
            new SpatialLayout.Wall(5,5,0,0,1));
        JSONObject result=RoomDrawing.capture(patch,walls,FieldPlan.placement(6,5,Math.PI/2));
        assertEquals(2,patch.position());
        JSONArray floors=result.getJSONArray("floors"), spans=result.getJSONArray("walls");
        assertEquals(1,floors.length());
        assertEquals(1,spans.length());
        point(floors.getJSONArray(0),0,0,0);
        point(floors.getJSONArray(0),2,2,3);
        point(spans.getJSONArray(0),0,2,0);
        point(spans.getJSONArray(0),1,0,0);
    }

    @Test public void keepOnlyObservedGeometryWithBoundedSize() throws Exception {
        float[] pose=FieldPlan.placement(0,0,0);
        SpatialLayout.Wall wall=new SpatialLayout.Wall(0,0,1,0,1);
        for (float[] bad:new float[][]{new float[0],new float[4098],{1,2,3,4,5,6},
                {0,0,1,0,0,Float.NaN},{0,0,1,0,0,1001}}) {
            assertNull(RoomDrawing.capture(FloatBuffer.wrap(bad),List.of(),pose));
            JSONObject partial=RoomDrawing.capture(FloatBuffer.wrap(bad),Collections.nCopies(210,wall),pose);
            assertEquals(0,partial.getJSONArray("floors").length());
            assertEquals(192,partial.getJSONArray("walls").length());
        }
        assertNull(RoomDrawing.capture(FloatBuffer.allocate(0),List.of(wall),new float[16]));
    }

    @Test public void reportFreezesTheRoomAtTheReadingAndUsesLocalPlacement() throws Exception {
        RoomSensing room=new RoomSensing();
        room.updateFloor(FloatBuffer.wrap(new float[]{0,0,2,0,0,3}),FieldPlan.placement(6,5,Math.PI/2));
        Alignment state=new Alignment();
        state.tracking=true;
        state.propose(FieldPlan.placement(6,5,Math.PI/2),0);
        float[] world=FieldPlan.placement(-5,-3,.67);
        assertThrows(JSONException.class,()->state.report(state.revision(),world,room));
        state.confirm(state.revision());
        assertTrue(state.record(state.revision(),new FieldPlan(FieldPlanTest.PLAN),0,0,3,world,room));
        room.reset();
        assertNull(room.drawing(state.placement));
        String saved=state.report(state.revision(),world,room);
        JSONObject drawing=new JSONObject(saved).getJSONObject("room");
        assertEquals(0,drawing.getJSONArray("walls").length());
        point(drawing.getJSONArray("floors").getJSONArray(0),2,0,3);
        state.lost();
        assertEquals(saved,state.interrupted().observation);
    }

    @Test public void quickReportRequiresTheActiveLockAndNeverCreatesReadings() throws Exception {
        SpatialGuide guide=new SpatialGuide(new FieldPlan(FieldPlanTest.PLAN),false);
        Alignment state=new Alignment();
        state.tracking=true;
        state.propose(guide.start(0),0);
        float[] world=FieldPlan.placement(-2,5,.4);
        guide.room.updateFloor(FloatBuffer.wrap(new float[]{-2,-2,2,-2,2,2,-2,2}),FieldPlan.placement(0,0,0));
        guide.support(true,true);
        assertThrows(JSONException.class,()->state.quickReport(state.revision(),world,guide));
        assertTrue(guide.advance(SpatialGuide.Stage.PLACE,0));
        assertThrows(JSONException.class,()->state.quickReport(state.revision()-1,world,guide));
        JSONObject result=new JSONObject(state.quickReport(state.revision(),world,guide));
        assertEquals(1,result.getJSONObject("room").getJSONArray("floors").length());
        assertEquals(0,result.getJSONArray("marks").length());
        assertFalse(state.confirmed);
        guide.support(false,false);
        assertThrows(JSONException.class,()->state.quickReport(state.revision(),world,guide));
    }
}
