package app.retwin.field;

import android.opengl.GLES11Ext;
import android.opengl.Matrix;
import com.google.ar.core.Camera;
import com.google.ar.core.Coordinates2d;
import com.google.ar.core.Frame;
import com.google.ar.core.Pose;
import java.nio.FloatBuffer;
import static android.opengl.GLES20.*;

/** Render the image and guides with projection and orientation from the same ARCore frame. */
final class FieldCanvas {
    private final FloatBuffer quad = FieldPlan.floats(8);
    private final FloatBuffer uv = FieldPlan.floats(8);
    private final FloatBuffer origin = FieldPlan.floats(12), arrow = FieldPlan.floats(18);
    private final float[] projection = new float[16], view = new float[16], anchor = new float[16],
        vp = new float[16], cross = new float[16], world = new float[16], mvp = new float[16];
    private final int background, pen, tape, previewEdge;
    private SpatialGuide.Stage previousStage;
    private long lockTime;
    final int texture;

    FieldCanvas() {
        quad.put(new float[]{-1,-1, 1,-1, -1,1, 1,1}).rewind();
        origin.put(new float[]{-.08f,0,0, .08f,0,0, 0,0,-.08f, 0,0,.08f}).rewind();
        int[] ids = new int[1];
        glGenTextures(1, ids, 0);
        texture = ids[0];
        int ext = GLES11Ext.GL_TEXTURE_EXTERNAL_OES;
        glBindTexture(ext, texture);
        glTexParameteri(ext, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(ext, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(ext, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(ext, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        background = program("attribute vec2 pos; attribute vec2 tex; varying vec2 uv;" +
                "void main(){uv=tex;gl_Position=vec4(pos,0.,1.);}",
            "#extension GL_OES_EGL_image_external : require\nprecision mediump float;" +
                "uniform samplerExternalOES image; varying vec2 uv; void main(){gl_FragColor=texture2D(image,uv);}");
        // World-space grain stays attached to the tape as the camera moves.
        tape = program("attribute vec3 pos; uniform mat4 transform; varying highp vec2 floorXZ;" +
            "void main(){floorXZ=pos.xz; gl_Position=transform*vec4(pos,1.);}",
            "precision highp float; uniform vec4 color; varying highp vec2 floorXZ;" +
            "void main(){vec2 p=floor(floorXZ*550.); float weave=fract(sin(dot(p,vec2(12.9898,78.233)))*19341.1);" +
            "gl_FragColor=vec4(color.rgb*(.96+.08*weave),color.a);}");
        previewEdge = program("attribute vec3 pos; attribute float tex; uniform mat4 transform; varying highp float distanceAlong;" +
            "void main(){distanceAlong=tex; gl_Position=transform*vec4(pos,1.);}",
            "precision highp float; varying highp float distanceAlong; uniform vec4 color;" +
            "void main(){if(fract(distanceAlong/.09)>.64)discard; gl_FragColor=color;}");
        pen = program("attribute vec3 pos; uniform mat4 transform; void main(){gl_Position=transform*vec4(pos,1.);gl_PointSize=13.;}",
            "precision mediump float;uniform vec4 color;void main(){gl_FragColor=color;}");
    }

    void camera(Frame frame) {
        frame.transformCoordinates2d(Coordinates2d.OPENGL_NORMALIZED_DEVICE_COORDINATES, quad,
            Coordinates2d.TEXTURE_NORMALIZED, uv);
        glUseProgram(background);
        glActiveTexture(GL_TEXTURE0);
        glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texture);
        glUniform1i(glGetUniformLocation(background, "image"), 0);
        attribute(0, 2, quad);
        attribute(1, 2, uv);
        glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
        glDisableVertexAttribArray(1);
    }

    void overlay(Camera camera, Pose pose, float[] placement, FieldPlan plan, boolean confirmed, boolean centred, float[] preview, boolean showCross, SpatialGuide spatial) {
        camera.getProjectionMatrix(projection, 0, .03f, 100f);
        camera.getViewMatrix(view, 0);
        pose.toMatrix(anchor, 0);
        Matrix.multiplyMM(vp, 0, projection, 0, view, 0);
        if (placement == null) System.arraycopy(anchor, 0, world, 0, 16);
        else Matrix.multiplyMM(world, 0, anchor, 0, placement, 0);
        Matrix.multiplyMM(mvp, 0, vp, 0, world, 0);
        if (spatial != null && placement != null) {
            Matrix.multiplyMM(cross, 0, vp, 0, anchor, 0);
            if (spatial.showFootprint()) footprint(plan,spatial);
            return;
        }
        glUseProgram(pen);
        int transform = glGetUniformLocation(pen, "transform");
        if (centred) Matrix.multiplyMM(cross, 0, vp, 0, anchor, 0);
        glUniformMatrix4fv(transform, 1, false, mvp, 0);
        int color = glGetUniformLocation(pen, "color");
        if (placement != null) {
            glEnable(GL_BLEND);
            glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
            if (!confirmed) glUniform4f(color, 1f,.66f,.08f,.58f);
            for (int i=0; i<plan.bands.size(); i++) {
                FloatBuffer band = plan.bands.get(i);
                if (confirmed) {
                    float[] ink = plan.colors.get(i);
                    glUniform4f(color, ink[0], ink[1], ink[2], .58f);
                }
                attribute(0, 3, band);
                glDrawArrays(GL_TRIANGLE_STRIP, 0, band.limit()/3);
            }
            glDisable(GL_BLEND);
        }
        // Live floor direction preview while the operator moves the target.
        if (preview != null) {
            float x = preview[0], z = preview[2], d = (float)Math.hypot(x,z);
            float dx = x/d, dz = z/d;
            arrow.rewind();
            arrow.put(0).put(0).put(0).put(x).put(0).put(z);
            for (float side : new float[]{-.06f, .06f}) {
                arrow.put(x).put(0).put(z);
                arrow.put(x - .14f*dx - side*dz).put(0).put(z - .14f*dz + side*dx);
            }
        }
        for (int pass = 0; pass < 2; pass++) {
            glLineWidth(pass == 0 ? 8f : 4f);
            if (pass == 0) glUniform4f(color, .06f, .09f, .13f, 1);
            else if (confirmed) glUniform4f(color, .49f, .8f, 1f, 1);
            else glUniform4f(color, 1f, .77f, .3f, 1);
            if (showCross) {
                if (centred) glUniformMatrix4fv(transform, 1, false, cross, 0);
                attribute(0, 3, origin);
                glDrawArrays(GL_LINES, 0, 4);
                if (centred) glUniformMatrix4fv(transform, 1, false, mvp, 0);
            }
            if (preview != null) {
                if (pass == 1) glUniform4f(color, .49f, .8f, 1f, 1);
                attribute(0, 3, arrow);
                glDrawArrays(GL_LINES, 0, 6);
            }
            if (placement != null) for (FloatBuffer guide : plan.guides) {
                attribute(0, 3, guide);
                glDrawArrays(GL_LINE_STRIP, 0, guide.limit()/3);
            }
        }
        if (placement != null) {
            glUniform4f(color, 1f, .69f, .12f, 1f);
            for (FloatBuffer diamond : plan.diamonds) {
                attribute(0, 3, diamond);
                glDrawArrays(GL_TRIANGLE_STRIP, 0, diamond.limit()/3);
            }
        }
        if (confirmed) {
            glUniform4f(color, 1f,1f,1f,1f);
            for (int i = 0; i < plan.guides.size(); i++) if (plan.floors.get(i)) {
                FloatBuffer guide = plan.guides.get(i);
                attribute(0, 3, guide);
                glDrawArrays(GL_POINTS, 0, guide.limit()/3);
            }
        }
    }

    private void footprint(FieldPlan plan, SpatialGuide guide) {
        boolean placing=guide.stage==SpatialGuide.Stage.PLACE;
        boolean checking=guide.stage==SpatialGuide.Stage.CHECK;
        // Only opacity transitions. Tracking, support loss and the measured
        // pose always reflect the current frame, even on the first lock.
        long now=android.os.SystemClock.uptimeMillis();
        if (previousStage!=guide.stage) {
            lockTime=previousStage==SpatialGuide.Stage.PLACE && guide.stage==SpatialGuide.Stage.TAPE ? now : 0;
            previousStage=guide.stage;
        }
        float mix=guide.animate ? Math.min(1,(now-lockTime)/180f) : 1;
        glEnable(GL_BLEND);
        glBlendFunc(GL_SRC_ALPHA,GL_ONE_MINUS_SRC_ALPHA);
        glUseProgram(tape);
        glUniformMatrix4fv(glGetUniformLocation(tape,"transform"),1,false,mvp,0);
        int color=glGetUniformLocation(tape,"color");
        // Preserve the actual sided mitres generated by the shared plan engine.
        // While checking, leave the camera tape unobstructed.
        if (!checking) for (int i=0; i<plan.bands.size(); i++) if (plan.floors.get(i)) {
            FloatBuffer strip=plan.bands.get(i);
            float[] rgb=plan.colors.get(i);
            float alpha=placing ? .52f : .52f+mix*(i==guide.focus ? .35f : -.32f);
            glUniform4f(color,rgb[0],rgb[1],rgb[2],alpha);
            attribute(0,3,strip);
            glDrawArrays(GL_TRIANGLE_STRIP,0,strip.limit()/3);
        }
        int edge=placing ? previewEdge : pen;
        glUseProgram(edge);
        glUniformMatrix4fv(glGetUniformLocation(edge,"transform"),1,false,mvp,0);
        color=glGetUniformLocation(edge,"color");
        for (int i=0;i<plan.guides.size();i++) if (plan.floors.get(i)) {
            FloatBuffer path=plan.guides.get(i);
            boolean selected=i==guide.focus && !placing;
            glLineWidth(selected && !checking ? 4 : 2);
            if (placing) glUniform4f(color,.64f,.85f,1,.95f);
            else if (selected) glUniform4f(color,1,1,1,checking?.35f:.95f);
            else glUniform4f(color,.6f,.8f,1,.26f);
            if (placing) attribute(1,1,plan.lengths.get(i));
            attribute(0,3,path);
            glDrawArrays(GL_LINE_STRIP,0,path.limit()/3);
        }
        if (placing) glDisableVertexAttribArray(1);
        glDisable(GL_BLEND);
    }

    // Tip lies on the intended centre of the tape. The stem extends past
    // the detected centre for visibility and is deliberately not a ruler.
    void correction(SpatialLayout.Station spot, double offset) {
        float x=(float)spot.x,z=(float)spot.z;
        float dx=(float)(-spot.dz*Math.signum(offset)),dz=(float)(spot.dx*Math.signum(offset));
        arrow.rewind();
        arrow.put(x).put(0).put(z).put(x+.105f*dx).put(0).put(z+.105f*dz);
        for (float side : new float[]{-.022f,.022f}) {
            arrow.put(x).put(0).put(z).put(x+.04f*dx-side*dz).put(0).put(z+.04f*dz+side*dx);
        }
        glUseProgram(pen);
        glUniformMatrix4fv(glGetUniformLocation(pen,"transform"),1,false,mvp,0);
        int color=glGetUniformLocation(pen,"color");
        for (int pass=0;pass<2;pass++) {
            glLineWidth(pass==0?10:5);
            if (pass==0) glUniform4f(color,.08f,.06f,.03f,1);
            else glUniform4f(color,1,.66f,.10f,1);
            attribute(0,3,arrow);
            glDrawArrays(GL_LINES,0,6);
        }
    }

    String direction(FloatBuffer band) { return direction(mvp,band); }

    // The nearest part of a long run can be on screen even when every
    // vertex is outside it. Minimise the angular offset along each segment.
    static String direction(float[] m, FloatBuffer band) {
        double ax=0,ay=0,aw=0,best=Double.POSITIVE_INFINITY,dx=0,dy=0;
        for (int i=0;i<band.limit();i+=6) {
            double u=.5*(band.get(i)+band.get(i+3)),v=.5*(band.get(i+2)+band.get(i+5));
            double w=m[3]*u+m[11]*v+m[15];
            double x=m[0]*u+m[8]*v+m[12],y=(m[1]*u+m[9]*v+m[13]-.28*w)*1.6;
            if (i>0 && Math.max(w,aw)>.03) {
                double a=x-ax,b=y-ay,c=w-aw;
                double dot=ax*a+ay*b;
                double bottom=aw*(a*a+b*b)-c*dot;
                double t=bottom>0 ? Math.max(0,Math.min(1,(c*(ax*ax+ay*ay)-aw*dot)/bottom)) : 0;
                for (int j=0;j<3;j++) {
                    double f=j==2 ? t : j, distance=aw+f*c;
                    if (distance<=.03) continue;
                    double px=(ax+a*f)/distance, py=(ay+b*f)/distance;
                    if (Math.abs(px)<.85 && Math.abs(py)<.68) return "";
                    if (px*px+py*py<best) {
                        best=px*px+py*py;
                        dx=px; dy=py;
                    }
                }
            }
            ax=x; ay=y; aw=w;
        }
        if (!Double.isFinite(best)) return FieldText.TURN_AROUND.text();
        if (Math.abs(dx)>Math.abs(dy)) return dx<0 ? FieldText.LOOK_LEFT.text() : FieldText.LOOK_RIGHT.text();
        return dy<0 ? FieldText.LOOK_DOWN.text() : FieldText.RAISE_PHONE.text();
    }

    double[] aim(float u, float v) { return SpatialLayout.hit(mvp,u,v); }

    float[] worldPose() { return world.clone(); }

    // A queued tap must use the projection at touch-down. A later camera view
    // can put a completely different vertex under the same screen coordinate.
    static final class Projection {
        final int revision, width, height;
        final long at;
        private final float[] matrix,anchor;
        Projection(int revision, int width, int height, float[] mvp, long at) {
            this(revision,width,height,mvp,mvp,at);
        }

        Projection(int revision, int width, int height, float[] mvp, float[] floor, long at) {
            this.revision = revision;
            this.width = width;
            this.height = height;
            matrix = mvp.clone();
            anchor = floor.clone();
            this.at = at;
        }

        double[] hit(float x,float y,boolean floor) {
            return SpatialLayout.hit(floor ? anchor : matrix,2*x/width-1,1-2*y/height);
        }

        boolean accepts(int shown, long eventTime) {
            return revision == shown && eventTime >= at && eventTime - at <= 150;
        }
    }

    Projection projection(int revision, int width, int height, long at) {
        return new Projection(revision, width, height, mvp, cross, at);
    }

    static int[] nearest(FieldPlan plan, Projection frame, float[] tap, float radius) {
        int width = frame.width, height = frame.height;
        PointSelection selected = new PointSelection(radius);
        float[] point = new float[4], clip = new float[4];
        point[3] = 1;
        for (int i = 0; i < plan.guides.size(); i++) if (plan.floors.get(i)) {
            FloatBuffer guide = plan.guides.get(i);
            for (int j = 0; j < guide.limit(); j += 3) {
                for (int k = 0; k < 3; k++) point[k] = guide.get(j+k);
                // A closed path repeats its first vertex as the final point.
                if (j + 3 == guide.limit() && point[0] == guide.get(0) && point[2] == guide.get(2)) continue;
                Matrix.multiplyMV(clip, 0, frame.matrix, 0, point, 0);
                if (clip[3] <= 0 || Math.abs(clip[2]) > clip[3]) continue;
                float x = width * (1 + clip[0]/clip[3]) / 2;
                float y = height * (1 - clip[1]/clip[3]) / 2;
                if (x < 0 || x > width || y < 0 || y > height) continue;
                float distance = (float)Math.hypot(tap[0]-x, tap[1]-y);
                selected.consider(i, j/3, distance);
            }
        }
        return selected.result();
    }

    private static void attribute(int id, int count, FloatBuffer buffer) {
        buffer.rewind();
        glEnableVertexAttribArray(id);
        glVertexAttribPointer(id, count, GL_FLOAT, false, 0, buffer);
    }

    private static int shader(int type, String source) {
        int shader = glCreateShader(type);
        glShaderSource(shader, source);
        glCompileShader(shader);
        int[] ok = new int[1];
        glGetShaderiv(shader, GL_COMPILE_STATUS, ok, 0);
        if (ok[0] == 0) throw new IllegalStateException(glGetShaderInfoLog(shader));
        return shader;
    }

    static int program(String vertex, String fragment) {
        int program = glCreateProgram();
        glAttachShader(program, shader(GL_VERTEX_SHADER, vertex));
        glAttachShader(program, shader(GL_FRAGMENT_SHADER, fragment));
        glBindAttribLocation(program, 0, "pos");
        glBindAttribLocation(program, 1, "tex");
        glLinkProgram(program);
        int[] ok = new int[1];
        glGetProgramiv(program, GL_LINK_STATUS, ok, 0);
        if (ok[0] == 0) throw new IllegalStateException(glGetProgramInfoLog(program));
        return program;
    }
}
