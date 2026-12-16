package cn.studev.account

import dev.linen.ui.Choice
import dev.linen.ui.ConfirmDialog
import dev.linen.ui.Field
import dev.linen.ui.PasswordLabels
import dev.linen.ui.ProgressLine
import dev.linen.ui.EmptyState
import dev.linen.ui.ErrorNotice
import dev.linen.ui.Notice
import dev.linen.ui.PageHeader
import dev.linen.ui.ActionButton
import dev.linen.ui.ChoiceOption
import dev.linen.ui.KeyRow
import dev.linen.ui.Linen
import dev.linen.ui.TextAction
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.background
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.*
import cn.studev.app.QqAvatarImage
import cn.studev.world.CampusDay

/** The avatar Tencent shows for this QQ number, for checking it really is yours before registering. */
@Composable private fun QqPreview(qq: String) {
    if (!qqNumber.matches(qq)) return
    var requested by remember(qq) { mutableStateOf("") }
    LaunchedEffect(qq) {
        kotlinx.coroutines.delay(400)
        requested = qq
    }
    Row(Modifier.fillMaxWidth().testTag("qq-preview"), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        QqAvatarImage(requested, Modifier.size(36.dp), description = "QQ 头像") {
            Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceContainerHigh))
        }
        Column {
            Text("联系邮箱：$qq@qq.com", style = MaterialTheme.typography.bodyMedium)
            Text("请核对邮箱。通知和找回密码的邮件会发到这里。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@kotlinx.serialization.Serializable
internal data class PasswordLimits(val min: Int, val numericMin: Int, val max: Int) {
    val help get() = "密码至少 $min 位，纯数字至少 $numericMin 位。请勿使用学号或 QQ 号。"

    // Only new passwords are subject to this check. The server decides all other password rules.
    fun problem(value: String): String? = when {
        value.length < min -> "密码至少需要 $min 位。"
        value.length > max -> "密码最多 $max 位。"
        value.length < numericMin && value.all { it in '0'..'9' } -> "纯数字密码至少需要 $numericMin 位。"
        else -> null
    }
}

private enum class Input { Student, Password, Confirmation }
private class Issue(val field: Input, val detail: String)

@Composable private fun SecretField(
    label: String, value: String, enabled: Boolean, modifier: Modifier = Modifier,
    problem: String? = null, help: String? = null, onChange: (String) -> Unit,
) {
    Field(value, label, onChange, modifier, enabled = enabled, help = help, problem = problem,
        reveal = PasswordLabels("显示$label", "隐藏$label"))
}

@Composable fun AccountScreen(client: AccountClient, onBack: () -> Unit, onSignedIn: () -> Unit = {}) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val limits = remember(context) { context.assets.open("world/password.json").bufferedReader().use { Json.decodeFromString<PasswordLimits>(it.readText()) } }
    var user by remember { mutableStateOf<AccountUser?>(null) }
    var state by remember { mutableStateOf<AccountState?>(null) }
    var loaded by remember { mutableStateOf(false) }
    var register by rememberSaveable { mutableStateOf(false) }
    var agreed by rememberSaveable { mutableStateOf(false) }
    var section by rememberSaveable { mutableStateOf("profile") }
    var student by rememberSaveable { mutableStateOf("") }
    var realName by rememberSaveable { mutableStateOf("") }
    var nickname by rememberSaveable { mutableStateOf("") }
    var qq by rememberSaveable { mutableStateOf("") }
    var signature by rememberSaveable { mutableStateOf("") }
    // Secrets are never saved in instance state, logs or ordinary preferences.
    var password by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var newPassword by remember { mutableStateOf("") }
    var totp by remember { mutableStateOf("") }
    var loginFactorRequired by remember { mutableStateOf(false) }
    var secret by remember { mutableStateOf("") }
    var recovery by remember { mutableStateOf<List<String>>(emptyList()) }
    var devices by remember { mutableStateOf<List<AccountDevice>>(emptyList()) }
    var devicesFor by remember { mutableStateOf<String?>(null) }
    var devicesLoading by remember { mutableStateOf(false) }
    var devicesError by remember { mutableStateOf<String?>(null) }
    var verifying by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var issue by remember(register, section, user?.id) { mutableStateOf<Issue?>(null) }
    val targets = remember { Input.entries.associateWith { FocusRequester() } }
    fun input(field: Input) = Modifier.focusRequester(targets.getValue(field))
    fun problem(field: Input) = issue?.takeIf { it.field == field }?.detail
    fun validateNew(value: String): Boolean {
        val message = limits.problem(value)
        issue = when {
            message != null -> Issue(Input.Password, message)
            value != confirm -> Issue(Input.Confirmation, "两次输入的密码不一致。")
            else -> null
        }
        return issue == null
    }
    LaunchedEffect(issue, busy) {
        if (!busy) issue?.let { targets.getValue(it.field).requestFocus() }
    }
    var confirmOut by remember { mutableStateOf(false) }
    var revoke by remember { mutableStateOf<AccountDevice?>(null) }
    fun resetLoginFactor() {
        if (loginFactorRequired) notice = null
        loginFactorRequired = false
        totp = ""
    }
    fun showUser(fresh: AccountUser) {
        user = fresh
        student = fresh.studentId; realName = fresh.realName; nickname = fresh.nickname; signature = fresh.signature
    }
    fun showState(fresh: AccountState) {
        state = fresh; showUser(fresh.user)
    }
    suspend fun reload() {
        showState(client.state())
    }
    fun run(action: suspend () -> Unit) {
        if (busy) return
        busy = true; error = null; notice = null; issue = null
        scope.launch {
            try { action() }
            catch (failure: CancellationException) { throw failure }
            catch (failure: Exception) {
                if (failure is PlatformFailure && failure.code == "PASSWORD_POLICY" && (register || section == "security")) {
                    issue = Issue(Input.Password, failure.message ?: "请更换密码。")
                } else error = if (failure is PlatformFailure) failure.message else "连接未完成，请检查网络后重试。"
                if (failure is PlatformFailure && failure.status == 401 && failure.code in listOf("TOKEN_INVALID", "AUTH_REQUIRED", "REFRESH_REPLAYED")) {
                    client.forget(); user = null; state = null; devices = emptyList(); devicesFor = null
                }
            } finally { busy = false }
        }
    }
    suspend fun loadDevices() {
        if (devicesLoading) return
        val owner = user?.id ?: return
        devicesLoading = true; devicesError = null
        try {
            val found = client.devices()
            if (user?.id == owner) { devices = found; devicesFor = owner }
        } catch (failure: CancellationException) { throw failure }
        catch (failure: Exception) {
            devicesError = if (failure is PlatformFailure) failure.message else "暂时看不了登录设备，请再试一次。"
        } finally { devicesLoading = false }
    }
    LaunchedEffect(client) {
        try {
            val saved = client.current()
            if (saved != null) {
                showUser(saved); loaded = true; verifying = true
                reload()
            }
        }
        catch (failure: CancellationException) { throw failure }
        catch (failure: Exception) { error = if (failure is PlatformFailure) failure.message else "暂时打不开账号页，请再试一次。"; if (failure is PlatformFailure && failure.status == 401) { client.forget(); user = null } }
        finally { loaded = true; verifying = false }
    }
    LaunchedEffect(section, user?.id) { if (section == "devices" && user != null && devicesFor != user?.id) loadDevices() }
    Scaffold { padding ->
        Column(Modifier.fillMaxSize().padding(padding).imePadding().verticalScroll(rememberScrollState()).padding(Linen.Space.xl.dp), verticalArrangement = Arrangement.spacedBy(Linen.Space.l.dp)) {
            PageHeader(if (!loaded) "账号" else if (user == null) if (register) "注册 StuDev" else "登录 StuDev" else user!!.nickname,
                leading = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "返回") } },
                detail = if (!loaded) null else if (user == null) "每位同学都可以注册，所有设备共用一个账号。" else "学号 ${user!!.studentId} · ${when (user!!.role) { "owner" -> "站长"; "admin" -> "管理员"; else -> "用户" }}")
            if (!loaded) { ProgressLine("正在打开账号页…"); return@Column }
            error?.let { Notice(it, MaterialTheme.colorScheme.error) }
            notice?.let { Notice(it, MaterialTheme.colorScheme.primary) }
            if (verifying) ProgressLine("正在验证登录状态…")
            if (user != null && state == null && !verifying) TextAction("重试", { run { reload() } }, refresh = true)
            if (user == null) {
                Choice("账号入口", listOf(ChoiceOption("login", "登录"), ChoiceOption("register", "注册")), if (register) "register" else "login", enabled = !busy) { value -> register = value == "register"; password = ""; confirm = ""; resetLoginFactor(); error = null; notice = null }
                Field(student, "学号", { student = it.take(20); issue = null; resetLoginFactor() }, input(Input.Student), enabled = !busy, problem = problem(Input.Student))
                if (register) {
                    Field(realName, "真实姓名", { realName = it.take(40) }, enabled = !busy)
                    Field(nickname, "昵称（选填）", { nickname = it.take(40) }, help = "留空就用默认昵称。其他同学可以看到你的昵称、头像和签名。", enabled = !busy)
                    Field(qq, "联系 QQ", { qq = it.take(12) }, help = "用这个 QQ 邮箱收通知、找回密码或确认注销。也可以用它的 QQ 头像。", keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), enabled = !busy)
                    QqPreview(qq)
                }
                SecretField("密码", password, !busy, input(Input.Password), problem(Input.Password), limits.help.takeIf { register }) {
                    password = it; issue = null; resetLoginFactor()
                }
                if (register) {
                    SecretField("确认密码", confirm, !busy, input(Input.Confirmation), problem(Input.Confirmation)) { confirm = it; issue = null }
                    Text("学号被占用时，请联系管理员核实。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = agreed, onCheckedChange = { agreed = it }, enabled = !busy,
                            modifier = Modifier.semantics { contentDescription = "同意用户协议与隐私政策" })
                        Column(Modifier.weight(1f)) {
                            Text("我已阅读并同意《用户协议》与《隐私政策》，承诺不使用学校统一身份认证密码。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                TextAction("用户协议", { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$PLATFORM_ORIGIN/terms/"))) })
                                TextAction("隐私政策", { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$PLATFORM_ORIGIN/privacy/"))) })
                            }
                        }
                    }
                }
                else if (loginFactorRequired) Field(totp, "动态验证码或恢复码", { totp = it.take(64) }, enabled = !busy)
                if (busy) ProgressLine(if (register) "正在注册…" else "正在登录…")
                ActionButton(if (register) "创建账号" else "登录", go = true, modifier = Modifier.fillMaxWidth().testTag("account-submit"),
                    enabled = !busy && student.isNotBlank() && password.isNotBlank() &&
                    (if (register) realName.isNotBlank() && qq.isNotBlank() && confirm.isNotBlank() && agreed else !loginFactorRequired || totp.isNotBlank())) { run {
                    if (register) {
                        if (!validateNew(password)) return@run
                        client.register(student, realName, nickname, qq, password)
                        register = false; password = ""; confirm = ""; resetLoginFactor(); notice = "注册成功，请使用学号和密码登录。"
                    } else {
                        try {
                            showState(client.signIn(student, password, totp, "${Build.MANUFACTURER} ${Build.MODEL}"))
                        } catch (failure: PlatformFailure) {
                            if (failure.code != "MFA_REQUIRED") throw failure
                            loginFactorRequired = true
                            notice = "请输入认证器里的动态验证码，也可用一次性恢复码。"
                            return@run
                        }
                        section = "profile"; devices = emptyList(); devicesFor = null
                        password = ""; resetLoginFactor(); onSignedIn()
                    }
                } }
                if (!register) TextAction("忘记密码？发邮件找回", { run {
                    val id = student.trim().uppercase()
                    if (!Regex("[A-Z0-9]{6,20}").matches(id)) { issue = Issue(Input.Student, "请先填写学号。"); return@run }
                    client.request("/auth/password/forgot", buildJsonObject { put("studentId", id) })
                    notice = "如果这个学号有账号，重设链接已经发到它绑定的 QQ 邮箱，请在 30 分钟内打开。没收到的话看看垃圾箱。"
                } }, enabled = !busy)
            } else {
                Choice("账号设置", listOf(ChoiceOption("profile", "我的账号"), ChoiceOption("security", "账号安全"), ChoiceOption("devices", "登录设备")), section, enabled = !busy) { value -> section = value; password = ""; newPassword = ""; confirm = ""; totp = ""; secret = ""; recovery = emptyList() }
                if (state?.passwordChangeRequired == true || state?.enrollmentRequired == true) Text("请先在「账号安全」中${if (state?.passwordChangeRequired == true) "修改临时密码" else "绑定认证器"}，完成账号设置。", color = MaterialTheme.colorScheme.primary)
                when (section) {
                    "profile" -> {
                        // The same profile as the web: what the account is, read only; then the two things one may change.
                        val me = user!!
                        val incomplete = state?.profileRequired == true || !me.profileComplete
                        val blocked = state == null || state?.passwordChangeRequired == true || state?.enrollmentRequired == true || state?.mfaRequired == true
                        if (incomplete) {
                            Text("请补填学号和姓名。", color = MaterialTheme.colorScheme.primary)
                            if (me.studentId.isNotBlank()) dev.linen.ui.KeyRow("学号", student) else Field(student, "学号", { student = it.take(20) }, enabled = !busy)
                            if (me.realName.isNotBlank()) dev.linen.ui.KeyRow("真实姓名", realName) else Field(realName, "真实姓名", { realName = it.take(40) }, enabled = !busy)
                        }
                        Text("个人资料", style = MaterialTheme.typography.titleSmall)
                        listOf(
                            "学号" to me.studentId.ifBlank { "待补充" }, "姓名" to me.realName.ifBlank { "待补充" }, "昵称" to me.nickname,
                            "QQ 号" to me.qq, "联系邮箱" to me.email.ifBlank { "${me.qq}@qq.com" },
                        ).forEach { (key, value) -> KeyRow(key, value) }
                        for (membership in me.memberships) {
                            KeyRow("所在组织", listOf(membership.organizationName, membership.position).filter(String::isNotBlank).joinToString(" · "))
                        }
                        HorizontalDivider()
                        Field(nickname, "昵称（选填）", { nickname = it.take(40) }, hint = "留空使用默认昵称", enabled = !busy && !verifying && state != null)
                        Field(signature, "个人签名", { signature = it.take(120) }, hint = "在成员名册和个人名片上介绍自己（选填）", enabled = !busy && !verifying && state != null)
                        Text("成员可看到你的头像、昵称和签名。身份与联系方式仅本人和授权管理员可见。", style = MaterialTheme.typography.bodySmall)
                        ActionButton(if (incomplete) "确认并绑定身份" else "保存个人资料", go = true,
                            modifier = Modifier.align(Alignment.End), enabled = !busy && !blocked) { run {
                            client.request("/auth/profile", buildJsonObject { put("revision", me.revision); put("studentId", student); put("realName", realName); put("nickname", nickname); put("signature", signature) }, authenticated = true)
                            reload(); notice = "资料已保存。"
                        } }
                    }
                    "devices" -> {
                        Text("查看已登录的浏览器和应用，可让不再使用的设备退出。", style = MaterialTheme.typography.bodySmall)
                        when {
                            devicesLoading -> ProgressLine("正在读取设备…")
                            devicesError != null -> ErrorNotice(devicesError!!, "重试") { scope.launch { loadDevices() } }
                            else -> {
                                TextAction("刷新", { scope.launch { loadDevices() } }, refresh = true)
                                if (devicesFor != null && devices.isEmpty()) EmptyState("没有其他登录设备。")
                            }
                        }
                        for (device in devices) {
                            val created = runCatching { java.time.Instant.parse(device.createdAt).atZone(CampusDay.zone).format(java.time.format.DateTimeFormatter.ofPattern("yyyy年M月d日 HH:mm")) }.getOrDefault(device.createdAt)
                            KeyRow(null, device.deviceName + if (device.current) " · 当前设备" else "", "${if (device.kind == "cookie") "浏览器" else "应用"} · 登录于 $created", trailing = {
                                TextAction("退出", { revoke = device }, enabled = !busy, muted = true)
                            })
                        }
                    }
                    else -> {
                        Text("修改密码", style = MaterialTheme.typography.titleLarge)
                        SecretField("当前密码", password, !busy) { password = it }
                        SecretField("新密码", newPassword, !busy, input(Input.Password), problem(Input.Password), limits.help) { newPassword = it; issue = null }
                        SecretField("确认新密码", confirm, !busy, input(Input.Confirmation), problem(Input.Confirmation)) { confirm = it; issue = null }
                        if (user!!.totpEnabled) Field(totp, "动态验证码或恢复码", { totp = it.take(64) }, enabled = !busy)
                        ActionButton("修改密码并重新登录", go = true, enabled = !busy && password.isNotBlank() && newPassword.isNotBlank() && confirm.isNotBlank() && (!user!!.totpEnabled || totp.isNotBlank())) { run {
                            if (!validateNew(newPassword)) return@run
                            client.request("/auth/password", buildJsonObject { put("currentPassword", password); put("newPassword", newPassword); put("totp", totp) }, authenticated = true)
                            client.forget(); user = null; state = null; password = ""; newPassword = ""; confirm = ""; totp = ""; notice = "密码已修改，请重新登录。"
                        } }
                        HorizontalDivider()
                        Text("认证器验证", style = MaterialTheme.typography.titleLarge)
                        Text(if (user!!.totpEnabled) "重新登录或修改密码时，请输入动态验证码或一次性恢复码。" else "可用支持动态验证码的认证器。", style = MaterialTheme.typography.bodyMedium)
                        if (recovery.isNotEmpty()) {
                            Text("恢复码只显示这一次，请抄下来或存到安全的地方。每个恢复码只能用一次。", color = MaterialTheme.colorScheme.primary)
                            SelectionContainer { Text(recovery.joinToString("\n")) }
                            TextAction("我已保存恢复码", { recovery = emptyList() })
                        }
                        if (!user!!.totpEnabled) {
                            if (secret.isEmpty()) ActionButton("绑定认证器", enabled = !busy && password.isNotBlank() && state?.passwordChangeRequired != true) { run {
                                val reply = client.request("/auth/totp/setup", buildJsonObject { put("password", password) }, authenticated = true)
                                secret = reply.getValue("secret").jsonPrimitive.content; totp = ""
                            } }
                            else {
                                Text("在认证器中手动添加：名称 studev，类型基于时间，SHA1，6 位，每 30 秒更新。")
                                SelectionContainer { Text(secret, style = MaterialTheme.typography.bodyLarge) }
                                Field(totp, "认证器的 6 位动态码", { totp = it.take(6) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), enabled = !busy)
                                ActionButton("确认绑定", go = true, enabled = !busy && totp.length == 6) { run {
                                    val reply = client.request("/auth/totp/confirm", buildJsonObject { put("code", totp) }, authenticated = true)
                                    recovery = reply.getValue("recoveryCodes").jsonArray.map { it.jsonPrimitive.content }; secret = ""; totp = ""; password = ""; reload()
                                } }
                            }
                        } else if (user!!.role != "owner") ActionButton("解绑认证器并重新登录", enabled = !busy && password.isNotBlank() && totp.isNotBlank()) { run {
                            client.request("/auth/totp/disable", buildJsonObject { put("password", password); put("code", totp) }, authenticated = true)
                            client.forget(); user = null; state = null; password = ""; totp = ""; notice = "认证器已解绑，请重新登录。"
                        } }
                        if (user!!.role != "owner") {
                            HorizontalDivider()
                            Text("注销账号", style = MaterialTheme.typography.titleLarge)
                            Text("输入当前密码后，确认邮件会发到 ${user!!.email}。点邮件里的链接才会注销。注销后，账号和学号绑定都会删除，所有设备也会退出。此操作无法撤销。", style = MaterialTheme.typography.bodyMedium)
                            OutlinedButton(onClick = { run {
                                client.request("/auth/account/delete", buildJsonObject { put("password", password) }, authenticated = true)
                                password = ""; notice = "注销确认信已发到 ${user!!.email}，30 分钟内点信里的按钮完成注销。"
                            } }, enabled = !busy && password.isNotBlank()) { Text("发送注销确认信", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
                ActionButton("退出登录", enabled = !busy) { confirmOut = true }
            }
        }
    }
    if (confirmOut || revoke != null) ConfirmDialog(
        title = "退出${revoke?.deviceName ?: "此账号"}？", message = "这台设备退出后，需要重新登录。",
        accept = if (busy) "正在退出…" else "确认退出", cancel = "取消", busy = busy,
        onCancel = { confirmOut = false; revoke = null },
    ) {
        run {
            val target = revoke
            if (target == null) client.signOut() else client.revokeDevice(target.id)
            if (target == null || target.current) { client.forget(); user = null; state = null; devices = emptyList(); devicesFor = null } else devices = devices.filter { it.id != target.id }
            confirmOut = false; revoke = null
        }
    }
}
