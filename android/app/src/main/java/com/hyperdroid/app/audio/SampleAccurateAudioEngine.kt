package com.hyperdroid.app.audio

import android.content.Context
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.net.Uri
import android.util.Log
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sign
import kotlin.math.tanh

data class AudioTrackInput(
    val alias: String,
    val uri: Uri,
    val isBgm: Boolean,
    val startTimeSec: Double,
    val volume: Float,
    val muted: Boolean = false,
    val solo: Boolean = false
)

data class AudioEncodeDiagnostics(
    val hasAudio: Boolean,
    val sampleRate: Int,
    val totalAudioSamples: Long,
    val lastAudioPtsMs: Long,
    val overallPeakAmplitude: Float,
    val post1sPeakAmplitude: Float,
    val webAudioEventCount: Int,
    val externalTrackCount: Int
)

/**
 * Streaming Sample-Accurate 48kHz Stereo Multi-Track Audio Engine.
 * Mixes Web Audio HTML capture PCM + local BGM/SFX tracks via constant-RAM chunked streaming,
 * applies soft-clipping limiter, and encodes deterministic AAC-LC 256kbps .m4a.
 */
object SampleAccurateAudioEngine {
    const val SAMPLE_RATE = 48_000
    const val CHANNELS = 2
    const val BITRATE_BPS = 256_000
    private const val CHUNK_FRAMES = 48_000 // 1 second per streaming chunk (192 KB PCM)

    @JvmStatic
    fun computeExactSampleFrames(durationSec: Double): Int {
        return maxOf(1, floor(durationSec * SAMPLE_RATE).toInt())
    }

    @JvmStatic
    fun computeExactSampleFramesLong(durationSec: Double): Long {
        return maxOf(1L, floor(durationSec * SAMPLE_RATE).toLong())
    }

    @JvmStatic
    fun softClipSample(value: Float): Short {
        val mag = abs(value)
        val limited = if (mag > 0.9f) {
            val knee = 0.9f + 0.1f * tanh(((mag - 0.9f) / 0.1f).toDouble()).toFloat()
            sign(value) * knee
        } else {
            value
        }
        val scaled = (limited * 32767f).toInt().coerceIn(-32768, 32767)
        return scaled.toShort()
    }

    @JvmStatic
    fun computePcmPeakStats(pcm: ShortArray, sampleRate: Int, channels: Int): Pair<Float, Float> {
        val ch = maxOf(1, channels)
        val post1sStartIdx = maxOf(0, sampleRate) * ch
        var overall = 0f
        var post1s = 0f
        for (i in pcm.indices) {
            val mag = abs(pcm[i].toInt()) / 32768f
            if (mag > overall) overall = mag
            if (i >= post1sStartIdx && mag > post1s) post1s = mag
        }
        return overall to post1s
    }

    private data class PreparedExternalStream(
        val input: AudioTrackInput,
        val pcmFile: File,
        val totalFrames: Long,
        val startOffsetFrames: Long,
        val effectiveGain: Float,
        var raf: RandomAccessFile? = null
    )

