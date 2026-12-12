package app.retwin.field;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;
import static org.junit.Assert.*;

public class FieldTextTest {
    private static final String[] MARKETS = {"de-AT", "fr-CA", "ja-JP", "es-MX", "pt-BR"};

    private static List<String> slots(String template) {
        Matcher m = Pattern.compile("%[0-9]+\\$s").matcher(template);
        List<String> slots = new ArrayList<>();
        while (m.find()) slots.add(m.group());
        Collections.sort(slots);
        return slots;
    }

    @Test public void everyLocaleKeepsEveryValueIncludingRepeatedLinks() {
        for (FieldText item : FieldText.values()) {
            String english = item.template("en");
            assertEquals(english, item.template("unavailable"));
            for (String tag : MARKETS) {
                String template = item.template(Locale.forLanguageTag(tag).getLanguage());
                assertFalse(item.name(), template.trim().isEmpty());
                assertEquals(item.name(), slots(english), slots(template));
                String.format(Locale.ROOT, template, "value", "value", "value", "value");
            }
        }
    }

    @Test public void localeChangesPresentationOnlyEvenJustAboveTheLimit() throws Exception {
        Locale previous = Locale.getDefault();
        try {
            String name = "Room %2$s / gray";
            String planText = FieldPlanTest.PLAN.replace("Room", name);
            FieldPlan plan = new FieldPlan(planText);
            String observation = "{\"missMm\":6.35001}";
            Alignment.Snapshot over = new Alignment.Snapshot(plan, observation, 6.35001, 2);
            Alignment.Snapshot at = new Alignment.Snapshot(plan, observation, plan.stopLimitMm, 2);
            for (String tag : MARKETS) {
                Locale.setDefault(Locale.forLanguageTag(tag));
                assertTrue(over.stopsGuidance());
                assertFalse(at.stopsGuidance());
                assertEquals(observation, over.observation);
                assertEquals(planText, plan.text);
                String explanation = over.explanation();
                assertTrue(explanation, explanation.contains(name));
                assertTrue(explanation, explanation.contains(tag.startsWith("ja") ? "6.35001 mm" : "6,35001 mm"));
                assertTrue(explanation, explanation.contains(tag.startsWith("ja") ? "6.35 mm" : "6,35 mm"));
                assertNotEquals("Open plan", FieldText.OPEN_PLAN.text());
                assertEquals(name, FieldText.registrationReason(name));
                assertEquals(name, FieldText.side(name));
                assertTrue(FieldText.SCAN_NOTE.format(name).endsWith(name));
                assertEquals(name, plan.name);
            }
            Locale.setDefault(Locale.KOREA);
            assertEquals("Open plan", FieldText.OPEN_PLAN.text());
            assertTrue(over.explanation().contains("6.35001 mm"));
        } finally {
            Locale.setDefault(previous);
        }
    }
}
