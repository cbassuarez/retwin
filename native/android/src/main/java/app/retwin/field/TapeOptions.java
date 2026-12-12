package app.retwin.field;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.NumberFormat;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The shared catalog owns available width and color combinations. The first
 * model restores the issued tape, including any custom caliper measurement. */
final class TapeOptions {
    static final class Roll {
        final String id, model, brand, name, colorName;
        final int rgb;
        final double width;
        final boolean preferred;

        Roll(JSONObject item) throws JSONException {
            id=item.getString("id");
            model=item.getString("model");
            brand=item.getString("brand");
            name=item.getString("name");
            colorName=item.getString("colorName");
            width=item.getDouble("width");
            preferred=item.getBoolean("preferred");
            JSONArray color=item.getJSONArray("color");
            if (!(width>0 && width<=1) || color.length()!=3 || model.isEmpty())
                throw new JSONException("Invalid roll.");
            int value=0;
            for (int i=0;i<3;i++) {
                double channel=color.getDouble(i);
                if (!(channel>=0 && channel<=255)) throw new JSONException("Invalid ink.");
                value=(value<<8) | (int)Math.round(channel);
            }
            rgb=0xff000000 | value;
        }

        boolean matches(float meters, float[] ink) {
            if (Math.abs(width-meters)>1e-6) return false;
            for (int i=0;i<3;i++)
                if (Math.round(ink[i]*255)!=((rgb>>(16-8*i))&255)) return false;
            return true;
        }
    }

    private final Map<String,Roll> rolls = new LinkedHashMap<>();
    final List<String> models = new ArrayList<>();
    private final boolean inches;

    TapeOptions(String json) throws JSONException {
        JSONObject catalog=new JSONObject(json);
        inches="in".equals(catalog.getString("units"));
        JSONArray list=catalog.getJSONArray("options");
        for (int i=0;i<list.length();i++) {
            Roll roll=new Roll(list.getJSONObject(i));
            if ((i==0)!=roll.id.isEmpty() || (i==0)!=roll.model.equals("original") ||
                    rolls.put(roll.id,roll)!=null) throw new JSONException("Invalid roll ID.");
            if (!models.contains(roll.model)) models.add(roll.model);
        }
    }

    Roll find(String id) { return rolls.get(id); }

    String displayModel(Roll roll) {
        if (roll.id.isEmpty()) {
            for (Roll r:rolls.values()) if (!r.id.isEmpty() && r.brand.equals(roll.brand) &&
                    r.name.equals(roll.name) && r.width==roll.width && r.rgb==roll.rgb &&
                    r.colorName.equals(roll.colorName)) return r.model;
        }
        return roll.model;
    }

    String modelLabel(String model) {
        if ("original".equals(model)) return FieldText.ORIGINAL_TAPE.text();
        for (Roll r:rolls.values()) if (model.equals(r.model)) return r.brand+" "+r.name;
        throw new IllegalArgumentException();
    }

    String width(double meters) {
        NumberFormat format=NumberFormat.getNumberInstance();
        format.setMaximumFractionDigits(inches ? 3 : 2);
        return format.format(meters/(inches ? .0254 : .001))+(inches ? " in" : " mm");
    }

    List<Double> widths(String model) {
        List<Double> result=new ArrayList<>();
        for (Roll r:rolls.values()) if (r.model.equals(model) && !result.contains(r.width)) result.add(r.width);
        return result;
    }

    List<Roll> colors(String model, double width) {
        List<Roll> result=new ArrayList<>();
        for (Roll r:rolls.values()) if (r.model.equals(model) && r.width==width) result.add(r);
        return result;
    }

    Roll select(String model, double width, String colorName) {
        List<Double> sizes=widths(model);
        double closest=sizes.get(0);
        for (double size:sizes) if (Math.abs(size-width)<Math.abs(closest-width)) closest=size;
        List<Roll> inks=colors(model,closest);
        Roll choice=inks.get(0);
        for (Roll r:inks) {
            if (r.colorName.equals(colorName)) return r;
            if (r.preferred) choice=r;
        }
        return choice;
    }
}
