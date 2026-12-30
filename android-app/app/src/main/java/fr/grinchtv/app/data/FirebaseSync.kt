package fr.grinchtv.app.data

import fr.grinchtv.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

data class CloudSnapshot(
    val username: String,
    val tvFavorites: List<String>,
    val streamBaseUrl: String?,
    val watchlist: List<WatchlistItem>,
    val history: List<WatchHistoryItem>,
    val watchedEpisodes: Map<Int, List<String>>
)

/**
 * Lightweight Firebase Auth REST + Firestore REST client matching firestore.rules exactly.
 * Keeps user sessions seamlessly synced across Web, EXE, and Native Android APK.
 */
class FirebaseSync {
    private val json = Json { ignoreUnknownKeys = true }
    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    private val apiKey = BuildConfig.FIREBASE_API_KEY.trim()
    private val projectId = BuildConfig.FIREBASE_PROJECT_ID.trim()
    private val dbId = BuildConfig.FIREBASE_DB_ID.trim()
    private val docsBase = "https://firestore.googleapis.com/v1/projects/$projectId/databases/$dbId/documents"
    private val mediaJson = "application/json; charset=utf-8".toMediaType()
    private val usernameRe = Regex("^[a-zA-Z0-9_.-]{2,32}$")

    private fun normalizeUsername(raw: String): String = raw.trim().lowercase()
    private fun usernameToEmail(raw: String): String = "${normalizeUsername(raw)}@sessions.grinchtv.app"
    private fun isoNow(): String {
        val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        return sdf.format(Date())
    }

