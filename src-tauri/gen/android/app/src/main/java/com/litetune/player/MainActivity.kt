package com.litetune.player

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import kotlin.math.sqrt
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject

class MainActivity : TauriActivity() {

    private var activeWebView: WebView? = null
    private var sensorManager: SensorManager? = null
    private var shakeDetectorEnabled: Boolean = false
    private var shakeRegistered: Boolean = false
    private var lastShakeTriggerMs: Long = 0L
    private var lastPeakMs: Long = 0L
    private var peakCount: Int = 0

    private val shakeListener = object : SensorEventListener {
        override fun onSensorChanged(event: SensorEvent?) {
            if (!shakeDetectorEnabled || event == null || event.values.size < 3) return
            val x = event.values[0]
            val y = event.values[1]
            val z = event.values[2]
            val gForce = sqrt(x * x + y * y + z * z) / SensorManager.GRAVITY_EARTH
            val now = System.currentTimeMillis()
            // Require two brisk acceleration spikes (>2.25G) within 550ms to filter out walking/driving bumps
            if (gForce > 2.25f) {
                if (now - lastPeakMs <= 550L) {
                    peakCount += 1
                } else {
                    peakCount = 1
                }
                lastPeakMs = now
                if (peakCount >= 2 && now - lastShakeTriggerMs >= 1400L) {
                    peakCount = 0
                    lastShakeTriggerMs = now
                    runOnUiThread {
                        activeWebView?.performHapticFeedback(
                            HapticFeedbackConstants.LONG_PRESS
                        )
                        activeWebView?.evaluateJavascript(
                            "window.__litetuneNativeEvent && window.__litetuneNativeEvent(\"shake\", \"{}\");",
                            null
                        )
                    }
                }
            }
        }

        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }

