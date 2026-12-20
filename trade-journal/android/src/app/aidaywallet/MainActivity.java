package app.aidaywallet;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.URLUtil;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/** Shows the live site full screen. */
public class MainActivity extends Activity {
  private static final String HOME = "https://trade-journal-dze2.onrender.com/";
  private static final String OFFLINE = "file:///android_asset/offline.html";
  private static final String CLOSE_DIALOG =
      "(() => { const d = [...document.querySelectorAll('dialog[open]')].pop(); d?.close(); return Boolean(d); })()";

  private WebView web;

  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    web = new WebView(this);
    web.setBackgroundColor(getColor(R.color.page));
    setContentView(web);

    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    // The site looks for this name to know that exports must be downloaded by the app.
    settings.setUserAgentString(settings.getUserAgentString() + " AIDayWallet/1.0");

    web.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (isOurs(request.getUrl())) return false;
        try {
          startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
        } catch (ActivityNotFoundException e) {
          toast("No app can open this link.");
        }
        return true;
      }

      @Override
      public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) view.loadUrl(OFFLINE);
      }
    });
    web.setDownloadListener((url, agent, disposition, type, length) -> download(url, agent, disposition, type));

    if (saved == null || web.restoreState(saved) == null) web.loadUrl(HOME);
  }

  private static boolean isOurs(Uri uri) {
    Uri home = Uri.parse(HOME);
    return home.getScheme().equals(uri.getScheme()) && home.getAuthority().equals(uri.getAuthority());
  }

  private void download(String url, String agent, String disposition, String type) {
    // The sign-in cookie goes along, so never to another site.
    if (!isOurs(Uri.parse(url))) return;
    String name = URLUtil.guessFileName(url, disposition, type);
    DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url))
        .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url))
        .addRequestHeader("User-Agent", agent)
        .setMimeType(type)
        .setTitle(name)
        .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
    getSystemService(DownloadManager.class).enqueue(request);
    toast("Saving " + name + " to Downloads");
  }

  private void toast(String text) {
    Toast.makeText(this, text, Toast.LENGTH_LONG).show();
  }

  @Override
  public void onBackPressed() {
    web.evaluateJavascript(CLOSE_DIALOG, closed -> {
      if (!"true".equals(closed)) moveTaskToBack(true);
    });
  }

  @Override
  protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    web.saveState(out);
  }

  @Override
  protected void onPause() {
    super.onPause();
    CookieManager.getInstance().flush(); // keeps the person signed in
  }

  @Override
  protected void onDestroy() {
    web.destroy();
    super.onDestroy();
  }
}
