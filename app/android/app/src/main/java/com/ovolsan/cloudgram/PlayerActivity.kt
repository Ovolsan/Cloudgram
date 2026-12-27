// Cloudgram — native player for files streamed by the local media server
// (http://localhost:<port>/stream/...). Started by MainActivity.openMediaStream.
// Uses the framework VideoView, so no extra libraries are needed; it plays
// whatever the device's MediaPlayer supports (MP4/H.264/H.265, WebM, MP3, AAC…).

package com.ovolsan.cloudgram

import android.app.Activity
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import org.json.JSONObject

class PlayerActivity : Activity() {

    companion object {
        const val EXTRA_URL = "com.ovolsan.cloudgram.player.URL"
        const val EXTRA_TITLE = "com.ovolsan.cloudgram.player.TITLE"
        const val EXTRA_MIME = "com.ovolsan.cloudgram.player.MIME"
        const val EXTRA_MEDIA_ID = "com.ovolsan.cloudgram.player.MEDIA_ID"
        const val EXTRA_PREFERENCES = "com.ovolsan.cloudgram.player.PREFERENCES"
        private const val TAG = "CloudgramPlayer"
        private const val SAVE_INTERVAL_MS = 5_000L
        private const val RESUME_MIN_MS = 10_000L
        private const val COMPLETED_TAIL_MS = 15_000L
    }

    private lateinit var videoView: VideoView
    private val handler = Handler(Looper.getMainLooper())
    private var mediaId = ""
    private var title = ""
    private var storeTitle = true
    private var playbackSpeed = 1f
    private var durationMs = 0L
    private var completed = false
    private var prepared = false

    private val saver = object : Runnable {
        override fun run() {
            saveProgress()
            handler.postDelayed(this, SAVE_INTERVAL_MS)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val url = intent.getStringExtra(EXTRA_URL).orEmpty()
        mediaId = intent.getStringExtra(EXTRA_MEDIA_ID).orEmpty()
        title = intent.getStringExtra(EXTRA_TITLE).orEmpty()
        if (!url.startsWith("http://localhost:") || mediaId.isEmpty()) {
            finish()
            return
        }
        val preferences = try {
            JSONObject(intent.getStringExtra(EXTRA_PREFERENCES) ?: "{}")
        } catch (ignored: Exception) {
            JSONObject()
        }
        applyPreferences(preferences)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        videoView = VideoView(this)
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        root.addView(
            videoView,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER),
        )
        setContentView(root)
        hideSystemBars(root)

        val controller = MediaController(this)
        controller.setAnchorView(videoView)
        videoView.setMediaController(controller)
        videoView.setOnPreparedListener { player -> onPrepared(player, savedInstanceState) }
        videoView.setOnCompletionListener {
            completed = true
            saveProgress()
            finish()
        }
        videoView.setOnErrorListener { _, what, extra ->
            Log.w(TAG, "Playback error $what/$extra")
            Toast.makeText(
                this,
                MainActivity.tr("This file cannot be played here.", "Этот файл нельзя воспроизвести здесь."),
                Toast.LENGTH_LONG,
            ).show()
            finish()
            true
        }
        videoView.setVideoURI(Uri.parse(url))
    }

    private fun applyPreferences(preferences: JSONObject) {
        if (preferences.optBoolean("privacyScreen", false)) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
        // With private metadata on, the file name is kept out of the history store.
        storeTitle = !preferences.optBoolean("privateMetadata", true)
        playbackSpeed = preferences.optDouble("playbackSpeed", 1.0).toFloat().coerceIn(0.25f, 4f)
        requestedOrientation = when (preferences.optString("orientation", "auto")) {
            "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
        // "subtitleScale" has no effect: VideoView shows no sidecar subtitles.
    }

    private fun onPrepared(player: MediaPlayer, savedInstanceState: Bundle?) {
        prepared = true
        durationMs = player.duration.toLong().coerceAtLeast(0L)
        if (playbackSpeed != 1f) {
            try {
                player.playbackParams = player.playbackParams.setSpeed(playbackSpeed)
            } catch (error: Exception) {
                Log.w(TAG, "Playback speed not supported", error)
            }
        }
        val resumeAt = savedInstanceState?.getLong("positionMs")
            ?: PlaybackHistory.find(this, mediaId)?.takeIf { !it.completed }?.positionMs
            ?: 0L
        if (resumeAt >= RESUME_MIN_MS && (durationMs == 0L || resumeAt < durationMs - COMPLETED_TAIL_MS)) {
            videoView.seekTo(resumeAt.toInt())
        }
        videoView.start()
        handler.removeCallbacks(saver)
        handler.postDelayed(saver, SAVE_INTERVAL_MS)
    }

    private fun saveProgress() {
        if (!prepared || mediaId.isEmpty()) return
        val position = if (completed) durationMs else videoView.currentPosition.toLong().coerceAtLeast(0L)
        val done = completed || (durationMs > 0 && position >= durationMs - COMPLETED_TAIL_MS)
        PlaybackHistory.record(
            this,
            PlaybackHistory.Entry(
                mediaId = mediaId,
                title = if (storeTitle) title.take(512) else "",
                positionMs = position,
                durationMs = durationMs,
                completed = done,
                lastPlayedAt = System.currentTimeMillis(),
            ),
        )
    }

    @Suppress("DEPRECATION")
    private fun hideSystemBars(view: View) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let {
                it.hide(android.view.WindowInsets.Type.systemBars())
                it.systemBarsBehavior = android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            view.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (prepared) outState.putLong("positionMs", videoView.currentPosition.toLong())
    }

    override fun onPause() {
        super.onPause()
        handler.removeCallbacks(saver)
        saveProgress()
        if (prepared) videoView.pause()
    }

    override fun onResume() {
        super.onResume()
        if (prepared) {
            videoView.start()
            handler.removeCallbacks(saver)
            handler.postDelayed(saver, SAVE_INTERVAL_MS)
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(saver)
        if (::videoView.isInitialized) videoView.stopPlayback()
        MainActivity.notifyPlaybackHistoryChanged()
        super.onDestroy()
    }
}
