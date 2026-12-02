package com.hyperdroid.app.service

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaFormat
import android.net.Uri
import android.os.Build
import android.os.Debug
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import com.hyperdroid.app.audio.AudioEncodeDiagnostics
import com.hyperdroid.app.audio.AudioTrackInput
import com.hyperdroid.app.audio.SampleAccurateAudioEngine
import com.hyperdroid.app.render.CapabilityProber
import com.hyperdroid.app.render.ChunkedVideoEncoder
import com.hyperdroid.app.render.ColorGradeParams
import com.hyperdroid.app.render.GlDualLayerCompositor
import com.hyperdroid.app.render.LosslessSegmentStitcher
import com.hyperdroid.app.render.NativeBgVideoDecoder
import com.hyperdroid.app.render.OfflineCdnAssetHandler
import com.hyperdroid.app.render.VirtualWebViewHost
import com.hyperdroid.app.render.WebAudioCaptureResult
import org.json.JSONObject
import java.io.File
import java.util.Collections
import java.util.concurrent.CancellationException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

data class RenderTelemetrySnapshot(
    val jobId: String?,
    val stage: String,
    val currentFrame: Int,
    val totalFrames: Int,
    val currentSegment: Int,
    val totalSegments: Int,
    val renderFps: Double,
    val elapsedMs: Long,
    val etaMs: Long,
    val thermalStatus: String,
    val thermalDelayMs: Long,
    val availRamMb: Long,
    val outputUri: String?,
    val outputPath: String?,
    val errorMessage: String?,
    val diagnostics: String? = null
)

/**
 * Max-Performance Foreground Render Service (mediaProcessing / dataSync).
 * Eliminates per-frame Binder IPC & Notification GC churn, drives ADPF feedback loops,
 * adapts thermal micro-pacing cleanly, and guarantees zero-leak teardown across finish/cancel/error.
 */
class RenderForegroundService : Service() {

    private val workerExecutor = Executors.newSingleThreadExecutor()
    private val cancelled = AtomicBoolean(false)
    private val jobRunning = AtomicBoolean(false)
    private val pendingJobCount = AtomicInteger(0)
    private val activeWebHostRef = AtomicReference<VirtualWebViewHost?>(null)
    private var wakeLock: PowerManager.WakeLock? = null
    private val wakeLockLock = Any()
    private var cachedCancelPi: PendingIntent? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTimeout(startId: Int, fgsType: Int) {
        Log.w("HyperDroidRender", "ForegroundService timeout reached (fgsType=$fgsType); gracefully cancelling.")
        cancelled.set(true)
        activeJobCancelled.set(true)
        activeWebHostRef.get()?.abortPending("ForegroundService timeout")
        releaseWakeLock()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        cancelled.set(true)
        activeJobCancelled.set(true)
        activeWebHostRef.get()?.abortPending("Service destroyed")
        serviceBusy.set(false)
        activeJobIdRef.set(null)
        releaseWakeLock()
        workerExecutor.shutdownNow()
        super.onDestroy()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_CANCEL -> {
                val reqJobId = intent.getStringExtra(EXTRA_JOB_ID)
                if (!reqJobId.isNullOrBlank()) {
                    cancelledJobIds.add(reqJobId.trim())
                }
                if (shouldCancelJob(reqJobId, activeJobIdRef.get())) {
                    cancelled.set(true)
                    activeJobCancelled.set(true)
                    activeWebHostRef.get()?.abortPending("Render cancelled by user")
                }
                return START_NOT_STICKY
            }
            ACTION_START -> {
                ensureChannel()
                val notif = buildNotification("Preparing GPU render pipeline...", 0, 100)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
                    startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING)
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                } else {
                    startForeground(NOTIF_ID, notif)
                }

