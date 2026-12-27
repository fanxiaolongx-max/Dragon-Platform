package com.example.newapp.shared.util

import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/** One published APK that is newer than the installed app. */
data class AppRelease(
    val version: String,
    val apkUrl: String,
    val apkName: String,
    val size: Long,
    /** Lower-case hex; empty when GitHub did not report a digest. */
    val sha256: String,
    val notes: String,
    val pageUrl: String
)

/** Pure logic of the Android in-app update: reading a GitHub release and comparing versions. */
object AppUpdate {
    const val LATEST_RELEASE_API = "https://api.github.com/repos/fanxiaolongx-max/Dragon-Platform/releases/latest"
    private const val DOWNLOAD_PREFIX = "https://github.com/fanxiaolongx-max/Dragon-Platform/releases/download/"
    private val apkName = Regex("""Dragon-Claw-(\d+(?:\.\d+)+)\.apk""")
    private val digest = Regex("""sha256:([0-9a-fA-F]{64})""")

    /** Numeric compare of dotted versions; anything after the numbers ("-dev", " (12)") is ignored. */
    fun compareVersions(a: String, b: String): Int {
        val left = parts(a)
        val right = parts(b)
        for (i in 0 until maxOf(left.size, right.size)) {
            val diff = left.getOrElse(i) { 0 }.compareTo(right.getOrElse(i) { 0 })
            if (diff != 0) return diff
        }
        return 0
    }

    private fun parts(version: String): List<Int> =
        Regex("""\d+(?:\.\d+)*""").find(version.trim().removePrefix("v"))?.value?.split('.')?.map { it.toIntOrNull() ?: 0 }.orEmpty()

    /** The release's APK when it is newer than [currentVersion]; null when up to date or when this release has no APK (yet). */
    fun findUpdate(releaseJson: String, currentVersion: String): AppRelease? {
        val root = DragonClawHelpers.lenientJson.parseToJsonElement(releaseJson).jsonObject
        fun text(key: String) = root[key]?.jsonPrimitive?.contentOrNull.orEmpty()
        for (element in root["assets"]?.jsonArray.orEmpty()) {
            val asset = element.jsonObject
            val name = asset["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val version = apkName.matchEntire(name)?.groupValues?.get(1) ?: continue
            val url = asset["browser_download_url"]?.jsonPrimitive?.contentOrNull.orEmpty()
            if (!url.startsWith(DOWNLOAD_PREFIX) || compareVersions(version, currentVersion) <= 0) return null
            return AppRelease(
                version = version,
                apkUrl = url,
                apkName = name,
                size = asset["size"]?.jsonPrimitive?.longOrNull ?: 0L,
                sha256 = digest.matchEntire(asset["digest"]?.jsonPrimitive?.contentOrNull.orEmpty())?.groupValues?.get(1)?.lowercase().orEmpty(),
                notes = plainNotes(text("body")),
                pageUrl = text("html_url")
            )
        }
        return null
    }

    /** Release notes as short plain lines: headings, links and commit noise removed. */
    fun plainNotes(markdown: String, maxLines: Int = 8): String = markdown.lineSequence()
        .map { it.trim() }
        .filter { it.isNotEmpty() && !it.startsWith("#") && !it.startsWith("<") && !it.contains("Full Changelog", ignoreCase = true) }
        .map { it.replace(Regex("""\[([^\]]+)]\([^)]*\)"""), "$1").replace(Regex("""\*\*|`"""), "") }
        .map { it.replace(Regex("""^[-*]\s+"""), "· ") }
        .take(maxLines)
        .joinToString("\n")
}
