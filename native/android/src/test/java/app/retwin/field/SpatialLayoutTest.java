package app.retwin.field;

import org.junit.Test;
import java.nio.FloatBuffer;
import java.util.List;
import java.util.Random;
import static org.junit.Assert.*;

public class SpatialLayoutTest {
    @Test public void grabAndTwistPreserveFullScaleWhileSnappingAnOffsetFootprint() throws Exception {
        FieldPlan plan=new FieldPlan(FieldPlanTest.PLAN);
        SpatialLayout layout=new SpatialLayout(plan);
        Random rng=new Random(19);
        for (int i=0;i<500;i++) {
            layout.suggest(rng.nextDouble()*Math.PI*2,List.of());
            float[] initial=layout.transform();
            double u=plan.centreX+.685,v=plan.centreZ;
            double a=initial[0]*u+initial[8]*v+initial[12], b=initial[2]*u+initial[10]*v+initial[14];
            double from=rng.nextDouble()*Math.PI*2,to=rng.nextDouble()*Math.PI*2;
            layout.begin(a,b,from,List.of());
            double x=rng.nextDouble()*3-1.5,z=rng.nextDouble()*3-1.5;
            assertTrue(layout.move(x,z,to,true));
            float[] m=layout.transform();
            assertTrue(Alignment.upright(m));
            assertEquals(Math.rint(layout.x/.25),layout.x/.25,.000001);
            assertEquals(Math.rint(layout.z/.25),layout.z/.25,.000001);
            assertEquals(x,m[0]*u+m[8]*v+m[12],.18);
            assertEquals(z,m[2]*u+m[10]*v+m[14],.18);
            assertEquals(3.25,Math.hypot(m[0]*3.25,m[2]*3.25),.000001);
            assertEquals(Math.rint(layout.angle/(Math.PI/2)),layout.angle/(Math.PI/2),1e-6);
            assertTrue(Math.abs(Math.IEEEremainder(layout.angle-Math.atan2(initial[2],initial[0])-(to-from),2*Math.PI))
                <=Math.toRadians(51.01));
            layout.end();
            assertFalse(layout.move(0,0,0,false));
        }
    }

    @Test public void wallSuggestionIsFiniteAndNewObservationsCannotMoveThePlan() throws Exception {
        SpatialLayout layout=new SpatialLayout(new FieldPlan(FieldPlanTest.PLAN));
        List<SpatialLayout.Wall> walls=List.of(new SpatialLayout.Wall(1.40,0,1,0,1));
        layout.suggest(.19,walls);
        assertEquals(0,layout.angle,1e-6);
        assertEquals(-.305,layout.x,1e-6);
        assertTrue(layout.clear(walls));
        float[] placed=layout.transform();
        assertFalse(layout.clear(List.of(new SpatialLayout.Wall(1.1,0,1,0,1))));
        assertTrue(layout.clear(List.of(new SpatialLayout.Wall(1.1,10,1,0,.4))));
        assertArrayEquals(placed,layout.transform(),0);
        layout.begin(0,0,0,walls);
        assertFalse(layout.move(Double.NaN,1,1,true));
        assertFalse(layout.move(10,0,0,false));
        assertTrue(layout.move(1,0,.025,true));
        assertEquals(0,layout.angle,1e-6);
    }

    @Test public void gridAndTurnHysteresisRejectBoundaryNoise() throws Exception {
        SpatialLayout layout=new SpatialLayout(new FieldPlan(FieldPlanTest.PLAN));
        layout.suggest(.16,List.of(),.11,-.09);
        assertEquals(0,layout.x,0);
        assertEquals(0,layout.z,0);
        layout.begin(0,0,0,List.of());
        for (int i=0;i<40;i++) {
            assertTrue(layout.move(i%2==0?.129:.121,0,Math.toRadians(i%2==0?46:44),true));
            assertEquals(0,layout.x,0);
            assertEquals(0,layout.angle,0);
        }
        assertTrue(layout.move(.17,0,Math.toRadians(55),true));
        assertEquals(.25,layout.x,0);
        assertEquals(Math.PI*.5,layout.angle,1e-8);
        assertTrue(layout.move(.12,0,Math.toRadians(43),true));
        assertEquals(.25,layout.x,0);
        assertEquals(Math.PI*.5,layout.angle,1e-8);
    }

