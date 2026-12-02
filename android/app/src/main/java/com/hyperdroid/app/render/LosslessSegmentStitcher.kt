package com.hyperdroid.app.render

import android.content.ContentValues
import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import androidx.core.content.FileProvider
import java.io.File
import java.nio.ByteBuffer

data class GalleryCommitResult(
    val contentUri: String,
    val displayPath: String
)

data class StitchDiagnostics(
    val totalVideoSamples: Long,
    val lastVideoPtsMs: Long,
    val totalAudioSamples: Long,
    val lastAudioPtsMs: Long,
    val outputBytes: Long
)

/**
 * Lossless Segment Stitcher + Integrity Verifier + Atomic MediaStore Gallery Commit.
 */
object LosslessSegmentStitcher {

    @JvmStatic
    fun computeFrameDurationUs(fps: Int): Long =
        kotlin.math.round(1_000_000.0 / maxOf(1, fps).toDouble()).toLong()

    @JvmStatic
    fun computeAudioTrimLimitUs(totalVideoFrames: Long, fps: Int): Long =
        maxOf(1L, totalVideoFrames) * computeFrameDurationUs(fps)

    @JvmStatic
    fun shouldIncludeAudioSample(normalizedPtsUs: Long, maxVideoEndUs: Long): Boolean =
        normalizedPtsUs >= 0L && normalizedPtsUs < maxVideoEndUs

    fun stitchSegmentsAndAudio(
        segmentFiles: List<File>,
        audioM4aFile: File?,
        outputMp4: File,
        fps: Int
    ): StitchDiagnostics {
        if (segmentFiles.isEmpty()) error("No video segments to stitch")

        val firstExt = MediaExtractor()
        var videoFormat: MediaFormat? = null
        try {
            firstExt.setDataSource(segmentFiles[0].absolutePath)
            for (i in 0 until firstExt.trackCount) {
                val fmt = firstExt.getTrackFormat(i)
                if ((fmt.getString(MediaFormat.KEY_MIME) ?: "").startsWith("video/")) {
                    videoFormat = fmt
                    break
                }
            }
        } finally {
            firstExt.release()
        }
        if (videoFormat == null) error("Segment 0 contains no video track")

        var audioExt: MediaExtractor? = null
        var muxer: MediaMuxer? = null
        var muxerStarted = false

        val info = MediaCodec.BufferInfo()
        val frameDurUs = computeFrameDurationUs(fps)
        var lastVideoPtsUs = -1L
        var totalVideoSamples = 0L
        var lastAudioPtsUs = -1L
        var totalAudioSamples = 0L
        var audioTrackIdx = -1

        try {
            var audioFormat: MediaFormat? = null
            if (audioM4aFile != null && audioM4aFile.exists() && audioM4aFile.length() > 0) {
                val activeAudioExt = MediaExtractor()
                audioExt = activeAudioExt
                activeAudioExt.setDataSource(audioM4aFile.absolutePath)
                for (i in 0 until activeAudioExt.trackCount) {
                    val fmt = activeAudioExt.getTrackFormat(i)
                    if ((fmt.getString(MediaFormat.KEY_MIME) ?: "").startsWith("audio/")) {
                        activeAudioExt.selectTrack(i)
                        audioFormat = fmt
                        break
                    }
                }
                if (audioFormat == null) {
                    error("Encoded audio file contains no audio track: ${audioM4aFile.name}")
                }
                if (activeAudioExt.sampleTime < 0L) {
                    Log.w("HyperDroidStitcher", "Audio file ${audioM4aFile.name} has zero samples; muxing video-only MP4.")
                    activeAudioExt.release()
                    audioExt = null
                    audioFormat = null
                }
            }

            val videoMax = if (videoFormat.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                videoFormat.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE)
            } else {
                0
            }
            val audioMax = if (audioFormat != null && audioFormat.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                audioFormat.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE)
            } else {
                0
            }
            val initialCapacity = maxOf(4 * 1024 * 1024, videoMax, audioMax)
            val bufferHolder = arrayOf(ByteBuffer.allocateDirect(initialCapacity))

            val activeMuxer = MediaMuxer(outputMp4.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4).apply {
                setOrientationHint(0)
            }
            muxer = activeMuxer
            val videoTrackIdx = activeMuxer.addTrack(videoFormat)
            audioTrackIdx = if (audioFormat != null) activeMuxer.addTrack(audioFormat) else -1
            activeMuxer.start()
            muxerStarted = true

