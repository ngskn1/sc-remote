package io.github.ngskn1.scremote;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Saved passwords: AES-GCM with a key that stays in Android's keystore (it can't be read out, not even by this app). */
final class Vault {
  private static final String KEY = "passwords";

  private static SecretKey key() throws Exception {
    KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
    ks.load(null);
    SecretKey k = (SecretKey) ks.getKey(KEY, null);
    if (k != null) return k;
    KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    g.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT).setKeySize(256)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
    return g.generateKey();
  }

  static String encrypt(String s) throws Exception {
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE, key());
    byte[] iv = c.getIV(), ct = c.doFinal(s.getBytes(StandardCharsets.UTF_8)), all = new byte[1 + iv.length + ct.length];
    all[0] = (byte) iv.length;
    System.arraycopy(iv, 0, all, 1, iv.length);
    System.arraycopy(ct, 0, all, 1 + iv.length, ct.length);
    return Base64.encodeToString(all, Base64.NO_WRAP);
  }

  static String decrypt(String s) throws Exception {
    byte[] all = Base64.decode(s, Base64.DEFAULT);
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 1, all[0]));
    return new String(c.doFinal(all, 1 + all[0], all.length - 1 - all[0]), StandardCharsets.UTF_8);
  }
}