    suspend fun signIn(username: String, password: String): Result<SessionState> = withContext(Dispatchers.IO) {
        val clean = normalizeUsername(username)
        if (!usernameRe.matches(clean)) return@withContext Result.failure(IllegalArgumentException("Nom d'utilisateur invalide (2 à 32 caractères)."))
        if (password.length < 6) return@withContext Result.failure(IllegalArgumentException("Mot de passe trop court (6 caractères min.)."))
        runCatching {
            val body = buildJsonObject {
                put("email", JsonPrimitive(usernameToEmail(clean)))
                put("password", JsonPrimitive(password))
                put("returnSecureToken", JsonPrimitive(true))
            }.toString()
            val req = Request.Builder()
                .url("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=$apiKey")
                .post(body.toRequestBody(mediaJson))
                .build()
            client.newCall(req).execute().use { resp ->
                val txt = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("Nom d'utilisateur ou mot de passe incorrect.")
                }
                val obj = json.parseToJsonElement(txt).jsonObject
                val uid = obj["localId"]?.jsonPrimitive?.content.orEmpty()
                val token = obj["idToken"]?.jsonPrimitive?.content.orEmpty()
                val refresh = obj["refreshToken"]?.jsonPrimitive?.content.orEmpty()
                SessionState(uid, clean, token, refresh, usernameToEmail(clean))
            }
        }
    }

    suspend fun signUp(
        username: String,
        password: String,
        localFavorites: List<String>,
        localWatchlist: List<WatchlistItem>,
        localHistory: List<WatchHistoryItem>
    ): Result<SessionState> = withContext(Dispatchers.IO) {
        val clean = normalizeUsername(username)
        if (!usernameRe.matches(clean)) return@withContext Result.failure(IllegalArgumentException("Nom d'utilisateur invalide (2 à 32 caractères)."))
        if (password.length < 6) return@withContext Result.failure(IllegalArgumentException("Le mot de passe doit contenir au moins 6 caractères."))
        runCatching {
            val body = buildJsonObject {
                put("email", JsonPrimitive(usernameToEmail(clean)))
                put("password", JsonPrimitive(password))
                put("returnSecureToken", JsonPrimitive(true))
            }.toString()
            val req = Request.Builder()
                .url("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=$apiKey")
                .post(body.toRequestBody(mediaJson))
                .build()
            val session = client.newCall(req).execute().use { resp ->
                val txt = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(if (txt.contains("EMAIL_EXISTS")) "Ce nom d'utilisateur est déjà pris." else "Création impossible.")
                }
                val obj = json.parseToJsonElement(txt).jsonObject
                SessionState(
                    uid = obj["localId"]?.jsonPrimitive?.content.orEmpty(),
                    username = clean,
                    idToken = obj["idToken"]?.jsonPrimitive?.content.orEmpty(),
                    refreshToken = obj["refreshToken"]?.jsonPrimitive?.content.orEmpty(),
                    email = usernameToEmail(clean)
                )
            }
            upsertUserProfile(session, localFavorites)
            localWatchlist.take(40).forEach { upsertWatchlistItem(session, it) }
            localHistory.take(30).forEach { upsertHistoryItem(session, it) }
            session
        }
    }

    suspend fun refreshToken(session: SessionState): SessionState? = withContext(Dispatchers.IO) {
        if (session.refreshToken.isBlank()) return@withContext null
        runCatching {
            val body = "grant_type=refresh_token&refresh_token=${session.refreshToken}"
            val req = Request.Builder()
                .url("https://securetoken.googleapis.com/v1/token?key=$apiKey")
                .post(body.toRequestBody("application/x-www-form-urlencoded".toMediaType()))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                val obj = json.parseToJsonElement(resp.body?.string().orEmpty()).jsonObject
                session.copy(
                    idToken = obj["id_token"]?.jsonPrimitive?.content ?: session.idToken,
                    refreshToken = obj["refresh_token"]?.jsonPrimitive?.content ?: session.refreshToken
                )
            }
        }.getOrNull()
    }

    private fun fsStr(v: String) = buildJsonObject { put("stringValue", JsonPrimitive(v)) }
    private fun fsInt(v: Long) = buildJsonObject { put("integerValue", JsonPrimitive(v.toString())) }
    private fun fsDouble(v: Double) = buildJsonObject { put("doubleValue", JsonPrimitive(v)) }
    private fun fsTs(iso: String) = buildJsonObject { put("timestampValue", JsonPrimitive(iso)) }
    private fun fsStrList(list: List<String>) = buildJsonObject {
        put("arrayValue", buildJsonObject {
            put("values", JsonArray(list.map { fsStr(it) }))
        })
    }

    private fun patchDoc(session: SessionState, path: String, fields: JsonObject): Boolean = runCatching {
        val body = buildJsonObject { put("fields", fields) }.toString()
        val req = Request.Builder()
            .url("$docsBase/$path")
            .header("Authorization", "Bearer ${session.idToken}")
            .patch(body.toRequestBody(mediaJson))
            .build()
        client.newCall(req).execute().use { it.isSuccessful }
    }.getOrDefault(false)

    private fun deleteDoc(session: SessionState, path: String): Boolean = runCatching {
        val req = Request.Builder()
            .url("$docsBase/$path")
            .header("Authorization", "Bearer ${session.idToken}")
            .delete()
            .build()
        client.newCall(req).execute().use { it.isSuccessful }
    }.getOrDefault(false)

    private fun getDocsList(session: SessionState, collectionPath: String): List<JsonObject> = runCatching {
        val req = Request.Builder()
            .url("$docsBase/$collectionPath?pageSize=200")
            .header("Authorization", "Bearer ${session.idToken}")
            .get()
            .build()
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) return@use emptyList()
            val obj = json.parseToJsonElement(resp.body?.string().orEmpty()).jsonObject
            obj["documents"]?.jsonArray?.mapNotNull { it.jsonObject["fields"]?.jsonObject } ?: emptyList()
        }
    }.getOrDefault(emptyList())

    private fun strField(f: JsonObject, key: String): String =
        f[key]?.jsonObject?.get("stringValue")?.jsonPrimitive?.content.orEmpty()
    private fun intField(f: JsonObject, key: String): Int =
        f[key]?.jsonObject?.get("integerValue")?.jsonPrimitive?.content?.toIntOrNull() ?: 0
    private fun longField(f: JsonObject, key: String): Long =
        f[key]?.jsonObject?.get("integerValue")?.jsonPrimitive?.content?.toLongOrNull() ?: 0L
    private fun timestampField(f: JsonObject, key: String): Long {
        val o = f[key]?.jsonObject ?: return 0L
        o["integerValue"]?.jsonPrimitive?.content?.toLongOrNull()?.let { return it }
        val iso = o["timestampValue"]?.jsonPrimitive?.content ?: return 0L
        val trimmed = iso.replace(Regex("\\.\\d+"), "")
        return runCatching {
            val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
            sdf.timeZone = TimeZone.getTimeZone("UTC")
            sdf.parse(trimmed)?.time ?: 0L
        }.getOrDefault(0L)
    }
    private fun doubleField(f: JsonObject, key: String): Double {
        val o = f[key]?.jsonObject ?: return 0.0
        return o["doubleValue"]?.jsonPrimitive?.content?.toDoubleOrNull()
            ?: o["integerValue"]?.jsonPrimitive?.content?.toDoubleOrNull() ?: 0.0
    }
    private fun strListField(f: JsonObject, key: String): List<String> {
        val arr = f[key]?.jsonObject?.get("arrayValue")?.jsonObject?.get("values")?.jsonArray ?: return emptyList()
        return arr.mapNotNull { it.jsonObject["stringValue"]?.jsonPrimitive?.content }
    }

    suspend fun fetchSnapshot(session: SessionState): CloudSnapshot? = withContext(Dispatchers.IO) {
        if (session.idToken.isBlank()) return@withContext null
        val userFields = runCatching {
            val req = Request.Builder()
                .url("$docsBase/users/${session.uid}")
                .header("Authorization", "Bearer ${session.idToken}")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                json.parseToJsonElement(resp.body?.string().orEmpty()).jsonObject["fields"]?.jsonObject
            }
        }.getOrNull() ?: return@withContext null

        val wlDocs = getDocsList(session, "users/${session.uid}/watchlist")
        val histDocs = getDocsList(session, "users/${session.uid}/history")
        val progDocs = getDocsList(session, "users/${session.uid}/progress")

        val watchlist = wlDocs.mapNotNull { f ->
            val id = intField(f, "id")
            val type = strField(f, "type")
            if (id <= 0 || (type != "movie" && type != "tv")) null
            else WatchlistItem(
                id = id,
                type = type,
                title = strField(f, "title").ifEmpty { "Sans titre" },
                poster_path = strField(f, "poster_path").ifEmpty { null },
                backdrop_path = strField(f, "backdrop_path").ifEmpty { null },
                vote_average = doubleField(f, "vote_average"),
                release_year = strField(f, "release_year"),
                addedAt = longField(f, "addedAt")
            )
        }.sortedByDescending { it.addedAt }

        val history = histDocs.mapNotNull { f ->
            val id = intField(f, "id")
            val type = strField(f, "type")
            if (id <= 0 || (type != "movie" && type != "tv")) null
            else WatchHistoryItem(
                id = id,
                type = type,
                title = strField(f, "title").ifEmpty { "Sans titre" },
                poster_path = strField(f, "poster_path").ifEmpty { null },
                backdrop_path = strField(f, "backdrop_path").ifEmpty { null },
                release_year = strField(f, "release_year"),
                season = intField(f, "season").takeIf { it > 0 },
                episode = intField(f, "episode").takeIf { it > 0 },
                progressMinutes = intField(f, "progressMinutes").takeIf { it > 0 },
                lang = strField(f, "lang").ifEmpty { "vf" },
                updatedAt = timestampField(f, "updatedAt")
            )
        }.sortedByDescending { it.updatedAt }

        val watched = HashMap<Int, List<String>>()
        for (f in progDocs) {
            val tvId = intField(f, "tvId")
            val eps = strListField(f, "episodes")
            if (tvId > 0 && eps.isNotEmpty()) watched[tvId] = eps
        }

        CloudSnapshot(
            username = strField(userFields, "username").ifEmpty { session.username },
            tvFavorites = strListField(userFields, "tvFavorites"),
            streamBaseUrl = strField(userFields, "streamBaseUrl").ifEmpty { null },
            watchlist = watchlist,
            history = history,
            watchedEpisodes = watched
        )
    }

    suspend fun upsertUserProfile(session: SessionState, tvFavorites: List<String>) = withContext(Dispatchers.IO) {
        val now = isoNow()
        val fields = buildJsonObject {
            put("ownerId", fsStr(session.uid))
            put("username", fsStr(session.username))
            put("tvFavorites", fsStrList(tvFavorites.distinct().take(200)))
            put("createdAt", fsTs(now))
            put("updatedAt", fsTs(now))
        }
        patchDoc(session, "users/${session.uid}", fields)
    }

    suspend fun upsertWatchlistItem(session: SessionState, item: WatchlistItem) = withContext(Dispatchers.IO) {
        val fields = buildJsonObject {
            put("ownerId", fsStr(session.uid))
            put("id", fsInt(item.id.toLong()))
            put("type", fsStr(item.type))
            put("title", fsStr(item.title.take(300)))
            put("poster_path", fsStr(item.poster_path.orEmpty().take(300)))
            put("backdrop_path", fsStr(item.backdrop_path.orEmpty().take(300)))
            put("vote_average", fsDouble(item.vote_average.coerceIn(0.0, 10.0)))
            put("release_year", fsStr(item.release_year.take(10)))
            put("addedAt", fsInt(item.addedAt.coerceAtLeast(0L)))
            put("updatedAt", fsTs(isoNow()))
        }
        patchDoc(session, "users/${session.uid}/watchlist/${item.type}_${item.id}", fields)
    }

    suspend fun deleteWatchlistItem(session: SessionState, type: String, id: Int) = withContext(Dispatchers.IO) {
        deleteDoc(session, "users/${session.uid}/watchlist/${type}_$id")
    }

    suspend fun upsertHistoryItem(session: SessionState, entry: WatchHistoryItem) = withContext(Dispatchers.IO) {
        val fields = buildJsonObject {
            put("ownerId", fsStr(session.uid))
            put("id", fsInt(entry.id.toLong()))
            put("type", fsStr(entry.type))
            put("title", fsStr(entry.title.take(300)))
            put("poster_path", fsStr(entry.poster_path.orEmpty().take(300)))
            put("backdrop_path", fsStr(entry.backdrop_path.orEmpty().take(300)))
            put("release_year", fsStr(entry.release_year.take(10)))
            put("season", fsInt((entry.season ?: 0).toLong()))
            put("episode", fsInt((entry.episode ?: 0).toLong()))
            put("progressMinutes", fsInt((entry.progressMinutes ?: 0).toLong()))
            put("lang", fsStr(if (entry.lang == "vostfr") "vostfr" else "vf"))
            put("updatedAt", fsTs(isoNow()))
        }
        patchDoc(session, "users/${session.uid}/history/${entry.type}_${entry.id}", fields)
    }

    suspend fun deleteHistoryItem(session: SessionState, type: String, id: Int) = withContext(Dispatchers.IO) {
        deleteDoc(session, "users/${session.uid}/history/${type}_$id")
    }

    suspend fun saveWatchedEpisodes(session: SessionState, tvId: Int, episodes: List<String>) = withContext(Dispatchers.IO) {
        val fields = buildJsonObject {
            put("ownerId", fsStr(session.uid))
            put("tvId", fsInt(tvId.toLong()))
            put("episodes", fsStrList(episodes.take(3000)))
            put("updatedAt", fsTs(isoNow()))
        }
        patchDoc(session, "users/${session.uid}/progress/tv_$tvId", fields)
    }
}
