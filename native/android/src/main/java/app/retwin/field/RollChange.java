package app.retwin.field;

import org.json.JSONException;

/** A complete candidate prepared on the file executor. The GL thread owns the
 * final clearance check and changes the plan only for the original lock. */
final class RollChange {
    final int revision;
    final FieldPlan before, after;
    final FloorFootprint footprint;

    RollChange(int revision, FieldPlan plan, TapeOptions.Roll roll, String lanes) throws JSONException {
        this.revision = revision;
        before = plan;
        after = plan.withRoll(roll, lanes);
        footprint = new FloorFootprint(after);
    }

    boolean apply(FieldPlan active, Alignment state, SpatialGuide quick, RoomSensing measured) {
        if (before != active || (quick != null ? !quick.locked() : !state.confirmed)) return false;
        RoomSensing room = quick != null ? quick.room : measured;
        if (!footprint.fits(after, state.placement, room) || !state.changeRoll(revision,before,after)) return false;
        if (quick != null) quick.replaceRoll(after, footprint);
        return true;
    }
}
