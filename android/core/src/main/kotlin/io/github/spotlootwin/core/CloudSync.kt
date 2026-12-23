package io.github.spotlootwin.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URLEncoder

/** Where the account file lives. One implementation today: the user's Google Drive, hidden app folder. */
interface AccountStore {
    /** The file and a version tag, or null when this user has no file yet. */
    fun read(): Pair<String, String>?
    /** Writes the file. [version] is what [read] returned (null for a new file). */
    fun write(text: String, version: String?)
}

/**
 * Pull, merge, push. Returns the merged file, which the caller keeps as its local copy.
 * Safe to run at any time from any device: if nothing changed, nothing is written.
 */
fun syncAccount(local: AccountFile, store: AccountStore): AccountFile {
    val remote = store.read()
    val theirs = remote?.let { readAccount(it.first) }
    val merged = if (theirs == null) local else merge(local, theirs)
    if (theirs == null || merged != theirs) store.write(writeAccount(merged), remote?.second)
    return merged
}

/** HTTP in one function, so tests can stand in for Google. */
fun interface Http {
    /** Returns status code and body. */
    fun call(method: String, url: String, headers: Map<String, String>, body: ByteArray?): Pair<Int, String>
}

object UrlConnectionHttp : Http {
    override fun call(method: String, url: String, headers: Map<String, String>, body: ByteArray?): Pair<Int, String> {
        val c = java.net.URI(url).toURL().openConnection() as HttpURLConnection
        c.connectTimeout = 15_000; c.readTimeout = 30_000
        // HttpURLConnection has no PATCH; Google APIs accept POST with an override header.
        if (method == "PATCH") { c.requestMethod = "POST"; c.setRequestProperty("X-HTTP-Method-Override", "PATCH") } else c.requestMethod = method
        headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
        if (body != null) { c.doOutput = true; c.outputStream.use { it.write(body) } }
        val code = c.responseCode
        val text = (if (code >= 400) c.errorStream else c.inputStream)?.use { it.readBytes().decodeToString() } ?: ""
        return code to text
    }
}

class AuthExpired : IOException("Google sign-in needs renewing")

/**
 * The account file in the user's Google Drive app folder (scope drive.appdata: the app sees only its own hidden
 * folder, never the user's files, and Google classes it as non-sensitive). [token] gives a fresh access token.
 */
class DriveAppFolder(private val token: () -> String, private val http: Http = UrlConnectionHttp, val name: String = "spotlootwin-account.json") : AccountStore {
    private val api = "https://www.googleapis.com/drive/v3/files"
    private val upload = "https://www.googleapis.com/upload/drive/v3/files"
    private val json = Json { ignoreUnknownKeys = true }

    private fun call(method: String, url: String, body: ByteArray? = null, type: String? = null): String {
        val h = buildMap { put("Authorization", "Bearer ${token()}"); if (type != null) put("Content-Type", type) }
        val (code, text) = http.call(method, url, h, body)
        if (code == 401) throw AuthExpired()
        if (code !in 200..299) throw IOException("Google Drive answered $code")
        return text
    }

    private fun find(): Pair<String, String>? {
        val q = URLEncoder.encode("name = '$name' and trashed = false", "UTF-8")
        val list = json.parseToJsonElement(call("GET", "$api?spaces=appDataFolder&q=$q&fields=files(id,version)&orderBy=modifiedTime%20desc")) as JsonObject
        val f = (list["files"] as? JsonArray)?.firstOrNull() as? JsonObject ?: return null
        val id = (f["id"] as? JsonPrimitive)?.contentOrNull ?: return null
        return id to ((f["version"] as? JsonPrimitive)?.contentOrNull ?: "")
    }

    override fun read(): Pair<String, String>? {
        val (id, ver) = find() ?: return null
        return call("GET", "$api/$id?alt=media") to "$id@$ver"
    }

    override fun write(text: String, version: String?) {
        val id = version?.substringBefore('@') ?: find()?.first
        if (id != null) { call("PATCH", "$upload/$id?uploadType=media", text.encodeToByteArray(), "application/json"); return }
        val boundary = "slw" + System.nanoTime()
        val meta = """{"name":"$name","parents":["appDataFolder"],"mimeType":"application/json"}"""
        val body = "--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$meta\r\n--$boundary\r\nContent-Type: application/json\r\n\r\n$text\r\n--$boundary--\r\n"
        call("POST", "$upload?uploadType=multipart", body.encodeToByteArray(), "multipart/related; boundary=$boundary")
    }
}
