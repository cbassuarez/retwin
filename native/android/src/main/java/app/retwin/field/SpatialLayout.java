package app.retwin.field;

import java.nio.FloatBuffer;
import java.util.List;

/** Fixed scale in the horizontal coordinates of a single floor anchor. */
final class SpatialLayout {
    private static final double STEP=FloorGrid.STEP, TURN=Math.PI/2, STANDOFF=.08;
    private FloorFootprint footprint;
    private final double cx,cz;
    double x,z,angle;
    private double grabbedX,grabbedZ,turn;
    private boolean dragging,placed;
    private List<Wall> observations;
    private Wall key;
    FloorFootprint.Patch floor;
    private double score,bestX,bestZ,bestAngle,targetX,targetZ;
    private Wall bestKey;

    SpatialLayout(FieldPlan plan) {
        cx=plan.centreX; cz=plan.centreZ;
        footprint=new FloorFootprint(plan);
    }

    void replaceFootprint(FloorFootprint next) {
        footprint=next;
    }

    float[] transform() {
        double c=Math.cos(angle),s=Math.sin(angle);
        return FieldPlan.placement(x-c*cx+s*cz,z-s*cx-c*cz,angle);
    }

    /** A small or newly seen surface still blocks movement but cannot key the plan. */
    static final class Wall {
        final double x,z,nx,nz,half,pad;
        final boolean reliable;
        Wall(double x,double z,double nx,double nz,double half) {
            this(x,z,nx,nz,half,true,.018);
        }
        Wall(double x,double z,double nx,double nz,double half,boolean stable,double pad) {
            double length=Math.hypot(nx,nz);
            this.x=x; this.z=z; this.nx=nx/length; this.nz=nz/length;
            this.half=half; this.pad=pad;
            reliable=stable && half>=.55;
        }
        boolean sameFace(Wall w) {
            return w!=null && Math.abs(nx*w.nx+nz*w.nz)>.999 &&
                Math.abs((x-w.x)*nx+(z-w.z)*nz)<.025 &&
                Math.abs((x-w.x)*nz-(z-w.z)*nx)<half+w.half;
        }
        double distance(double u,double v) { return (u-x)*nx+(v-z)*nz; }
        double along(double u,double v) { return (u-x)*nz-(v-z)*nx; }

        boolean between(double ax,double az,double bx,double bz) {
            double a=distance(ax,az), b=distance(bx,bz);
            if (a*b>=0) return false;
            double t=a/(a-b);
            return Math.abs(along(ax+t*(bx-ax),az+t*(bz-az)))<=half+pad;
        }
    }

    boolean supported() {
        return floor==null || floor.supports(footprint,x,z,Math.cos(angle),Math.sin(angle));
    }

    boolean clear(List<Wall> walls) {
        if (!placed) return false;
        double c=Math.cos(angle),s=Math.sin(angle);
        for (Wall w:walls) if (footprint.blocked(w,x,z,c,s)) return false;
        return true;
    }

    boolean keyed() { return key!=null; }

    boolean keySupported(List<Wall> walls) {
        if (key==null) return true;
        for (Wall w:walls) if (w.reliable && w.sameFace(key)) return true;
        return false;
    }

    boolean refine(double heading,List<Wall> walls) {
        double a=x,b=z,yaw=angle;
        if (!choose(targetX,targetZ,heading,walls,false)) return false;
        return Math.abs(a-x)+Math.abs(b-z)+Math.abs(yaw-angle)>1e-6;
    }

    private double heading(double requested,double axis) {
        double snapped=axis+Math.rint((requested-axis)/TURN)*TURN;
        if (placed) {
            double last=axis+Math.rint((angle-axis)/TURN)*TURN;
            if (Math.abs(Math.IEEEremainder(requested-last,2*Math.PI))<Math.toRadians(51)) return last;
        }
        return snapped;
    }

    private void consider(double u,double v,double yaw,Wall wall) {
        double dx=u-targetX,dz=v-targetZ;
        double cost=Math.sqrt(dx*dx+dz*dz);
        if (cost>1.51 || u*u+v*v>4.5*4.5) return;
        if (wall!=null) cost-=.105;
        if (placed && Math.abs(u-x)<.001 && Math.abs(v-z)<.001) cost-=.045;
        if (cost>=score) return;
        double c=Math.cos(yaw),s=Math.sin(yaw);
        for (Wall w:observations) {
            if (footprint.blocked(w,u,v,c,s) || w.between(placed ? x : targetX,placed ? z : targetZ,u,v)) return;
        }
        // A preview may extend past seen floor while the operator scans.
        // Any fully observed fit takes precedence. Only those can lock.
        if (floor!=null && !floor.supports(footprint,u,v,c,s)) cost+=2;
        if (cost>=score) return;
        score=cost; bestX=u; bestZ=v; bestAngle=yaw; bestKey=wall;
    }

