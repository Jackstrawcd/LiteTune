package com.litetune.player

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.media.audiofx.PresetReverb
import android.media.audiofx.Virtualizer
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import androidx.media.session.MediaButtonReceiver
import androidx.media3.common.AudioAttributes
import androidx.media3.common.AuxEffectInfo
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import kotlin.math.ln

class CarMediaService : Service() {

    companion object {
        private const val CHANNEL_ID = "litetune_media_playback_v2"
        private const val NOTIFICATION_ID = 1001

        const val ACTION_PLAY_URL = "com.litetune.player.PLAY_URL"
        const val ACTION_PAUSE = "com.litetune.player.PAUSE"
        const val ACTION_RESUME = "com.litetune.player.RESUME"
        const val ACTION_TOGGLE = "com.litetune.player.TOGGLE"
        const val ACTION_NEXT = "com.litetune.player.NEXT"
        const val ACTION_PREV = "com.litetune.player.PREV"
        const val ACTION_SEEK = "com.litetune.player.SEEK"
        const val ACTION_VOLUME = "com.litetune.player.VOLUME"
        const val ACTION_BT_LYRIC_MODE = "com.litetune.player.BT_LYRIC_MODE"
        const val ACTION_BT_LYRIC_LINE = "com.litetune.player.BT_LYRIC_LINE"
        const val ACTION_AUDIO_EFFECT = "com.litetune.player.AUDIO_EFFECT"
        const val ACTION_SET_SPEED = "com.litetune.player.SET_SPEED"
        const val ACTION_QUEUE_NEXT = "com.litetune.player.QUEUE_NEXT"
        const val ACTION_CLEAR_NEXT = "com.litetune.player.CLEAR_NEXT"
        const val ACTION_STATUS_BAR_LYRIC = "com.litetune.player.STATUS_BAR_LYRIC"

        // Standard Flyme / AOSP status-bar ticker flags (ignored harmlessly on unsupported ROMs)
        private const val FLAG_ALWAYS_SHOW_TICKER = 0x01000000
        private const val FLAG_ONLY_UPDATE_TICKER = 0x02000000

        const val EXTRA_URL = "url"
        const val EXTRA_TITLE = "title"
        const val EXTRA_ARTIST = "artist"
        const val EXTRA_ALBUM = "album"
        const val EXTRA_COVER = "cover"
        const val EXTRA_DURATION_MS = "durationMs"
        const val EXTRA_POSITION_MS = "positionMs"
        const val EXTRA_VOLUME = "volume"
        const val EXTRA_BT_MODE = "btMode"
        const val EXTRA_LYRIC = "lyric"
        const val EXTRA_EFFECT_ID = "effectId"
        const val EXTRA_SPEED = "speed"
        const val EXTRA_TRACK_ID = "trackId"
        const val EXTRA_ENABLED = "enabled"

        @Volatile
        var eventDispatcher: ((String, String) -> Unit)? = null
    }

    private lateinit var player: ExoPlayer
    private lateinit var mediaSession: MediaSessionCompat
    private val mainHandler = Handler(Looper.getMainLooper())

    private var currentTitle: String = "LiteTune"
    private var currentArtist: String = ""
    private var currentAlbum: String = "LiteTune"
    private var currentCover: String = ""
    private var currentCoverBitmap: Bitmap? = null
    private var currentSpeed: Float = 1.0f
    private val coverExecutor = Executors.newSingleThreadExecutor()
    private var currentDurationMs: Long = 0L
    private var btLyricMode: String = "off" // "off" | "title" | "artist"
    private var statusBarLyricEnabled: Boolean = false
    private var currentBtLyric: String = ""
    private var isForegroundStarted: Boolean = false

    // Preloaded next-track metadata for seamless lock-screen / background gapless transitions
    private var queuedNextTrackId: String = ""
    private var queuedNextTitle: String = ""
    private var queuedNextArtist: String = ""
    private var queuedNextAlbum: String = "LiteTune"
    private var queuedNextCover: String = ""
    private var queuedNextDurationMs: Long = 0L

    // Native Android AudioFX (hardware DSP attached to ExoPlayer audioSessionId)
    private var currentEffectId: String = "off"
    private var attachedSessionId: Int = C.AUDIO_SESSION_ID_UNSET
    private var equalizer: Equalizer? = null
    private var bassBoost: BassBoost? = null
    @Suppress("DEPRECATION")
    private var virtualizer: Virtualizer? = null
    private var presetReverb: PresetReverb? = null

