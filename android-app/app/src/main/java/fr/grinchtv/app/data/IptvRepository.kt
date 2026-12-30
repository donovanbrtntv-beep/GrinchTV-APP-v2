package fr.grinchtv.app.data

import android.content.Context
import android.util.Xml
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import org.xmlpull.v1.XmlPullParser
import java.io.ByteArrayInputStream
import java.io.File
import java.text.Normalizer
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream

@Serializable
private data class DiskEpgProgram(
    val channelId: String,
    val title: String,
    val description: String,
    val category: String,
    val icon: String? = null,
    val start: Long,
    val stop: Long
)

@Serializable
private data class DiskEpgGuide(
    val updatedAt: Long,
    val byChannelId: Map<String, List<DiskEpgProgram>>,
    val channelNameToId: Map<String, String>,
    val iconByChannelId: Map<String, String>
)

class IptvRepository(private val context: Context) {
    private val json = Json { ignoreUnknownKeys = true }
    private val epgCacheFile = File(context.cacheDir, "native_epg_cache_v2.json")

    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .callTimeout(25, TimeUnit.SECONDS)
        .build()

    private val epgClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .callTimeout(120, TimeUnit.SECONDS)
        .build()

    private val foreignRe = Regex(
        "(4\\s*afghanistan|4\\s*kurd|4\\s*music|persiana|africanews\\s*english|africa\\s*24\\s*english|euronews\\s*(english|german|greek|hungarian|italian|portuguese|russian|spanish)|france\\s*24\\s*(arabic|english|spanish|español|espanol)|iran\\s*nama)",
        RegexOption.IGNORE_CASE
    )
    private val diacriticsRe = Regex("\\p{InCombiningDiacriticalMarks}+")
    private val noiseTagsRe = Regex("\\b(fhd|uhd|4k|hd|sd|hevc|h265|vip|fr|france|french)\\b", RegexOption.IGNORE_CASE)

    private val manualEpgAliases = mapOf(
        "tf1seriefilm" to "tf1seriesfilmsfr",
        "tf1seriesfilm" to "tf1seriesfilmsfr",
        "tf1seriesfilms" to "tf1seriesfilmsfr",
        "tfi" to "tf1fr",
        "cheri25" to "cherie25fr",
        "bfm" to "bfmtvfr",
        "lcp" to "lachaineparlementairefr",
        "publicsenat" to "lachaineparlementairefr",
        "equipe" to "lequipe21fr",
        "lequipe" to "lequipe21fr",
        "infosport" to "infosportplusfr",
        "automoto" to "abmoteursfr",
        "canal+cinemas" to "canalpluscinemafr",
        "canal+360" to "canalplussport360fr",
        "canalsport" to "canalplussportfr",
        "canalseries" to "canalplusseriesfr",
        "cine+" to "cinepluspremierfr",
        "cine+premier" to "cinepluspremierfr",
        "cine+frisson" to "cineplusfrissonfr",
        "cine+emotion" to "cineplusemotionfr",
        "cine+classic" to "cineplusclassicfr",
        "cine+club" to "cineplusclubfr",
        "cine+famiz" to "cineplusfamizfr",
        "rmclife" to "cherie25fr",
        "parispremiere" to "parispremierefr",
        "tvbreizh" to "tvbreizhfr",
        "rtl9" to "rtl9fr",
        "beinsports1" to "beinsports1fr",
        "beinsports2" to "beinsports2fr",
        "beinsports3" to "beinsports3fr",
        "eurosport1" to "eurosport1fr",
        "eurosport2" to "eurosport2fr"
    )

