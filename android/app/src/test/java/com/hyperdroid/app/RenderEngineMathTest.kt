package com.hyperdroid.app

import com.hyperdroid.app.audio.SampleAccurateAudioEngine
import com.hyperdroid.app.render.CapabilityProber
import com.hyperdroid.app.render.OfflineCdnAssetHandler
import com.hyperdroid.app.service.RenderForegroundService
import com.hyperdroid.app.service.ThermalGovernor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.min

class RenderEngineMathTest {

    @Test
    fun align16_roundsCorrectly() {
        assertEquals(16, CapabilityProber.align16(4))
        assertEquals(1088, CapabilityProber.align16(1080))
        assertEquals(1920, CapabilityProber.align16(1920))
        assertEquals(720, CapabilityProber.align16(720))
    }

    @Test
    fun alignTo_preserves1080OnModern2pxAlignment() {
        assertEquals(1080, CapabilityProber.alignTo(1080, 2))
        assertEquals(1920, CapabilityProber.alignTo(1920, 2))
        assertEquals(1088, CapabilityProber.alignTo(1080, 16))
    }

    @Test
    fun computeRenderViewportSpec_preventsMobileShrinkageAndFillsOutput() {
        // 1080x1920 portrait -> 360x640 @3.0x (480dpi)
        val fhd = CapabilityProber.computeRenderViewportSpec(1080, 1920)
        assertEquals(360, fhd.logicalWidth)
        assertEquals(640, fhd.logicalHeight)
        assertEquals(480, fhd.densityDpi)
        assertEquals(1080, (min(fhd.logicalWidth, 540) * fhd.dpr).toInt())
        assertEquals(1920, (min(fhd.logicalHeight, 960) * fhd.dpr).toInt())

        // 2160x3840 4K portrait -> 540x960 @4.0x (640dpi)
        val uhd = CapabilityProber.computeRenderViewportSpec(2160, 3840)
        assertEquals(540, uhd.logicalWidth)
        assertEquals(960, uhd.logicalHeight)
        assertEquals(640, uhd.densityDpi)
        assertEquals(2160, (min(uhd.logicalWidth, 540) * uhd.dpr).toInt())
        assertEquals(3840, (min(uhd.logicalHeight, 960) * uhd.dpr).toInt())

        // 1920x1080 landscape -> 1280x720 @1.5x (240dpi)
        val landscape = CapabilityProber.computeRenderViewportSpec(1920, 1080)
        assertEquals(1280, landscape.logicalWidth)
        assertEquals(720, landscape.logicalHeight)
        assertEquals(240, landscape.densityDpi)
    }

    @Test
    fun computeFramePtsNs_isExactCfrNanoseconds() {
        assertEquals(0L, CapabilityProber.computeFramePtsNs(0, 30))
        assertEquals(33_333_333L, CapabilityProber.computeFramePtsNs(1, 30))
        assertEquals(1_000_000_000L, CapabilityProber.computeFramePtsNs(30, 30))
        assertEquals(10_000_000_000L, CapabilityProber.computeFramePtsNs(600, 60))
    }

    @Test
    fun offlineCdnAssetHandler_matchesSupportedCdnsAndShaders() {
        assertEquals(
            "vendor/gsap.min.js",
            OfflineCdnAssetHandler.matchOfflineVendorAsset("https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.7/gsap.min.js")
        )
        assertEquals(
            "vendor/three.min.js",
            OfflineCdnAssetHandler.matchOfflineVendorAsset("https://unpkg.com/three@0.174.0/build/three.min.js")
        )
        assertEquals(
            "vendor/hyper-shaders.js",
            OfflineCdnAssetHandler.matchOfflineVendorAsset("https://cdn.example.com/hyper-shaders.js")
        )
        assertEquals(
            "vendor/offline-fonts.css",
            OfflineCdnAssetHandler.matchOfflineVendorAsset("https://fonts.googleapis.com/css2?family=IBM+Plex+Mono")
        )
        assertNull(OfflineCdnAssetHandler.matchOfflineVendorAsset("https://example.com/unknown.png"))
    }

    @Test
    fun thermalGovernor_mapsLevelsToAdaptiveCooldown() {
        assertEquals(0L, ThermalGovernor.delayForThermalLevel(0))
        assertEquals(0L, ThermalGovernor.delayForThermalLevel(1))
        assertEquals(20L, ThermalGovernor.delayForThermalLevel(2))
        assertEquals(45L, ThermalGovernor.delayForThermalLevel(3))
        assertEquals(60L, ThermalGovernor.delayForThermalLevel(4))
    }

