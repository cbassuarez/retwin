package app.retwin.field;

import android.media.Image;
import com.google.ar.core.*;
import com.google.ar.core.exceptions.NotYetAvailableException;
import com.google.ar.core.exceptions.ResourceExhaustedException;
import org.json.JSONException;
import org.json.JSONObject;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.HashMap;
import java.util.Map;

/** All image reads occur on the GL thread and are released in the same frame. */
final class RoomSensing {
    final List<SpatialLayout.Wall> walls = new ArrayList<>();
    final FloorFootprint.Patch floor=new FloorFootprint.Patch();
    private final float[] matrix=new float[16];
    private FloatBuffer perimeter=FloatBuffer.allocate(128);
    private final Map<Plane,SpatialLayout.Wall> planes=new HashMap<>();
    private final Map<Integer,SpatialLayout.Wall> occupied=new HashMap<>();
    private final Map<Integer,Integer> counts=new HashMap<>();
    private long lastScan,lastDepth;
    private boolean saturated;

    void reset() {
        perimeter.limit(0);
        floor.update(perimeter);
        walls.clear();
        planes.clear();
        occupied.clear();
        lastScan=lastDepth=0;
        saturated=false;
    }

    boolean saturated() { return saturated; }

    JSONObject drawing(float[] placement) throws JSONException {
        // A paused plane may still be a safety blocker. Do not print a stale
        // edge, a tabletop or a raw depth sample as a measured room wall.
        List<SpatialLayout.Wall> tracked = new ArrayList<>();
        for (Map.Entry<Plane,SpatialLayout.Wall> entry:planes.entrySet()) {
            Plane plane=entry.getKey();
            if (plane.getTrackingState()==TrackingState.TRACKING && plane.getSubsumedBy()==null &&
                    plane.getType()==Plane.Type.VERTICAL && entry.getValue().reliable)
                tracked.add(entry.getValue());
        }
        return RoomDrawing.capture(perimeter,tracked,placement);
    }

    void updateFloor(FloatBuffer polygon, float[] toAnchor) {
        if (perimeter.capacity()<polygon.remaining()) perimeter=FloatBuffer.allocate(polygon.remaining());
        if (!FloorGrid.patch(polygon,toAnchor,perimeter)) perimeter.limit(0);
        floor.update(perimeter);
    }