    suspend fun loadAllChannels(): List<IptvChannel> = withContext(Dispatchers.IO) {
        val baseText = readAsset("france_c1339bf0.m3u")
        val chainesFrText = readAsset("chaines-tv-france_aa33765c.m3u")
        val chainesMondeText = readAsset("chaines-tv-monde-fr.m3u")

        val iptvOrgFr = fetchOptionalText("https://iptv-org.github.io/iptv/countries/fr.m3u")
        val iptvOrgStreamsFr = fetchOptionalText("https://raw.githubusercontent.com/iptv-org/iptv/master/streams/fr.m3u")

        val primary = parseM3u(iptvOrgFr + "\n" + iptvOrgStreamsFr)
            .filter { !foreignRe.containsMatchIn(it.name) && !foreignRe.containsMatchIn(it.tvgId) && !it.tvgId.contains("france24.fr@english", true) && !it.tvgId.contains("france24.fr@arabic", true) }
        val secondary = parseM3u(chainesFrText + "\n" + chainesMondeText)
            .filter { !foreignRe.containsMatchIn(it.name) && !foreignRe.containsMatchIn(it.tvgId) }
        val base = parseM3u(baseText)
            .filter { !foreignRe.containsMatchIn(it.name) && !foreignRe.containsMatchIn(it.tvgId) }

        val combined = primary + secondary + base
        BouyguesSorter.sortAndDedupe(combined)
    }

    private fun readAsset(name: String): String =
        runCatching { context.assets.open(name).bufferedReader(Charsets.UTF_8).use { it.readText() } }.getOrDefault("")

    private fun fetchOptionalText(url: String): String = runCatching {
        val req = Request.Builder().url(url).header("User-Agent", "GrinchTV/1.0").build()
        client.newCall(req).execute().use { r ->
            if (r.isSuccessful) r.body?.string().orEmpty() else ""
        }
    }.getOrDefault("")

    private fun extractAttr(line: String, name: String): String {
        val idx = line.indexOf("$name=\"", ignoreCase = true)
        if (idx == -1) return ""
        val start = idx + name.length + 2
        val end = line.indexOf('"', start)
        return if (end == -1) "" else line.substring(start, end).trim()
    }

