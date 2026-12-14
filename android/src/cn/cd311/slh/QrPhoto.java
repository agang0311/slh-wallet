package cn.cd311.slh;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.res.AssetFileDescriptor;
import android.graphics.Bitmap;
import android.graphics.ColorSpace;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.util.function.BiConsumer;

/** One user-selected local image. Only the re-encoded JPEG crosses the port. */
final class QrPhoto {
    private static final int MAX_INPUT = 16 * 1024 * 1024;
    private static final int MAX_EDGE = 1280;
    private static final int MAX_JPEG = 2 * 1024 * 1024;
    private static int nextCode;

    private final int code = 0x5500 | (nextCode++ & 0xff);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final CancellationSignal signal = new CancellationSignal();
    private BiConsumer<JSONObject, String> callback;
    private Thread worker;

    QrPhoto(BiConsumer<JSONObject, String> callback) {
        this.callback = callback;
    }

    void start(Activity activity) {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("image/*")
                    .putExtra(Intent.EXTRA_LOCAL_ONLY, true);
            activity.startActivityForResult(intent, code);
        } catch (RuntimeException e) {
            finish(null, "PHOTO");
        }
    }

    boolean picking() {
        return callback != null && worker == null;
    }

    void result(int requestCode, int resultCode, Intent data, ContentResolver resolver) {
        if (requestCode != code || !picking()) return;
        if (resultCode == Activity.RESULT_CANCELED) {
            finish(null, "CANCELLED");
            return;
        }
        try {
            Uri uri = data == null ? null : data.getData();
            if (resultCode != Activity.RESULT_OK || uri == null
                    || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())
                    || uri.getAuthority() == null || uri.getAuthority().isEmpty()) {
                finish(null, "PHOTO");
                return;
            }
            worker = new Thread(() -> decode(resolver, uri), "QrPhoto");
            worker.start();
        } catch (RuntimeException e) {
            finish(null, "PHOTO");
        }
    }

    private ByteBuffer readImage(ContentResolver resolver, Uri uri) throws IOException {
        try (AssetFileDescriptor file = resolver.openAssetFileDescriptor(uri, "r", signal)) {
            if (file == null) throw new IOException();
            long size = file.getLength();
            if (size == 0 || size > MAX_INPUT) throw new IOException();
            // Providers can report unknown or inaccurate sizes. Enforce the limit while reading.
            byte[] bytes = new byte[(size < 0 ? MAX_INPUT : (int) size) + 1];
            try (InputStream input = file.createInputStream()) {
                int length = 0;
                while (length < bytes.length) {
                    signal.throwIfCanceled();
                    int n = input.read(bytes, length, Math.min(32768, bytes.length - length));
                    if (n < 0) break;
                    if (n == 0) throw new IOException();
                    length += n;
                }
                if (length == 0 || length == bytes.length) throw new IOException();
                return ByteBuffer.wrap(bytes, 0, length);
            }
        }
    }

    private void decode(ContentResolver resolver, Uri uri) {
        try {
            ImageDecoder.Source source = ImageDecoder.createSource(readImage(resolver, uri));
            signal.throwIfCanceled();
            Bitmap image = ImageDecoder.decodeBitmap(source, (decoder, info, src) -> {
                int width = info.getSize().getWidth(), height = info.getSize().getHeight();
                int edge = Math.max(width, height);
                if (info.isAnimated() || width < 1 || height < 1 || edge > 16384
                        || (long) width * height > 32000000L) throw new IllegalArgumentException();
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB));
                if (edge > MAX_EDGE) {
                    decoder.setTargetSize(Math.max(1, width * MAX_EDGE / edge),
                            Math.max(1, height * MAX_EDGE / edge));
                }
            });
            ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
            try {
                signal.throwIfCanceled();
                if (image.getWidth() > MAX_EDGE || image.getHeight() > MAX_EDGE
                        || !image.compress(Bitmap.CompressFormat.JPEG, 90, jpeg)
                        || jpeg.size() == 0 || jpeg.size() > MAX_JPEG) throw new IOException();
            } finally {
                image.recycle();
            }
            signal.throwIfCanceled();
            JSONObject result = new JSONObject().put("jpeg",
                    Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP));
            main.post(() -> finish(result, null));
        } catch (Exception | OutOfMemoryError e) {
            main.post(() -> finish(null, "PHOTO"));
        }
    }

    void cancel() {
        signal.cancel();
        if (worker != null) worker.interrupt();
        finish(null, "CANCELLED");
    }

    private void finish(JSONObject result, String error) {
        BiConsumer<JSONObject, String> done = callback;
        callback = null;
        if (done != null) done.accept(result, error);
    }
}
