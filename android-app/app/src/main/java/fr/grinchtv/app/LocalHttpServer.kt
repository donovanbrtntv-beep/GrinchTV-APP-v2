package fr.grinchtv.app

import android.content.Context
import android.util.Xml
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.xmlpull.v1.XmlPullParser
import java.io.BufferedInputStream
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.net.URLEncoder
import java.text.Normalizer
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.GZIPInputStream

@Serializable
private data class EpgProgram(
    val channelId: String,
    val title: String,
    val description: String,
    val category: String,
    val icon: String? = null,
    val start: Long,
    val stop: Long
)

@Serializable
private data class EpgGuide(
    val updatedAt: Long,
    val byChannelId: Map<String, List<EpgProgram>>,
    val channelNameToId: Map<String, String>,
    val iconByChannelId: Map<String, String>
)

class LocalHttpServer(
    private val context: Context,
    private val updater: AppUpdater
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .callTimeout(30, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val epgClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .callTimeout(120, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private data class CacheEntry(
        val expiresAtMs: Long,
        val status: Int,
        val contentType: String,
        val data: ByteArray
    )

    private val responseCache = ConcurrentHashMap<String, CacheEntry>()
    private val epgLock = Any()
    private val epgCacheFile = File(context.cacheDir, "epg_cache.json")
    @Volatile
    private var cachedEpg: Pair<Long, ByteArray>? = null

    private val discordDupCache = ConcurrentHashMap<String, Long>()
    private val discordReqTimestamps = ArrayList<Long>()
    private val discordRateLock = Any()

    private val serverSocket: ServerSocket = bindPreferredSocket()
    val port: Int = serverSocket.localPort
    val baseUrl: String = "http://127.0.0.1:$port"

    private val running = AtomicBoolean(true)
    private val executor: ExecutorService = Executors.newCachedThreadPool()

    init {
        executor.execute {
            while (running.get() && !serverSocket.isClosed) {
                try {
                    val socket = serverSocket.accept()
                    executor.execute { handleConnection(socket) }
                } catch (_: IOException) {
                    if (!running.get()) break
                }
            }
        }
    }

    fun stop() {
        running.set(false)
        runCatching { serverSocket.close() }
        executor.shutdownNow()
    }

    private fun bindPreferredSocket(): ServerSocket {
        val loopback = InetAddress.getByName("127.0.0.1")
        for (p in 17842..17855) {
            try {
                return ServerSocket().apply {
                    reuseAddress = true
                    bind(java.net.InetSocketAddress(loopback, p), 64)
                }
            } catch (_: IOException) {
                // try next port
            }
        }
        return ServerSocket(0, 64, loopback)
    }

    private data class HttpRequest(
        val method: String,
        val rawTarget: String,
        val headers: Map<String, String>,
        val body: ByteArray
    )

    private fun readHttpRequest(input: BufferedInputStream): HttpRequest? {
        val headerBuf = ByteArrayOutputStream()
        var state = 0
        var total = 0
        while (total < 32 * 1024) {
            val b = input.read()
            if (b == -1) return null
            headerBuf.write(b)
            total++
            state = when (state) {
                0 -> if (b == '\r'.code) 1 else 0
                1 -> if (b == '\n'.code) 2 else if (b == '\r'.code) 1 else 0
                2 -> if (b == '\r'.code) 3 else 0
                3 -> if (b == '\n'.code) 4 else if (b == '\r'.code) 1 else 0
                else -> 0
            }
            if (state == 4) break
        }
        if (state != 4) return null

        val headerStr = headerBuf.toString(Charsets.ISO_8859_1.name())
        val lines = headerStr.split("\r\n")
        val requestLine = lines.firstOrNull()?.trim().orEmpty()
        val parts = requestLine.split(' ')
        if (parts.size < 2) return null
        val method = parts[0].uppercase(Locale.US)
        val rawTarget = parts[1]

        val headers = HashMap<String, String>()
        for (i in 1 until lines.size) {
            val line = lines[i]
            if (line.isEmpty()) break
            val colon = line.indexOf(':')
            if (colon > 0) {
                val k = line.substring(0, colon).trim().lowercase(Locale.US)
                val v = line.substring(colon + 1).trim()
                headers[k] = v
            }
        }

        val contentLen = headers["content-length"]?.toIntOrNull()?.coerceIn(0, 64 * 1024) ?: 0
        val body = ByteArray(contentLen)
        var readTotal = 0
        while (readTotal < contentLen) {
            val n = input.read(body, readTotal, contentLen - readTotal)
            if (n <= 0) break
            readTotal += n
        }
        val finalBody = if (readTotal == contentLen) body else body.copyOf(readTotal)
        return HttpRequest(method, rawTarget, headers, finalBody)
    }

    private fun handleConnection(socket: Socket) {
        socket.use { sock ->
            runCatching { sock.soTimeout = 30_000 }
            val input = BufferedInputStream(sock.getInputStream(), 16 * 1024)
            val output = sock.getOutputStream()
            val req = readHttpRequest(input) ?: return
            val url = "http://127.0.0.1:$port${if (req.rawTarget.startsWith("/")) req.rawTarget else "/${req.rawTarget}"}"
                .toHttpUrlOrNull()
            if (url == null) {
                sendJsonError(output, 400, "Requête invalide")
                return
            }

            if (req.method == "OPTIONS") {
                sendBytes(output, 204, "text/plain; charset=utf-8", "no-store", ByteArray(0), cors = true)
                return
            }

            val path = url.encodedPath
            when {
                path.startsWith("/api/tmdb/") -> handleTmdb(output, url)
                path == "/api/epg/guide" -> handleEpg(output)
                path == "/api/iptv/fetch" -> handleIptvFetch(output, url)
                path == "/api/iptv/stream" -> handleIptvStream(output, url, req.headers)
                path == "/api/heiwa/availability" -> handleHeiwaAvailability(output, url)
                path == "/api/moviez/availability" -> handleMoviezAvailability(output, url)
                path == "/api/nyxora/availability" -> handleNyxoraAvailability(output, url)
                path == "/api/blinkflux/player" -> handleBlinkFluxPlayer(output, url)
                path == "/api/moviez/player" -> handleMoviezPlayer(output, url)
                path == "/api/nyxora/player" -> handleNyxoraPlayer(output, url)
                path == "/api/moviez/stream" || path == "/api/v2/stream" -> handleMoviezStream(output, req)
                path == "/api/discord/status" -> handleDiscordStatus(output)
                path == "/api/discord/request" -> handleDiscordRequest(output, req)
                path == "/api/app/update-status" -> {
                    sendBytes(output, 200, "application/json; charset=utf-8", "no-store", updater.snapshotJsonBytes())
                }
                path == "/api/app/check-update" -> {
                    if (req.method == "POST") updater.startCheck()
                    sendBytes(output, 200, "application/json; charset=utf-8", "no-store", updater.snapshotJsonBytes())
                }
                path == "/api/app/dismiss-release-notes" -> {
                    if (req.method == "POST") updater.dismissReleaseNotes()
                    sendBytes(output, 200, "application/json; charset=utf-8", "no-store", updater.snapshotJsonBytes())
                }
                path == "/api/health" -> {
                    val configured = BuildConfig.TMDB_API_KEY.trim().isNotEmpty()
                    val body = """{"status":"ok","ok":true,"tmdbConfigured":$configured}""".toByteArray(Charsets.UTF_8)
                    sendBytes(output, 200, "application/json; charset=utf-8", "no-store", body)
                }
                path.startsWith("/api/") -> sendJsonError(output, 404, "Endpoint introuvable")
                else -> handleStaticAsset(output, path)
            }
        }
    }

    private fun statusReason(code: Int): String = when (code) {
        200 -> "OK"
        204 -> "No Content"
        206 -> "Partial Content"
        400 -> "Bad Request"
        403 -> "Forbidden"
        404 -> "Not Found"
        405 -> "Method Not Allowed"
        409 -> "Conflict"
        429 -> "Too Many Requests"
        502 -> "Bad Gateway"
        503 -> "Service Unavailable"
        else -> "OK"
    }

    private fun sendJsonError(output: OutputStream, status: Int, message: String) {
        val bytes = buildJsonObject { put("error", message) }.toString().toByteArray(Charsets.UTF_8)
        sendBytes(output, status, "application/json; charset=utf-8", "no-store", bytes)
    }

    private fun sendBytes(
        output: OutputStream,
        status: Int,
        contentType: String,
        cacheControl: String?,
        bytes: ByteArray,
        extraHeaders: Map<String, String> = emptyMap(),
        cors: Boolean = false
    ) {
        val sb = StringBuilder()
        sb.append("HTTP/1.1 ").append(status).append(' ').append(statusReason(status)).append("\r\n")
        sb.append("Content-Type: ").append(contentType).append("\r\n")
        sb.append("Content-Length: ").append(bytes.size).append("\r\n")
        if (!cacheControl.isNullOrEmpty()) {
            sb.append("Cache-Control: ").append(cacheControl).append("\r\n")
        }
        if (cors) {
            sb.append("Access-Control-Allow-Origin: *\r\n")
            sb.append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n")
            sb.append("Access-Control-Allow-Headers: Content-Type, Range\r\n")
        }
        for ((k, v) in extraHeaders) {
            sb.append(k).append(": ").append(v).append("\r\n")
        }
        sb.append("Connection: close\r\n\r\n")
        runCatching {
            output.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
            if (bytes.isNotEmpty()) {
                output.write(bytes)
            }
            output.flush()
        }
    }

    private fun mimeForPath(path: String): String {
        val lower = path.lowercase(Locale.US)
        return when {
            lower.endsWith(".html") -> "text/html; charset=utf-8"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "text/javascript; charset=utf-8"
            lower.endsWith(".css") -> "text/css; charset=utf-8"
            lower.endsWith(".json") -> "application/json; charset=utf-8"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".woff2") -> "font/woff2"
            lower.endsWith(".ico") -> "image/x-icon"
            lower.endsWith(".mp3") -> "audio/mpeg"
            lower.endsWith(".wav") -> "audio/wav"
            else -> "application/octet-stream"
        }
    }

    private fun handleStaticAsset(output: OutputStream, rawPath: String) {
        val decoded = runCatching { URLDecoder.decode(rawPath, "UTF-8") }.getOrDefault(rawPath)
        val trimmed = decoded.trimStart('/')
        if (trimmed.contains("..")) {
            sendJsonError(output, 400, "Chemin invalide")
            return
        }
        val candidate = if (trimmed.isEmpty()) "index.html" else trimmed

        val assets = context.assets
        var chosen = candidate
        var bytes: ByteArray? = runCatching {
            assets.open("dist/$candidate").use { it.readBytes() }
        }.getOrNull()

        if (bytes == null) {
            chosen = "index.html"
            bytes = runCatching {
                assets.open("dist/index.html").use { it.readBytes() }
            }.getOrNull()
        }

        if (bytes == null) {
            sendJsonError(output, 404, "Assets Web introuvables")
            return
        }

        val cc = if (chosen.startsWith("assets/")) {
            "public, max-age=31536000, immutable"
        } else {
            "no-store"
        }
        sendBytes(output, 200, mimeForPath(chosen), cc, bytes)
    }

    // ==================== SSRF SAFETY ====================

    private fun isPrivateOrReservedIp(addr: InetAddress): Boolean {
        if (addr.isAnyLocalAddress ||
            addr.isLoopbackAddress ||
            addr.isLinkLocalAddress ||
            addr.isSiteLocalAddress ||
            addr.isMulticastAddress
        ) {
            return true
        }
        val b = addr.address
        if (addr is Inet4Address && b.size == 4) {
            val a0 = b[0].toInt() and 0xFF
            val a1 = b[1].toInt() and 0xFF
            if (a0 == 0 || a0 == 10 || a0 == 127) return true
            if (a0 == 169 && a1 == 254) return true
            if (a0 == 172 && a1 in 16..31) return true
            if (a0 == 192 && a1 == 168) return true
            if (a0 == 100 && a1 in 64..127) return true
            if (a0 >= 224) return true
        }
        if (addr is Inet6Address && b.size == 16) {
            val firstByte = b[0].toInt() and 0xFF
            if ((firstByte and 0xFE) == 0xFC) return true // fc00::/7 ULA
            if (firstByte == 0xFE && (b[1].toInt() and 0xC0) == 0x80) return true // fe80::/10
        }
        return false
    }

    private fun assertSafeExternalUrl(rawUrl: String): HttpUrl {
        val parsed = rawUrl.trim().toHttpUrlOrNull()
            ?: throw IllegalArgumentException("URL invalide")
        if (parsed.scheme != "http" && parsed.scheme != "https") {
            throw IllegalArgumentException("Protocole non autorisé (http/https uniquement)")
        }
        val host = parsed.host.lowercase(Locale.US).removeSurrounding("[", "]")
        if (host.isEmpty() || host == "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
            throw IllegalArgumentException("Hôte local interdit")
        }
        val addrs = runCatching { InetAddress.getAllByName(host) }.getOrNull()
        if (addrs == null || addrs.isEmpty()) {
            throw IllegalArgumentException("Hôte introuvable")
        }
        for (addr in addrs) {
            if (isPrivateOrReservedIp(addr)) {
                throw IllegalArgumentException("Adresse IP privée interdite")
            }
        }
        return parsed
    }

    private fun safeFetch(
        rawUrl: String,
        headers: Map<String, String> = emptyMap(),
        timeoutMs: Long = 15_000L,
        useEpgClient: Boolean = false
    ): Pair<HttpUrl, okhttp3.Response> {
        val baseClient = if (useEpgClient) epgClient else client
        val customClient = baseClient.newBuilder()
            .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .callTimeout(timeoutMs + 5_000L, TimeUnit.MILLISECONDS)
            .build()

        var current = assertSafeExternalUrl(rawUrl)
        for (hop in 0..5) {
            val builder = Request.Builder()
                .url(current)
                .header("User-Agent", "GrinchTV/1.0 (Media Player)")
                .header("Accept", "*/*")
            for ((k, v) in headers) {
                builder.header(k, v)
            }
            val resp = customClient.newCall(builder.get().build()).execute()
            if (resp.code in 300..399) {
                val loc = resp.header("Location")
                resp.close()
                if (loc.isNullOrBlank()) {
                    throw IOException("Redirection vide")
                }
                val resolved = current.resolve(loc)
                    ?: throw IOException("Redirection invalide")
                current = assertSafeExternalUrl(resolved.toString())
                continue
            }
            return Pair(current, resp)
        }
        throw IOException("Trop de redirections")
    }

    private fun readBounded(stream: InputStream, maxBytes: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        var total = 0
        while (true) {
            val n = stream.read(buf)
            if (n <= 0) break
            total += n
            if (total > maxBytes) {
                throw IOException("Réponse trop volumineuse")
            }
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    private fun putCache(key: String, status: Int, ct: String, data: ByteArray, ttlMs: Long, maxSize: Int = 400) {
        if (responseCache.size >= maxSize) {
            responseCache.clear()
        }
        responseCache[key] = CacheEntry(System.currentTimeMillis() + ttlMs, status, ct, data)
    }

    // ==================== TMDB PROXY ====================

    private val allowedTmdbPath = Regex("^[a-zA-Z0-9/_-]+$")

    private fun handleTmdb(output: OutputStream, reqUrl: HttpUrl) {
        val apiKey = BuildConfig.TMDB_API_KEY.trim()
        if (apiKey.isEmpty()) {
            sendJsonError(output, 503, "Clé TMDB_API_KEY non configurée sur l'application.")
            return
        }

        val endpoint = reqUrl.encodedPath.removePrefix("/api/tmdb/").trim('/')
        if (endpoint.isEmpty() || !allowedTmdbPath.matches(endpoint) || endpoint.contains("..")) {
            sendJsonError(output, 400, "Endpoint TMDB invalide.")
            return
        }

        val targetBuilder = "https://api.themoviedb.org/3/$endpoint".toHttpUrlOrNull()?.newBuilder()
        if (targetBuilder == null) {
            sendJsonError(output, 400, "Endpoint TMDB invalide.")
            return
        }

        targetBuilder.addQueryParameter("api_key", apiKey)
        var hasLanguage = false
        for (i in 0 until reqUrl.querySize) {
            val k = reqUrl.queryParameterName(i)
            val v = reqUrl.queryParameterValue(i) ?: continue
            if (k == "api_key") continue
            if (k == "language") hasLanguage = true
            targetBuilder.addQueryParameter(k, v)
        }
        if (!hasLanguage) {
            targetBuilder.addQueryParameter("language", "fr-FR")
        }

        val cacheKey = "tmdb:" + endpoint + "?" + reqUrl.encodedQuery.orEmpty()
        val hit = responseCache[cacheKey]
        if (hit != null && hit.expiresAtMs > System.currentTimeMillis()) {
            sendBytes(output, hit.status, hit.contentType, "public, max-age=300", hit.data)
            return
        }

        try {
            val request = Request.Builder()
                .url(targetBuilder.build())
                .header("User-Agent", "GrinchTV/1.0")
                .header("Accept", "application/json")
                .get()
                .build()
            client.newCall(request).execute().use { resp ->
                val ct = resp.header("Content-Type") ?: "application/json; charset=utf-8"
                val bodyBytes = resp.body?.byteStream()?.let { readBounded(it, 4 * 1024 * 1024) } ?: ByteArray(0)
                if (resp.isSuccessful) {
                    putCache(cacheKey, resp.code, ct, bodyBytes, 10 * 60_000L, 400)
                }
                sendBytes(output, resp.code, ct, "public, max-age=300", bodyBytes)
            }
        } catch (e: Exception) {
            sendJsonError(output, 502, e.message ?: "Erreur TMDB")
        }
    }

    // ==================== HEIWA & MOVIEZ AVAILABILITY ====================

    private val heiwaCamRe = Regex("^(cam|hdcam|ts|hdts|telesync|telecine|tc|scr|dvdscr|r5|workprint|cinema)$", RegexOption.IGNORE_CASE)

    private fun handleHeiwaAvailability(output: OutputStream, reqUrl: HttpUrl) {
        val type = reqUrl.queryParameter("type")?.trim().orEmpty()
        val id = reqUrl.queryParameter("id")?.trim().orEmpty()
        val forceRefresh = reqUrl.queryParameter("refresh") == "1"
        val baseRaw = reqUrl.queryParameter("base")?.trim()?.takeIf { it.isNotEmpty() } ?: "https://heiwastream.fr"

        if ((type != "movie" && type != "tv") || !id.all { it.isDigit() } || id.isEmpty()) {
            sendBytes(output, 400, "application/json; charset=utf-8", "no-store", """{"available":false}""".toByteArray())
            return
        }

        try {
            val safeBase = assertSafeExternalUrl(baseRaw)
            val origin = "${safeBase.scheme}://${safeBase.host}" +
                if ((safeBase.scheme == "http" && safeBase.port != 80) || (safeBase.scheme == "https" && safeBase.port != 443)) ":${safeBase.port}" else ""
            val cacheKey = "heiwa:$origin:$type:$id"
            if (!forceRefresh) {
                val hit = responseCache[cacheKey]
                if (hit != null && hit.expiresAtMs > System.currentTimeMillis()) {
                    sendBytes(output, 200, hit.contentType, "no-store", hit.data)
                    return
                }
            }

            val reqHeaders = mapOf(
                "Accept" to "application/json",
                "X-Requested-With" to "heiwa-web",
                "User-Agent" to "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            )

            var available = false
            var hauteQualite: Boolean? = null
            var qualityStatus: String? = null
            val hdLangs = LinkedHashSet<String>()
            val camLangs = LinkedHashSet<String>()

            runCatching {
                val (_, resp) = safeFetch("$origin/api/v1/media/$type/$id", reqHeaders, 8_000L)
                resp.use { r ->
                    if (r.isSuccessful) {
                        val txt = r.body?.byteStream()?.let { readBounded(it, 512 * 1024) }?.toString(Charsets.UTF_8).orEmpty()
                        val obj = json.parseToJsonElement(txt).jsonObject
                        available = obj["hasLinks"]?.jsonPrimitive?.booleanOrNull == true
                        hauteQualite = obj["hauteQualite"]?.jsonPrimitive?.booleanOrNull
                    }
                }
            }

            if (available && type == "movie") {
                qualityStatus = if (hauteQualite == true) "hd" else "unknown"
                runCatching {
                    val (_, linksResp) = safeFetch("$origin/api/v1/media/movie/$id/links", reqHeaders, 6_000L)
                    linksResp.use { lr ->
                        if (lr.isSuccessful) {
                            val txt = lr.body?.byteStream()?.let { readBounded(it, 512 * 1024) }?.toString(Charsets.UTF_8).orEmpty()
                            val linksObj = json.parseToJsonElement(txt).jsonObject
                            val links = linksObj["links"]?.jsonArray ?: JsonArray(emptyList())
                            if (links.isNotEmpty()) {
                                var hasHd = false
                                var hasCam = false
                                for (item in links) {
                                    val linkObj = item.jsonObject
                                    val q = linkObj["quality"]?.jsonPrimitive?.content?.trim().orEmpty()
                                    val isCam = heiwaCamRe.matches(q)
                                    val langs = ArrayList<String>()
                                    val arr = linkObj["languages"] as? JsonArray
                                    if (arr != null && arr.isNotEmpty()) {
                                        for (el in arr) {
                                            val s = (el as? JsonPrimitive)?.content?.trim()?.uppercase(Locale.US)
                                            if (!s.isNullOrEmpty()) langs.add(s)
                                        }
                                    } else {
                                        val s = (linkObj["language"] as? JsonPrimitive)?.content?.trim()?.uppercase(Locale.US)
                                        if (!s.isNullOrEmpty()) langs.add(s)
                                    }
                                    if (isCam) {
                                        hasCam = true
                                        camLangs.addAll(langs)
                                    } else {
                                        hasHd = true
                                        hdLangs.addAll(langs)
                                    }
                                }
                                qualityStatus = when {
                                    hasHd && !hasCam -> "hd"
                                    hasHd && hasCam -> "mixed"
                                    hasCam && !hasHd -> "cam"
                                    else -> qualityStatus
                                }
                            }
                        }
                    }
                }
            }

            val payload = buildJsonObject {
                put("available", available)
                if (hauteQualite != null) put("hauteQualite", hauteQualite!!)
                if (qualityStatus != null) {
                    put("qualityStatus", qualityStatus!!)
                    putJsonArray("hdLanguages") { hdLangs.forEach { add(JsonPrimitive(it)) } }
                    putJsonArray("camLanguages") { camLangs.forEach { add(JsonPrimitive(it)) } }
                }
            }.toString().toByteArray(Charsets.UTF_8)

            val ttl = if (available) 15 * 60_000L else 90_000L
            putCache(cacheKey, 200, "application/json; charset=utf-8", payload, ttl, 500)
            sendBytes(output, 200, "application/json; charset=utf-8", if (available) "public, max-age=300" else "no-store", payload)
        } catch (_: Exception) {
            sendBytes(output, 200, "application/json; charset=utf-8", "no-store", """{"available":false}""".toByteArray())
        }
    }

    private fun handleMoviezAvailability(output: OutputStream, reqUrl: HttpUrl) {
        val type = reqUrl.queryParameter("type")?.trim().orEmpty()
        val id = reqUrl.queryParameter("id")?.trim().orEmpty()
        val season = reqUrl.queryParameter("season")?.trim()?.takeIf { it.isNotEmpty() && it.all(Char::isDigit) } ?: "1"
        val episode = reqUrl.queryParameter("episode")?.trim()?.takeIf { it.isNotEmpty() && it.all(Char::isDigit) } ?: "1"
        val forceRefresh = reqUrl.queryParameter("refresh") == "1"
        val baseRaw = reqUrl.queryParameter("base")?.trim()?.takeIf { it.isNotEmpty() } ?: "https://api.moviez.ac"

        if ((type != "movie" && type != "tv") || !id.all(Char::isDigit) || id.isEmpty()) {
            sendBytes(output, 400, "application/json; charset=utf-8", "no-store", """{"available":false}""".toByteArray())
            return
        }

        try {
            val safeBase = assertSafeExternalUrl(baseRaw)
            val origin = "${safeBase.scheme}://${safeBase.host}" +
                if ((safeBase.scheme == "http" && safeBase.port != 80) || (safeBase.scheme == "https" && safeBase.port != 443)) ":${safeBase.port}" else ""
            val cacheKey = "moviez:$origin:$type:$id:${if (type == "tv") "${season}x$episode" else "0"}"
            if (!forceRefresh) {
                val hit = responseCache[cacheKey]
                if (hit != null && hit.expiresAtMs > System.currentTimeMillis()) {
                    sendBytes(output, 200, hit.contentType, "no-store", hit.data)
                    return
                }
            }

            val path = if (type == "movie") {
                "/$id?lang=vf&color=22c55e&hide=speed,settings"
            } else {
                "/serie/$id/$season/$episode?next=1&lang=vf&color=22c55e&hide=speed,settings"
            }
            var available = false
            runCatching {
                val (_, resp) = safeFetch(
                    "$origin$path",
                    mapOf(
                        "Accept" to "text/html,application/xhtml+xml,*/*;q=0.8",
                        "User-Agent" to "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                        "Referer" to "$origin/"
                    ),
                    8_000L
                )
                resp.use { r ->
                    if (r.isSuccessful) {
                        val txt = r.body?.byteStream()?.let { readBounded(it, 512 * 1024) }?.toString(Charsets.UTF_8).orEmpty()
                        available = txt.contains("window.P2")
                    }
                }
            }
            val payload = """{"available":$available}""".toByteArray(Charsets.UTF_8)
            putCache(cacheKey, 200, "application/json; charset=utf-8", payload, if (available) 15 * 60_000L else 90_000L, 500)
            sendBytes(output, 200, "application/json; charset=utf-8", if (available) "public, max-age=300" else "no-store", payload)
        } catch (_: Exception) {
            sendBytes(output, 200, "application/json; charset=utf-8", "no-store", """{"available":false}""".toByteArray())
        }
    }

    // ==================== BLINKFLUX & MOVIEZ CLEAN PROXIES ====================

    private val blinkFluxRouteRe = Regex("^(movies/\\d+/player|series/\\d+/player)$", RegexOption.IGNORE_CASE)
    private val adHostRe = Regex(
        "pgo99|autorepairworcester|tawk\\.to|tawk_api|googletagmanager|gtag\\s*\\(|datalayer|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola",
        RegexOption.IGNORE_CASE
    )
    private val scriptBlockRe = Regex("<script\\b([^>]*)>([\\s\\S]*?)</script>", RegexOption.IGNORE_CASE)
    private val scriptSrcRe = Regex("\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
    private val referrerMetaRe = Regex("<meta[^>]+name\\s*=\\s*[\"']referrer[\"'][^>]*>", RegexOption.IGNORE_CASE)
    private val headOpenRe = Regex("<head[^>]*>", RegexOption.IGNORE_CASE)

    private fun buildProxyVideoTrackerScript(): String = """<script>(function(){
if(window.__grinchtv_tracker_installed)return;
window.__grinchtv_tracker_installed=true;
var hooked=new WeakSet();
var lastEmitTs=0;
function collectVideos(root,out){
  try{
    if(!root||!root.querySelectorAll)return;
    var vids=root.querySelectorAll('video');
    for(var i=0;i<vids.length;i++)out.push(vids[i]);
    var all=root.querySelectorAll('*');
    for(var j=0;j<all.length;j++){
      if(all[j].shadowRoot)collectVideos(all[j].shadowRoot,out);
    }
  }catch(e){}
}
function postState(v,evName){
  try{
    if(!v||!isFinite(v.duration)||v.duration<=30){
      if(evName!=='ended')return;
    }
    window.parent.postMessage({
      __grinchtv_video:true,
      event:evName,
      currentTime:isFinite(v.currentTime)?v.currentTime:0,
      duration:isFinite(v.duration)?v.duration:0,
      ended:!!v.ended
    },'*');
  }catch(e){}
}
function hookVideo(v){
  if(!v||hooked.has(v))return;
  hooked.add(v);
  var imm=['loadedmetadata','canplay','playing','play','pause','seeked','ended'];
  for(var i=0;i<imm.length;i++){
    (function(evName){
      v.addEventListener(evName,function(){
        postState(v,evName);
      });
    })(imm[i]);
  }
  v.addEventListener('timeupdate',function(){
    var now=Date.now();
    if(now-lastEmitTs<2500)return;
    lastEmitTs=now;
    postState(v,'timeupdate');
  });
}
function scan(){
  var vids=[];collectVideos(document,vids);
  for(var i=0;i<vids.length;i++){
    hookVideo(vids[i]);
  }
}
if(typeof MutationObserver!=='undefined'){
  try{
    var mo=new MutationObserver(scan);
    mo.observe(document.documentElement||document,{childList:true,subtree:true});
  }catch(e){}
}
document.addEventListener('DOMContentLoaded',scan);
setInterval(scan,1000);
})();</script>"""

    private fun buildBlinkFluxShieldScript(allowedOrigin: String): String {
        val allowedHost = allowedOrigin.toHttpUrlOrNull()?.host?.lowercase(Locale.US) ?: "blinkflux.lol"
        val hostsJson = Json.encodeToString(
            listOf(allowedHost, "cdn.vidstack.io", "cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com", "image.tmdb.org")
        )
        return """<script>(function(){
try{Object.defineProperty(window,'__BF_ADS_OFF',{value:1,writable:false,configurable:false});}catch(e){window.__BF_ADS_OFF=1;}
try{window.open=function(){return null;};window.alert=function(){return true;};window.confirm=function(){return true;};window.prompt=function(){return null;};}catch(e){}
try{
  var FakeNotif=function(){};
  FakeNotif.permission='denied';
  FakeNotif.requestPermission=function(){return Promise.resolve('denied');};
  Object.defineProperty(window,'Notification',{value:FakeNotif,writable:false,configurable:false});
}catch(e){}
try{
  if(window.PushManager&&PushManager.prototype){
    PushManager.prototype.subscribe=function(){return Promise.reject(new Error('blocked'));};
  }
}catch(e){}
try{if(navigator.serviceWorker){navigator.serviceWorker.register=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}
try{document.write=function(){};document.writeln=function(){};}catch(e){}
var ALLOWED=$hostsJson;
var AD_RE=/(?:pgo99|autorepairworcester|tawk\.to|googletagmanager|blinkflux\.lol\/go|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola)/i;
function isHostAllowed(raw){
  if(!raw)return true;
  try{
    var s=String(raw);
    if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;
    var u=new URL(s,document.baseURI||location.href);
    var h=u.hostname.toLowerCase();
    for(var i=0;i<ALLOWED.length;i++){if(h===ALLOWED[i]||h.endsWith('.'+ALLOWED[i]))return true;}
    return false;
  }catch(e){return false;}
}
function shouldBlockNode(node){
  if(!node||!node.tagName)return false;
  var tag=String(node.tagName).toUpperCase();
  if(tag==='SCRIPT'){
    var src=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');
    if(src&&!isHostAllowed(src))return true;
    if(!src&&node.textContent&&AD_RE.test(node.textContent))return true;
  }
  if(tag==='IFRAME'||tag==='OBJECT'||tag==='EMBED'){
    var isrc=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');
    if(isrc&&!isHostAllowed(isrc))return true;
    if(!isrc)return true;
  }
  if(tag==='A'){
    var href=String(node.href||(node.getAttribute&&node.getAttribute('href'))||'');
    if(AD_RE.test(href))return true;
  }
  return false;
}
try{
  var oa=Node.prototype.appendChild;
  Node.prototype.appendChild=function(n){if(shouldBlockNode(n))return n;return oa.apply(this,arguments);};
  var oi=Node.prototype.insertBefore;
  Node.prototype.insertBefore=function(n){if(shouldBlockNode(n))return n;return oi.apply(this,arguments);};
  if(Element.prototype.append){
    var ea=Element.prototype.append;
    Element.prototype.append=function(){
      var keep=[];
      for(var i=0;i<arguments.length;i++){if(!shouldBlockNode(arguments[i]))keep.push(arguments[i]);}
      if(keep.length)return ea.apply(this,keep);
    };
  }
  if(Element.prototype.prepend){
    var ep=Element.prototype.prepend;
    Element.prototype.prepend=function(){
      var keep=[];
      for(var i=0;i<arguments.length;i++){if(!shouldBlockNode(arguments[i]))keep.push(arguments[i]);}
      if(keep.length)return ep.apply(this,keep);
    };
  }
}catch(e){}
try{
  var ob=navigator.sendBeacon;
  if(ob){navigator.sendBeacon=function(u){if(!isHostAllowed(u)||AD_RE.test(String(u||'')))return true;return ob.apply(this,arguments);};}
}catch(e){}
try{
  var oc=HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click=function(){
    var t=String(this.target||(this.getAttribute&&this.getAttribute('target'))||'').toLowerCase();
    var h=String(this.href||(this.getAttribute&&this.getAttribute('href'))||'');
    if(t==='_blank'||AD_RE.test(h)||h.indexOf('javascript:')===0)return;
    return oc.apply(this,arguments);
  };
}catch(e){}
document.addEventListener('click',function(ev){
  try{
    var a=ev.target&&ev.target.closest?ev.target.closest('a'):null;
    if(a){
      var t=String(a.target||a.getAttribute('target')||'').toLowerCase();
      var h=String(a.href||a.getAttribute('href')||'');
      if(t==='_blank'||AD_RE.test(h)){ev.preventDefault();ev.stopImmediatePropagation();}
    }
  }catch(e){}
},true);
function purgeInjectedAds(){
  try{
    var nodes=document.querySelectorAll('body > *');
    for(var i=0;i<nodes.length;i++){
      var el=nodes[i];
      if(!el||!el.tagName)continue;
      var id=el.id||'';
      if(id==='player-wrap'||id==='video-container'||id==='ff-episodes-sidebar'||id==='ff-sidebar-backdrop'||id==='ff-site-refuse')continue;
      var tag=el.tagName.toUpperCase();
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='LINK')continue;
      if(el.querySelector&&el.querySelector('media-player, video, #player-wrap, #video-container'))continue;
      var cs=window.getComputedStyle(el);
      if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||tag==='IFRAME'||tag==='INS'){
        el.remove();
      }
    }
  }catch(e){}
}
setInterval(purgeInjectedAds,500);
document.addEventListener('DOMContentLoaded',purgeInjectedAds);
})();</script>"""
    }

    private fun isAllowedBlinkFluxExternalScript(src: String, allowedOrigin: String): Boolean {
        val originHost = allowedOrigin.toHttpUrlOrNull()?.host?.lowercase(Locale.US) ?: return false
        val resolved = (allowedOrigin.toHttpUrlOrNull()?.resolve(src) ?: src.toHttpUrlOrNull()) ?: return false
        val host = resolved.host.lowercase(Locale.US)
        val ok = host == "cdn.vidstack.io" || host.endsWith(".cdn.vidstack.io") ||
            host == "cdn.jsdelivr.net" || host.endsWith(".cdn.jsdelivr.net") ||
            host == originHost || host.endsWith(".$originHost")
        return ok && !adHostRe.containsMatchIn(src)
    }

    private fun sanitizeBlinkFluxHtml(html: String, origin: String): String {
        var cleaned = scriptBlockRe.replace(html) { mr ->
            val attrs = mr.groupValues[1]
            val body = mr.groupValues[2]
            val srcMatch = scriptSrcRe.find(attrs)
            if (srcMatch != null) {
                if (isAllowedBlinkFluxExternalScript(srcMatch.groupValues[1], origin)) mr.value else ""
            } else {
                val isPlayerScript = body.contains("ENCRYPTED_PAYLOAD") || body.contains("setupPlayer")
                if (isPlayerScript && !adHostRe.containsMatchIn(attrs)) mr.value else ""
            }
        }

        val proxyBaseExpr = Json.encodeToString("$origin/api/v1/index.php")
        cleaned = cleaned
            .replace(Regex("const\\s+PLAYER_SMARTLINK\\s*=\\s*true\\s*;", RegexOption.IGNORE_CASE), "const PLAYER_SMARTLINK = false;")
            .replace(Regex("const\\s+SMARTLINK_URL\\s*=\\s*[\"'][^\"']*[\"']\\s*;", RegexOption.IGNORE_CASE), "const SMARTLINK_URL = \"\";")
            .replace(Regex("function\\s+triggerSmartlink\\s*\\(\\s*\\)\\s*\\{", RegexOption.IGNORE_CASE), "function triggerSmartlink() { return;")
            .replace(Regex("function\\s+openTaggedSmartlink\\s*\\([^)]*\\)\\s*\\{", RegexOption.IGNORE_CASE), "function openTaggedSmartlink() { return; } function _disabledOpenTaggedSmartlink(raw) {")
            .replace(Regex("const\\s+playerUrl\\s*=\\s*['\"]/api/v1/index\\.php\\?route=series/['\"]", RegexOption.IGNORE_CASE),
                "const playerUrl = '/api/blinkflux/player?base=' + encodeURIComponent($proxyBaseExpr) + '&route=series/'")
            .replace(Regex("([\"'])/api/v1/")) { mr -> "${mr.groupValues[1]}$origin/api/v1/" }
            .replace(Regex("https?://blinkflux\\.lol/go[^\"']*", RegexOption.IGNORE_CASE), "")
            .replace(referrerMetaRe, "")

        val injection = """<meta name="referrer" content="no-referrer"><base href="$origin/">${buildBlinkFluxShieldScript(origin)}${buildProxyVideoTrackerScript()}"""
        val headMatch = headOpenRe.find(cleaned)
        return if (headMatch != null) {
            cleaned.substring(0, headMatch.range.last + 1) + injection + cleaned.substring(headMatch.range.last + 1)
        } else {
            injection + cleaned
        }
    }

    private fun handleBlinkFluxPlayer(output: OutputStream, reqUrl: HttpUrl) {
        val baseRaw = reqUrl.queryParameter("base")?.trim()?.takeIf { it.isNotEmpty() }
            ?: "https://blinkflux.lol/api/v1/index.php"
        val route = reqUrl.queryParameter("route")?.trim().orEmpty()
        val apiKey = reqUrl.queryParameter("api_key")?.trim()?.takeIf { it.isNotEmpty() }
            ?: BuildConfig.BLINKFLUX_API_KEY.trim()
        val season = reqUrl.queryParameter("season")?.trim().orEmpty()
        val episode = reqUrl.queryParameter("episode")?.trim().orEmpty()

        if (route.isEmpty() || !blinkFluxRouteRe.matches(route) || apiKey.isEmpty()) {
            sendBytes(output, 400, "text/plain; charset=utf-8", "no-store", "Paramètres BlinkFlux invalides.".toByteArray())
            return
        }

        try {
            val safeBase = assertSafeExternalUrl(baseRaw)
            val origin = "${safeBase.scheme}://${safeBase.host}" +
                if ((safeBase.scheme == "http" && safeBase.port != 80) || (safeBase.scheme == "https" && safeBase.port != 443)) ":${safeBase.port}" else ""
            val targetBuilder = safeBase.newBuilder()
                .setQueryParameter("route", route)
                .setQueryParameter("api_key", apiKey)
            if (season.isNotEmpty()) targetBuilder.setQueryParameter("season", season)
            if (episode.isNotEmpty()) targetBuilder.setQueryParameter("episode", episode)

            val (_, resp) = safeFetch(
                targetBuilder.build().toString(),
                mapOf(
                    "Accept" to "text/html,application/xhtml+xml,*/*;q=0.8",
                    "User-Agent" to "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                    "Referer" to "https://grinchtv.local/"
                ),
                15_000L
            )
            resp.use { r ->
                val rawText = r.body?.byteStream()?.let { readBounded(it, 2 * 1024 * 1024) }?.toString(Charsets.UTF_8).orEmpty()
                if (!r.isSuccessful || rawText.trimStart().startsWith("{")) {
                    val errHtml = """<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">BlinkFlux temporairement indisponible</p><p style="font-size:13px;color:#8d988c;margin:0">Réessayez dans quelques instants ou basculez sur HeiwaStream.</p></div></body></html>"""
                    sendBytes(output, 502, "text/html; charset=utf-8", "no-store", errHtml.toByteArray(Charsets.UTF_8))
                    return
                }
                val clean = sanitizeBlinkFluxHtml(rawText, origin)
                sendBytes(
                    output,
                    200,
                    "text/html; charset=utf-8",
                    "no-store",
                    clean.toByteArray(Charsets.UTF_8),
                    mapOf("Referrer-Policy" to "no-referrer")
                )
            }
        } catch (_: Exception) {
            val errHtml = """<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Impossible de charger BlinkFlux</p><p style="font-size:13px;color:#8d988c;margin:0">Réessayez ou basculez sur HeiwaStream.</p></div></body></html>"""
            sendBytes(output, 502, "text/html; charset=utf-8", "no-store", errHtml.toByteArray(Charsets.UTF_8))
        }
    }

    private fun buildMoviezShieldScript(virtualPath: String): String {
        val hostsJson = Json.encodeToString(
            listOf("api.moviez.ac", "moviez.ac", "cdn.jsdelivr.net", "www.gstatic.com", "image.tmdb.org")
        )
        val vPathJson = Json.encodeToString(virtualPath)
        return """<script>(function(){
try{
  var origReplace=History.prototype.replaceState;
  var origPush=History.prototype.pushState;
  function normStateUrl(u){
    if(typeof u!=='string'||!u)return u;
    try{
      if(u.indexOf('http://')===0||u.indexOf('https://')===0){
        var pu=new URL(u);
        return pu.origin===location.origin?u:(location.origin+pu.pathname+pu.search+pu.hash);
      }
      return new URL(u,location.origin+'/').href;
    }catch(e){return u;}
  }
  History.prototype.replaceState=function(s,t,u){return origReplace.call(this,s,t,normStateUrl(u));};
  History.prototype.pushState=function(s,t,u){return origPush.call(this,s,t,normStateUrl(u));};
  history.replaceState(null,'',$vPathJson);
}catch(e){}
try{window.open=function(){return null;};window.alert=function(){return true;};window.confirm=function(){return true;};window.prompt=function(){return null;};}catch(e){}
try{
  var FakeNotif=function(){};
  FakeNotif.permission='denied';
  FakeNotif.requestPermission=function(){return Promise.resolve('denied');};
  Object.defineProperty(window,'Notification',{value:FakeNotif,writable:false,configurable:false});
}catch(e){}
try{if(window.PushManager&&PushManager.prototype){PushManager.prototype.subscribe=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}
try{if(navigator.serviceWorker){navigator.serviceWorker.register=function(){return Promise.reject(new Error('blocked'));};}}catch(e){}
try{document.write=function(){};document.writeln=function(){};}catch(e){}
var ALLOWED=$hostsJson;
try{if(location.hostname)ALLOWED.push(location.hostname.toLowerCase());}catch(e){}
var AD_RE=/(?:fozekikikiminu|essencereferencetummy|uqload\.vc\/js|plausible|pgo99|autorepairworcester|tawk\.to|googletagmanager|adsterra|popads|popcash|monetag|propellerads|hilltopads|galaksion|rollerads|richads|clickadu|exoclick|juicyads|trafficjunky|ero-advertising|revcontent|mgid|al5sm|acscdn|tsyndicate|magsrv|outbrain|taboola)/i;
function isHostAllowed(raw){
  if(!raw)return true;
  try{
    var s=String(raw);
    if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;
    var u=new URL(s,document.baseURI||location.href);
    var h=u.hostname.toLowerCase();
    for(var i=0;i<ALLOWED.length;i++){if(h===ALLOWED[i]||h.endsWith('.'+ALLOWED[i]))return true;}
    return false;
  }catch(e){return false;}
}
function shouldBlockNode(node){
  if(!node||!node.tagName)return false;
  var tag=String(node.tagName).toUpperCase();
  if(tag==='SCRIPT'){
    var src=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');
    if(src&&(!isHostAllowed(src)||AD_RE.test(src)))return true;
    if(!src&&node.textContent&&AD_RE.test(node.textContent))return true;
  }
  if(tag==='IFRAME'||tag==='OBJECT'||tag==='EMBED'){
    var isrc=String(node.src||(node.getAttribute&&node.getAttribute('src'))||'');
    if(!isrc||!isHostAllowed(isrc))return true;
  }
  if(tag==='A'){
    var href=String(node.href||(node.getAttribute&&node.getAttribute('href'))||'');
    if(AD_RE.test(href))return true;
  }
  return false;
}
try{
  var oa=Node.prototype.appendChild;
  Node.prototype.appendChild=function(n){if(shouldBlockNode(n))return n;return oa.apply(this,arguments);};
  var oi=Node.prototype.insertBefore;
  Node.prototype.insertBefore=function(n){if(shouldBlockNode(n))return n;return oi.apply(this,arguments);};
  if(Element.prototype.append){
    var ea=Element.prototype.append;
    Element.prototype.append=function(){
      var keep=[];
      for(var i=0;i<arguments.length;i++){if(!shouldBlockNode(arguments[i]))keep.push(arguments[i]);}
      if(keep.length)return ea.apply(this,keep);
    };
  }
}catch(e){}
try{
  var origFetch=window.fetch;
  if(origFetch){
    window.fetch=function(input,init){
      var u=typeof input==='string'?input:(input&&input.url?input.url:'');
      if(u&&/(?:^|api\.moviez\.ac)\/api\/v2\/stream/i.test(u)){
        return origFetch.call(window,location.origin+'/api/moviez/stream',init);
      }
      return origFetch.apply(window,arguments);
    };
  }
}catch(e){}
try{
  var ob=navigator.sendBeacon;
  if(ob){navigator.sendBeacon=function(u){if(!isHostAllowed(u)||AD_RE.test(String(u||'')))return true;return ob.apply(this,arguments);};}
}catch(e){}
document.addEventListener('click',function(ev){
  try{
    var a=ev.target&&ev.target.closest?ev.target.closest('a'):null;
    if(a){
      var t=String(a.target||a.getAttribute('target')||'').toLowerCase();
      var h=String(a.href||a.getAttribute('href')||'');
      if(t==='_blank'||AD_RE.test(h)){ev.preventDefault();ev.stopImmediatePropagation();}
    }
  }catch(e){}
},true);
function purgeInjectedAds(){
  try{
    var nodes=document.querySelectorAll('body > *');
    for(var i=0;i<nodes.length;i++){
      var el=nodes[i];
      if(!el||!el.tagName)continue;
      if(el.id==='p2'||el.classList&&el.classList.contains('p2'))continue;
      var tag=el.tagName.toUpperCase();
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='LINK')continue;
      if(el.querySelector&&el.querySelector('video, #p2'))continue;
      var cs=window.getComputedStyle(el);
      if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||tag==='IFRAME'||tag==='INS'){
        el.remove();
      }
    }
  }catch(e){}
}
setInterval(purgeInjectedAds,500);
document.addEventListener('DOMContentLoaded',purgeInjectedAds);
})();</script>"""
    }

    private fun sanitizeMoviezHtml(html: String, virtualPath: String): String {
        var cleaned = scriptBlockRe.replace(html) { mr ->
            val attrs = mr.groupValues[1]
            val body = mr.groupValues[2]
            val srcMatch = scriptSrcRe.find(attrs)
            if (srcMatch != null) {
                val s = srcMatch.groupValues[1]
                if ((s.startsWith("/anime/static/") || s.startsWith("/player2/static/")) && !adHostRe.containsMatchIn(s)) {
                    mr.value
                } else ""
            } else if (body.contains("window.P2") && !body.contains("plausible")) {
                mr.value
            } else ""
        }

        val dataNextRe = Regex("data-next\\s*=\\s*[\"']/serie/(\\d+)/(\\d+)/(\\d+)[^\"']*[\"']", RegexOption.IGNORE_CASE)
        cleaned = dataNextRe.replace(cleaned) { mr ->
            val id = mr.groupValues[1]
            val s = mr.groupValues[2]
            val e = mr.groupValues[3]
            "data-next=\"/api/moviez/player?type=tv&id=$id&season=$s&episode=$e\""
        }.replace(referrerMetaRe, "")

        val injection = """<meta name="referrer" content="no-referrer"><base href="https://api.moviez.ac/">${buildMoviezShieldScript(virtualPath)}${buildProxyVideoTrackerScript()}"""
        val headMatch = headOpenRe.find(cleaned)
        return if (headMatch != null) {
            cleaned.substring(0, headMatch.range.last + 1) + injection + cleaned.substring(headMatch.range.last + 1)
        } else {
            injection + cleaned
        }
    }

    private fun handleMoviezPlayer(output: OutputStream, reqUrl: HttpUrl) {
        val mediaType = reqUrl.queryParameter("type")?.trim()?.takeIf { it.isNotEmpty() } ?: "movie"
        val mediaId = reqUrl.queryParameter("id")?.trim().orEmpty()
        val season = reqUrl.queryParameter("season")?.trim()?.takeIf { it.isNotEmpty() && it.all(Char::isDigit) } ?: "1"
        val episode = reqUrl.queryParameter("episode")?.trim()?.takeIf { it.isNotEmpty() && it.all(Char::isDigit) } ?: "1"
        val baseRaw = reqUrl.queryParameter("base")?.trim()?.takeIf { it.isNotEmpty() } ?: "https://api.moviez.ac"

        if ((mediaType != "movie" && mediaType != "tv") || mediaId.isEmpty() || !mediaId.all(Char::isDigit)) {
            sendBytes(output, 400, "text/plain; charset=utf-8", "no-store", "Paramètres Moviez invalides.".toByteArray())
            return
        }

        val virtualPath = if (mediaType == "movie") {
            "/$mediaId?lang=vf&color=22c55e&hide=speed,settings"
        } else {
            "/serie/$mediaId/$season/$episode?next=1&lang=vf&color=22c55e&hide=speed,settings"
        }

        var refOrigin = "https://api.moviez.ac"
        runCatching {
            val pb = assertSafeExternalUrl(baseRaw)
            refOrigin = "${pb.scheme}://${pb.host}" +
                if ((pb.scheme == "http" && pb.port != 80) || (pb.scheme == "https" && pb.port != 443)) ":${pb.port}" else ""
        }

        try {
            val (_, resp) = safeFetch(
                "$refOrigin$virtualPath",
                mapOf(
                    "Accept" to "text/html,application/xhtml+xml,*/*;q=0.8",
                    "User-Agent" to "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                    "Referer" to "$refOrigin/"
                ),
                15_000L
            )
            resp.use { r ->
                val rawText = r.body?.byteStream()?.let { readBounded(it, 2 * 1024 * 1024) }?.toString(Charsets.UTF_8).orEmpty()
                if (!r.isSuccessful || !rawText.contains("window.P2")) {
                    val errHtml = """<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Titre indisponible sur Moviez</p><p style="font-size:13px;color:#8d988c;margin:0">Ce film ou cet épisode n'est pas encore disponible en VF sur Moviez. Essayez HeiwaStream ou BlinkFlux.</p></div></body></html>"""
                    sendBytes(output, if (r.code == 404) 404 else 502, "text/html; charset=utf-8", "no-store", errHtml.toByteArray(Charsets.UTF_8))
                    return
                }
                val clean = sanitizeMoviezHtml(rawText, virtualPath)
                sendBytes(
                    output,
                    200,
                    "text/html; charset=utf-8",
                    "no-store",
                    clean.toByteArray(Charsets.UTF_8),
                    mapOf("Referrer-Policy" to "no-referrer")
                )
            }
        } catch (_: Exception) {
            val errHtml = """<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Impossible de charger Moviez</p><p style="font-size:13px;color:#8d988c;margin:0">Réessayez ou basculez sur un autre lecteur.</p></div></body></html>"""
            sendBytes(output, 502, "text/html; charset=utf-8", "no-store", errHtml.toByteArray(Charsets.UTF_8))
        }
    }

    private fun handleMoviezStream(output: OutputStream, req: HttpRequest) {
        val rawStr = req.body.toString(Charsets.UTF_8)
        val token = runCatching {
            json.parseToJsonElement(rawStr).jsonObject["t"]?.jsonPrimitive?.content?.trim().orEmpty()
        }.getOrDefault("")
        if (token.isEmpty() || token.length > 1024) {
            sendJsonError(output, 400, "Jeton Moviez invalide")
            return
        }
        val payload = buildJsonObject { put("t", token) }.toString()
        try {
            val request = Request.Builder()
                .url("https://api.moviez.ac/api/v2/stream")
                .header("Content-Type", "application/json")
                .header("Accept", "application/json")
                .header("Origin", "https://api.moviez.ac")
                .header("Referer", "https://api.moviez.ac/")
                .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
                .post(payload.toRequestBody("application/json; charset=utf-8".toMediaType()))
                .build()
            client.newCall(request).execute().use { resp ->
                val data = resp.body?.byteStream()?.let { readBounded(it, 512 * 1024) } ?: "{}".toByteArray()
                sendBytes(output, resp.code, "application/json; charset=utf-8", "no-store", data, cors = true)
            }
        } catch (_: Exception) {
            sendJsonError(output, 502, "Impossible de récupérer le flux Moviez")
        }
    }

    // ==================== IPTV FETCH & HLS STREAM PROXY ====================

    private fun handleIptvFetch(output: OutputStream, reqUrl: HttpUrl) {
        val rawUrl = reqUrl.queryParameter("url")?.trim().orEmpty()
        if (rawUrl.isEmpty()) {
            sendJsonError(output, 400, "Paramètre url manquant.")
            return
        }
        try {
            val (finalUrl, resp) = safeFetch(rawUrl, emptyMap(), 20_000L)
            resp.use { r ->
                if (!r.isSuccessful) {
                    sendJsonError(output, r.code, "Le serveur distant a répondu HTTP ${r.code}.")
                    return
                }
                val rawBuf = r.body?.byteStream()?.let { readBounded(it, 20 * 1024 * 1024) } ?: ByteArray(0)
                val isGzip = finalUrl.encodedPath.lowercase(Locale.US).endsWith(".gz") ||
                    (rawBuf.size >= 2 && rawBuf[0] == 0x1F.toByte() && rawBuf[1] == 0x8B.toByte())
                if (isGzip) {
                    val xmlBytes = GZIPInputStream(ByteArrayInputStream(rawBuf)).use { gz ->
                        readBounded(gz, 80 * 1024 * 1024)
                    }
                    sendBytes(output, 200, "application/xml; charset=utf-8", null, xmlBytes)
                } else {
                    val ct = r.header("Content-Type") ?: "text/plain; charset=utf-8"
                    sendBytes(output, 200, ct, null, rawBuf)
                }
            }
        } catch (e: Exception) {
            sendJsonError(output, 502, e.message ?: "Impossible de charger la ressource distante.")
        }
    }

    private fun rewriteM3u8Manifest(manifest: String, baseUrl: HttpUrl): String {
        val uriAttrRe = Regex("URI=\"([^\"]+)\"")
        return manifest.lines().joinToString("\n") { line ->
            val trimmed = line.trim()
            if (trimmed.isEmpty()) {
                line
            } else if (trimmed.startsWith("#")) {
                uriAttrRe.replace(line) { mr ->
                    val uri = mr.groupValues[1]
                    val abs = baseUrl.resolve(uri)?.toString()
                    if (abs != null) {
                        "URI=\"/api/iptv/stream?url=${URLEncoder.encode(abs, "UTF-8")}\""
                    } else {
                        mr.value
                    }
                }
            } else {
                val abs = baseUrl.resolve(trimmed)?.toString()
                if (abs != null) {
                    "/api/iptv/stream?url=${URLEncoder.encode(abs, "UTF-8")}"
                } else {
                    line
                }
            }
        }
    }

    private fun handleIptvStream(output: OutputStream, reqUrl: HttpUrl, reqHeaders: Map<String, String>) {
        val rawUrl = reqUrl.queryParameter("url")?.trim().orEmpty()
        if (rawUrl.isEmpty()) {
            sendJsonError(output, 400, "Paramètre url manquant.")
            return
        }
        try {
            val outHeaders = HashMap<String, String>()
            reqHeaders["range"]?.let { outHeaders["Range"] = it }
            val (finalUrl, resp) = safeFetch(rawUrl, outHeaders, 20_000L)
            resp.use { r ->
                if (!r.isSuccessful && r.code != 206) {
                    val extra = HashMap<String, String>()
                    r.header("Retry-After")?.let { extra["Retry-After"] = it }
                    sendBytes(output, r.code, "text/plain; charset=utf-8", "no-store", "HTTP ${r.code}".toByteArray(), extra, cors = true)
                    return
                }
                val ct = (r.header("Content-Type") ?: "application/octet-stream")
                val ctLower = ct.lowercase(Locale.US)
                val looksManifest = finalUrl.encodedPath.lowercase(Locale.US).contains(".m3u8") ||
                    ctLower.contains("mpegurl")

                if (looksManifest) {
                    val buf = r.body?.byteStream()?.let { readBounded(it, 6 * 1024 * 1024) } ?: ByteArray(0)
                    val text = buf.toString(Charsets.UTF_8)
                    if (text.trimStart().startsWith("#EXTM3U")) {
                        val rewritten = rewriteM3u8Manifest(text, finalUrl)
                        sendBytes(
                            output,
                            200,
                            "application/vnd.apple.mpegurl; charset=utf-8",
                            "no-store",
                            rewritten.toByteArray(Charsets.UTF_8),
                            cors = true
                        )
                    } else {
                        sendBytes(output, r.code, ct, "no-store", buf, cors = true)
                    }
                    return
                }

                // Stream media chunk / TS bytes directly without large RAM allocation
                val body = r.body ?: run {
                    sendBytes(output, r.code, ct, null, ByteArray(0), cors = true)
                    return
                }
                val contentLength = body.contentLength()
                val headerSb = StringBuilder()
                headerSb.append("HTTP/1.1 ").append(r.code).append(' ').append(statusReason(r.code)).append("\r\n")
                headerSb.append("Content-Type: ").append(if (ctLower.isEmpty()) "video/mp2t" else ct).append("\r\n")
                if (contentLength >= 0L) {
                    headerSb.append("Content-Length: ").append(contentLength).append("\r\n")
                }
                r.header("Content-Range")?.let { headerSb.append("Content-Range: ").append(it).append("\r\n") }
                headerSb.append("Cache-Control: public, max-age=60\r\n")
                headerSb.append("Access-Control-Allow-Origin: *\r\n")
                headerSb.append("Connection: close\r\n\r\n")
                output.write(headerSb.toString().toByteArray(Charsets.ISO_8859_1))

                val stream = body.byteStream()
                val chunk = ByteArray(32 * 1024)
                while (true) {
                    val n = stream.read(chunk)
                    if (n <= 0) break
                    output.write(chunk, 0, n)
                }
                output.flush()
            }
        } catch (e: Exception) {
            sendJsonError(output, 502, e.message ?: "Erreur de flux IPTV")
        }
    }

    // ==================== FRANCE EPG STREAMING PARSER ====================

    private fun normExact(value: String): String {
        val decomposed = Normalizer.normalize(value.lowercase(Locale.FRENCH), Normalizer.Form.NFD)
        val sb = StringBuilder(decomposed.length)
        for (ch in decomposed) {
            if (Character.getType(ch) == Character.NON_SPACING_MARK.toInt()) continue
            if ((ch in 'a'..'z') || (ch in '0'..'9') || ch == '+') sb.append(ch)
        }
        return sb.toString()
    }

    private fun normFuzzy(value: String): String {
        val decomposed = Normalizer.normalize(value.lowercase(Locale.FRENCH), Normalizer.Form.NFD)
        val sb = StringBuilder(decomposed.length)
        for (ch in decomposed) {
            if (Character.getType(ch) == Character.NON_SPACING_MARK.toInt()) continue
            sb.append(if (ch.code < 128) ch else ' ')
        }
        val noDigitsParen = sb.toString().replace(Regex("\\(\\d+\\)"), " ")
        val noiseSet = setOf("fhd", "uhd", "4k", "hd", "sd", "hevc", "h265", "vip", "backup", "raw", "fr", "france")
        val out = StringBuilder()
        for (tok in noDigitsParen.split(Regex("[^a-z0-9+]+"))) {
            if (tok.isEmpty() || tok in noiseSet) continue
            out.append(tok.replace("plus", "+"))
        }
        return out.toString()
    }

    private val xmltvTsRe = Regex("^(\\d{14})\\s*([+-]\\d{4}|Z)?$")

    private fun parseXmltvTs(raw: String): Long {
        val m = xmltvTsRe.matchEntire(raw.trim()) ?: return 0L
        val digits = m.groupValues[1]
        val tz = m.groupValues[2]
        val isoTz = when {
            tz.isEmpty() || tz == "Z" -> "UTC"
            else -> "GMT$tz"
        }
        return runCatching {
            val sdf = SimpleDateFormat("yyyyMMddHHmmss", Locale.US)
            sdf.timeZone = TimeZone.getTimeZone(isoTz)
            sdf.parse(digits)?.time ?: 0L
        }.getOrDefault(0L)
    }

    private fun safeHttpUrl(raw: String?): String? {
        val u = raw?.trim()?.toHttpUrlOrNull() ?: return null
        return if (u.scheme == "http" || u.scheme == "https") u.toString() else null
    }

    private fun readTagTextSafe(parser: XmlPullParser): String {
        val sb = StringBuilder()
        var depth = 1
        while (depth > 0) {
            when (parser.next()) {
                XmlPullParser.TEXT, XmlPullParser.CDSECT -> sb.append(parser.text.orEmpty())
                XmlPullParser.START_TAG -> depth++
                XmlPullParser.END_TAG -> depth--
                XmlPullParser.END_DOCUMENT -> break
            }
        }
        return sb.toString().trim()
    }

    private fun buildFranceEpgJson(): ByteArray {
        val (_, resp) = safeFetch("https://xmltvfr.fr/xmltv/xmltv_fr.xml.gz", emptyMap(), 60_000L, useEpgClient = true)
        return resp.use { r ->
            if (!r.isSuccessful) throw IOException("XmlTV.fr indisponible (HTTP ${r.code})")
            val body = r.body ?: throw IOException("Réponse EPG vide")
            val bis = BufferedInputStream(body.byteStream(), 32 * 1024)
            bis.mark(4)
            val b0 = bis.read()
            val b1 = bis.read()
            bis.reset()
            val xmlStream: InputStream = if (b0 == 0x1F && b1 == 0x8B) GZIPInputStream(bis, 32 * 1024) else bis

            val now = System.currentTimeMillis()
            val minCutoff = now - 2L * 3600_000L
            val maxCutoff = now + 24L * 3600_000L

            val byChannelId = HashMap<String, MutableList<EpgProgram>>()
            val channelNameToId = HashMap<String, String>()
            val iconByChannelId = HashMap<String, String>()

            xmlStream.use { xs ->
                val parser = Xml.newPullParser()
                parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
                parser.setInput(xs, "UTF-8")

                var currentChannelId: String? = null
                var curProgChannelId: String? = null
                var curProgStart = 0L
                var curProgStop = 0L
                var curTitle = ""
                var curDesc = ""
                var curCat = ""
                var curIcon: String? = null
                var insideProg = false

                var event = parser.eventType
                while (event != XmlPullParser.END_DOCUMENT) {
                    when (event) {
                        XmlPullParser.START_TAG -> {
                            when (parser.name) {
                                "channel" -> {
                                    val rawId = parser.getAttributeValue(null, "id").orEmpty()
                                    val exactId = normExact(rawId)
                                    if (exactId.isNotEmpty()) {
                                        currentChannelId = exactId
                                        channelNameToId[exactId] = exactId
                                        val fuzzyId = normFuzzy(rawId)
                                        if (fuzzyId.isNotEmpty() && !channelNameToId.containsKey(fuzzyId)) {
                                            channelNameToId[fuzzyId] = exactId
                                        }
                                    }
                                }
                                "display-name" -> {
                                    val cid = currentChannelId
                                    if (cid != null) {
                                        val txt = readTagTextSafe(parser)
                                        val e = normExact(txt)
                                        val f = normFuzzy(txt)
                                        if (e.isNotEmpty()) channelNameToId[e] = cid
                                        if (f.isNotEmpty() && !channelNameToId.containsKey(f)) channelNameToId[f] = cid
                                    }
                                }
                                "icon" -> {
                                    val safe = safeHttpUrl(parser.getAttributeValue(null, "src"))
                                    if (safe != null) {
                                        if (insideProg) {
                                            if (curIcon == null) curIcon = safe
                                        } else {
                                            val cid = currentChannelId
                                            if (cid != null && !iconByChannelId.containsKey(cid)) {
                                                iconByChannelId[cid] = safe
                                            }
                                        }
                                    }
                                }
                                "programme" -> {
                                    val s = parseXmltvTs(parser.getAttributeValue(null, "start").orEmpty())
                                    val e = parseXmltvTs(parser.getAttributeValue(null, "stop").orEmpty())
                                    val chRaw = parser.getAttributeValue(null, "channel").orEmpty()
                                    val cid = normExact(chRaw)
                                    if (s > 0L && e > 0L && e >= minCutoff && s <= maxCutoff && cid.isNotEmpty()) {
                                        insideProg = true
                                        curProgChannelId = cid
                                        curProgStart = s
                                        curProgStop = e
                                        curTitle = ""
                                        curDesc = ""
                                        curCat = ""
                                        curIcon = null
                                    } else {
                                        insideProg = false
                                    }
                                }
                                "title" -> if (insideProg) curTitle = readTagTextSafe(parser)
                                "desc" -> if (insideProg) curDesc = readTagTextSafe(parser)
                                "category" -> if (insideProg) curCat = readTagTextSafe(parser)
                            }
                        }
                        XmlPullParser.END_TAG -> {
                            when (parser.name) {
                                "channel" -> currentChannelId = null
                                "programme" -> {
                                    if (insideProg && curProgChannelId != null) {
                                        val cid = curProgChannelId!!
                                        byChannelId.getOrPut(cid) { ArrayList() }.add(
                                            EpgProgram(
                                                channelId = cid,
                                                title = curTitle.ifEmpty { "Programme" },
                                                description = curDesc,
                                                category = curCat,
                                                icon = curIcon,
                                                start = curProgStart,
                                                stop = curProgStop
                                            )
                                        )
                                    }
                                    insideProg = false
                                    curProgChannelId = null
                                }
                            }
                        }
                    }
                    event = parser.next()
                }
            }

            byChannelId.values.forEach { list -> list.sortBy { it.start } }
            val guide = EpgGuide(now, byChannelId, channelNameToId, iconByChannelId)
            json.encodeToString(guide).toByteArray(Charsets.UTF_8)
        }
    }

    private fun handleEpg(output: OutputStream) {
        val epgTtl = 2L * 60 * 60_000L
        val now = System.currentTimeMillis()
        cachedEpg?.let { (expiresAt, data) ->
            if (now < expiresAt) {
                sendBytes(output, 200, "application/json; charset=utf-8", "public, max-age=1800", data)
                return
            }
        }

        synchronized(epgLock) {
            val nowLocked = System.currentTimeMillis()
            cachedEpg?.let { (expiresAt, data) ->
                if (nowLocked < expiresAt) {
                    sendBytes(output, 200, "application/json; charset=utf-8", "public, max-age=1800", data)
                    return
                }
            }

            if (epgCacheFile.exists() && nowLocked - epgCacheFile.lastModified() < epgTtl) {
                val diskBytes = runCatching { epgCacheFile.readBytes() }.getOrNull()
                if (diskBytes != null && diskBytes.isNotEmpty()) {
                    cachedEpg = Pair(nowLocked + epgTtl, diskBytes)
                    sendBytes(output, 200, "application/json; charset=utf-8", "public, max-age=1800", diskBytes)
                    return
                }
            }

            try {
                val bytes = buildFranceEpgJson()
                cachedEpg = Pair(System.currentTimeMillis() + epgTtl, bytes)
                runCatching { epgCacheFile.writeBytes(bytes) }
                sendBytes(output, 200, "application/json; charset=utf-8", "public, max-age=1800", bytes)
            } catch (e: Exception) {
                sendJsonError(output, 502, e.message ?: "Impossible de charger le guide EPG.")
            }
        }
    }

    // ==================== PRIVATE REQUESTS WEBHOOK ====================

    private fun validatedDiscordWebhookUrl(): HttpUrl? {
        val raw = BuildConfig.DISCORD_WEBHOOK_URL.trim()
        if (raw.isEmpty()) return null
        val url = raw.toHttpUrlOrNull() ?: return null
        if (url.scheme != "https") return null
        val host = url.host.lowercase(Locale.US)
        if (host !in setOf("discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com")) {
            return null
        }
        if (!url.encodedPath.startsWith("/api/webhooks/")) return null
        return url
    }

    private fun sanitizeDiscordText(raw: String?, maxLen: Int): String {
        if (raw == null) return ""
        return raw
            .replace(Regex("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]"), "")
            .replace(Regex("@(everyone|here)", RegexOption.IGNORE_CASE)) { "@\u200B${it.groupValues[1]}" }
            .trim()
            .take(maxLen)
    }

    private fun sanitizeTmdbPosterUrl(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        val url = raw.trim().toHttpUrlOrNull() ?: return null
        if (url.scheme != "https") return null
        if (!url.host.equals("image.tmdb.org", ignoreCase = true)) return null
        if (!url.encodedPath.startsWith("/t/p/")) return null
        return url.toString()
    }

    private fun formatEpisodeRanges(episodes: List<Int>): String {
        if (episodes.isEmpty()) return ""
        val parts = ArrayList<String>()
        var start = episodes[0]
        var end = episodes[0]
        for (i in 1 until episodes.size) {
            val ep = episodes[i]
            if (ep == end + 1) {
                end = ep
            } else {
                parts.add(if (start == end) "E$start" else "E$start–E$end")
                start = ep
                end = ep
            }
        }
        parts.add(if (start == end) "E$start" else "E$start–E$end")
        return parts.joinToString(", ")
    }

    private fun handleDiscordStatus(output: OutputStream) {
        val body = """{"configured":${validatedDiscordWebhookUrl() != null}}""".toByteArray(Charsets.UTF_8)
        sendBytes(output, 200, "application/json; charset=utf-8", "no-store", body)
    }

    private fun handleDiscordRequest(output: OutputStream, req: HttpRequest) {
        if (req.method != "POST") {
            sendJsonError(output, 405, "Méthode non autorisée")
            return
        }
        val webhookUrl = validatedDiscordWebhookUrl()
        if (webhookUrl == null) {
            val body = """{"ok":false,"configured":false,"error":"L'envoi automatique des demandes n'est pas encore configuré."}""".toByteArray()
            sendBytes(output, 503, "application/json; charset=utf-8", "no-store", body)
            return
        }

        val obj = runCatching { json.parseToJsonElement(req.body.toString(Charsets.UTF_8)).jsonObject }.getOrNull()
        if (obj == null) {
            sendJsonError(output, 400, "JSON invalide")
            return
        }

        val kind = (obj["kind"] as? JsonPrimitive)?.content?.takeIf { it == "media" || it == "episodes" }
        val mediaType = (obj["type"] as? JsonPrimitive)?.content?.takeIf { it == "movie" || it == "tv" }
        val tmdbId = (obj["tmdbId"] as? JsonPrimitive)?.intOrNull?.takeIf { it in 1..99_999_999 }
        val title = sanitizeDiscordText((obj["title"] as? JsonPrimitive)?.content, 160)
        val year = sanitizeDiscordText((obj["year"] as? JsonPrimitive)?.content, 10).filter { it.isDigit() }.take(4)
        val isAnime = (obj["isAnime"] as? JsonPrimitive)?.booleanOrNull == true
        val posterUrl = sanitizeTmdbPosterUrl((obj["posterUrl"] as? JsonPrimitive)?.content)
        val releaseDateFr = sanitizeDiscordText((obj["releaseDateFr"] as? JsonPrimitive)?.content, 32)
        val note = sanitizeDiscordText((obj["note"] as? JsonPrimitive)?.content, 300)

        if (kind == null || mediaType == null || tmdbId == null || title.isEmpty()) {
            val body = """{"ok":false,"configured":true,"error":"Données de demande invalides."}""".toByteArray()
            sendBytes(output, 400, "application/json; charset=utf-8", "no-store", body)
            return
        }

        var seasonNum = 0
        var episodes: List<Int> = emptyList()
        if (kind == "episodes") {
            if (mediaType != "tv") {
                val body = """{"ok":false,"configured":true,"error":"La demande d’épisodes manquants est réservée aux séries et animes."}""".toByteArray()
                sendBytes(output, 400, "application/json; charset=utf-8", "no-store", body)
                return
            }
            seasonNum = (obj["season"] as? JsonPrimitive)?.intOrNull?.takeIf { it in 1..5000 } ?: 0
            if (seasonNum == 0) {
                val body = """{"ok":false,"configured":true,"error":"Saison invalide."}""".toByteArray()
                sendBytes(output, 400, "application/json; charset=utf-8", "no-store", body)
                return
            }
            val arr = obj["episodes"] as? JsonArray
            episodes = arr?.mapNotNull { (it as? JsonPrimitive)?.intOrNull?.takeIf { n -> n in 1..5000 } }
                ?.distinct()?.sorted()?.take(50).orEmpty()
            if (episodes.isEmpty()) {
                val body = """{"ok":false,"configured":true,"error":"Sélectionnez au moins un épisode manquant déjà sorti en France."}""".toByteArray()
                sendBytes(output, 400, "application/json; charset=utf-8", "no-store", body)
                return
            }
        }

        val now = System.currentTimeMillis()
        synchronized(discordRateLock) {
            discordReqTimestamps.removeAll { now - it >= 60_000L }
            if (discordReqTimestamps.size >= 5) {
                val body = """{"ok":false,"configured":true,"error":"Trop de demandes envoyées rapidement. Patientez une minute."}""".toByteArray()
                sendBytes(output, 429, "application/json; charset=utf-8", "no-store", body)
                return
            }
        }

        val dupKey = if (kind == "episodes") "ep:$tmdbId:s$seasonNum:${episodes.joinToString(",")}" else "media:$mediaType:$tmdbId"
        val lastDup = discordDupCache[dupKey]
        if (lastDup != null && now - lastDup < 5 * 60_000L) {
            val body = """{"ok":false,"configured":true,"duplicate":true,"error":"Cette demande a déjà été envoyée récemment."}""".toByteArray()
            sendBytes(output, 409, "application/json; charset=utf-8", "no-store", body)
            return
        }

        val typeLabel = when {
            mediaType == "movie" -> "Film"
            isAnime -> "Anime"
            else -> "Série"
        }
        val typePhrase = when {
            mediaType == "movie" -> "ce film"
            isAnime -> "cet anime"
            else -> "cette série"
        }
        val tmdbUrl = "https://www.themoviedb.org/$mediaType/$tmdbId"

        val embed = buildJsonObject {
            put(
                "title",
                if (kind == "episodes") "Épisodes manquants : $title — Saison $seasonNum" else "Ajoute $typePhrase : $title"
            )
            put("url", tmdbUrl)
            put(
                "description",
                if (kind == "episodes") {
                    "Demande d'ajout des épisodes **${formatEpisodeRanges(episodes)}** (sortie France passée) pour $typePhrase dans **GrinchTV**."
                } else {
                    "Aucune source disponible actuellement (date de sortie France passée). Merci d'ajouter $typePhrase dans **GrinchTV**."
                }
            )
            put("color", if (kind == "episodes") 0xe3b341 else 0x65c429)
            putJsonArray("fields") {
                add(buildJsonObject { put("name", "Type"); put("value", typeLabel); put("inline", true) })
                if (year.isNotEmpty()) {
                    add(buildJsonObject { put("name", "Année"); put("value", year); put("inline", true) })
                }
                add(buildJsonObject { put("name", "TMDB ID"); put("value", tmdbId.toString()); put("inline", true) })
                if (kind == "episodes") {
                    add(buildJsonObject { put("name", "Saison"); put("value", "Saison $seasonNum"); put("inline", true) })
                    add(buildJsonObject { put("name", "Épisodes manquants (${episodes.size})"); put("value", formatEpisodeRanges(episodes)); put("inline", true) })
                }
                if (releaseDateFr.isNotEmpty()) {
                    add(buildJsonObject { put("name", "Sortie France"); put("value", releaseDateFr); put("inline", true) })
                }
                add(buildJsonObject { put("name", "Fiche TMDB"); put("value", "[Ouvrir sur TMDB]($tmdbUrl)"); put("inline", false) })
                if (note.isNotEmpty()) {
                    add(buildJsonObject { put("name", "Précision"); put("value", note); put("inline", false) })
                }
            }
            putJsonObject("footer") { put("text", "GrinchTV · #demande-film-series-animes") }
            if (posterUrl != null) {
                putJsonObject("image") { put("url", posterUrl) }
            }
        }

        val payload = buildJsonObject {
            put("username", "GrinchTV Demandes")
            putJsonObject("allowed_mentions") { putJsonArray("parse") {} }
            putJsonArray("embeds") { add(embed) }
        }.toString()

        try {
            val request = Request.Builder()
                .url(webhookUrl)
                .header("Content-Type", "application/json")
                .post(payload.toRequestBody("application/json; charset=utf-8".toMediaType()))
                .build()
            client.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) {
                    val body = """{"ok":false,"configured":true,"error":"L'envoi de la demande a été refusé (${resp.code})."}""".toByteArray()
                    sendBytes(output, 502, "application/json; charset=utf-8", "no-store", body)
                    return
                }
            }
            synchronized(discordRateLock) { discordReqTimestamps.add(now) }
            if (discordDupCache.size >= 500) discordDupCache.clear()
            discordDupCache[dupKey] = now
            sendBytes(output, 200, "application/json; charset=utf-8", "no-store", """{"ok":true,"configured":true}""".toByteArray())
        } catch (_: Exception) {
            val body = """{"ok":false,"configured":true,"error":"Impossible d'envoyer la demande pour le moment."}""".toByteArray()
            sendBytes(output, 502, "application/json; charset=utf-8", "no-store", body)
        }
    }

    private fun handleNyxoraAvailability(output: OutputStream, reqUrl: HttpUrl) {
        val type = reqUrl.queryParameter("type")?.trim() ?: "movie"
        val id = reqUrl.queryParameter("id")?.trim().orEmpty()
        val season = reqUrl.queryParameter("season")?.trim() ?: "1"
        val episode = reqUrl.queryParameter("episode")?.trim() ?: "1"

        if ((type != "movie" && type != "tv") || id.isEmpty()) {
            sendBytes(output, 200, "application/json; charset=utf-8", "no-store", """{"available":false}""".toByteArray())
            return
        }

        val upstreamUrl = if (type == "movie") "https://api.nyxora.tv/movie/$id" else "https://api.nyxora.tv/tv/$id/$season/$episode"
        try {
            val (_, resp) = safeFetch(
                upstreamUrl,
                mapOf(
                    "Accept" to "text/html,application/xhtml+xml,*/*;q=0.8",
                    "User-Agent" to "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                    "Referer" to "https://api.nyxora.tv/"
                ),
                8_000L
            )
            resp.use { r ->
                val txt = r.body?.byteStream()?.let { readBounded(it, 1024 * 1024) }?.toString(Charsets.UTF_8).orEmpty()
                val available = r.isSuccessful && (txt.contains("video") || txt.contains("player") || txt.contains("src=") || txt.length > 500)
                sendBytes(output, 200, "application/json; charset=utf-8", "no-store", """{"available":$available}""".toByteArray())
            }
        } catch (_: Exception) {
            sendBytes(output, 200, "application/json; charset=utf-8", "no-store", """{"available":false}""".toByteArray())
        }
    }

    private fun handleNyxoraPlayer(output: OutputStream, reqUrl: HttpUrl) {
        val mediaType = reqUrl.queryParameter("type")?.trim()?.takeIf { it.isNotEmpty() } ?: "movie"
        val mediaId = reqUrl.queryParameter("id")?.trim().orEmpty()
        val season = reqUrl.queryParameter("season")?.trim()?.takeIf { it.isNotEmpty() && it.all(Char::isDigit) } ?: "1"
        val episode = reqUrl.queryParameter("episode")?.trim()?.takeIf { it.isNotEmpty() && it.all(Char::isDigit) } ?: "1"

        if ((mediaType != "movie" && mediaType != "tv") || mediaId.isEmpty() || !mediaId.all(Char::isDigit)) {
            sendBytes(output, 400, "text/plain; charset=utf-8", "no-store", "Paramètres Nyxora invalides.".toByteArray())
            return
        }

        val virtualPath = if (mediaType == "movie") "/movie/$mediaId" else "/tv/$mediaId/$season/$episode"
        val upstreamUrl = "https://api.nyxora.tv$virtualPath"

        try {
            val (_, resp) = safeFetch(
                upstreamUrl,
                mapOf(
                    "Accept" to "text/html,application/xhtml+xml,*/*;q=0.8",
                    "User-Agent" to "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                    "Referer" to "https://api.nyxora.tv/"
                ),
                15_000L
            )
            resp.use { r ->
                val rawText = r.body?.byteStream()?.let { readBounded(it, 2 * 1024 * 1024) }?.toString(Charsets.UTF_8).orEmpty()
                if (!r.isSuccessful) {
                    sendBytes(output, 502, "text/html; charset=utf-8", "no-store", """<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Titre indisponible sur Nyxora</p></div></body></html>""".toByteArray())
                    return
                }
                val cleanHtml = sanitizeNyxoraHtml(rawText, virtualPath)
                sendBytes(output, 200, "text/html; charset=utf-8", "no-store", cleanHtml.toByteArray(Charsets.UTF_8))
            }
        } catch (_: Exception) {
            sendBytes(output, 502, "text/html; charset=utf-8", "no-store", """<!doctype html><html lang="fr"><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#070907;color:#d7dfd6;font-family:system-ui,sans-serif;text-align:center;padding:24px"><div><p style="font-size:16px;margin:0 0 8px">Impossible de charger Nyxora</p></div></body></html>""".toByteArray())
        }
    }

    private fun sanitizeNyxoraHtml(html: String, virtualPath: String): String {
        val shield = """<script>(function(){try{window.open=function(){return null;};var N=function(){};N.permission='denied';N.requestPermission=function(){return Promise.resolve('denied');};Object.defineProperty(window,'Notification',{value:N,writable:false,configurable:false});}catch(e){}var A=['api.nyxora.tv','nyxora.tv','cdn.jsdelivr.net','www.gstatic.com','image.tmdb.org'];try{if(location.hostname)A.push(location.hostname.toLowerCase());}catch(e){}var R=/(?:popads|adsterra|monetag|acscdn|propellerads|popcash)/i;function ok(u){if(!u)return true;try{var s=String(u);if(s.indexOf('data:')===0||s.indexOf('blob:')===0)return true;var h=new URL(s,document.baseURI||location.href).hostname.toLowerCase();return A.some(function(a){return h===a||h.endsWith('.'+a);});}catch(e){return false;}}function blk(n){if(!n||!n.tagName)return false;var t=n.tagName.toUpperCase();if(t==='SCRIPT'){var s=String(n.src||'');if(s&&(!ok(s)||R.test(s)))return true;if(!s&&n.textContent&&R.test(n.textContent))return true;}if(t==='IFRAME'||t==='OBJECT'||t==='EMBED'){var i=String(n.src||'');if(!i||!ok(i))return true;}return false;}try{var oa=Node.prototype.appendChild;Node.prototype.appendChild=function(n){return blk(n)?n:oa.apply(this,arguments);};var oi=Node.prototype.insertBefore;Node.prototype.insertBefore=function(n){return blk(n)?n:oi.apply(this,arguments);};}catch(e){}setInterval(function(){try{var els=document.querySelectorAll('body > *');for(var i=0;i<els.length;i++){var e=els[i];if(!e||e.tagName==='SCRIPT'||e.tagName==='STYLE'||e.tagName==='LINK')continue;if(e.querySelector&&e.querySelector('video'))continue;var cs=getComputedStyle(e);if(cs.position==='fixed'||cs.position==='sticky'||parseInt(cs.zIndex||'0',10)>=1000||e.tagName==='IFRAME'||e.tagName==='INS')e.remove();}}catch(e){}},500);})();</script>"""
        val injection = """<meta name="referrer" content="no-referrer"><base href="https://api.nyxora.tv/">$shield${buildProxyVideoTrackerScript()}"""
        val headMatch = headOpenRe.find(html)
        return if (headMatch != null) {
            html.substring(0, headMatch.range.last + 1) + injection + html.substring(headMatch.range.last + 1)
        } else {
            injection + html
        }
    }
}