    private val progressTicker = object : Runnable {
        override fun run() {
            emitState()
            updatePlaybackState()
            if (::player.isInitialized && player.isPlaying) {
                mainHandler.postDelayed(this, 500)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()

        // Media3 ExoPlayer with native Android AudioFocus (ducks during Amap/Baidu navigation!)
        // and automatic BecomingNoisy pause when car Bluetooth disconnects.
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        player = ExoPlayer.Builder(this)
            .setAudioAttributes(audioAttrs, /* handleAudioFocus = */ true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                updatePlaybackState()
                updateNotification()
                emitState()
                mainHandler.removeCallbacks(progressTicker)
                if (isPlaying) {
                    mainHandler.post(progressTicker)
                }
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_READY) {
                    val dur = player.duration
                    if (dur > 0) {
                        currentDurationMs = dur
                        updateMediaMetadata()
                    }
                    emitState()
                } else if (state == Player.STATE_ENDED) {
                    emitEvent("ended", "{}")
                }
                updatePlaybackState()
            }

            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                if (player.currentMediaItemIndex > 0 && queuedNextTrackId.isNotBlank()) {
                    val promotedId = queuedNextTrackId
                    currentTitle = queuedNextTitle.ifBlank { "LiteTune" }
                    currentArtist = queuedNextArtist
                    currentAlbum = queuedNextAlbum.ifBlank { "LiteTune" }
                    currentCover = queuedNextCover
                    currentCoverBitmap = null
                    currentDurationMs = queuedNextDurationMs
                    currentBtLyric = ""
                    clearQueuedNextMeta()

                    // Keep ExoPlayer queue compact at index 0 without interrupting playback
                    try {
                        if (player.currentMediaItemIndex > 0) {
                            player.removeMediaItem(0)
                        }
                    } catch (_: Exception) {}

                    updateMediaMetadata()
                    updatePlaybackState()
                    updateNotification()
                    loadCoverArtAsync(currentCover)

                    val payload = JSONObject().put("trackId", promotedId).toString()
                    emitEvent("auto_advanced", payload)
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                val payload = JSONObject().put("message", error.message ?: "ExoPlayer error").toString()
                emitEvent("error", payload)
            }

            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                if (audioSessionId != C.AUDIO_SESSION_ID_UNSET && audioSessionId != 0) {
                    applyAudioEffect(currentEffectId)
                }
            }
        })

        mediaSession = MediaSessionCompat(this, "LiteTuneCarSession").apply {
            val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val sessionPi = PendingIntent.getActivity(
                this@CarMediaService,
                10,
                launchIntent ?: Intent(this@CarMediaService, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            setSessionActivity(sessionPi)
            @Suppress("DEPRECATION")
            setFlags(
                MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS or
                    MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS
            )
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() {
                    ensureForeground()
                    player.play()
                }

                override fun onPause() {
                    player.pause()
                }

                override fun onStop() {
                    player.pause()
                }

                override fun onSkipToNext() {
                    if (player.hasNextMediaItem() && queuedNextTrackId.isNotBlank()) {
                        player.seekToNextMediaItem()
                        player.play()
                    } else {
                        emitEvent("next", "{}")
                    }
                }

                override fun onSkipToPrevious() {
                    emitEvent("prev", "{}")
                }

                override fun onSeekTo(pos: Long) {
                    player.seekTo(pos.coerceAtLeast(0L))
                    emitState()
                    updatePlaybackState()
                }
            })
            isActive = true
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) return START_STICKY
        MediaButtonReceiver.handleIntent(mediaSession, intent)

        when (intent.action) {
            ACTION_PLAY_URL -> {
                val url = intent.getStringExtra(EXTRA_URL) ?: return START_STICKY
                currentTitle = intent.getStringExtra(EXTRA_TITLE) ?: "LiteTune"
                currentArtist = intent.getStringExtra(EXTRA_ARTIST) ?: ""
                currentAlbum = intent.getStringExtra(EXTRA_ALBUM) ?: "LiteTune"
                currentCover = intent.getStringExtra(EXTRA_COVER) ?: ""
                currentCoverBitmap = null
                currentDurationMs = intent.getLongExtra(EXTRA_DURATION_MS, 0L)
                currentBtLyric = ""
                clearQueuedNextMeta()

                ensureForeground()
                player.setMediaItem(MediaItem.fromUri(url))
                player.setPlaybackSpeed(currentSpeed)
                player.prepare()
                player.play()
                if (currentEffectId != "off") {
                    applyAudioEffect(currentEffectId)
                }
                updateMediaMetadata()
                updatePlaybackState()
                updateNotification()
                loadCoverArtAsync(currentCover)
            }

            ACTION_QUEUE_NEXT -> {
                val url = intent.getStringExtra(EXTRA_URL) ?: return START_STICKY
                val trackId = intent.getStringExtra(EXTRA_TRACK_ID) ?: ""
                queuedNextTrackId = trackId
                queuedNextTitle = intent.getStringExtra(EXTRA_TITLE) ?: "LiteTune"
                queuedNextArtist = intent.getStringExtra(EXTRA_ARTIST) ?: ""
                queuedNextAlbum = intent.getStringExtra(EXTRA_ALBUM) ?: "LiteTune"
                queuedNextCover = intent.getStringExtra(EXTRA_COVER) ?: ""
                queuedNextDurationMs = intent.getLongExtra(EXTRA_DURATION_MS, 0L)

                if (::player.isInitialized && player.mediaItemCount > 0) {
                    val curIdx = player.currentMediaItemIndex.coerceAtLeast(0)
                    if (player.mediaItemCount > curIdx + 1) {
                        player.removeMediaItems(curIdx + 1, player.mediaItemCount)
                    }
                    player.addMediaItem(
                        MediaItem.Builder().setUri(url).setMediaId(trackId).build()
                    )
                }
            }

            ACTION_CLEAR_NEXT -> {
                clearQueuedNextMeta()
                if (::player.isInitialized && player.mediaItemCount > 1) {
                    val curIdx = player.currentMediaItemIndex.coerceAtLeast(0)
                    if (player.mediaItemCount > curIdx + 1) {
                        player.removeMediaItems(curIdx + 1, player.mediaItemCount)
                    }
                }
            }

            ACTION_PAUSE -> {
                player.pause()
            }

            ACTION_RESUME -> {
                ensureForeground()
                player.play()
            }

            ACTION_TOGGLE -> {
                if (player.isPlaying) player.pause() else {
                    ensureForeground()
                    player.play()
                }
            }

            ACTION_NEXT -> {
                if (::player.isInitialized && player.hasNextMediaItem() && queuedNextTrackId.isNotBlank()) {
                    player.seekToNextMediaItem()
                    player.play()
                } else {
                    emitEvent("next", "{}")
                }
            }

            ACTION_PREV -> emitEvent("prev", "{}")

            ACTION_SEEK -> {
                val pos = intent.getLongExtra(EXTRA_POSITION_MS, 0L)
                player.seekTo(pos.coerceAtLeast(0L))
                emitState()
                updatePlaybackState()
            }

            ACTION_VOLUME -> {
                val vol = intent.getFloatExtra(EXTRA_VOLUME, 1.0f).coerceIn(0f, 1f)
                player.volume = vol
            }

            ACTION_BT_LYRIC_MODE -> {
                btLyricMode = intent.getStringExtra(EXTRA_BT_MODE) ?: "off"
                if (btLyricMode == "off") {
                    currentBtLyric = ""
                }
                updateMediaMetadata()
            }

            ACTION_BT_LYRIC_LINE -> {
                currentBtLyric = intent.getStringExtra(EXTRA_LYRIC) ?: ""
                if (btLyricMode != "off") {
                    updateMediaMetadata()
                }
                if (statusBarLyricEnabled && currentBtLyric.isNotBlank()) {
                    updateStatusBarLyricTicker(currentBtLyric)
                }
            }

            ACTION_STATUS_BAR_LYRIC -> {
                statusBarLyricEnabled = intent.getBooleanExtra(EXTRA_ENABLED, false)
                updateNotification()
            }

            ACTION_AUDIO_EFFECT -> {
                val fxId = intent.getStringExtra(EXTRA_EFFECT_ID) ?: "off"
                applyAudioEffect(fxId)
            }

            ACTION_SET_SPEED -> {
                val speed = intent.getFloatExtra(EXTRA_SPEED, 1.0f).coerceIn(0.5f, 2.5f)
                currentSpeed = speed
                if (::player.isInitialized) {
                    player.setPlaybackSpeed(speed)
                    updatePlaybackState()
                }
            }
        }
        return START_STICKY
    }

    private fun releaseAudioEffects() {
        try { equalizer?.release() } catch (_: Exception) {}
        try { bassBoost?.release() } catch (_: Exception) {}
        try { virtualizer?.release() } catch (_: Exception) {}
        try { presetReverb?.release() } catch (_: Exception) {}
        equalizer = null
        bassBoost = null
        virtualizer = null
        presetReverb = null
        attachedSessionId = C.AUDIO_SESSION_ID_UNSET
    }

    private fun ensureAudioEffectsAttached(sessionId: Int) {
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) return
        if (attachedSessionId == sessionId && equalizer != null) return

        releaseAudioEffects()
        attachedSessionId = sessionId

        try {
            equalizer = Equalizer(0, sessionId)
        } catch (_: Exception) {
            equalizer = null
        }
        try {
            bassBoost = BassBoost(0, sessionId)
        } catch (_: Exception) {
            bassBoost = null
        }
        try {
            @Suppress("DEPRECATION")
            virtualizer = Virtualizer(0, sessionId)
        } catch (_: Exception) {
            virtualizer = null
        }
        try {
            presetReverb = PresetReverb(0, sessionId)
        } catch (_: Exception) {
            presetReverb = null
        }
    }

    private fun interpolateEqDb(freqHz: Double, curve: DoubleArray): Double {
        val refFreqs = doubleArrayOf(60.0, 230.0, 910.0, 3200.0, 8000.0, 14000.0)
        if (freqHz <= refFreqs.first()) return curve.first()
        if (freqHz >= refFreqs.last()) return curve.last()
        val logF = ln(freqHz)
        for (i in 0 until refFreqs.size - 1) {
            if (freqHz <= refFreqs[i + 1]) {
                val t = (logF - ln(refFreqs[i])) / (ln(refFreqs[i + 1]) - ln(refFreqs[i]))
                return curve[i] + (curve[i + 1] - curve[i]) * t
            }
        }
        return 0.0
    }

    private fun applyAudioEffect(effectId: String) {
        currentEffectId = effectId
        if (!::player.isInitialized) return
        val sessionId = player.audioSessionId
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) return

        // If turning off and we never even created native AudioFX, stay completely bypassed
        if (effectId == "off" && equalizer == null && bassBoost == null && virtualizer == null && presetReverb == null) {
            return
        }

        ensureAudioEffectsAttached(sessionId)

        // Preset profiles: (6-band EQ in dB, bassStrength 0..1000, virtualizer 0..1000, reverbPreset, reverbSend)
        val eqCurve: DoubleArray
        val bassStrength: Short
        val virtStrength: Short
        val reverbPreset: Short
        val reverbSend: Float

        when (effectId) {
            "vocal" -> {
                eqCurve = doubleArrayOf(-3.5, -1.5, 3.2, 4.6, 1.8, -1.0)
                bassStrength = 0
                virtStrength = 120
                reverbPreset = PresetReverb.PRESET_NONE
                reverbSend = 0f
            }
            "surround" -> {
                eqCurve = doubleArrayOf(2.5, 0.5, -0.5, 1.8, 3.2, 3.8)
                bassStrength = 250
                virtStrength = 850
                reverbPreset = PresetReverb.PRESET_PLATE
                reverbSend = 0.28f
            }
            "hall" -> {
                eqCurve = doubleArrayOf(2.2, 1.8, 0.4, 0.6, 1.6, 1.0)
                bassStrength = 180
                virtStrength = 450
                reverbPreset = PresetReverb.PRESET_LARGEHALL
                reverbSend = 0.58f
            }
            "hifi" -> {
                eqCurve = doubleArrayOf(3.2, 1.2, -0.4, 1.6, 3.6, 4.4)
                bassStrength = 260
                virtStrength = 220
                reverbPreset = PresetReverb.PRESET_NONE
                reverbSend = 0f
            }
            "live" -> {
                eqCurve = doubleArrayOf(3.6, 1.4, 1.6, 3.0, 2.8, 2.2)
                bassStrength = 320
                virtStrength = 580
                reverbPreset = PresetReverb.PRESET_LARGEROOM
                reverbSend = 0.44f
            }
            "car_bass" -> {
                eqCurve = doubleArrayOf(6.2, 3.6, 0.2, 1.6, 2.4, 2.6)
                bassStrength = 780
                virtStrength = 300
                reverbPreset = PresetReverb.PRESET_NONE
                reverbSend = 0f
            }
            "soft" -> {
                eqCurve = doubleArrayOf(1.5, 2.0, 0.8, -1.2, -2.5, -3.5)
                bassStrength = 120
                virtStrength = 200
                reverbPreset = PresetReverb.PRESET_SMALLROOM
                reverbSend = 0.22f
            }
            else -> {
                eqCurve = doubleArrayOf(0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
                bassStrength = 0
                virtStrength = 0
                reverbPreset = PresetReverb.PRESET_NONE
                reverbSend = 0f
            }
        }

        val enabled = effectId != "off"

        try {
            equalizer?.let { eq ->
                eq.enabled = enabled
                if (enabled) {
                    val bands = eq.numberOfBands.toInt()
                    val range = eq.bandLevelRange
                    val minMb = range[0].toInt()
                    val maxMb = range[1].toInt()
                    for (b in 0 until bands) {
                        val centerHz = eq.getCenterFreq(b.toShort()).toDouble() / 1000.0
                        val targetMb = (interpolateEqDb(centerHz, eqCurve) * 100.0).toInt()
                            .coerceIn(minMb, maxMb)
                        eq.setBandLevel(b.toShort(), targetMb.toShort())
                    }
                }
            }
        } catch (_: Exception) {}

        try {
            bassBoost?.let { bb ->
                bb.enabled = enabled && bassStrength > 0
                if (enabled && bassStrength > 0 && bb.strengthSupported) {
                    bb.setStrength(bassStrength)
                }
            }
        } catch (_: Exception) {}

        try {
            virtualizer?.let { vt ->
                vt.enabled = enabled && virtStrength > 0
                if (enabled && virtStrength > 0 && vt.strengthSupported) {
                    vt.setStrength(virtStrength)
                }
            }
        } catch (_: Exception) {}

        try {
            presetReverb?.let { rv ->
                if (enabled && reverbPreset != PresetReverb.PRESET_NONE && reverbSend > 0f) {
                    rv.preset = reverbPreset
                    rv.enabled = true
                    player.setAuxEffectInfo(AuxEffectInfo(rv.id, reverbSend))
                } else {
                    rv.enabled = false
                    player.setAuxEffectInfo(AuxEffectInfo(AuxEffectInfo.NO_AUX_EFFECT_ID, 0f))
                }
            }
        } catch (_: Exception) {}
    }

    private fun ensureForeground() {
        val notification = buildNotification()
        if (!isForegroundStarted) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            isForegroundStarted = true
        } else {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIFICATION_ID, notification)
        }
    }

    private fun updateNotification() {
        if (isForegroundStarted) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIFICATION_ID, buildNotification())
        }
    }

    private fun normalizeCoverUrl(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.startsWith("//")) return "https:$trimmed"
        if (trimmed.startsWith("http://") && !trimmed.startsWith("http://127.0.0.1") && !trimmed.startsWith("http://localhost")) {
            return "https://" + trimmed.removePrefix("http://")
        }
        return trimmed
    }

    private fun loadCoverArtAsync(coverUrl: String) {
        if (coverUrl.isBlank()) return
        val expectedUrl = coverUrl
        val fetchUrl = normalizeCoverUrl(coverUrl)
        coverExecutor.execute {
            try {
                val conn = URL(fetchUrl).openConnection() as HttpURLConnection
                conn.connectTimeout = 5000
                conn.readTimeout = 5000
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36")
                conn.inputStream.use { stream ->
                    val raw = BitmapFactory.decodeStream(stream)
                    if (raw != null) {
                        val scaled = if (raw.width > 320 || raw.height > 320) {
                            Bitmap.createScaledBitmap(raw, 320, 320, true)
                        } else {
                            raw
                        }
                        mainHandler.post {
                            if (currentCover == expectedUrl) {
                                currentCoverBitmap = scaled
                                updateMediaMetadata()
                                updateNotification()
                            }
                        }
                    }
                }
            } catch (_: Exception) {
                // ignore cover fetch failure
            }
        }
    }

    private fun updateMediaMetadata() {
        val displayTitle =
            if (btLyricMode == "title" && currentBtLyric.isNotBlank()) currentBtLyric else currentTitle
        val displayArtist = when {
            btLyricMode == "artist" && currentBtLyric.isNotBlank() -> currentBtLyric
            btLyricMode == "title" && currentBtLyric.isNotBlank() ->
                if (currentArtist.isNotBlank()) "$currentTitle - $currentArtist" else currentTitle
            else -> currentArtist
        }

        val builder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, displayTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, displayArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, currentAlbum)

        if (currentDurationMs > 0) {
            builder.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDurationMs)
        }
        if (currentCover.isNotBlank()) {
            builder.putString(MediaMetadataCompat.METADATA_KEY_ALBUM_ART_URI, currentCover)
        }
        currentCoverBitmap?.let { bmp ->
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, bmp)
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, bmp)
        }
        mediaSession.setMetadata(builder.build())
    }

    private fun updatePlaybackState() {
        val state = when {
            player.isPlaying -> PlaybackStateCompat.STATE_PLAYING
            player.playbackState == Player.STATE_BUFFERING -> PlaybackStateCompat.STATE_BUFFERING
            else -> PlaybackStateCompat.STATE_PAUSED
        }
        val actions = PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_STOP or
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
            PlaybackStateCompat.ACTION_SEEK_TO

        val pbState = PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(state, player.currentPosition.coerceAtLeast(0L), if (player.isPlaying) currentSpeed else 0f)
            .build()
        mediaSession.setPlaybackState(pbState)
    }

    private fun clearQueuedNextMeta() {
        queuedNextTrackId = ""
        queuedNextTitle = ""
        queuedNextArtist = ""
        queuedNextAlbum = "LiteTune"
        queuedNextCover = ""
        queuedNextDurationMs = 0L
    }

    private fun updateStatusBarLyricTicker(lyricLine: String) {
        if (!isForegroundStarted) return
        val notif = buildNotification(tickerOverride = lyricLine, tickerOnly = true)
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION_ID, notif)
    }

    private fun buildNotification(
        tickerOverride: String? = null,
        tickerOnly: Boolean = false
    ): Notification {
        val openIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPi = PendingIntent.getActivity(
            this,
            0,
            openIntent ?: Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val prevPi = serviceActionPendingIntent(ACTION_PREV, 1)
        val togglePi = serviceActionPendingIntent(ACTION_TOGGLE, 2)
        val nextPi = serviceActionPendingIntent(ACTION_NEXT, 3)

        val playPauseIcon = if (::player.isInitialized && player.isPlaying) {
            android.R.drawable.ic_media_pause
        } else {
            android.R.drawable.ic_media_play
        }
        val playPauseLabel = if (::player.isInitialized && player.isPlaying) "暂停" else "播放"

        val notifBuilder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setColorized(true)
            .setColor(Color.parseColor("#111722"))
            .setShowWhen(false)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist.ifBlank { "LiteTune 正在播放" })
            .setSubText(currentAlbum.ifBlank { "LiteTune" })
            .setContentIntent(contentPi)
            .setOnlyAlertOnce(true)
            .setOngoing(::player.isInitialized && player.isPlaying)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(android.R.drawable.ic_media_previous, "上一曲", prevPi)
            .addAction(playPauseIcon, playPauseLabel, togglePi)
            .addAction(android.R.drawable.ic_media_next, "下一曲", nextPi)
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )
        currentCoverBitmap?.let { notifBuilder.setLargeIcon(it) }
        if (statusBarLyricEnabled && !tickerOverride.isNullOrBlank()) {
            notifBuilder.setTicker(tickerOverride)
        }
        val notif = notifBuilder.build()
        if (statusBarLyricEnabled && !tickerOverride.isNullOrBlank()) {
            notif.flags = notif.flags or FLAG_ALWAYS_SHOW_TICKER
            if (tickerOnly) {
                notif.flags = notif.flags or FLAG_ONLY_UPDATE_TICKER
            }
        }
        return notif
    }

    private fun serviceActionPendingIntent(action: String, reqCode: Int): PendingIntent {
        val intent = Intent(this, CarMediaService::class.java).setAction(action)
        return PendingIntent.getService(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "音乐播放与灵动胶囊控制",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "保持锁屏、原子岛/灵动胶囊与蓝牙车机后台播控"
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    private fun emitState() {
        val posSec = (player.currentPosition.coerceAtLeast(0L)).toDouble() / 1000.0
        val durMs = if (player.duration > 0) player.duration else currentDurationMs
        val durSec = durMs.toDouble() / 1000.0
        val json = JSONObject()
            .put("isPlaying", player.isPlaying)
            .put("positionSec", posSec)
            .put("durationSec", durSec)
            .toString()
        emitEvent("state", json)
    }

    private fun emitEvent(type: String, payloadJson: String) {
        eventDispatcher?.invoke(type, payloadJson)
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(progressTicker)
        coverExecutor.shutdownNow()
        releaseAudioEffects()
        mediaSession.isActive = false
        mediaSession.release()
        player.release()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
