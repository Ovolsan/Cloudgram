// Cloudgram — foreground service that keeps the process alive while files are
// uploaded or downloaded, with a progress notification and Pause/Resume/Cancel
// buttons. The static helpers are called from Rust (app/src-tauri/src/upload_service.rs):
//   startService(Context)                     (Landroid/content/Context;)V
//   updateService(Context, int, int, long, boolean)  (Landroid/content/Context;IIJZ)V
//   stopService(Context)                      (Landroid/content/Context;)V
// Notification buttons are handed to the page as "pause" / "resume" / "cancel";
// the Android 15 dataSync time limit is handed over as "timeout".

package com.ovolsan.cloudgram

import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.Locale

class UploadForegroundService : Service() {

    companion object {
        private const val TAG = "CloudgramTransfers"
        private const val CHANNEL_ID = "cloudgram_transfers"
        private const val NOTIFICATION_ID = 4107
        private const val WAKE_LOCK_TIMEOUT_MS = 6L * 60 * 60 * 1000
        private const val ACTION_START = "com.ovolsan.cloudgram.transfer.START"
        private const val ACTION_PAUSE = "com.ovolsan.cloudgram.transfer.PAUSE"
        private const val ACTION_RESUME = "com.ovolsan.cloudgram.transfer.RESUME"
        private const val ACTION_CANCEL = "com.ovolsan.cloudgram.transfer.CANCEL"

        @Volatile
        var isRunning = false
            private set

        @Volatile
        private var activeCount = 0

        @Volatile
        private var progressPercent = 0

        @Volatile
        private var speedBytesPerSecond = 0L

        @Volatile
        private var pausedState = false

        @JvmStatic
        fun startService(context: Context) {
            val app = context.applicationContext
            MainActivity.ensureNotificationPermission()
            val intent = Intent(app, UploadForegroundService::class.java).setAction(ACTION_START)
            try {
                ContextCompat.startForegroundService(app, intent)
            } catch (error: Exception) {
                // e.g. ForegroundServiceStartNotAllowedException when the app is already in the background.
                Log.w(TAG, "Unable to start the transfer service", error)
            }
        }

        // areNotificationsEnabled() is false while POST_NOTIFICATIONS is not granted.
        @SuppressLint("MissingPermission")
        @JvmStatic
        fun updateService(context: Context, active: Int, progress: Int, speed: Long, paused: Boolean) {
            activeCount = active.coerceAtLeast(0)
            progressPercent = progress.coerceIn(0, 100)
            speedBytesPerSecond = speed.coerceAtLeast(0L)
            pausedState = paused
            if (!isRunning) return
            val app = context.applicationContext
            try {
                if (NotificationManagerCompat.from(app).areNotificationsEnabled()) {
                    NotificationManagerCompat.from(app).notify(NOTIFICATION_ID, buildNotification(app))
                }
            } catch (error: SecurityException) {
                Log.w(TAG, "Notification update refused", error)
            }
        }

        @JvmStatic
        fun stopService(context: Context) {
            val app = context.applicationContext
            app.stopService(Intent(app, UploadForegroundService::class.java))
        }

        private fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val manager = context.getSystemService(NotificationManager::class.java) ?: return
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                CHANNEL_ID,
                MainActivity.tr("File transfers", "Передача файлов"),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = MainActivity.tr(
                    "Progress of Cloudgram uploads and downloads",
                    "Ход загрузки и скачивания файлов Cloudgram",
                )
                setShowBadge(false)
            }
            manager.createNotificationChannel(channel)
        }

        private fun buildNotification(context: Context): android.app.Notification {
            ensureChannel(context)
            val open = PendingIntent.getActivity(
                context,
                0,
                Intent(context, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val active = activeCount
            val progress = progressPercent
            val paused = pausedState
            val title = when {
                paused -> MainActivity.tr("Transfers paused", "Передача приостановлена")
                active > 0 -> MainActivity.tr("Transferring files: $active", "Передача файлов: $active")
                else -> MainActivity.tr("Preparing transfers", "Подготовка передачи")
            }
            val text = if (paused) {
                MainActivity.tr("Tap Resume to continue", "Нажмите «Продолжить», чтобы возобновить")
            } else {
                val speed = speedBytesPerSecond
                if (speed > 0) "$progress% · ${formatSpeed(speed)}" else "$progress%"
            }
            val builder = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(if (paused) android.R.drawable.ic_media_pause else android.R.drawable.stat_sys_upload)
                .setContentTitle(title)
                .setContentText(text)
                .setContentIntent(open)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            if (!paused) builder.setProgress(100, progress, active > 0 && progress == 0)
            if (paused) {
                builder.addAction(0, MainActivity.tr("Resume", "Продолжить"), actionIntent(context, ACTION_RESUME, 2))
            } else {
                builder.addAction(0, MainActivity.tr("Pause", "Пауза"), actionIntent(context, ACTION_PAUSE, 1))
            }
            builder.addAction(0, MainActivity.tr("Cancel", "Отменить"), actionIntent(context, ACTION_CANCEL, 3))
            return builder.build()
        }

        private fun actionIntent(context: Context, action: String, requestCode: Int): PendingIntent =
            PendingIntent.getService(
                context,
                requestCode,
                Intent(context, UploadForegroundService::class.java).setAction(action),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )

        private fun formatSpeed(bytesPerSecond: Long): String {
            val units = arrayOf("B/s", "KB/s", "MB/s", "GB/s")
            var value = bytesPerSecond.toDouble()
            var unit = 0
            while (value >= 1024 && unit < units.lastIndex) {
                value /= 1024
                unit++
            }
            return if (unit == 0) "${bytesPerSecond} ${units[0]}" else String.format(Locale.US, "%.1f %s", value, units[unit])
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PAUSE -> {
                pausedState = true
                MainActivity.postTransferAction("pause")
                refreshNotification()
            }
            ACTION_RESUME -> {
                pausedState = false
                MainActivity.postTransferAction("resume")
                refreshNotification()
            }
            ACTION_CANCEL -> MainActivity.postTransferAction("cancel")
            else -> startInForeground()
        }
        if (!isRunning) stopSelf(startId)
        return START_NOT_STICKY
    }

    private fun startInForeground() {
        try {
            val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(this), type)
            isRunning = true
            acquireWakeLock()
        } catch (error: Exception) {
            Log.w(TAG, "startForeground refused", error)
            isRunning = false
        }
    }

    @SuppressLint("MissingPermission")
    private fun refreshNotification() {
        if (!isRunning) return
        if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) return
        try {
            NotificationManagerCompat.from(this).notify(NOTIFICATION_ID, buildNotification(this))
        } catch (ignored: SecurityException) {
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val power = getSystemService(PowerManager::class.java) ?: return
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Cloudgram:transfers").apply {
            setReferenceCounted(false)
            acquire(WAKE_LOCK_TIMEOUT_MS)
        }
    }

    /** Android 15+: the daily dataSync allowance ran out; the service must stop now. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        MainActivity.postTransferAction("timeout")
        stopSelf()
    }

    override fun onDestroy() {
        isRunning = false
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
        super.onDestroy()
    }
}
