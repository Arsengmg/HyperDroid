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
        var audioFormat: MediaFormat? = null
        if (audioM4aFile != null && audioM4aFile.exists() && audioM4aFile.length() > 0) {
            audioExt = MediaExtractor()
            audioExt.setDataSource(audioM4aFile.absolutePath)
            for (i in 0 until audioExt.trackCount) {
                val fmt = audioExt.getTrackFormat(i)
                if ((fmt.getString(MediaFormat.KEY_MIME) ?: "").startsWith("audio/")) {
                    audioExt.selectTrack(i)
                    audioFormat = fmt
                    break
                }
            }
            if (audioFormat == null) {
                audioExt.release()
                error("Encoded audio file contains no audio track: ${audioM4aFile.name}")
            }
        }

        var muxer: MediaMuxer? = null
        var muxerStarted = false

        val buffer = ByteBuffer.allocateDirect(2 * 1024 * 1024)
        val info = MediaCodec.BufferInfo()
        val frameDurUs = 1_000_000L / maxOf(1, fps).toLong()
        var lastVideoPtsUs = -1L
        var totalVideoSamples = 0L
        var lastAudioPtsUs = -1L
        var totalAudioSamples = 0L
        var audioTrackIdx = -1

        try {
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
                        buffer.clear()
                        val sampleSize = ext.readSampleData(buffer, 0)
                        if (sampleSize < 0) break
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
                        info.set(0, sampleSize, pts, ext.sampleFlags)
                        activeMuxer.writeSampleData(videoTrackIdx, buffer, info)
                        ext.advance()
                    }
                } finally {
                    ext.release()
                }
            }

            if (audioExt != null && audioTrackIdx >= 0) {
                while (true) {
                    buffer.clear()
                    val sampleSize = audioExt.readSampleData(buffer, 0)
                    if (sampleSize < 0) break
                    var pts = audioExt.sampleTime
                    if (pts <= lastAudioPtsUs) pts = lastAudioPtsUs + 1L
                    lastAudioPtsUs = pts
                    totalAudioSamples++
                    info.set(0, sampleSize, pts, audioExt.sampleFlags)
                    activeMuxer.writeSampleData(audioTrackIdx, buffer, info)
                    audioExt.advance()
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

        val expectAudio = audioTrackIdx >= 0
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
            val moviesDir = File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES),
                "HyperDroid"
            )
            if (!moviesDir.exists()) moviesDir.mkdirs()
            val target = File(moviesDir, safeName)
            stagedMp4.copyTo(target, overwrite = true)
            MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf("video/mp4"), null)
            return GalleryCommitResult(
                contentUri = Uri.fromFile(target).toString(),
                displayPath = target.absolutePath
            )
        }
    }
}
