package com.hyperdroid.app.render

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.util.Log
import android.view.Surface
import java.util.concurrent.CountDownLatch

/**
 * Hardware Layer 0 MP4 background video decoder outputting directly onto GL SurfaceTexture.
 * Loops seamlessly if the target HTML composition duration exceeds the source footage length.
 */
class NativeBgVideoDecoder(
    private val context: Context,
    private val uri: Uri,
    private val outputSurface: Surface
) {
    private var extractor: MediaExtractor? = null
    private var decoder: MediaCodec? = null
    private var trackIndex = -1
    private var durationUs = 0L
    private var prevDecodedPtsUs = -1L
    private var lastDecodedPtsUs = -1L
    private var reachedEos = false

    var videoWidth: Int = 0
        private set
    var videoHeight: Int = 0
        private set

    fun prepare() {
        var ext: MediaExtractor? = null
        var codec: MediaCodec? = null
        try {
            ext = MediaExtractor()
            ext.setDataSource(context, uri, null)
            var chosenFormat: MediaFormat? = null
            for (i in 0 until ext.trackCount) {
                val fmt = ext.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("video/")) {
                    trackIndex = i
                    chosenFormat = fmt
                    break
                }
            }
            if (trackIndex < 0 || chosenFormat == null) {
                error("No video track found in Layer 0 background asset: $uri")
            }

            ext.selectTrack(trackIndex)
            val rawW = chosenFormat.getInteger(MediaFormat.KEY_WIDTH)
            val rawH = chosenFormat.getInteger(MediaFormat.KEY_HEIGHT)
            val rotation = if (chosenFormat.containsKey(MediaFormat.KEY_ROTATION)) {
                chosenFormat.getInteger(MediaFormat.KEY_ROTATION)
            } else {
                0
            }
            if (rotation == 90 || rotation == 270) {
                videoWidth = rawH
                videoHeight = rawW
            } else {
                videoWidth = rawW
                videoHeight = rawH
            }
            durationUs = if (chosenFormat.containsKey(MediaFormat.KEY_DURATION)) {
                chosenFormat.getLong(MediaFormat.KEY_DURATION)
            } else {
                10_000_000L
            }

            val mime = chosenFormat.getString(MediaFormat.KEY_MIME)!!
            codec = MediaCodec.createDecoderByType(mime)
            codec.configure(chosenFormat, outputSurface, null, 0)
            codec.start()

            extractor = ext
            decoder = codec
            prevDecodedPtsUs = -1L
            lastDecodedPtsUs = -1L
            reachedEos = false
        } catch (t: Throwable) {
            try { codec?.stop() } catch (_: Exception) {}
            try { codec?.release() } catch (_: Exception) {}
            try { ext?.release() } catch (_: Exception) {}
            throw t
        }
    }

    fun decodeFrameAtSec(timeSec: Double, prepareLatch: () -> CountDownLatch): CountDownLatch? {
        if (!timeSec.isFinite() || timeSec < 0.0) return null
        val ext = extractor ?: return null
        val codec = decoder ?: return null

        val rawUs = (timeSec * 1_000_000.0).toLong().coerceAtLeast(0L)
        val targetUs = if (durationUs > 0) rawUs % durationUs else rawUs

        // Reuse already-latched SurfaceTexture frame when targetUs falls within current decoded frame interval
        if (!reachedEos && lastDecodedPtsUs >= 0L && targetUs >= prevDecodedPtsUs && targetUs <= lastDecodedPtsUs + 5_000L) {
            return null
        }

        // Seek if restarting after EOS, jumping backwards (loop wrap / segment start), or jumping >1.5s
        if (reachedEos || lastDecodedPtsUs < 0 || targetUs < lastDecodedPtsUs - 5_000L || (targetUs - lastDecodedPtsUs) > 1_500_000L) {
            codec.flush()
            ext.seekTo(targetUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            reachedEos = false
            prevDecodedPtsUs = -1L
            lastDecodedPtsUs = -1L
        }

        val bufferInfo = MediaCodec.BufferInfo()
        var inputEos = false
        var tryAgainAfterEos = 0
        var guard = 0

        while (guard < 400) {
            guard++
            if (!inputEos) {
                val inIdx = codec.dequeueInputBuffer(5_000)
                if (inIdx >= 0) {
                    val inBuf = codec.getInputBuffer(inIdx) ?: continue
                    val sampleSize = ext.readSampleData(inBuf, 0)
                    if (sampleSize < 0) {
                        codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                        inputEos = true
                    } else {
                        codec.queueInputBuffer(inIdx, 0, sampleSize, ext.sampleTime, 0)
                        ext.advance()
                    }
                }
            }

            val outIdx = codec.dequeueOutputBuffer(bufferInfo, 5_000)
            if (outIdx >= 0) {
                tryAgainAfterEos = 0
                val ptsUs = bufferInfo.presentationTimeUs
                val isEos = (bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
                if (isEos) reachedEos = true
                if (bufferInfo.size <= 0) {
                    codec.releaseOutputBuffer(outIdx, false)
                    if (isEos) return null
                    continue
                }
                val isTargetReached = ptsUs >= targetUs - 8_000L || isEos
                if (isTargetReached) {
                    val latch = prepareLatch()
                    codec.releaseOutputBuffer(outIdx, true)
                    prevDecodedPtsUs = if (lastDecodedPtsUs >= 0L) lastDecodedPtsUs else ptsUs
                    lastDecodedPtsUs = ptsUs
                    return latch
                } else {
                    codec.releaseOutputBuffer(outIdx, false)
                    prevDecodedPtsUs = lastDecodedPtsUs
                    lastDecodedPtsUs = ptsUs
                }
            } else if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER && inputEos) {
                tryAgainAfterEos++
                if (tryAgainAfterEos >= 80) {
                    reachedEos = true
                    break
                }
            }
        }
        return null
    }

    fun release() {
        try { decoder?.stop() } catch (ex: Exception) { Log.w("HyperDroidBgVideo", "Decoder stop warn: ${ex.message}") }
        try { decoder?.release() } catch (ex: Exception) { Log.w("HyperDroidBgVideo", "Decoder release warn: ${ex.message}") }
        try { extractor?.release() } catch (ex: Exception) { Log.w("HyperDroidBgVideo", "Extractor release warn: ${ex.message}") }
        decoder = null
        extractor = null
    }
}
