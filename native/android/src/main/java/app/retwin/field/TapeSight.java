package app.retwin.field;

import java.util.Arrays;

/** Observations from the camera only. These never enter Alignment, its
 * independent mark trace or its exported report. All lengths are metres. */
final class TapeSight {
    interface Luma {
        /** Return -1 outside the image, otherwise a luma or colour signal. */
        int read(double x, double z);
    }

    // A coloured roll can have the same brightness as concrete. Use the
    // planned hue in the camera's U,V plane when there is enough chroma.
    // White, grey and black use the unmodified luma signal.
    static final class Channel {
        private final double u, v;
        final boolean color;
        Channel(float[] rgb) {
            double r=rgb[0], g=rgb[1], b=rgb[2];
            double du=-.169*r-.331*g+.5*b, dv=.5*r-.419*g-.081*b;
            double length=Math.hypot(du,dv);
            color=length*255>=20;
            u=color ? du/length : 0;
            v=color ? dv/length : 0;
        }
        int sample(int y,int cb,int cr) {
            if (!color) return y;
            return Math.min(255,Math.max(0,(int)Math.round(128+1.5*((cb-128)*u+(cr-128)*v))));
        }
    }

    // Find a pair of opposing edges at the expected separation on five
    // parallel cross-sections. Refuse weak, partial or competing pairs.
    static double offset(SpatialLayout.Station at, double width, double pixel, Luma image) {
        return offset(at,width,pixel,image,false);
    }

    static double offset(SpatialLayout.Station at,double width,double pixel,Luma image,boolean color) {
        if (at==null || !(pixel>0 && pixel<=.005 && at.step>=2*pixel && width>=10*pixel && width<=.15)) return Double.NaN;
        double step=Math.max(pixel,.00075), extent=.06+width/2+step*4;
        int n=(int)Math.ceil(extent/step);
        int[] profile=new int[n*2+1];
        double[] hits=new double[5];
        int found=0, sign=0;
        for (int row=-2; row<=2; row++) {
            double x=at.x+row*at.step*at.dx,z=at.z+row*at.step*at.dz;
            for (int k=-n;k<=n;k++) {
                int sample=image.read(x-at.dz*k*step,z+at.dx*k*step);
                if (sample<0) return Double.NaN;
                profile[k+n]=sample;
            }
            double best=0, other=0, hit=0;
            int polarity=0,left=0;
            int span=(int)Math.round(width/step), edge=Math.max(2,(int)Math.round(pixel*1.5/step));
            for (int i=edge+1;i+span+edge+1<profile.length;i++) {
                int j=i+span;
                int a=profile[i+edge]-profile[i-edge];
                int b=profile[j-edge]-profile[j+edge];
                if (a*b<=0) continue;
                int contrast=Math.min(Math.abs(a),Math.abs(b));
                if (contrast<25) continue;
                int mid=profile[(i+j)/2];
                if (color && (mid<146 || a<0)) continue;
                if ((mid-profile[i-edge])*Integer.signum(a)<contrast*.55 ||
                    (mid-profile[j+edge])*Integer.signum(a)<contrast*.55) continue;
                double score=contrast+.2*Math.max(Math.abs(a),Math.abs(b))-
                    .4*(Math.abs(profile[i+edge]-mid)+Math.abs(profile[j-edge]-mid));
                double offset=((i+j)*.5-n)*step;
                if (score>best) {
                    if (Math.abs(offset-hit)>edge*step*2) other=best;
                    best=score;
                    hit=offset;
                    left=i;
                    polarity=Integer.signum(a);
                } else if (Math.abs(offset-hit)>edge*step*2) other=Math.max(other,score);
            }
            if (best<27 || other>.76*best || Math.abs(hit)>.05) continue;
            // A perfectly sharp step gives equal contrast for several
            // candidate windows. Locate the centre of each signed gradient,
            // instead of favouring the first window along the scan.
            double first=transition(profile,left,edge,polarity);
            double second=transition(profile,left+span,edge,-polarity);
            if (Math.abs((second-first)*step-width)>Math.max(.12*width,1.75*step)) continue;
            hit=((first+second)*.5-n)*step;
            if (sign!=0 && sign!=polarity) return Double.NaN;
            sign=polarity;
            hits[found++]=hit;
        }
        if (found<4) return Double.NaN;
        Arrays.sort(hits,0,found);
        if (hits[found-1]-hits[0]>Math.max(.005,2.5*step)) return Double.NaN;
        return (hits[(found-1)/2]+hits[found/2])*.5;
    }

    private static double transition(int[] p,int i,int edge,int polarity) {
        double weighted=0, weight=0;
        for (int j=i-edge;j<i+edge;j++) {
            int g=Math.max(0,polarity*(p[j+1]-p[j]));
            weighted+=(j+.5)*g;
            weight+=g;
        }
        return weight==0 ? i : weighted/weight;
    }

    private SpatialLayout.Station station;
    private long start, latest;
    private double eyeX, eyeZ, estimate;
    private int views;
    private boolean changedView;

    void clear() {
        station=null;
        start=latest=0;
        views=0;
        changedView=false;
    }

    boolean seen() { return station!=null; }

    // The normal belongs to one local strip. Do not blend across corners,
    // unrelated strips, a stale viewpoint or opposite edge directions.
    double observe(SpatialLayout.Station here, double value, long now, double x, double z) {
        if (here==null || !Double.isFinite(value)) { clear(); return Double.NaN; }
        if (station!=null && now==latest) return Double.NaN;
        if (station==null || now<latest || now-latest>350 || now-start>2500 ||
            Math.hypot(here.x-station.x, here.z-station.z)>.085 ||
            here.dx*station.dx+here.dz*station.dz<.98 || Math.abs(value-estimate)>.005) {
            clear();
            station=here;
            eyeX=x; eyeZ=z;
            start=latest=now;
            views=1;
            estimate=value;
            return Double.NaN;
        }
        if (now-latest>=65) {
            latest=now;
            estimate+=(value-estimate)/(++views);
            if (Math.hypot(x-eyeX,z-eyeZ)>=.075) changedView=true;
        }
        return changedView && views>=3 ? estimate : Double.NaN;
    }
}
