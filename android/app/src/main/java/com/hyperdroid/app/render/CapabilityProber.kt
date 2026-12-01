package com.hyperdroid.app.render

import android.app.ActivityManager
import android.content.Context
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import android.os.StatFs
import android.util.Log
import com.hyperdroid.app.service.ThermalGovernor
import kotlin.math.roundToInt

data class RenderViewportSpec(
    val physicalWidth: Int,
    val physicalHeight: Int,
    val logicalWidth: Int,
    val logicalHeight: Int,
    val dpr: Float,
    val densityDpi: Int
)

data class SelectedEncoderSpec(
    val name: String,
    val mimeType: String,
    val isHardwareAccelerated: Boolean,
    val alignedWidth: Int,
    val alignedHeight: Int,
    val clampedBitrateBps: Int,
    val score: Int
)

data class DeviceCapabilitiesResult(
    val selectedCodec: String,
    val hardwareAccelerated: Boolean,
    val hevcSupported: Boolean,
    val maxWidth: Int,
    val maxHeight: Int,
    val freeStorageBytes: Long,
    val totalRamBytes: Long,
    val availRamBytes: Long,
    val thermalStatus: String,
    val androidSdkInt: Int
)

object CapabilityProber {

    @JvmStatic
    fun align16(value: Int): Int {
        val safe = maxOf(16, value)
        return ((safe + 8) / 16) * 16
    }

    @JvmStatic
    fun alignTo(value: Int, alignment: Int): Int {
        val safeAlign = maxOf(2, alignment)
        val safeVal = maxOf(safeAlign, value)
        return ((safeVal + safeAlign / 2) / safeAlign) * safeAlign
    }

    /**
     * Aligns target width and height independently without ever swapping or inverting orientation
     * (landscape w > h stays w > h; portrait h > w stays h > w; square 1:1 stays w == h when aligned).
     */
    @JvmStatic
    fun normalizeTargetDimensions(
        reqWidth: Int,
        reqHeight: Int,
        widthAlignment: Int = 2,
        heightAlignment: Int = 2
    ): Pair<Int, Int> {
        val wStep = maxOf(2, widthAlignment)
        val hStep = maxOf(2, heightAlignment)
        var w = alignTo(reqWidth, wStep)
        var h = alignTo(reqHeight, hStep)
        if (reqWidth > reqHeight && w <= h) {
            w = alignTo(h + wStep, wStep)
        } else if (reqHeight > reqWidth && h <= w) {
            h = alignTo(w + hStep, hStep)
        }
        return w to h
    }

    @JvmStatic
    fun computeWebViewInitialScalePercent(spec: RenderViewportSpec): Int =
        maxOf(100, (spec.dpr * 100f).roundToInt())

    /**
     * Ranks encoders strictly prioritizing true hardware Codec2/vendor encoders
     * that support the requested geometry and frame rate cleanly.
     */
    @JvmStatic
    fun rankEncoderScore(
        name: String,
        isHardwareAccelerated: Boolean,
        isSoftwareOnly: Boolean,
        isAlias: Boolean,
        supportsSizeAndRate: Boolean
    ): Int {
        val lower = name.lowercase()
        val isSw = isSoftwareOnly || lower.startsWith("c2.android.") || lower.startsWith("omx.google.")
        var score = when {
            isHardwareAccelerated && !isSw -> 1000
            !isSw -> 400
            else -> 100
        }
        if (!isSw && lower.startsWith("c2.")) score += 200
        if (!isAlias) score += 100
        if (supportsSizeAndRate) score += if (!isSw) 300 else 50
        return score
    }

    /**
     * Computes exact VirtualDisplay DPI and logical CSS viewport so mobile HTML layouts
     * (e.g. max-width: 540px; max-height: 960px or 360x640) fill 100% of the output canvas
     * cleanly without shrinking into a small center box.
     */
    @JvmStatic
    fun computeRenderViewportSpec(targetWidth: Int, targetHeight: Int): RenderViewportSpec {
        val w = maxOf(16, targetWidth)
        val h = maxOf(16, targetHeight)
        val targetDpr = when {
            h > w -> when {
                w >= 1800 -> w / 540f
                w >= 900 -> w / 360f
                w >= 600 -> w / 360f
                else -> 1.0f
            }
            w == h -> when {
                w >= 1800 -> w / 540f
                w >= 900 -> w / 540f
                w >= 600 -> w / 360f
                else -> 1.0f
            }
            else -> when {
                w >= 3200 -> 3.0f
                w >= 1800 -> 1.5f
                else -> 1.0f
            }
        }
        val densityDpi = maxOf(160, (targetDpr * 160f).roundToInt())
        val effectiveDpr = densityDpi / 160f
        val logicalW = maxOf(16, (w / effectiveDpr).roundToInt())
        val logicalH = maxOf(16, (h / effectiveDpr).roundToInt())
        return RenderViewportSpec(
            physicalWidth = w,
            physicalHeight = h,
            logicalWidth = logicalW,
            logicalHeight = logicalH,
            dpr = effectiveDpr,
            densityDpi = densityDpi
        )
    }

    @JvmStatic
    fun computeFramePtsNs(frameIndex: Long, fps: Int): Long {
        val safeFps = maxOf(1, fps).toLong()
        return (frameIndex * 1_000_000_000L) / safeFps
    }