    fun mixAndEncodeToM4a(
        context: Context,
        tracks: List<AudioTrackInput>,
        durationSec: Double,
        outputM4a: File,
        workDir: File,
        webAudioPcmFile: File? = null,
        webAudioEventCount: Int = 0,
        masterGainDb: Float = 0f,
        masterMuted: Boolean = false,
        monoSum: Boolean = false,
        isCancelled: () -> Boolean = { false }
    ): AudioEncodeDiagnostics {
        if (masterMuted) {
            return AudioEncodeDiagnostics(
                hasAudio = false,
                sampleRate = SAMPLE_RATE,
                totalAudioSamples = 0L,
                lastAudioPtsMs = 0L,
                overallPeakAmplitude = 0f,
                post1sPeakAmplitude = 0f,
                webAudioEventCount = webAudioEventCount,
                externalTrackCount = 0
            )
        }
        val hasAnySolo = tracks.any { it.solo && !it.muted }
        val hasWebAudio = !hasAnySolo && webAudioPcmFile != null && webAudioPcmFile.exists() && webAudioPcmFile.length() > 0L
        val audibleTracks = tracks.filter { t ->
            !t.muted && (!hasAnySolo || t.solo)
        }

        if (!hasWebAudio && audibleTracks.isEmpty()) {
            return AudioEncodeDiagnostics(
                hasAudio = false,
                sampleRate = SAMPLE_RATE,
                totalAudioSamples = 0L,
                lastAudioPtsMs = 0L,
                overallPeakAmplitude = 0f,
                post1sPeakAmplitude = 0f,
                webAudioEventCount = webAudioEventCount,
                externalTrackCount = 0
            )
        }

        val totalTargetFrames = computeExactSampleFramesLong(durationSec)
        val masterScalar = 10.0.pow(masterGainDb.coerceIn(-24f, 6f) / 20.0).toFloat()
        val preparedExternals = ArrayList<PreparedExternalStream>()

        try {
            for ((idx, track) in audibleTracks.withIndex()) {
                if (isCancelled()) error("Audio decode cancelled")
                val trackPcmFile = File(workDir, "ext_track_${idx}.pcm")
                val decodedFrames = decodeTrackTo48kStereoPcmFile(
                    context = context,
                    track = track,
                    maxTargetFrames = totalTargetFrames,
                    outPcmFile = trackPcmFile,
                    isCancelled = isCancelled
                )
                if (decodedFrames > 0L) {
                    val startOffset = maxOf(0L, (track.startTimeSec * SAMPLE_RATE).toLong())
                    val trackGain = track.volume.coerceIn(0f, 1.5f) * masterScalar
                    preparedExternals.add(
                        PreparedExternalStream(
                            input = track,
                            pcmFile = trackPcmFile,
                            totalFrames = decodedFrames,
                            startOffsetFrames = startOffset,
                            effectiveGain = trackGain
                        )
                    )
                }
            }

            if (!hasWebAudio && preparedExternals.isEmpty()) {
                error("No decodable audio samples found across attached audio tracks")
            }

            return streamMixAndEncodeAac(
                totalTargetFrames = totalTargetFrames,
                webAudioPcmFile = if (hasWebAudio) webAudioPcmFile else null,
                masterGainScalar = masterScalar,
                monoSum = monoSum,
                externals = preparedExternals,
                outputFile = outputM4a,
                webAudioEventCount = webAudioEventCount,
                isCancelled = isCancelled
            )
        } finally {
            for (ext in preparedExternals) {
                try { ext.raf?.close() } catch (e: Exception) { Log.w("HyperDroidAudio", "Close RAF warning: ${e.message}") }
                try { if (ext.pcmFile.exists()) ext.pcmFile.delete() } catch (e: Exception) { Log.w("HyperDroidAudio", "Delete temp PCM warning: ${e.message}") }
            }
        }
    }

    private fun decodeTrackTo48kStereoPcmFile(
        context: Context,
        track: AudioTrackInput,
        maxTargetFrames: Long,
        outPcmFile: File,
        isCancelled: () -> Boolean
    ): Long {
        val extractor = MediaExtractor()
        var decoder: MediaCodec? = null
        var outStream: BufferedOutputStream? = null
        var totalWrittenFrames = 0L

        try {
            outStream = BufferedOutputStream(FileOutputStream(outPcmFile), 64 * 1024)
            extractor.setDataSource(context, track.uri, null)
            var trackIndex = -1
            var format: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val fmt = extractor.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("audio/")) {
                    trackIndex = i
                    format = fmt
                    break
                }
            }
            if (trackIndex < 0 || format == null) {
                error("No audio track found in ${track.alias} (${track.uri})")
            }

