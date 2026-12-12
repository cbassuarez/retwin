package app.retwin.field;

import android.opengl.Matrix;
import com.google.ar.core.Anchor;
import com.google.ar.core.Camera;
import com.google.ar.core.Plane;
import com.google.ar.core.Pose;
import com.google.ar.core.TrackingState;
import java.nio.FloatBuffer;
import static android.opengl.GLES20.*;

/**
 * A view of ARCore's current convex floor polygon. The grid follows its own
 * floor anchor, never the plan transform, a moving plane center or screen UVs.
 * It is visual feedback only. It cannot provide support or unlock placement.
 */
final class FloorGrid {
    static final float STEP = .25f;
    private final float[] projection=new float[16], view=new float[16], vp=new float[16],
        model=new float[16], transform=new float[16], local=new float[16];
    private final int shader;
    private FloatBuffer boundary=FieldPlan.floats(128);
    private Plane tracked;
    private Anchor fixed;
    private long began;

    FloorGrid() {
        int program;
        try {
            program=FieldCanvas.program("""
                attribute vec2 pos;
                uniform mat4 transform;
                varying highp vec2 floorXZ;
                void main(){
                    floorXZ=pos;
                    gl_Position=transform*vec4(pos.x,0.,pos.y,1.);
                }
                ""","""
                #ifdef GL_OES_standard_derivatives
                #extension GL_OES_standard_derivatives : enable
                #endif
                precision highp float;
                varying highp vec2 floorXZ;
                uniform float stepSize;
                uniform float wave;
                const vec3 blueprint=vec3(0.,89.,189.)/255.;
                const vec3 paper=vec3(248.,247.,241.)/255.;
                const vec3 citron=vec3(190.,242.,26.)/255.;
                // Half-widths in screen pixels. Fade subpixel divisions at grazing angles.
                float ruling(vec2 p,vec2 pixel,float stepM,float width){
                    vec2 d=abs(fract(p/stepM+.5)-.5)*stepM/pixel;
                    vec2 coverage=(1.-smoothstep(vec2(width-.5),vec2(width+.5),d))*
                        (1.-smoothstep(vec2(.045),vec2(.14),pixel/stepM));
                    return max(coverage.x,coverage.y);
                }
                void main(){
                    vec2 p=floorXZ;
                    #ifdef GL_OES_standard_derivatives
                    vec2 pixel=max(fwidth(p),vec2(.0001));
                    #else
                    vec2 pixel=vec2(.0016/max(.05,gl_FragCoord.w));
                    #endif
                    float fine=ruling(p,pixel,stepSize,.62);
                    float major=ruling(p,pixel,stepSize*4.,1.12);
                    vec2 middle=abs(fract(p)-.5);
                    float crosshair=(1.-smoothstep(.032,.043,max(middle.x,middle.y)))*
                        ruling(p-.5,pixel,1.,1.17);
                    float r=length(p);
                    float front=1.-smoothstep(.01,.07,abs(r-wave));
                    float visible=1.-smoothstep(wave-.16,wave+.03,r);
                    float ink=max(.28*fine,.56*major);
                    float accent=max(.84*crosshair,.7*front*max(major,fine));
                    vec3 c=mix(mix(blueprint,paper,ink*1.56),citron,accent);
                    float opacity=(.16+max(ink,accent))*visible*(1.-smoothstep(3.8,6.,1./gl_FragCoord.w));
                    gl_FragColor=vec4(c,opacity);
                }
                """);
        } catch (IllegalStateException unsupported) {
            // Optional decoration must never prevent the core camera from starting.
            program=0;
        }
        shader=program;
    }

    void clear() {
        if (fixed!=null) fixed.detach();
        fixed=null;
        tracked=null;
    }

    static boolean visible(SpatialGuide.Stage stage) {
        return stage==SpatialGuide.Stage.FIND || stage==SpatialGuide.Stage.PLACE;
    }