    private fun updateShakeRegistration() {
        val sm = sensorManager ?: return
        if (shakeDetectorEnabled && !shakeRegistered) {
            val accel = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
            shakeRegistered = sm.registerListener(shakeListener, accel, SensorManager.SENSOR_DELAY_UI)
        } else if (!shakeDetectorEnabled && shakeRegistered) {
            sm.unregisterListener(shakeListener)
            shakeRegistered = false
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        sensorManager = getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        applySystemBarInsets()
        requestRuntimePermissions()

        CarMediaService.eventDispatcher = { type, payloadJson ->
            runOnUiThread {
                val js = "window.__litetuneNativeEvent && window.__litetuneNativeEvent(" +
                    "${JSONObject.quote(type)}, ${JSONObject.quote(payloadJson)});"
                activeWebView?.evaluateJavascript(js, null)
            }
        }

        // Intercept Android system Back gesture / key and delegate to SPA history stack
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = activeWebView
                if (wv != null) {
                    wv.evaluateJavascript(
                        "window.__litetuneHandleBack ? window.__litetuneHandleBack() : false;"
                    ) { result ->
                        if (result != "true") {
                            moveTaskToBack(true)
                        }
                    }
                } else {
                    moveTaskToBack(true)
                }
            }
        })
    }

    private fun applySystemBarInsets() {
        // Extend cleanly into notch / punch-hole / Dynamic Island cutout area and pad by safe insets
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val lp = window.attributes
            lp.layoutInDisplayCutoutMode =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                } else {
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
            window.attributes = lp
        }

        val rootView = findViewById<View>(android.R.id.content)
        rootView.setBackgroundColor(Color.parseColor("#0c0d10"))
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = false
        controller.isAppearanceLightNavigationBars = false

        ViewCompat.setOnApplyWindowInsetsListener(rootView) { view, insets ->
            val safe = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            insets
        }
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        activeWebView = webView
        webView.addJavascriptInterface(AndroidCarBridge(), "LiteTuneAndroid")
    }

    override fun onResume() {
        super.onResume()
        updateShakeRegistration()
    }

    override fun onPause() {
        if (shakeRegistered) {
            sensorManager?.unregisterListener(shakeListener)
            shakeRegistered = false
        }
        super.onPause()
    }

    override fun onDestroy() {
        if (shakeRegistered) {
            sensorManager?.unregisterListener(shakeListener)
            shakeRegistered = false
        }
        CarMediaService.eventDispatcher = null
        activeWebView = null
        super.onDestroy()
    }

    private fun requestRuntimePermissions() {
        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_AUDIO)
                != PackageManager.PERMISSION_GRANTED
            ) {
                needed.add(Manifest.permission.READ_MEDIA_AUDIO)
            }
        } else if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE)
            != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), 100)
        }
    }

    private fun sendServiceCommand(intent: Intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(this, intent)
            } else {
                startService(intent)
            }
        } catch (_: Exception) {
        }
    }

    private fun sendQuietServiceCommand(intent: Intent) {
        try {
            startService(intent)
        } catch (_: Exception) {
        }
    }

    inner class AndroidCarBridge {
        @JavascriptInterface
        fun playUrl(
            url: String,
            title: String,
            artist: String,
            album: String,
            coverUrl: String,
            durationMs: Long
        ) {
            val intent = Intent(this@MainActivity, CarMediaService::class.java).apply {
                action = CarMediaService.ACTION_PLAY_URL
                putExtra(CarMediaService.EXTRA_URL, url)
                putExtra(CarMediaService.EXTRA_TITLE, title)
                putExtra(CarMediaService.EXTRA_ARTIST, artist)
                putExtra(CarMediaService.EXTRA_ALBUM, album)
                putExtra(CarMediaService.EXTRA_COVER, coverUrl)
                putExtra(CarMediaService.EXTRA_DURATION_MS, durationMs)
            }
            sendServiceCommand(intent)
        }

        @JavascriptInterface
        fun pause() {
            val intent = Intent(this@MainActivity, CarMediaService::class.java)
                .setAction(CarMediaService.ACTION_PAUSE)
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun resume() {
            val intent = Intent(this@MainActivity, CarMediaService::class.java)
                .setAction(CarMediaService.ACTION_RESUME)
            sendServiceCommand(intent)
        }

        @JavascriptInterface
        fun seekTo(positionMs: Long) {
            val intent = Intent(this@MainActivity, CarMediaService::class.java).apply {
                action = CarMediaService.ACTION_SEEK
                putExtra(CarMediaService.EXTRA_POSITION_MS, positionMs)
            }
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun setVolume(vol: Float) {
            val intent = Intent(this@MainActivity, CarMediaService::class.java).apply {
                action = CarMediaService.ACTION_VOLUME
                putExtra(CarMediaService.EXTRA_VOLUME, vol)
            }
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun setBluetoothLyricMode(mode: String) {
            val intent = Intent(this@MainActivity, CarMediaService::class.java).apply {
                action = CarMediaService.ACTION_BT_LYRIC_MODE
                putExtra(CarMediaService.EXTRA_BT_MODE, mode)
            }
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun updateBluetoothLyric(lyricLine: String) {
            val intent = Intent(this@MainActivity, CarMediaService::class.java).apply {
                action = CarMediaService.ACTION_BT_LYRIC_LINE
                putExtra(CarMediaService.EXTRA_LYRIC, lyricLine)
            }
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun setAudioEffect(effectId: String) {
            val intent = Intent(this@MainActivity, CarMediaService::class.java).apply {
                action = CarMediaService.ACTION_AUDIO_EFFECT
                putExtra(CarMediaService.EXTRA_EFFECT_ID, effectId)
            }
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun setPlaybackSpeed(speed: Float) {
            val intent = Intent(this@MainActivity, CarMediaService::class.java).apply {
                action = CarMediaService.ACTION_SET_SPEED
                putExtra(CarMediaService.EXTRA_SPEED, speed)
            }
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun queueNextUrl(
            url: String,
            title: String,
            artist: String,
            album: String,
            coverUrl: String,
            durationMs: Long,
            trackId: String
        ) {
            val intent = Intent(this@MainActivity, CarMediaService::class.java).apply {
                action = CarMediaService.ACTION_QUEUE_NEXT
                putExtra(CarMediaService.EXTRA_URL, url)
                putExtra(CarMediaService.EXTRA_TITLE, title)
                putExtra(CarMediaService.EXTRA_ARTIST, artist)
                putExtra(CarMediaService.EXTRA_ALBUM, album)
                putExtra(CarMediaService.EXTRA_COVER, coverUrl)
                putExtra(CarMediaService.EXTRA_DURATION_MS, durationMs)
                putExtra(CarMediaService.EXTRA_TRACK_ID, trackId)
            }
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun clearQueuedNext() {
            val intent = Intent(this@MainActivity, CarMediaService::class.java)
                .setAction(CarMediaService.ACTION_CLEAR_NEXT)
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun setStatusBarLyricEnabled(enabled: Boolean) {
            val intent = Intent(this@MainActivity, CarMediaService::class.java).apply {
                action = CarMediaService.ACTION_STATUS_BAR_LYRIC
                putExtra(CarMediaService.EXTRA_ENABLED, enabled)
            }
            sendQuietServiceCommand(intent)
        }

        @JavascriptInterface
        fun isIgnoringBatteryOptimizations(): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
            return try {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                pm.isIgnoringBatteryOptimizations(packageName)
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun requestIgnoreBatteryOptimizations() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
            runOnUiThread {
                try {
                    val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                        data = Uri.parse("package:$packageName")
                    }
                    startActivity(intent)
                } catch (_: Exception) {
                    try {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    } catch (_: Exception) {
                    }
                }
            }
        }

        @JavascriptInterface
        fun isWifiConnected(): Boolean {
            return try {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    val net = cm.activeNetwork ?: return false
                    val caps = cm.getNetworkCapabilities(net) ?: return false
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
                } else {
                    @Suppress("DEPRECATION")
                    cm.activeNetworkInfo?.type == ConnectivityManager.TYPE_WIFI
                }
            } catch (_: Exception) {
                true
            }
        }

        @JavascriptInterface
        fun setKeepScreenOn(enabled: Boolean) {
            runOnUiThread {
                if (enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        }

        @JavascriptInterface
        fun moveToBackground() {
            runOnUiThread {
                moveTaskToBack(true)
            }
        }

        @JavascriptInterface
        fun setSystemTheme(bgHex: String, isLight: Boolean) {
            runOnUiThread {
                try {
                    val color = Color.parseColor(bgHex)
                    findViewById<View>(android.R.id.content).setBackgroundColor(color)
                    val controller = WindowCompat.getInsetsController(window, window.decorView)
                    controller.isAppearanceLightStatusBars = isLight
                    controller.isAppearanceLightNavigationBars = isLight
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun setShakeDetectorEnabled(enabled: Boolean) {
            runOnUiThread {
                shakeDetectorEnabled = enabled
                peakCount = 0
                updateShakeRegistration()
            }
        }

        @JavascriptInterface
        fun triggerHaptic() {
            runOnUiThread {
                try {
                    activeWebView?.performHapticFeedback(
                        HapticFeedbackConstants.LONG_PRESS
                    )
                } catch (_: Exception) {
                }
            }
        }
    }
}