    private boolean choose(double px,double pz,double requested,List<Wall> walls,boolean onlyWall) {
        observations=walls;
        targetX=px; targetZ=pz;
        score=Double.POSITIVE_INFINITY;
        double gridAngle=heading(requested,0), gx=STEP*Math.rint(px/STEP),gz=STEP*Math.rint(pz/STEP);
        if (!onlyWall) {
            consider(gx,gz,gridAngle,null);
            if (placed && key==null) consider(x,z,gridAngle,null);
        }
        for (Wall wall:walls) {
            if (!wall.reliable || onlyWall && wall.sameFace(key) ||
                    Math.abs(wall.along(px,pz))>wall.half+footprint.radius) continue;
            double yaw=heading(requested,Math.atan2(-wall.nx,wall.nz));
            // Keep a stable fit under small plane refinements. A moved or
            // newly obstructed wall can never force a locked plan to slide.
            if (key!=null && wall.sameFace(key)) {
                wall=key;
                yaw=heading(requested,Math.atan2(-wall.nx,wall.nz));
            }
            double c=Math.cos(yaw),s=Math.sin(yaw);
            double side=Math.copySign(1,wall.distance(placed ? x : px,placed ? z : pz));
            double reach=footprint.reach(-side*wall.nx,-side*wall.nz,c,s);
            double normal=wall.nx*wall.x+wall.nz*wall.z+side*(reach+STANDOFF);
            double gap=Math.abs(normal-px*wall.nx-pz*wall.nz);
            if (gap>(onlyWall ? 1.5 : wall==key ? .32 : .75)) continue;
            double along=STEP*Math.rint((px*wall.nz-pz*wall.nx)/STEP);
            for (int d=-6;d<=6;d++) {
                double t=along+d*STEP;
                double u=normal*wall.nx+t*wall.nz,v=normal*wall.nz-t*wall.nx;
                double offset=wall.along(u,v),sign=Math.copySign(1,offset);
                double extent=footprint.reach(-sign*wall.nz,sign*wall.nx,c,s);
                if (Math.abs(offset)>wall.half+extent-.04) continue;
                consider(u,v,yaw,wall);
            }
        }
        // Expand in rings only until a closer valid candidate is impossible.
        if (!onlyWall) for (int r=1;r<=6 && (r-.5)*STEP-.045<score;r++) {
            for (int i=-r;i<=r;i++) for (int j=-r;j<=r;j++) {
                if (Math.abs(i)!=r && Math.abs(j)!=r) continue;
                consider(gx+i*STEP,gz+j*STEP,gridAngle,null);
            }
        }
        if (!Double.isFinite(score)) return false;
        x=bestX; z=bestZ; angle=bestAngle; key=bestKey; placed=true;
        return true;
    }

    void suggest(double heading,List<Wall> walls) { suggest(heading,walls,0,0); }

    void suggest(double heading,List<Wall> walls,double aimX,double aimZ) {
        placed=false; key=null;
        // Check the *aimed* side of each wall before rounding. Rounding
        // first can place the seed on the opposite side of a nearby wall.
        x=aimX; z=aimZ;
        angle=heading(heading,0);
        if (!choose(aimX,aimZ,heading,walls,false)) {
            // No feasible preview. Keep a snapped transform for projection
            // math only. The renderer hides it until a valid site exists.
            x=STEP*Math.rint(aimX/STEP);
            z=STEP*Math.rint(aimZ/STEP);
        }
    }

    boolean canAlign(List<Wall> walls) {
        for (Wall w:walls) if (w.reliable && !w.sameFace(key) &&
            Math.abs(w.along(x,z))<=w.half+footprint.radius &&
            Math.abs(w.distance(x,z))<=footprint.radius+1.5) return true;
        return false;
    }

    boolean align(List<Wall> walls) { return choose(x,z,angle,walls,true); }

    void begin(double px,double pz,double direction,List<Wall> walls) {
        dragging=true;
        turn=angle-direction; observations=walls;
        double c=Math.cos(angle),s=Math.sin(angle);
        grabbedX=(px-x)*c+(pz-z)*s;
        grabbedZ=(pz-z)*c-(px-x)*s;
    }

    void end() { dragging=false; }

    boolean move(double px,double pz,double direction,boolean rotating) {
        if (!dragging || !Double.isFinite(px+pz+direction)) return false;
        double requested=rotating ? turn+direction : angle;
        double yaw=heading(requested,key==null ? 0 : Math.atan2(-key.nx,key.nz));
        double c=Math.cos(yaw),s=Math.sin(yaw);
        double nextX=px-grabbedX*c+grabbedZ*s,nextZ=pz-grabbedX*s-grabbedZ*c;
        if (Math.hypot(nextX,nextZ)>4.5) return false;
        return choose(nextX,nextZ,requested,observations,false);
    }