    @Test
    fun audioEngine_computesExact48kHzAndLongFormAndPost1sPeaks() {
        assertEquals(480_000, SampleAccurateAudioEngine.computeExactSampleFrames(10.0))
        assertEquals(24_000, SampleAccurateAudioEngine.computeExactSampleFrames(0.5))
        assertEquals(86_400_000L, SampleAccurateAudioEngine.computeExactSampleFramesLong(1800.0))

        // Construct a 2-second 100Hz test buffer where post-1s signal is present
        val sr = 48_000
        val pcm = ShortArray(sr * 2 * 2)
        for (f in 0 until sr * 2) {
            val s = if (f >= sr) (0.25f * 32767f).toInt().toShort() else 0
            pcm[f * 2] = s
            pcm[f * 2 + 1] = s
        }
        val (overall, post1s) = SampleAccurateAudioEngine.computePcmPeakStats(pcm, sr, 2)
        assertTrue(overall > 0.2f)
        assertTrue(post1s > 0.2f)
    }

    @Test
    fun motionBlurSubframeTimes_centerAroundFrameWith180DegShutter() {
        val t0 = RenderForegroundService.computeSubframeTimeSec(30, 0, 4, 180.0, 30)
        val tLast = RenderForegroundService.computeSubframeTimeSec(30, 3, 4, 180.0, 30)
        assertEquals(1.0 - (0.25 / 30.0), t0, 1e-6)
        assertEquals(1.0 + (0.25 / 30.0), tLast, 1e-6)
    }

    @Test
    fun offlineCdnAssetHandler_blocksPathTraversalOutsideVendor() {
        assertTrue(OfflineCdnAssetHandler.isSafeAssetPath("vendor/gsap.min.js"))
        assertTrue(OfflineCdnAssetHandler.isSafeAssetPath("vendor/fonts/inter-400.woff2"))
        assertFalse(OfflineCdnAssetHandler.isSafeAssetPath("vendor/../public/index.html"))
        assertFalse(OfflineCdnAssetHandler.isSafeAssetPath("public/index.html"))
        assertFalse(OfflineCdnAssetHandler.isSafeAssetPath("vendor\\gsap.min.js"))
        assertFalse(OfflineCdnAssetHandler.isSafeAssetPath("vendor/test\u0000.js"))
    }

    @Test
    fun rankEncoderScore_prioritizesHardwareCodec2OverLegacyAndSoftware() {
        val qtiC2 = CapabilityProber.rankEncoderScore(
            name = "c2.qti.avc.encoder",
            isHardwareAccelerated = true,
            isSoftwareOnly = false,
            isAlias = false,
            supportsSizeAndRate = true
        )
        val qcomOmx = CapabilityProber.rankEncoderScore(
            name = "OMX.qcom.video.encoder.avc",
            isHardwareAccelerated = true,
            isSoftwareOnly = false,
            isAlias = false,
            supportsSizeAndRate = true
        )
        val swC2 = CapabilityProber.rankEncoderScore(
            name = "c2.android.avc.encoder",
            isHardwareAccelerated = false,
            isSoftwareOnly = true,
            isAlias = false,
            supportsSizeAndRate = true
        )
        assertTrue(qtiC2 > qcomOmx)
        assertTrue(qcomOmx > swC2)
    }

    @Test
    fun thermalGovernor_headroomMicroPacingAndSeverityOrder() {
        assertEquals(0L, ThermalGovernor.delayForThermalHeadroom(0.55f, 0))
        assertEquals(12L, ThermalGovernor.delayForThermalHeadroom(0.80f, 0))
        assertEquals(35L, ThermalGovernor.delayForThermalHeadroom(0.92f, 0))
        assertEquals(60L, ThermalGovernor.delayForThermalHeadroom(0.50f, 4))

        assertTrue(ThermalGovernor.severityRank("NOMINAL") < ThermalGovernor.severityRank("MODERATE"))
        assertTrue(ThermalGovernor.severityRank("MODERATE") < ThermalGovernor.severityRank("SEVERE"))
        assertTrue(ThermalGovernor.severityRank("SEVERE") < ThermalGovernor.severityRank("CRITICAL"))
    }
}