                val payloadPath = intent.getStringExtra(EXTRA_PAYLOAD_FILE)
                if (payloadPath.isNullOrBlank()) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    return START_NOT_STICKY
                }
                if (jobRunning.get() && !isCancelRequested()) {
                    try {
                        File(payloadPath).delete()
                    } catch (ex: Exception) {
                        Log.w("HyperDroidRender", "Failed deleting duplicate payload file: ${ex.message}")
                    }
                    return START_NOT_STICKY
                }
                pendingJobCount.incrementAndGet()
                acquireWakeLock(30 * 60 * 1000L)
                workerExecutor.execute { runJob(File(payloadPath)) }
            }
        }
        return START_NOT_STICKY
    }

    private fun isCancelRequested(jobId: String? = activeJobIdRef.get()): Boolean {
        if (cancelled.get() || activeJobCancelled.get()) return true
        return !jobId.isNullOrBlank() && cancelledJobIds.contains(jobId.trim())
    }

    private fun runJob(payloadFile: File) {
        jobRunning.set(true)
        serviceBusy.set(true)
        cancelled.set(false)
        activeJobCancelled.set(false)

        var jobId = "unknown"
        var totalFramesForCancel = 0
        var totalSegmentsForCancel = 0
        val workDir = File(cacheDir, "hyper_render_work_${System.currentTimeMillis()}")
        workDir.mkdirs()

        var glCompositor: GlDualLayerCompositor? = null
        var webHost: VirtualWebViewHost? = null
        var bgDecoder: NativeBgVideoDecoder? = null
        var activeEncoder: ChunkedVideoEncoder? = null
        var adpfSession: AdpfSessionHandle? = null

        try {
            val payload = JSONObject(payloadFile.readText())
            jobId = payload.getString("jobId")
            activeJobIdRef.set(jobId)
            if (isCancelRequested(jobId)) {
                emitCancelled(jobId, 0, 0, 0)
                return
            }
            val htmlContent = payload.getString("htmlContent")
            val cfg = payload.getJSONObject("config")
            val aliasesArr = payload.getJSONArray("mediaAliases")

            val useHevc = cfg.optString("codec", "h264") == "hevc"
            val targetMime = if (useHevc) MediaFormat.MIMETYPE_VIDEO_HEVC else MediaFormat.MIMETYPE_VIDEO_AVC
            val fps = cfg.getInt("fps").coerceIn(1, 60)
            val reqW = cfg.getInt("width")
            val reqH = cfg.getInt("height")
            val (width, height) = CapabilityProber.resolveEncoderDimensions(reqW, reqH, targetMime, fps)
            val viewportSpec = CapabilityProber.computeRenderViewportSpec(width, height)
            val rawDur = cfg.getDouble("durationSec")
            val durationSec = if (rawDur.isFinite() && rawDur >= 0.5) rawDur else 10.0
            val bitrateMbps = cfg.optInt("bitrateMbps", 12).coerceIn(2, 60)
            val transparentOverlay = cfg.optBoolean("transparentOverlay", false)
            val bgVideoAlias = if (cfg.isNull("bgVideoAlias")) null else cfg.optString("bgVideoAlias", "")

            val masterGainDb = cfg.optDouble("masterGainDb", 0.0).toFloat()
            val masterMuted = cfg.optBoolean("masterMuted", false)
            val monoSum = cfg.optBoolean("monoSum", false)

            val estimatedLockMs = maxOf(30 * 60 * 1000L, (durationSec * 4000.0).toLong() + 10 * 60 * 1000L)
            acquireWakeLock(estimatedLockMs)
            adpfSession = ThermalGovernor.openRenderHintSession(this, 1_000_000_000L / maxOf(1, fps).toLong())

            val gradeObj = cfg.optJSONObject("colorGrade")
            val grade = if (gradeObj != null) {
                ColorGradeParams(
                    exposure = gradeObj.optDouble("exposure", 0.0).toFloat(),
                    contrast = gradeObj.optDouble("contrast", 1.0).toFloat(),
                    saturation = gradeObj.optDouble("saturation", 1.0).toFloat(),
                    temperature = gradeObj.optDouble("temperature", 0.0).toFloat(),
                    vignette = gradeObj.optDouble("vignette", 0.0).toFloat()
                )
            } else ColorGradeParams()

            val blurObj = cfg.optJSONObject("motionBlur")
            val blurSamples = (blurObj?.optInt("samples", 1) ?: 1).coerceIn(1, 4)
            val rawShutter = blurObj?.optDouble("shutterAngle", 180.0) ?: 180.0
            val shutterAngle = if (rawShutter.isFinite()) rawShutter.coerceIn(45.0, 360.0) else 180.0

            val aliasMap = HashMap<String, String>()
            val audioInputs = ArrayList<AudioTrackInput>()
            var bgVideoUri: Uri? = null

            for (i in 0 until aliasesArr.length()) {
                val item = aliasesArr.getJSONObject(i)
                val alias = item.getString("alias")
                val uriStr = item.getString("uri")
                val kind = item.getString("kind")
                aliasMap[alias] = uriStr
                if (alias.startsWith("./")) aliasMap[alias.removePrefix("./")] = uriStr

                if (uriStr.isNotBlank()) {
                    if (kind == "audio-bgm" || kind == "audio-sfx") {
                        audioInputs.add(
                            AudioTrackInput(
                                alias = alias,
                                uri = Uri.parse(uriStr),
                                isBgm = kind == "audio-bgm",
                                startTimeSec = item.optDouble("startTimeSec", 0.0),
                                volume = item.optDouble("volume", 1.0).toFloat(),
                                muted = item.optBoolean("muted", false),
                                solo = item.optBoolean("solo", false)
                            )
                        )
                    } else if (kind == "video-bg" && (bgVideoAlias.isNullOrBlank() || alias == bgVideoAlias)) {
                        bgVideoUri = Uri.parse(uriStr)
                    }
                }
            }

            val totalFrames = maxOf(1, kotlin.math.round(durationSec * fps).toInt())
            totalFramesForCancel = totalFrames
            val segmentSec = if (getAvailRamMb() >= 4096L) 15 else 10
            val framesPerSegment = maxOf(1, fps * segmentSec)
            val totalSegments = (totalFrames + framesPerSegment - 1) / framesPerSegment
            totalSegmentsForCancel = totalSegments
            val startTimeMs = System.currentTimeMillis()
            val segmentFiles = ArrayList<File>()
            val hasBgLayer = bgVideoUri != null && transparentOverlay

            var thermalStatePeak = ThermalGovernor.getThermalLabel(this)
            var peakMemoryMb = sampleProcessMemoryMb()

            emitTelemetry(
                RenderTelemetrySnapshot(
                    jobId, "PREPARING", 0, totalFrames, 0, totalSegments, 0.0, 0L, 0L,
                    thermalStatePeak, 0L, getAvailRamMb(), null, null, null
                )
            )

            val assetHandler = OfflineCdnAssetHandler(this, htmlContent, aliasMap)
            val processCrashed = AtomicBoolean(false)
            var frameIdSeq = 1L
            var activeCodecName = ""
            var encoderHwAccel = false

            // Throttled caches for zero per-frame Binder IPC spam
            var lastThermalCheckMs = 0L
            var lastNotifUpdateMs = 0L
            var lastTelemetryEmitMs = 0L
            var cachedThermalLabel = thermalStatePeak
            var cachedCooldownMs = 0L
            var cachedAvailRamMb = getAvailRamMb()

            for (segIdx in 0 until totalSegments) {
                if (isCancelRequested()) {
                    emitCancelled(jobId, totalFrames, segIdx, totalSegments)
                    return
                }

                val segStartFrame = segIdx * framesPerSegment
                val segEndFrame = minOf(totalFrames, segStartFrame + framesPerSegment)
                val segFile = File(workDir, "seg_${"%03d".format(segIdx)}.mp4")

                var attempt = 0
                var segCompleted = false
                while (!segCompleted && attempt < 3) {
                    attempt++
                    if (segFile.exists()) segFile.delete()

                    try {
                        val effectivePreferHevc = if (segIdx > 0 && activeCodecName.isNotBlank()) {
                            activeCodecName.contains("hevc", ignoreCase = true) || activeCodecName.contains("265", ignoreCase = true)
                        } else {
                            useHevc
                        }
                        activeEncoder = ChunkedVideoEncoder(
                            width, height, fps, bitrateMbps, effectivePreferHevc, segFile,
                            pinnedCodecName = activeCodecName.takeIf { segIdx > 0 && it.isNotBlank() }
                        )
                        activeEncoder!!.start()
                        if (segIdx == 0) {
                            activeCodecName = activeEncoder!!.activeCodecName
                            encoderHwAccel = activeEncoder!!.isHardwareAccelerated
                        }

                        if (glCompositor == null || processCrashed.get()) {
                            try { webHost?.release() } catch (e: Exception) { Log.w("HyperDroidRender", "webHost release warn: ${e.message}") }
                            try { bgDecoder?.release() } catch (e: Exception) { Log.w("HyperDroidRender", "bgDecoder release warn: ${e.message}") }
                            try { glCompositor?.release() } catch (e: Exception) { Log.w("HyperDroidRender", "glCompositor release warn: ${e.message}") }
                            processCrashed.set(false)

                            glCompositor = GlDualLayerCompositor(
                                width = width,
                                height = height,
                                initialEncoderSurface = activeEncoder!!.inputSurface,
                                hasBgVideoLayer = hasBgLayer
                            )
                            glCompositor!!.initGl()

                            if (hasBgLayer && glCompositor!!.bgSurface != null) {
                                bgDecoder = NativeBgVideoDecoder(this, bgVideoUri!!, glCompositor!!.bgSurface!!)
                                bgDecoder!!.prepare()
                                glCompositor!!.setBgVideoAspect(bgDecoder!!.videoWidth, bgDecoder!!.videoHeight)
                            }

                            webHost = VirtualWebViewHost(
                                context = this,
                                viewportSpec = viewportSpec,
                                surface = glCompositor!!.webSurface,
                                transparentOverlay = transparentOverlay,
                                assetHandler = assetHandler,
                                onRenderProcessCrash = { processCrashed.set(true) }
                            )
                            activeWebHostRef.set(webHost)
                            webHost!!.initializeSync()
                        } else {
                            glCompositor!!.rebindEncoderSurface(activeEncoder!!.inputSurface)
                        }

                        val activeGl = glCompositor!!
                        val activeWeb = webHost!!

                        for (frameIdx in segStartFrame until segEndFrame) {
                            if (isCancelRequested()) {
                                emitCancelled(jobId, totalFrames, segIdx, totalSegments)
                                return
                            }
                            if (processCrashed.get()) {
                                error("WebView renderer process crashed mid-segment")
                            }

                            val frameStartNs = System.nanoTime()
                            val isFirstFrame = frameIdx == 0
                            val ptsNs = CapabilityProber.computeFramePtsNs(frameIdx.toLong(), fps)

                            if (blurSamples <= 1) {
                                val timeSec = frameIdx.toDouble() / fps.toDouble()
                                val webLatch = activeGl.prepareWebLatch()
                                val bgLatch: CountDownLatch? = if (hasBgLayer && bgDecoder != null) {
                                    bgDecoder!!.decodeFrameAtSec(timeSec) { activeGl.prepareBgLatch() }
                                } else null

                                activeWeb.renderAndAwaitCompositor(frameIdx, timeSec, frameIdSeq++, isPrimaryFrame = true)
                                activeGl.latchAndCompositeFrame(
                                    ptsNs = ptsNs,
                                    webWaitLatch = webLatch,
                                    bgWaitLatch = bgLatch,
                                    transparentOverlay = transparentOverlay,
                                    grade = grade,
                                    isFirstFrame = isFirstFrame
                                )
                            } else {
                                for (subIdx in 0 until blurSamples) {
                                    if (isCancelRequested()) {
                                        activeEncoder?.finishAndRelease(hadError = true)
                                        activeEncoder = null
                                        emitCancelled(jobId, totalFrames, segIdx, totalSegments)
                                        return
                                    }
                                    val subTimeSec = computeSubframeTimeSec(
                                        frameIndex = frameIdx,
                                        subframeIndex = subIdx,
                                        samples = blurSamples,
                                        shutterAngleDeg = shutterAngle,
                                        fps = fps
                                    )
                                    val webLatch = activeGl.prepareWebLatch()
                                    val bgLatch: CountDownLatch? = if (hasBgLayer && bgDecoder != null) {
                                        bgDecoder!!.decodeFrameAtSec(subTimeSec) { activeGl.prepareBgLatch() }
                                    } else null

                                    activeWeb.renderAndAwaitCompositor(
                                        frameIndex = frameIdx,
                                        timeSec = subTimeSec,
                                        frameId = frameIdSeq++,
                                        isPrimaryFrame = (subIdx == 0)
                                    )
                                    activeGl.accumulateSubframe(
                                        subframeIndex = subIdx,
                                        webWaitLatch = webLatch,
                                        bgWaitLatch = bgLatch,
                                        transparentOverlay = transparentOverlay,
                                        isFirstFrame = (isFirstFrame && subIdx == 0)
                                    )
                                }
                                activeGl.flushAccumulatorToEncoder(ptsNs, grade)
                            }

                            activeEncoder!!.drain(endOfStream = false)
                            adpfSession?.reportWorkDuration(System.nanoTime() - frameStartNs)

                            val nowMs = System.currentTimeMillis()
                            val doneCount = frameIdx + 1
                            val isBoundaryFrame = (frameIdx == 0 || frameIdx == totalFrames - 1)

                            if (isBoundaryFrame || nowMs - lastThermalCheckMs >= 500L) {
                                lastThermalCheckMs = nowMs
                                val (tLabel, tCooldown) = ThermalGovernor.getAdaptiveCooldownMs(this)
                                cachedThermalLabel = tLabel
                                cachedCooldownMs = tCooldown
                                cachedAvailRamMb = getAvailRamMb()
                                if (ThermalGovernor.severityRank(tLabel) > ThermalGovernor.severityRank(thermalStatePeak)) {
                                    thermalStatePeak = tLabel
                                }
                                val memNow = sampleProcessMemoryMb()
                                if (memNow > peakMemoryMb) peakMemoryMb = memNow
                            }

                            if (isBoundaryFrame || nowMs - lastNotifUpdateMs >= 500L) {
                                lastNotifUpdateMs = nowMs
                                val pct = ((doneCount * 100) / totalFrames).coerceIn(0, 100)
                                updateNotification("Rendering frame $doneCount/$totalFrames ($cachedThermalLabel)", pct, 100)
                            }

                            if (isBoundaryFrame || nowMs - lastTelemetryEmitMs >= 150L) {
                                lastTelemetryEmitMs = nowMs
                                val elapsedMs = maxOf(1L, nowMs - startTimeMs)
                                val speedFps = (doneCount * 1000.0) / elapsedMs
                                val etaMs = if (speedFps > 0.01) (((totalFrames - doneCount) / speedFps) * 1000.0).toLong() else 0L
                                emitTelemetry(
                                    RenderTelemetrySnapshot(
                                        jobId, "RENDERING_FRAMES", doneCount, totalFrames,
                                        segIdx + 1, totalSegments, speedFps, elapsedMs, etaMs,
                                        cachedThermalLabel, cachedCooldownMs, cachedAvailRamMb, null, null, null
                                    )
                                )
                            }

                            if (cachedCooldownMs > 0L && !isCancelRequested()) {
                                Thread.sleep(cachedCooldownMs)
                            }
                        }

                        if (isCancelRequested()) {
                            glCompositor?.detachEncoderSurface()
                            activeEncoder?.finishAndRelease(hadError = true)
                            activeEncoder = null
                            emitCancelled(jobId, totalFrames, segIdx, totalSegments)
                            return
                        }
                        glCompositor?.detachEncoderSurface()
                        activeEncoder!!.finishAndRelease(hadError = false)
                        activeEncoder = null
                        segCompleted = true
                    } catch (err: Throwable) {
                        try {
                            glCompositor?.detachEncoderSurface()
                            activeEncoder?.finishAndRelease(hadError = true)
                        } catch (relErr: Exception) {
                            Log.w("HyperDroidRender", "Encoder cleanup warn after error: ${relErr.message}")
                        }
                        activeEncoder = null
                        if (!isCancelRequested() && processCrashed.get() && attempt < 3) {
                            continue
                        }
                        throw err
                    }
                }
                segmentFiles.add(segFile)
            }

            if (isCancelRequested()) {
                emitCancelled(jobId, totalFrames, totalSegments, totalSegments)
                return
            }

            val videoPhaseElapsedMs = maxOf(1L, System.currentTimeMillis() - startTimeMs)
            val avgMsPerFrame = videoPhaseElapsedMs.toDouble() / totalFrames.toDouble()

            // Capture Web Audio graph (0.0s .. durationSec) while resident WebView holds full scheduled nodes
            val webAudioPcmFile = File(workDir, "web_audio_48k.pcm")
            val webAudioResult: WebAudioCaptureResult = if (!processCrashed.get()) {
                updateNotification("Capturing Web Audio offline PCM...", 94, 100)
                webHost?.captureWebAudioPcm(durationSec, SampleAccurateAudioEngine.SAMPLE_RATE, webAudioPcmFile)
                    ?: WebAudioCaptureResult(false, 0L, 0, 0f, 0f)
            } else {
                WebAudioCaptureResult(false, 0L, 0, 0f, 0f)
            }

            // Release heavy GPU/WebView pipeline before mixing & final muxing
            activeWebHostRef.set(null)
            try { webHost?.release() } catch (e: Exception) { Log.w("HyperDroidRender", "webHost final release warn: ${e.message}") }
            try { bgDecoder?.release() } catch (e: Exception) { Log.w("HyperDroidRender", "bgDecoder final release warn: ${e.message}") }
            try { glCompositor?.release() } catch (e: Exception) { Log.w("HyperDroidRender", "glCompositor final release warn: ${e.message}") }
            webHost = null
            bgDecoder = null
            glCompositor = null

            if (isCancelRequested()) {
                emitCancelled(jobId, totalFrames, totalSegments, totalSegments)
                return
            }

            var audioM4a: File? = null
            var audioDiag: AudioEncodeDiagnostics? = null
            val hasExternalAudio = audioInputs.any { !it.muted }
            if (hasExternalAudio || webAudioResult.hasAudio) {
                emitTelemetry(
                    RenderTelemetrySnapshot(
                        jobId, "MIXING_AUDIO", totalFrames, totalFrames, totalSegments, totalSegments,
                        0.0, System.currentTimeMillis() - startTimeMs, 0L,
                        ThermalGovernor.getThermalLabel(this), 0L, getAvailRamMb(), null, null, null
                    )
                )
                updateNotification("Mixing & encoding 48kHz AAC audio...", 96, 100)
                val candidateM4a = File(workDir, "mixed_audio.m4a")
                val diag = SampleAccurateAudioEngine.mixAndEncodeToM4a(
                    context = this,
                    tracks = audioInputs,
                    durationSec = durationSec,
                    outputM4a = candidateM4a,
                    workDir = workDir,
                    webAudioPcmFile = if (webAudioResult.hasAudio) webAudioPcmFile else null,
                    webAudioEventCount = webAudioResult.eventCount,
                    masterGainDb = masterGainDb,
                    masterMuted = masterMuted,
                    monoSum = monoSum,
                    isCancelled = { isCancelRequested(jobId) }
                )
                if (diag.hasAudio) {
                    audioM4a = candidateM4a
                    audioDiag = diag
                }
            }

            if (isCancelRequested(jobId)) {
                emitCancelled(jobId, totalFrames, totalSegments, totalSegments)
                return
            }

            emitTelemetry(
                RenderTelemetrySnapshot(
                    jobId, "STITCHING_MP4", totalFrames, totalFrames, totalSegments, totalSegments,
                    0.0, System.currentTimeMillis() - startTimeMs, 0L,
                    ThermalGovernor.getThermalLabel(this), 0L, getAvailRamMb(), null, null, null
                )
            )
            updateNotification("Stitching lossless CFR MP4...", 98, 100)
            val stagedMp4 = File(workDir, "final_staged.mp4")
            val stitchDiag = LosslessSegmentStitcher.stitchSegmentsAndAudio(segmentFiles, audioM4a, stagedMp4, fps)

            if (isCancelRequested(jobId)) {
                emitCancelled(jobId, totalFrames, totalSegments, totalSegments)
                return
            }

            emitTelemetry(
                RenderTelemetrySnapshot(
                    jobId, "SAVING_GALLERY", totalFrames, totalFrames, totalSegments, totalSegments,
                    0.0, System.currentTimeMillis() - startTimeMs, 0L,
                    ThermalGovernor.getThermalLabel(this), 0L, getAvailRamMb(), null, null, null
                )
            )
            val outName = "HyperDroid_${System.currentTimeMillis()}.mp4"
            val committed = LosslessSegmentStitcher.commitToGalleryAtomically(this, stagedMp4, outName)

            val totalElapsedMs = maxOf(1L, System.currentTimeMillis() - startTimeMs)
            val memEnd = sampleProcessMemoryMb()
            if (memEnd > peakMemoryMb) peakMemoryMb = memEnd
            val totalRenderTimeSec = totalElapsedMs / 1000.0

            val diagLine = buildString {
                append("selectedEncoderName=$activeCodecName isHardwareAccelerated=$encoderHwAccel ")
                append("avgMsPerFrame=${"%.2f".format(avgMsPerFrame)} totalRenderTimeSec=${"%.2f".format(totalRenderTimeSec)} ")
                append("peakMemoryMb=$peakMemoryMb thermalStatePeak=$thermalStatePeak ")
                append("logicalViewport=${viewportSpec.logicalWidth}x${viewportSpec.logicalHeight}@${"%.2f".format(viewportSpec.dpr)}x(${viewportSpec.densityDpi}dpi) ")
                append("captureSize=${width}x${height} outputVideoSize=${width}x${height} ")
                append("totalVideoFrames=${stitchDiag.totalVideoSamples} lastVideoPtsMs=${stitchDiag.lastVideoPtsMs} ")
                append("audioSampleRate=${SampleAccurateAudioEngine.SAMPLE_RATE} ")
                append("totalAudioSamples=${audioDiag?.totalAudioSamples ?: 0L} lastAudioPtsMs=${audioDiag?.lastAudioPtsMs ?: 0L} ")
                append("audioPeakAmplitude=${"%.4f".format(audioDiag?.overallPeakAmplitude ?: webAudioResult.peakAmplitude)} ")
                append("post1sAudioPeakAmplitude=${"%.4f".format(audioDiag?.post1sPeakAmplitude ?: webAudioResult.post1sPeakAmplitude)} ")
                append("webAudioEvents=${webAudioResult.eventCount} outputBytes=${stitchDiag.outputBytes}")
            }
            Log.i("HyperDroidExport", diagLine)

            emitTelemetry(
                RenderTelemetrySnapshot(
                    jobId, "COMPLETED", totalFrames, totalFrames, totalSegments, totalSegments,
                    (totalFrames * 1000.0) / totalElapsedMs, totalElapsedMs, 0L,
                    ThermalGovernor.getThermalLabel(this), 0L, getAvailRamMb(),
                    committed.contentUri, committed.displayPath, null, diagLine
                )
            )
        } catch (t: Throwable) {
            val cancelledError = isCancelRequested() ||
                t is CancellationException ||
                t.cause is CancellationException
            if (cancelledError) {
                Log.i("HyperDroidExport", "Export $jobId cancelled cleanly.")
                emitCancelled(jobId, totalFramesForCancel, 0, totalSegmentsForCancel)
            } else {
                Log.e("HyperDroidExport", "Export failed: ${t.message}", t)
                emitTelemetry(
                    RenderTelemetrySnapshot(
                        jobId, "ERROR", 0, 0, 0, 0, 0.0, 0L, 0L,
                        ThermalGovernor.getThermalLabel(this), 0L, getAvailRamMb(),
                        null, null, t.message ?: t.javaClass.simpleName
                    )
                )
            }
        } finally {
            activeWebHostRef.set(null)
            try { adpfSession?.close() } catch (e: Exception) { Log.w("HyperDroidRender", "ADPF close warn: ${e.message}") }
            try { activeEncoder?.finishAndRelease(hadError = true) } catch (e: Exception) { Log.w("HyperDroidRender", "Final encoder cleanup warn: ${e.message}") }
            try { webHost?.release() } catch (e: Exception) { Log.w("HyperDroidRender", "Final webHost cleanup warn: ${e.message}") }
            try { bgDecoder?.release() } catch (e: Exception) { Log.w("HyperDroidRender", "Final bgDecoder cleanup warn: ${e.message}") }
            try { glCompositor?.release() } catch (e: Exception) { Log.w("HyperDroidRender", "Final glCompositor cleanup warn: ${e.message}") }
            try { payloadFile.delete() } catch (e: Exception) { Log.w("HyperDroidRender", "Payload file delete warn: ${e.message}") }
            try { workDir.deleteRecursively() } catch (e: Exception) { Log.w("HyperDroidRender", "WorkDir cleanup warn: ${e.message}") }
            cancelledJobIds.remove(jobId)
            activeJobIdRef.set(null)
            jobRunning.set(false)
            serviceBusy.set(false)
            if (pendingJobCount.decrementAndGet() <= 0) {
                pendingJobCount.set(0)
                releaseWakeLock()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
    }

    private fun emitCancelled(jobId: String, totalFrames: Int, curSeg: Int, totalSeg: Int) {
        emitTelemetry(
            RenderTelemetrySnapshot(
                jobId, "CANCELLED", 0, totalFrames, curSeg, totalSeg, 0.0, 0L, 0L,
                ThermalGovernor.getThermalLabel(this), 0L, getAvailRamMb(), null, null, null
            )
        )
    }

    private fun emitTelemetry(snapshot: RenderTelemetrySnapshot) {
        latestSnapshot = snapshot
        telemetryListener?.invoke(snapshot)
    }

    private fun sampleProcessMemoryMb(): Long {
        val rt = Runtime.getRuntime()
        val jvmUsed = rt.totalMemory() - rt.freeMemory()
        val nativeUsed = Debug.getNativeHeapAllocatedSize()
        return (jvmUsed + nativeUsed) / (1024L * 1024L)
    }

    private fun getAvailRamMb(): Long {
        val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val info = ActivityManager.MemoryInfo()
        am.getMemoryInfo(info)
        return info.availMem / (1024L * 1024L)
    }

    private fun acquireWakeLock(timeoutMs: Long) {
        synchronized(wakeLockLock) {
            releaseWakeLock()
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "HyperDroid::RenderWakeLock").apply {
                acquire(maxOf(60_000L, timeoutMs))
            }
        }
    }

    private fun releaseWakeLock() {
        synchronized(wakeLockLock) {
            try {
                if (wakeLock?.isHeld == true) wakeLock?.release()
            } catch (ex: Exception) {
                Log.w("HyperDroidRender", "WakeLock release warning: ${ex.message}")
            }
            wakeLock = null
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java)
            val ch = NotificationChannel(
                CHANNEL_ID,
                "HyperDroid GPU Render",
                NotificationManager.IMPORTANCE_LOW
            )
            mgr.createNotificationChannel(ch)
        }
    }

    private fun getCancelPendingIntent(): PendingIntent {
        val existing = cachedCancelPi
        if (existing != null) return existing
        val cancelIntent = Intent(this, RenderForegroundService::class.java).apply { action = ACTION_CANCEL }
        val pi = PendingIntent.getService(
            this, 101, cancelIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        cachedCancelPi = pi
        return pi
    }

    private fun buildNotification(text: String, progress: Int, max: Int): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("HyperDroid Local Render")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(max, progress, max <= 0)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Cancel", getCancelPendingIntent())
            .build()
    }

    private fun updateNotification(text: String, progress: Int, max: Int) {
        val mgr = getSystemService(NotificationManager::class.java)
        mgr.notify(NOTIF_ID, buildNotification(text, progress, max))
    }

    companion object {
        const val ACTION_START = "com.hyperdroid.app.action.START_RENDER"
        const val ACTION_CANCEL = "com.hyperdroid.app.action.CANCEL_RENDER"
        const val EXTRA_PAYLOAD_FILE = "payload_file"
        const val EXTRA_JOB_ID = "job_id"
        private const val CHANNEL_ID = "hyperdroid_render_channel"
        private const val NOTIF_ID = 4091

        private val activeJobCancelled = AtomicBoolean(false)
        private val serviceBusy = AtomicBoolean(false)
        private val activeJobIdRef = AtomicReference<String?>(null)
        private val cancelledJobIds: MutableSet<String> = Collections.synchronizedSet(HashSet())

        fun tryAcquireStartSlot(): Boolean = serviceBusy.compareAndSet(false, true)

        fun releaseStartSlotOnError() {
            serviceBusy.set(false)
        }

        fun requestCancel(jobId: String? = null) {
            if (!jobId.isNullOrBlank()) {
                cancelledJobIds.add(jobId.trim())
            }
            if (shouldCancelJob(jobId, activeJobIdRef.get())) {
                activeJobCancelled.set(true)
            }
        }

        @JvmStatic
        fun isBusy(): Boolean = serviceBusy.get()

        @JvmStatic
        fun shouldCancelJob(requestedJobId: String?, runningJobId: String?): Boolean {
            if (requestedJobId.isNullOrBlank()) return true
            if (runningJobId.isNullOrBlank()) return true
            return requestedJobId.trim() == runningJobId.trim()
        }

        @JvmStatic
        fun computeSubframeTimeSec(
            frameIndex: Int,
            subframeIndex: Int,
            samples: Int,
            shutterAngleDeg: Double,
            fps: Int
        ): Double {
            if (samples <= 1) return frameIndex.toDouble() / maxOf(1, fps).toDouble()
            val shutterFrac = shutterAngleDeg / 360.0
            val offset = ((subframeIndex.toDouble() / (samples - 1).toDouble()) - 0.5) * shutterFrac
            return maxOf(0.0, (frameIndex.toDouble() + offset) / maxOf(1, fps).toDouble())
        }

        @Volatile
        var latestSnapshot: RenderTelemetrySnapshot? = null

        @Volatile
        var telemetryListener: ((RenderTelemetrySnapshot) -> Unit)? = null
    }
}
