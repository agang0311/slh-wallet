package cn.cd311.slh;

import android.app.Activity;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.security.KeyStoreException;
import java.security.SecureRandom;
import java.security.UnrecoverableKeyException;
import java.util.Arrays;
import java.util.function.Consumer;

import javax.crypto.BadPaddingException;
import javax.crypto.Cipher;
import javax.crypto.IllegalBlockSizeException;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Android 11+ 的本机快捷副本。所有入口和回调均在主线程，宿主离开时调用 cancel()。 */
public final class BiometricVault {
    private static final String STORE = "AndroidKeyStore";
    private final String prefix;
    private static final String HEX = "0123456789abcdef";
    private static final int STRONG = BiometricManager.Authenticators.BIOMETRIC_STRONG;
    private static final int PASSWORD_BYTES = 32;
    private static final int IV_BYTES = 12;
    private static final int TAG_BYTES = 16;

    private final Activity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final SecureRandom random = new SecureRandom();
    private Request pending;
    private boolean chinese;

    void setChinese(boolean chinese) { this.chinese = chinese; }

    public BiometricVault(Activity activity, boolean testnet) {
        this.activity = activity;
        this.prefix = "cn.cd311.slh.v2." + (testnet ? "tn10" : "mainnet") + ".biometric.v1.";
    }

    public boolean available() {
        try {
            BiometricManager manager = activity.getSystemService(BiometricManager.class);
            return manager != null && manager.canAuthenticate(STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
        } catch (RuntimeException e) {
            return false;
        }
    }

    public void handle(String operation, JSONObject args, Consumer<JSONObject> success,
                       Consumer<String> failure) {
        if (pending != null) {
            main.post(() -> failure.accept("BUSY"));
            return;
        }
        pending = new Request(operation, args, success, failure);
        main.post(pending);
    }

    public void cancel() {
        if (pending != null) {
            pending.fail("CANCELLED");
        }
    }

    private final class Request extends BiometricPrompt.AuthenticationCallback implements Runnable {
        private final boolean seal;
        private final boolean open;
        private final boolean delete;
        private final String pk;
        private final String hash;
        private final String iv;
        private final String box;
        private final Consumer<JSONObject> success;
        private final Consumer<String> failure;
        private String id;
        private String alias;
        private KeyStore store;
        private boolean ownsNewKey;
        private Cipher cipher;
        private CancellationSignal signal;

        Request(String operation, JSONObject args, Consumer<JSONObject> success,
                Consumer<String> failure) {
            seal = "seal".equals(operation);
            open = "open".equals(operation);
            delete = "delete".equals(operation);
            pk = hexField(args, "pk", 32);
            hash = hexField(args, "hash", 32);
            id = seal ? null : hexField(args, "id", 32);
            iv = open ? hexField(args, "iv", IV_BYTES) : null;
            box = open ? hexField(args, "box", PASSWORD_BYTES + TAG_BYTES) : null;
            this.success = success;
            this.failure = failure;
        }

        @Override
        public void run() {
            if (pending != this) return;
            if (!seal && !open && !delete) {
                fail("INVALID_OPERATION");
                return;
            }
            if (pk == null || hash == null || (!seal && id == null)
                    || (open && (iv == null || box == null))) {
                fail("BINDING");
                return;
            }
            if (activity.isFinishing() || activity.isDestroyed()) {
                fail("CANCELLED");
                return;
            }
            if (!delete && !available()) {
                fail("BIOMETRIC_UNAVAILABLE");
                return;
            }

            try {
                store = KeyStore.getInstance(STORE);
                store.load(null);
                if (seal) {
                    byte[] nonce = new byte[32];
                    random.nextBytes(nonce);
                    id = hex(nonce);
                }
                // 固定长度的小写十六进制字段组成唯一别名，同时用作 GCM 的 AAD。
                alias = prefix + pk + "." + hash + "." + id;
                if (delete) {
                    if (store.containsAlias(alias)) store.deleteEntry(alias);
                } else {
                    prepareCipher();
                }
            } catch (UnrecoverableKeyException | KeyPermanentlyInvalidatedException e) {
                fail("BINDING");
                return;
            } catch (GeneralSecurityException | IOException | RuntimeException e) {
                fail("KEYSTORE_FAILED");
                return;
            }

            if (delete) {
                succeed(new JSONObject());
                return;
            }
            try {
                signal = new CancellationSignal();
                BiometricPrompt prompt = new BiometricPrompt.Builder(activity)
                        .setTitle(chinese ? (seal ? "启用生物识别快捷解锁" : "解锁本机快捷副本")
                                : (seal ? "Enable biometric unlock" : "Unlock this wallet"))
                        .setAllowedAuthenticators(STRONG)
                        .setNegativeButton(chinese ? "取消" : "Cancel", activity.getMainExecutor(),
                                (dialog, which) -> fail("CANCELLED"))
                        .build();
                prompt.authenticate(new BiometricPrompt.CryptoObject(cipher), signal,
                        activity.getMainExecutor(), this);
            } catch (RuntimeException e) {
                fail("BIOMETRIC_UNAVAILABLE");
            }
        }

        private void prepareCipher() throws GeneralSecurityException {
            cipher = Cipher.getInstance("AES/GCM/NoPadding");
            if (seal) {
                if (store.containsAlias(alias)) throw new KeyStoreException();
                KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
                generator.init(new KeyGenParameterSpec.Builder(alias,
                        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setKeySize(256)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setRandomizedEncryptionRequired(true)
                        .setUserAuthenticationRequired(true)
                        .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
                        .setInvalidatedByBiometricEnrollment(true)
                        .build());
                SecretKey key = generator.generateKey();
                ownsNewKey = true;
                cipher.init(Cipher.ENCRYPT_MODE, key);
            } else {
                Key key = store.getKey(alias, null);
                if (!(key instanceof SecretKey)) throw new UnrecoverableKeyException();
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BYTES * 8, decode(iv)));
            }
        }

        @Override
        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
            if (pending != this) return;
            if (activity.isFinishing() || activity.isDestroyed()) {
                fail("CANCELLED");
                return;
            }
            if (result == null || result.getAuthenticationType() != BiometricPrompt.AUTHENTICATION_RESULT_TYPE_BIOMETRIC
                    || result.getCryptoObject() == null || result.getCryptoObject().getCipher() != cipher) {
                fail("BIOMETRIC_FAILED");
                return;
            }
            JSONObject response;
            try {
                response = finishCrypto();
            } catch (BadPaddingException | IllegalBlockSizeException e) {
                fail("BINDING");
                return;
            } catch (GeneralSecurityException | JSONException | RuntimeException e) {
                fail("KEYSTORE_FAILED");
                return;
            }
            succeed(response);
        }

