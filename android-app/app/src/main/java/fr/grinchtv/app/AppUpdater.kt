package fr.grinchtv.app

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

@Serializable
data class ReleaseNotes(
    val tag: String,
    val previousTag: String? = null,
    val title: String? = null,
    val body: String = "",
    val publishedAt: String? = null
)

@Serializable
data class UpdateStatus(
    val currentTag: String,
    val latestTag: String? = null,
    val state: String = "idle",
    val progress: Int = 0,
    val releaseNotes: ReleaseNotes? = null,
    val latestReleaseNotes: ReleaseNotes? = null,
    val error: String? = null
)

@Serializable
private data class GithubAsset(
    val name: String = "",
    val browser_download_url: String = ""
)

@Serializable
private data class GithubRelease(
    val tag_name: String = "",
    val name: String? = null,
    val body: String? = null,
    val published_at: String? = null,
    val assets: List<GithubAsset> = emptyList()
)

class AppUpdater(
    private val context: Context,
    private val onApkReadyToInstall: (File) -> Unit
) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .callTimeout(180, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val updatesCacheDir: File = File(context.cacheDir, "updates").apply { mkdirs() }
    private val pendingNotesFile: File = File(context.filesDir, "pending_release_notes.json")

    private val running = AtomicBoolean(false)
    private val lock = Any()

    private val compiledTag: String = run {
        val raw = BuildConfig.VERSION_NAME.trim()
        if (raw.startsWith("v", ignoreCase = true)) raw else "v$raw"
    }

    private var status: UpdateStatus = UpdateStatus(
        currentTag = compiledTag,
        releaseNotes = loadPendingReleaseNotes()
    )

    init {
        cleanupOldApkFiles()
    }

    fun snapshot(): UpdateStatus = synchronized(lock) { status }

    fun snapshotJsonBytes(): ByteArray =
        json.encodeToString(snapshot()).toByteArray(Charsets.UTF_8)

    fun dismissReleaseNotes() {
        runCatching { pendingNotesFile.delete() }
        updateStatus { it.copy(releaseNotes = null) }
    }

    fun startCheck() {
        if (!running.compareAndSet(false, true)) return
        thread(name = "GrinchTV-Updater", isDaemon = true) {
            try {
                runCheckAndDownload()
            } finally {
                running.set(false)
            }
        }
    }

    private fun updateStatus(block: (UpdateStatus) -> UpdateStatus) {
        synchronized(lock) {
            status = block(status)
        }
    }

    private fun normalizeTag(raw: String): String {
        val t = raw.trim().lowercase()
        return if (t.startsWith("v") && t.length > 1 && t[1].isDigit()) t.substring(1) else t
    }

    private fun sameTag(a: String, b: String): Boolean {
        val na = normalizeTag(a)
        val nb = normalizeTag(b)
        return na.isNotEmpty() && na == nb
    }

    private fun loadPendingReleaseNotes(): ReleaseNotes? {
        if (!pendingNotesFile.exists()) return null
        val notes = runCatching {
            json.decodeFromString<ReleaseNotes>(pendingNotesFile.readText(Charsets.UTF_8))
        }.getOrNull() ?: return null
        return if (sameTag(notes.tag, compiledTag)) notes else null
    }

    private fun cleanupOldApkFiles() {
        val apkFile = File(updatesCacheDir, "GrinchTV-App.apk")
        if (apkFile.exists()) {
            val notes = runCatching {
                if (pendingNotesFile.exists()) {
                    json.decodeFromString<ReleaseNotes>(pendingNotesFile.readText(Charsets.UTF_8))
                } else null
            }.getOrNull()
            if (notes == null || sameTag(notes.tag, compiledTag)) {
                runCatching { apkFile.delete() }
            }
        }
    }

    private fun isTrustedGithubUrl(url: HttpUrl): Boolean {
        if (url.scheme != "https") return false
        val host = url.host.lowercase()
        return host == "github.com" ||
            host == "api.github.com" ||
            host == "objects.githubusercontent.com" ||
            host == "release-assets.githubusercontent.com" ||
            host.endsWith(".githubusercontent.com")
    }

    private fun fetchTrustedGithub(
        startUrl: HttpUrl,
        accept: String
    ): Result<okhttp3.Response> {
        if (!isTrustedGithubUrl(startUrl)) {
            return Result.failure(IllegalArgumentException("Source de mise à jour non autorisée"))
        }
        var current = startUrl
        for (hop in 0..6) {
            val req = Request.Builder()
                .url(current)
                .header("User-Agent", "GrinchTV-Android/${BuildConfig.VERSION_NAME}")
                .header("Accept", accept)
                .get()
                .build()
            val resp = try {
                client.newCall(req).execute()
            } catch (e: Exception) {
                return Result.failure(IllegalStateException("Réseau indisponible : ${e.message ?: "erreur"}"))
            }
            if (resp.code in 300..399) {
                val loc = resp.header("Location")
                resp.close()
                if (loc.isNullOrBlank()) {
                    return Result.failure(IllegalStateException("Redirection invalide"))
                }
                val next = current.resolve(loc)
                    ?: return Result.failure(IllegalStateException("Redirection invalide"))
                if (!isTrustedGithubUrl(next)) {
                    return Result.failure(IllegalStateException("Redirection vers un domaine non autorisé"))
                }
                current = next
                continue
            }
            if (resp.code == 404) {
                resp.close()
                return Result.failure(IllegalStateException("Aucune mise à jour publiée pour le moment."))
            }
            if (!resp.isSuccessful) {
                val code = resp.code
                resp.close()
                return Result.failure(IllegalStateException("Serveur de mise à jour indisponible (HTTP $code)"))
            }
            return Result.success(resp)
        }
        return Result.failure(IllegalStateException("Trop de redirections serveur"))
    }

    private fun selectApkAsset(assets: List<GithubAsset>): GithubAsset? {
        assets.firstOrNull { it.name.equals("GrinchTV-App.apk", ignoreCase = true) }?.let { return it }
        assets.firstOrNull {
            val lower = it.name.lowercase()
            lower.endsWith(".apk") && lower.contains("grinch")
        }?.let { return it }
        return assets.firstOrNull { it.name.lowercase().endsWith(".apk") }
    }

    private fun runCheckAndDownload() {
        updateStatus {
            it.copy(
                currentTag = compiledTag,
                state = "checking",
                progress = 0,
                error = null
            )
        }

        val apiUrl =
            "https://api.github.com/repos/${BuildConfig.GITHUB_OWNER}/${BuildConfig.GITHUB_REPO}/releases/latest"
                .toHttpUrlOrNull()
        if (apiUrl == null) {
            updateStatus { it.copy(state = "error", error = "URL de mise à jour invalide") }
            return
        }

        val releaseResp = fetchTrustedGithub(apiUrl, "application/vnd.github+json").getOrElse { err ->
            updateStatus { it.copy(state = "error", error = err.message) }
            return
        }

        val jsonText = releaseResp.use { resp ->
            val body = resp.body ?: return@use ""
            val bytes = body.bytes()
            if (bytes.size > 2 * 1024 * 1024) {
                updateStatus { it.copy(state = "error", error = "Réponse serveur trop volumineuse") }
                return
            }
            bytes.toString(Charsets.UTF_8)
        }

        val release = runCatching { json.decodeFromString<GithubRelease>(jsonText) }.getOrNull()
        if (release == null) {
            updateStatus { it.copy(state = "error", error = "Format de mise à jour invalide") }
            return
        }

        val latestTag = release.tag_name.trim()
        val fetchedNotes = ReleaseNotes(
            tag = latestTag,
            previousTag = compiledTag,
            title = release.name?.trim()?.takeIf { it.isNotEmpty() },
            body = release.body?.trim().orEmpty(),
            publishedAt = release.published_at?.trim()?.takeIf { it.isNotEmpty() }
        )

        if (latestTag.isEmpty() || sameTag(compiledTag, latestTag)) {
            updateStatus {
                it.copy(
                    latestTag = latestTag,
                    latestReleaseNotes = if (latestTag.isEmpty()) null else fetchedNotes.copy(previousTag = null),
                    state = "up_to_date",
                    progress = 100,
                    error = null
                )
            }
            return
        }

        val asset = selectApkAsset(release.assets)
        if (asset == null) {
            updateStatus {
                it.copy(
                    latestTag = latestTag,
                    state = "error",
                    error = "Aucun fichier APK trouvé dans la dernière mise à jour."
                )
            }
            return
        }

        val dlUrl = asset.browser_download_url.toHttpUrlOrNull()
        if (dlUrl == null) {
            updateStatus {
                it.copy(
                    latestTag = latestTag,
                    state = "error",
                    error = "Lien de téléchargement invalide"
                )
            }
            return
        }

        updateStatus {
            it.copy(
                latestTag = latestTag,
                state = "downloading",
                progress = 0,
                error = null
            )
        }

        val dlResp = fetchTrustedGithub(dlUrl, "application/octet-stream").getOrElse { err ->
            updateStatus { it.copy(state = "error", error = err.message) }
            return
        }

        val apkFile = File(updatesCacheDir, "GrinchTV-App.apk")
        val tmpFile = File(updatesCacheDir, "GrinchTV-App.apk.part")

        dlResp.use { resp ->
            val body = resp.body ?: run {
                updateStatus { it.copy(state = "error", error = "Téléchargement vide") }
                return
            }
            val expectedLen = body.contentLength()
            val maxApkBytes = 250L * 1024L * 1024L
            val minApkBytes = 500L * 1024L

            if (expectedLen > maxApkBytes) {
                updateStatus { it.copy(state = "error", error = "Fichier de mise à jour trop volumineux") }
                return
            }

            try {
                var downloaded = 0L
                val magic = ByteArray(4)
                var magicLen = 0
                var lastPct = 0
                val buffer = ByteArray(64 * 1024)

                body.byteStream().use { input ->
                    FileOutputStream(tmpFile).use { output ->
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            if (magicLen < 4) {
                                val take = minOf(4 - magicLen, read)
                                System.arraycopy(buffer, 0, magic, magicLen, take)
                                magicLen += take
                            }
                            downloaded += read.toLong()
                            if (downloaded > maxApkBytes) {
                                tmpFile.delete()
                                updateStatus { it.copy(state = "error", error = "Mise à jour interrompue (taille excessive)") }
                                return
                            }
                            output.write(buffer, 0, read)
                            if (expectedLen > 0L) {
                                val pct = ((downloaded * 100L) / expectedLen).toInt().coerceIn(0, 99)
                                if (pct != lastPct) {
                                    lastPct = pct
                                    updateStatus { it.copy(progress = pct) }
                                }
                            }
                        }
                        output.flush()
                    }
                }

                // APK is a ZIP archive starting with PK\x03\x04
                val validZipMagic = magicLen == 4 &&
                    magic[0] == 0x50.toByte() &&
                    magic[1] == 0x4B.toByte() &&
                    magic[2] == 0x03.toByte() &&
                    magic[3] == 0x04.toByte()

                if (downloaded < minApkBytes || !validZipMagic) {
                    tmpFile.delete()
                    updateStatus {
                        it.copy(state = "error", error = "Le fichier téléchargé n'est pas un APK Android valide.")
                    }
                    return
                }

                if (apkFile.exists()) apkFile.delete()
                if (!tmpFile.renameTo(apkFile)) {
                    tmpFile.copyTo(apkFile, overwrite = true)
                    tmpFile.delete()
                }
            } catch (e: Exception) {
                tmpFile.delete()
                updateStatus {
                    it.copy(state = "error", error = "Téléchargement interrompu : ${e.message ?: "erreur"}")
                }
                return
            }
        }

        runCatching {
            pendingNotesFile.writeText(json.encodeToString(fetchedNotes), Charsets.UTF_8)
        }

        updateStatus {
            it.copy(
                latestReleaseNotes = fetchedNotes,
                state = "applying",
                progress = 100,
                error = null
            )
        }

        onApkReadyToInstall(apkFile)

        // If user cancels the Android installer dialog, recover banner cleanly after 8s
        Thread.sleep(8000)
        updateStatus {
            if (it.state == "applying") {
                it.copy(state = "up_to_date", progress = 100)
            } else {
                it
            }
        }
    }
}