    // Intersect a screen ray with y=0 via the planar homography. Inverting
    // just the 2 x 2 system rejects edge-on rays and points behind the camera.
    static double[] hit(float[] m, float u, float v) {
        double a=m[0]-u*m[3], b=m[8]-u*m[11], d=u*m[15]-m[12];
        double e=m[1]-v*m[3], f=m[9]-v*m[11], h=v*m[15]-m[13];
        double det=a*f-b*e;
        if (Math.abs(det)<1e-5) return null;
        double x=(d*f-b*h)/det,z=(a*h-d*e)/det;
        double w=m[3]*x+m[11]*z+m[15];
        return w>.15 && w<=6 ? new double[]{x,z} : null;
    }

    static int adjacent(FieldPlan plan, int current, int step) {
        for (int i=current+step; i>=0 && i<plan.floors.size(); i+=step)
            if (plan.floors.get(i)) return i;
        return current;
    }

    /** Closest point on a physical tape centreline, including a sided guide.
     * A normal is estimated over a local chord so short mesh edges still work. */
    static final class Station {
        final double x, z, dx, dz, distance, step;
        Station(double x,double z,double dx,double dz,double distance) {
            this(x,z,dx,dz,distance,.015);
        }
        Station(double x,double z,double dx,double dz,double distance,double step) {
            this.x=x; this.z=z; this.dx=dx; this.dz=dz; this.distance=distance; this.step=step;
        }
    }

    private static double mid(FloatBuffer band,int i) {
        return (band.get(i)+band.get(i+3))*.5;
    }

    static Station closest(FloatBuffer band, double px, double pz) {
        return closest(band,px,pz,false);
    }

    static Station profile(FloatBuffer band, double px, double pz) {
        return closest(band,px,pz,true);
    }

    private static Station closest(FloatBuffer band, double px, double pz, boolean checking) {
        double best=Double.POSITIVE_INFINITY, x=0, z=0;
        int at=-1;
        for (int i=0; i+6<band.limit(); i+=6) {
            double ax=mid(band,i), az=mid(band,i+2);
            double dx=mid(band,i+6)-ax, dz=mid(band,i+8)-az;
            double l=dx*dx+dz*dz;
            if (l<1e-10) continue;
            double t=Math.max(0, Math.min(1,((px-ax)*dx+(pz-az)*dz)/l));
            double qx=ax+dx*t,qz=az+dz*t;
            double dist=(px-qx)*(px-qx)+(pz-qz)*(pz-qz);
            if (dist<best) { best=dist; x=qx; z=qz; at=i; }
        }
        if (at<0) return null;
        double distance=Math.sqrt(best);
        if (!checking) {
            double dx=mid(band,at+6)-mid(band,at),dz=mid(band,at+8)-mid(band,at+2);
            double l=Math.hypot(dx,dz);
            return new Station(x,z,dx/l,dz/l,distance);
        }
        // Follow the actual material by arc length in both directions. Do not
        // take a chord through a bend or continue sampling beyond either end.
        double[] samples=new double[12];
        for (double radius : new double[]{.0375,.030,.022,.016}) {
            double step=radius*.40;
            if (!sample(band,at,-6,x,z,radius,samples,0) ||
                !sample(band,at+6,6,x,z,radius,samples,6)) continue;
            // Derive the tangent from the outer two sampled rows. The
            // extra 20% on each end only validates the surrounding support.
            double dx=samples[8]-samples[2], dz=samples[9]-samples[3];
            double l=Math.hypot(dx,dz);
            if (l<3.4*step) continue;
            dx/=l; dz/=l;
            boolean supported=true;
            for (int i=0;i<12;i+=2) {
                double a=samples[i]-x,b=samples[i+1]-z;
                double along=(i<6 ? -1 : 1)*(i%6==4 ? radius : (1+(i%6)/2)*step);
                if (Math.abs(dx*b-dz*a)>.003 || (dx*a+dz*b)/along<.70) {
                    supported=false;
                    break;
                }
            }
            if (supported) return new Station(x,z,dx,dz,distance,step);
        }
        return null;
    }

    private static boolean sample(FloatBuffer band,int i,int stride,double x,double z,
                                  double radius,double[] out,int index) {
        int k=0;
        double length=0;
        for (;i>=0 && i+5<band.limit();i+=stride) {
            double a=mid(band,i),b=mid(band,i+2);
            double segment=Math.hypot(a-x,b-z);
            if (segment<1e-7) continue;
            while (k<3) {
                double target=radius*(k==2 ? 1 : .4*(k+1));
                if (length+segment<target) break;
                double t=(target-length)/segment;
                out[index++]=x+(a-x)*t;
                out[index++]=z+(b-z)*t;
                k++;
            }
            if (k==3) return true;
            x=a; z=b; length+=segment;
        }
        return false;
    }
}
