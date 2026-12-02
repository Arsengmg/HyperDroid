package com.hyperdroid.app.bridge

import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.media.Image
import android.media.ImageReader
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Log
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.hyperdroid.app.render.CapabilityProber
import com.hyperdroid.app.render.ColorGradeParams
import com.hyperdroid.app.render.GlDualLayerCompositor
import com.hyperdroid.app.render.OfflineCdnAssetHandler
import com.hyperdroid.app.render.VirtualWebViewHost
import com.hyperdroid.app.service.RenderForegroundService
import com.hyperdroid.app.service.RenderTelemetrySnapshot
import com.hyperdroid.app.service.WifiSyncReceiver
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

@CapacitorPlugin(name = "HyperRender")
class HyperRenderPlugin : Plugin() {

    private var wifiReceiver: WifiSyncReceiver? = null
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val captureExecutor = Executors.newSingleThreadExecutor()
    private val sessionPickedMediaUris = ConcurrentHashMap.newKeySet<String>()
    private val captureInFlight = AtomicBoolean(false)

    override fun load() {
        super.load()
        RenderForegroundService.telemetryListener = { snap ->
            notifyListeners("renderTelemetry", snapshotToJs(snap))
        }
        wifiReceiver = WifiSyncReceiver { payload ->
            val obj = JSObject().apply {
                put("name", payload.name)
                put("codeMode", payload.codeMode)
                put("singleHtml", payload.singleHtml)
                put("indexHtml", payload.indexHtml)
                put("styleCss", payload.styleCss)
                put("scriptJs", payload.scriptJs)
                put("variablesJson", payload.variablesJson)
                put("durationSec", payload.durationSec)
                put("fps", payload.fps)
            }
            notifyListeners("wifiProjectReceived", obj)
        }
    }

