package app.retwin.field;

/** Adjacent corners often overlap in projection. A touch is not enough to
 * distinguish two guides whose hit distances differ by less than 4 dp. */
final class PointSelection {
    private final float radius;
    private float nearest = Float.POSITIVE_INFINITY, second = Float.POSITIVE_INFINITY;
    private int[] target;

    PointSelection(float radius) { this.radius = radius; }

    void consider(int guide, int vertex, float distance) {
        if (distance < nearest) {
            second = nearest;
            nearest = distance;
            target = new int[]{guide, vertex};
        } else if (distance < second) second = distance;
    }

    int[] result() { return nearest < radius && second - nearest >= radius / 6 ? target : null; }
}