        private JSONObject finishCrypto() throws GeneralSecurityException, JSONException {
            cipher.updateAAD(alias.getBytes(StandardCharsets.US_ASCII));
            JSONObject response = new JSONObject();
            byte[] password = null;
            try {
                if (seal) {
                    byte[] generatedIv = cipher.getIV();
                    if (generatedIv == null || generatedIv.length != IV_BYTES) throw new KeyStoreException();
                    password = new byte[PASSWORD_BYTES];
                    random.nextBytes(password);
                    byte[] ciphertext = cipher.doFinal(password);
                    if (ciphertext.length != PASSWORD_BYTES + TAG_BYTES) throw new KeyStoreException();
                    response.put("id", id).put("iv", hex(generatedIv)).put("box", hex(ciphertext));
                } else {
                    password = cipher.doFinal(decode(box));
                    if (password.length != PASSWORD_BYTES) throw new BadPaddingException();
                }
                return response.put("password", hex(password));
            } finally {
                if (password != null) Arrays.fill(password, (byte) 0);
            }
        }

        @Override
        public void onAuthenticationFailed() {
            fail("BIOMETRIC_FAILED");
        }

        @Override
        public void onAuthenticationError(int errorCode, CharSequence errString) {
            switch (errorCode) {
                case BiometricPrompt.BIOMETRIC_ERROR_CANCELED:
                case BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED:
                    fail("CANCELLED");
                    break;
                case BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE:
                case BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT:
                case BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS:
                case BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT:
                case BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT:
                    fail("BIOMETRIC_UNAVAILABLE");
                    break;
                default:
                    fail("BIOMETRIC_FAILED");
            }
        }

        private void succeed(JSONObject response) {
            if (pending != this) return;
            pending = null;
            ownsNewKey = false;
            cipher = null;
            signal = null;
            success.accept(response);
        }

        private void fail(String code) {
            if (pending != this) return;
            // 先使本请求失效，取消产生的回调不能影响后续请求。
            pending = null;
            main.removeCallbacks(this);
            if (signal != null) {
                try {
                    signal.cancel();
                } catch (RuntimeException ignored) {
                    // 系统提示取消异常时仍须清理本次 seal 的密钥。
                }
                signal = null;
            }
            cipher = null;
            if (ownsNewKey) {
                ownsNewKey = false;
                try {
                    store.deleteEntry(alias);
                } catch (KeyStoreException | RuntimeException e) {
                    code = "CLEANUP_FAILED";
                }
            }
            failure.accept(code);
        }
    }

    private static String hexField(JSONObject args, String name, int bytes) {
        Object value = args == null ? null : args.opt(name);
        if (!(value instanceof String)) return null;
        String text = (String) value;
        if (text.length() != bytes * 2) return null;
        for (int i = 0; i < text.length(); i++) {
            if (HEX.indexOf(text.charAt(i)) < 0) return null;
        }
        return text;
    }

    private static byte[] decode(String text) {
        byte[] bytes = new byte[text.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) ((HEX.indexOf(text.charAt(2 * i)) << 4)
                    | HEX.indexOf(text.charAt(2 * i + 1)));
        }
        return bytes;
    }

    private static String hex(byte[] bytes) {
        char[] chars = new char[bytes.length * 2];
        try {
            for (int i = 0; i < bytes.length; i++) {
                int b = bytes[i] & 0xff;
                chars[2 * i] = HEX.charAt(b >>> 4);
                chars[2 * i + 1] = HEX.charAt(b & 15);
            }
            return new String(chars);
        } finally {
            Arrays.fill(chars, '\0');
        }
    }
}
