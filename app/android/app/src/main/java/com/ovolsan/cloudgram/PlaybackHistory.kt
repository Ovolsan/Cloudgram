// Cloudgram — "continue watching" history for the native player.
// The JSON shape matches AndroidPlaybackHistoryEntry in app/src-tauri/src/lib.rs
// (camelCase: mediaId, title, positionMs, durationMs, completed, lastPlayedAt).

package com.ovolsan.cloudgram

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

internal object PlaybackHistory {
    private const val PREFS = "cloudgram_playback"
    private const val KEY = "history"
    private const val MAX_ENTRIES = 200
    private val lock = Any()

    class Entry(
        val mediaId: String,
        val title: String,
        val positionMs: Long,
        val durationMs: Long,
        val completed: Boolean,
        val lastPlayedAt: Long,
    )

    fun json(context: Context): String = synchronized(lock) {
        val array = JSONArray()
        for (entry in load(context)) {
            array.put(
                JSONObject()
                    .put("mediaId", entry.mediaId)
                    .put("title", entry.title)
                    .put("positionMs", entry.positionMs.coerceAtLeast(0L))
                    .put("durationMs", entry.durationMs.coerceAtLeast(0L))
                    .put("completed", entry.completed)
                    .put("lastPlayedAt", entry.lastPlayedAt.coerceAtLeast(0L)),
            )
        }
        array.toString()
    }

    fun find(context: Context, mediaId: String): Entry? = synchronized(lock) {
        load(context).firstOrNull { it.mediaId == mediaId }
    }

    fun record(context: Context, entry: Entry) = synchronized(lock) {
        val entries = load(context).filterNot { it.mediaId == entry.mediaId }.toMutableList()
        entries.add(0, entry)
        save(context, entries.take(MAX_ENTRIES))
    }

    private fun load(context: Context): List<Entry> {
        val text = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return emptyList()
        return try {
            val array = JSONArray(text)
            (0 until array.length()).map { index ->
                val item = array.getJSONObject(index)
                Entry(
                    item.getString("mediaId"),
                    item.optString("title"),
                    item.optLong("positionMs"),
                    item.optLong("durationMs"),
                    item.optBoolean("completed"),
                    item.optLong("lastPlayedAt"),
                )
            }.sortedByDescending { it.lastPlayedAt }
        } catch (ignored: Exception) {
            emptyList()
        }
    }

    private fun save(context: Context, entries: List<Entry>) {
        val array = JSONArray()
        entries.forEach {
            array.put(
                JSONObject()
                    .put("mediaId", it.mediaId)
                    .put("title", it.title)
                    .put("positionMs", it.positionMs)
                    .put("durationMs", it.durationMs)
                    .put("completed", it.completed)
                    .put("lastPlayedAt", it.lastPlayedAt),
            )
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, array.toString()).apply()
    }
}