    @Test public void cannotTeleportAcrossAWallOrUseAShortObstacleAsAnAxis() throws Exception {
        SpatialLayout layout=new SpatialLayout(new FieldPlan(FieldPlanTest.PLAN));
        List<SpatialLayout.Wall> walls=List.of(new SpatialLayout.Wall(0,.45,0,-1,2));
        layout.suggest(0,walls);
        layout.begin(0,0,0,walls);
        layout.move(0,1,0,false);
        assertTrue(layout.z<.45);
        assertTrue(layout.clear(walls));
        layout.move(0,2.6,0,false);
        assertTrue(layout.z<.45);
        assertFalse(new SpatialLayout.Wall(0,.4,0,-1,.15).reliable);
        List<SpatialLayout.Wall> hit=List.of(new SpatialLayout.Wall(.3,0,1,0,.05,false,.07));
        layout.suggest(0,hit);
        assertTrue(layout.clear(hit));
        assertFalse(layout.keyed());
        assertEquals(.25,Math.abs(layout.z),1e-8);
    }

    @Test public void scopedWallSnapHasPhysicalClearanceAndStableHeading() throws Exception {
        SpatialLayout layout=new SpatialLayout(new FieldPlan(FieldPlanTest.PLAN));
        double yaw=.21,nx=-Math.sin(yaw),nz=Math.cos(yaw);
        SpatialLayout.Wall tilted=new SpatialLayout.Wall(-.1*nx,-.1*nz,nx,nz,3);
        List<SpatialLayout.Wall> walls=List.of(tilted);
        layout.suggest(.14,walls);
        assertTrue(layout.keyed());
        assertEquals(yaw,layout.angle,1e-6);
        assertEquals(.08,tilted.distance(layout.x,layout.z),1e-6);
        float[] original=layout.transform();
        List<SpatialLayout.Wall> noise=List.of(new SpatialLayout.Wall(-.103*nx,-.103*nz,nx,nz,3));
        layout.begin(0,0,0,noise);
        layout.move(.002,.003,.007,true);
        assertArrayEquals(original,layout.transform(),1e-6f);
        assertFalse(layout.keySupported(List.of()));
        assertFalse(layout.keySupported(List.of(new SpatialLayout.Wall(-.1*nx,-.1*nz,nx,nz,3,false,.018))));
    }

    @Test public void supportedCenterAloneCannotAuthorizeOverhangingTape() throws Exception {
        FieldPlan plan=new FieldPlan(FieldPlanTest.PLAN);
        plan.bands.add(FloatBuffer.wrap(new float[]{-1,0,2,-1,0,2.048f,2.25f,0,2,2.25f,0,2.048f}));
        SpatialLayout layout=new SpatialLayout(plan);
        FloorFootprint.Patch patch=new FloorFootprint.Patch();
        layout.floor=patch;
        patch.update(FloatBuffer.wrap(new float[]{-2,-1,2,-1,2,.02f,-2,.02f}));
        assertFalse(layout.supported());
        layout.suggest(0,List.of());
        assertTrue(layout.supported());
        assertEquals(-.25,layout.z,1e-6);
        assertFalse(layout.clear(List.of(new SpatialLayout.Wall(0,-.21,0,1,.5))));
        patch.update(FloatBuffer.wrap(new float[]{-1,1,1,1,1,-1,-1,-1}));
        assertFalse(layout.supported());
        patch.update(FloatBuffer.wrap(new float[]{-2,1,2,1,2,-1,-2,-1}));
        assertTrue(layout.supported());
        patch.update(FloatBuffer.allocate(0));
        assertFalse(layout.supported());
    }

