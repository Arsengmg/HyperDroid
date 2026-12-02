package com.hyperdroid.app.render

import android.app.Presentation
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import android.view.Surface
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CancellationException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.ceil

data class WebAudioCaptureResult(
    val hasAudio: Boolean,
    val totalFrames: Long,
    val eventCount: Int,
    val peakAmplitude: Float,
    val post1sPeakAmplitude: Float
)

/**
 * VirtualDisplay (calibrated DPR densityDpi) + Hardware Presentation WebView host.
 * Enforces JS Compute Fence, Chromium VisualStateCallback, watchdog timeout,
 * and chunked offline Web Audio PCM capture.
 */
class VirtualWebViewHost(
    private val context: Context,
    private val viewportSpec: RenderViewportSpec,
    private val surface: Surface,
    private val transparentOverlay: Boolean,
    private val assetHandler: OfflineCdnAssetHandler,
    private val onRenderProcessCrash: () -> Unit
) {
    private val width = viewportSpec.physicalWidth
    private val height = viewportSpec.physicalHeight
    private val mainHandler = Handler(Looper.getMainLooper())
    private var virtualDisplay: VirtualDisplay? = null
    private var presentation: Presentation? = null
    private var webView: WebView? = null
    private var fallbackWm: WindowManager? = null
    private var fallbackRoot: FrameLayout? = null

    private val pageLoadedLatch = CompletableFuture<Unit>()
    private val pendingJsFrames = ConcurrentHashMap<Long, CompletableFuture<String>>()
    private val activeVisualFutureRef = AtomicReference<CompletableFuture<Unit>?>(null)
    private val crashed = AtomicBoolean(false)

    private val audioStreamLock = Any()
    private var audioOutputStream: BufferedOutputStream? = null
    @Volatile
    private var audioCaptureFuture: CompletableFuture<WebAudioCaptureResult>? = null
    private var audioWrittenBytes = 0L
    private var audioMaxBytesBudget = 64L * 1024L * 1024L

    @Volatile
    var lastJsError: String? = null
        private set

    fun initializeSync(timeoutMs: Long = 10_000L) {
        val initDone = CompletableFuture<Unit>()
        mainHandler.post {
            try {
                val dm = context.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
                val vd = dm.createVirtualDisplay(
                    "HyperDroidRenderVD",
                    width,
                    height,
                    viewportSpec.densityDpi,
                    surface,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY or
                        DisplayManager.VIRTUAL_DISPLAY_FLAG_PRESENTATION
                )
                virtualDisplay = vd

                val displayCtx = context.createDisplayContext(vd.display)
                val wv = createConfiguredWebView(displayCtx)
                webView = wv

                var pres: Presentation? = null
                try {
                    pres = Presentation(displayCtx, vd.display)
                    pres.requestWindowFeature(Window.FEATURE_NO_TITLE)
                    pres.window?.apply {
                        addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
                        setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                        decorView.setPadding(0, 0, 0, 0)
                    }
                    pres.setContentView(wv, ViewGroup.LayoutParams(width, height))
                    pres.show()
                    pres.window?.setLayout(width, height)
                    wv.measure(
                        View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY)
                    )
                    wv.layout(0, 0, width, height)
                    presentation = pres
                } catch (presEx: Exception) {
                    Log.w("HyperDroidWebView", "Presentation failed, falling back to WindowManager: ${presEx.message}")
                    try { pres?.dismiss() } catch (_: Exception) {}
                    (wv.parent as? ViewGroup)?.removeView(wv)
                    val wm = displayCtx.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                    val root = FrameLayout(displayCtx)
                    root.setPadding(0, 0, 0, 0)
                    root.addView(wv, FrameLayout.LayoutParams(width, height))
                    val lp = WindowManager.LayoutParams(
                        width,
                        height,
                        WindowManager.LayoutParams.TYPE_PRIVATE_PRESENTATION,
                        WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED or
                            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                        android.graphics.PixelFormat.TRANSLUCENT
                    )
                    wm.addView(root, lp)
                    wv.measure(
                        View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY)
                    )
                    wv.layout(0, 0, width, height)
                    fallbackWm = wm
                    fallbackRoot = root
                }

                wv.loadUrl("https://appassets.androidplatform.net/index.html")
                initDone.complete(Unit)
            } catch (t: Throwable) {
                initDone.completeExceptionally(t)
            }
        }
        initDone.get(timeoutMs, TimeUnit.MILLISECONDS)
        pageLoadedLatch.get(timeoutMs, TimeUnit.MILLISECONDS)
    }

    private fun createConfiguredWebView(displayCtx: Context): WebView {
        return WebView(displayCtx).apply {
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            setBackgroundColor(if (transparentOverlay) Color.TRANSPARENT else Color.parseColor("#0B0C0A"))
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            setInitialScale(CapabilityProber.computeWebViewInitialScalePercent(viewportSpec))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                @Suppress("DEPRECATION")
                allowFileAccessFromFileURLs = false
                @Suppress("DEPRECATION")
                allowUniversalAccessFromFileURLs = false
                setGeolocationEnabled(false)
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                useWideViewPort = true
                loadWithOverviewMode = false
                textZoom = 100
                cacheMode = WebSettings.LOAD_NO_CACHE
            }
            addJavascriptInterface(SandboxJsBridge(), "HyperDroidNative")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val url = request?.url ?: return true
                    return url.host != "appassets.androidplatform.net"
                }

                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    if (request == null) return null
                    return assetHandler.shouldInterceptRequest(request)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (url != null && url.startsWith("https://appassets.androidplatform.net") && !pageLoadedLatch.isDone) {
                        pageLoadedLatch.complete(Unit)
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: RenderProcessGoneDetail?
                ): Boolean {
                    crashed.set(true)
                    val crashEx = IllegalStateException("WebView renderer process died")
                    if (!pageLoadedLatch.isDone) {
                        pageLoadedLatch.completeExceptionally(crashEx)
                    }
                    for ((_, fut) in pendingJsFrames) {
                        fut.completeExceptionally(crashEx)
                    }
                    pendingJsFrames.clear()
                    activeVisualFutureRef.getAndSet(null)?.completeExceptionally(crashEx)
                    synchronized(audioStreamLock) {
                        audioCaptureFuture?.completeExceptionally(
                            IllegalStateException("WebView renderer died during audio capture")
                        )
                    }
                    onRenderProcessCrash()
                    return true
                }
            }
        }
    }

    /**
     * Executes Stage 1 (JS Compute Fence) + Stage 2 (Chromium VisualStateCallback)
     * guarded by Watchdog (8000ms for frame 0 shader/font warmup, 5000ms thereafter).
     */
    fun renderAndAwaitCompositor(
        frameIndex: Int,
        timeSec: Double,
        frameId: Long,
        isPrimaryFrame: Boolean = true
    ) {
        if (crashed.get()) {
            error("WebView render process crashed")
        }

        val jsFuture = CompletableFuture<String>()
        pendingJsFrames[frameId] = jsFuture

        mainHandler.post {
            val wv = webView
            if (wv == null || crashed.get()) {
                jsFuture.completeExceptionally(IllegalStateException("WebView unavailable"))
                return@post
            }
            val script = "window.__HYPERDROID__ && window.__HYPERDROID__.renderFrame($frameIndex, $timeSec, $frameId, $isPrimaryFrame);"
            wv.evaluateJavascript(script, null)
        }

        val watchdogMs = if (frameIndex == 0) 8_000L else 5_000L
        val jsErr = try {
            jsFuture.get(watchdogMs, TimeUnit.MILLISECONDS)
        } catch (_: TimeoutException) {
            pendingJsFrames.remove(frameId)
            error("${watchdogMs}ms Watchdog Timeout at frame $frameIndex (t=${"%.3f".format(timeSec)}s). Possible infinite loop or stalled shader.")
        } finally {
            pendingJsFrames.remove(frameId)
        }

        if (jsErr.isNotBlank()) {
            error("JS Runtime Error at frame $frameIndex: $jsErr")
        }

        val visualFuture = CompletableFuture<Unit>()
        activeVisualFutureRef.set(visualFuture)
        mainHandler.post {
            val wv = webView
            if (wv == null || crashed.get()) {
                visualFuture.completeExceptionally(IllegalStateException("WebView unavailable for VisualStateCallback"))
                return@post
            }
            wv.postVisualStateCallback(frameId, object : WebView.VisualStateCallback() {
                override fun onComplete(requestId: Long) {
                    visualFuture.complete(Unit)
                }
            })
        }

        try {
            visualFuture.get(watchdogMs, TimeUnit.MILLISECONDS)
        } catch (_: TimeoutException) {
            error("${watchdogMs}ms Watchdog Timeout waiting for Chromium VisualStateCallback at frame $frameIndex.")
        } finally {
            activeVisualFutureRef.compareAndSet(visualFuture, null)
        }
    }

    /**
     * Streams captured Web Audio graph from JS OfflineAudioContext chunks directly into a disk PCM file.
     */
    fun captureWebAudioPcm(durationSec: Double, sampleRate: Int, outputPcmFile: File): WebAudioCaptureResult {
        if (crashed.get() || webView == null) {
            return WebAudioCaptureResult(false, 0L, 0, 0f, 0f)
        }
        val fut = CompletableFuture<WebAudioCaptureResult>()
        synchronized(audioStreamLock) {
            audioCaptureFuture = fut
            audioWrittenBytes = 0L
            audioMaxBytesBudget = maxOf(
                4L * 1024L * 1024L,
                ceil(durationSec * sampleRate.toDouble() * 4.0 * 1.15).toLong()
            )
            audioOutputStream = BufferedOutputStream(FileOutputStream(outputPcmFile), 64 * 1024)
        }

        try {
            mainHandler.post {
                val wv = webView
                if (wv == null || crashed.get()) {
                    fut.completeExceptionally(IllegalStateException("WebView unavailable for Web Audio capture"))
                    return@post
                }
                wv.evaluateJavascript(
                    "window.__HYPERDROID__ && window.__HYPERDROID__.exportCapturedAudio($durationSec, $sampleRate);",
                    null
                )
            }
            val timeoutMs = maxOf(30_000L, (durationSec * 1500.0).toLong())
            return fut.get(timeoutMs, TimeUnit.MILLISECONDS)
        } finally {
            synchronized(audioStreamLock) {
                try {
                    audioOutputStream?.flush()
                    audioOutputStream?.close()
                } catch (ex: Exception) {
                    Log.w("HyperDroidWebView", "Failed closing audio capture stream: ${ex.message}")
                }
                audioOutputStream = null
                audioCaptureFuture = null
            }
        }
    }

    fun abortPending(reason: String = "Render cancelled") {
        val ex = CancellationException(reason)
        if (!pageLoadedLatch.isDone) {
            pageLoadedLatch.completeExceptionally(ex)
        }
        for ((id, fut) in pendingJsFrames) {
            fut.completeExceptionally(ex)
            pendingJsFrames.remove(id)
        }
        activeVisualFutureRef.getAndSet(null)?.let { vf ->
            if (!vf.isDone) vf.completeExceptionally(ex)
        }
        synchronized(audioStreamLock) {
            val af = audioCaptureFuture
            if (af != null && !af.isDone) {
                af.completeExceptionally(ex)
            }
        }
    }

    fun release() {
        abortPending("WebView host released")
        val done = CompletableFuture<Unit>()
        mainHandler.post {
            try {
                presentation?.dismiss()
            } catch (ex: Exception) {
                Log.w("HyperDroidWebView", "Presentation dismiss warning: ${ex.message}")
            }
            try {
                if (fallbackRoot != null) {
                    fallbackWm?.removeViewImmediate(fallbackRoot)
                }
            } catch (ex: Exception) {
                Log.w("HyperDroidWebView", "Fallback view removal warning: ${ex.message}")
            }
            try {
                webView?.stopLoading()
                webView?.destroy()
            } catch (ex: Exception) {
                Log.w("HyperDroidWebView", "WebView destroy warning: ${ex.message}")
            }
            try {
                virtualDisplay?.release()
            } catch (ex: Exception) {
                Log.w("HyperDroidWebView", "VirtualDisplay release warning: ${ex.message}")
            }
            presentation = null
            fallbackRoot = null
            fallbackWm = null
            webView = null
            virtualDisplay = null
            done.complete(Unit)
        }
        try {
            done.get(3_000L, TimeUnit.MILLISECONDS)
        } catch (ex: Exception) {
            Log.w("HyperDroidWebView", "Timed out waiting for WebView release: ${ex.message}")
        }
    }

    private inner class SandboxJsBridge {
        @JavascriptInterface
        fun onFrameReady(frameId: Long, errorMessage: String?) {
            val safeMsg = (errorMessage ?: "").take(1024)
            pendingJsFrames.remove(frameId)?.complete(safeMsg)
        }

        @JavascriptInterface
        fun onSandboxError(message: String?, line: Int, column: Int, source: String?) {
            val safeMessage = (message ?: "Unknown JS error").take(1024)
            val safeSource = (source ?: "runtime").take(160)
            val formatted = if (line > 0) "$safeMessage (Line $line:$column, $safeSource)" else "$safeMessage ($safeSource)"
            lastJsError = formatted
        }

        @JavascriptInterface
        fun onDurationDetected(durationSec: Double) {
            Log.d("HyperDroidWebView", "Detected composition duration=${"%.2f".format(durationSec)}s")
        }

        @JavascriptInterface
        fun onWebAudioPcmChunk(base64Pcm: String?) {
            if (base64Pcm.isNullOrEmpty()) return
            if (base64Pcm.length > 512_000) {
                val err = IllegalArgumentException("Oversized Web Audio PCM chunk (${base64Pcm.length} chars)")
                synchronized(audioStreamLock) {
                    audioCaptureFuture?.completeExceptionally(err)
                }
                return
            }
            try {
                val bytes = Base64.decode(base64Pcm, Base64.DEFAULT)
                synchronized(audioStreamLock) {
                    if (audioWrittenBytes + bytes.size > audioMaxBytesBudget) {
                        val err = IllegalStateException("Web Audio PCM capture exceeded byte budget ($audioMaxBytesBudget bytes)")
                        audioCaptureFuture?.completeExceptionally(err)
                        return
                    }
                    audioOutputStream?.write(bytes)
                    audioWrittenBytes += bytes.size
                }
            } catch (ex: Exception) {
                Log.e("HyperDroidWebView", "Failed writing Web Audio PCM chunk: ${ex.message}", ex)
                synchronized(audioStreamLock) {
                    audioCaptureFuture?.completeExceptionally(ex)
                }
            }
        }

        @JavascriptInterface
        fun onWebAudioCaptureComplete(
            ok: Boolean,
            totalFrames: Long,
            eventCount: Int,
            peakAmp: Double,
            post1sPeakAmp: Double,
            errorMessage: String?
        ) {
            val fut = synchronized(audioStreamLock) { audioCaptureFuture } ?: return
            if (!ok) {
                val msg = (errorMessage ?: "Unknown Web Audio offline capture error").take(512)
                fut.completeExceptionally(IllegalStateException("Web Audio capture failed: $msg"))
                return
            }
            fut.complete(
                WebAudioCaptureResult(
                    hasAudio = eventCount > 0 && totalFrames > 0,
                    totalFrames = totalFrames,
                    eventCount = eventCount,
                    peakAmplitude = peakAmp.toFloat(),
                    post1sPeakAmplitude = post1sPeakAmp.toFloat()
                )
            )
        }
    }
}
