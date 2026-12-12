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
    private final int background, pen;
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

    void overlay(Camera camera, Pose pose, float[] placement, FieldPlan plan, boolean confirmed, boolean centred, float[] preview, boolean showCross) {
        camera.getProjectionMatrix(projection, 0, .03f, 100f);
        camera.getViewMatrix(view, 0);
        pose.toMatrix(anchor, 0);
        Matrix.multiplyMM(vp, 0, projection, 0, view, 0);
        if (placement == null) System.arraycopy(anchor, 0, world, 0, 16);
        else Matrix.multiplyMM(world, 0, anchor, 0, placement, 0);
        Matrix.multiplyMM(mvp, 0, vp, 0, world, 0);
        glUseProgram(pen);
        int transform = glGetUniformLocation(pen, "transform");
        if (centred) Matrix.multiplyMM(cross, 0, vp, 0, anchor, 0);
        glUniformMatrix4fv(transform, 1, false, mvp, 0);
        int color = glGetUniformLocation(pen, "color");
        if (placement != null) {
            glEnable(GL_BLEND);
            glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
            if (confirmed) glUniform4f(color, .15f,.54f,1f,.58f);
            else glUniform4f(color, 1f,.66f,.08f,.58f);
            for (FloatBuffer band : plan.bands) {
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

    float[] worldPose() { return world.clone(); }

    // A queued tap must use the projection at touch-down. A later camera view
    // can put a completely different vertex under the same screen coordinate.
    static final class Projection {
        final int revision, width, height;
        final long at;
        private final float[] matrix;
        Projection(int revision, int width, int height, float[] mvp, long at) {
            this.revision = revision;
            this.width = width;
            this.height = height;
            matrix = mvp.clone();
            this.at = at;
        }

        boolean accepts(int shown, long eventTime) {
            return revision == shown && eventTime >= at && eventTime - at <= 150;
        }
    }

    Projection projection(int revision, int width, int height, long at) {
        return new Projection(revision, width, height, mvp, at);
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

    private static int program(String vertex, String fragment) {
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
