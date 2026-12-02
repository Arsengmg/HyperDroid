package com.hyperdroid.app.render

import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.FileNotFoundException
import java.io.InputStream
import java.nio.charset.StandardCharsets

/**
 * Intercepts external CDN requests (GSAP, Three.js, Anime, Lottie, Google Fonts)
 * and mounted ./media aliases so WebViews render 100% deterministically offline.
 */
class OfflineCdnAssetHandler(
    private val context: Context,
    htmlContent: String,
    private val mediaAliasUriMap: Map<String, String>
) {
    private val preparedHtml: String = prepareOfflineHtml(htmlContent)

    companion object {
        private const val APP_ORIGIN = "https://appassets.androidplatform.net"
        private const val VENDOR_BASE_URL = "$APP_ORIGIN/vendor/"

        private val CDN_RULES: List<Pair<Regex, String>> = listOf(
            Regex("""(?:^|/)TextPlugin(?:\.min)?\.m?js(?:[?#]|$)""", RegexOption.IGNORE_CASE) to "vendor/TextPlugin.min.js",
            Regex("""(?:^|/)MotionPathPlugin(?:\.min)?\.m?js(?:[?#]|$)""", RegexOption.IGNORE_CASE) to "vendor/MotionPathPlugin.min.js",
            Regex(
                """(?:^|/)gsap(?:\.(?:min|umd|esm))?\.m?js(?:[?#]|$)|^https?://(?:unpkg\.com|cdn\.jsdelivr\.net/npm|esm\.sh|cdn\.skypack\.dev)/gsap(?:@[^/?#]+)?(?:/(?:\+esm|(?:dist/)?gsap(?:\.(?:min|umd|esm))?\.m?js)?)?(?:[?#]|$)""",
                RegexOption.IGNORE_CASE
            ) to "vendor/gsap.min.js",
            Regex(
                """^(?!.*/examples/jsm?/)(?:(?:.*/)?three(?:\.(?:module|core|umd|global|browser))?(?:\.min)?\.(?:m?js|cjs)(?:[?#].*)?$|https?://(?:unpkg\.com|cdn\.jsdelivr\.net/npm|esm\.sh|cdn\.skypack\.dev)/three(?:@[^/?#]+)?(?:/(?:\+esm|build/three[^/?#]*)?)?(?:[?#].*)?$|https?://cdnjs\.cloudflare\.com/ajax/libs/three\.js/[^/?#]+/three(?:\.(?:module|core|umd|global|browser))?(?:\.min)?\.(?:m?js|cjs)(?:[?#].*)?$)""",
                RegexOption.IGNORE_CASE
            ) to "vendor/three.min.js",
            Regex("""(?:^|/)anime(?:\.min)?\.m?js(?:[?#]|$)|^https?://(?:unpkg\.com|cdn\.jsdelivr\.net/npm|esm\.sh|cdn\.skypack\.dev)/animejs(?:@[^/?#]+)?(?:/[^?#]*)?(?:[?#]|$)""", RegexOption.IGNORE_CASE) to "vendor/anime.min.js",
            Regex("""(?:^|/)lottie(?:\.min)?\.m?js(?:[?#]|$)""", RegexOption.IGNORE_CASE) to "vendor/lottie.min.js",
            Regex("""(?:^|/)hyper-shaders\.js(?:[?#]|$)""", RegexOption.IGNORE_CASE) to "vendor/hyper-shaders.js",
            Regex("""fonts\.googleapis\.com""", RegexOption.IGNORE_CASE) to "vendor/offline-fonts.css"
        )

        private val SCRIPT_SRC_TAG_RE = Regex(
            """<script\b([^>]*?)\bsrc\s*=\s*(["'])([^"']+)\2([^>]*)>""",
            RegexOption.IGNORE_CASE
        )
        private val INTEGRITY_ATTR_RE = Regex("""\s*\bintegrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)""", RegexOption.IGNORE_CASE)
        private val CROSSORIGIN_ATTR_RE = Regex("""\s*\bcrossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?""", RegexOption.IGNORE_CASE)
        private val DEFER_ATTR_RE = Regex("""\s*\bdefer\b(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?""", RegexOption.IGNORE_CASE)
        private val ASYNC_ATTR_RE = Regex("""\s*\basync\b(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?""", RegexOption.IGNORE_CASE)
        private val MODULE_TYPE_ATTR_RE = Regex("""\s*\btype\s*=\s*(?:"module"|'module'|module\b)""", RegexOption.IGNORE_CASE)
        private val HTML_COMMENT_RE = Regex("""<!--[\s\S]*?-->""")
        private val HEAD_OPEN_TAG_RE = Regex("""<head(?=[\s>])([^>]*)>""", RegexOption.IGNORE_CASE)
        private val HTML_OPEN_TAG_RE = Regex("""<html(?=[\s>])([^>]*)>""", RegexOption.IGNORE_CASE)
        private val THREE_SCRIPT_PRESENT_RE = Regex("""<script\b[^>]*\bsrc\s*=\s*["'][^"']*three\.min\.js(?:[?#][^"']*)?["']""", RegexOption.IGNORE_CASE)
        private val GSAP_SCRIPT_PRESENT_RE = Regex("""<script\b[^>]*\bsrc\s*=\s*["'][^"']*gsap\.min\.js(?:[?#][^"']*)?["']""", RegexOption.IGNORE_CASE)
        private val THREE_USAGE_RE = Regex("""\bTHREE\b""")
        private val GSAP_USAGE_RE = Regex("""\bgsap\b""", RegexOption.IGNORE_CASE)

        private const val WEBGL_PRESERVE_SHIM_SCRIPT =
            """<script data-hyperdroid-webgl-shim>(function(){if(typeof HTMLCanvasElement==='undefined')return;var p=HTMLCanvasElement.prototype;var o=p.getContext;if(typeof o!=='function')return;p.getContext=function(t,a){if(t==='webgl'||t==='webgl2'||t==='experimental-webgl'){a=Object.assign({alpha:true},a||{}, {preserveDrawingBuffer:true});}return o.call(this,t,a);};})();</script>"""

        @JvmStatic
        fun prepareOfflineHtml(rawHtml: String): String {
            var html = SCRIPT_SRC_TAG_RE.replace(rawHtml) { m ->
                val before = m.groupValues[1]
                val srcVal = m.groupValues[3]
                val after = m.groupValues[4]
                val mappedAsset = matchOfflineVendorAsset(srcVal)
                if (mappedAsset == null || !mappedAsset.endsWith(".js")) {
                    m.value
                } else {
                    val fileName = mappedAsset.removePrefix("vendor/")
                    var attrs = "$before $after"
                    attrs = INTEGRITY_ATTR_RE.replace(attrs, "")
                    attrs = CROSSORIGIN_ATTR_RE.replace(attrs, "")
                    attrs = DEFER_ATTR_RE.replace(attrs, "")
                    attrs = ASYNC_ATTR_RE.replace(attrs, "")
                    attrs = MODULE_TYPE_ATTR_RE.replace(attrs, "")
                    val cleanAttrs = attrs.replace(Regex("""\s+"""), " ").trim()
                    if (cleanAttrs.isNotEmpty()) {
                        """<script $cleanAttrs src="$VENDOR_BASE_URL$fileName">"""
                    } else {
                        """<script src="$VENDOR_BASE_URL$fileName">"""
                    }
                }
            }

            val headInject = StringBuilder()
            val hasSandbox = html.contains("data-hyperdroid-sandbox")
            val hasWebglShim = html.contains("data-hyperdroid-webgl-shim")
            if (!hasSandbox && !hasWebglShim) {
                headInject.append(WEBGL_PRESERVE_SHIM_SCRIPT).append('\n')
            }
            if (THREE_USAGE_RE.containsMatchIn(html) && !THREE_SCRIPT_PRESENT_RE.containsMatchIn(html)) {
                headInject.append("""<script data-hyperdroid-vendor="three" src="${VENDOR_BASE_URL}three.min.js"></script>""").append('\n')
            }
            if (GSAP_USAGE_RE.containsMatchIn(html) && !GSAP_SCRIPT_PRESENT_RE.containsMatchIn(html)) {
                headInject.append("""<script data-hyperdroid-vendor="gsap" src="${VENDOR_BASE_URL}gsap.min.js"></script>""").append('\n')
            }

            if (headInject.isEmpty()) return html

            val injection = headInject.toString().trimEnd()
            val sandboxAnchor = "</script>"
            val sandboxIdx = html.indexOf("data-hyperdroid-sandbox")
            if (sandboxIdx != -1) {
                val closeIdx = html.indexOf(sandboxAnchor, sandboxIdx)
                if (closeIdx != -1) {
                    val insertPos = closeIdx + sandboxAnchor.length
                    return html.substring(0, insertPos) + "\n" + injection + html.substring(insertPos)
                }
            }

            val headMatch = findFirstTagOutsideComments(html, HEAD_OPEN_TAG_RE)
            if (headMatch != null) {
                val insertPos = headMatch.range.last + 1
                return html.substring(0, insertPos) + "\n" + injection + html.substring(insertPos)
            }
            val htmlMatch = findFirstTagOutsideComments(html, HTML_OPEN_TAG_RE)
            if (htmlMatch != null) {
                val insertPos = htmlMatch.range.last + 1
                return html.substring(0, insertPos) + "\n<head>\n" + injection + "\n</head>" + html.substring(insertPos)
            }
            return "<!doctype html><html><head>\n$injection\n</head><body>$html</body></html>"
        }

        private fun findFirstTagOutsideComments(html: String, tagRegex: Regex): MatchResult? {
            val commentRanges = HTML_COMMENT_RE.findAll(html).map { it.range }.toList()
            for (m in tagRegex.findAll(html)) {
                val pos = m.range.first
                if (commentRanges.none { pos in it }) {
                    return m
                }
            }
            return null
        }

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

    private fun forbiddenResponse(): WebResourceResponse = WebResourceResponse(
        "text/plain",
        "UTF-8",
        403,
        "Forbidden",
        emptyMap(),
        ByteArrayInputStream(ByteArray(0))
    )

    fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url ?: return forbiddenResponse()
        val urlStr = url.toString()

        // 1. Virtual composition entry point
        if (url.host == "appassets.androidplatform.net" &&
            (url.path == "/" || url.path == "/index.html")
        ) {
            return WebResourceResponse(
                "text/html",
                "UTF-8",
                ByteArrayInputStream(preparedHtml.toByteArray(StandardCharsets.UTF_8))
            )
        }

        // 2. Mounted local media aliases under /media/<alias>
        if (url.host == "appassets.androidplatform.net" && url.path?.startsWith("/media/") == true) {
            val rawAlias = url.path!!.removePrefix("/media/")
            val candidates = listOf("./$rawAlias", rawAlias)
            for (c in candidates) {
                val targetUriStr = mediaAliasUriMap[c]
                if (!targetUriStr.isNullOrBlank()) {
                    return openLocalUriResponse(targetUriStr, rawAlias) ?: forbiddenResponse()
                }
            }
            return forbiddenResponse()
        }

        // 3. Local vendor assets loaded strictly from APK assets
        if (url.host == "appassets.androidplatform.net" && url.path?.startsWith("/vendor/") == true) {
            val relPath = url.path!!.removePrefix("/")
            if (!isSafeAssetPath(relPath)) {
                Log.w("HyperDroidAssets", "Blocked unsafe vendor asset path: $relPath")
                return forbiddenResponse()
            }
            return openApkAssetResponse(relPath) ?: forbiddenResponse()
        }

        // 4. Intercept external CDN script/style URLs cleanly offline
        val mappedVendor = matchOfflineVendorAsset(urlStr)
        if (mappedVendor != null) {
            return openApkAssetResponse(mappedVendor) ?: forbiddenResponse()
        }

        return forbiddenResponse()
    }

    private fun openApkAssetResponse(assetPath: String): WebResourceResponse? {
        if (!isSafeAssetPath(assetPath)) return null
        return try {
            val stream: InputStream = try {
                context.assets.open(assetPath)
            } catch (notFound: FileNotFoundException) {
                Log.w("HyperDroidAssets", "Primary APK asset missing ($assetPath), trying public/$assetPath: ${notFound.message}")
                context.assets.open("public/$assetPath")
            }
            val resp = WebResourceResponse(guessMimeType(assetPath), "UTF-8", stream)
            resp.responseHeaders = mapOf("Access-Control-Allow-Origin" to APP_ORIGIN)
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
            if (parsed.authority.equals("${context.packageName}.fileprovider", ignoreCase = true)) {
                Log.w("HyperDroidAssets", "Rejected internal FileProvider URI in composition media: $uriStr")
                return null
            }
            val stream = context.contentResolver.openInputStream(parsed) ?: return null
            val mime = context.contentResolver.getType(parsed) ?: guessMimeType(fileHint)
            val resp = WebResourceResponse(mime, "UTF-8", stream)
            resp.responseHeaders = mapOf("Access-Control-Allow-Origin" to APP_ORIGIN)
            resp
        } catch (ex: Exception) {
            Log.w("HyperDroidAssets", "Failed to open local media URI ($fileHint): ${ex.message}")
            null
        }
    }
}
