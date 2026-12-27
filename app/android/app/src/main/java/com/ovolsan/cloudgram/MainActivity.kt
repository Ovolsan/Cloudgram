// Cloudgram — Android bridge for the Rust backend.
//
// Every method in the companion object marked @JvmStatic is called from Rust
// through JNI (see app/src-tauri/src/jni_cache.rs and the callers listed in
// app/android/README.md). Their names and signatures must not change without
// changing the Rust side too. They are called from Rust worker threads, never
// from the Android main thread, so blocking work here is allowed; anything that
// touches views is posted to the main thread.

package com.ovolsan.cloudgram

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.UiModeManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.media.MediaScannerConnection
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.enableEdgeToEdge
import androidx.annotation.RequiresApi
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

class MainActivity : TauriActivity() {

    private var lockOverlay: View? = null
    private var locked = false
    private var autoPromptPending = false
    private var authInProgress = false
    private var backgroundSince = 0L
    private var environmentReceiver: BroadcastReceiver? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        appContext = applicationContext
        activityRef = WeakReference(this)
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        applyPrivacyFlags()
        registerEnvironmentCallbacks()
        cleanupStaleCopies()
        if (savedInstanceState == null) {
            handleIncomingIntent(intent)
            if (prefs(this).getBoolean(PREF_LOCK, false) && isDeviceAuthenticationAvailable()) {
                lock()
            }
        }
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        webViewRef = WeakReference(webView)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        val since = backgroundSince
        backgroundSince = 0L
        if (since == 0L || locked) return
        val settings = prefs(this)
        if (!settings.getBoolean(PREF_LOCK, false) || !isDeviceAuthenticationAvailable()) return
        val timeoutMs = settings.getInt(PREF_LOCK_TIMEOUT, 0).coerceIn(0, 240) * 60_000L
        if (SystemClock.elapsedRealtime() - since >= maxOf(timeoutMs, MIN_LOCK_GRACE_MS)) lock()
    }

    override fun onResume() {
        super.onResume()
        activityRef = WeakReference(this)
        if (locked && autoPromptPending && !authInProgress) {
            autoPromptPending = false
            promptUnlock()
        }
        dispatchEnvironmentChange()
    }

    override fun onStop() {
        super.onStop()
        // The credential screen of BiometricPrompt (API < 30) and configuration
        // changes stop the activity too; neither counts as leaving the app.
        if (!authInProgress && !isChangingConfigurations) {
            backgroundSince = SystemClock.elapsedRealtime()
        }
    }

    override fun onDestroy() {
        unregisterEnvironmentCallbacks()
        if (activityRef?.get() === this) activityRef = null
        super.onDestroy()
    }

    // ── Privacy and app lock ────────────────────────────────────────────────

    internal fun applyPrivacyFlags() {
        if (prefs(this).getBoolean(PREF_PRIVACY_SCREEN, false)) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    private fun lock() {
        locked = true
        autoPromptPending = true
        if (lockOverlay == null) {
            val overlay = buildLockOverlay()
            // Added to the decor view, so it stays above the WebView even when
            // the WebView is attached later with setContentView.
            (window.decorView as ViewGroup).addView(
                overlay,
                ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
            )
            lockOverlay = overlay
        }
        if (lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED) && !authInProgress) {
            autoPromptPending = false
            promptUnlock()
        }
    }

    private fun unlock() {
        locked = false
        autoPromptPending = false
        lockOverlay?.let { (it.parent as? ViewGroup)?.removeView(it) }
        lockOverlay = null
    }

    private fun promptUnlock() {
        if (!locked || authInProgress) return
        authInProgress = true
        showAuthenticationPrompt(tr("Unlock Cloudgram", "Разблокируйте Cloudgram")) { ok ->
            authInProgress = false
            if (ok) unlock()
        }
    }

    private fun buildLockOverlay(): View {
        val dp = { value: Int ->
            TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
        }
        val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(32), dp(32), dp(32), dp(32))
        }
        column.addView(TextView(this).apply {
            text = tr("Cloudgram is locked", "Cloudgram заблокирован")
            textSize = 20f
            gravity = Gravity.CENTER
            setTextColor(if (dark) Color.WHITE else Color.BLACK)
        })
        column.addView(Button(this).apply {
            text = tr("Unlock", "Разблокировать")
            setOnClickListener { promptUnlock() }
        }, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = dp(24) })
        return FrameLayout(this).apply {
            setBackgroundColor(if (dark) Color.rgb(16, 18, 22) else Color.rgb(245, 246, 248))
            isClickable = true
            isFocusable = true
            addView(column, FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
                Gravity.CENTER,
            ))
        }
    }

    /** Shows BiometricPrompt (biometrics or the device PIN/pattern/password). Main thread only. */
    internal fun showAuthenticationPrompt(reason: String, onResult: (Boolean) -> Unit) {
        val delivered = AtomicBoolean(false)
        val deliver = { ok: Boolean -> if (delivered.compareAndSet(false, true)) onResult(ok) }
        if (isFinishing || isDestroyed) {
            deliver(false)
            return
        }
        try {
            val prompt = BiometricPrompt(
                this,
                ContextCompat.getMainExecutor(this),
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        deliver(true)
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        deliver(false)
                    }
                    // onAuthenticationFailed is one rejected attempt; the prompt stays open.
                },
            )
            val info = BiometricPrompt.PromptInfo.Builder()
                .setTitle("Cloudgram")
                .setSubtitle(reason.take(160))
                .setAllowedAuthenticators(AUTHENTICATORS)
                .build()
            prompt.authenticate(info)
        } catch (error: Exception) {
            Log.w(TAG, "BiometricPrompt failed", error)
            deliver(false)
        }
    }

    // ── Shared files (ACTION_SEND / ACTION_SEND_MULTIPLE) ───────────────────

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        val uris = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(
                IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java),
            )
            Intent.ACTION_SEND_MULTIPLE ->
                IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            else -> return
        }.ifEmpty {
            val clip = intent.clipData ?: return
            (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
        }
        // Do not process the same share again when the intent is re-read.
        intent.action = null
        if (uris.isEmpty()) return
        val context = applicationContext
        ioExecutor.execute {
            var added = 0
            for (uri in uris) {
                val copied = copyUriToDirectory(context, uri, File(context.cacheDir, SHARED_DIR))
                if (copied != null) {
                    putSharedEntry(SharedEntry(uri.toString(), copied.absolutePath, copied.name, copied.length()))
                    added++
                } else {
                    Log.w(TAG, "Unable to copy shared item $uri")
                }
            }
            if (added > 0) {
                pendingShareCount.addAndGet(added)
                // Hands the count to the page if it is loaded; otherwise the page
                // reads it on mount through cmd_get_pending_share_count.
                evaluateInWebView(
                    "(function(){try{var t=window.__TAURI_INTERNALS__;if(!t||!t.invoke)return;" +
                        "t.invoke('cmd_get_pending_share_count').then(function(c){if(c>0){" +
                        "t.invoke('plugin:event|emit',{event:'share-received',payload:{count:c}});}})" +
                        ".catch(function(){});}catch(e){}})();",
                )
            }
        }
    }

    // ── Environment (network, battery) change notifications ─────────────────

    private fun registerEnvironmentCallbacks() {
        val context = applicationContext
        try {
            val connectivity = context.getSystemService(ConnectivityManager::class.java)
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) = dispatchEnvironmentChange()
                override fun onLost(network: Network) = dispatchEnvironmentChange()
                override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) =
                    dispatchEnvironmentChange()
            }
            connectivity?.registerDefaultNetworkCallback(callback)
            networkCallback = callback
        } catch (error: Exception) {
            Log.w(TAG, "Network callback unavailable", error)
        }
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = dispatchEnvironmentChange()
        }
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_POWER_CONNECTED)
            addAction(Intent.ACTION_POWER_DISCONNECTED)
            addAction(Intent.ACTION_BATTERY_LOW)
            addAction(Intent.ACTION_BATTERY_OKAY)
            addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
        }
        try {
            ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
            environmentReceiver = receiver
        } catch (error: Exception) {
            Log.w(TAG, "Battery receiver unavailable", error)
        }
    }

    private fun unregisterEnvironmentCallbacks() {
        val context = applicationContext
        networkCallback?.let {
            try {
                context.getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(it)
            } catch (ignored: Exception) {
            }
        }
        networkCallback = null
        environmentReceiver?.let {
            try {
                context.unregisterReceiver(it)
            } catch (ignored: Exception) {
            }
        }
        environmentReceiver = null
    }

    private fun cleanupStaleCopies() {
        val context = applicationContext
        ioExecutor.execute {
            val cutoff = System.currentTimeMillis() - TimeUnit.DAYS.toMillis(1)
            for (name in listOf(PICKED_DIR, OPEN_DIR)) {
                File(context.cacheDir, name).listFiles()?.forEach { child ->
                    if (child.lastModified() < cutoff) child.deleteRecursively()
                }
            }
        }
    }

    companion object {
        private const val TAG = "Cloudgram"
        private const val PREFS = "cloudgram_bridge"
        private const val PREF_LOCK = "privacy.lock"
        private const val PREF_PRIVACY_SCREEN = "privacy.screen"
        private const val PREF_LOCK_TIMEOUT = "privacy.lockTimeoutMinutes"
        private const val PREF_WIFI_ONLY = "transfer.wifiOnly"
        private const val PREF_ALLOW_ROAMING = "transfer.allowRoaming"
        private const val PREF_REQUIRE_CHARGING = "transfer.requireCharging"
        private const val PREF_PAUSE_LOW_BATTERY = "transfer.pauseOnLowBattery"
        private const val SHARED_DIR = "shared"
        private const val PICKED_DIR = "picked"
        private const val OPEN_DIR = "open-external"
        private const val SHARED_INDEX = "shared-index.json"
        private const val DOWNLOAD_SUBDIR = "Cloudgram"
        private const val MIN_LOCK_GRACE_MS = 15_000L
        private const val LOW_STORAGE_BYTES = 512L * 1024 * 1024
        private const val LOW_BATTERY_PERCENT = 15
        private const val REQUEST_NOTIFICATIONS = 4101
        private const val REQUEST_STORAGE = 4102
        private const val AUTHENTICATORS =
            BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL

        @Volatile
        private var appContext: Context? = null

        @Volatile
        private var activityRef: WeakReference<MainActivity>? = null

        @Volatile
        private var webViewRef: WeakReference<WebView>? = null

        private val mainHandler = Handler(Looper.getMainLooper())
        private val ioExecutor = Executors.newSingleThreadExecutor()
        private val pendingShareCount = AtomicInteger(0)
        private val pendingTransferAction = AtomicReference("")
        private val notificationPermissionAsked = AtomicBoolean(false)
        private val sharedLock = Any()
        private var sharedEntries: LinkedHashMap<String, SharedEntry>? = null
        private val environmentDispatchScheduled = AtomicBoolean(false)

        private class SharedEntry(val uri: String, val path: String, val name: String, val size: Long)

        private fun requireContext(): Context =
            appContext ?: throw IllegalStateException("Cloudgram activity is not created yet")

        private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        internal fun tr(english: String, russian: String): String =
            when (Locale.getDefault().language) {
                "ru", "uk", "be", "kk" -> russian
                else -> english
            }

        // ── Secure storage (Android Keystore) ──────────────────────────────

        /** Returns "" when nothing is stored; throws when a stored value cannot be read. */
        @JvmStatic
        fun getSupporterSecret(account: String): String = SecretStore.get(requireContext(), account)

        @JvmStatic
        fun putSupporterSecret(account: String, secret: String): Boolean =
            appContext?.let { SecretStore.put(it, account, secret) } ?: false

        @JvmStatic
        fun deleteSupporterSecret(account: String): Boolean =
            appContext?.let { SecretStore.delete(it, account) } ?: false

        // ── Device authentication and privacy ─────────────────────────────

        @JvmStatic
        fun isDeviceAuthenticationAvailable(): Boolean {
            val context = appContext ?: return false
            return try {
                BiometricManager.from(context).canAuthenticate(AUTHENTICATORS) == BiometricManager.BIOMETRIC_SUCCESS ||
                    (context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isDeviceSecure
            } catch (error: Exception) {
                false
            }
        }

        /** Blocks the calling (worker) thread until the user finishes the prompt. */
        @JvmStatic
        fun authenticateForSensitiveAction(reason: String): Boolean {
            if (Looper.myLooper() == Looper.getMainLooper()) return false
            val result = runOnMainBlocking(TimeUnit.MINUTES.toMillis(3), false) { done ->
                val activity = activityRef?.get()
                if (activity == null) {
                    done(false)
                } else {
                    activity.authInProgress = true
                    activity.showAuthenticationPrompt(reason) { ok ->
                        activity.authInProgress = false
                        done(ok)
                    }
                }
            }
            return result
        }

        /** Returns whether device authentication is available, so the page can turn its lock off. */
        @JvmStatic
        fun configurePrivacy(biometricLock: Boolean, privacyScreen: Boolean, timeoutMinutes: Int): Boolean {
            val context = appContext ?: return false
            val available = isDeviceAuthenticationAvailable()
            prefs(context).edit()
                .putBoolean(PREF_LOCK, biometricLock && available)
                .putBoolean(PREF_PRIVACY_SCREEN, privacyScreen)
                .putInt(PREF_LOCK_TIMEOUT, timeoutMinutes.coerceIn(0, 240))
                .apply()
            mainHandler.post { activityRef?.get()?.applyPrivacyFlags() }
            return available
        }

        // ── Network and transfer conditions ───────────────────────────────

        @JvmStatic
        fun isNetworkAvailable(): Boolean {
            val context = appContext ?: return true
            return try {
                val connectivity = context.getSystemService(ConnectivityManager::class.java) ?: return true
                val network = connectivity.activeNetwork ?: return false
                connectivity.getNetworkCapabilities(network)
                    ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
            } catch (error: Exception) {
                true
            }
        }

        @JvmStatic
        fun configureTransferRecovery(
            wifiOnly: Boolean,
            allowRoaming: Boolean,
            requireCharging: Boolean,
            pauseOnLowBattery: Boolean,
        ) {
            val context = appContext ?: return
            prefs(context).edit()
                .putBoolean(PREF_WIFI_ONLY, wifiOnly)
                .putBoolean(PREF_ALLOW_ROAMING, allowRoaming)
                .putBoolean(PREF_REQUIRE_CHARGING, requireCharging)
                .putBoolean(PREF_PAUSE_LOW_BATTERY, pauseOnLowBattery)
                .apply()
        }

        @JvmStatic
        fun getTransferEnvironmentJson(): String = transferEnvironment(requireContext()).toString()

        private fun transferEnvironment(context: Context): JSONObject {
            val json = JSONObject()
            var connected = false
            var wifi = false
            var metered = false
            var roaming = false
            try {
                val connectivity = context.getSystemService(ConnectivityManager::class.java)
                val network = connectivity?.activeNetwork
                val caps = if (connectivity != null && network != null) connectivity.getNetworkCapabilities(network) else null
                if (connectivity != null && caps != null) {
                    connected = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                    metered = connectivity.isActiveNetworkMetered
                    // Only a mobile network can roam; VPN and Wi-Fi networks lack the flag.
                    val cellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
                    roaming = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        cellular && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING)
                    } else {
                        @Suppress("DEPRECATION")
                        connectivity.activeNetworkInfo?.isRoaming == true
                    }
                }
            } catch (error: Exception) {
                connected = true
            }
            var charging = false
            var batteryLow = false
            try {
                val battery = context.getSystemService(BatteryManager::class.java)
                charging = battery?.isCharging == true
                val level = battery?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: 100
                batteryLow = !charging && level in 0..LOW_BATTERY_PERCENT
            } catch (ignored: Exception) {
            }
            val freeBytes = try {
                StatFs(context.filesDir.absolutePath).availableBytes.coerceAtLeast(0L)
            } catch (ignored: Exception) {
                0L
            }
            val power = context.getSystemService(PowerManager::class.java)
            val activityManager = context.getSystemService(ActivityManager::class.java)
            json.put("connected", connected)
            json.put("wifi", wifi)
            json.put("metered", metered)
            json.put("roaming", roaming)
            json.put("charging", charging)
            json.put("batteryLow", batteryLow)
            json.put("storageLow", freeBytes < LOW_STORAGE_BYTES)
            json.put("freeBytes", freeBytes)
            json.put("powerSaveMode", power?.isPowerSaveMode == true)
            json.put(
                "backgroundRestricted",
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && activityManager?.isBackgroundRestricted == true,
            )
            json.put("isTelevision", isTelevision(context))
            return json
        }

        private fun isTelevision(context: Context): Boolean {
            val uiMode = context.getSystemService(UiModeManager::class.java)
            return uiMode?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION ||
                context.packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
        }

        internal fun dispatchEnvironmentChange() {
            // Coalesce bursts of network/battery callbacks into one page event.
            if (!environmentDispatchScheduled.compareAndSet(false, true)) return
            mainHandler.postDelayed({
                environmentDispatchScheduled.set(false)
                val context = appContext ?: return@postDelayed
                ioExecutor.execute {
                    val detail = try {
                        transferEnvironment(context).toString()
                    } catch (ignored: Exception) {
                        "null"
                    }
                    evaluateInWebView(
                        "window.dispatchEvent(new CustomEvent('android-environment-change',{detail:$detail}));",
                    )
                }
            }, 400)
        }

        // ── Transfer notification actions ─────────────────────────────────

        /** Called by UploadForegroundService for notification buttons and the Android 15 time limit. */
        internal fun postTransferAction(action: String) {
            pendingTransferAction.set(action)
            evaluateInWebView(
                "(function(){try{var t=window.__TAURI_INTERNALS__;if(!t||!t.invoke)return;" +
                    "t.invoke('cmd_get_pending_android_transfer_action').then(function(a){if(a){" +
                    "window.dispatchEvent(new CustomEvent('android-transfer-action',{detail:a}));}})" +
                    ".catch(function(){});}catch(e){}})();",
            )
        }

        /** One of "pause", "resume", "cancel", "timeout", or "" when nothing is pending. */
        @JvmStatic
        fun getAndClearPendingTransferAction(): String = pendingTransferAction.getAndSet("") ?: ""

        internal fun ensureNotificationPermission() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
            val context = appContext ?: return
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
            ) {
                return
            }
            if (!notificationPermissionAsked.compareAndSet(false, true)) return
            mainHandler.post {
                activityRef?.get()?.let {
                    ActivityCompat.requestPermissions(it, arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
                }
            }
        }

        // ── Shared-file cache ─────────────────────────────────────────────

        @JvmStatic
        fun getAndClearShareCount(): Int = pendingShareCount.getAndSet(0)

        /** Path of a shared item already copied into the cache, or null. */
        @JvmStatic
        fun getCachedPath(uri: String): String? {
            val context = appContext ?: return null
            synchronized(sharedLock) {
                val entry = loadShared(context)[uri] ?: return null
                return entry.path.takeIf { File(it).isFile }
            }
        }

        /** JSON array of {uri, cached_path, file_name, file_size} for shared items still in the cache. */
        @JvmStatic
        fun listCachedFiles(): String {
            val context = appContext ?: return "[]"
            val array = JSONArray()
            synchronized(sharedLock) {
                val entries = loadShared(context)
                val missing = entries.values.filter { !File(it.path).isFile }
                if (missing.isNotEmpty()) {
                    missing.forEach { entries.remove(it.uri) }
                    saveShared(context, entries)
                }
                for (entry in entries.values) {
                    array.put(
                        JSONObject()
                            .put("uri", entry.uri)
                            .put("cached_path", entry.path)
                            .put("file_name", entry.name)
                            .put("file_size", File(entry.path).length().coerceAtLeast(0L)),
                    )
                }
            }
            return array.toString()
        }

        /** Forgets one shared item and deletes its cached copy. */
        @JvmStatic
        fun removeCachedPath(uri: String) {
            val context = appContext ?: return
            synchronized(sharedLock) {
                val entries = loadShared(context)
                val entry = entries.remove(uri) ?: return
                saveShared(context, entries)
                val file = File(entry.path)
                val sharedRoot = File(context.cacheDir, SHARED_DIR).canonicalFile
                val parent = file.parentFile
                file.delete()
                if (parent != null && parent.canonicalFile.parentFile == sharedRoot) parent.delete()
            }
        }

        private fun putSharedEntry(entry: SharedEntry) {
            val context = appContext ?: return
            synchronized(sharedLock) {
                val entries = loadShared(context)
                entries[entry.uri] = entry
                saveShared(context, entries)
            }
        }

        private fun loadShared(context: Context): LinkedHashMap<String, SharedEntry> {
            sharedEntries?.let { return it }
            val entries = LinkedHashMap<String, SharedEntry>()
            try {
                val index = File(File(context.cacheDir, SHARED_DIR), SHARED_INDEX)
                if (index.isFile) {
                    val array = JSONArray(index.readText())
                    for (i in 0 until array.length()) {
                        val item = array.getJSONObject(i)
                        val entry = SharedEntry(
                            item.getString("uri"),
                            item.getString("path"),
                            item.getString("name"),
                            item.optLong("size"),
                        )
                        entries[entry.uri] = entry
                    }
                }
            } catch (error: Exception) {
                Log.w(TAG, "Shared-file index unreadable", error)
            }
            sharedEntries = entries
            return entries
        }

        private fun saveShared(context: Context, entries: Map<String, SharedEntry>) {
            try {
                val dir = File(context.cacheDir, SHARED_DIR).apply { mkdirs() }
                val array = JSONArray()
                entries.values.forEach {
                    array.put(JSONObject().put("uri", it.uri).put("path", it.path).put("name", it.name).put("size", it.size))
                }
                val tmp = File(dir, "$SHARED_INDEX.tmp")
                tmp.writeText(array.toString())
                if (!tmp.renameTo(File(dir, SHARED_INDEX))) tmp.delete()
            } catch (error: Exception) {
                Log.w(TAG, "Shared-file index not saved", error)
            }
        }

        // ── Content URIs ──────────────────────────────────────────────────

        /**
         * Copies a content:// (or file) URI into the app cache and returns the local path,
         * or "" on failure. ContentResolver is thread-safe; the copy runs on the calling
         * worker thread so a large file never blocks the UI thread.
         */
        @JvmStatic
        fun getLocalFileFromUri(uriString: String): String {
            val context = appContext ?: return ""
            for (candidate in uriCandidates(uriString)) {
                if (!candidate.startsWith("content://") && !candidate.startsWith("file://")) {
                    val file = File(candidate)
                    if (file.isFile && file.length() > 0) return file.absolutePath
                    continue
                }
                val copied = copyUriToDirectory(context, Uri.parse(candidate), File(context.cacheDir, PICKED_DIR))
                if (copied != null) return copied.absolutePath
            }
            return ""
        }

        private fun uriCandidates(raw: String): List<String> {
            val decoded = try {
                Uri.decode(raw)
            } catch (ignored: Exception) {
                raw
            }
            val candidates = linkedSetOf(raw.trim())
            if (decoded.startsWith("content://")) {
                // Some pickers hand over an already-escaped URI string; try the decoded form too.
                candidates.add(decoded)
            }
            val stripped = decoded.removePrefix("file://").removePrefix("raw:")
            if (!stripped.startsWith("content://")) candidates.add(stripped)
            return candidates.toList()
        }

        /** Copies [uri] to [root]/<uuid>/<display name>; returns the file or null. */
        private fun copyUriToDirectory(context: Context, uri: Uri, root: File): File? {
            val directory = File(root, UUID.randomUUID().toString())
            return try {
                val name = safeFileName(displayName(context, uri) ?: uri.lastPathSegment ?: "shared-file")
                if (!directory.mkdirs()) return null
                val target = File(directory, name)
                val input = context.contentResolver.openInputStream(uri)
                if (input == null) {
                    directory.deleteRecursively()
                    return null
                }
                input.use { source ->
                    FileOutputStream(target).use { sink -> source.copyTo(sink, 1 shl 16) }
                }
                if (target.length() <= 0L) {
                    directory.deleteRecursively()
                    null
                } else {
                    target
                }
            } catch (error: Exception) {
                Log.w(TAG, "Copy of $uri failed", error)
                directory.deleteRecursively()
                null
            }
        }

        private fun displayName(context: Context, uri: Uri): String? {
            if (uri.scheme == "file") return uri.path?.let { File(it).name }
            return try {
                context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                    val column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (column >= 0 && cursor.moveToFirst()) cursor.getString(column) else null
                }
            } catch (ignored: Exception) {
                null
            }
        }

        private fun safeFileName(raw: String): String {
            val cleaned = raw.substringAfterLast('/').substringAfterLast('\\')
                .filter { it >= ' ' && it != ':' && it != '*' && it != '?' && it != '"' && it != '<' && it != '>' && it != '|' }
                .trim().trim('.')
            val name = cleaned.ifEmpty { "file" }
            if (name.length <= 180) return name
            val dot = name.lastIndexOf('.')
            val extension = if (dot > 0 && name.length - dot <= 16) name.substring(dot) else ""
            return name.take(180 - extension.length) + extension
        }

        // ── Downloads (MediaStore) ────────────────────────────────────────

        /** Copies a verified cache file into Downloads/Cloudgram. The cache file is left in place. */
        @JvmStatic
        fun saveFileToPublicDownloads(cachePath: String, fileName: String, mimeType: String): Boolean {
            val context = appContext ?: return false
            val source = File(cachePath)
            if (!source.isFile) return false
            val name = safeFileName(fileName)
            val mime = mimeType.ifBlank { "application/octet-stream" }
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                saveWithMediaStore(context, source, name, mime)
            } else {
                saveToLegacyDownloads(context, source, name, mime)
            }
        }

        @RequiresApi(Build.VERSION_CODES.Q)
        private fun saveWithMediaStore(context: Context, source: File, name: String, mime: String): Boolean {
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/$DOWNLOAD_SUBDIR")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val item = try {
                resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            } catch (error: Exception) {
                Log.w(TAG, "MediaStore insert failed", error)
                null
            } ?: return false
            return try {
                val written = resolver.openOutputStream(item, "w")?.use { sink ->
                    source.inputStream().use { it.copyTo(sink, 1 shl 16) }
                } ?: -1L
                if (written != source.length()) throw IllegalStateException("short write: $written")
                values.clear()
                values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                resolver.update(item, values, null, null)
                true
            } catch (error: Exception) {
                Log.w(TAG, "MediaStore copy failed", error)
                try {
                    resolver.delete(item, null, null)
                } catch (ignored: Exception) {
                }
                false
            }
        }

        private fun saveToLegacyDownloads(context: Context, source: File, name: String, mime: String): Boolean {
            val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
                PackageManager.PERMISSION_GRANTED
            @Suppress("DEPRECATION")
            val directory = if (granted) {
                File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), DOWNLOAD_SUBDIR)
            } else {
                // Ask once for next time; meanwhile keep the file in the app's own Downloads folder.
                mainHandler.post {
                    activityRef?.get()?.let {
                        ActivityCompat.requestPermissions(it, arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), REQUEST_STORAGE)
                    }
                }
                context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return false
            }
            return try {
                directory.mkdirs()
                val target = uniqueFile(directory, name)
                source.inputStream().use { input -> FileOutputStream(target).use { input.copyTo(it, 1 shl 16) } }
                if (target.length() != source.length()) {
                    target.delete()
                    return false
                }
                MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf(mime), null)
                true
            } catch (error: Exception) {
                Log.w(TAG, "Legacy download copy failed", error)
                false
            }
        }

        private fun uniqueFile(directory: File, name: String): File {
            var candidate = File(directory, name)
            if (!candidate.exists()) return candidate
            val dot = name.lastIndexOf('.')
            val stem = if (dot > 0) name.substring(0, dot) else name
            val extension = if (dot > 0) name.substring(dot) else ""
            var index = 1
            while (candidate.exists()) {
                candidate = File(directory, "$stem ($index)$extension")
                index++
            }
            return candidate
        }

        /** JSON {bytes, fileCount, measured} for the files this app saved to Downloads/Cloudgram. */
        @JvmStatic
        fun getDeviceDownloadsJson(): String {
            val context = appContext ?: return JSONObject().put("bytes", 0).put("fileCount", 0).put("measured", false).toString()
            var bytes = 0L
            var count = 0
            var measured = false
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    context.contentResolver.query(
                        MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                        arrayOf(MediaStore.MediaColumns.SIZE),
                        "${MediaStore.MediaColumns.RELATIVE_PATH} LIKE ? AND ${MediaStore.MediaColumns.OWNER_PACKAGE_NAME} = ?",
                        arrayOf("${Environment.DIRECTORY_DOWNLOADS}/$DOWNLOAD_SUBDIR/%", context.packageName),
                        null,
                    )?.use { cursor ->
                        val sizeColumn = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
                        while (cursor.moveToNext()) {
                            bytes += cursor.getLong(sizeColumn).coerceAtLeast(0L)
                            count++
                        }
                        measured = true
                    }
                } else {
                    @Suppress("DEPRECATION")
                    val roots = listOfNotNull(
                        File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), DOWNLOAD_SUBDIR),
                        context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS),
                    )
                    for (root in roots) {
                        root.walkTopDown().filter { it.isFile }.forEach {
                            bytes += it.length()
                            count++
                        }
                    }
                    measured = true
                }
            } catch (error: Exception) {
                Log.w(TAG, "Downloads summary unavailable", error)
            }
            return JSONObject().put("bytes", bytes).put("fileCount", count).put("measured", measured).toString()
        }

        // ── Opening files and media ───────────────────────────────────────

        @JvmStatic
        fun openFileExternally(path: String, mimeType: String): Boolean {
            val context = appContext ?: return false
            val uri = try {
                if (path.startsWith("content://")) {
                    Uri.parse(path)
                } else {
                    shareableUri(context, File(path.removePrefix("file://")))
                }
            } catch (error: Exception) {
                Log.w(TAG, "No shareable URI for $path", error)
                null
            } ?: return false
            return runOnMainBlocking(10_000, false) { done ->
                val launcher: Context = activityRef?.get() ?: context
                fun intentFor(type: String) = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, type)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    if (launcher !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                val opened = try {
                    launcher.startActivity(intentFor(mimeType.ifBlank { "*/*" }))
                    true
                } catch (ignored: ActivityNotFoundException) {
                    try {
                        launcher.startActivity(Intent.createChooser(intentFor("*/*"), null).apply {
                            if (launcher !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        })
                        true
                    } catch (error: Exception) {
                        Log.w(TAG, "No app can open $path", error)
                        false
                    }
                } catch (error: Exception) {
                    Log.w(TAG, "Opening $path failed", error)
                    false
                }
                done(opened)
            }
        }

        private fun shareableUri(context: Context, file: File): Uri? {
            if (!file.isFile) return null
            val authority = "${context.packageName}.fileprovider"
            return try {
                FileProvider.getUriForFile(context, authority, file)
            } catch (ignored: IllegalArgumentException) {
                // Outside the provider's roots (e.g. the app data directory): open a cache copy.
                val directory = File(File(context.cacheDir, OPEN_DIR), UUID.randomUUID().toString()).apply { mkdirs() }
                val copy = File(directory, safeFileName(file.name))
                file.copyTo(copy, overwrite = true)
                FileProvider.getUriForFile(context, authority, copy)
            }
        }

        @JvmStatic
        fun openMediaStream(url: String, title: String, mimeType: String, mediaId: String, preferencesJson: String): Boolean {
            val context = appContext ?: return false
            return runOnMainBlocking(10_000, false) { done ->
                val launcher: Context = activityRef?.get() ?: context
                val intent = Intent(launcher, PlayerActivity::class.java).apply {
                    putExtra(PlayerActivity.EXTRA_URL, url)
                    putExtra(PlayerActivity.EXTRA_TITLE, title)
                    putExtra(PlayerActivity.EXTRA_MIME, mimeType)
                    putExtra(PlayerActivity.EXTRA_MEDIA_ID, mediaId)
                    putExtra(PlayerActivity.EXTRA_PREFERENCES, preferencesJson)
                    if (launcher !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                done(
                    try {
                        launcher.startActivity(intent)
                        true
                    } catch (error: Exception) {
                        Log.w(TAG, "Player launch failed", error)
                        false
                    },
                )
            }
        }

        @JvmStatic
        fun getPlaybackHistory(): String = appContext?.let { PlaybackHistory.json(it) } ?: "[]"

        internal fun notifyPlaybackHistoryChanged() {
            evaluateInWebView("window.dispatchEvent(new CustomEvent('android-playback-history-change'));")
        }

        // ── Diagnostics ───────────────────────────────────────────────────

        @JvmStatic
        fun getSystemDiagnosticsJson(): String {
            val context = requireContext()
            val json = JSONObject()
            val packageInfo = try {
                context.packageManager.getPackageInfo(context.packageName, 0)
            } catch (ignored: Exception) {
                null
            }
            json.put("app", JSONObject().apply {
                put("package", context.packageName)
                put("versionName", packageInfo?.versionName ?: "")
                put(
                    "versionCode",
                    if (packageInfo == null) 0L else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        packageInfo.longVersionCode
                    } else {
                        @Suppress("DEPRECATION")
                        packageInfo.versionCode.toLong()
                    },
                )
                put("locale", Locale.getDefault().toLanguageTag())
            })
            json.put("device", JSONObject().apply {
                put("manufacturer", Build.MANUFACTURER)
                put("model", Build.MODEL)
                put("android", Build.VERSION.RELEASE)
                put("sdk", Build.VERSION.SDK_INT)
                put("abis", JSONArray(Build.SUPPORTED_ABIS.toList()))
                put("television", isTelevision(context))
            })
            json.put("webView", JSONObject().apply {
                val webViewPackage = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WebView.getCurrentWebViewPackage() else null
                put("package", webViewPackage?.packageName ?: "")
                put("version", webViewPackage?.versionName ?: "")
            })
            json.put("memory", JSONObject().apply {
                val info = ActivityManager.MemoryInfo()
                context.getSystemService(ActivityManager::class.java)?.getMemoryInfo(info)
                put("availableBytes", info.availMem)
                put("totalBytes", info.totalMem)
                put("lowMemory", info.lowMemory)
                put("heapMaxBytes", Runtime.getRuntime().maxMemory())
            })
            json.put("transferEnvironment", transferEnvironment(context))
            val settings = prefs(context)
            json.put("transferRecovery", JSONObject().apply {
                put("wifiOnly", settings.getBoolean(PREF_WIFI_ONLY, false))
                put("allowRoaming", settings.getBoolean(PREF_ALLOW_ROAMING, false))
                put("requireCharging", settings.getBoolean(PREF_REQUIRE_CHARGING, false))
                put("pauseOnLowBattery", settings.getBoolean(PREF_PAUSE_LOW_BATTERY, false))
                put("foregroundServiceRunning", UploadForegroundService.isRunning)
            })
            json.put("privacy", JSONObject().apply {
                put("appLock", settings.getBoolean(PREF_LOCK, false))
                put("privacyScreen", settings.getBoolean(PREF_PRIVACY_SCREEN, false))
                put("lockTimeoutMinutes", settings.getInt(PREF_LOCK_TIMEOUT, 0))
                put("deviceAuthenticationAvailable", isDeviceAuthenticationAvailable())
            })
            json.put("permissions", JSONObject().apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    put(
                        "notifications",
                        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                            PackageManager.PERMISSION_GRANTED,
                    )
                } else {
                    put("notifications", true)
                }
            })
            json.put("sharedFilesPending", JSONArray(listCachedFiles()).length())
            return json.toString()
        }

        // ── Helpers ───────────────────────────────────────────────────────

        private fun evaluateInWebView(script: String) {
            mainHandler.post {
                try {
                    webViewRef?.get()?.evaluateJavascript(script, null)
                } catch (error: Exception) {
                    Log.w(TAG, "WebView script failed", error)
                }
            }
        }

        /**
         * Runs [block] on the main thread and waits for it to call `done`. Must be
         * called from a worker thread; returns [fallback] on timeout.
         */
        private fun <T> runOnMainBlocking(timeoutMs: Long, fallback: T, block: (done: (T) -> Unit) -> Unit): T {
            val latch = CountDownLatch(1)
            val result = AtomicReference(fallback)
            val done: (T) -> Unit = { value ->
                result.set(value)
                latch.countDown()
            }
            if (Looper.myLooper() == Looper.getMainLooper()) {
                block(done)
                return result.get()
            }
            mainHandler.post {
                try {
                    block(done)
                } catch (error: Exception) {
                    Log.w(TAG, "Main-thread task failed", error)
                    latch.countDown()
                }
            }
            latch.await(timeoutMs, TimeUnit.MILLISECONDS)
            return result.get()
        }
    }
}