            for ((segIdx, seg) in segmentFiles.withIndex()) {
                val ext = MediaExtractor()
                try {
                    ext.setDataSource(seg.absolutePath)
                    var vIdx = -1
                    for (i in 0 until ext.trackCount) {
                        val mime = ext.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: ""
                        if (mime.startsWith("video/")) {
                            vIdx = i
                            break
                        }
                    }
                    if (vIdx < 0) continue
                    ext.selectTrack(vIdx)

                    var firstSamplePtsUs: Long? = null
                    var segmentOffsetUs = 0L

                    while (true) {
                        val sampleSize = readSampleWithGrow(ext, bufferHolder)
                        if (sampleSize < 0) break
                        val buffer = bufferHolder[0]
                        val rawPts = ext.sampleTime
                        if (firstSamplePtsUs == null) {
                            firstSamplePtsUs = rawPts
                            segmentOffsetUs = if (segIdx == 0) {
                                -rawPts
                            } else {
                                (lastVideoPtsUs + frameDurUs) - rawPts
                            }
                        }
                        val pts = maxOf(lastVideoPtsUs + 1L, rawPts + segmentOffsetUs)
                        lastVideoPtsUs = pts
                        totalVideoSamples++
                        info.set(0, sampleSize, pts, mapExtractorFlags(ext.sampleFlags))
                        activeMuxer.writeSampleData(videoTrackIdx, buffer, info)
                        ext.advance()
                    }
                } finally {
                    ext.release()
                }
            }

