package app.retwin.field;

import java.nio.FloatBuffer;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** A plan-space floor patch and observed wall spans for the printed sheet.
 * A floor polygon describes the visible surface, never a chain of walls. */
final class RoomDrawing {
    private RoomDrawing() {}

    // The plan-to-anchor transform already includes the plan center offset.
    // The camera's world transform would apply the anchor a second time.
    private static JSONArray point(float[] placement, double x, double z) throws JSONException {
        double dx=x-placement[12], dz=z-placement[14];
        double u=placement[0]*dx+placement[2]*dz;
        double v=placement[0]*dz-placement[2]*dx;
        if (!(Math.abs(u)<=1000 && Math.abs(v)<=1000)) return null;
        return new JSONArray().put(u).put(v);
    }

    private static JSONArray polygon(FloatBuffer p, float[] placement) throws JSONException {
        if (p.remaining()<6 || p.remaining()>4096 || (p.remaining()&1)!=0) return null;
        JSONArray points=new JSONArray();
        double area=0;
        for (int i=p.position(),j=p.limit()-2;i<p.limit();j=i,i+=2) {
            double x=p.get(i), z=p.get(i+1);
            JSONArray q=point(placement,x,z);
            if (q==null) return null;
            points.put(q);
            area+=p.get(j)*z-p.get(j+1)*x;
        }
        return Math.abs(area)>=1e-6 ? points : null;
    }

    static JSONObject capture(FloatBuffer perimeter, Iterable<SpatialLayout.Wall> observed,
                              float[] placement) throws JSONException {
        if (!Alignment.upright(placement)) return null;
        JSONArray floors=new JSONArray(), walls=new JSONArray();
        JSONArray floor=polygon(perimeter,placement);
        if (floor!=null) floors.put(floor);
        for (SpatialLayout.Wall w:observed) {
            if (!w.reliable) continue;
            double dx=w.nz*w.half, dz=-w.nx*w.half;
            JSONArray a=point(placement,w.x-dx,w.z-dz), b=point(placement,w.x+dx,w.z+dz);
            if (a!=null && b!=null) walls.put(new JSONArray().put(a).put(b));
            if (walls.length()==192) break;
        }
        // ARCore tracks one supporting floor here, for at most 2048 + 384 points.
        if (floors.length()==0 && walls.length()==0) return null;
        return new JSONObject().put("floors",floors).put("walls",walls);
    }
}
