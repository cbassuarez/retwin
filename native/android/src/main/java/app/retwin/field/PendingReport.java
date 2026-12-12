package app.retwin.field;

/** UI-thread ownership of one unsaved report. There is no persistence until
 * the operator saves. A cancelled or failed write never clears the buffer. */
final class PendingReport {
    private Alignment.Snapshot readings;
    private String serialized;

    boolean pending() { return readings != null || serialized != null; }
    Alignment.Snapshot readings() { return readings; }
    String file() { return serialized; }

    boolean hold(Alignment.Snapshot snapshot) {
        if (pending() || snapshot == null) return false;
        readings = snapshot;
        return true;
    }

    boolean prepare(Alignment.Snapshot expected, String file) {
        if (serialized != null || readings != expected || file == null || file.isEmpty()) return false;
        serialized = file;
        return true;
    }

    boolean saved(String written) {
        if (written == null || written != serialized) return false;
        discard();
        return true;
    }

    void discard() {
        readings = null;
        serialized = null;
    }
}