    private fun parseM3u(content: String): List<IptvChannel> {
        val out = mutableListOf<IptvChannel>()
        val lines = content.removePrefix("\uFEFF").lineSequence()
        var pendingTvgId = ""
        var pendingName = ""
        var pendingLogo = ""
        var pendingGroup = "Divers"
        var pendingChno: Int? = null

        for (rawLine in lines) {
            val line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("#EXTM3U")) continue
            if (line.startsWith("#EXTINF:")) {
                val comma = line.lastIndexOf(',')
                val disp = if (comma != -1) line.substring(comma + 1).trim() else ""
                pendingTvgId = extractAttr(line, "tvg-id")
                val tvgName = extractAttr(line, "tvg-name")
                pendingName = (disp.ifEmpty { tvgName }.ifEmpty { "Chaîne ${out.size + 1}" })
                    .replace(Regex("\\s*\\(\\d+\\)\\s*$"), "").trim()
                pendingLogo = extractAttr(line, "tvg-logo")
                pendingGroup = extractAttr(line, "group-title").substringBefore(';').trim().ifEmpty { "Divers" }
                pendingChno = extractAttr(line, "tvg-chno").toIntOrNull()
                continue
            }
            if (line.startsWith("#")) continue
            val cleanUrl = line.substringBefore('|').trim()
            if (cleanUrl.startsWith("https://", true) || cleanUrl.startsWith("http://", true)) {
                val idx = out.size + 1
                val name = pendingName.ifEmpty { "Chaîne $idx" }
                out.add(
                    IptvChannel(
                        id = if (pendingTvgId.isNotEmpty()) "$pendingTvgId-$idx" else "ch-$idx",
                        tvgId = pendingTvgId,
                        name = name,
                        logo = if (pendingLogo.startsWith("http")) pendingLogo else "",
                        group = inferFrenchCategory(name, pendingGroup),
                        channelNumber = pendingChno ?: idx,
                        url = cleanUrl
                    )
                )
                pendingTvgId = ""
                pendingName = ""
                pendingLogo = ""
                pendingGroup = "Divers"
                pendingChno = null
            }
        }
        return out
    }

    private fun inferFrenchCategory(name: String, existingGroup: String): String {
        val lower = Normalizer.normalize(name.lowercase(), Normalizer.Form.NFD).replace(diacriticsRe, "")
        val rawG = Normalizer.normalize(existingGroup.lowercase(), Normalizer.Form.NFD).replace(diacriticsRe, "")
        return when {
            Regex("\\b(box office|canal\\s*play|ocs|tcm|paramount|13\\s*eme rue|13eme rue|action|polar|frisson|emotion|grand ecran|syfy|serie\\s*club|novelas|comedie|comedy central|starz|tf1 series|canal\\s*(?:\\+|plus)?\\s*(?:series|cinema|box office|grand ecran|action|emotion|family|premiere)|cine\\+|warner\\s*tv\\b)\\b").containsMatchIn(lower) -> "Cinéma & Séries"
            Regex("\\b(bfm\\s+(lille|lyon|paris|grand littoral|dici|cote d azur|marseille)|france 3\\s+(alpes|alsace|aquitaine|auvergne|basse|bourgogne|bretagne|centre|champagne|corse|franche|haute|languedoc|limousin|lorraine|midi|nord|paris|pays|picardie|poitou|provence|rhone|noa)|tv breizh|vosges tv|weo tv|telegrenoble|tl7|tv8 mont blanc)\\b").containsMatchIn(lower) -> "Régionales"
            Regex("\\b(bein|rmc sport|eurosport|dazn|multisports?|golf|tennis|rugby|l\\s*equipe|lequipe|infosport|sport|f1|moto\\s*gp|nba|ufc|foot|automoto|equidia|ligue\\s*1|canal\\s*(?:\\+|plus)?\\s*(?:sport|foot|formula|premier league|rugby|live|360))\\b").containsMatchIn(lower) || rawG.contains("sport") -> "Sport"
            Regex("\\b(gulli|nickelodeon|nick jr|cartoon|disney|piwi|tiji|canal j|canal\\+\\s*kids|teletoon|boomerang|boing|mangas|j-one|game one|toonami|kids|junior|okoo|gong|warner\\s*tv\\s*next|es1)\\b").containsMatchIn(lower) -> "Jeunesse"
            Regex("\\b(fashion tv|elle girl|my cuisine|myzen|luxe tv|kto|e!|e entertainment|bet\\b)\\b").containsMatchIn(lower) -> "Divertissement"
            Regex("\\b(bfm|cnews|c-news|lci|franceinfo|france info|france 24|euronews|bloomberg|cnn|cnbc|i24|lcp|public senat|cgtn|info|meteo)\\b").containsMatchIn(lower) -> "Info"
            Regex("\\b(nat geo|national geo|discovery|planete|rmc decouverte|histoire|ushuaia|animaux|science|trek|chasse|peche|crime district|investigation|museum|voyage|tlc|doc)\\b").containsMatchIn(lower) -> "Documentaire"
            Regex("\\b(mtv|nrj hits|trace|mezzo|mcm|melody|clubbing|rfm tv|m6 music|music|hits|vh1)\\b").containsMatchIn(lower) -> "Musique"
            Regex("\\b(tf\\s*1|tfi|france 2|france 3|france 4|france 5|arte|m6|w9|tmc|tfx|c8|c\\s*star|nrj 12|cherie?\\s*25|rmc life|rmc story|6ter|t18|novo\\s*19|canal\\+?|paris premiere|teva|rtl\\s*9|ab\\s*1|tv5\\s*monde|rts|la une|tipik)\\b").containsMatchIn(lower) -> "Généralistes"
            rawG.isNotBlank() && rawG != "france" && rawG != "general" -> existingGroup
            else -> "Divers"
        }
    }

    suspend fun loadEpgGuide(): EpgGuideData? = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        // Check fresh disk cache (2h TTL)
        if (epgCacheFile.exists()) {
            val cached = runCatching {
                val disk = json.decodeFromString<DiskEpgGuide>(epgCacheFile.readText(Charsets.UTF_8))
                if (now - disk.updatedAt < 2 * 60 * 60_000L) disk else null
            }.getOrNull()
            if (cached != null) return@withContext cached.toDomain()
        }

        // Download XMLTV FR guide
        val fetched = runCatching {
            val req = Request.Builder()
                .url("https://xmltvfr.fr/xmltv/xmltv_fr.xml.gz")
                .header("User-Agent", "Mozilla/5.0 GrinchTV/1.0")
                .build()
            val bytes = epgClient.newCall(req).execute().use { r ->
                if (!r.isSuccessful) return@use null
                r.body?.bytes()
            } ?: return@runCatching null
            parseXmltvGz(bytes, now)
        }.getOrNull()

        if (fetched != null) {
            runCatching {
                epgCacheFile.writeText(json.encodeToString(fetched), Charsets.UTF_8)
            }
            return@withContext fetched.toDomain()
        }

        // Fallback to stale disk cache if offline
        if (epgCacheFile.exists()) {
            runCatching {
                json.decodeFromString<DiskEpgGuide>(epgCacheFile.readText(Charsets.UTF_8)).toDomain()
            }.getOrNull()
        } else null
    }

    private fun parseXmltvGz(gzBytes: ByteArray, nowMs: Long): DiskEpgGuide {
        val windowStart = nowMs - 2 * 60 * 60_000L
        val windowEnd = nowMs + 16 * 60 * 60_000L
        val byChannel = HashMap<String, MutableList<DiskEpgProgram>>()
        val nameToId = HashMap<String, String>()
        val icons = HashMap<String, String>()

        val sdf = SimpleDateFormat("yyyyMMddHHmmss Z", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        fun parseTs(raw: String?): Long {
            if (raw.isNullOrBlank()) return 0L
            val normalized = if (raw.contains(' ')) raw.trim() else "${raw.trim()} +0000"
            return runCatching { sdf.parse(normalized)?.time ?: 0L }.getOrDefault(0L)
        }

        GZIPInputStream(ByteArrayInputStream(gzBytes)).use { gis ->
            val parser = Xml.newPullParser()
            parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
            parser.setInput(gis, "UTF-8")

            var event = parser.eventType
            var curChannelId = ""
            var curProgChannel = ""
            var curStart = 0L
            var curStop = 0L
            var curTitle = ""
            var curDesc = ""
            var curCat = ""
            var curIcon: String? = null
            var inChannel = false
            var inProg = false

            while (event != XmlPullParser.END_DOCUMENT) {
                when (event) {
                    XmlPullParser.START_TAG -> {
                        when (parser.name) {
                            "channel" -> {
                                inChannel = true
                                curChannelId = parser.getAttributeValue(null, "id").orEmpty()
                            }
                            "display-name" -> if (inChannel && curChannelId.isNotEmpty()) {
                                val text = safeNextText(parser).trim()
                                if (text.isNotEmpty()) {
                                    nameToId[normKey(text)] = curChannelId
                                }
                            }
                            "icon" -> {
                                val src = parser.getAttributeValue(null, "src")
                                if (!src.isNullOrBlank() && src.startsWith("http")) {
                                    if (inChannel && curChannelId.isNotEmpty() && !icons.containsKey(curChannelId)) {
                                        icons[curChannelId] = src
                                    } else if (inProg && curIcon == null) {
                                        curIcon = src
                                    }
                                }
                            }
                            "programme" -> {
                                inProg = true
                                curProgChannel = parser.getAttributeValue(null, "channel").orEmpty()
                                curStart = parseTs(parser.getAttributeValue(null, "start"))
                                curStop = parseTs(parser.getAttributeValue(null, "stop"))
                                curTitle = ""
                                curDesc = ""
                                curCat = ""
                                curIcon = null
                            }
                            "title" -> if (inProg && curTitle.isEmpty()) curTitle = safeNextText(parser).trim()
                            "desc" -> if (inProg && curDesc.isEmpty()) curDesc = safeNextText(parser).trim()
                            "category" -> if (inProg && curCat.isEmpty()) curCat = safeNextText(parser).trim()
                        }
                    }
                    XmlPullParser.END_TAG -> {
                        when (parser.name) {
                            "channel" -> {
                                inChannel = false
                                curChannelId = ""
                            }
                            "programme" -> {
                                if (inProg && curProgChannel.isNotEmpty() && curTitle.isNotEmpty() &&
                                    curStart > 0 && curStop > curStart &&
                                    curStop >= windowStart && curStart <= windowEnd
                                ) {
                                    byChannel.getOrPut(curProgChannel) { mutableListOf() }.add(
                                        DiskEpgProgram(
                                            channelId = curProgChannel,
                                            title = curTitle,
                                            description = curDesc,
                                            category = curCat,
                                            icon = curIcon,
                                            start = curStart,
                                            stop = curStop
                                        )
                                    )
                                }
                                inProg = false
                            }
                        }
                    }
                }
                event = parser.next()
            }
        }

        val sorted = byChannel.mapValues { (_, list) -> list.sortedBy { it.start } }
        return DiskEpgGuide(
            updatedAt = nowMs,
            byChannelId = sorted,
            channelNameToId = nameToId,
            iconByChannelId = icons
        )
    }

    private fun safeNextText(parser: XmlPullParser): String =
        runCatching { parser.nextText() }.getOrDefault("")

    private fun DiskEpgGuide.toDomain(): EpgGuideData = EpgGuideData(
        updatedAt = updatedAt,
        byChannelId = byChannelId.mapValues { (_, list) ->
            list.map { EpgProgramItem(it.channelId, it.title, it.description, it.category, it.icon, it.start, it.stop) }
        },
        channelNameToId = channelNameToId,
        iconByChannelId = iconByChannelId
    )

    private fun normKey(raw: String): String {
        val noDia = Normalizer.normalize(raw.lowercase(), Normalizer.Form.NFD).replace(diacriticsRe, "")
        return noDia.replace(noiseTagsRe, " ").replace(Regex("[^a-z0-9+]"), "")
    }

    fun resolveEpgChannelId(channel: IptvChannel, guide: EpgGuideData?): String? {
        if (guide == null) return null
        if (channel.tvgId.isNotBlank()) {
            if (guide.byChannelId.containsKey(channel.tvgId)) return channel.tvgId
            val stripped = channel.tvgId.substringBefore('@')
            if (guide.byChannelId.containsKey(stripped)) return stripped
        }
        val key = normKey(channel.name)
        manualEpgAliases[key]?.let { alias ->
            if (guide.byChannelId.containsKey(alias)) return alias
        }
        guide.channelNameToId[key]?.let { return it }
        val keyNoPlus = key.replace("+", "plus")
        guide.channelNameToId[keyNoPlus]?.let { return it }
        return null
    }

    fun getNowNext(channel: IptvChannel, guide: EpgGuideData?, effectiveNowMs: Long): EpgNowNext {
        val id = resolveEpgChannelId(channel, guide) ?: return EpgNowNext(null, null, 0f)
        val programs = guide?.byChannelId?.get(id) ?: return EpgNowNext(null, null, 0f)
        val currentIdx = programs.indexOfFirst { effectiveNowMs in it.start until it.stop }
        if (currentIdx == -1) {
            val next = programs.firstOrNull { it.start > effectiveNowMs }
            return EpgNowNext(null, next, 0f)
        }
        val current = programs[currentIdx]
        val next = programs.getOrNull(currentIdx + 1)
        val duration = (current.stop - current.start).coerceAtLeast(1L).toFloat()
        val progress = ((effectiveNowMs - current.start).toFloat() / duration).coerceIn(0f, 1f)
        return EpgNowNext(current, next, progress)
    }

    fun getChannelEpgLogo(channel: IptvChannel, guide: EpgGuideData?): String {
        val id = resolveEpgChannelId(channel, guide) ?: return ""
        return guide?.iconByChannelId?.get(id).orEmpty()
    }

    fun getTonightProgram(channel: IptvChannel, guide: EpgGuideData?, targetMs: Long): EpgProgramItem? {
        val id = resolveEpgChannelId(channel, guide) ?: return null
        val programs = guide?.byChannelId?.get(id) ?: return null
        return programs.firstOrNull { targetMs in it.start until it.stop }
            ?: programs.firstOrNull { it.start >= targetMs && it.start <= targetMs + 2 * 60 * 60_000L }
    }
}
