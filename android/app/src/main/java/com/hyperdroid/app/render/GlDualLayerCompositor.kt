package com.hyperdroid.app.render

import android.graphics.SurfaceTexture
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.opengl.Matrix
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

data class ColorGradeParams(
    val exposure: Float = 0f,
    val contrast: Float = 1f,
    val saturation: Float = 1f,
    val temperature: Float = 0f,
    val vignette: Float = 0f
)

/**
 * OpenGL ES Dual-Layer Compositor + Explicit EGL Nanosecond PTS Stamping
 * + Dedicated SurfaceTexture Callback HandlerThread
 * + Persistent EGLContext across segments + Color Grading + FBO Motion Blur.
 */
class GlDualLayerCompositor(
    private val width: Int,
    private val height: Int,
    initialEncoderSurface: Surface,
    private val hasBgVideoLayer: Boolean
) {
    private var eglDisplay: EGLDisplay = EGL14.EGL_NO_DISPLAY
    private var eglConfig: EGLConfig? = null
    private var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
    private var eglSurface: EGLSurface = EGL14.EGL_NO_SURFACE
    private var currentEncoderSurface: Surface = initialEncoderSurface
    private var callbackThread: HandlerThread? = null
    private var isContextCurrent = false
    private val neutralGrade = ColorGradeParams()

    private var oesProgram = 0
    private var oesPosLoc = -1
    private var oesTexLoc = -1
    private var oesTexMatLoc = -1
    private var oesCropMatLoc = -1
    private var oesSamplerLoc = -1
    private var oesAlphaLoc = -1
    private var oesExposureLoc = -1
    private var oesContrastLoc = -1
    private var oesSaturationLoc = -1
    private var oesTempLoc = -1
    private var oesVignetteLoc = -1

    private var tex2dProgram = 0
    private var tex2dPosLoc = -1
    private var tex2dTexLoc = -1
    private var tex2dSamplerLoc = -1
    private var tex2dExposureLoc = -1
    private var tex2dContrastLoc = -1
    private var tex2dSaturationLoc = -1
    private var tex2dTempLoc = -1
    private var tex2dVignetteLoc = -1

    private var webTexId = 0
    private var bgTexId = 0
    private var accumFboId = 0
    private var accumTexId = 0
    private var subframeFboId = 0
    private var subframeTexId = 0

    lateinit var webSurfaceTexture: SurfaceTexture
        private set
    lateinit var webSurface: Surface
        private set

    var bgSurfaceTexture: SurfaceTexture? = null
        private set
    var bgSurface: Surface? = null
        private set

    private val latchLock = Any()
    private val webFrameAvailable = AtomicBoolean(false)
    @Volatile
    private var webLatch: CountDownLatch? = null

    private val bgFrameAvailable = AtomicBoolean(false)
    @Volatile
    private var bgLatch: CountDownLatch? = null

    private val webTexMatrix = FloatArray(16)
    private val bgTexMatrix = FloatArray(16)
    private val identityMatrix = FloatArray(16).apply { Matrix.setIdentityM(this, 0) }
    private val bgCropMatrix = FloatArray(16).apply { Matrix.setIdentityM(this, 0) }

    private val quadVertices: FloatBuffer = ByteBuffer.allocateDirect(4 * 4 * 4)
        .order(ByteOrder.nativeOrder())
        .asFloatBuffer()
        .apply {
            put(
                floatArrayOf(
                    -1f, -1f, 0f, 0f,
                     1f, -1f, 1f, 0f,
                    -1f,  1f, 0f, 1f,
                     1f,  1f, 1f, 1f
                )
            )
            position(0)
        }

    fun initGl() {
        val cbThread = HandlerThread("HyperDroidSurfaceTexCb").apply { start() }
        callbackThread = cbThread
        val cbHandler = Handler(cbThread.looper)

        eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
        if (eglDisplay == EGL14.EGL_NO_DISPLAY) error("eglGetDisplay failed")

        val version = IntArray(2)
        if (!EGL14.eglInitialize(eglDisplay, version, 0, version, 1)) {
            error("eglInitialize failed")
        }

        val configAttribs = intArrayOf(
            EGL14.EGL_RED_SIZE, 8,
            EGL14.EGL_GREEN_SIZE, 8,
            EGL14.EGL_BLUE_SIZE, 8,
            EGL14.EGL_ALPHA_SIZE, 8,
            EGL14.EGL_RENDERABLE_TYPE, EGLExt.EGL_OPENGL_ES3_BIT_KHR,
            EGL_RECORDABLE_ANDROID, 1,
            EGL14.EGL_NONE
        )

        val configs = arrayOfNulls<EGLConfig>(1)
        val numConfigs = IntArray(1)
        if (!EGL14.eglChooseConfig(eglDisplay, configAttribs, 0, configs, 0, 1, numConfigs, 0) ||
            numConfigs[0] <= 0
        ) {
            configAttribs[9] = EGL14.EGL_OPENGL_ES2_BIT
            if (!EGL14.eglChooseConfig(eglDisplay, configAttribs, 0, configs, 0, 1, numConfigs, 0) ||
                numConfigs[0] <= 0
            ) {
                error("eglChooseConfig failed")
            }
        }
        eglConfig = configs[0]!!

        var ctx = EGL14.eglCreateContext(
            eglDisplay, eglConfig, EGL14.EGL_NO_CONTEXT,
            intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE), 0
        )
        if (ctx == null || ctx == EGL14.EGL_NO_CONTEXT) {
            ctx = EGL14.eglCreateContext(
                eglDisplay, eglConfig, EGL14.EGL_NO_CONTEXT,
                intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0
            )
        }
        eglContext = ctx ?: error("eglCreateContext failed")

        createWindowSurface(currentEncoderSurface)
        makeCurrent()

        oesProgram = createProgram(VERTEX_SHADER, OES_GRADED_FRAGMENT_SHADER)
        oesPosLoc = GLES20.glGetAttribLocation(oesProgram, "aPosition")
        oesTexLoc = GLES20.glGetAttribLocation(oesProgram, "aTexCoord")
        oesTexMatLoc = GLES20.glGetUniformLocation(oesProgram, "uTexMatrix")
        oesCropMatLoc = GLES20.glGetUniformLocation(oesProgram, "uCropMatrix")
        oesSamplerLoc = GLES20.glGetUniformLocation(oesProgram, "sTexture")
        oesAlphaLoc = GLES20.glGetUniformLocation(oesProgram, "uBlendAlpha")
        oesExposureLoc = GLES20.glGetUniformLocation(oesProgram, "uExposure")
        oesContrastLoc = GLES20.glGetUniformLocation(oesProgram, "uContrast")
        oesSaturationLoc = GLES20.glGetUniformLocation(oesProgram, "uSaturation")
        oesTempLoc = GLES20.glGetUniformLocation(oesProgram, "uTemperature")
        oesVignetteLoc = GLES20.glGetUniformLocation(oesProgram, "uVignette")

        tex2dProgram = createProgram(VERTEX_2D_SHADER, TEX2D_GRADED_FRAGMENT_SHADER)
        tex2dPosLoc = GLES20.glGetAttribLocation(tex2dProgram, "aPosition")
        tex2dTexLoc = GLES20.glGetAttribLocation(tex2dProgram, "aTexCoord")
        tex2dSamplerLoc = GLES20.glGetUniformLocation(tex2dProgram, "sTexture2D")
        tex2dExposureLoc = GLES20.glGetUniformLocation(tex2dProgram, "uExposure")
        tex2dContrastLoc = GLES20.glGetUniformLocation(tex2dProgram, "uContrast")
        tex2dSaturationLoc = GLES20.glGetUniformLocation(tex2dProgram, "uSaturation")
        tex2dTempLoc = GLES20.glGetUniformLocation(tex2dProgram, "uTemperature")
        tex2dVignetteLoc = GLES20.glGetUniformLocation(tex2dProgram, "uVignette")

        val texIds = IntArray(if (hasBgVideoLayer) 2 else 1)
        GLES20.glGenTextures(texIds.size, texIds, 0)
        webTexId = texIds[0]
        configureExternalTexture(webTexId)

        webSurfaceTexture = SurfaceTexture(webTexId).apply {
            setDefaultBufferSize(width, height)
            setOnFrameAvailableListener({
                synchronized(latchLock) {
                    webFrameAvailable.set(true)
                    webLatch?.countDown()
                }
            }, cbHandler)
        }
        webSurface = Surface(webSurfaceTexture)

        if (hasBgVideoLayer) {
            bgTexId = texIds[1]
            configureExternalTexture(bgTexId)
            bgSurfaceTexture = SurfaceTexture(bgTexId).apply {
                setDefaultBufferSize(width, height)
                setOnFrameAvailableListener({
                    synchronized(latchLock) {
                        bgFrameAvailable.set(true)
                        bgLatch?.countDown()
                    }
                }, cbHandler)
            }
            bgSurface = Surface(bgSurfaceTexture)
        }
    }

    fun detachEncoderSurface() {
        if (eglDisplay == EGL14.EGL_NO_DISPLAY) return
        isContextCurrent = false
        EGL14.eglMakeCurrent(eglDisplay, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
        if (eglSurface != EGL14.EGL_NO_SURFACE) {
            EGL14.eglDestroySurface(eglDisplay, eglSurface)
            eglSurface = EGL14.EGL_NO_SURFACE
        }
    }

    fun rebindEncoderSurface(newEncoderSurface: Surface) {
        if (eglDisplay == EGL14.EGL_NO_DISPLAY) return
        detachEncoderSurface()
        currentEncoderSurface = newEncoderSurface
        createWindowSurface(newEncoderSurface)
        makeCurrent()
    }

    private fun createWindowSurface(surface: Surface) {
        eglSurface = EGL14.eglCreateWindowSurface(
            eglDisplay, eglConfig, surface, intArrayOf(EGL14.EGL_NONE), 0
        )
        if (eglSurface == EGL14.EGL_NO_SURFACE) {
            error("eglCreateWindowSurface failed")
        }
    }

    fun makeCurrent() {
        if (isContextCurrent &&
            EGL14.eglGetCurrentContext() == eglContext &&
            EGL14.eglGetCurrentSurface(EGL14.EGL_DRAW) == eglSurface
        ) {
            return
        }
        if (!EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)) {
            isContextCurrent = false
            error("eglMakeCurrent failed: 0x${Integer.toHexString(EGL14.eglGetError())}")
        }
        isContextCurrent = true
    }

    fun setBgVideoAspect(videoWidth: Int, videoHeight: Int) {
        if (videoWidth <= 0 || videoHeight <= 0) return
        val videoAspect = videoWidth.toFloat() / videoHeight.toFloat()
        val targetAspect = width.toFloat() / height.toFloat()
        Matrix.setIdentityM(bgCropMatrix, 0)
        if (videoAspect > targetAspect) {
            val scaleX = targetAspect / videoAspect
            Matrix.translateM(bgCropMatrix, 0, (1f - scaleX) / 2f, 0f, 0f)
            Matrix.scaleM(bgCropMatrix, 0, scaleX, 1f, 1f)
        } else if (videoAspect < targetAspect) {
            val scaleY = videoAspect / targetAspect
            Matrix.translateM(bgCropMatrix, 0, 0f, (1f - scaleY) / 2f, 0f)
            Matrix.scaleM(bgCropMatrix, 0, 1f, scaleY, 1f)
        }
    }

    fun prepareWebLatch(): CountDownLatch = synchronized(latchLock) {
        webFrameAvailable.set(false)
        val latch = CountDownLatch(1)
        webLatch = latch
        latch
    }

    fun prepareBgLatch(): CountDownLatch = synchronized(latchLock) {
        bgFrameAvailable.set(false)
        val latch = CountDownLatch(1)
        bgLatch = latch
        latch
    }

    private fun isNeutralGrade(grade: ColorGradeParams): Boolean {
        return abs(grade.exposure) < 1e-4f &&
            abs(grade.contrast - 1f) < 1e-4f &&
            abs(grade.saturation - 1f) < 1e-4f &&
            abs(grade.temperature) < 1e-4f &&
            abs(grade.vignette) < 1e-4f
    }

    fun latchAndCompositeFrame(
        ptsNs: Long,
        webWaitLatch: CountDownLatch?,
        bgWaitLatch: CountDownLatch?,
        transparentOverlay: Boolean,
        grade: ColorGradeParams = ColorGradeParams(),
        isFirstFrame: Boolean = false
    ) {
        if (transparentOverlay && hasBgVideoLayer && !isNeutralGrade(grade)) {
            accumulateSubframe(0, webWaitLatch, bgWaitLatch, transparentOverlay = true, isFirstFrame = isFirstFrame)
            flushAccumulatorToEncoder(ptsNs, grade)
            return
        }

        makeCurrent()
        updateSurfaceTextures(webWaitLatch, bgWaitLatch, isFirstFrame)

        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
        GLES20.glViewport(0, 0, width, height)
        GLES20.glClearColor(0f, 0f, 0f, 1f)
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)

        GLES20.glUseProgram(oesProgram)
        applyGradeUniformsOes(grade)

        if (hasBgVideoLayer && bgSurfaceTexture != null) {
            GLES20.glDisable(GLES20.GL_BLEND)
            drawOesQuad(bgTexId, bgTexMatrix, bgCropMatrix, 1f)
        }

        if (transparentOverlay && hasBgVideoLayer) {
            GLES20.glEnable(GLES20.GL_BLEND)
            GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
        } else {
            GLES20.glDisable(GLES20.GL_BLEND)
        }
        drawOesQuad(webTexId, webTexMatrix, identityMatrix, 1f)
        GLES20.glDisable(GLES20.GL_BLEND)

        EGLExt.eglPresentationTimeANDROID(eglDisplay, eglSurface, ptsNs)
        EGL14.eglSwapBuffers(eglDisplay, eglSurface)
    }

    fun accumulateSubframe(
        subframeIndex: Int,
        webWaitLatch: CountDownLatch?,
        bgWaitLatch: CountDownLatch?,
        transparentOverlay: Boolean,
        isFirstFrame: Boolean = false
    ) {
        makeCurrent()
        ensureAccumFbo()
        updateSurfaceTextures(webWaitLatch, bgWaitLatch, isFirstFrame)

        if (subframeIndex == 0) {
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, accumFboId)
            GLES20.glViewport(0, 0, width, height)
            GLES20.glClearColor(0f, 0f, 0f, 1f)
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)

            GLES20.glUseProgram(oesProgram)
            applyGradeUniformsOes(neutralGrade)
            if (hasBgVideoLayer && bgSurfaceTexture != null) {
                GLES20.glDisable(GLES20.GL_BLEND)
                drawOesQuad(bgTexId, bgTexMatrix, bgCropMatrix, 1f)
            }
            if (transparentOverlay && hasBgVideoLayer) {
                GLES20.glEnable(GLES20.GL_BLEND)
                GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
            } else {
                GLES20.glDisable(GLES20.GL_BLEND)
            }
            drawOesQuad(webTexId, webTexMatrix, identityMatrix, 1f)
            GLES20.glDisable(GLES20.GL_BLEND)
            return
        }

        // Composite BG + premultiplied Web into scratch subframe FBO first, then blend uniformly into accumFboId
        ensureSubframeFbo()
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, subframeFboId)
        GLES20.glViewport(0, 0, width, height)
        GLES20.glClearColor(0f, 0f, 0f, 1f)
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)

        GLES20.glUseProgram(oesProgram)
        applyGradeUniformsOes(neutralGrade)
        if (hasBgVideoLayer && bgSurfaceTexture != null) {
            GLES20.glDisable(GLES20.GL_BLEND)
            drawOesQuad(bgTexId, bgTexMatrix, bgCropMatrix, 1f)
        }
        if (transparentOverlay && hasBgVideoLayer) {
            GLES20.glEnable(GLES20.GL_BLEND)
            GLES20.glBlendFunc(GLES20.GL_ONE, GLES20.GL_ONE_MINUS_SRC_ALPHA)
        } else {
            GLES20.glDisable(GLES20.GL_BLEND)
        }
        drawOesQuad(webTexId, webTexMatrix, identityMatrix, 1f)
        GLES20.glDisable(GLES20.GL_BLEND)

        val weight = 1f / (subframeIndex + 1).toFloat()
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, accumFboId)
        GLES20.glViewport(0, 0, width, height)
        GLES20.glEnable(GLES20.GL_BLEND)
        GLES20.glBlendColor(0f, 0f, 0f, weight)
        GLES20.glBlendFunc(GLES20.GL_CONSTANT_ALPHA, GLES20.GL_ONE_MINUS_CONSTANT_ALPHA)
        drawTex2dQuad(subframeTexId, neutralGrade)
        GLES20.glDisable(GLES20.GL_BLEND)
    }

    fun flushAccumulatorToEncoder(ptsNs: Long, grade: ColorGradeParams) {
        makeCurrent()
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
        GLES20.glViewport(0, 0, width, height)
        GLES20.glDisable(GLES20.GL_BLEND)

        drawTex2dQuad(accumTexId, grade)

        EGLExt.eglPresentationTimeANDROID(eglDisplay, eglSurface, ptsNs)
        EGL14.eglSwapBuffers(eglDisplay, eglSurface)
    }

    private fun drawTex2dQuad(textureId: Int, grade: ColorGradeParams) {
        GLES20.glUseProgram(tex2dProgram)
        GLES20.glUniform1f(tex2dExposureLoc, grade.exposure)
        GLES20.glUniform1f(tex2dContrastLoc, grade.contrast)
        GLES20.glUniform1f(tex2dSaturationLoc, grade.saturation)
        GLES20.glUniform1f(tex2dTempLoc, grade.temperature)
        GLES20.glUniform1f(tex2dVignetteLoc, grade.vignette)

        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, textureId)
        GLES20.glUniform1i(tex2dSamplerLoc, 0)

        quadVertices.position(0)
        GLES20.glEnableVertexAttribArray(tex2dPosLoc)
        GLES20.glVertexAttribPointer(tex2dPosLoc, 2, GLES20.GL_FLOAT, false, 16, quadVertices)

        quadVertices.position(2)
        GLES20.glEnableVertexAttribArray(tex2dTexLoc)
        GLES20.glVertexAttribPointer(tex2dTexLoc, 2, GLES20.GL_FLOAT, false, 16, quadVertices)

        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)

        GLES20.glDisableVertexAttribArray(tex2dPosLoc)
        GLES20.glDisableVertexAttribArray(tex2dTexLoc)
    }

    private fun updateSurfaceTextures(
        webWaitLatch: CountDownLatch?,
        bgWaitLatch: CountDownLatch?,
        isFirstFrame: Boolean
    ) {
        val webTimeoutMs = if (isFirstFrame) 1_500L else 300L
        if (webWaitLatch != null && !webFrameAvailable.get()) {
            webWaitLatch.await(webTimeoutMs, TimeUnit.MILLISECONDS)
        }
        try {
            webSurfaceTexture.updateTexImage()
            webSurfaceTexture.getTransformMatrix(webTexMatrix)
        } catch (ex: Exception) {
            Log.e("HyperDroidGL", "webSurfaceTexture.updateTexImage failed (firstFrame=$isFirstFrame): ${ex.message}", ex)
            if (isFirstFrame) throw ex
            Matrix.setIdentityM(webTexMatrix, 0)
        }

        if (hasBgVideoLayer && bgSurfaceTexture != null) {
            if (bgWaitLatch != null && !bgFrameAvailable.get()) {
                bgWaitLatch.await(250, TimeUnit.MILLISECONDS)
            }
            try {
                bgSurfaceTexture?.updateTexImage()
                bgSurfaceTexture?.getTransformMatrix(bgTexMatrix)
            } catch (ex: Exception) {
                Log.w("HyperDroidGL", "bgSurfaceTexture.updateTexImage warning: ${ex.message}")
                Matrix.setIdentityM(bgTexMatrix, 0)
            }
        }
    }

    private fun createOffscreenFboPair(): Pair<Int, Int> {
        val fbos = IntArray(1)
        val texs = IntArray(1)
        GLES20.glGenFramebuffers(1, fbos, 0)
        GLES20.glGenTextures(1, texs, 0)
        val fboId = fbos[0]
        val texId = texs[0]

        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, texId)
        GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, width, height, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)

        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fboId)
        GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, texId, 0)
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0)
        return fboId to texId
    }

    private fun ensureAccumFbo() {
        if (accumFboId != 0) return
        val (fbo, tex) = createOffscreenFboPair()
        accumFboId = fbo
        accumTexId = tex
    }

    private fun ensureSubframeFbo() {
        if (subframeFboId != 0) return
        val (fbo, tex) = createOffscreenFboPair()
        subframeFboId = fbo
        subframeTexId = tex
    }

    private fun applyGradeUniformsOes(grade: ColorGradeParams) {
        GLES20.glUniform1f(oesExposureLoc, grade.exposure)
        GLES20.glUniform1f(oesContrastLoc, grade.contrast)
        GLES20.glUniform1f(oesSaturationLoc, grade.saturation)
        GLES20.glUniform1f(oesTempLoc, grade.temperature)
        GLES20.glUniform1f(oesVignetteLoc, grade.vignette)
    }

    private fun drawOesQuad(textureId: Int, texMatrix: FloatArray, cropMatrix: FloatArray, blendAlpha: Float) {
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, textureId)
        GLES20.glUniform1i(oesSamplerLoc, 0)
        GLES20.glUniform1f(oesAlphaLoc, blendAlpha)
        GLES20.glUniformMatrix4fv(oesTexMatLoc, 1, false, texMatrix, 0)
        GLES20.glUniformMatrix4fv(oesCropMatLoc, 1, false, cropMatrix, 0)

        quadVertices.position(0)
        GLES20.glEnableVertexAttribArray(oesPosLoc)
        GLES20.glVertexAttribPointer(oesPosLoc, 2, GLES20.GL_FLOAT, false, 16, quadVertices)

        quadVertices.position(2)
        GLES20.glEnableVertexAttribArray(oesTexLoc)
        GLES20.glVertexAttribPointer(oesTexLoc, 2, GLES20.GL_FLOAT, false, 16, quadVertices)

        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)

        GLES20.glDisableVertexAttribArray(oesPosLoc)
        GLES20.glDisableVertexAttribArray(oesTexLoc)
    }

    private fun configureExternalTexture(texId: Int) {
        GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, texId)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
        GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
    }

    private fun createProgram(vsSource: String, fsSource: String): Int {
        val vs = compileShader(GLES20.GL_VERTEX_SHADER, vsSource)
        val fs = compileShader(GLES20.GL_FRAGMENT_SHADER, fsSource)
        val prog = GLES20.glCreateProgram()
        GLES20.glAttachShader(prog, vs)
        GLES20.glAttachShader(prog, fs)
        GLES20.glLinkProgram(prog)
        val status = IntArray(1)
        GLES20.glGetProgramiv(prog, GLES20.GL_LINK_STATUS, status, 0)
        if (status[0] != GLES20.GL_TRUE) {
            val log = GLES20.glGetProgramInfoLog(prog)
            GLES20.glDeleteProgram(prog)
            error("GL program link failed: $log")
        }
        GLES20.glDeleteShader(vs)
        GLES20.glDeleteShader(fs)
        return prog
    }

    private fun compileShader(type: Int, src: String): Int {
        val shader = GLES20.glCreateShader(type)
        GLES20.glShaderSource(shader, src)
        GLES20.glCompileShader(shader)
        val status = IntArray(1)
        GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, status, 0)
        if (status[0] != GLES20.GL_TRUE) {
            val log = GLES20.glGetShaderInfoLog(shader)
            GLES20.glDeleteShader(shader)
            error("GL shader compile failed: $log")
        }
        return shader
    }

    fun release() {
        try { if (oesProgram != 0) GLES20.glDeleteProgram(oesProgram) } catch (ex: Exception) { Log.w("HyperDroidGL", "deleteProgram oes warning: ${ex.message}") }
        try { if (tex2dProgram != 0) GLES20.glDeleteProgram(tex2dProgram) } catch (ex: Exception) { Log.w("HyperDroidGL", "deleteProgram 2d warning: ${ex.message}") }
        try { if (accumFboId != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(accumFboId), 0) } catch (ex: Exception) { Log.w("HyperDroidGL", "deleteFbo warning: ${ex.message}") }
        try { if (accumTexId != 0) GLES20.glDeleteTextures(1, intArrayOf(accumTexId), 0) } catch (ex: Exception) { Log.w("HyperDroidGL", "deleteTex warning: ${ex.message}") }
        try { if (subframeFboId != 0) GLES20.glDeleteFramebuffers(1, intArrayOf(subframeFboId), 0) } catch (ex: Exception) { Log.w("HyperDroidGL", "deleteSubFbo warning: ${ex.message}") }
        try { if (subframeTexId != 0) GLES20.glDeleteTextures(1, intArrayOf(subframeTexId), 0) } catch (ex: Exception) { Log.w("HyperDroidGL", "deleteSubTex warning: ${ex.message}") }
        try { if (webTexId != 0) GLES20.glDeleteTextures(1, intArrayOf(webTexId), 0) } catch (ex: Exception) { Log.w("HyperDroidGL", "deleteWebTex warning: ${ex.message}") }
        try { if (bgTexId != 0) GLES20.glDeleteTextures(1, intArrayOf(bgTexId), 0) } catch (ex: Exception) { Log.w("HyperDroidGL", "deleteBgTex warning: ${ex.message}") }
        try { if (::webSurface.isInitialized) webSurface.release() } catch (ex: Exception) { Log.w("HyperDroidGL", "webSurface release warning: ${ex.message}") }
        try { if (::webSurfaceTexture.isInitialized) webSurfaceTexture.release() } catch (ex: Exception) { Log.w("HyperDroidGL", "webSurfaceTexture release warning: ${ex.message}") }
        try { bgSurface?.release() } catch (ex: Exception) { Log.w("HyperDroidGL", "bgSurface release warning: ${ex.message}") }
        try { bgSurfaceTexture?.release() } catch (ex: Exception) { Log.w("HyperDroidGL", "bgSurfaceTexture release warning: ${ex.message}") }
        try { callbackThread?.quitSafely() } catch (ex: Exception) { Log.w("HyperDroidGL", "callbackThread quit warning: ${ex.message}") }
        callbackThread = null
        isContextCurrent = false
        if (eglDisplay != EGL14.EGL_NO_DISPLAY) {
            EGL14.eglMakeCurrent(eglDisplay, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
            if (eglSurface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(eglDisplay, eglSurface)
            if (eglContext != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(eglDisplay, eglContext)
            EGL14.eglTerminate(eglDisplay)
        }
        eglDisplay = EGL14.EGL_NO_DISPLAY
        eglContext = EGL14.EGL_NO_CONTEXT
        eglSurface = EGL14.EGL_NO_SURFACE
    }

    companion object {
        private const val EGL_RECORDABLE_ANDROID = 0x3142

        private const val VERTEX_SHADER = """
            attribute vec4 aPosition;
            attribute vec4 aTexCoord;
            uniform mat4 uTexMatrix;
            uniform mat4 uCropMatrix;
            varying vec2 vTexCoord;
            varying vec2 vNormUv;
            void main() {
                gl_Position = aPosition;
                vNormUv = aTexCoord.xy;
                vec4 cropped = uCropMatrix * aTexCoord;
                vTexCoord = (uTexMatrix * cropped).xy;
            }
        """

        private const val VERTEX_2D_SHADER = """
            attribute vec4 aPosition;
            attribute vec4 aTexCoord;
            varying vec2 vTexCoord;
            void main() {
                gl_Position = aPosition;
                vTexCoord = aTexCoord.xy;
            }
        """

        private const val GRADE_GLSL_FN = """
            vec3 applyColorGrade(vec3 c, vec2 uv, float expV, float conV, float satV, float tempV, float vigV) {
                c = c * pow(2.0, expV);
                c = (c - 0.5) * conV + 0.5;
                float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
                c = mix(vec3(luma), c, satV);
                c.r += tempV * 0.14;
                c.b -= tempV * 0.14;
                if (vigV > 0.001) {
                    float d = distance(uv, vec2(0.5, 0.5));
                    float vig = smoothstep(0.32, 0.85, d);
                    c *= (1.0 - vig * vigV);
                }
                return clamp(c, 0.0, 1.0);
            }
        """

        private const val OES_GRADED_FRAGMENT_SHADER = """
            #extension GL_OES_EGL_image_external : require
            precision mediump float;
            varying vec2 vTexCoord;
            varying vec2 vNormUv;
            uniform samplerExternalOES sTexture;
            uniform float uBlendAlpha;
            uniform float uExposure;
            uniform float uContrast;
            uniform float uSaturation;
            uniform float uTemperature;
            uniform float uVignette;
            $GRADE_GLSL_FN
            void main() {
                vec4 tex = texture2D(sTexture, vTexCoord);
                vec3 graded = applyColorGrade(tex.rgb, vNormUv, uExposure, uContrast, uSaturation, uTemperature, uVignette);
                gl_FragColor = vec4(graded, tex.a * uBlendAlpha);
            }
        """

        private const val TEX2D_GRADED_FRAGMENT_SHADER = """
            precision mediump float;
            varying vec2 vTexCoord;
            uniform sampler2D sTexture2D;
            uniform float uExposure;
            uniform float uContrast;
            uniform float uSaturation;
            uniform float uTemperature;
            uniform float uVignette;
            $GRADE_GLSL_FN
            void main() {
                vec4 tex = texture2D(sTexture2D, vTexCoord);
                vec3 graded = applyColorGrade(tex.rgb, vTexCoord, uExposure, uContrast, uSaturation, uTemperature, uVignette);
                gl_FragColor = vec4(graded, tex.a);
            }
        """
    }
}
