package app.retwin.field;

import java.util.Random;
import org.junit.Test;
import static org.junit.Assert.*;

public class TapeSightTest {
    private static final SpatialLayout.Station AT=new SpatialLayout.Station(0,0,1,0,0);

    @Test public void eitherContrastAndRotatedStripsReturnSignedPerpendicularShift() {
        Random rng=new Random(29);
        for (int i=0;i<500;i++) {
            double a=rng.nextDouble()*Math.PI*2, x=rng.nextDouble()*10, z=rng.nextDouble()*10;
            SpatialLayout.Station p=new SpatialLayout.Station(x,z,Math.cos(a),Math.sin(a),0);
            double shift=rng.nextDouble()*.08-.04;
            int floor=rng.nextBoolean()?175:45, tape=220-floor;
            double result=TapeSight.offset(p,.048,.0015,(u,v)->{
                double distance=(v-z)*p.dx-(u-x)*p.dz-shift;
                return (Math.abs(distance)<=.024?tape:floor)+rng.nextInt(13)-6;
            });
            assertEquals(shift,result,.0031);
        }
    }

    @Test public void colourSeparatesIsoluminantBlueTapeAndRejectsOtherHues() {
        TapeSight.Channel blue=new TapeSight.Channel(new float[]{.25f,.45f,.83f});
        TapeSight.Channel gray=new TapeSight.Channel(new float[]{.74f,.73f,.75f});
        assertTrue(blue.color);
        assertFalse(gray.color);
        assertEquals(88,gray.sample(88,15,180));
        double found=TapeSight.offset(AT,.048,.001,(x,z)->Math.abs(z+.012)<.024 ?
            blue.sample(100,180,94) : blue.sample(100,128,128),true);
        assertEquals(-.012,found,.001);
        assertTrue(Double.isNaN(TapeSight.offset(AT,.048,.001,(x,z)->Math.abs(z+.012)<.024 ?
            blue.sample(100,93,192) : blue.sample(100,128,128),true)));
    }

    @Test public void rejectsNoSignalSingleEdgeWrongWidthAmbiguityAndUndersampling() {
        assertTrue(Double.isNaN(TapeSight.offset(AT,.048,.001,(x,z)->100)));
        assertTrue(Double.isNaN(TapeSight.offset(AT,.048,.001,(x,z)->z>.024?180:50)));
        assertTrue(Double.isNaN(TapeSight.offset(AT,.048,.001,(x,z)->Math.abs(z)<.015?180:50)));
        assertTrue(Double.isNaN(TapeSight.offset(AT,.048,.001,(x,z)->Math.abs(Math.abs(z)-.032)<.024?180:50)));
        assertTrue(Double.isNaN(TapeSight.offset(AT,.048,.001,(x,z)->Math.abs(z)<.024?111:95)));
        assertTrue(Double.isNaN(TapeSight.offset(AT,.048,.001,(x,z)->Math.abs(z)<.024?20:-1)));
        assertTrue(Double.isNaN(TapeSight.offset(AT,.048,.005,(x,z)->Math.abs(z)<.024?220:15)));
    }

    @Test public void correctionRequiresDistinctViewsAndIsClearedOnFailure() {
        TapeSight s=new TapeSight();
        for (int i=0;i<20;i++)
            assertTrue(Double.isNaN(s.observe(AT,.014,i*100,0,0)));
        assertTrue(Double.isNaN(s.observe(AT,.014,1900,.1,0))); // duplicate
        assertEquals(.014,s.observe(AT,.014,2000,.1,0),.00001);
        assertTrue(Double.isNaN(s.observe(AT,.014,2000,.2,0))); // no new frame
        assertTrue(Double.isNaN(s.observe(AT,-.015,2100,.2,0)));
        assertTrue(Double.isNaN(s.observe(AT,-.015,2200,.23,0)));
        assertEquals(-.015,s.observe(AT,-.015,2300,.29,0),.00001);
        assertTrue(Double.isNaN(s.observe(AT,-.015,2800,.3,0)));
        assertTrue(Double.isNaN(s.observe(AT,Double.NaN,2900,.32,0)));
        assertFalse(s.seen());
    }

    @Test public void aDifferentLocalStripCannotInheritTheLastOffset() {
        TapeSight s=new TapeSight();
        assertTrue(Double.isNaN(s.observe(AT,.02,100,0,0)));
        assertTrue(Double.isNaN(s.observe(AT,.02,200,.05,0)));
        assertEquals(.02,s.observe(AT,.02,300,.10,0),.00001);
        assertTrue(Double.isNaN(s.observe(new SpatialLayout.Station(.3,0,1,0,0),.02,400,.15,0)));
        assertTrue(Double.isNaN(s.observe(new SpatialLayout.Station(.3,0,0,1,0),.02,500,.2,0)));
    }
}
