package com.example.newapp.shared

import com.example.newapp.shared.util.AppUpdate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AppUpdateTest {
    private val base = "https://github.com/fanxiaolongx-max/Dragon-Platform/releases/download/v1.0.800"
    private val sha = "ab".repeat(32)
    private fun release(name: String = "Dragon-Claw-1.0.800.apk", url: String = "$base/$name", digest: String? = "sha256:$sha") = """
        {"tag_name":"v1.0.800","html_url":"https://github.com/x","body":"## New\n\n- **Faster** [chat](https://x)\n* Fix `crash`\n\n**Full Changelog**: https://x",
         "assets":[{"name":"latest.yml","size":3,"browser_download_url":"$base/latest.yml"},
                   {"name":"$name","size":2513660,"digest":${digest?.let { "\"$it\"" }},"browser_download_url":"$url"}]}"""

    @Test fun findsNewerApk() {
        val update = assertNotNull(AppUpdate.findUpdate(release(), "1.0.798"))
        assertEquals("1.0.800", update.version)
        assertEquals("$base/Dragon-Claw-1.0.800.apk", update.apkUrl)
        assertEquals(2513660L, update.size)
        assertEquals(sha, update.sha256)
        assertEquals("· Faster chat\n· Fix crash", update.notes)
    }
    @Test fun ignoresSameOlderOrMissingApk() {
        assertNull(AppUpdate.findUpdate(release(), "1.0.800"))
        assertNull(AppUpdate.findUpdate(release(), "1.0.801"))
        assertNull(AppUpdate.findUpdate(release(name = "Setup-1.0.800.exe"), "1.0.1"))
        assertNull(AppUpdate.findUpdate("""{"tag_name":"v1.0.800"}""", "1.0.1"))
    }
    @Test fun refusesDownloadsFromElsewhere() {
        assertNull(AppUpdate.findUpdate(release(url = "https://example.com/Dragon-Claw-1.0.800.apk"), "1.0.1"))
    }
    @Test fun missingDigestIsEmpty() {
        assertEquals("", assertNotNull(AppUpdate.findUpdate(release(digest = null), "1.0.1")).sha256)
    }
    @Test fun comparesNumerically() {
        assertTrue(AppUpdate.compareVersions("1.0.1000", "1.0.999") > 0)
        assertTrue(AppUpdate.compareVersions("v1.1", "1.0.999 (12)") > 0)
        assertEquals(0, AppUpdate.compareVersions("1.0.0-dev", "1"))
    }
}
