package top.hicancan.studev.account

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import javax.crypto.KeyGenerator

class AccountClientTest {
    private class Storage : AccountStorage {
        var value = StoredAccount(deviceId = "test-device-00000001")
        override suspend fun read() = value
        override suspend fun write(value: StoredAccount) { this.value = value }
    }
    private fun reply(access: String = "access-one", refresh: String = "refresh-one", family: String = "session-id") = PlatformReply(200, buildJsonObject {
        put("accessToken", access); put("refreshToken", refresh); put("expiresIn", 600); put("deviceSessionId", family)
        put("user", buildJsonObject { put("id", "user-id"); put("nickname", "测试成员"); put("studentId", "TEST123456"); put("totpEnabled", true) })
    })
    @Test fun signInPersistsTokensAndDeviceButNeverPasswordOrFactor() = runBlocking {
        val storage = Storage()
        val client = AccountClient(storage, PlatformTransport { path, body, bearer ->
            assertEquals("/auth/login", path); assertNull(bearer)
            assertEquals("test-device-00000001", body!!.getValue("deviceId").jsonPrimitive.content)
            assertEquals("123456", body.getValue("totp").jsonPrimitive.content)
            reply()
        }, now = { 1000 })
        assertEquals("测试成员", client.signIn("TEST123456", "secret-password", "123456", "测试手机").user.nickname)
        val persisted = accountJson.encodeToString(storage.value)
        assertFalse(persisted.contains("secret-password")); assertFalse(persisted.contains("\"totp\""))
        assertEquals(601000, storage.value.session!!.expiresAt)
    }
    @Test fun signInReturnsVerifiedSetupStateWithoutAnotherSessionRequest() = runBlocking {
        var calls = 0
        val client = AccountClient(Storage(), PlatformTransport { path, _, _ ->
            calls++; assertEquals("/auth/login", path)
            PlatformReply(200, JsonObject(reply().body + mapOf("passwordChangeRequired" to JsonPrimitive(true), "enrollmentRequired" to JsonPrimitive(true))))
        })
        val signedIn = client.signIn("TEST123456", "password", "", "device")
        assertTrue(signedIn.passwordChangeRequired); assertTrue(signedIn.enrollmentRequired)
        assertEquals(1, calls)
    }
    @Test fun concurrentExpiredRequestsRotateOnlyOnceAndUseNewAccess() = runBlocking {
        val storage = Storage()
        var refreshCount = 0
        val client = AccountClient(storage, PlatformTransport { path, body, bearer ->
            when (path) {
                "/auth/login" -> reply()
                "/auth/refresh" -> { refreshCount++; assertEquals("refresh-one", body!!.getValue("refreshToken").jsonPrimitive.content); reply("access-two", "refresh-two") }
                else -> { assertEquals("access-two", bearer); PlatformReply(200, buildJsonObject { put("ok", true) }) }
            }
        }, now = { 10_000 })
        client.signIn("TEST123456", "password", "", "device")
        storage.value = storage.value.copy(session = storage.value.session!!.copy(expiresAt = 1))
        coroutineScope { (1..8).map { async { client.request("/auth/devices", authenticated = true) } }.awaitAll() }
        assertEquals(1, refreshCount); assertEquals("refresh-two", storage.value.session!!.refreshToken)
    }
    @Test fun backgroundRefreshDoesNotCountAsUseAndForegroundSurvivesProcessRestart() = runBlocking {
        val storage = Storage(); var now = 1_000L
        val renewals = mutableListOf<Boolean>()
        val transport = PlatformTransport { path, body, bearer -> when (path) {
            "/auth/login" -> reply()
            "/auth/refresh" -> {
                renewals += body!!.getValue("foreground").jsonPrimitive.boolean
                assertEquals("refresh-${if (renewals.size == 1) "one" else "2"}", body.getValue("refreshToken").jsonPrimitive.content)
                reply("access-${renewals.size + 1}", "refresh-${renewals.size + 1}")
            }
            "/sync", "/auth/devices" -> {
                assertEquals("access-${renewals.size + 1}", bearer)
                PlatformReply(200, buildJsonObject {})
            }
            else -> error("Unexpected request: $path")
        } }
        val first = AccountClient(storage, transport, now = { now })
        first.signIn("TEST123456", "password", "", "device")
        now += 600_000
        first.request("/sync", buildJsonObject {}, authenticated = true, foreground = false)
        assertTrue(storage.value.session!!.renewalDeferred)
        now += 10_000
        val reopened = AccountClient(storage, transport, now = { now })
        assertEquals("user-id", reopened.current()?.id)
        reopened.request("/auth/devices", authenticated = true)
        assertEquals(listOf(false, true), renewals)
        assertEquals("session-id", storage.value.session?.deviceSessionId)
        assertFalse(storage.value.session!!.renewalDeferred)
    }
    @Test fun previousEncryptedAccountIgnoresRemovedTrustFieldWithoutLosingTheSession() {
        val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val cipher = AccountCipher { key }
        val existing = StoredAccount("legacy-device-id", AccountSession("access", "refresh", 1_000L, "family", AccountUser("id", "账号")))
        val encoded = accountJson.encodeToJsonElement(existing).jsonObject
        val old = JsonObject(encoded + ("trustedDevices" to buildJsonObject { put("TEST123456", "fixture-only") }))
        val restored = accountJson.decodeFromString<StoredAccount>(cipher.decrypt(cipher.encrypt(old.toString().toByteArray())).decodeToString())
        assertEquals(existing, restored)
        assertFalse(accountJson.encodeToString(restored).contains("trustedDevices"))
    }
    @Test fun coldStartupKeepsUnknownSeparateAndRestoresSignedInUserWithoutNetwork() = runBlocking {
        val savedUser = AccountUser("signed-in-user", "测试成员", qq = "123456789")
        val local = StoredAccount(session = AccountSession("access", "refresh", 0, "family", savedUser))
        val readable = CompletableDeferred<Unit>()
        val storage = object : AccountStorage {
            override suspend fun read(): StoredAccount { readable.await(); return local }
            override suspend fun write(value: StoredAccount) = error("Restore should not write to storage")
        }
        val client = AccountClient(storage, PlatformTransport { _, _, _ -> error("Restore should not use the network") })
        val loading = async { client.current() }
        assertEquals(AccountPresence.Loading, client.presence.value)
        readable.complete(Unit)
        assertEquals(savedUser, loading.await())
        assertEquals(AccountPresence.SignedIn(savedUser), client.presence.value)
    }
    @Test fun refreshKeepsStoredTicketAndPresenceWhileWaiting() = runBlocking {
        val storage = Storage()
        val refreshing = CompletableDeferred<Unit>()
        val replyReady = CompletableDeferred<Unit>()
        val client = AccountClient(storage, PlatformTransport { path, _, bearer -> when (path) {
            "/auth/login" -> reply()
            "/auth/refresh" -> {
                refreshing.complete(Unit)
                replyReady.await()
                reply("access-two", "refresh-two")
            }
            else -> { assertEquals("access-two", bearer); PlatformReply(200, buildJsonObject {}) }
        } })
        val user = client.signIn("TEST123456", "password", "", "device").user
        storage.value = storage.value.copy(session = storage.value.session!!.copy(expiresAt = 0))
        val request = async { client.request("/auth/devices", authenticated = true) }
        refreshing.await()
        assertEquals("refresh-one", storage.value.session?.refreshToken)
        assertEquals(AccountPresence.SignedIn(user), client.presence.value)
        assertEquals(user, client.current())
        replyReady.complete(Unit)
        request.await()
        assertEquals(AccountPresence.SignedIn(user), client.presence.value)
        assertEquals("refresh-two", storage.value.session?.refreshToken)
    }
    @Test fun unauthorizedAccessRetriesOnceWithRotatedToken() = runBlocking {
        val storage = Storage(); var calls = 0
        val client = AccountClient(storage, PlatformTransport { path, _, bearer -> when (path) {
            "/auth/login" -> reply()
            "/auth/refresh" -> reply("access-two", "refresh-two")
            else -> { calls++; PlatformReply(if (bearer == "access-one") 401 else 200, buildJsonObject { if (bearer == "access-one") put("error", buildJsonObject { put("code", "TOKEN_INVALID") }) }) }
        } })
        client.signIn("TEST123456", "password", "", "device")
        client.request("/auth/devices", authenticated = true)
        assertEquals(2, calls)
    }
    @Test fun lostRefreshKeepsTheTicketAndAsksAgainWithIt() = runBlocking {
        val storage = Storage(); val sent = mutableListOf<String>(); var online = false
        val client = AccountClient(storage, PlatformTransport { path, body, _ -> when {
            path == "/auth/login" -> reply()
            path == "/auth/refresh" -> { sent.add(body!!.getValue("refreshToken").jsonPrimitive.content); if (online) reply("access-two", "refresh-two") else throw java.io.IOException("test timeout") }
            else -> PlatformReply(200, buildJsonObject {})
        } })
        val user = client.signIn("TEST123456", "password", "", "device").user
        storage.value = storage.value.copy(session = storage.value.session!!.copy(expiresAt = 0))
        try { client.request("/auth/devices", authenticated = true); fail() } catch (_: java.io.IOException) { }
        assertEquals("refresh-one", storage.value.session?.refreshToken)
        assertEquals(AccountPresence.SignedIn(user), client.presence.value)
        online = true
        client.request("/auth/devices", authenticated = true)
        assertEquals(listOf("refresh-one", "refresh-one"), sent)
        assertEquals("refresh-two", storage.value.session?.refreshToken)
    }
    @Test fun refusedRefreshSignsOutAndIsNotAskedAgain() = runBlocking {
        val storage = Storage(); var refreshes = 0
        val client = AccountClient(storage, PlatformTransport { path, _, _ -> if (path == "/auth/login") reply() else {
            refreshes++; PlatformReply(401, buildJsonObject { put("error", buildJsonObject { put("code", "REFRESH_REPLAYED"); put("message", "检测到重复刷新，请重新登录此设备。") }) })
        } })
        client.signIn("TEST123456", "password", "", "device")
        storage.value = storage.value.copy(session = storage.value.session!!.copy(expiresAt = 0))
        try { client.request("/auth/devices", authenticated = true); fail() } catch (e: PlatformFailure) { assertEquals("REFRESH_REPLAYED", e.code) }
        assertNull(storage.value.session); assertEquals(AccountPresence.SignedOut, client.presence.value)
        try { client.request("/auth/devices", authenticated = true); fail() } catch (e: PlatformFailure) { assertEquals("AUTH_REQUIRED", e.code) }
        assertEquals(1, refreshes)
    }
    @Test fun invalidSecurityFactorsAreNotRefreshedOrReplayed() = runBlocking {
        for (code in listOf("PASSWORD_INVALID", "MFA_INVALID", "MFA_REPLAYED", "MFA_REQUIRED")) {
            val storage = Storage(); val calls = mutableListOf<String>()
            val client = AccountClient(storage, PlatformTransport { path, _, _ ->
                calls.add(path)
                if (path == "/auth/login") reply() else PlatformReply(401, buildJsonObject {
                    put("error", buildJsonObject { put("code", code); put("message", "请检查输入。") })
                })
            })
            client.signIn("TEST123456", "password", "", "device")
            try { client.request("/auth/password", buildJsonObject {}, authenticated = true); fail() }
            catch (failure: PlatformFailure) { assertEquals(code, failure.code) }
            assertEquals(listOf("/auth/login", "/auth/password"), calls)
            assertEquals("access-one", storage.value.session!!.accessToken)
        }
    }
    @Test fun signOutRevokesBeforeClearingAndKeepsStableDeviceId() = runBlocking {
        val storage = Storage(); var revoked = false
        val client = AccountClient(storage, PlatformTransport { path, _, bearer -> if (path == "/auth/login") reply() else { assertEquals("/auth/logout", path); assertEquals("access-one", bearer); revoked = true; PlatformReply(200, buildJsonObject {}) } })
        client.signIn("TEST123456", "password", "", "device"); client.signOut()
        assertTrue(revoked); assertNull(client.current()); assertEquals("test-device-00000001", storage.value.deviceId)
    }
    @Test fun cancelledOrKilledRefreshLeavesTheTicketForTheNextTry() = runBlocking {
        val storage = Storage(); val rotated = CompletableDeferred<Unit>(); val sent = mutableListOf<String>()
        val client = AccountClient(storage, PlatformTransport { path, body, _ ->
            if (path == "/auth/login") reply() else { sent.add(body!!.getValue("refreshToken").jsonPrimitive.content); rotated.complete(Unit); awaitCancellation() }
        })
        client.signIn("TEST123456", "password", "", "device")
        storage.value = storage.value.copy(session = storage.value.session!!.copy(expiresAt = 0))
        val request = launch { client.request("/auth/devices", authenticated = true) }
        rotated.await(); request.cancelAndJoin()
        // A new process reads only what is on disk, and asks again with the same ticket.
        val restarted = AccountClient(storage, PlatformTransport { path, body, _ ->
            if (path == "/auth/refresh") { sent.add(body!!.getValue("refreshToken").jsonPrimitive.content); reply("access-two", "refresh-two") } else PlatformReply(200, buildJsonObject {})
        })
        restarted.request("/auth/devices", authenticated = true)
        assertEquals(listOf("refresh-one", "refresh-one"), sent)
        assertEquals("refresh-two", storage.value.session?.refreshToken)
    }
    @Test fun failedMutationIsNeverRetriedAsANewlySignedInAccount() = runBlocking {
        val storage = Storage(); val sent = CompletableDeferred<Unit>(); val release = CompletableDeferred<Unit>()
        val tokensUsed = mutableListOf<String?>(); var logins = 0
        val client = AccountClient(storage, PlatformTransport { path, _, bearer -> when (path) {
            "/auth/login" -> { logins++; reply("access-$logins", "refresh-$logins", "family-$logins") }
            "/auth/devices" -> { tokensUsed.add(bearer); sent.complete(Unit); release.await(); PlatformReply(401, buildJsonObject { put("error", buildJsonObject { put("code", "TOKEN_INVALID") }) }) }
            else -> error("Unexpected request: $path")
        } })
        client.signIn("ACCOUNT1", "password", "", "device")
        val mutation = async { runCatching { client.request("/auth/devices", buildJsonObject {}, authenticated = true) } }
        sent.await(); client.signIn("ACCOUNT2", "password", "", "device"); release.complete(Unit)
        assertTrue(mutation.await().exceptionOrNull() is PlatformFailure)
        assertEquals(listOf("access-1"), tokensUsed)
        assertEquals("family-2", storage.value.session!!.deviceSessionId)
    }
    @Test fun delayedLogoutDoesNotEraseALaterSignIn() = runBlocking {
        val storage = Storage(); val sent = CompletableDeferred<Unit>(); val release = CompletableDeferred<Unit>(); var logins = 0
        val client = AccountClient(storage, PlatformTransport { path, _, bearer -> when (path) {
            "/auth/login" -> { logins++; reply("access-$logins", "refresh-$logins", "family-$logins") }
            "/auth/logout" -> { assertEquals("access-1", bearer); sent.complete(Unit); release.await(); PlatformReply(200, buildJsonObject {}) }
            else -> error("Unexpected request: $path")
        } })
        client.signIn("ACCOUNT1", "password", "", "device")
        val logout = async { client.signOut() }
        sent.await(); client.signIn("ACCOUNT2", "password", "", "device"); release.complete(Unit); logout.await()
        assertEquals("family-2", storage.value.session?.deviceSessionId)
    }
    @Test fun encryptionRoundTripsUsesFreshIvAndRejectsTamperingAndWrongKey() {
        val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val cipher = AccountCipher { key }
        val bytes = "test-access-and-refresh".toByteArray()
        val encrypted = cipher.encrypt(bytes)
        assertArrayEquals(bytes, cipher.decrypt(encrypted)); assertFalse(encrypted.contentEquals(cipher.encrypt(bytes)))
        assertFalse(encrypted.toString(Charsets.UTF_8).contains("test-access"))
        encrypted[15] = (encrypted[15].toInt() xor 1).toByte()
        try { cipher.decrypt(encrypted); fail() } catch (_: java.security.GeneralSecurityException) { }
        val wrong = AccountCipher { KeyGenerator.getInstance("AES").apply { init(256) }.generateKey() }
        try { wrong.decrypt(cipher.encrypt(bytes)); fail() } catch (_: java.security.GeneralSecurityException) { }
    }
}
