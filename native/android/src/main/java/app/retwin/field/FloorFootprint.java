package app.retwin.field;

import java.nio.FloatBuffer;
import java.util.Arrays;

/**
 * Convex envelope of actual tape edges, including miters and sided runs.
 * Conservatively protect the space enclosed by separate strips as well.
 * Every test is in the anchor's horizontal frame at the imported scale.
 */
final class FloorFootprint {
    private final double[] x,z;
    final double radius;

    FloorFootprint(FieldPlan plan) {
        int count=0;
        for (int i=0;i<plan.guides.size();i++) if (plan.floors.get(i))
            count+=vertices(plan,i).limit()/3;
        double[][] points=new double[count][2];
        int k=0;
        for (int i=0;i<plan.guides.size();i++) if (plan.floors.get(i)) {
            FloatBuffer line=vertices(plan,i);
            for (int j=0;j+2<line.limit();j+=3) {
                points[k][0]=line.get(j)-plan.centreX;
                points[k++][1]=line.get(j+2)-plan.centreZ;
            }
        }
        Arrays.sort(points,(a,b)->a[0]==b[0]?Double.compare(a[1],b[1]):Double.compare(a[0],b[0]));
        double[][] hull=new double[points.length*2][];
        int n=0;
        for (double[] p:points) {
            while (n>=2 && turn(hull[n-2],hull[n-1],p)<=0) n--;
            hull[n++]=p;
        }
        int lower=n;
        for (int i=points.length-2;i>=0;i--) {
            double[] p=points[i];
            while (n>lower && turn(hull[n-2],hull[n-1],p)<=0) n--;
            hull[n++]=p;
        }
        if (n>1) n--;
        x=new double[n]; z=new double[n];
        double far=0;
        for (int i=0;i<n;i++) {
            x[i]=hull[i][0]; z[i]=hull[i][1];
            far=Math.max(far,Math.hypot(x[i],z[i]));
        }
        radius=far;
    }

    private static FloatBuffer vertices(FieldPlan plan,int i) {
        return i<plan.bands.size() && plan.bands.get(i).limit()>=6 ? plan.bands.get(i) : plan.guides.get(i);
    }

    /** The hull is relative to the plan center. Test it at the exact transform
     * used for drawing, in the same anchor frame as the latest observations. */
    boolean fits(FieldPlan plan, float[] placement, RoomSensing room) {
        if (!Alignment.upright(placement) || room.saturated()) return false;
        double c=placement[0], s=placement[2];
        double px=placement[12]+c*plan.centreX-s*plan.centreZ;
        double pz=placement[14]+s*plan.centreX+c*plan.centreZ;
        if (!room.floor.supports(this,px,pz,c,s)) return false;
        for (SpatialLayout.Wall wall:room.walls) if (blocked(wall,px,pz,c,s)) return false;
        return true;
    }

    private static double turn(double[] a,double[] b,double[] c) {
        return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    }

    double reach(double nx,double nz,double c,double s) {
        double dx=c*nx+s*nz,dz=c*nz-s*nx;
        double far=Double.NEGATIVE_INFINITY;
        for (int i=0;i<x.length;i++) far=Math.max(far,x[i]*dx+z[i]*dz);
        return far;
    }

    boolean blocked(SpatialLayout.Wall wall,double px,double pz,double c,double s) {
        double dx=wall.x-px,dz=wall.z-pz;
        double r=radius+wall.half+wall.pad;
        if (dx*dx+dz*dz>r*r) return false;
        // Test both axes of the finite wall, then the faces of the footprint.
        double along=dx*wall.nz-dz*wall.nx,normal=dx*wall.nx+dz*wall.nz;
        double sign=Math.copySign(1,normal);
        if (Math.abs(normal)>reach(sign*wall.nx,sign*wall.nz,c,s)+wall.pad) return false;
        sign=Math.copySign(1,along);
        if (Math.abs(along)>reach(sign*wall.nz,-sign*wall.nx,c,s)+wall.half+wall.pad) return false;
        double u=c*dx+s*dz,v=c*dz-s*dx,tx=c*wall.nz-s*wall.nx,tz=-s*wall.nz-c*wall.nx;
        for (int i=0,j=x.length-1;i<x.length;j=i++) {
            double a=z[i]-z[j],b=x[j]-x[i];
            double separation=(u-x[j])*a+(v-z[j])*b;
            if (separation>0 && separation>Math.abs(a*tx+b*tz)*wall.half+wall.pad*Math.hypot(a,b))
                return false;
        }
        return true;
    }

    /** ARCore's polygon is convex. Convert it once per frame to half-planes. */
    static final class Patch {
        private double[] nx=new double[0],nz=new double[0],limit=new double[0];
        private int count;

        void update(FloatBuffer perimeter) {
            count=0;
            int n=perimeter.remaining()/2,offset=perimeter.position();
            if (n<3) return;
            if (nx.length<n) {
                nx=new double[n]; nz=new double[n]; limit=new double[n];
            }
            double area=0;
            for (int i=0,j=n-1;i<n;j=i++) {
                double ax=perimeter.get(offset+2*j),az=perimeter.get(offset+2*j+1);
                double bx=perimeter.get(offset+2*i),bz=perimeter.get(offset+2*i+1);
                area+=ax*bz-az*bx;
                nx[i]=bz-az; nz[i]=ax-bx; limit[i]=nx[i]*ax+nz[i]*az;
            }
            if (!Double.isFinite(area)||Math.abs(area)<1e-6) return;
            if (area<0) for (int i=0;i<n;i++) {
                nx[i]=-nx[i]; nz[i]=-nz[i]; limit[i]=-limit[i];
            }
            count=n;
        }

        boolean supports(FloorFootprint shape,double x,double z,double c,double s) {
            for (int i=0;i<count;i++) {
                double room=limit[i]-nx[i]*x-nz[i]*z;
                if (room<shape.reach(nx[i],nz[i],c,s)-1e-6) return false;
            }
            return count>=3;
        }
    }
}
