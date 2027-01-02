package com.ddt2501.arupa.chatbox

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.core.content.FileProvider
import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.FloatBuffer
import java.nio.LongBuffer
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class ArupaJepaBridge(private val context: Context) {

    companion object {
        private const val ENC_FILE = "arupa_jepa_v4_multihead_int8.onnx"
        private const val PRED_FILE = "arupa_jepa_v4_predictor.onnx"
        private const val TOK_FILE = "tokenizer.json"

        private const val ENC_SHA256 = "f01939e026bbff35cd7ac383cafa874c68ee3cda7bae4b19b96c3d9b89c61edb"
        private const val PRED_SHA256 = "eea6684f4639ca3fa9406edd66448e187a03a8876c18e7c9ad3f565ffba9735f"
        private const val TOK_SHA256 = "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39"

        private const val MAX_ENC_BYTES = 200L * 1024L * 1024L
        private const val MAX_PRED_BYTES = 24L * 1024L * 1024L
        private const val MAX_TOK_BYTES = 32L * 1024L * 1024L
        private const val MAX_APK_UPDATE_BYTES = 260L * 1024L * 1024L
        private const val COPY_BUF_BYTES = 64 * 1024
        private const val MAX_SEQ_LEN = 256
        private const val MAX_VOCAB_ID = 300_000L
        private const val MAX_REDIRECTS = 5
        private const val MAX_PENDING_JOBS = 32
        private val SHA256_HEX_REGEX = Regex("^[0-9a-f]{64}$")

        fun isTrustedUpdateHost(host: String?): Boolean {
            val h = host?.trim()?.lowercase() ?: return false
            if (h.isEmpty() || h.contains("..") || h.any { it.isWhitespace() }) return false
            if (h.all { it.isDigit() || it == '.' || it == ':' } || h.startsWith("[")) return false
            return h == "gitee.com"
                || h == "foruda.gitee.com"
                || h == "github.com"
                || h == "release-assets.githubusercontent.com"
                || h == "objects.githubusercontent.com"
        }

        fun isTrustedUpdateUrl(url: URL?): Boolean {
            if (url == null) return false
            if (!url.protocol.equals("https", ignoreCase = true)) return false
            if (!url.userInfo.isNullOrEmpty()) return false
            if (url.port != -1 && url.port != 443) return false
            return isTrustedUpdateHost(url.host)
        }
    }

    private val modelDir = File(context.filesDir, "jepa").apply {
        mkdirs()
        listFiles()?.forEach { f ->
            if (f.isFile && (f.name.contains(".part.") || f.name.contains(".bak."))) {
                runCatching { f.delete() }
            }
        }
    }

    private val worker = Executors.newSingleThreadExecutor()
    private val fileLock = Any()
    private val sessionLock = Any()

    private val initializingFlag = AtomicBoolean(false)
    private val downloadingFlag = AtomicBoolean(false)
    private val apkUpdatingFlag = AtomicBoolean(false)
    private val destroyedFlag = AtomicBoolean(false)

    private val updateDir = File(context.cacheDir, "updates").apply {
        mkdirs()
        listFiles()?.forEach { f ->
            if (f.isFile && (f.name.contains(".part.") || f.name.contains(".bak."))) {
                runCatching { f.delete() }
            }
        }
    }
    private val updateWorker = Executors.newSingleThreadExecutor()

    @Volatile
    private var activeUpdateConn: HttpURLConnection? = null

    @Volatile
    private var apkUpdateState = "idle"

    @Volatile
    private var apkDownloadedBytes = 0L

    @Volatile
    private var apkTotalBytes = 0L

    @Volatile
    private var apkUpdateError: String? = null

    @Volatile
    private var apkReadySha256: String? = null

    private data class JobEntry(val done: Boolean, val payload: String, val createdAtMs: Long)
    private val jobs = ConcurrentHashMap<String, JobEntry>()

    @Volatile
    private var readyFlag = false

    @Volatile
    private var lastLatencyMs = 0.0

    @Volatile
    private var lastInitReason: String? = null

    @Volatile
    private var lastDownloadError: String? = null

    @Volatile
    private var downloadedBytes = 0L

    @Volatile
    private var downloadStage = ""

    @Volatile
    private var cachedTokenizerRaw: String? = null

    @Volatile
    private var safeTopDp = 0

    @Volatile
    private var safeBottomDp = 0

    @Volatile
    private var safeLeftDp = 0

    @Volatile
    private var safeRightDp = 0

    fun updateSafeInsetsDp(top: Int, right: Int, bottom: Int, left: Int) {
        safeTopDp = top
        safeRightDp = right
        safeBottomDp = bottom
        safeLeftDp = left
    }

    @JavascriptInterface
    fun getSafeInsetsJson(): String {
        return JSONObject().apply {
            put("top", safeTopDp)
            put("right", safeRightDp)
            put("bottom", safeBottomDp)
            put("left", safeLeftDp)
        }.toString()
    }

    private var ortEnv: OrtEnvironment? = null
    private var encSession: OrtSession? = null
    private var predSession: OrtSession? = null

    fun shutdown() {
        if (!destroyedFlag.compareAndSet(false, true)) return
        cachedTokenizerRaw = null
        runCatching { activeUpdateConn?.disconnect() }
        activeUpdateConn = null
        runCatching { worker.shutdownNow() }
        runCatching { updateWorker.shutdownNow() }
        synchronized(sessionLock) {
            readyFlag = false
            runCatching { encSession?.close() }
            runCatching { predSession?.close() }
            encSession = null
            predSession = null
            ortEnv = null
        }
        jobs.clear()
    }

    private fun assetExists(relPath: String): Boolean {
        return try {
            context.assets.open(relPath).use { true }
        } catch (_: Exception) {
            false
        }
    }

    private fun hasBundledModels(): Boolean {
        return assetExists("jepa/$ENC_FILE") &&
            assetExists("jepa/$PRED_FILE") &&
            assetExists("jepa/$TOK_FILE")
    }

    private fun hasAllCachedFiles(): Boolean {
        synchronized(fileLock) {
            val enc = File(modelDir, ENC_FILE)
            val pred = File(modelDir, PRED_FILE)
            val tok = File(modelDir, TOK_FILE)
            return enc.isFile && enc.length() > 0L &&
                pred.isFile && pred.length() > 0L &&
                tok.isFile && tok.length() > 0L
        }
    }

    private fun cachedModelSizeMb(): Double {
        synchronized(fileLock) {
            var total = 0L
            for (name in listOf(ENC_FILE, PRED_FILE, TOK_FILE)) {
                val f = File(modelDir, name)
                if (f.isFile) total += f.length()
            }
            return total.toDouble() / (1024.0 * 1024.0)
        }
    }

    private fun sha256Stream(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(COPY_BUF_BYTES)
        FileInputStream(file).use { fis ->
            while (true) {
                val n = fis.read(buf)
                if (n <= 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun atomicReplace(partFile: File, destFile: File): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return try {
                Files.move(
                    partFile.toPath(),
                    destFile.toPath(),
                    StandardCopyOption.REPLACE_EXISTING,
                    StandardCopyOption.ATOMIC_MOVE,
                )
                true
            } catch (_: AtomicMoveNotSupportedException) {
                try {
                    Files.move(
                        partFile.toPath(),
                        destFile.toPath(),
                        StandardCopyOption.REPLACE_EXISTING,
                    )
                    true
                } catch (_: Exception) {
                    false
                }
            } catch (_: Exception) {
                false
            }
        }
        val parentDir = destFile.parentFile ?: modelDir
        val backup = if (destFile.exists()) File(parentDir, "${destFile.name}.bak.${System.nanoTime()}") else null
        if (backup != null && !destFile.renameTo(backup)) {
            return false
        }
        if (partFile.renameTo(destFile)) {
            backup?.delete()
            return true
        }
        if (backup != null && !destFile.exists()) {
            backup.renameTo(destFile)
        }
        return false
    }

    private fun streamCopyAndVerify(
        input: InputStream,
        destFile: File,
        expectedSha256: String,
        maxBytes: Long,
    ): Boolean {
        modelDir.mkdirs()
        val partFile = File(modelDir, "${destFile.name}.part.${System.nanoTime()}")
        return try {
            val digest = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(COPY_BUF_BYTES)
            var totalBytes = 0L
            FileOutputStream(partFile).use { fos ->
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    totalBytes += n
                    if (totalBytes > maxBytes) {
                        throw IllegalStateException("file-too-large")
                    }
                    digest.update(buf, 0, n)
                    fos.write(buf, 0, n)
                }
                fos.fd.sync()
            }
            if (totalBytes <= 0L) throw IllegalStateException("empty-file")
            val gotHash = digest.digest().joinToString("") { "%02x".format(it) }
            if (!gotHash.equals(expectedSha256, ignoreCase = true)) {
                throw IllegalStateException("hash-mismatch")
            }
            if (!atomicReplace(partFile, destFile)) {
                throw IllegalStateException("atomic-replace-failed")
            }
            true
        } catch (_: Exception) {
            runCatching { partFile.delete() }
            false
        }
    }

    private fun ensureAssetCachedLocked(name: String, expectedSha256: String, maxBytes: Long): File? {
        val target = File(modelDir, name)
        if (target.isFile && target.length() in 1L..maxBytes) {
            val got = try {
                sha256Stream(target)
            } catch (_: Exception) {
                ""
            }
            if (got.equals(expectedSha256, ignoreCase = true)) {
                return target
            }
            target.delete()
        }
        val rel = "jepa/$name"
        if (!assetExists(rel)) return null
        val copied = try {
            context.assets.open(rel).use { ins ->
                streamCopyAndVerify(ins, target, expectedSha256, maxBytes)
            }
        } catch (_: Exception) {
            false
        }
        return if (copied) target else null
    }

    private fun openHttpsFollowingRedirects(rawUrl: String): HttpURLConnection {
        var current = URL(rawUrl)
        for (hop in 0..MAX_REDIRECTS) {
            if (!current.protocol.equals("https", ignoreCase = true) || current.host.isNullOrBlank()) {
                throw SecurityException("only-https-allowed")
            }
            val conn = current.openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.connectTimeout = 20_000
                conn.readTimeout = 60_000
                conn.requestMethod = "GET"
                conn.setRequestProperty("User-Agent", "Arupa-Chatbox-Android/4.0.0-alpha.1")
                val code = conn.responseCode
                if (code in listOf(301, 302, 303, 307, 308)) {
                    val loc = conn.getHeaderField("Location")
                    conn.disconnect()
                    if (loc.isNullOrBlank()) throw IllegalStateException("empty-redirect")
                    current = URL(current, loc)
                    continue
                }
                if (code !in 200..299) {
                    conn.disconnect()
                    throw IllegalStateException("http-$code")
                }
                return conn
            } catch (e: Exception) {
                runCatching { conn.disconnect() }
                throw e
            }
        }
        throw IllegalStateException("too-many-redirects")
    }

    private fun downloadVerifiedHttpsMultiPartLocked(
        rawUrls: List<String>,
        name: String,
        expectedSha256: String,
        maxBytes: Long,
    ): String? {
        if (rawUrls.isEmpty() || rawUrls.size > 4) {
            return "$name 分片参数无效"
        }
        modelDir.mkdirs()
        val destFile = File(modelDir, name)
        val partFile = File(modelDir, "${destFile.name}.part.${System.nanoTime()}")
        var fileBytes = 0L
        var moved = false
        val bytesBefore = downloadedBytes
        return try {
            val digest = MessageDigest.getInstance("SHA-256")
            val buf = ByteArray(COPY_BUF_BYTES)
            FileOutputStream(partFile).use { fos ->
                for (rawUrl in rawUrls) {
                    var conn: HttpURLConnection? = null
                    try {
                        conn = openHttpsFollowingRedirects(rawUrl.trim())
                        val clen = conn.contentLengthLong
                        if (clen > 0L && clen > maxBytes - fileBytes) {
                            throw IllegalStateException("file-too-large")
                        }
                        conn.inputStream.use { ins ->
                            while (true) {
                                val n = ins.read(buf)
                                if (n == -1) break
                                if (n == 0) continue
                                fileBytes += n
                                if (fileBytes > maxBytes) {
                                    throw IllegalStateException("file-too-large")
                                }
                                downloadedBytes = bytesBefore + fileBytes
                                digest.update(buf, 0, n)
                                fos.write(buf, 0, n)
                            }
                        }
                    } finally {
                        runCatching { conn?.disconnect() }
                    }
                }
                fos.fd.sync()
            }
            if (fileBytes <= 0L) throw IllegalStateException("empty-file")
            val gotHash = digest.digest().joinToString("") { "%02x".format(it) }
            if (!gotHash.equals(expectedSha256, ignoreCase = true)) {
                downloadedBytes = bytesBefore
                return "$name SHA-256 校验失败"
            }
            if (!atomicReplace(partFile, destFile)) {
                downloadedBytes = bytesBefore
                return "$name 写入缓存失败"
            }
            moved = true
            null
        } catch (e: IllegalStateException) {
            downloadedBytes = bytesBefore
            if (e.message == "file-too-large") "$name 超出体积上限"
            else "下载 $name 失败（${e.message}）"
        } catch (e: Exception) {
            downloadedBytes = bytesBefore
            "下载 $name 失败（${e.message ?: e.javaClass.simpleName}）"
        } finally {
            if (!moved) runCatching { partFile.delete() }
        }
    }

    private fun downloadVerifiedHttpsLocked(rawUrl: String, name: String, expectedSha256: String, maxBytes: Long): String? {
        return downloadVerifiedHttpsMultiPartLocked(listOf(rawUrl), name, expectedSha256, maxBytes)
    }

    private fun buildStatusJson(): JSONObject {
        return JSONObject().apply {
            put("platform", "android")
            put("hasBundledAssets", hasBundledModels())
            put("hasCachedModels", hasAllCachedFiles())
            put("ready", readyFlag)
            put("initializing", initializingFlag.get())
            put("downloading", downloadingFlag.get())
            put("reason", lastInitReason ?: JSONObject.NULL)
            put("downloadError", lastDownloadError ?: JSONObject.NULL)
            put("downloadedMb", Math.round((downloadedBytes.toDouble() / 1048576.0) * 10.0) / 10.0)
            put("downloadStage", downloadStage)
            put("modelSizeMb", Math.round(cachedModelSizeMb() * 100.0) / 100.0)
            put("lastLatencyMs", Math.round(lastLatencyMs * 100.0) / 100.0)
        }
    }

    private fun pruneStaleJobs() {
        val now = System.currentTimeMillis()
        for ((k, v) in jobs) {
            if (now - v.createdAtMs > 120_000L) jobs.remove(k)
        }
        while (jobs.size > MAX_PENDING_JOBS) {
            val oldest = jobs.entries.minByOrNull { it.value.createdAtMs }?.key ?: break
            jobs.remove(oldest)
        }
    }

    private fun submitWorkerJob(task: () -> String): String {
        if (destroyedFlag.get()) {
            return JSONObject().apply { put("ok", false); put("error", "bridge-destroyed") }.toString()
        }
        pruneStaleJobs()
        val id = UUID.randomUUID().toString()
        jobs[id] = JobEntry(done = false, payload = "", createdAtMs = System.currentTimeMillis())
        try {
            worker.execute {
                val res = try {
                    task()
                } catch (_: Exception) {
                    JSONObject().apply { put("ok", false); put("error", "worker-failed") }.toString()
                }
                jobs[id] = JobEntry(done = true, payload = res, createdAtMs = System.currentTimeMillis())
            }
            return JSONObject().apply { put("ok", true); put("jobId", id) }.toString()
        } catch (_: Exception) {
            jobs.remove(id)
            return JSONObject().apply { put("ok", false); put("error", "worker-rejected") }.toString()
        }
    }

    @JavascriptInterface
    fun pollJobResultJson(jobId: String): String {
        val entry = jobs[jobId] ?: return JSONObject().apply {
            put("done", true)
            put("missing", true)
        }.toString()
        if (!entry.done) {
            return JSONObject().apply { put("done", false) }.toString()
        }
        jobs.remove(jobId)
        return JSONObject().apply {
            put("done", true)
            put("payload", entry.payload)
        }.toString()
    }

    @JavascriptInterface
    fun getStatusJson(): String {
        return buildStatusJson().toString()
    }

    @JavascriptInterface
    fun startInitJepaJson(): String {
        if (readyFlag || destroyedFlag.get()) return buildStatusJson().toString()
        if (initializingFlag.compareAndSet(false, true)) {
            try {
                worker.execute {
                    try {
                        initJepaInternal()
                    } finally {
                        initializingFlag.set(false)
                    }
                }
            } catch (_: Exception) {
                initializingFlag.set(false)
            }
        }
        return buildStatusJson().toString()
    }

    @JavascriptInterface
    fun initJepa(): String {
        return initJepaInternal().toString()
    }

    private fun initJepaInternal(): JSONObject {
        synchronized(fileLock) {
            if (readyFlag) return buildStatusJson()
            val tokFile = ensureAssetCachedLocked(TOK_FILE, TOK_SHA256, MAX_TOK_BYTES)
            val encFile = ensureAssetCachedLocked(ENC_FILE, ENC_SHA256, MAX_ENC_BYTES)
            val predFile = ensureAssetCachedLocked(PRED_FILE, PRED_SHA256, MAX_PRED_BYTES)
            if (tokFile == null || encFile == null || predFile == null) {
                readyFlag = false
                lastInitReason = "models-missing-or-unverified"
                return buildStatusJson()
            }
            return try {
                synchronized(sessionLock) {
                    if (!readyFlag && !destroyedFlag.get()) {
                        val env = ortEnv ?: OrtEnvironment.getEnvironment().also { ortEnv = it }
                        val opts = OrtSession.SessionOptions().apply {
                            setIntraOpNumThreads(4)
                        }
                        try {
                            val newEnc = env.createSession(encFile.absolutePath, opts)
                            val newPred = try {
                                env.createSession(predFile.absolutePath, opts)
                            } catch (e: Exception) {
                                runCatching { newEnc.close() }
                                throw e
                            }
                            encSession = newEnc
                            predSession = newPred
                            readyFlag = true
                            lastInitReason = null
                        } finally {
                            runCatching { opts.close() }
                        }
                    }
                }
                buildStatusJson()
            } catch (_: Exception) {
                readyFlag = false
                lastInitReason = "ort-init-failed"
                buildStatusJson()
            }
        }
    }

    @JavascriptInterface
    fun startDownloadModelsMultiPartJson(encPartsJson: String, predUrl: String, tokUrl: String): String {
        val partUrls = try {
            val arr = JSONArray(encPartsJson)
            if (arr.length() !in 1..4) return JSONObject().apply { put("ok", false); put("error", "分片列表数量无效") }.toString()
            val list = ArrayList<String>(arr.length())
            for (idx in 0 until arr.length()) {
                val raw = arr.opt(idx) as? String ?: return JSONObject().apply { put("ok", false); put("error", "分片元素必须为字符串") }.toString()
                val clean = raw.trim()
                if (clean.isEmpty()) return JSONObject().apply { put("ok", false); put("error", "分片 URL 不能为空") }.toString()
                list.add(clean)
            }
            list
        } catch (_: Exception) {
            return JSONObject().apply { put("ok", false); put("error", "分片参数解析失败") }.toString()
        }
        return triggerDownloadWorker { downloadModelsMultiPartInternal(partUrls, predUrl, tokUrl) }
    }

    @JavascriptInterface
    fun startDownloadModelsJson(encUrl: String, predUrl: String, tokUrl: String): String {
        return triggerDownloadWorker { downloadModelsMultiPartInternal(listOf(encUrl), predUrl, tokUrl) }
    }

    private fun triggerDownloadWorker(task: () -> JSONObject): String {
        if (destroyedFlag.get()) {
            return JSONObject().apply { put("ok", false); put("error", "bridge-destroyed") }.toString()
        }
        if (!downloadingFlag.compareAndSet(false, true)) {
            return JSONObject().apply {
                put("ok", true)
                put("downloading", true)
            }.toString()
        }
        lastDownloadError = null
        try {
            worker.execute {
                try {
                    val res = task()
                    if (!res.optBoolean("ok", false)) {
                        lastDownloadError = res.optString("error", "模型拉取失败")
                    }
                } finally {
                    downloadingFlag.set(false)
                }
            }
        } catch (_: Exception) {
            downloadingFlag.set(false)
            lastDownloadError = "后台线程忙"
            return JSONObject().apply { put("ok", false); put("error", "后台线程忙") }.toString()
        }
        return JSONObject().apply {
            put("ok", true)
            put("downloading", true)
        }.toString()
    }

    @JavascriptInterface
    fun downloadModelsFromUrlJson(encUrl: String, predUrl: String, tokUrl: String): String {
        if (!downloadingFlag.compareAndSet(false, true)) {
            return JSONObject().apply {
                put("ok", false)
                put("error", "正在下载模型中")
            }.toString()
        }
        lastDownloadError = null
        return try {
            val res = downloadModelsMultiPartInternal(listOf(encUrl), predUrl, tokUrl)
            if (!res.optBoolean("ok", false)) {
                lastDownloadError = res.optString("error", "模型拉取失败")
            }
            res.toString()
        } finally {
            downloadingFlag.set(false)
        }
    }

    private fun downloadModelsMultiPartInternal(encPartUrls: List<String>, predUrl: String, tokUrl: String): JSONObject {
        synchronized(fileLock) {
            downloadedBytes = 0L
            try {
                downloadStage = "校验分词器"
                if (ensureAssetCachedLocked(TOK_FILE, TOK_SHA256, MAX_TOK_BYTES) == null) {
                    val tokErr = downloadVerifiedHttpsLocked(tokUrl, TOK_FILE, TOK_SHA256, MAX_TOK_BYTES)
                    if (tokErr != null) {
                        return JSONObject().apply { put("ok", false); put("error", tokErr) }
                    }
                }
                downloadStage = "1/2 预测器 (3.3MB)"
                val predErr = downloadVerifiedHttpsLocked(predUrl, PRED_FILE, PRED_SHA256, MAX_PRED_BYTES)
                if (predErr != null) {
                    return JSONObject().apply { put("ok", false); put("error", predErr) }
                }
                downloadStage = "2/2 编码器 (144MB)"
                val encErr = downloadVerifiedHttpsMultiPartLocked(encPartUrls, ENC_FILE, ENC_SHA256, MAX_ENC_BYTES)
                if (encErr != null) {
                    return JSONObject().apply { put("ok", false); put("error", encErr) }
                }
                synchronized(sessionLock) {
                    runCatching { encSession?.close() }
                    runCatching { predSession?.close() }
                    encSession = null
                    predSession = null
                    readyFlag = false
                }
                lastDownloadError = null
                return JSONObject().apply {
                    put("ok", true)
                    put("status", buildStatusJson())
                }
            } finally {
                downloadStage = ""
            }
        }
    }

    @JavascriptInterface
    fun startPrepareTokenizerJson(): String {
        return submitWorkerJob {
            val raw = getTokenizerJson()
            if (raw.isEmpty()) {
                JSONObject().apply { put("ok", false); put("error", "tokenizer-missing") }.toString()
            } else {
                if (destroyedFlag.get()) {
                    JSONObject().apply { put("ok", false); put("error", "bridge-destroyed") }.toString()
                } else {
                    cachedTokenizerRaw = raw
                    JSONObject().apply { put("ok", true); put("length", raw.length) }.toString()
                }
            }
        }
    }

    @JavascriptInterface
    fun readTokenizerSlice(start: Int, end: Int): String {
        val raw = cachedTokenizerRaw ?: return ""
        val sStart = start.coerceIn(0, raw.length)
        val sEnd = end.coerceIn(sStart, raw.length)
        return raw.substring(sStart, sEnd)
    }

    @JavascriptInterface
    fun releaseTokenizerCache() {
        cachedTokenizerRaw = null
    }

    @JavascriptInterface
    fun startGetTokenizerJson(): String {
        return submitWorkerJob { getTokenizerJson() }
    }

    @JavascriptInterface
    fun getTokenizerJson(): String {
        synchronized(fileLock) {
            val tok = ensureAssetCachedLocked(TOK_FILE, TOK_SHA256, MAX_TOK_BYTES) ?: return ""
            return try {
                tok.readText(Charsets.UTF_8)
            } catch (_: Exception) {
                ""
            }
        }
    }

    private fun readLongArray(rawJson: String, minLen: Int, maxLen: Int, maxVal: Long): LongArray? {
        val arr = JSONArray(rawJson)
        if (arr.length() < minLen || arr.length() > maxLen) return null
        val out = LongArray(arr.length())
        for (idx in 0 until arr.length()) {
            val v = arr.getLong(idx)
            if (v < 0L || v > maxVal) return null
            out[idx] = v
        }
        return out
    }

    private fun readFloatArray(rawJson: String, expectedLen: Int): FloatArray? {
        val arr = JSONArray(rawJson)
        if (arr.length() != expectedLen) return null
        val out = FloatArray(expectedLen)
        for (idx in 0 until expectedLen) {
            val d = arr.getDouble(idx)
            if (!d.isFinite()) return null
            val f = d.toFloat()
            if (!f.isFinite()) return null
            out[idx] = f
        }
        return out
    }

    private fun extractFloatArray(result: OrtSession.Result, name: String): JSONArray? {
        val opt = result.get(name)
        if (!opt.isPresent) return null
        val tensor = opt.get() as? OnnxTensor ?: return null
        val fb = tensor.floatBuffer.duplicate()
        fb.rewind()
        val out = JSONArray()
        while (fb.hasRemaining()) {
            val v = fb.get().toDouble()
            if (!v.isFinite()) return null
            out.put(v)
        }
        return out
    }

    @JavascriptInterface
    fun startEncodeMultiHeadJson(idsJson: String, maskJson: String, d13Json: String): String {
        return submitWorkerJob { encodeMultiHeadJson(idsJson, maskJson, d13Json) }
    }

    @JavascriptInterface
    fun encodeMultiHeadJson(idsJson: String, maskJson: String, d13Json: String): String {
        return try {
            val ids = readLongArray(idsJson, 1, MAX_SEQ_LEN, MAX_VOCAB_ID)
                ?: return JSONObject().apply { put("ok", false); put("error", "invalid-ids") }.toString()
            val mask = readLongArray(maskJson, ids.size, ids.size, 1L)
                ?: return JSONObject().apply { put("ok", false); put("error", "invalid-mask") }.toString()
            val d13 = readFloatArray(d13Json, 13)
                ?: return JSONObject().apply { put("ok", false); put("error", "invalid-d13") }.toString()

            synchronized(sessionLock) {
                val env = ortEnv
                val enc = encSession
                if (!readyFlag || env == null || enc == null || destroyedFlag.get()) {
                    return JSONObject().apply { put("ok", false); put("error", "not-ready") }.toString()
                }
                val t0 = System.nanoTime()
                val seqLen = ids.size.toLong()
                var idsTensor: OnnxTensor? = null
                var maskTensor: OnnxTensor? = null
                var d13Tensor: OnnxTensor? = null
                var result: OrtSession.Result? = null
                try {
                    idsTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(ids), longArrayOf(1L, seqLen))
                    maskTensor = OnnxTensor.createTensor(env, LongBuffer.wrap(mask), longArrayOf(1L, seqLen))
                    d13Tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(d13), longArrayOf(1L, 13L))
                    val inputs = mapOf(
                        "input_ids" to idsTensor,
                        "attention_mask" to maskTensor,
                        "d_next_13" to d13Tensor,
                    )
                    result = enc.run(inputs)
                    val zStyle = extractFloatArray(result, "z_style")
                    val zSem = extractFloatArray(result, "z_sem")
                    val cleanedExits = extractFloatArray(result, "cleaned_exits")
                    val elapsedMs = (System.nanoTime() - t0) / 1_000_000.0
                    lastLatencyMs = elapsedMs
                    JSONObject().apply {
                        put("ok", zStyle != null && zSem != null && cleanedExits != null)
                        if (zStyle != null) put("zStyle", zStyle)
                        if (zSem != null) put("zSem", zSem)
                        if (cleanedExits != null) put("cleanedExits", cleanedExits)
                        put("latencyMs", Math.round(elapsedMs * 100.0) / 100.0)
                    }.toString()
                } finally {
                    runCatching { result?.close() }
                    runCatching { idsTensor?.close() }
                    runCatching { maskTensor?.close() }
                    runCatching { d13Tensor?.close() }
                }
            }
        } catch (_: Exception) {
            JSONObject().apply { put("ok", false); put("error", "encode-failed") }.toString()
        }
    }

    @JavascriptInterface
    fun startPredictPragmaticJson(hExitsJson: String, qExitsJson: String, dynSeqJson: String, dQ13Json: String): String {
        return submitWorkerJob { predictPragmaticJson(hExitsJson, qExitsJson, dynSeqJson, dQ13Json) }
    }

    @JavascriptInterface
    fun predictPragmaticJson(hExitsJson: String, qExitsJson: String, dynSeqJson: String, dQ13Json: String): String {
        return try {
            val hExits = readFloatArray(hExitsJson, 4 * 384)
                ?: return JSONObject().apply { put("ok", false); put("error", "invalid-h-exits") }.toString()
            val qExits = readFloatArray(qExitsJson, 4 * 384)
                ?: return JSONObject().apply { put("ok", false); put("error", "invalid-q-exits") }.toString()
            val dynSeq = readFloatArray(dynSeqJson, 4 * 13)
                ?: return JSONObject().apply { put("ok", false); put("error", "invalid-dyn-seq") }.toString()
            val dQ13 = readFloatArray(dQ13Json, 13)
                ?: return JSONObject().apply { put("ok", false); put("error", "invalid-dq13") }.toString()

            synchronized(sessionLock) {
                val env = ortEnv
                val pred = predSession
                if (!readyFlag || env == null || pred == null || destroyedFlag.get()) {
                    return JSONObject().apply { put("ok", false); put("error", "not-ready") }.toString()
                }
                val t0 = System.nanoTime()
                var hTensor: OnnxTensor? = null
                var qTensor: OnnxTensor? = null
                var dynTensor: OnnxTensor? = null
                var dQTensor: OnnxTensor? = null
                var result: OrtSession.Result? = null
                try {
                    hTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(hExits), longArrayOf(1L, 4L, 384L))
                    qTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(qExits), longArrayOf(1L, 4L, 384L))
                    dynTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(dynSeq), longArrayOf(1L, 4L, 13L))
                    dQTensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(dQ13), longArrayOf(1L, 13L))
                    val inputs = mapOf(
                        "h_cleaned_exits" to hTensor,
                        "q_cleaned_exits" to qTensor,
                        "dyn_seq_13" to dynTensor,
                        "d_q_13" to dQTensor,
                    )
                    result = pred.run(inputs)
                    val zPred = extractFloatArray(result, "z_pred")
                    val elapsedMs = (System.nanoTime() - t0) / 1_000_000.0
                    JSONObject().apply {
                        put("ok", zPred != null)
                        if (zPred != null) put("zPred", zPred)
                        put("latencyMs", Math.round(elapsedMs * 100.0) / 100.0)
                    }.toString()
                } finally {
                    runCatching { result?.close() }
                    runCatching { hTensor?.close() }
                    runCatching { qTensor?.close() }
                    runCatching { dynTensor?.close() }
                    runCatching { dQTensor?.close() }
                }
            }
        } catch (_: Exception) {
            JSONObject().apply { put("ok", false); put("error", "predict-failed") }.toString()
        }
    }

    private fun openTrustedUpdateHttps(rawUrl: String): HttpURLConnection {
        var current = URL(rawUrl.trim())
        for (hop in 0..MAX_REDIRECTS) {
            if (!isTrustedUpdateUrl(current)) {
                throw SecurityException("untrusted-update-host")
            }
            val conn = current.openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.connectTimeout = 20_000
                conn.readTimeout = 60_000
                conn.requestMethod = "GET"
                conn.setRequestProperty("User-Agent", "Arupa-Chatbox-Android/4.0.0-alpha.6")
                val code = conn.responseCode
                if (code in listOf(301, 302, 303, 307, 308)) {
                    val loc = conn.getHeaderField("Location")
                    conn.disconnect()
                    if (loc.isNullOrBlank()) throw IllegalStateException("empty-redirect")
                    current = URL(current, loc)
                    continue
                }
                if (code !in 200..299) {
                    conn.disconnect()
                    throw IllegalStateException("http-$code")
                }
                return conn
            } catch (e: Exception) {
                runCatching { conn.disconnect() }
                throw e
            }
        }
        throw IllegalStateException("too-many-redirects")
    }

    @JavascriptInterface
    fun getAppVersionJson(): String {
        return try {
            val pm = context.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(context.packageName, android.content.pm.PackageManager.PackageInfoFlags.of(0L))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(context.packageName, 0)
            }
            val vCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else {
                @Suppress("DEPRECATION")
                info.versionCode.toLong()
            }
            JSONObject().apply {
                put("ok", true)
                put("platform", "android")
                put("versionName", info.versionName ?: "4.0.0-alpha.6")
                put("versionCode", vCode)
            }.toString()
        } catch (_: Exception) {
            JSONObject().apply {
                put("ok", true)
                put("platform", "android")
                put("versionName", "4.0.0-alpha.6")
                put("versionCode", 4000001L)
            }.toString()
        }
    }

    @JavascriptInterface
    fun getApkUpdateStatusJson(): String {
        val destFile = File(updateDir, "arupa-update.apk")
        val ready = apkUpdateState == "ready" && destFile.isFile && destFile.length() > 0L
        val pct = if (apkTotalBytes > 0L) {
            Math.min(100, ((apkDownloadedBytes * 100L) / apkTotalBytes).toInt())
        } else 0
        return JSONObject().apply {
            put("state", apkUpdateState)
            put("downloadedBytes", apkDownloadedBytes)
            put("totalBytes", apkTotalBytes)
            put("percent", pct)
            put("error", apkUpdateError ?: JSONObject.NULL)
            put("readyToInstall", ready)
            put("sha256", apkReadySha256 ?: JSONObject.NULL)
        }.toString()
    }

    @JavascriptInterface
    fun startApkUpdateDownload(rawUrl: String?, expectedSha256: String?): String {
        if (destroyedFlag.get()) {
            return JSONObject().apply { put("ok", false); put("error", "bridge-destroyed") }.toString()
        }
        val cleanSha = (expectedSha256 ?: "").trim().lowercase()
        if (!SHA256_HEX_REGEX.matches(cleanSha)) {
            return JSONObject().apply { put("ok", false); put("error", "更新清单缺少有效 SHA-256 校验值") }.toString()
        }
        val urlText = (rawUrl ?: "").trim()
        val parsed = runCatching { URL(urlText) }.getOrNull()
        if (!isTrustedUpdateUrl(parsed)) {
            return JSONObject().apply { put("ok", false); put("error", "拒绝从非信任域名下载安装包") }.toString()
        }
        if (!apkUpdatingFlag.compareAndSet(false, true)) {
            return JSONObject().apply { put("ok", true); put("alreadyRunning", true) }.toString()
        }

        apkUpdateState = "downloading"
        apkDownloadedBytes = 0L
        apkTotalBytes = 0L
        apkUpdateError = null
        apkReadySha256 = null

        try {
            updateWorker.execute {
                val destFile = File(updateDir, "arupa-update.apk")
                val partFile = File(updateDir, "arupa-update.apk.part.${System.nanoTime()}")
                var moved = false
                try {
                    if (destroyedFlag.get()) throw IllegalStateException("bridge-destroyed")
                    updateDir.mkdirs()
                    val conn = openTrustedUpdateHttps(parsed!!.toString())
                    activeUpdateConn = conn
                    try {
                        val clen = conn.contentLengthLong
                        if (clen > MAX_APK_UPDATE_BYTES) {
                            throw IllegalStateException("file-too-large")
                        }
                        if (clen > 0L) apkTotalBytes = clen
                        val digest = MessageDigest.getInstance("SHA-256")
                        val buf = ByteArray(COPY_BUF_BYTES)
                        var totalRead = 0L
                        FileOutputStream(partFile).use { fos ->
                            conn.inputStream.use { ins ->
                                while (true) {
                                    if (destroyedFlag.get() || Thread.currentThread().isInterrupted) {
                                        throw IllegalStateException("bridge-destroyed")
                                    }
                                    val n = ins.read(buf)
                                    if (n == -1) break
                                    if (n == 0) continue
                                    totalRead += n
                                    if (totalRead > MAX_APK_UPDATE_BYTES) {
                                        throw IllegalStateException("file-too-large")
                                    }
                                    apkDownloadedBytes = totalRead
                                    digest.update(buf, 0, n)
                                    fos.write(buf, 0, n)
                                }
                            }
                            fos.fd.sync()
                        }
                        if (totalRead <= 0L) throw IllegalStateException("empty-file")
                        val gotHex = digest.digest().joinToString("") { "%02x".format(it) }
                        if (!gotHex.equals(cleanSha, ignoreCase = true)) {
                            throw SecurityException("sha256-mismatch")
                        }
                        if (!atomicReplace(partFile, destFile)) {
                            throw IllegalStateException("replace-failed")
                        }
                        moved = true
                        apkReadySha256 = cleanSha
                        apkUpdateState = "ready"
                    } finally {
                        if (activeUpdateConn === conn) activeUpdateConn = null
                        runCatching { conn.disconnect() }
                    }
                } catch (e: Exception) {
                    apkUpdateState = "error"
                    apkUpdateError = when (e.message) {
                        "sha256-mismatch" -> "安装包 SHA-256 校验未通过，已拦截并清理"
                        "untrusted-update-host" -> "重定向命中非信任域名，已拦截"
                        "file-too-large" -> "安装包超出 260MB 安全上限"
                        "bridge-destroyed" -> "后台下载已取消"
                        else -> "更新下载失败（${e.message ?: e.javaClass.simpleName}）"
                    }
                } finally {
                    if (!moved) runCatching { partFile.delete() }
                    apkUpdatingFlag.set(false)
                }
            }
        } catch (_: Exception) {
            apkUpdatingFlag.set(false)
            apkUpdateState = "error"
            apkUpdateError = "后台下载任务调度失败"
            return JSONObject().apply { put("ok", false); put("error", apkUpdateError) }.toString()
        }
        return JSONObject().apply { put("ok", true) }.toString()
    }

    @JavascriptInterface
    fun installDownloadedUpdateApk(): String {
        return try {
            val destFile = File(updateDir, "arupa-update.apk")
            if (!destFile.isFile || destFile.length() <= 0L || apkUpdateState != "ready") {
                return JSONObject().apply { put("ok", false); put("error", "更新包尚未下载就绪") }.toString()
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
                val permIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(permIntent)
                return JSONObject().apply {
                    put("ok", false)
                    put("needsPermission", true)
                    put("error", "请在系统设置开启「允许安装未知应用」后再次点击安装")
                }.toString()
            }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", destFile)
            val installIntent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(installIntent)
            JSONObject().apply { put("ok", true) }.toString()
        } catch (e: Exception) {
            JSONObject().apply {
                put("ok", false)
                put("error", "调起安装器失败: ${e.message ?: e.javaClass.simpleName}")
            }.toString()
        }
    }
}