    static float reveal(long elapsed,boolean animate) {
        return animate ? Math.min(12f,.06f+.007f*Math.max(0,elapsed)) : 12f;
    }

    // ARCore supplies a convex polygon in the plane's latest local frame.
    // Apply its rigid transform to the fixed grid frame before clipping.
    static boolean patch(FloatBuffer polygon, float[] m, FloatBuffer output) {
        output.clear();
        int n=polygon.remaining();
        if (n<6 || (n&1)!=0 || n>output.capacity()) return false;
        for (int i=polygon.position();i<polygon.limit();i+=2) {
            float x=polygon.get(i), z=polygon.get(i+1);
            float u=m[0]*x+m[8]*z+m[12], v=m[2]*x+m[10]*z+m[14];
            if (!Float.isFinite(u) || !Float.isFinite(v)) return false;
            output.put(u).put(v);
        }
        output.flip();
        return true;
    }

    // Hand off the very anchor used to draw the grid. A second independent
    // anchor would drift away from the displayed intersections as the map refines.
    Anchor acquire(Plane plane,Pose aim) {
        if (fixed!=null && plane.equals(tracked) && fixed.getTrackingState()==TrackingState.TRACKING &&
            plane.isPoseInPolygon(fixed.getPose()) &&
            Math.abs(plane.getCenterPose().ty()-fixed.getPose().ty())<=.02 &&
            Math.hypot(aim.tx()-fixed.getPose().tx(),aim.tz()-fixed.getPose().tz())<4.2) {
            Anchor anchor=fixed;
            fixed=null;
            return anchor;
        }
        clear();
        return plane.createAnchor(aim);
    }

    void draw(Camera camera, Plane plane, Pose seed, boolean acquired, long now, boolean animate) {
        if (shader==0) return;
        if (plane==null || plane.getTrackingState()!=TrackingState.TRACKING ||
                plane.getType()!=Plane.Type.HORIZONTAL_UPWARD_FACING) { clear(); return; }
        if (fixed!=null && (!plane.equals(tracked) || fixed.getTrackingState()!=TrackingState.TRACKING ||
                Math.abs(plane.getCenterPose().ty()-fixed.getPose().ty())>.02f)) clear();
        if (!acquired && fixed==null) {
            try { fixed=plane.createAnchor(seed); }
            catch (com.google.ar.core.exceptions.ResourceExhaustedException |
                   com.google.ar.core.exceptions.NotTrackingException unavailable) { return; }
            tracked=plane;
            began=now;
        }
        if (!acquired && fixed.getTrackingState()!=TrackingState.TRACKING) return;
        Pose pose=acquired ? seed : fixed.getPose();
        pose.inverse().compose(plane.getCenterPose()).toMatrix(local,0);
        FloatBuffer polygon=plane.getPolygon();
        if (polygon.remaining()>boundary.capacity()) boundary=FieldPlan.floats(polygon.remaining());
        if (!patch(polygon,local,boundary)) return;
        camera.getProjectionMatrix(projection,0,.03f,100f);
        camera.getViewMatrix(view,0);
        pose.toMatrix(model,0);
        Matrix.multiplyMM(vp,0,projection,0,view,0);
        Matrix.multiplyMM(transform,0,vp,0,model,0);
        glEnable(GL_BLEND);
        glBlendFunc(GL_SRC_ALPHA,GL_ONE_MINUS_SRC_ALPHA);
        glUseProgram(shader);
        glUniformMatrix4fv(glGetUniformLocation(shader,"transform"),1,false,transform,0);
        glUniform1f(glGetUniformLocation(shader,"stepSize"),STEP);
        glUniform1f(glGetUniformLocation(shader,"wave"),reveal(now-began,animate));
        glEnableVertexAttribArray(0);
        glVertexAttribPointer(0,2,GL_FLOAT,false,0,boundary);
        glDrawArrays(GL_TRIANGLE_FAN,0,boundary.limit()/2);
        glDisable(GL_BLEND);
    }

    Plane plane() { return tracked; }
}
