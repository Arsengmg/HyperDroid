package com.hyperdroid.app.render

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Build
import android.util.Log
import android.view.Surface
import java.io.File

/**
 * Adaptive Hardware-first MediaCodec encoder writing checkpointed MP4 video segments
 * with VideoCapabilities validation, high operating-rate boost, reusable BufferInfo,
 * deterministic zero-B-frame DTS==PTS order, and safe fallback.
 */
class ChunkedVideoEncoder(
    private val width: Int,
    private val height: Int,
    private val fps: Int,
    private val bitrateMbps: Int,
    private val useHevc: Boolean,
    private val outputFile: File,
    private val pinnedCodecName: String? = null
) {
    private var codec: MediaCodec? = null
    private var muxer: MediaMuxer? = null
    private var trackIndex = -1
    private var muxerStarted = false
    private var codecStarted = false
    private var released = false
    private val drainBufferInfo = MediaCodec.BufferInfo()

    lateinit var inputSurface: Surface
        private set

    var activeCodecName: String = ""
        private set
    var isHardwareAccelerated: Boolean = false
        private set
    var encodedFrameCount: Int = 0
        private set
    var lastEncodedPtsUs: Long = 0L
        private set

    private fun buildFormat(
        mime: String,
        bitrateBps: Int,
        includeTuning: Boolean,
        fmtWidth: Int = width,
        fmtHeight: Int = height
    ): MediaFormat {
        return MediaFormat.createVideoFormat(mime, fmtWidth, fmtHeight).apply {
            setInteger(
                MediaFormat.KEY_COLOR_FORMAT,
                MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface
            )
            setInteger(MediaFormat.KEY_BIT_RATE, bitrateBps)
            setInteger(MediaFormat.KEY_FRAME_RATE, fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
            setInteger(
                MediaFormat.KEY_BITRATE_MODE,
                MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR
            )
            setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT709)
            setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED)
            setInteger(MediaFormat.KEY_COLOR_TRANSFER, MediaFormat.COLOR_TRANSFER_SDR_VIDEO)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                setInteger(MediaFormat.KEY_ROTATION, 0)
            }
            if (includeTuning) {
                setInteger(MediaFormat.KEY_PRIORITY, 0)
                setInteger(MediaFormat.KEY_OPERATING_RATE, minOf(fps * 4, 240))
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
                }
            }
        }
    }

    private fun applyAvcHighProfileIfSupported(codec: MediaCodec, mime: String, format: MediaFormat) {
        if (mime != MediaFormat.MIMETYPE_VIDEO_AVC) return
        try {
            val caps = codec.codecInfo.getCapabilitiesForType(mime)
            val highLevels = caps.profileLevels.filter {
                it.profile == MediaCodecInfo.CodecProfileLevel.AVCProfileHigh
            }
            val maxLevel = highLevels.maxOfOrNull { it.level } ?: return
            format.setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileHigh)
            format.setInteger(MediaFormat.KEY_LEVEL, maxLevel)
        } catch (ex: Exception) {
            Log.w("HyperDroidEncoder", "AVC High profile probe skipped: ${ex.message}")
        }
    }

    fun start() {
        val primaryMime = if (useHevc) MediaFormat.MIMETYPE_VIDEO_HEVC else MediaFormat.MIMETYPE_VIDEO_AVC
        val reqBitrate = bitrateMbps * 1_000_000

        val candidates = ArrayList<SelectedEncoderSpec>()
        candidates.addAll(CapabilityProber.selectAdaptiveEncoders(primaryMime, width, height, fps, reqBitrate))
        if (useHevc) {
            candidates.addAll(CapabilityProber.selectAdaptiveEncoders(MediaFormat.MIMETYPE_VIDEO_AVC, width, height, fps, reqBitrate))
        }

        if (!pinnedCodecName.isNullOrBlank()) {
            candidates.sortByDescending { it.name == pinnedCodecName }
        }

        var activeCodec: MediaCodec? = null
        var chosenSpec: SelectedEncoderSpec? = null
        var usedBitrate = reqBitrate

        for (spec in candidates) {
            // Try optimal hardware tuning on this candidate first; if OEM rejects operating rate/profile,
            // retry clean configuration on the SAME hardware candidate before falling back further.
            for (useTuning in listOf(true, false)) {
                var probeCodec: MediaCodec? = null
                try {
                    probeCodec = MediaCodec.createByCodecName(spec.name)
                    val fmt = buildFormat(
                        spec.mimeType,
                        spec.clampedBitrateBps,
                        includeTuning = useTuning,
                        fmtWidth = spec.alignedWidth,
                        fmtHeight = spec.alignedHeight
                    )
                    if (useTuning) {
                        applyAvcHighProfileIfSupported(probeCodec, spec.mimeType, fmt)
                    }
                    probeCodec.configure(fmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                    activeCodec = probeCodec
                    chosenSpec = spec
                    usedBitrate = spec.clampedBitrateBps
                    break
                } catch (ex: Exception) {
                    Log.w(
                        "HyperDroidEncoder",
                        "Candidate ${spec.name} (hw=${spec.isHardwareAccelerated}, tuning=$useTuning) failed: ${ex.message}"
                    )
                    try {
                        probeCodec?.release()
                    } catch (relEx: Exception) {
                        Log.w("HyperDroidEncoder", "Failed releasing rejected codec ${spec.name}: ${relEx.message}")
                    }
                }
            }
            if (activeCodec != null) break
        }

        if (activeCodec == null) {
            val byType = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
            try {
                val (fbW, fbH) = CapabilityProber.normalizeTargetDimensions(width, height)
                val fallbackFmt = buildFormat(
                    MediaFormat.MIMETYPE_VIDEO_AVC,
                    reqBitrate,
                    includeTuning = false,
                    fmtWidth = fbW,
                    fmtHeight = fbH
                )
                byType.configure(fallbackFmt, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                activeCodec = byType
            } catch (ex: Throwable) {
                try { byType.release() } catch (_: Exception) {}
                throw ex
            }
        }

        activeCodecName = activeCodec.name
        isHardwareAccelerated = chosenSpec?.isHardwareAccelerated ?: (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
                activeCodec.codecInfo.isHardwareAccelerated &&
                !activeCodec.codecInfo.isSoftwareOnly
            )
        Log.i(
            "HyperDroidEncoder",
            "Configured encoder=$activeCodecName hw=$isHardwareAccelerated size=${width}x${height} fps=$fps bitrate=$usedBitrate"
        )

        codec = activeCodec
        released = false
        try {
            inputSurface = activeCodec.createInputSurface()
            activeCodec.start()
            codecStarted = true
            muxer = MediaMuxer(outputFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4).apply {
                setOrientationHint(0)
            }
            trackIndex = -1
            muxerStarted = false
            encodedFrameCount = 0
            lastEncodedPtsUs = 0L
        } catch (t: Throwable) {
            finishAndRelease(hadError = true)
            throw t
        }
    }

    fun drain(endOfStream: Boolean) {
        if (!codecStarted || released) return
        val activeCodec = codec ?: return
        val activeMuxer = muxer ?: return
        if (endOfStream) {
            activeCodec.signalEndOfInputStream()
        }

        val bufferInfo = drainBufferInfo
        val timeoutUs = if (endOfStream) 10_000L else 0L
        var eosTryAgainCount = 0

        while (true) {
            val outIdx = activeCodec.dequeueOutputBuffer(bufferInfo, timeoutUs)
            if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!endOfStream) break
                eosTryAgainCount++
                if (eosTryAgainCount > 600) {
                    error("Encoder EOS drain timeout after 6000ms on $activeCodecName")
                }
            } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                if (muxerStarted) error("Encoder output format changed twice")
                trackIndex = activeMuxer.addTrack(activeCodec.outputFormat)
                activeMuxer.start()
                muxerStarted = true
            } else if (outIdx >= 0) {
                eosTryAgainCount = 0
                val encodedData = activeCodec.getOutputBuffer(outIdx)
                    ?: error("Encoder output buffer $outIdx was null")
                if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                    bufferInfo.size = 0
                }
                if (bufferInfo.size != 0) {
                    if (!muxerStarted) {
                        trackIndex = activeMuxer.addTrack(activeCodec.outputFormat)
                        activeMuxer.start()
                        muxerStarted = true
                    }
                    encodedData.position(bufferInfo.offset)
                    encodedData.limit(bufferInfo.offset + bufferInfo.size)
                    activeMuxer.writeSampleData(trackIndex, encodedData, bufferInfo)
                    encodedFrameCount++
                    if (bufferInfo.presentationTimeUs > lastEncodedPtsUs) {
                        lastEncodedPtsUs = bufferInfo.presentationTimeUs
                    }
                }
                activeCodec.releaseOutputBuffer(outIdx, false)
                if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                    break
                }
            }
        }
    }

    fun finishAndRelease(hadError: Boolean = false) {
        if (released) return
        var drainError: Throwable? = null
        try {
            if (!hadError && codecStarted) {
                drain(endOfStream = true)
            }
        } catch (t: Throwable) {
            drainError = t
            Log.e("HyperDroidEncoder", "Encoder EOS drain failed: ${t.message}", t)
        } finally {
            released = true
            try {
                if (codecStarted) codec?.stop()
            } catch (ex: Exception) {
                Log.w("HyperDroidEncoder", "codec.stop warning: ${ex.message}")
            }
            codecStarted = false
            try { codec?.release() } catch (ex: Exception) { Log.w("HyperDroidEncoder", "codec.release warning: ${ex.message}") }
            try {
                if (::inputSurface.isInitialized) inputSurface.release()
            } catch (ex: Exception) {
                Log.w("HyperDroidEncoder", "inputSurface.release warning: ${ex.message}")
            }
            try {
                if (muxerStarted) muxer?.stop()
            } catch (ex: Exception) {
                Log.w("HyperDroidEncoder", "muxer.stop warning: ${ex.message}")
            }
            muxerStarted = false
            try { muxer?.release() } catch (ex: Exception) { Log.w("HyperDroidEncoder", "muxer.release warning: ${ex.message}") }
            codec = null
            muxer = null
        }
        if (drainError != null && !hadError) {
            throw drainError
        }
    }
}
