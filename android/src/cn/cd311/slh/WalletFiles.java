package cn.cd311.slh;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.net.Uri;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharsetEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.function.Consumer;
import java.util.regex.Pattern;

public final class WalletFiles {
    private static final int WALLET_LIMIT = 4096;
    private static final int MAX_BYTES = 1024 * 1024;
    private static final Pattern EXPORT_NAME = Pattern.compile(
            "slh-(?:tn10|mainnet)-[a-z0-9]{10}(?:\\.wallet|-history-[1-9][0-9]{0,9})\\.json|"
            + "[a-f0-9]{64}\\.rpc\\.json");

    // Assigned on the main thread, including across Activity recreation.
    private static int nextCode;
    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile Request pending;

    private static final class Request {
        final int code = 0x5300 | (nextCode++ & 0xff);
        final CancellationSignal signal = new CancellationSignal();
        final int readLimit;
        final Consumer<JSONObject> success;
        final Consumer<String> failure;
        ByteBuffer output;
        Thread worker;

        Request(int readLimit, ByteBuffer output, Consumer<JSONObject> success,
                Consumer<String> failure) {
            this.readLimit = readLimit;
            this.output = output;
            this.success = success;
            this.failure = failure;
        }

        void clearOutput() {
            if (output != null) {
                Arrays.fill(output.array(), (byte) 0);
                output = null;
            }
        }
    }

    public WalletFiles(Activity activity) {
        this.activity = activity;
    }

    public boolean busy() {
        return pending != null;
    }

    public void handle(String operation, JSONObject args, Consumer<JSONObject> success,
                       Consumer<String> failure) {
        if (Looper.myLooper() != main.getLooper()) {
            main.post(() -> handle(operation, args, success, failure));
            return;
        }
        if (busy() || args == null || activity.isFinishing() || activity.isDestroyed()) {
            failure.accept("FILE");
            return;
        }

        int readLimit = 0;
        ByteBuffer output = null;
        Intent intent;
        if ("import".equals(operation)) {
            Object kind = args.opt("kind");
            if ("wallet".equals(kind)) {
                readLimit = WALLET_LIMIT;
            } else if ("signed".equals(kind)) {
                readLimit = MAX_BYTES;
            } else {
                failure.accept("FILE");
                return;
            }
            intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        } else if ("export".equals(operation)) {
            Object name = args.opt("name");
            Object body = args.opt("body");
            if (!(name instanceof String) || !EXPORT_NAME.matcher((String) name).matches()
                    || !(body instanceof String) || (output = encode((String) body)) == null) {
                failure.accept("FILE");
                return;
            }
            intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .putExtra(Intent.EXTRA_TITLE, (String) name);
        } else {
            failure.accept("FILE");
            return;
        }

        intent.addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/json")
                .putExtra(Intent.EXTRA_LOCAL_ONLY, true);
        Request request = new Request(readLimit, output, success, failure);
        pending = request;
        try {
            activity.startActivityForResult(intent, request.code);
        } catch (RuntimeException e) {
            finish(request, null, "FILE");
        }
    }

    private static ByteBuffer encode(String body) {
        if (body.isEmpty() || body.length() > MAX_BYTES) return null;
        ByteBuffer bytes = ByteBuffer.allocate(Math.min(MAX_BYTES, body.length() * 3));
        CharsetEncoder encoder = StandardCharsets.UTF_8.newEncoder();
        if (!encoder.encode(CharBuffer.wrap(body), bytes, true).isUnderflow()
                || !encoder.flush(bytes).isUnderflow()) {
            Arrays.fill(bytes.array(), (byte) 0);
            return null;
        }
        bytes.flip();
        return bytes;
    }

    public void result(int requestCode, int resultCode, Intent data) {
        if (Looper.myLooper() != main.getLooper()) {
            main.post(() -> result(requestCode, resultCode, data));
            return;
        }
        Request request = pending;
        if (request == null || request.code != requestCode || request.worker != null) return;
        if (resultCode == Activity.RESULT_CANCELED) {
            finish(request, null, "CANCELLED");
            return;
        }
        Uri uri = data == null ? null : data.getData();
        if (resultCode != Activity.RESULT_OK || uri == null
                || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())
                || uri.getAuthority() == null || uri.getAuthority().isEmpty()) {
            finish(request, null, "FILE");
            return;
        }
        try {
            request.worker = new Thread(() -> transfer(request, uri), "WalletFiles");
            request.worker.start();
        } catch (RuntimeException e) {
            request.worker = null;
            finish(request, null, "FILE");
        }
    }

    private void transfer(Request request, Uri uri) {
        JSONObject response = new JSONObject();
        String mode = request.readLimit == 0 ? "wt" : "r";
        try (AssetFileDescriptor file = activity.getContentResolver()
                .openAssetFileDescriptor(uri, mode, request.signal)) {
            if (file == null) throw new IOException();
            request.signal.throwIfCanceled();
            if (request.readLimit > 0) {
                try (InputStream input = file.createInputStream()) {
                    response.put("body", readBody(input, request.readLimit, request.signal));
                }
            } else {
                try (OutputStream output = file.createOutputStream()) {
                    ByteBuffer bytes = request.output;
                    while (bytes.hasRemaining()) {
                        request.signal.throwIfCanceled();
                        int count = Math.min(8192, bytes.remaining());
                        output.write(bytes.array(), bytes.position(), count);
                        bytes.position(bytes.position() + count);
                    }
                }
            }
        } catch (Exception e) {
            main.post(() -> finish(request, null, "FILE"));
            return;
        } finally {
            request.clearOutput();
        }
        main.post(() -> finish(request, response, null));
    }

    private static String readBody(InputStream input, int limit, CancellationSignal signal)
            throws IOException {
        byte[] bytes = new byte[limit + 1];
        try {
            int length = 0;
            while (length <= limit) {
                signal.throwIfCanceled();
                int count = input.read(bytes, length, bytes.length - length);
                if (count == -1) break;
                if (count == 0) throw new IOException();
                length += count;
            }
            if (length == 0 || length > limit) throw new IOException();
            return StandardCharsets.UTF_8.newDecoder()
                    .decode(ByteBuffer.wrap(bytes, 0, length)).toString();
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    public void cancel() {
        if (Looper.myLooper() != main.getLooper()) {
            main.post(this::cancel);
            return;
        }
        Request request = pending;
        if (request == null) return;
        if (request.worker != null) {
            request.signal.cancel();
            request.worker.interrupt();
        }
        finish(request, null, "CANCELLED");
    }

    private void finish(Request request, JSONObject response, String error) {
        if (pending != request) return;
        pending = null;
        if (request.worker == null) request.clearOutput();
        if (error == null) request.success.accept(response);
        else request.failure.accept(error);
    }
}