    @Test public void firstAimStaysOnIntendedSideEvenIfNearestGridPointIsAcrossWall() throws Exception {
        SpatialLayout layout=new SpatialLayout(new FieldPlan(FieldPlanTest.PLAN));
        List<SpatialLayout.Wall> wall=List.of(new SpatialLayout.Wall(0,.06,0,-1,3));
        layout.suggest(0,wall,0,.1);
        assertTrue(layout.clear(wall));
        assertTrue(layout.z>.06);
        List<SpatialLayout.Wall> sealed=List.of(new SpatialLayout.Wall(0,0,1,0,5,false,2));
        layout.suggest(0,sealed);
        assertFalse(layout.clear(sealed));
        assertTrue(layout.refine(0,List.of()) || layout.clear(List.of()));
        assertTrue(layout.clear(List.of()));
    }

    @Test public void hitProjectionRejectsHorizonsAndBehindCamera() {
        float[] m={1,0,0,0, 0,0,0,0, 0,-1,0,0, 0,0,0,2};
        assertArrayEquals(new double[]{.5,-.25},SpatialLayout.hit(m,.25f,.125f),1e-6);
        m[15]=-2;
        assertNull(SpatialLayout.hit(m,0,0));
        m[15]=1;
        m[9]=0;
        assertNull(SpatialLayout.hit(m,0,0));
        m[9]=1;
        m[15]=7;
        assertNull(SpatialLayout.hit(m,0,0));
    }

    @Test public void onlyCoachWhenTheEntireRunIsOutsideTheWorkingArea() {
        FloatBuffer line=FloatBuffer.wrap(new float[]{-5,0,0,-5,0,.02f, 4,0,0,4,0,.02f});
        float[] m={1,0,0,0, 0,0,0,0, 0,-1,0,0, 0,0,0,2};
        assertEquals("",FieldCanvas.direction(m,line));
        m[12]=8;
        assertTrue(FieldCanvas.direction(m,line).contains("right"));
        m[12]=-8;
        assertTrue(FieldCanvas.direction(m,line).contains("left"));
        m[15]=-1;
        assertTrue(FieldCanvas.direction(m,line).contains("around"));
    }

    @Test public void checksUseOnlySupportedSectionsOfThePhysicalBand() {
        FloatBuffer corner=FloatBuffer.wrap(new float[]{
            0,0,0,0,0,.048f, 1,0,0,1,0,.048f, 1,0,4,1,0,4.048f});
        // An infinitely straight camera stripe is not evidence across a bend.
        assertNotNull(SpatialLayout.closest(corner,1,.024));
        assertNull(SpatialLayout.profile(corner,1,.024));
        assertNull(SpatialLayout.profile(corner,.996,.024));
        assertNull(SpatialLayout.profile(corner,.008,.024));
        assertNull(SpatialLayout.profile(corner,1,4.024));
        SpatialLayout.Station near=SpatialLayout.profile(corner,.98,.024);
        assertNotNull(near);
        assertTrue(near.step>0 && near.step*2<.020);
        assertEquals(1,near.dx,1e-6);
        assertEquals(.024,near.z,1e-6);
        assertEquals(.012,TapeSight.offset(near,.048,.001,(x,z)->Math.abs(z-.036)<.024?195:33),.001);
        FloatBuffer dense=FloatBuffer.allocate(6*101);
        for (int i=0;i<=100;i++) dense.put(new float[]{i*.001f,0,0,i*.001f,0,.048f});
        SpatialLayout.Station mid=SpatialLayout.profile(dense,.050,.024);
        assertNotNull(mid);
        assertEquals(.015,mid.step,1e-6);
        assertEquals(1,mid.dx,1e-6);
    }

    @Test public void sidedBandSelectsTapeCentreAndSkipsWalls() throws Exception {
        FloatBuffer strip=FloatBuffer.wrap(new float[]{0,0,0,0,0,.048f, 0,0,0,0,0,.048f, 1,0,0,1,0,.048f});
        SpatialLayout.Station here=SpatialLayout.closest(strip,.6,.05);
        assertEquals(.6,here.x,1e-6);
        assertEquals(.024,here.z,1e-6);
        assertEquals(.026,here.distance,1e-6);
        assertEquals(1,here.dx,1e-6);
        FieldPlan plan=new FieldPlan(FieldPlanTest.PLAN);
        assertEquals(0,SpatialLayout.adjacent(plan,-1,1));
        assertEquals(0,SpatialLayout.adjacent(plan,0,1));
        assertEquals(0,SpatialLayout.adjacent(plan,0,-1));
    }
}
