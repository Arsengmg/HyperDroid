package com.hyperdroid.app.bridge

import android.Manifest
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.media.MediaMetadataRetriever
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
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
import com.hyperdroid.app.service.RenderForegroundService
import com.hyperdroid.app.service.RenderTelemetrySnapshot
import com.hyperdroid.app.service.WifiSyncReceiver
import java.io.File
import java.util.concurrent.Executors

@CapacitorPlugin(name = "HyperRender")
class HyperRenderPlugin : Plugin() {

    private var wifiReceiver: WifiSyncReceiver? = null
    private val ioExecutor = Executors.newSingleThreadExecutor()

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

        val aliases = call.getArray("mediaAliases") ?: JSArray()

        val payload = JSObject().apply {
            put("jobId", jobId)
            put("htmlContent", htmlContent)
            put("config", config)
            put("mediaAliases", aliases)
        }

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
                Log.e("HyperDroidPlugin", "Failed dispatching render job $jobId: ${ex.message}", ex)
                call.reject("Failed starting render service: ${ex.message}")
            }
        }
    }

    @PluginMethod
    fun cancelRender(call: PluginCall) {
        RenderForegroundService.requestCancel()
        try {
            val svcIntent = Intent(context, RenderForegroundService::class.java).apply {
                action = RenderForegroundService.ACTION_CANCEL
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
            call.resolve(JSObject().apply {
                put("jobId", null)
                put("stage", "IDLE")
                put("currentFrame", 0)
                put("totalFrames", 0)
            })
        } else {
            call.resolve(snapshotToJs(snap))
        }
    }

    @PluginMethod
    fun startWifiPushServer(call: PluginCall) {
        val port = call.getInt("port", 8765) ?: 8765
        if (port !in 1024..65535) return call.reject("Invalid port range (1024..65535)")
        val receiver = wifiReceiver ?: return call.reject("Receiver unavailable")
        try {
            val urls = receiver.start(port)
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
        val cursor: Cursor? = context.contentResolver.query(uri, null, null, null, null)
        cursor?.use {
            if (it.moveToFirst()) {
                val nameIdx = it.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIdx = it.getColumnIndex(OpenableColumns.SIZE)
                if (nameIdx >= 0) fileName = it.getString(nameIdx) ?: fileName
                if (sizeIdx >= 0) sizeBytes = it.getLong(sizeIdx)
            }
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

    @PluginMethod
    fun shareVideoUri(call: PluginCall) {
        val uriStr = call.getString("uri")?.trim() ?: return call.reject("Missing uri")
        val parsedUri = Uri.parse(uriStr)
        if (parsedUri.scheme != "content") {
            return call.reject("Only MediaStore content:// URIs can be shared")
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
    fun saveImagePng(call: PluginCall) {
        val rawB64 = call.getString("base64Data")?.trim() ?: return call.reject("Missing base64Data")
        val cleanB64 = rawB64.replace(Regex("^data:image/png;base64,", RegexOption.IGNORE_CASE), "").trim()
        if (cleanB64.isEmpty()) {
            return call.reject("base64Data cannot be empty")
        }
        if (cleanB64.length > 45_000_000) {
            return call.reject("PNG payload exceeds maximum safe size (45 MB)")
        }

        val rawFileName = (call.getString("fileName") ?: "HyperDroid_Frame.png").trim()
        val sanitizedBase = Regex("[^A-Za-z0-9._-]").replace(rawFileName, "_").replace(Regex("^\\.+"), "")
        val trimmedBase = (sanitizedBase.ifEmpty { "HyperDroid_Frame" }).take(100)
        val safeName = if (trimmedBase.lowercase().endsWith(".png")) trimmedBase else "${trimmedBase.removeSuffix(".")}.png"

        ioExecutor.execute {
            try {
                val bytes = Base64.decode(cleanB64, Base64.DEFAULT)
                val isPng = bytes.size >= 32 &&
                    bytes[0] == 0x89.toByte() &&
                    bytes[1] == 0x50.toByte() &&
                    bytes[2] == 0x4E.toByte() &&
                    bytes[3] == 0x47.toByte()
                if (!isPng) {
                    call.reject("Invalid PNG image payload")
                    return@execute
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    val resolver = context.contentResolver
                    val values = ContentValues().apply {
                        put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
                        put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                        put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/HyperDroid")
                        put(MediaStore.Images.Media.IS_PENDING, 1)
                    }
                    val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                        ?: run {
                            call.reject("MediaStore gagal membuat file PNG di Pictures/HyperDroid")
                            return@execute
                        }
                    try {
                        resolver.openOutputStream(uri)?.use { out ->
                            out.write(bytes)
                            out.flush()
                        } ?: run {
                            resolver.delete(uri, null, null)
                            call.reject("Gagal membuka stream output MediaStore untuk PNG")
                            return@execute
                        }
                        val publish = ContentValues().apply {
                            put(MediaStore.Images.Media.IS_PENDING, 0)
                        }
                        resolver.update(uri, publish, null, null)
                        call.resolve(JSObject().apply {
                            put("saved", true)
                            put("contentUri", uri.toString())
                            put("displayPath", "Pictures/HyperDroid/$safeName")
                            put("byteSize", bytes.size)
                        })
                    } catch (writeEx: Exception) {
                        try {
                            resolver.delete(uri, null, null)
                        } catch (cleanupEx: Exception) {
                            Log.w("HyperDroidPlugin", "Failed cleaning pending MediaStore PNG row: ${cleanupEx.message}")
                        }
                        call.reject("Gagal menulis PNG ke MediaStore: ${writeEx.message}")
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
                    call.resolve(JSObject().apply {
                        put("saved", true)
                        put("contentUri", Uri.fromFile(target).toString())
                        put("displayPath", target.absolutePath)
                        put("byteSize", bytes.size)
                    })
                }
            } catch (ex: Exception) {
                Log.e("HyperDroidPlugin", "saveImagePng failed: ${ex.message}", ex)
                call.reject("Gagal menyimpan gambar PNG: ${ex.message}")
            }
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
