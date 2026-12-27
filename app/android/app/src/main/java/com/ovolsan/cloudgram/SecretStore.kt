// Cloudgram — small secret store for credentials the Rust side keeps outside
// the ordinary settings file (the Telegram API hash, supporter tokens).
//
// Each value is encrypted with AES-256-GCM under a non-exportable key in the
// Android Keystore and written to noBackupFilesDir, so it never ends up in a
// cloud/device backup that could not be decrypted on another phone.

package com.ovolsan.cloudgram

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal object SecretStore {
    private const val TAG = "CloudgramSecrets"
    private const val KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "cloudgram.secret-store.v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val DIRECTORY = "cloudgram-secrets"
    private const val FORMAT_VERSION: Byte = 1
    private val lock = Any()

    /** Returns "" when nothing is stored. Throws when a stored value cannot be decrypted. */
    fun get(context: Context, account: String): String = synchronized(lock) {
        val file = fileFor(context, account)
        if (!file.isFile) return ""
        val raw = Base64.decode(file.readText(), Base64.NO_WRAP)
        require(raw.size > 2 && raw[0] == FORMAT_VERSION) { "Unknown secret format" }
        val ivLength = raw[1].toInt()
        require(ivLength in 12..16 && raw.size > 2 + ivLength) { "Corrupt secret" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, existingKey() ?: error("Secret key is missing"), GCMParameterSpec(128, raw, 2, ivLength))
        cipher.updateAAD(account.toByteArray(Charsets.UTF_8))
        String(cipher.doFinal(raw, 2 + ivLength, raw.size - 2 - ivLength), Charsets.UTF_8)
    }

    fun put(context: Context, account: String, secret: String): Boolean = try {
        synchronized(lock) {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: createKey())
            cipher.updateAAD(account.toByteArray(Charsets.UTF_8))
            val iv = cipher.iv
            val encrypted = cipher.doFinal(secret.toByteArray(Charsets.UTF_8))
            val payload = ByteArray(2 + iv.size + encrypted.size)
            payload[0] = FORMAT_VERSION
            payload[1] = iv.size.toByte()
            System.arraycopy(iv, 0, payload, 2, iv.size)
            System.arraycopy(encrypted, 0, payload, 2 + iv.size, encrypted.size)
            val target = fileFor(context, account)
            val temporary = File(target.parentFile, target.name + ".tmp")
            temporary.writeText(Base64.encodeToString(payload, Base64.NO_WRAP))
            if (!temporary.renameTo(target)) {
                temporary.delete()
                false
            } else {
                true
            }
        }
    } catch (error: Exception) {
        Log.e(TAG, "Unable to save secret", error)
        false
    }

    /** Returns true when the value is gone (including when it never existed). */
    fun delete(context: Context, account: String): Boolean = try {
        synchronized(lock) {
            val file = fileFor(context, account)
            !file.exists() || file.delete()
        }
    } catch (error: Exception) {
        Log.e(TAG, "Unable to delete secret", error)
        false
    }

    private fun fileFor(context: Context, account: String): File {
        val directory = File(context.noBackupFilesDir, DIRECTORY)
        if (!directory.isDirectory) directory.mkdirs()
        val digest = MessageDigest.getInstance("SHA-256").digest(account.toByteArray(Charsets.UTF_8))
        val name = digest.joinToString("") { "%02x".format(it.toInt() and 0xff) }
        return File(directory, name)
    }

    private fun existingKey(): SecretKey? {
        val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        return (keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
    }

    private fun createKey(): SecretKey {
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }
}
