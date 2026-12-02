package com.hyperdroid.app.service

import android.util.Log
import org.json.JSONException
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

data class WifiPushPayload(
    val name: String,
    val codeMode: String,
    val singleHtml: String,
    val indexHtml: String,
    val styleCss: String,
    val scriptJs: String,
    val variablesJson: String,
    val durationSec: Double,
    val fps: Int
)

/**
 * Lightweight local HTTP receiver for Wi-Fi / ADB Direct Push from PC Agentic AIs.
 * Authenticated via session X-HyperDroid-Token header and capped at 16 MB per request.
 */
class WifiSyncReceiver(
    private val onProjectPushed: (WifiPushPayload) -> Unit
) {
    private data class AuthAttemptState(
        val failures: Int,
        val blockedUntilMs: Long
    )

    private val running = AtomicBoolean(false)
    private val serverLock = Any()
    @Volatile private var serverSocket: ServerSocket? = null
    private val acceptExecutor = Executors.newSingleThreadExecutor()
    private val clientExecutor = Executors.newFixedThreadPool(2)
    private val authFailures = ConcurrentHashMap<String, AuthAttemptState>()

    @Volatile var port: Int = 8765
        private set
    @Volatile var token: String = generateSessionToken()
        private set
    @Volatile var loopbackMode: Boolean = true
        private set
    @Volatile var lastReceivedName: String? = null
        private set
    @Volatile var lastReceivedAt: Long? = null
        private set

    fun start(listenPort: Int = 8765, loopbackOnly: Boolean = true): List<String> {
        require(listenPort in 1024..65535) { "Port must be between 1024 and 65535" }
        synchronized(serverLock) {
            if (running.get()) return getLocalUrls()
            port = listenPort
            loopbackMode = loopbackOnly
            token = generateSessionToken()
            authFailures.clear()
            val ss = ServerSocket().apply {
                reuseAddress = true
                val bindAddr = if (loopbackOnly) {
                    InetSocketAddress(InetAddress.getByName("127.0.0.1"), listenPort)
                } else {
                    InetSocketAddress(listenPort)
                }
                bind(bindAddr)
            }
            serverSocket = ss
            running.set(true)

            acceptExecutor.execute {
                while (running.get() && !ss.isClosed) {
                    try {
                        val client = ss.accept()
                        clientExecutor.execute { handleClient(client) }
                    } catch (ex: Exception) {
                        if (!running.get()) break
                        Log.w("HyperDroidWifi", "Accept error in WifiSyncReceiver: ${ex.message}")
                    }
                }
            }
            return getLocalUrls()
        }
    }

    fun stop() {
        synchronized(serverLock) {
            running.set(false)
            try {
                serverSocket?.close()
            } catch (ex: Exception) {
                Log.w("HyperDroidWifi", "ServerSocket close warning: ${ex.message}")
            }
            serverSocket = null
        }
    }

    fun shutdown() {
        stop()
        acceptExecutor.shutdownNow()
        clientExecutor.shutdownNow()
    }

    fun isRunning(): Boolean = running.get()

    fun getLocalUrls(): List<String> {
        if (loopbackMode) {
            return listOf("http://127.0.0.1:$port")
        }
        val list = ArrayList<String>()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces.hasMoreElements()) {
                val iface = ifaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        list.add("http://${addr.hostAddress}:$port")
                    }
                }
            }
        } catch (ex: Exception) {
            Log.w("HyperDroidWifi", "Network interface enumeration warning: ${ex.message}")
        }
        if (list.isEmpty()) list.add("http://127.0.0.1:$port")
        return list
    }

    private fun isAllowedHostHeader(hostHeader: String?): Boolean {
        if (hostHeader.isNullOrBlank()) return false
        val raw = hostHeader.trim().lowercase()
        val hostOnly = if (raw.startsWith("[")) {
            raw.substringAfter("[").substringBefore("]")
        } else {
            raw.substringBefore(":")
        }
        if (hostOnly == "127.0.0.1" || hostOnly == "localhost" || hostOnly == "::1") {
            return true
        }
        if (loopbackMode) return false
        return getLocalUrls().any { url ->
            val uHost = url.removePrefix("http://").substringBefore(":")
            uHost.equals(hostOnly, ignoreCase = true)
        }
    }

    private fun handleClient(socket: Socket) {
        socket.use { sock ->
            val deadlineMs = System.currentTimeMillis() + 15_000L
            sock.soTimeout = 10_000
            val inp = BufferedInputStream(sock.getInputStream())
            val out = sock.getOutputStream()

            val headerBytes = ByteArrayOutputStream()
            var prev3 = 0
            var prev2 = 0
            var prev1 = 0
            var headersComplete = false
            while (headerBytes.size() < 16384) {
                val remMs = deadlineMs - System.currentTimeMillis()
                if (remMs <= 0L) return
                sock.soTimeout = minOf(10_000, remMs.toInt())
                val b = inp.read()
                if (b == -1) return
                headerBytes.write(b)
                if (prev3 == '\r'.code && prev2 == '\n'.code && prev1 == '\r'.code && b == '\n'.code) {
                    headersComplete = true
                    break
                }
                prev3 = prev2
                prev2 = prev1
                prev1 = b
            }
            if (!headersComplete) {
                sendJson(out, 431, """{"error":"Request headers too large"}""")
                return
            }

            val headerText = headerBytes.toString(StandardCharsets.UTF_8.name())
            val lines = headerText.split("\r\n")
            if (lines.isEmpty()) return
            val reqLine = lines[0].split(" ")
            if (reqLine.size < 2) {
                sendJson(out, 400, """{"error":"Bad Request"}""")
                return
            }

            val method = reqLine[0].uppercase()
            val path = reqLine[1]
            val headers = HashMap<String, String>()
            for (i in 1 until lines.size) {
                val idx = lines[i].indexOf(':')
                if (idx > 0) {
                    headers[lines[i].substring(0, idx).trim().lowercase()] =
                        lines[i].substring(idx + 1).trim()
                }
            }

            if (headers.containsKey("origin") || (headers.containsKey("host") && !isAllowedHostHeader(headers["host"]))) {
                sendJson(out, 403, """{"error":"Forbidden origin or host"}""")
                return
            }

            if (method == "GET" && path == "/health") {
                sendJson(out, 200, """{"status":"ok","service":"HyperDroid","port":$port}""")
                return
            }

            if (method != "POST" || path != "/push") {
                sendJson(out, 404, """{"error":"Not Found"}""")
                return
            }

            val remoteIp = sock.inetAddress?.hostAddress ?: "unknown"
            val nowMs = System.currentTimeMillis()
            if (authFailures.size > 256) {
                authFailures.entries.removeIf { it.value.blockedUntilMs in 1..nowMs }
            }
            val curState = authFailures[remoteIp]
            if (curState != null && curState.blockedUntilMs > nowMs) {
                sendJson(out, 429, """{"error":"Too many authentication failures. Try again later."}""")
                return
            }

            val reqToken = headers["x-hyperdroid-token"] ?: ""
            val expectedBytes = token.toByteArray(StandardCharsets.UTF_8)
            val providedBytes = reqToken.toByteArray(StandardCharsets.UTF_8)
            if (expectedBytes.isEmpty() || !MessageDigest.isEqual(expectedBytes, providedBytes)) {
                if (authFailures.size >= 512 && !authFailures.containsKey(remoteIp)) {
                    sendJson(out, 429, """{"error":"Too many authentication failures. Try again later."}""")
                    return
                }
                val updated = authFailures.compute(remoteIp) { _, prev ->
                    val activePrev = if (prev != null && prev.blockedUntilMs in 1..nowMs) 0 else (prev?.failures ?: 0)
                    val nextFailures = activePrev + 1
                    val lockedUntil = if (nextFailures >= MAX_AUTH_FAILURES) nowMs + AUTH_LOCKOUT_MS else 0L
                    AuthAttemptState(nextFailures, lockedUntil)
                }
                if (updated != null && updated.blockedUntilMs > nowMs) {
                    sendJson(out, 429, """{"error":"Too many authentication failures. Locked for 60s."}""")
                } else {
                    sendJson(out, 401, """{"error":"Invalid X-HyperDroid-Token"}""")
                }
                return
            }
            authFailures.remove(remoteIp)

            val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
            if (contentLength <= 0 || contentLength > MAX_BODY_BYTES) {
                sendJson(out, 413, """{"error":"Payload too large or missing Content-Length"}""")
                return
            }

            val bodyStream = ByteArrayOutputStream(minOf(contentLength, 64 * 1024))
            val chunk = ByteArray(8192)
            var readTotal = 0
            while (readTotal < contentLength) {
                val remMs = deadlineMs - System.currentTimeMillis()
                if (remMs <= 0L) {
                    sendJson(out, 400, """{"error":"Request body timed out"}""")
                    return
                }
                sock.soTimeout = minOf(10_000, remMs.toInt())
                val toRead = minOf(chunk.size, contentLength - readTotal)
                val n = inp.read(chunk, 0, toRead)
                if (n < 0) break
                bodyStream.write(chunk, 0, n)
                readTotal += n
            }
            if (readTotal != contentLength) {
                sendJson(out, 400, """{"error":"Incomplete request body"}""")
                return
            }
            val body = bodyStream.toByteArray()

            val json = try {
                JSONObject(String(body, StandardCharsets.UTF_8))
            } catch (ex: JSONException) {
                sendJson(out, 400, """{"error":"Invalid JSON payload"}""")
                return
            }

            val singleHtml = json.optString("singleHtml", "")
            val indexHtml = json.optString("indexHtml", "")
            val styleCss = json.optString("styleCss", "")
            val scriptJs = json.optString("scriptJs", "")
            val modeRaw = json.optString("codeMode", if (singleHtml.isNotBlank()) "single-html" else "split-tabs")
            val mode = if (modeRaw == "single-html" || modeRaw == "split-tabs") modeRaw else "single-html"
            val name = json.optString("name", "Wi-Fi Push Project").trim().ifEmpty { "Wi-Fi Push Project" }.take(120)
            val rawDur = json.optDouble("durationSec", 10.0)
            val safeDur = if (rawDur.isFinite() && rawDur >= 0.5) rawDur else 10.0
            val safeFps = json.optInt("fps", 30).coerceIn(1, 60)

            val payload = WifiPushPayload(
                name = name,
                codeMode = mode,
                singleHtml = singleHtml,
                indexHtml = indexHtml,
                styleCss = styleCss,
                scriptJs = scriptJs,
                variablesJson = json.optString("variablesJson", "{}"),
                durationSec = safeDur,
                fps = safeFps
            )
            lastReceivedName = name
            lastReceivedAt = System.currentTimeMillis()
            onProjectPushed(payload)
            sendJson(out, 200, """{"accepted":true,"name":${JSONObject.quote(name)}}""")
        }
    }

    private fun sendJson(out: OutputStream, status: Int, body: String) {
        val bytes = body.toByteArray(StandardCharsets.UTF_8)
        val statusText = when (status) {
            200 -> "OK"
            400 -> "Bad Request"
            401 -> "Unauthorized"
            403 -> "Forbidden"
            404 -> "Not Found"
            413 -> "Payload Too Large"
            429 -> "Too Many Requests"
            431 -> "Request Header Fields Too Large"
            else -> "Error"
        }
        val resp = "HTTP/1.1 $status $statusText\r\n" +
            "Content-Type: application/json\r\n" +
            "Content-Length: ${bytes.size}\r\n" +
            "Connection: close\r\n\r\n"
        out.write(resp.toByteArray(StandardCharsets.US_ASCII))
        out.write(bytes)
        out.flush()
    }

    companion object {
        private const val MAX_BODY_BYTES = 16 * 1024 * 1024
        private const val MAX_AUTH_FAILURES = 5
        private const val AUTH_LOCKOUT_MS = 60_000L

        @JvmStatic
        fun generateSessionToken(): String {
            val rnd = SecureRandom()
            val bytes = ByteArray(16)
            rnd.nextBytes(bytes)
            return bytes.joinToString("") { "%02X".format(it) }
        }
    }
}
