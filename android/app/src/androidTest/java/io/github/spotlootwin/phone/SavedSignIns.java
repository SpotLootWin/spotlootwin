package io.github.spotlootwin.phone;

import android.app.assist.AssistStructure;
import android.os.CancellationSignal;
import android.service.autofill.AutofillService;
import android.service.autofill.Dataset;
import android.service.autofill.FillCallback;
import android.service.autofill.FillRequest;
import android.service.autofill.FillResponse;
import android.service.autofill.SaveCallback;
import android.service.autofill.SaveRequest;
import android.util.Log;
import android.util.Pair;
import android.view.ViewStructure;
import android.view.autofill.AutofillValue;
import android.widget.RemoteViews;

/**
 * A password manager for the sign-in test: it offers one made-up sign-in for the web form it is shown, as Google's or
 * Edge's does. In Java, because it runs in the test app's own process, where Kotlin's library is not packed.
 */
public class SavedSignIns extends AutofillService {
    private Dataset.Builder found; private int fields;

    @Override public void onFillRequest(FillRequest request, CancellationSignal cancel, FillCallback callback) {
        AssistStructure s = request.getFillContexts().get(request.getFillContexts().size() - 1).getStructure();
        RemoteViews row = new RemoteViews(getPackageName(), android.R.layout.simple_list_item_1);
        row.setTextViewText(android.R.id.text1, "Saved sign-in");
        found = new Dataset.Builder(row); fields = 0;
        for (int i = 0; i < s.getWindowNodeCount(); i++) look(s.getWindowNodeAt(i).getRootViewNode(), "", 0);
        Log.i("SavedSignIns", "fields offered to the password manager: " + fields);
        callback.onSuccess(fields == 0 ? null : new FillResponse.Builder().addDataset(found.build()).build());
    }

    private void look(AssistStructure.ViewNode n, String site, int depth) {
        if (n.getWebDomain() != null) site = n.getWebDomain();
        ViewStructure.HtmlInfo h = n.getHtmlInfo();
        Log.i("SavedSignIns", depth + " " + n.getClassName() + " site=" + site + " tag=" + (h == null ? "" : h.getTag()));
        if (h != null && "input".equals(h.getTag()) && n.getAutofillId() != null && site.length() > 0) {
            String type = "";
            if (h.getAttributes() != null) for (Pair<String, String> a : h.getAttributes()) if ("type".equals(a.first)) type = a.second;
            if (type.equals("email") || type.equals("text") || type.equals("password")) { found.setValue(n.getAutofillId(), AutofillValue.forText(!type.equals("password") ? "player@example.com" : "made-up-word")); fields++; }
        }
        for (int i = 0; i < n.getChildCount(); i++) look(n.getChildAt(i), site, depth + 1);
    }

    @Override public void onSaveRequest(SaveRequest request, SaveCallback callback) { callback.onSuccess(); }
}
