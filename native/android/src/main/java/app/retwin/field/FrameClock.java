package app.retwin.field;

/** The sensor timestamp and device elapsed time have different origins. Track
 * gaps on both clocks. A new frame cannot silently bridge an interruption. */
final class FrameClock {
    private long timestamp, receivedAt;
    private boolean usable;
    private volatile long presentedAt = -1;

    void restart() {
        timestamp = 0;
        invalidate();
    }

    void invalidate() {
        usable = false;
        presentedAt = -1;
    }

    boolean advance(long ns, long now) {
        if (ns <= 0) { invalidate(); return false; }
        if (ns == timestamp) {
            if (!Alignment.fresh(ns, now - receivedAt)) invalidate();
            return usable;
        }
        boolean contiguous = timestamp == 0 || (ns > timestamp && ns - timestamp < 500_000_000L &&
            Alignment.fresh(timestamp, now - receivedAt));
        timestamp = ns;
        receivedAt = now;
        if (!contiguous) invalidate();
        return usable = contiguous;
    }

    void presented() {
        if (usable) presentedAt = receivedAt;
    }

    boolean visible(long now) {
        long at = presentedAt;
        return at >= 0 && Alignment.fresh(1, now - at);
    }

    boolean steady(long now) {
        return usable && FloorAim.fresh(timestamp, now - receivedAt);
    }
}