    fun selectAdaptiveEncoders(
        mimeType: String,
        reqWidth: Int,
        reqHeight: Int,
        fps: Int,
        reqBitrateBps: Int
    ): List<SelectedEncoderSpec> {
        val codecs = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
        val results = ArrayList<SelectedEncoderSpec>()

        for (info in codecs) {
            if (!info.isEncoder) continue
            if (!info.supportedTypes.any { it.equals(mimeType, ignoreCase = true) }) continue

            val hwAccel = isHardwareCodec(info)
            val swOnly = isSoftwareCodec(info)
            val aliasFlag = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) info.isAlias else false

            var (alignedW, alignedH) = normalizeTargetDimensions(reqWidth, reqHeight, 2, 2)
            var clampedBitrate = reqBitrateBps
            var supportsSizeAndRate = true

            try {
                val vCaps = info.getCapabilitiesForType(mimeType)?.videoCapabilities
                if (vCaps != null) {
                    val wAlign = maxOf(2, vCaps.widthAlignment)
                    val hAlign = maxOf(2, vCaps.heightAlignment)
                    val normalized = normalizeTargetDimensions(reqWidth, reqHeight, wAlign, hAlign)
                    alignedW = normalized.first
                    alignedH = normalized.second
                    clampedBitrate = reqBitrateBps.coerceIn(vCaps.bitrateRange.lower, vCaps.bitrateRange.upper)
                    supportsSizeAndRate = vCaps.isSizeSupported(alignedW, alignedH) &&
                        vCaps.areSizeAndRateSupported(alignedW, alignedH, fps.toDouble())
                }
            } catch (ex: Exception) {
                supportsSizeAndRate = false
                Log.w("HyperDroidCaps", "Capability inspection warning for ${info.name}: ${ex.message}")
            }

            val score = rankEncoderScore(
                name = info.name,
                isHardwareAccelerated = hwAccel,
                isSoftwareOnly = swOnly,
                isAlias = aliasFlag,
                supportsSizeAndRate = supportsSizeAndRate
            )

            results.add(
                SelectedEncoderSpec(
                    name = info.name,
                    mimeType = mimeType,
                    isHardwareAccelerated = hwAccel && !swOnly,
                    alignedWidth = alignedW,
                    alignedHeight = alignedH,
                    clampedBitrateBps = clampedBitrate,
                    score = score
                )
            )
        }

        return results.sortedByDescending { it.score }
    }

    fun resolveEncoderDimensions(
        reqWidth: Int,
        reqHeight: Int,
        mimeType: String,
        fps: Int = 30
    ): Pair<Int, Int> {
        val best = selectAdaptiveEncoders(mimeType, reqWidth, reqHeight, fps, 12_000_000).firstOrNull()
        if (best != null) {
            return best.alignedWidth to best.alignedHeight
        }
        return normalizeTargetDimensions(reqWidth, reqHeight, 2, 2)
    }

    fun probe(context: Context): DeviceCapabilitiesResult {
        val avcBest = selectAdaptiveEncoders(MediaFormat.MIMETYPE_VIDEO_AVC, 1080, 1920, 60, 18_000_000).firstOrNull()
        val hevcBest = selectAdaptiveEncoders(MediaFormat.MIMETYPE_VIDEO_HEVC, 1080, 1920, 60, 18_000_000).firstOrNull()
        val chosenSpec = avcBest ?: hevcBest

        val codecs = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
        val chosenInfo = chosenSpec?.let { spec -> codecs.firstOrNull { it.name == spec.name } }
        val caps = chosenInfo?.getCapabilitiesForType(chosenSpec.mimeType)?.videoCapabilities

        val maxW = caps?.supportedWidths?.upper ?: 1920
        val maxH = caps?.supportedHeights?.upper ?: 1920

        val stat = StatFs(context.filesDir.absolutePath)
        val freeStorage = stat.availableBytes

        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am.getMemoryInfo(memInfo)

        return DeviceCapabilitiesResult(
            selectedCodec = chosenSpec?.name ?: "c2.android.avc.encoder",
            hardwareAccelerated = chosenSpec?.isHardwareAccelerated ?: false,
            hevcSupported = hevcBest != null,
            maxWidth = maxW,
            maxHeight = maxH,
            freeStorageBytes = freeStorage,
            totalRamBytes = memInfo.totalMem,
            availRamBytes = memInfo.availMem,
            thermalStatus = ThermalGovernor.getThermalLabel(context),
            androidSdkInt = Build.VERSION.SDK_INT
        )
    }

    fun selectBestEncoderName(
        mimeType: String,
        preferHardware: Boolean = true,
        reqWidth: Int = 1920,
        reqHeight: Int = 1080
    ): String? {
        val candidates = selectAdaptiveEncoders(mimeType, reqWidth, reqHeight, 30, 12_000_000)
        return if (preferHardware) {
            candidates.firstOrNull()?.name
        } else {
            candidates.lastOrNull { !it.isHardwareAccelerated }?.name ?: candidates.lastOrNull()?.name
        }
    }

    private fun isHardwareCodec(info: MediaCodecInfo): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return info.isHardwareAccelerated && !info.isSoftwareOnly
        }
        return !isSoftwareCodec(info)
    }

    private fun isSoftwareCodec(info: MediaCodecInfo): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return info.isSoftwareOnly
        }
        val lower = info.name.lowercase()
        return lower.startsWith("omx.google.") || lower.startsWith("c2.android.")
    }
}