    override fun handleOnDestroy() {
        RenderForegroundService.telemetryListener = null
        wifiReceiver?.shutdown()
        ioExecutor.shutdownNow()
        captureExecutor.shutdownNow()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun probeCapabilities(call: PluginCall) {
        val res = CapabilityProber.probe(context)
        val ret = JSObject().apply {
            put("isNative", true)
            put("platform", "android")
            put("selectedCodec", res.selectedCodec)
            put("hardwareAccelerated", res.hardwareAccelerated)
            put("hevcSupported", res.hevcSupported)
            put("maxWidth", res.maxWidth)
            put("maxHeight", res.maxHeight)
            put("freeStorageBytes", res.freeStorageBytes)
            put("totalRamBytes", res.totalRamBytes)
            put("availRamBytes", res.availRamBytes)
            put("thermalStatus", res.thermalStatus)
            put("androidSdkInt", res.androidSdkInt)
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun startRender(call: PluginCall) {
        val rawJobId = call.getString("jobId") ?: return call.reject("Missing jobId")
        val jobId = rawJobId.trim()
        if (!Regex("^[A-Za-z0-9_-]{1,64}$").matches(jobId)) {
            return call.reject("Invalid jobId format")
        }
        val htmlContent = call.getString("htmlContent") ?: return call.reject("Missing htmlContent")
        if (htmlContent.isBlank()) return call.reject("htmlContent cannot be empty")
        if (htmlContent.length > 16 * 1024 * 1024) {
            return call.reject("htmlContent exceeds 16 MB limit")
        }
        val config = call.getObject("config") ?: return call.reject("Missing config")
        val width = config.optInt("width", 0)
        val height = config.optInt("height", 0)
        val fps = config.optInt("fps", 0)
        val durationSec = config.optDouble("durationSec", -1.0)
        if (width !in 16..4096 || height !in 16..4096) {
            return call.reject("Render dimensions out of range (16..4096)")
        }
        if (fps !in 1..60) {
            return call.reject("Render FPS must be between 1 and 60")
        }
        if (!durationSec.isFinite() || durationSec < 0.5) {
            return call.reject("Render durationSec must be >= 0.5")
        }
        if (!RenderForegroundService.tryAcquireStartSlot()) {
            return call.reject("Export lain sedang berjalan. Batalkan terlebih dahulu.")
        }

        val rawAliases = call.getArray("mediaAliases") ?: JSArray()
        val sanitizedAliases = JSArray()
        for (i in 0 until rawAliases.length()) {
            val item = rawAliases.optJSONObject(i) ?: continue
            val uriStr = item.optString("uri", "")
            if (uriStr.isNotBlank() && !isAuthorizedMediaUri(uriStr)) {
                Log.w("HyperDroidPlugin", "Blocked unauthorized media URI in startRender: $uriStr")
                continue
            }
            sanitizedAliases.put(item)
        }

        val payload = JSObject().apply {
            put("jobId", jobId)
            put("htmlContent", htmlContent)
            put("config", config)
            put("mediaAliases", sanitizedAliases)
        }

        try {
            ioExecutor.execute {
                try {
                    val payloadFile = File(context.cacheDir, "render_job_$jobId.json")
                    payloadFile.writeText(payload.toString())

                    val svcIntent = Intent(context, RenderForegroundService::class.java).apply {
                        action = RenderForegroundService.ACTION_START
                        putExtra(RenderForegroundService.EXTRA_PAYLOAD_FILE, payloadFile.absolutePath)
                    }
                    ContextCompat.startForegroundService(context, svcIntent)

                    call.resolve(JSObject().apply {
                        put("jobId", jobId)
                        put("started", true)
                    })
                } catch (ex: Exception) {
                    RenderForegroundService.releaseStartSlotOnError()
                    Log.e("HyperDroidPlugin", "Failed dispatching render job $jobId: ${ex.message}", ex)
                    call.reject("Failed starting render service: ${ex.message}")
                }
            }
        } catch (ex: Exception) {
            RenderForegroundService.releaseStartSlotOnError()
            call.reject("Failed scheduling render dispatch: ${ex.message}")
        }
    }

    @PluginMethod
    fun cancelRender(call: PluginCall) {
        val jobId = call.getString("jobId")
        RenderForegroundService.requestCancel(jobId)
        try {
            val svcIntent = Intent(context, RenderForegroundService::class.java).apply {
                action = RenderForegroundService.ACTION_CANCEL
                if (!jobId.isNullOrBlank()) {
                    putExtra(RenderForegroundService.EXTRA_JOB_ID, jobId)
                }
            }
            context.startService(svcIntent)
        } catch (ex: Exception) {
            Log.w("HyperDroidPlugin", "cancelRender startService notice (flag already flipped): ${ex.message}")
        }
        call.resolve(JSObject().apply { put("cancelled", true) })
    }

    @PluginMethod
    fun getRenderStatus(call: PluginCall) {
        val snap = RenderForegroundService.latestSnapshot
        if (snap == null) {
            call.resolve(
                snapshotToJs(
                    RenderTelemetrySnapshot(
                        jobId = call.getString("jobId"),
                        stage = "IDLE",
                        currentFrame = 0,
                        totalFrames = 0,
                        currentSegment = 0,
                        totalSegments = 0,
                        renderFps = 0.0,
                        elapsedMs = 0L,
                        etaMs = 0L,
                        thermalStatus = "NOMINAL",
                        thermalDelayMs = 0L,
                        availRamMb = 0L,
                        outputUri = null,
                        outputPath = null,
                        errorMessage = null,
                        diagnostics = null
                    )
                )
            )
        } else {
            call.resolve(snapshotToJs(snap))
        }
    }

    @PluginMethod
    fun startWifiPushServer(call: PluginCall) {
        val port = call.getInt("port", 8765) ?: 8765
        val loopbackOnly = call.getBoolean("loopbackOnly", true) ?: true
        if (port !in 1024..65535) return call.reject("Invalid port range (1024..65535)")
        val receiver = wifiReceiver ?: return call.reject("Receiver unavailable")
        try {
            val urls = receiver.start(port, loopbackOnly = loopbackOnly)
            call.resolve(wifiStateToJs(receiver, urls))
        } catch (ex: Exception) {
            call.reject("Failed to bind Wi-Fi receiver: ${ex.message}")
        }
    }

    @PluginMethod
    fun stopWifiPushServer(call: PluginCall) {
        wifiReceiver?.stop()
        call.resolve(JSObject().apply { put("stopped", true) })
    }

    @PluginMethod
    fun getWifiPushStatus(call: PluginCall) {
        val receiver = wifiReceiver ?: return call.reject("Receiver unavailable")
        call.resolve(wifiStateToJs(receiver, receiver.getLocalUrls()))
    }

    @PluginMethod
    fun pickLocalMedia(call: PluginCall) {
        val kind = call.getString("kind") ?: "audio-bgm"
        val mime = when (kind) {
            "audio-bgm", "audio-sfx" -> "audio/*"
            "video-bg" -> "video/*"
            "image" -> "image/*"
            else -> "*/*"
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        startActivityForResult(call, intent, "onMediaPicked")
    }

    @ActivityCallback
    private fun onMediaPicked(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        if (result.resultCode != Activity.RESULT_OK) {
            call.resolve(JSObject().apply { put("cancelled", true) })
            return
        }
        val uri = result.data?.data
        if (uri == null) {
            call.resolve(JSObject().apply { put("cancelled", true) })
            return
        }
        ioExecutor.execute {
            sessionPickedMediaUris.add(uri.toString())

            try {
                context.contentResolver.takePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            } catch (ex: Exception) {
                Log.w("HyperDroidPlugin", "Persistable URI permission not granted for $uri: ${ex.message}")
            }

            var fileName = "media_file"
            var sizeBytes = 0L
            try {
                val cursor: Cursor? = context.contentResolver.query(uri, null, null, null, null)
                cursor?.use {
                    if (it.moveToFirst()) {
                        val nameIdx = it.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        val sizeIdx = it.getColumnIndex(OpenableColumns.SIZE)
                        if (nameIdx >= 0) fileName = it.getString(nameIdx) ?: fileName
                        if (sizeIdx >= 0) sizeBytes = it.getLong(sizeIdx)
                    }
                }
            } catch (ex: Exception) {
                Log.w("HyperDroidPlugin", "Metadata query warning for $uri: ${ex.message}")
            }

            val mimeType = context.contentResolver.getType(uri) ?: "application/octet-stream"
            var durationSec: Double? = null
            if (mimeType.startsWith("audio/") || mimeType.startsWith("video/")) {
                val mmr = MediaMetadataRetriever()
                try {
                    mmr.setDataSource(context, uri)
                    val msStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                    if (msStr != null) {
                        durationSec = msStr.toLong() / 1000.0
                    }
                } catch (ex: Exception) {
                    Log.w("HyperDroidPlugin", "MediaMetadataRetriever failed for $uri: ${ex.message}")
                } finally {
                    try {
                        mmr.release()
                    } catch (ex: Exception) {
                        Log.w("HyperDroidPlugin", "MediaMetadataRetriever release warning: ${ex.message}")
                    }
                }
            }

            val ret = JSObject().apply {
                put("cancelled", false)
                put("fileName", fileName)
                put("mimeType", mimeType)
                put("sizeBytes", sizeBytes)
                if (durationSec != null) put("durationSec", durationSec)
                put("uri", uri.toString())
            }
            call.resolve(ret)
        }
    }

    @PluginMethod
    fun shareVideoUri(call: PluginCall) {
        val uriStr = call.getString("uri")?.trim() ?: return call.reject("Missing uri")
        val parsedUri = Uri.parse(uriStr)
        if (parsedUri.scheme != "content") {
            return call.reject("Only MediaStore content:// URIs can be shared")
        }
        val authority = parsedUri.authority.orEmpty()
        val isMediaStore = authority.equals(MediaStore.AUTHORITY, ignoreCase = true)
        val isAllowedLegacyExport = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
            isBlockedInternalAuthority(authority, context.packageName) &&
            (parsedUri.path?.startsWith("/app_movies/") == true || parsedUri.path?.startsWith("/internal_movies/") == true)
        if (!isMediaStore && !isAllowedLegacyExport) {
            return call.reject("Unauthorized video URI authority for sharing")
        }
        val title = (call.getString("title") ?: "Share HyperDroid MP4").take(120)
        try {
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "video/mp4"
                putExtra(Intent.EXTRA_STREAM, parsedUri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(Intent.createChooser(shareIntent, title))
            call.resolve(JSObject().apply { put("shared", true) })
        } catch (ex: Exception) {
            call.reject("Unable to launch share sheet: ${ex.message}")
        }
    }

    @PluginMethod
    fun captureFramePng(call: PluginCall) {
        if (RenderForegroundService.isBusy()) {
            return call.reject("Tidak dapat mengambil snapshot saat export video sedang berjalan.")
        }
        if (!captureInFlight.compareAndSet(false, true)) {
            return call.reject("Pengambilan snapshot PNG sebelumnya masih diproses. Tunggu sebentar.")
        }

        var dispatchedToExecutor = false
        try {
            val htmlContent = call.getString("htmlContent") ?: return call.reject("Missing htmlContent")
            if (htmlContent.isBlank()) return call.reject("htmlContent cannot be empty")
            if (htmlContent.length > 16 * 1024 * 1024) {
                return call.reject("htmlContent exceeds 16 MB limit")
            }

            val reqW = call.getInt("width", 0) ?: 0
            val reqH = call.getInt("height", 0) ?: 0
            val (width, height) = validateSnapshotDimensions(reqW, reqH)
                ?: return call.reject("Snapshot dimensions out of range (16..4096)")

            val rawTimeSec = call.getDouble("currentTimeSec", 0.0) ?: 0.0
            if (!rawTimeSec.isFinite() || rawTimeSec < 0.0) {
                return call.reject("Snapshot currentTimeSec must be finite and >= 0")
            }
            val fps = call.getInt("fps", 30) ?: 30
            if (fps !in 1..60) {
                return call.reject("Snapshot fps must be between 1 and 60")
            }
            val durationSec = call.getDouble("durationSec", 10.0) ?: 10.0
            if (!durationSec.isFinite() || durationSec < 0.5) {
                return call.reject("Snapshot durationSec must be >= 0.5")
            }

            val transparentOverlay = call.getBoolean("transparentOverlay", false) ?: false
            val gradeObj = call.getObject("colorGrade")
            val grade = if (gradeObj != null) {
                ColorGradeParams(
                    exposure = gradeObj.optDouble("exposure", 0.0).toFloat(),
                    contrast = gradeObj.optDouble("contrast", 1.0).toFloat(),
                    saturation = gradeObj.optDouble("saturation", 1.0).toFloat(),
                    temperature = gradeObj.optDouble("temperature", 0.0).toFloat(),
                    vignette = gradeObj.optDouble("vignette", 0.0).toFloat()
                )
            } else ColorGradeParams()
            val hasCustomGrade = grade.exposure != 0f ||
                grade.contrast != 1f ||
                grade.saturation != 1f ||
                grade.temperature != 0f ||
                grade.vignette != 0f
            val safeName = sanitizePngFileName(call.getString("fileName"))

            val aliasesArr = call.getArray("mediaAliases") ?: JSArray()
            val aliasMap = HashMap<String, String>()
            for (i in 0 until aliasesArr.length()) {
                val item = aliasesArr.optJSONObject(i) ?: continue
                val alias = item.optString("alias", "")
                val uriStr = item.optString("uri", "")
                if (alias.isNotBlank() && uriStr.isNotBlank()) {
                    if (!isAuthorizedMediaUri(uriStr)) {
                        Log.w("HyperDroidPlugin", "Blocked unauthorized media URI in captureFramePng: $uriStr")
                        continue
                    }
                    aliasMap[alias] = uriStr
                    if (alias.startsWith("./")) aliasMap[alias.removePrefix("./")] = uriStr
                }
            }

            captureExecutor.execute {
                var readerThread: HandlerThread? = null
                var imageReader: ImageReader? = null
                var glCompositor: GlDualLayerCompositor? = null
                var webHost: VirtualWebViewHost? = null
                var acquiredImage: Image? = null
                var paddedBitmap: Bitmap? = null
                var finalBitmap: Bitmap? = null

                try {
                    val viewportSpec = CapabilityProber.computeRenderViewportSpec(width, height)
                    val assetHandler = OfflineCdnAssetHandler(context, htmlContent, aliasMap)
                    val crashed = AtomicBoolean(false)

                    readerThread = HandlerThread("HyperDroidPngCapture").apply { start() }
                    val readerHandler = Handler(readerThread.looper)
                    imageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3)

                    val frameLatchRef = AtomicReference<CountDownLatch?>(null)
                    imageReader.setOnImageAvailableListener({
                        frameLatchRef.get()?.countDown()
                    }, readerHandler)

                    val renderSurface = if (hasCustomGrade) {
                        val comp = GlDualLayerCompositor(
                            width = width,
                            height = height,
                            initialEncoderSurface = imageReader.surface,
                            hasBgVideoLayer = false
                        )
                        comp.initGl()
                        glCompositor = comp
                        comp.webSurface
                    } else {
                        imageReader.surface
                    }

                    webHost = VirtualWebViewHost(
                        context = context,
                        viewportSpec = viewportSpec,
                        surface = renderSurface,
                        transparentOverlay = transparentOverlay,
                        assetHandler = assetHandler,
                        onRenderProcessCrash = { crashed.set(true) }
                    )
                    webHost.initializeSync(timeoutMs = 15_000L)
                    if (crashed.get()) error("WebView renderer crashed during PNG snapshot initialization")

                    // Drain initial splash/page-load frame(s) queued before deterministic seek
                    while (true) {
                        val stale = imageReader.acquireLatestImage() ?: break
                        stale.close()
                    }

                    val seekLatch = CountDownLatch(1)
                    frameLatchRef.set(seekLatch)
                    val webLatch1 = glCompositor?.prepareWebLatch()
                    webHost.renderAndAwaitCompositor(
                        frameIndex = 0,
                        timeSec = rawTimeSec,
                        frameId = 1L,
                        isPrimaryFrame = true
                    )
                    glCompositor?.latchAndCompositeFrame(
                        ptsNs = 0L,
                        webWaitLatch = webLatch1,
                        bgWaitLatch = null,
                        transparentOverlay = transparentOverlay,
                        grade = grade,
                        isFirstFrame = true
                    )
                    seekLatch.await(1_500L, TimeUnit.MILLISECONDS)

                    acquiredImage = imageReader.acquireLatestImage()
                    if (acquiredImage == null && !crashed.get()) {
                        val retryLatch = CountDownLatch(1)
                        frameLatchRef.set(retryLatch)
                        val webLatch2 = glCompositor?.prepareWebLatch()
                        webHost.renderAndAwaitCompositor(
                            frameIndex = 1,
                            timeSec = rawTimeSec,
                            frameId = 2L,
                            isPrimaryFrame = true
                        )
                        glCompositor?.latchAndCompositeFrame(
                            ptsNs = 33_333_333L,
                            webWaitLatch = webLatch2,
                            bgWaitLatch = null,
                            transparentOverlay = transparentOverlay,
                            grade = grade,
                            isFirstFrame = false
                        )
                        retryLatch.await(1_500L, TimeUnit.MILLISECONDS)
                        acquiredImage = imageReader.acquireLatestImage()
                    }

                    val frameImg = acquiredImage
                        ?: error(webHost.lastJsError ?: "WebView did not produce a frame for PNG snapshot")

                    val plane = frameImg.planes[0]
                    val buffer = plane.buffer
                    val pixelStride = plane.pixelStride
                    val rowStride = plane.rowStride
                    val rowPadding = rowStride - pixelStride * width
                    val paddedWidth = width + if (pixelStride > 0) rowPadding / pixelStride else 0

                    paddedBitmap = Bitmap.createBitmap(paddedWidth, height, Bitmap.Config.ARGB_8888)
                    paddedBitmap.copyPixelsFromBuffer(buffer)
                    finalBitmap = if (paddedWidth == width) {
                        paddedBitmap
                    } else {
                        val cropped = Bitmap.createBitmap(paddedBitmap, 0, 0, width, height)
                        paddedBitmap.recycle()
                        paddedBitmap = null
                        cropped
                    }

                    val bos = ByteArrayOutputStream()
                    if (!finalBitmap.compress(Bitmap.CompressFormat.PNG, 100, bos)) {
                        error("Failed compressing captured frame into PNG")
                    }
                    val pngBytes = bos.toByteArray()
                    val (contentUri, displayPath, byteSize) = writePngBytesToMediaStore(pngBytes, safeName)

                    call.resolve(JSObject().apply {
                        put("saved", true)
                        put("fileName", safeName)
                        put("contentUri", contentUri)
                        put("displayPath", displayPath)
                        put("width", width)
                        put("height", height)
                        put("byteSize", byteSize)
                    })
                } catch (ex: Exception) {
                    Log.e("HyperDroidPlugin", "captureFramePng failed: ${ex.message}", ex)
                    call.reject("Gagal menangkap & menyimpan frame PNG: ${ex.message}")
                } finally {
                    try {
                        acquiredImage?.close()
                    } catch (e: Exception) {
                        Log.w("HyperDroidPlugin", "acquiredImage close warn: ${e.message}")
                    }
                    try {
                        if (finalBitmap != null && finalBitmap !== paddedBitmap && !finalBitmap.isRecycled) {
                            finalBitmap.recycle()
                        }
                    } catch (e: Exception) {
                        Log.w("HyperDroidPlugin", "finalBitmap recycle warn: ${e.message}")
                    }
                    try {
                        if (paddedBitmap != null && !paddedBitmap.isRecycled) {
                            paddedBitmap.recycle()
                        }
                    } catch (e: Exception) {
                        Log.w("HyperDroidPlugin", "paddedBitmap recycle warn: ${e.message}")
                    }
                    try {
                        webHost?.release()
                    } catch (e: Exception) {
                        Log.w("HyperDroidPlugin", "capture webHost release warn: ${e.message}")
                    }
                    try {
                        glCompositor?.release()
                    } catch (e: Exception) {
                        Log.w("HyperDroidPlugin", "capture glCompositor release warn: ${e.message}")
                    }
                    try {
                        imageReader?.close()
                    } catch (e: Exception) {
                        Log.w("HyperDroidPlugin", "imageReader close warn: ${e.message}")
                    }
                    try {
                        readerThread?.quitSafely()
                    } catch (e: Exception) {
                        Log.w("HyperDroidPlugin", "readerThread quit warn: ${e.message}")
                    }
                    captureInFlight.set(false)
                }
            }
            dispatchedToExecutor = true
        } finally {
            if (!dispatchedToExecutor) {
                captureInFlight.set(false)
            }
        }
    }

    private fun writePngBytesToMediaStore(bytes: ByteArray, safeName: String): Triple<String, String, Int> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
                put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/HyperDroid")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                ?: error("MediaStore gagal membuat file PNG di Pictures/HyperDroid")
            try {
                resolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                    out.flush()
                } ?: error("Gagal membuka stream output MediaStore untuk PNG")

                val publish = ContentValues().apply {
                    put(MediaStore.Images.Media.IS_PENDING, 0)
                }
                resolver.update(uri, publish, null, null)
                return Triple(uri.toString(), "Pictures/HyperDroid/$safeName", bytes.size)
            } catch (writeEx: Exception) {
                try {
                    resolver.delete(uri, null, null)
                } catch (cleanupEx: Exception) {
                    Log.w("HyperDroidPlugin", "Failed cleaning pending MediaStore PNG row: ${cleanupEx.message}")
                }
                throw writeEx
            }
        } else {
            @Suppress("DEPRECATION")
            val publicDir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "HyperDroid")
            val targetDir = if (publicDir.exists() || publicDir.mkdirs()) {
                publicDir
            } else {
                val fallbackDir = File(context.getExternalFilesDir(Environment.DIRECTORY_PICTURES), "HyperDroid")
                if (!fallbackDir.exists()) fallbackDir.mkdirs()
                fallbackDir
            }
            val target = File(targetDir, safeName)
            target.writeBytes(bytes)
            MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf("image/png"), null)
            return Triple(Uri.fromFile(target).toString(), target.absolutePath, bytes.size)
        }
    }

    private fun isAuthorizedMediaUri(uriStr: String): Boolean {
        val parsed = try {
            Uri.parse(uriStr)
        } catch (ex: Exception) {
            Log.w("HyperDroidPlugin", "Invalid media URI rejected: ${ex.message}")
            return false
        }
        if (parsed.scheme != "content") return false
        if (isBlockedInternalAuthority(parsed.authority, context.packageName)) return false
        if (sessionPickedMediaUris.contains(uriStr)) return true
        return try {
            context.contentResolver.persistedUriPermissions.any { perm ->
                perm.isReadPermission && perm.uri.toString() == uriStr
            }
        } catch (ex: Exception) {
            Log.w("HyperDroidPlugin", "Failed checking persisted URI permissions: ${ex.message}")
            false
        }
    }

    companion object {
        @JvmStatic
        fun isBlockedInternalAuthority(authority: String?, packageName: String): Boolean {
            if (authority.isNullOrBlank()) return false
            return authority.equals("$packageName.fileprovider", ignoreCase = true)
        }

        @JvmStatic
        fun sanitizePngFileName(rawFileName: String?): String {
            val raw = (rawFileName ?: "HyperDroid_Frame.png").trim()
            val sanitizedBase = Regex("[^A-Za-z0-9._-]").replace(raw, "_").replace(Regex("^\\.+"), "")
            val trimmedBase = (sanitizedBase.ifEmpty { "HyperDroid_Frame" }).take(100)
            return if (trimmedBase.lowercase().endsWith(".png")) {
                trimmedBase
            } else {
                "${trimmedBase.removeSuffix(".")}.png"
            }
        }

        @JvmStatic
        fun validateSnapshotDimensions(reqWidth: Int, reqHeight: Int): Pair<Int, Int>? {
            if (reqWidth !in 16..4096 || reqHeight !in 16..4096) return null
            return CapabilityProber.normalizeTargetDimensions(reqWidth, reqHeight, 2, 2)
        }
    }

    private fun wifiStateToJs(receiver: WifiSyncReceiver, urls: List<String>): JSObject {
        val urlArr = JSArray()
        for (u in urls) urlArr.put(u)
        return JSObject().apply {
            put("running", receiver.isRunning())
            put("port", receiver.port)
            put("urls", urlArr)
            put("token", receiver.token)
            put("lastReceivedName", receiver.lastReceivedName)
            put("lastReceivedAt", receiver.lastReceivedAt)
            put("error", null)
        }
    }

    private fun snapshotToJs(s: RenderTelemetrySnapshot): JSObject {
        return JSObject().apply {
            put("jobId", s.jobId)
            put("stage", s.stage)
            put("currentFrame", s.currentFrame)
            put("totalFrames", s.totalFrames)
            put("currentSegment", s.currentSegment)
            put("totalSegments", s.totalSegments)
            put("renderFps", s.renderFps)
            put("elapsedMs", s.elapsedMs)
            put("etaMs", s.etaMs)
            put("thermalStatus", s.thermalStatus)
            put("thermalDelayMs", s.thermalDelayMs)
            put("availRamMb", s.availRamMb)
            put("outputUri", s.outputUri)
            put("outputPath", s.outputPath)
            put("errorMessage", s.errorMessage)
            put("diagnostics", s.diagnostics)
        }
    }
}