    void scan(Session session, Pose inverse, Plane ground, Frame frame, long now, boolean depth) {
        inverse.compose(ground.getCenterPose()).toMatrix(matrix,0);
        updateFloor(ground.getPolygon(),matrix);
        if (lastScan==0 || now-lastScan>=220) {
            lastScan=now;
            planes.entrySet().removeIf(e->e.getKey().getTrackingState()==TrackingState.STOPPED ||
                e.getKey().getSubsumedBy()!=null);
            for (Plane p:session.getAllTrackables(Plane.class)) {
                if (p.getSubsumedBy()!=null || p.getTrackingState()!=TrackingState.TRACKING) continue;
                Pose wall=inverse.compose(p.getCenterPose());
                // Tables and raised horizontal obstacles matter on phones without depth.
                if (p.getType()==Plane.Type.HORIZONTAL_UPWARD_FACING && !p.equals(ground)) {
                    if (wall.ty()>=.12 && wall.ty()<1.7 && p.getExtentX()>.12 && p.getExtentZ()>.12) {
                        float[] normal=wall.getZAxis();
                        planes.put(p,new SpatialLayout.Wall(wall.tx(),wall.tz(),normal[0],normal[2],
                            .5*p.getExtentX(),false,.5*p.getExtentZ()+.02));
                    } else planes.remove(p);
                    continue;
                }
                if (p.getType()!=Plane.Type.VERTICAL) continue;
                float[] n=wall.getYAxis();
                if (Math.abs(n[1])>.05) continue;
                FloatBuffer polygon=p.getPolygon();
                double lo=Double.POSITIVE_INFINITY,hi=Double.NEGATIVE_INFINITY;
                double minY=Double.POSITIVE_INFINITY, maxY=Double.NEGATIVE_INFINITY;
                for (int k=0;k+1<polygon.limit();k+=2) {
                    float[] q=wall.transformPoint(new float[]{polygon.get(k),0,polygon.get(k+1)});
                    double d=q[0]*n[2]-q[2]*n[0];
                    lo=Math.min(lo,d); hi=Math.max(hi,d);
                    minY=Math.min(minY,q[1]); maxY=Math.max(maxY,q[1]);
                }
                if (hi-lo<.18 || minY>1.5 || maxY<.18) continue;
                double shift=(lo+hi)*.5-(wall.tx()*n[2]-wall.tz()*n[0]);
                double x=wall.tx()+shift*n[2],z=wall.tz()-shift*n[0];
                SpatialLayout.Wall next=new SpatialLayout.Wall(x,z,n[0],n[2],(hi-lo)*.5);
                boolean stable=next.sameFace(planes.get(p)) && maxY-minY>=.45 && minY<.85;
                planes.put(p,new SpatialLayout.Wall(x,z,n[0],n[2],next.half,stable,.018));
            }
            walls.clear();
            for (Map.Entry<Plane,SpatialLayout.Wall> entry:planes.entrySet()) {
                SpatialLayout.Wall w=entry.getValue();
                // Retain an observed blocker if temporarily paused, but revoke its snap.
                walls.add(entry.getKey().getTrackingState()==TrackingState.TRACKING ? w :
                    new SpatialLayout.Wall(w.x,w.z,w.nx,w.nz,w.half,false,w.pad));
            }
            // A plane can become available after depth. Let the actual
            // vertical boundary replace the coarser adjacent depth cells.
            occupied.values().removeIf(hit->{
                for (SpatialLayout.Wall w:planes.values())
                    if (w.reliable && Math.abs(w.distance(hit.x,hit.z))<.07 &&
                            Math.abs(w.along(hit.x,hit.z))<=w.half) return true;
                return false;
            });
            walls.addAll(occupied.values());
        }
        if (!depth || now-lastDepth<120) return;
        // Raw depth may be sparse. Missing data never indicates free space.
        try (Image raw=frame.acquireRawDepthImage16Bits();
             Image conf=frame.acquireRawDepthConfidenceImage()) {
            if (raw.getTimestamp()!=frame.getTimestamp() || conf.getTimestamp()!=raw.getTimestamp() ||
                raw.getWidth()!=conf.getWidth() || raw.getHeight()!=conf.getHeight()) return;
            Camera camera=frame.getCamera();
            CameraIntrinsics info=camera.getTextureIntrinsics();
            float[] f=info.getFocalLength(),pp=info.getPrincipalPoint();
            int[] dims=info.getImageDimensions();
            int w=raw.getWidth(), h=raw.getHeight();
            Image.Plane depthPlane=raw.getPlanes()[0], confidence=conf.getPlanes()[0];
            ByteBuffer d=depthPlane.getBuffer().order(ByteOrder.LITTLE_ENDIAN), c=confidence.getBuffer();
            Pose local=inverse.compose(camera.getPose());
            counts.clear();
            float[] point=new float[3], q=new float[3];
            for (int y=0;y<h;y+=3) for (int x=0;x<w;x+=3) {
                if ((c.get(y*confidence.getRowStride()+x*confidence.getPixelStride())&255)<160) continue;
                float dist=(d.getShort(y*depthPlane.getRowStride()+x*depthPlane.getPixelStride())&65535)*.001f;
                if (dist<.35f || dist>4.5f) continue;
                point[0]=((x+.5f)*dims[0]/w-pp[0])*dist/f[0];
                point[1]=-((y+.5f)*dims[1]/h-pp[1])*dist/f[1];
                point[2]=-dist;
                local.transformPoint(point,0,q,0);
                if (q[1]<.12 || q[1]>1.7) continue;
                // Five independent samples in a 10 cm cell identify a possible
                // obstacle. Preserve it until the next scan/reset. Looking away
                // is not evidence that an occupied patch has become clear.
                int ix=(int)Math.floor(q[0]*10),iz=(int)Math.floor(q[2]*10);
                int cell=(ix<<16) ^ (iz&65535);
                if (occupied.containsKey(cell) || counts.merge(cell,1,Integer::sum)!=5) continue;
                boolean plane=false;
                for (SpatialLayout.Wall edge:planes.values()) {
                    if (Math.abs(edge.distance(q[0],q[2]))<.075 &&
                            Math.abs(edge.along(q[0],q[2]))<=edge.half+.05) {plane=true; break;}
                }
                if (plane) continue;
                if (occupied.size()>=512) { saturated=true; return; }
                SpatialLayout.Wall hit=new SpatialLayout.Wall((ix+.5)*.1,(iz+.5)*.1,1,0,.05,false,.07);
                occupied.put(cell,hit);
                walls.add(hit);
            }
            lastDepth=now;

        } catch (NotYetAvailableException | ResourceExhaustedException | IllegalStateException ignored) {
            // Sparse and temporarily unavailable depth leave plane guidance intact.
        }
    }

