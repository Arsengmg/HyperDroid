package com.hyperdroid.app.render

import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

/**
 * Intercepts external CDN requests (GSAP, Three.js, Anime, Lottie, Google Fonts)
 * and mounted ./media aliases so WebViews render 100% deterministically offline.
 */
class OfflineCdnAssetHandler(
    private val context: Context,
    private val htmlContent: String,
    private val mediaAliasUriMap: Map<String, String>
) {
    private val assetLoader = WebViewAssetLoader.Builder()
        .setDomain("appassets.androidplatform.net")
        .addPathHandler("/vendor/", WebViewAssetLoader.AssetsPathHandler(context))
        .build()

    companion object {
        private val CDN_RULES: List<Pair<Regex, String>> = listOf(
            Regex("""gsap(?:\.min)?\.js""", RegexOption.IGNORE_CASE) to "vendor/gsap.min.js",
            Regex("""TextPlugin(?:\.min)?\.js""", RegexOption.IGNORE_CASE) to "vendor/TextPlugin.min.js",
            Regex("""MotionPathPlugin(?:\.min)?\.js""", RegexOption.IGNORE_CASE) to "vendor/MotionPathPlugin.min.js",
            Regex("""three(?:\.module)?(?:\.min)?\.js""", RegexOption.IGNORE_CASE) to "vendor/three.min.js",
            Regex("""three\.core\.min\.js""", RegexOption.IGNORE_CASE) to "vendor/three.core.min.js",
            Regex("""anime(?:\.min)?\.js""", RegexOption.IGNORE_CASE) to "vendor/anime.min.js",
            Regex("""lottie(?:\.min)?\.js""", RegexOption.IGNORE_CASE) to "vendor/lottie.min.js",
            Regex("""hyper-shaders\.js""", RegexOption.IGNORE_CASE) to "vendor/hyper-shaders.js",
            Regex("""fonts\.googleapis\.com""", RegexOption.IGNORE_CASE) to "vendor/offline-fonts.css"
        )

        @JvmStatic
        fun isSafeAssetPath(relPath: String): Boolean {
            if (relPath.isBlank() || relPath.contains('\u0000') || relPath.contains('\\')) return false
            val normalized = relPath.trimStart('/')
            if (!normalized.startsWith("vendor/")) return false
            return normalized.split('/').none { it == ".." || it == "." || it.isEmpty() }
        }

        @JvmStatic
        fun matchOfflineVendorAsset(url: String): String? {
            for ((regex, assetPath) in CDN_RULES) {
                if (regex.containsMatchIn(url)) {
                    return assetPath
                }
            }
            return null
        }

        @JvmStatic
        fun guessMimeType(path: String): String {
            val lower = path.lowercase()
            return when {
                lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
                lower.endsWith(".css") -> "text/css"
                lower.endsWith(".html") || lower.endsWith(".htm") -> "text/html"
                lower.endsWith(".json") -> "application/json"
                lower.endsWith(".woff2") -> "font/woff2"
                lower.endsWith(".woff") -> "font/woff"
                lower.endsWith(".ttf") -> "font/ttf"
                lower.endsWith(".otf") -> "font/otf"
                lower.endsWith(".png") -> "image/png"
                lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
                lower.endsWith(".webp") -> "image/webp"
                lower.endsWith(".svg") -> "image/svg+xml"
                lower.endsWith(".mp3") -> "audio/mpeg"
                lower.endsWith(".wav") -> "audio/wav"
                lower.endsWith(".m4a") -> "audio/mp4"
                lower.endsWith(".ogg") -> "audio/ogg"
                lower.endsWith(".mp4") -> "video/mp4"
                else -> "application/octet-stream"
            }
        }
    }

    fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url ?: return null
        val urlStr = url.toString()

        // 1. Virtual composition entry point
        if (url.host == "appassets.androidplatform.net" &&
            (url.path == "/" || url.path == "/index.html")
        ) {
            return WebResourceResponse(
                "text/html",
                "UTF-8",
                ByteArrayInputStream(htmlContent.toByteArray(StandardCharsets.UTF_8))
            )
        }

        // 2. Mounted local media aliases under /media/<alias>
        if (url.host == "appassets.androidplatform.net" && url.path?.startsWith("/media/") == true) {
            val rawAlias = URLDecoder.decode(url.path!!.removePrefix("/media/"), "UTF-8")
            val candidates = listOf("./$rawAlias", rawAlias)
            for (c in candidates) {
                val targetUriStr = mediaAliasUriMap[c]
                if (!targetUriStr.isNullOrBlank()) {
                    return openLocalUriResponse(targetUriStr, rawAlias)
                }
            }
        }

        // 3. Local vendor assets via WebViewAssetLoader
        if (url.host == "appassets.androidplatform.net" && url.path?.startsWith("/vendor/") == true) {
            val relPath = url.path!!.removePrefix("/")
            if (!isSafeAssetPath(relPath)) {
                Log.w("HyperDroidAssets", "Blocked unsafe vendor asset path: $relPath")
                return null
            }
            return openApkAssetResponse(relPath) ?: assetLoader.shouldInterceptRequest(url)
        }

        // 4. Intercept external CDN script/style URLs cleanly offline
        val mappedVendor = matchOfflineVendorAsset(urlStr)
        if (mappedVendor != null) {
            return openApkAssetResponse(mappedVendor)
        }

        return assetLoader.shouldInterceptRequest(url)
    }

    private fun openApkAssetResponse(assetPath: String): WebResourceResponse? {
        if (!isSafeAssetPath(assetPath)) return null
        return try {
            val stream: InputStream = context.assets.open(assetPath)
            val resp = WebResourceResponse(guessMimeType(assetPath), "UTF-8", stream)
            resp.responseHeaders = mapOf("Access-Control-Allow-Origin" to "*")
            resp
        } catch (ex: Exception) {
            Log.w("HyperDroidAssets", "Failed to open APK asset $assetPath: ${ex.message}")
            null
        }
    }

    private fun openLocalUriResponse(uriStr: String, fileHint: String): WebResourceResponse? {
        return try {
            val parsed = Uri.parse(uriStr)
            if (parsed.scheme != "content") {
                Log.w("HyperDroidAssets", "Rejected non-content media URI scheme: ${parsed.scheme}")
                return null
            }
            val stream = context.contentResolver.openInputStream(parsed) ?: return null
            val mime = context.contentResolver.getType(parsed) ?: guessMimeType(fileHint)
            val resp = WebResourceResponse(mime, "UTF-8", stream)
            resp.responseHeaders = mapOf("Access-Control-Allow-Origin" to "*")
            resp
        } catch (ex: Exception) {
            Log.w("HyperDroidAssets", "Failed to open local media URI ($fileHint): ${ex.message}")
            null
        }
    }
}
