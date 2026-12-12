package app.retwin.field;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.InsetDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.*;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/** Edits a draft over the existing AR surface. Only the explicit confirmation
 * asks the renderer to replace the roll. */
final class TapePicker {
    final AlertDialog dialog;
    private final Activity activity;
    private final TapeOptions catalog;
    private final TapeOptions.Roll active;
    private TapeOptions.Roll choice;
    private final Spinner model, width;
    private final TextView ink, error;
    private final GridLayout colors;
    private final ScrollView scroll;
    private List<Double> widths;
    private boolean busy;

    TapePicker(Activity activity, TapeOptions catalog, String rollId, Consumer<TapeOptions.Roll> apply) {
        this.activity=activity;
        this.catalog=catalog;
        active=choice=catalog.find(rollId);
        scroll=new ScrollView(activity);
        LinearLayout panel=new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(20),dp(8),dp(20),0);
        scroll.addView(panel);
        model=spinner(panel,FieldText.TAPE_MODEL);
        width=spinner(panel,FieldText.TAPE_WIDTH);
        ink=label(panel,FieldText.TAPE_COLOR.text());
        colors=new GridLayout(activity);
        panel.addView(colors);
        error=label(panel,"");
        error.setTextColor(0xff963b0a);
        error.setVisibility(View.GONE);
        error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        dialog=new AlertDialog.Builder(activity)
            .setTitle(FieldText.CHANGE_TAPE.text())
            .setView(scroll)
            .setPositiveButton(FieldText.USE_ROLL.text(),null)
            .setNegativeButton(FieldText.CANCEL.text(),null).create();
        dialog.setOnShowListener(d->{
            Button button=dialog.getButton(AlertDialog.BUTTON_POSITIVE);
            button.setAllCaps(false);
            dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setAllCaps(false);
            button.setOnClickListener(v->{
                if (busy) return;
                if (choice==active) { dialog.dismiss(); return; }
                setBusy(true);
                apply.accept(choice);
            });
        });
        List<String> brands=new ArrayList<>();
        for (String key:catalog.models) brands.add(catalog.modelLabel(key));
        String current=catalog.displayModel(active);
        populate(model,brands,catalog.models.indexOf(current),index->{
            String key=catalog.models.get(index);
            choice=catalog.select(key,choice.width,choice.colorName);
            selectModel(key);
        });
        selectModel(current);
        colors.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
            if (r-l>0 && (r-l)/dp(48)!=(or-ol)/dp(48)) renderColors();
        });
    }

    private void selectModel(String key) {
        widths=catalog.widths(key);
        List<String> names=new ArrayList<>();
        for (double size:widths) names.add(catalog.width(size));
        populate(width,names,widths.indexOf(choice.width),i->{
            choice=catalog.select(key,widths.get(i),choice.colorName);
            renderColors();
        });
        renderColors();
    }

    private void renderColors() {
        String key=catalog.models.get(model.getSelectedItemPosition());
        colors.removeAllViews();
        colors.setColumnCount(Math.max(1,colors.getWidth()/dp(48)));
        for (TapeOptions.Roll roll:catalog.colors(key,choice.width)) {
            Button dot=new Button(activity, null, android.R.attr.borderlessButtonStyle);
            dot.setPadding(0,0,0,0);
            dot.setMinWidth(0);
            dot.setMinHeight(0);
            dot.setGravity(Gravity.CENTER);
            dot.setContentDescription(roll.colorName);
            GradientDrawable fill=new GradientDrawable();
            fill.setShape(GradientDrawable.OVAL);
            fill.setColor(roll.rgb);
            fill.setStroke(dp(1),0x400e2034);
            dot.setBackground(new InsetDrawable(fill,dp(6)));
            dot.setTextSize(21);
            dot.setTextColor(Color.luminance(roll.rgb)>.18 ? Color.BLACK : Color.WHITE);
            dot.setTag(roll);
            dot.setEnabled(!busy);
            dot.setOnClickListener(v->{choice=roll;selectInk();});
            colors.addView(dot,dp(48),dp(48));
        }
        selectInk();
    }

    private void selectInk() {
        error.setVisibility(View.GONE);
        ink.setText(FieldText.TAPE_COLOR.text()+"  ·  "+choice.colorName);
        for (int i=0;i<colors.getChildCount();i++) {
            Button dot=(Button)colors.getChildAt(i);
            TapeOptions.Roll roll=(TapeOptions.Roll)dot.getTag();
            boolean selected=roll.colorName.equals(choice.colorName) && roll.rgb==choice.rgb;
            dot.setSelected(selected);
            dot.setText(selected ? "✓" : "");
        }
    }

    private void setBusy(boolean value) {
        busy=value;
        dialog.setCancelable(!value);
        dialog.setCanceledOnTouchOutside(!value);
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(!value);
        dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(!value);
        model.setEnabled(!value);
        width.setEnabled(!value && widths.size()>1);
        for (int i=0;i<colors.getChildCount();i++) colors.getChildAt(i).setEnabled(!value);
        error.setVisibility(View.GONE);
    }

    void failed(FieldText message) {
        setBusy(false);
        error.setText(message.text());
        error.setVisibility(View.VISIBLE);
        scroll.post(()->scroll.fullScroll(View.FOCUS_DOWN));
    }

    private TextView label(LinearLayout panel,String value) {
        TextView text=new TextView(activity);
        text.setText(value);
        text.setTextSize(15);
        text.setTextColor(0xff294464);
        text.setPadding(dp(4),dp(12),dp(4),dp(4));
        panel.addView(text);
        return text;
    }

    private Spinner spinner(LinearLayout panel,FieldText prompt) {
        Spinner spinner=new Spinner(activity,Spinner.MODE_DIALOG);
        spinner.setId(View.generateViewId());
        label(panel,prompt.text()).setLabelFor(spinner.getId());
        spinner.setPrompt(prompt.text());
        spinner.setMinimumHeight(dp(48));
        panel.addView(spinner,-1,-2);
        return spinner;
    }

    private void populate(Spinner spinner,List<String> items,int selected, Consumer<Integer> change) {
        ArrayAdapter<String> adapter=new ArrayAdapter<>(activity,android.R.layout.simple_spinner_item,items);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        spinner.setAdapter(adapter);
        spinner.setSelection(selected,false);
        spinner.setEnabled(items.size()>1);
        spinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener(){
            int current=selected;
            public void onNothingSelected(AdapterView<?> parent) {}
            public void onItemSelected(AdapterView<?> parent,View row,int index,long id) {
                if (busy || current==index || spinner.getSelectedItemPosition()!=index) return;
                current=index;
                change.accept(index);
            }
        });
    }

    private int dp(int value) {return Math.round(value*activity.getResources().getDisplayMetrics().density);}
}