    static double readTape(Frame frame, float[] world, SpatialLayout.Station spot, double width, TapeSight.Channel channel) {
        try (Image image=frame.acquireCameraImage()) {
            if (image.getTimestamp()!=frame.getTimestamp()) return Double.NaN;
            Camera camera=frame.getCamera();
            CameraIntrinsics lens=camera.getImageIntrinsics();
            float[] f=lens.getFocalLength(), pp=lens.getPrincipalPoint();
            int[] dims=lens.getImageDimensions();
            if (dims[0]!=image.getWidth() || dims[1]!=image.getHeight()) return Double.NaN;
            float[] view=new float[16],m=new float[16];
            camera.getPose().inverse().toMatrix(view,0);
            android.opengl.Matrix.multiplyMM(m,0,view,0,world,0);
            double depth=-(m[2]*spot.x+m[10]*spot.z+m[14]);
            // Reject glancing angles and undersampled strips.
            double incidence=Math.abs((m[4]*m[12]+m[5]*m[13]+m[6]*m[14])/depth);
            if (!(depth>.20 && depth<3 && incidence>.5)) return Double.NaN;
            double pixel=depth/(Math.min(f[0],f[1])*Math.min(1,incidence));
            Image.Plane[] planes=image.getPlanes();
            if (planes.length!=3) return Double.NaN;
            Image.Plane plane=planes[0];
            int row=plane.getRowStride(), step=plane.getPixelStride();
            ByteBuffer y=plane.getBuffer(), cb=planes[1].getBuffer(), cr=planes[2].getBuffer();
            int chromaRow=planes[1].getRowStride(), chromaStep=planes[1].getPixelStride();
            return TapeSight.offset(spot,width,pixel,(x,z)->{
                double dist=-(m[2]*x+m[10]*z+m[14]);
                int u=(int)Math.round(pp[0]+f[0]*(m[0]*x+m[8]*z+m[12])/dist);
                int v=(int)Math.round(pp[1]-f[1]*(m[1]*x+m[9]*z+m[13])/dist);
                if (dist<=.1 || u<0 || u>=dims[0] || v<0 || v>=dims[1]) return -1;
                int i=(v/2)*chromaRow+(u/2)*chromaStep;
                return channel.sample(y.get(v*row+u*step)&255,cb.get(i)&255,cr.get(i)&255);
            },channel.color);
        } catch (NotYetAvailableException | ResourceExhaustedException | IllegalStateException ignored) {
            return Double.NaN;
        }
    }
}
