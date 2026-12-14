package cn.cd311.slh;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.*;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/** The top document receives a private port. No JavaScript interface is injected into frames. */
public final class MainActivity extends Activity {
    private static final String ORIGIN="https://appassets.androidplatform.net";
    private static final long CAMERA_WINDOW_MS=3000;
    private static int nextPermissionCode;
    private String home, relay;
    private boolean testnet, switching, switchNetwork, chinese;
    private java.util.regex.Pattern publicQuery;

    @Override public Object onRetainNonConfigurationInstance() {
        return switchNetwork ? !testnet : testnet;
    }
    private WebView web;
    private WebMessagePort bridge;
    private BiometricVault vault;
    private WalletFiles files;
    private QrPhoto photo;
    private int cameraId, permissionCode, armedId;
    private long cameraUntil;
    private boolean foreground, started;
    private int pending;
    private Runnable deferred;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setDecorFitsSystemWindows(false);
        // A fresh launch always starts on mainnet. Only the private top-document
        // channel can request a network switch. Never take a URL from an Intent.
        testnet=Boolean.TRUE.equals(getLastNonConfigurationInstance());
        home=ORIGIN+(testnet?"/tn10.html":"/index.html");
        relay=ORIGIN+(testnet?"/relay.html":"/mainnet-relay.html");
        String rest=testnet?"https://api-tn10.kaspa.org":"https://api.kaspa.org";
        String address=testnet?"kaspatest":"kaspa";
        publicQuery=java.util.regex.Pattern.compile(java.util.regex.Pattern.quote(rest)+
            "/(?:transactions/[0-9a-f]{64}\\?inputs=false&outputs=false|addresses/"+address+
            "(?:%3[Aa]|:)[a-z0-9]{61,64}/full-transactions\\?limit=11&offset=[0-9]{1,10}"+
            "&resolve_previous_outpoints=full&fields=transaction_id,block_time,subnetwork_id,inputs,outputs)");
        vault=new BiometricVault(this,testnet);
        files=new WalletFiles(this);
        WebView.setWebContentsDebuggingEnabled(false);
        web=new WebView(this);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setImportantForContentCapture(View.IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS);
        web.setOnApplyWindowInsetsListener((v,insets)->{
            Insets padding=insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(padding.left,padding.top,padding.right,padding.bottom);
            return WindowInsets.CONSUMED;
        });
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        CookieManager.getInstance().setAcceptCookie(false);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                boolean armed=armedId!=0 && SystemClock.elapsedRealtime()<cameraUntil;
                armedId=0; // Even an invalid request consumes the opportunity.
                String origin=String.valueOf(request.getOrigin());
                String[] resources=request.getResources();
                if (armed && visibleWallet() && cameraGranted()
                        && (ORIGIN.equals(origin) || (ORIGIN+"/").equals(origin))
                        && resources!=null && resources.length==1
                        && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resources[0])) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else request.deny();
            }
            @Override public boolean onJsConfirm(WebView view,String url,String message,JsResult result) {
                if (!home.equals(url) || !foreground || isFinishing()) { result.cancel(); return true; }
                new android.app.AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setNegativeButton(chinese?"取消":"Cancel",(d,w)->result.cancel())
                    .setPositiveButton(chinese?"确认":"Confirm",(d,w)->result.confirm())
                    .setOnCancelListener(d->result.cancel()).show();
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req) {
                return req.isForMainFrame() || !relay.equals(req.getUrl().toString());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest req) {
                String url=req.getUrl().toString();
                if (!"GET".equals(req.getMethod())) return deny();
                if (!req.isForMainFrame() && publicQuery.matcher(url).matches()) return null;
                boolean icon=url.equals(ORIGIN+"/icon-192.png") || url.equals(ORIGIN+"/icon-180.png");
                if (req.isForMainFrame() ? !home.equals(url) : (!relay.equals(url) && !icon)) return deny();
                Map<String,String> headers=new HashMap<>();
                headers.put("X-Content-Type-Options","nosniff");
                headers.put("Cache-Control","no-store");
                // PermissionRequest identifies an origin, not a frame. Isolate the only permitted child.
                if (req.isForMainFrame()) {
                    headers.put("Content-Security-Policy","frame-ancestors 'none'");
                    headers.put("Permissions-Policy","camera=(self), microphone=()");
                } else {
                    headers.put("Permissions-Policy","camera=(), microphone=()");
                    if (relay.equals(url)) headers.put("Content-Security-Policy","sandbox allow-scripts");
                }
                try {
                    return new WebResourceResponse(icon?"image/png":"text/html",icon?null:"UTF-8",200,"OK",headers,
                        getAssets().open(url.substring(ORIGIN.length()+1)));
                } catch (IOException error) { return deny(); }
            }
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon) {
                if (started || !home.equals(url)) { view.stopLoading(); finish(); }
                started=true;
            }
            @Override public void onPageFinished(WebView view,String url) {
                if (bridge!=null || !home.equals(url) || !home.equals(view.getUrl()) || isFinishing()) return;
                WebMessagePort[] pair=view.createWebMessageChannel();
                bridge=pair[0];
                bridge.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
                    @Override public void onMessage(WebMessagePort port,WebMessage message) {
                        if (bridge==port && !switching && home.equals(web.getUrl())) receive(message.getData());
                    }
                });
                view.postWebMessage(new WebMessage("slh-android-v1",new WebMessagePort[]{pair[1]}),Uri.parse(ORIGIN));
            }
        });
        setContentView(web);
        web.loadUrl(home);
    }
    private WebResourceResponse deny() {
        return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    private void receive(String raw) {
        if (raw==null || raw.length()>2200000) return;
        try {
            JSONObject message=new JSONObject(raw);
            int id=message.getInt("id");
            String op=message.getString("operation");
            JSONObject args=message.getJSONObject("args");
            if (id<1) return;
            if ("cancel".equals(op)) {
                if (id==armedId) armedId=0;
                if (id==pending) {
                    pending=0; deferred=null; clearCamera();
                    if (photo!=null) photo.cancel();
                    vault.cancel(); files.cancel();
                }
                return;
            }
            if (pending!=0) return;
            armedId=0;
            pending=id;
            if ("capabilities".equals(op)) {
                chinese=args.optBoolean("zh",false);
                vault.setChinese(chinese);
                reply(id,new JSONObject().put("available",vault.available()),null);
                return;
            }
            if (!foreground) { reply(id,null,"CANCELLED"); return; }
            Consumer<JSONObject> ok=result->reply(id,result,null);
            Consumer<String> fail=error->reply(id,null,error);
            switch(op) {
                case "switchLanguage": case "switchNetwork":
                    switchNetwork="switchNetwork".equals(op);
                    switching=true;
                    reply(id,new JSONObject(),null);
                    recreate();
                    break;
                case "explorer":
                    String txid=args.getString("txid");
                    if (!txid.matches("[a-f0-9]{64}")) { fail.accept("TXID"); break; }
                    String site=testnet?"https://tn10.kaspa.stream":"https://kaspa.stream";
                    startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(site+"/transactions/"+txid)));
                    ok.accept(new JSONObject());
                    break;
                case "scanCamera":
                    if (args.length()!=0) { fail.accept("CAMERA"); break; }
                    if (!visibleWallet()) { fail.accept("CANCELLED"); break; }
                    scanCamera(id);
                    break;
                case "qrPhoto":
                    if (args.length()!=0) { fail.accept("PHOTO"); break; }
                    if (!visibleWallet()) { fail.accept("CANCELLED"); break; }
                    photo=new QrPhoto((result,error)->{
                        photo=null;
                        reply(id,result,error);
                    });
                    photo.start(this);
                    break;
                case "seal": case "open": case "delete": vault.handle(op,args,ok,fail); break;
                case "import": case "export": files.handle(op,args,ok,fail); break;
                default: fail.accept("NATIVE");
            }
        } catch (JSONException | RuntimeException error) { if (pending!=0) reply(pending,null,"NATIVE"); }
    }
    private boolean visibleWallet() {
        return foreground && !switching && !isFinishing() && !isDestroyed() && bridge!=null
            && hasWindowFocus() && web.isShown() && web.getWindowVisibility()==View.VISIBLE
            && home.equals(web.getUrl());
    }
    private boolean cameraGranted() {
        return checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED;
    }
    private void clearCamera() {
        cameraId=permissionCode=armedId=0;
        cameraUntil=0;
    }
    private void scanCamera(int id) {
        cameraId=id;
        try {
            if (cameraGranted()) {
                completeCamera();
            } else {
                permissionCode=0x5400 | (nextPermissionCode++ & 0xff);
                requestPermissions(new String[]{Manifest.permission.CAMERA},permissionCode);
            }
        } catch (RuntimeException error) {
            clearCamera();
            reply(id,null,"CAMERA");
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(code,permissions,results);
        if (permissionCode==0 || code!=permissionCode) return;
        permissionCode=0;
        if (permissions.length!=1 || !Manifest.permission.CAMERA.equals(permissions[0])
                || results.length!=1 || results[0]!=PackageManager.PERMISSION_GRANTED) {
            int id=cameraId;
            clearCamera();
            reply(id,null,results.length==0?"CANCELLED":"CAMERA");
            return;
        }
        completeCamera();
    }
    // The runtime prompt can return before resume or window focus. Start the clock at the reply.
    private void completeCamera() {
        if (cameraId==0 || permissionCode!=0 || !foreground || !hasWindowFocus()) return;
        int id=cameraId;
        clearCamera();
        if (id!=pending) return;
        if (!visibleWallet()) { reply(id,null,"CANCELLED"); return; }
        if (!cameraGranted()) { reply(id,null,"CAMERA"); return; }
        armedId=id;
        cameraUntil=SystemClock.elapsedRealtime()+CAMERA_WINDOW_MS;
        reply(id,new JSONObject(),null);
    }
    private void reply(int id,JSONObject result,String error) {
        if (pending!=id || bridge==null) return;
        if (!foreground) { deferred=()->reply(id,result,error); return; }
        pending=0;
        try {
            JSONObject msg=new JSONObject().put("id",id).put("result",result).put("error",error);
            bridge.postMessage(new WebMessage(msg.toString()));
        } catch (JSONException | IllegalStateException ignored) { finish(); }
    }
    @Override protected void onActivityResult(int req,int code,Intent data) {
        super.onActivityResult(req,code,data);
        if (photo!=null) photo.result(req,code,data,getApplicationContext().getContentResolver());
        files.result(req,code,data);
    }
    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) completeCamera(); else armedId=0;
    }
    @Override protected void onResume() {
        super.onResume(); foreground=true;
        Runnable task=deferred; deferred=null;
        if (task!=null) web.post(task);
        completeCamera();
    }
    @Override protected void onPause() {
        foreground=false;
        armedId=0;
        super.onPause();
    }
    @Override protected void onStop() {
        foreground=false;
        int id=cameraId;
        clearCamera();
        if (id!=0) reply(id,null,"CANCELLED");
        if (!files.busy() && (photo==null || !photo.picking())) {
            if (photo!=null) photo.cancel();
            vault.cancel();
            web.evaluateJavascript("window.dispatchEvent(new Event('slh-lock'))",null);
        }
        super.onStop();
    }
    @Override protected void onDestroy() {
        pending=0; deferred=null; clearCamera();
        if (photo!=null) photo.cancel();
        if (bridge!=null) { bridge.close(); bridge=null; }
        vault.cancel(); files.cancel(); web.destroy(); super.onDestroy();
    }
}