            extractor.selectTrack(trackIndex)
            val mime = format.getString(MediaFormat.KEY_MIME)!!
            var srcRate = maxOf(8000, format.getInteger(MediaFormat.KEY_SAMPLE_RATE))
            var srcCh = maxOf(1, format.getInteger(MediaFormat.KEY_CHANNEL_COUNT))

            decoder = MediaCodec.createDecoderByType(mime)
            decoder.configure(format, null, null, 0)
            decoder.start()

            val info = MediaCodec.BufferInfo()
            var inputEos = false
            var outputEos = false
            var tryAgainAfterEos = 0
            var totalWaitSpins = 0
            var pendingSrc = ShortArray(0)
            var srcPos = 0.0
            val byteOutScratch = ByteArray(16384 * 4)

            while (!outputEos && totalWrittenFrames < maxTargetFrames) {
                if (isCancelled()) error("Audio decode cancelled")
                if (!inputEos) {
                    val inIdx = decoder.dequeueInputBuffer(5_000)
                    if (inIdx >= 0) {
                        val buf = decoder.getInputBuffer(inIdx)!!
                        val size = extractor.readSampleData(buf, 0)
                        if (size < 0) {
                            decoder.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputEos = true
                        } else {
                            decoder.queueInputBuffer(inIdx, 0, size, extractor.sampleTime, 0)
                            extractor.advance()
                        }
                    }
                }

                val outIdx = decoder.dequeueOutputBuffer(info, 5_000)
                if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    totalWaitSpins++
                    if (inputEos) {
                        tryAgainAfterEos++
                        if (tryAgainAfterEos > 400) {
                            Log.w("HyperDroidAudio", "Audio decoder stalled after input EOS (${track.alias}); breaking safely.")
                            break
                        }
                    } else if (totalWaitSpins > 2400) {
                        error("Audio decoder stalled without progress (${track.alias})")
                    }
                } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    tryAgainAfterEos = 0
                    totalWaitSpins = 0
                    val outFmt = decoder.outputFormat
                    if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        srcRate = maxOf(8000, outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE))
                    }
                    if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        srcCh = maxOf(1, outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT))
                    }
                } else if (outIdx >= 0) {
                    tryAgainAfterEos = 0
                    totalWaitSpins = 0
                    val outBuf = decoder.getOutputBuffer(outIdx)!!
                    if (info.size > 0) {
                        outBuf.position(info.offset)
                        outBuf.limit(info.offset + info.size)
                        val shortCount = info.size / 2
                        val chunk = ShortArray(shortCount)
                        outBuf.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(chunk)

                        val combined = ShortArray(pendingSrc.size + chunk.size)
                        System.arraycopy(pendingSrc, 0, combined, 0, pendingSrc.size)
                        System.arraycopy(chunk, 0, combined, pendingSrc.size, chunk.size)

                        val totalSrcFrames = combined.size / srcCh
                        if (totalSrcFrames >= 2) {
                            val srcStep = srcRate.toDouble() / SAMPLE_RATE.toDouble()
                            var bytePos = 0

                            while (srcPos < (totalSrcFrames - 1) && totalWrittenFrames < maxTargetFrames) {
                                val idx0 = min(totalSrcFrames - 1, srcPos.toInt())
                                val idx1 = min(totalSrcFrames - 1, idx0 + 1)
                                val frac = (srcPos - idx0).toFloat()

                                val l0 = combined[idx0 * srcCh].toFloat()
                                val l1 = combined[idx1 * srcCh].toFloat()
                                val r0 = if (srcCh >= 2) combined[idx0 * srcCh + 1].toFloat() else l0
                                val r1 = if (srcCh >= 2) combined[idx1 * srcCh + 1].toFloat() else l1

                                val outL = (l0 + (l1 - l0) * frac).toInt().coerceIn(-32768, 32767)
                                val outR = (r0 + (r1 - r0) * frac).toInt().coerceIn(-32768, 32767)

                                byteOutScratch[bytePos++] = (outL and 0xFF).toByte()
                                byteOutScratch[bytePos++] = ((outL ushr 8) and 0xFF).toByte()
                                byteOutScratch[bytePos++] = (outR and 0xFF).toByte()
                                byteOutScratch[bytePos++] = ((outR ushr 8) and 0xFF).toByte()
                                totalWrittenFrames++
                                srcPos += srcStep

                                if (bytePos >= byteOutScratch.size) {
                                    outStream.write(byteOutScratch, 0, bytePos)
                                    bytePos = 0
                                }
                            }
                            if (bytePos > 0) {
                                outStream.write(byteOutScratch, 0, bytePos)
                            }

                            val consumedSrcFrames = min(totalSrcFrames - 1, floor(srcPos).toInt())
                            srcPos -= consumedSrcFrames
                            val remainStartShort = consumedSrcFrames * srcCh
                            val remainShorts = combined.size - remainStartShort
                            pendingSrc = ShortArray(remainShorts)
                            System.arraycopy(combined, remainStartShort, pendingSrc, 0, remainShorts)
                        } else {
                            pendingSrc = combined
                        }
                    }
                    decoder.releaseOutputBuffer(outIdx, false)
                    if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        outputEos = true
                    }
                }
            }

            // Flush final carried source sample if present
            val leftoverFrames = pendingSrc.size / srcCh
            if (leftoverFrames > 0 && totalWrittenFrames < maxTargetFrames) {
                val lastIdx = leftoverFrames - 1
                val outL = pendingSrc[lastIdx * srcCh].toInt().coerceIn(-32768, 32767)
                val outR = (if (srcCh >= 2) pendingSrc[lastIdx * srcCh + 1] else pendingSrc[lastIdx * srcCh]).toInt().coerceIn(-32768, 32767)
                outStream.write(outL and 0xFF)
                outStream.write((outL ushr 8) and 0xFF)
                outStream.write(outR and 0xFF)
                outStream.write((outR ushr 8) and 0xFF)
                totalWrittenFrames++
            }
            outStream.flush()
            return totalWrittenFrames
        } catch (ex: Exception) {
            throw IllegalStateException("Audio decode failed (${track.alias}): ${ex.message}", ex)
        } finally {
            try { outStream?.close() } catch (e: Exception) { Log.w("HyperDroidAudio", "Close PCM out warning: ${e.message}") }
            try { decoder?.stop() } catch (e: Exception) { Log.w("HyperDroidAudio", "Decoder stop warning: ${e.message}") }
            try { decoder?.release() } catch (e: Exception) { Log.w("HyperDroidAudio", "Decoder release warning: ${e.message}") }
            try { extractor.release() } catch (e: Exception) { Log.w("HyperDroidAudio", "Extractor release warning: ${e.message}") }
        }
    }

    private fun streamMixAndEncodeAac(
        totalTargetFrames: Long,
        webAudioPcmFile: File?,
        masterGainScalar: Float,
        monoSum: Boolean,
        externals: List<PreparedExternalStream>,
        outputFile: File,
        webAudioEventCount: Int,
        isCancelled: () -> Boolean
    ): AudioEncodeDiagnostics {
        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SAMPLE_RATE, CHANNELS).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, BITRATE_BPS)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)
        }

        var encoder: MediaCodec? = null
        var muxer: MediaMuxer? = null
        var trackIdx = -1
        var muxerStarted = false
        var webInStream: BufferedInputStream? = null

        val mixFloat = FloatArray(CHUNK_FRAMES * CHANNELS)
        val rawByteBuf = ByteArray(CHUNK_FRAMES * CHANNELS * 2)
        val chunkShorts = ShortArray(CHUNK_FRAMES * CHANNELS)

        var frameOffset = 0L
        var framesSubmitted = 0L
        var overallPeak = 0f
        var post1sPeak = 0f
        var lastAudioPtsUs = 0L
        val info = MediaCodec.BufferInfo()

        fun drainAvailable(activeEnc: MediaCodec, activeMuxer: MediaMuxer, endOfStream: Boolean) {
            val timeoutUs = if (endOfStream) 10_000L else 0L
            var eosTryCount = 0
            while (true) {
                if (isCancelled()) error("AAC encode cancelled")
                val outIdx = activeEnc.dequeueOutputBuffer(info, timeoutUs)
                if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    if (!endOfStream) break
                    eosTryCount++
                    if (eosTryCount > 600) {
                        error("AAC encoder EOS drain timeout after 6000ms")
                    }
                } else if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    if (muxerStarted) error("AAC muxer format changed twice")
                    trackIdx = activeMuxer.addTrack(activeEnc.outputFormat)
                    activeMuxer.start()
                    muxerStarted = true
                } else if (outIdx >= 0) {
                    eosTryCount = 0
                    val outBuf = activeEnc.getOutputBuffer(outIdx)!!
                    if ((info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                        info.size = 0
                    }
                    if (info.size > 0) {
                        if (!muxerStarted) {
                            trackIdx = activeMuxer.addTrack(activeEnc.outputFormat)
                            activeMuxer.start()
                            muxerStarted = true
                        }
                        outBuf.position(info.offset)
                        outBuf.limit(info.offset + info.size)
                        activeMuxer.writeSampleData(trackIdx, outBuf, info)
                        if (info.presentationTimeUs > lastAudioPtsUs) {
                            lastAudioPtsUs = info.presentationTimeUs
                        }
                    }
                    activeEnc.releaseOutputBuffer(outIdx, false)
                    if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        break
                    }
                }
            }
        }

        try {
            val activeEnc = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
            encoder = activeEnc
            activeEnc.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            activeEnc.start()

            val activeMuxer = MediaMuxer(outputFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            muxer = activeMuxer

            webInStream = webAudioPcmFile?.let { BufferedInputStream(FileInputStream(it), 64 * 1024) }
            for (ext in externals) {
                ext.raf = RandomAccessFile(ext.pcmFile, "r")
            }

            while (frameOffset < totalTargetFrames) {
                if (isCancelled()) error("AAC encode cancelled")
                val curFrames = min(CHUNK_FRAMES.toLong(), totalTargetFrames - frameOffset).toInt()
                val curShorts = curFrames * CHANNELS
                for (i in 0 until curShorts) mixFloat[i] = 0f

                // 1. Mix captured Web Audio HTML PCM stream
                if (webInStream != null) {
                    val bytesWanted = curFrames * 4
                    val bytesRead = readFullyUpTo(webInStream, rawByteBuf, bytesWanted)
                    val framesRead = bytesRead / 4
                    if (framesRead > 0 && masterGainScalar > 0f) {
                        for (f in 0 until framesRead) {
                            val b = f * 4
                            val ls = ((rawByteBuf[b].toInt() and 0xFF) or (rawByteBuf[b + 1].toInt() shl 8)).toShort()
                            val rs = ((rawByteBuf[b + 2].toInt() and 0xFF) or (rawByteBuf[b + 3].toInt() shl 8)).toShort()
                            mixFloat[f * 2] += (ls / 32768f) * masterGainScalar
                            mixFloat[f * 2 + 1] += (rs / 32768f) * masterGainScalar
                        }
                    }
                }

                // 2. Mix external BGM / SFX tracks cleanly
                for (ext in externals) {
                    val raf = ext.raf ?: continue
                    if (ext.input.isBgm && ext.totalFrames > 0L) {
                        var dstF = 0
                        while (dstF < curFrames) {
                            val globalF = frameOffset + dstF
                            if (globalF < ext.startOffsetFrames) {
                                val skip = min((curFrames - dstF).toLong(), ext.startOffsetFrames - globalF).toInt()
                                dstF += skip
                                continue
                            }
                            val srcFrameIdx = (globalF - ext.startOffsetFrames) % ext.totalFrames
                            val targetBytePos = srcFrameIdx * 4L
                            if (raf.filePointer != targetBytePos) {
                                raf.seek(targetBytePos)
                            }
                            val availUntilLoop = (ext.totalFrames - srcFrameIdx).toInt()
                            val batchFrames = min(curFrames - dstF, availUntilLoop)
                            val readB = readRafFullyUpTo(raf, rawByteBuf, batchFrames * 4) / 4
                            if (readB <= 0) break
                            for (f in 0 until readB) {
                                val b = f * 4
                                val ls = ((rawByteBuf[b].toInt() and 0xFF) or (rawByteBuf[b + 1].toInt() shl 8)).toShort()
                                val rs = ((rawByteBuf[b + 2].toInt() and 0xFF) or (rawByteBuf[b + 3].toInt() shl 8)).toShort()
                                val outIdx = (dstF + f) * 2
                                mixFloat[outIdx] += (ls / 32768f) * ext.effectiveGain
                                mixFloat[outIdx + 1] += (rs / 32768f) * ext.effectiveGain
                            }
                            dstF += readB
                        }
                    } else if (!ext.input.isBgm && ext.totalFrames > 0L) {
                        val sfxStart = ext.startOffsetFrames
                        val sfxEnd = sfxStart + ext.totalFrames
                        val chunkStart = frameOffset
                        val chunkEnd = frameOffset + curFrames
                        val overlapStart = maxOf(chunkStart, sfxStart)
                        val overlapEnd = min(chunkEnd, sfxEnd)
                        if (overlapEnd > overlapStart) {
                            val srcStartFrame = overlapStart - sfxStart
                            val dstStartFrame = (overlapStart - chunkStart).toInt()
                            val countFrames = (overlapEnd - overlapStart).toInt()
                            raf.seek(srcStartFrame * 4L)
                            val readB = readRafFullyUpTo(raf, rawByteBuf, countFrames * 4) / 4
                            for (f in 0 until readB) {
                                val b = f * 4
                                val ls = ((rawByteBuf[b].toInt() and 0xFF) or (rawByteBuf[b + 1].toInt() shl 8)).toShort()
                                val rs = ((rawByteBuf[b + 2].toInt() and 0xFF) or (rawByteBuf[b + 3].toInt() shl 8)).toShort()
                                val outIdx = (dstStartFrame + f) * 2
                                mixFloat[outIdx] += (ls / 32768f) * ext.effectiveGain
                                mixFloat[outIdx + 1] += (rs / 32768f) * ext.effectiveGain
                            }
                        }
                    }
                }

                // 3. Apply mono sum, tanh soft-clipping limiter, and record peak telemetry
                for (f in 0 until curFrames) {
                    var lf = mixFloat[f * 2]
                    var rf = mixFloat[f * 2 + 1]
                    if (monoSum) {
                        val avg = (lf + rf) * 0.5f
                        lf = avg
                        rf = avg
                    }
                    val ls = softClipSample(lf)
                    val rs = softClipSample(rf)
                    chunkShorts[f * 2] = ls
                    chunkShorts[f * 2 + 1] = rs

                    val absFrame = maxOf(abs(ls.toInt()), abs(rs.toInt())) / 32768f
                    if (absFrame > overallPeak) overallPeak = absFrame
                    if ((frameOffset + f) >= SAMPLE_RATE && absFrame > post1sPeak) {
                        post1sPeak = absFrame
                    }
                }

                // 4. Feed chunk to AAC encoder keeping stereo sample pairs intact (even short counts)
                var shortCursor = 0
                var inputRetrySpins = 0
                while (shortCursor < curShorts) {
                    if (isCancelled()) error("AAC encode cancelled")
                    val inIdx = activeEnc.dequeueInputBuffer(10_000)
                    if (inIdx >= 0) {
                        inputRetrySpins = 0
                        val inBuf = activeEnc.getInputBuffer(inIdx)!!
                        inBuf.clear()
                        val remaining = curShorts - shortCursor
                        val capEvenShorts = ((inBuf.capacity() / 2) and 1.inv()).coerceAtLeast(CHANNELS)
                        val batchShorts = min(remaining, capEvenShorts) and 1.inv()
                        inBuf.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(chunkShorts, shortCursor, batchShorts)
                        val ptsUs = (framesSubmitted * 1_000_000L) / SAMPLE_RATE
                        activeEnc.queueInputBuffer(inIdx, 0, batchShorts * 2, ptsUs, 0)
                        shortCursor += batchShorts
                        framesSubmitted += (batchShorts / CHANNELS)
                    } else {
                        inputRetrySpins++
                        if (inputRetrySpins > 500) error("AAC encoder input buffer timeout after 5000ms")
                    }
                    drainAvailable(activeEnc, activeMuxer, endOfStream = false)
                }

                frameOffset += curFrames
            }

            // 5. Send final EOS only after all samples up to durationSec are enqueued
            var eosQueueSpins = 0
            while (true) {
                if (isCancelled()) error("AAC encode cancelled")
                val inIdx = activeEnc.dequeueInputBuffer(10_000)
                if (inIdx >= 0) {
                    val eosPtsUs = (framesSubmitted * 1_000_000L) / SAMPLE_RATE
                    activeEnc.queueInputBuffer(inIdx, 0, 0, eosPtsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                    break
                }
                eosQueueSpins++
                if (eosQueueSpins > 500) error("AAC encoder EOS queue timeout after 5000ms")
                drainAvailable(activeEnc, activeMuxer, endOfStream = false)
            }
            drainAvailable(activeEnc, activeMuxer, endOfStream = true)
        } finally {
            try { webInStream?.close() } catch (e: Exception) { Log.w("HyperDroidAudio", "Close web audio stream warning: ${e.message}") }
            try { encoder?.stop() } catch (e: Exception) { Log.w("HyperDroidAudio", "AAC encoder stop warning: ${e.message}") }
            try { encoder?.release() } catch (e: Exception) { Log.w("HyperDroidAudio", "AAC encoder release warning: ${e.message}") }
            try { if (muxerStarted) muxer?.stop() } catch (e: Exception) { Log.w("HyperDroidAudio", "AAC muxer stop warning: ${e.message}") }
            try { muxer?.release() } catch (e: Exception) { Log.w("HyperDroidAudio", "AAC muxer release warning: ${e.message}") }
        }

        val ok = outputFile.exists() && outputFile.length() > 0L
        if (!ok) {
            error("AAC muxer produced empty output file at ${outputFile.absolutePath}")
        }

        return AudioEncodeDiagnostics(
            hasAudio = true,
            sampleRate = SAMPLE_RATE,
            totalAudioSamples = framesSubmitted,
            lastAudioPtsMs = lastAudioPtsUs / 1000L,
            overallPeakAmplitude = overallPeak,
            post1sPeakAmplitude = post1sPeak,
            webAudioEventCount = webAudioEventCount,
            externalTrackCount = externals.size
        )
    }

    private fun readFullyUpTo(stream: BufferedInputStream, dest: ByteArray, maxBytes: Int): Int {
        var total = 0
        while (total < maxBytes) {
            val n = stream.read(dest, total, maxBytes - total)
            if (n <= 0) break
            total += n
        }
        return total
    }

    private fun readRafFullyUpTo(raf: RandomAccessFile, dest: ByteArray, maxBytes: Int): Int {
        var total = 0
        while (total < maxBytes) {
            val n = raf.read(dest, total, maxBytes - total)
            if (n <= 0) break
            total += n
        }
        return total
    }
}