            val activeAudioExt = audioExt
            if (activeAudioExt != null && audioTrackIdx >= 0) {
                val maxVideoEndUs = maxOf(
                    computeAudioTrimLimitUs(totalVideoSamples, fps),
                    lastVideoPtsUs + frameDurUs
                )
                var audioFirstPtsUs: Long? = null
                while (true) {
                    val sampleSize = readSampleWithGrow(activeAudioExt, bufferHolder)
                    if (sampleSize < 0) break
                    val buffer = bufferHolder[0]
                    val rawPts = activeAudioExt.sampleTime
                    if (audioFirstPtsUs == null) {
                        audioFirstPtsUs = maxOf(0L, rawPts)
                    }
                    var pts = maxOf(0L, rawPts - audioFirstPtsUs)
                    if (!shouldIncludeAudioSample(pts, maxVideoEndUs)) {
                        break
                    }
                    if (pts <= lastAudioPtsUs) pts = lastAudioPtsUs + 1L
                    lastAudioPtsUs = pts
                    totalAudioSamples++
                    info.set(0, sampleSize, pts, mapExtractorFlags(activeAudioExt.sampleFlags))
                    activeMuxer.writeSampleData(audioTrackIdx, buffer, info)
                    activeAudioExt.advance()
                }
            }
        } finally {
            try { audioExt?.release() } catch (e: Exception) { Log.w("HyperDroidStitcher", "audioExt release warning: ${e.message}") }
            try {
                if (muxerStarted) muxer?.stop()
            } catch (e: Exception) {
                Log.w("HyperDroidStitcher", "muxer stop warning: ${e.message}")
            }
            try { muxer?.release() } catch (e: Exception) { Log.w("HyperDroidStitcher", "muxer release warning: ${e.message}") }
        }

        val expectAudio = audioTrackIdx >= 0 && totalAudioSamples > 0L
        verifyOutputIntegrity(outputMp4, expectAudio, totalVideoSamples)
        return StitchDiagnostics(
            totalVideoSamples = totalVideoSamples,
            lastVideoPtsMs = maxOf(0L, lastVideoPtsUs / 1000L),
            totalAudioSamples = totalAudioSamples,
            lastAudioPtsMs = maxOf(0L, lastAudioPtsUs / 1000L),
            outputBytes = outputMp4.length()
        )
    }

    private fun verifyOutputIntegrity(file: File, expectAudio: Boolean, videoSamples: Long) {
        if (!file.exists() || file.length() < 1024L) {
            error("Stitched MP4 failed size integrity verification (${file.length()} bytes)")
        }
        if (videoSamples <= 0L) {
            error("Stitched MP4 wrote zero video frames")
        }
        val ext = MediaExtractor()
        try {
            ext.setDataSource(file.absolutePath)
            var foundVideo = false
            var foundAudio = false
            for (i in 0 until ext.trackCount) {
                val mime = ext.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("video/")) foundVideo = true
                if (mime.startsWith("audio/")) foundAudio = true
            }
            if (!foundVideo) error("Stitched MP4 missing video track")
            if (expectAudio && !foundAudio) error("Stitched MP4 missing expected audio track")
        } finally {
            ext.release()
        }
    }

    fun commitToGalleryAtomically(
        context: Context,
        stagedMp4: File,
        fileName: String
    ): GalleryCommitResult {
        val safeName = if (fileName.endsWith(".mp4")) fileName else "$fileName.mp4"

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, safeName)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MOVIES}/HyperDroid")
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
            val uri: Uri = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: error("MediaStore failed to allocate Movies/HyperDroid entry")

            try {
                resolver.openOutputStream(uri)?.use { out ->
                    stagedMp4.inputStream().use { inp ->
                        inp.copyTo(out, bufferSize = 64 * 1024)
                    }
                } ?: error("Failed to open MediaStore output stream")

                val publish = ContentValues().apply {
                    put(MediaStore.Video.Media.IS_PENDING, 0)
                }
                resolver.update(uri, publish, null, null)
                return GalleryCommitResult(
                    contentUri = uri.toString(),
                    displayPath = "Movies/HyperDroid/$safeName"
                )
            } catch (t: Throwable) {
                resolver.delete(uri, null, null)
                throw t
            }
        } else {
            return try {
                val moviesDir = File(
                    Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES),
                    "HyperDroid"
                )
                if (!moviesDir.exists() && !moviesDir.mkdirs() && !moviesDir.exists()) {
                    throw java.io.IOException("Public Movies directory unavailable")
                }
                val target = File(moviesDir, safeName)
                stagedMp4.copyTo(target, overwrite = true)
                MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf("video/mp4"), null)
                @Suppress("DEPRECATION")
                val values = ContentValues().apply {
                    put(MediaStore.Video.Media.TITLE, safeName)
                    put(MediaStore.Video.Media.DISPLAY_NAME, safeName)
                    put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                    put(MediaStore.Video.Media.DATA, target.absolutePath)
                }
                val inserted = context.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                    ?: throw java.io.IOException("MediaStore insert returned null")
                GalleryCommitResult(
                    contentUri = inserted.toString(),
                    displayPath = target.absolutePath
                )
            } catch (ex: Exception) {
                Log.w("HyperDroidStitcher", "Legacy public commit fell back to app-external Movies: ${ex.message}")
                val appMovies = File(
                    context.getExternalFilesDir(Environment.DIRECTORY_MOVIES) ?: context.filesDir,
                    "HyperDroid"
                )
                if (!appMovies.exists()) appMovies.mkdirs()
                val target = File(appMovies, safeName)
                stagedMp4.copyTo(target, overwrite = true)
                val providerUri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    target
                )
                GalleryCommitResult(
                    contentUri = providerUri.toString(),
                    displayPath = target.absolutePath
                )
            }
        }
    }

    private fun mapExtractorFlags(extractorFlags: Int): Int {
        var codecFlags = 0
        if ((extractorFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
            codecFlags = codecFlags or MediaCodec.BUFFER_FLAG_KEY_FRAME
        }
        return codecFlags
    }

    private fun readSampleWithGrow(ext: MediaExtractor, bufHolder: Array<ByteBuffer>): Int {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val needed = ext.sampleSize
            if (needed > bufHolder[0].capacity() && needed <= 64L * 1024L * 1024L) {
                bufHolder[0] = ByteBuffer.allocateDirect(maxOf(needed.toInt(), bufHolder[0].capacity() * 2))
            }
        }
        while (true) {
            val buf = bufHolder[0]
            buf.clear()
            return try {
                ext.readSampleData(buf, 0)
            } catch (ex: IllegalArgumentException) {
                val nextCap = buf.capacity() * 2
                if (nextCap > 64 * 1024 * 1024) throw ex
                bufHolder[0] = ByteBuffer.allocateDirect(nextCap)
                continue
            }
        }
    }
}
