package com.uoffice.desktop

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import app.tauri.Logger
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream

@TauriPlugin
class AndroidSystemPlugin(private val activity: Activity) : Plugin(activity) {
  @Volatile
  private var pendingApkFile: File? = null

  @Volatile
  private var awaitingInstallPermission: Boolean = false

  @Command
  fun installApk(invoke: Invoke) {
    try {
      val rawPath = invoke.getArgs().getString("filePath", "")?.trim().orEmpty()
      if (rawPath.isEmpty()) {
        invoke.reject("APK 文件路径不能为空")
        return
      }

      val sourceFile = File(rawPath).canonicalFile
      if (!sourceFile.isFile) {
        invoke.reject("未找到待安装的 APK 文件")
        return
      }
      if (!sourceFile.name.endsWith(".apk", ignoreCase = true)) {
        invoke.reject("仅允许安装 .apk 格式的更新包")
        return
      }
      if (!isWithinAllowedAppRoot(sourceFile)) {
        invoke.reject("拒绝安装应用私密目录之外的 APK 文件")
        return
      }
      if (!hasApkZipMagic(sourceFile)) {
        invoke.reject("更新包不是有效的 APK 文件（文件头校验失败）")
        return
      }

      val stagedApk = stageApkToProviderCache(sourceFile)

      activity.runOnUiThread {
        try {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
          ) {
            pendingApkFile = stagedApk
            awaitingInstallPermission = true

            val settingsIntent = Intent(
              Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
              Uri.parse("package:${activity.packageName}")
            ).apply {
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(settingsIntent)

            val res = JSObject().apply {
              put("status", "permission_required")
              put("message", "请在系统设置中允许安装未知应用，授权返回后将自动继续安装")
            }
            invoke.resolve(res)
            return@runOnUiThread
          }

          pendingApkFile = null
          awaitingInstallPermission = false
          launchApkInstaller(activity, stagedApk)

          val res = JSObject().apply {
            put("status", "installer_launched")
            put("message", "已唤起系统安装器，请按提示完成覆盖升级")
          }
          invoke.resolve(res)
        } catch (e: ActivityNotFoundException) {
          pendingApkFile = null
          awaitingInstallPermission = false
          invoke.reject("未找到可用的系统应用安装程序", e)
        } catch (e: Exception) {
          pendingApkFile = null
          awaitingInstallPermission = false
          invoke.reject(e.message ?: "唤起系统安装器失败", e)
        }
      }
    } catch (e: Exception) {
      invoke.reject(e.message ?: "准备 APK 安装包失败", e)
    }
  }

  @Command
  fun openExternalUrl(invoke: Invoke) {
    try {
      val rawUrl = invoke.getArgs().getString("url", "")?.trim().orEmpty()
      if (rawUrl.isEmpty() || rawUrl.length > 2048 || rawUrl.any { it.code < 0x20 || it.code == 0x7F }) {
        invoke.reject("无效的外部链接地址")
        return
      }

      val uri = Uri.parse(rawUrl)
      val scheme = uri.scheme?.lowercase()
      if ((scheme != "http" && scheme != "https") || uri.host.isNullOrBlank()) {
        invoke.reject("仅允许使用外部浏览器打开 http:// 或 https:// 链接")
        return
      }

      activity.runOnUiThread {
        try {
          val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            addCategory(Intent.CATEGORY_BROWSABLE)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          activity.startActivity(intent)
          invoke.resolve(JSObject().apply { put("ok", true) })
        } catch (e: ActivityNotFoundException) {
          invoke.reject("未找到可用的系统浏览器应用", e)
        } catch (e: Exception) {
          invoke.reject(e.message ?: "打开外部浏览器失败", e)
        }
      }
    } catch (e: Exception) {
      invoke.reject(e.message ?: "解析外部链接失败", e)
    }
  }

  @Command
  fun getNotificationPermissionStatus(invoke: Invoke) {
    try {
      ReminderStore.ensureNotificationChannel(activity.applicationContext)
      invoke.resolve(buildNotificationPermissionStatus(activity))
    } catch (e: Exception) {
      invoke.reject(e.message ?: "查询通知权限状态失败", e)
    }
  }

  @Command
  fun requestNotificationPermission(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val appCtx = activity.applicationContext
        ReminderStore.ensureNotificationChannel(appCtx)

        if (ReminderStore.isNotificationGranted(appCtx)) {
          invoke.resolve(buildNotificationPermissionStatus(activity))
          return@runOnUiThread
        }

        val appNotificationsEnabled = NotificationManagerCompat.from(appCtx).areNotificationsEnabled()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          val runtimeGranted = ContextCompat.checkSelfPermission(
            activity,
            Manifest.permission.POST_NOTIFICATIONS
          ) == PackageManager.PERMISSION_GRANTED

          if (runtimeGranted) {
            if (appNotificationsEnabled && ReminderStore.isChannelDisabled(appCtx)) {
              openChannelNotificationSettings()
            } else {
              openAppNotificationSettings()
            }
            invoke.resolve(buildNotificationPermissionStatus(activity))
            return@runOnUiThread
          }

          val prefs = appCtx.getSharedPreferences(ReminderStore.PREFS_NAME, Context.MODE_PRIVATE)
          val requestedBefore = prefs.getBoolean(KEY_POST_NOTIF_REQUESTED, false)
          val shouldShowRationale = ActivityCompat.shouldShowRequestPermissionRationale(
            activity,
            Manifest.permission.POST_NOTIFICATIONS
          )

          if (requestedBefore && !shouldShowRationale) {
            openAppNotificationSettings()
            invoke.resolve(buildNotificationPermissionStatus(activity))
            return@runOnUiThread
          }

          val shouldLaunchPrompt: Boolean
          synchronized(permissionLock) {
            pendingPermissionInvokes.add(invoke)
            if (permissionRequestInFlight) {
              shouldLaunchPrompt = false
            } else {
              permissionRequestInFlight = true
              pausedDuringPermissionDialog = false
              shouldLaunchPrompt = true
            }
          }

          if (!shouldLaunchPrompt) {
            return@runOnUiThread
          }

          try {
            ActivityCompat.requestPermissions(
              activity,
              arrayOf(Manifest.permission.POST_NOTIFICATIONS),
              REQ_POST_NOTIFICATIONS
            )
          } catch (e: Exception) {
            settlePendingPermissionRequestsWithError(e.message ?: "请求通知权限失败", e)
          }
          return@runOnUiThread
        }

        // Android 12 and below: no runtime POST_NOTIFICATIONS prompt.
        if (appNotificationsEnabled && ReminderStore.isChannelDisabled(appCtx)) {
          openChannelNotificationSettings()
        } else {
          openAppNotificationSettings()
        }
        invoke.resolve(buildNotificationPermissionStatus(activity))
      } catch (e: Exception) {
        invoke.reject(e.message ?: "请求通知权限失败", e)
      }
    }
  }

  @Command
  fun openExactAlarmSettings(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          val exactIntent = Intent(
            Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
            Uri.parse("package:${activity.packageName}")
          ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          try {
            activity.startActivity(exactIntent)
          } catch (_: ActivityNotFoundException) {
            openAppNotificationSettings()
          } catch (_: SecurityException) {
            openAppNotificationSettings()
          }
        }
        invoke.resolve(JSObject().apply { put("ok", true) })
      } catch (e: Exception) {
        invoke.reject(e.message ?: "打开精确闹钟设置失败", e)
      }
    }
  }

  @Command
  fun syncReminders(invoke: Invoke) {
    try {
      val args = invoke.getArgs()
      val pluginId = args.getString("pluginId", "")?.trim().orEmpty()
      if (!ReminderStore.isValidPluginId(pluginId)) {
        invoke.reject("无效的插件 ID")
        return
      }

      val arr = args.optJSONArray("reminders")
      val items = ArrayList<ReminderStore.StoredReminder>()
      if (arr != null) {
        val count = minOf(arr.length(), 64)
        for (i in 0 until count) {
          val obj = arr.optJSONObject(i) ?: continue
          val id = if (obj.isNull("id")) "" else obj.optString("id", "")
          val title = if (obj.isNull("title")) "" else obj.optString("title", "")
          val body = if (!obj.has("body") || obj.isNull("body")) null else obj.optString("body", "")
          val triggerAtMs = obj.optLong("triggerAtMs", 0L)
          val viewId = if (!obj.has("viewId") || obj.isNull("viewId")) null else obj.optString("viewId", "")
          val paramsObj = if (!obj.has("params") || obj.isNull("params")) null else obj.optJSONObject("params")
          val paramsJson = ReminderStore.sanitizeParamsObject(paramsObj)?.toString()

          items.add(
            ReminderStore.StoredReminder(
              pluginId = pluginId,
              id = id,
              title = title,
              body = body,
              triggerAtMs = triggerAtMs,
              viewId = viewId,
              paramsJson = paramsJson
            )
          )
        }
      }

      val outcome = ReminderStore.syncPluginBatch(activity.applicationContext, pluginId, items)
      val res = JSObject().apply {
        put("scheduled", outcome.scheduled)
        put("cancelled", outcome.cancelled)
        put("exactAlarmGranted", outcome.exactAlarmGranted)
      }
      invoke.resolve(res)
    } catch (e: Exception) {
      invoke.reject(e.message ?: "同步本地定时提醒失败", e)
    }
  }

  @Command
  fun cancelPluginReminders(invoke: Invoke) {
    try {
      val pluginId = invoke.getArgs().getString("pluginId", "")?.trim().orEmpty()
      if (!ReminderStore.isValidPluginId(pluginId)) {
        invoke.reject("无效的插件 ID")
        return
      }
      ReminderStore.cancelPlugin(activity.applicationContext, pluginId)
      invoke.resolve(JSObject().apply { put("ok", true) })
    } catch (e: Exception) {
      invoke.reject(e.message ?: "取消插件定时提醒失败", e)
    }
  }

  @Command
  fun consumeNotificationLaunchTarget(invoke: Invoke) {
    try {
      val target = ReminderStore.consumePendingLaunch()
      val res = JSObject()
      if (target != null) {
        res.put("target", JSObject.fromJSONObject(target))
      } else {
        res.put("target", JSONObject.NULL)
      }
      invoke.resolve(res)
    } catch (e: Exception) {
      invoke.reject(e.message ?: "读取通知跳转目标失败", e)
    }
  }

  @Command
  fun setSystemBars(invoke: Invoke) {
    try {
      val args = invoke.getArgs()
      val rawColor = args.getString("backgroundColor", "")?.trim().orEmpty()
      val isDark = args.getBoolean("isDark", false)
      if (!Regex("^#[0-9a-fA-F]{6}$").matches(rawColor)) {
        invoke.reject("无效的系统栏颜色值")
        return
      }
      val parsedColor = android.graphics.Color.parseColor(rawColor)
      (activity as? MainActivity)?.setSystemBarCanvas(parsedColor, isDark)
      invoke.resolve(JSObject().apply { put("ok", true) })
    } catch (e: Exception) {
      invoke.reject(e.message ?: "更新 Android 系统栏颜色失败", e)
    }
  }

  override fun onPause(activity: AppCompatActivity) {
    super.onPause(activity)
    synchronized(permissionLock) {
      if (permissionRequestInFlight) {
        pausedDuringPermissionDialog = true
      }
    }
  }

  override fun onResume(activity: AppCompatActivity) {
    super.onResume(activity)

    scheduleResumePermissionFallback(activity)

    if (!awaitingInstallPermission) return
    awaitingInstallPermission = false
    val apk = pendingApkFile
    pendingApkFile = null
    if (apk == null || !apk.isFile) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      !activity.packageManager.canRequestPackageInstalls()
    ) {
      return
    }
    try {
      launchApkInstaller(activity, apk)
    } catch (e: Exception) {
      Logger.error("AndroidSystemPlugin", "Failed to launch APK installer after permission grant", e)
    }
  }

  override fun onDestroy(activity: AppCompatActivity) {
    super.onDestroy(activity)
    settlePendingPermissionRequests(activity)
  }

  private fun openChannelNotificationSettings() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channelIntent = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
        putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
        putExtra(Settings.EXTRA_CHANNEL_ID, ReminderStore.CHANNEL_ID)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        activity.startActivity(channelIntent)
        return
      } catch (_: ActivityNotFoundException) {
        // Fall back to app notification settings
      } catch (_: SecurityException) {
        // Fall back to app notification settings
      }
    }
    openAppNotificationSettings()
  }

  private fun openAppNotificationSettings() {
    val notifIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
        putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    } else {
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
        data = Uri.parse("package:${activity.packageName}")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    try {
      activity.startActivity(notifIntent)
    } catch (_: ActivityNotFoundException) {
      val fallbackIntent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
        data = Uri.parse("package:${activity.packageName}")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      runCatching { activity.startActivity(fallbackIntent) }
    }
  }

  private fun isWithinAllowedAppRoot(canonicalTarget: File): Boolean {
    val allowedRoots = listOfNotNull(
      runCatching { activity.dataDir.canonicalFile }.getOrNull(),
      runCatching { activity.filesDir.canonicalFile }.getOrNull(),
      runCatching { activity.cacheDir.canonicalFile }.getOrNull()
    )
    val targetPath = canonicalTarget.path
    return allowedRoots.any { root ->
      val rootPrefix = if (root.path.endsWith(File.separator)) root.path else "${root.path}${File.separator}"
      targetPath.startsWith(rootPrefix)
    }
  }

  private fun hasApkZipMagic(file: File): Boolean {
    val header = ByteArray(4)
    val read = FileInputStream(file).use { it.read(header) }
    return read == 4 &&
      header[0] == 0x50.toByte() &&
      header[1] == 0x4B.toByte() &&
      header[2] == 0x03.toByte() &&
      header[3] == 0x04.toByte()
  }

  private fun sanitizeApkFileName(rawName: String): String {
    val cleaned = rawName.replace(Regex("[^A-Za-z0-9._-]"), "_").trimStart('.')
    val base = if (cleaned.isEmpty()) "update.apk" else cleaned
    return if (base.endsWith(".apk", ignoreCase = true)) base else "$base.apk"
  }

  private fun stageApkToProviderCache(sourceFile: File): File {
    val cacheUpdatesDir = File(activity.cacheDir, "uoffice-updates")
    if (!cacheUpdatesDir.exists()) {
      cacheUpdatesDir.mkdirs()
    }

    val safeName = sanitizeApkFileName(sourceFile.name)
    val targetFile = File(cacheUpdatesDir, safeName)

    // Clean up older staged APKs so cache storage stays bounded
    cacheUpdatesDir.listFiles()?.forEach { child ->
      if (child.isFile && child.canonicalPath != targetFile.canonicalPath) {
        runCatching { child.delete() }
      }
    }

    if (sourceFile.canonicalPath != targetFile.canonicalPath) {
      sourceFile.copyTo(targetFile, overwrite = true)
    }
    return targetFile
  }

  private fun launchApkInstaller(ctxActivity: Activity, stagedApk: File) {
    val authority = "${ctxActivity.packageName}.fileprovider"
    val contentUri = FileProvider.getUriForFile(ctxActivity, authority, stagedApk)
    val intent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(contentUri, "application/vnd.android.package-archive")
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    ctxActivity.startActivity(intent)
  }

  companion object {
    private const val REQ_POST_NOTIFICATIONS = 42031
    private const val KEY_POST_NOTIF_REQUESTED = "post_notifications_requested"
    private const val RESUME_FALLBACK_DELAY_MS = 250L

    private val permissionLock = Any()
    private val pendingPermissionInvokes = ArrayList<Invoke>()
    private var permissionRequestInFlight: Boolean = false
    private var pausedDuringPermissionDialog: Boolean = false
    private var resumeFallbackRunnable: Runnable? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    private fun buildNotificationPermissionStatus(context: Context): JSObject {
      val appCtx = context.applicationContext
      return JSObject().apply {
        put("supported", true)
        put("notificationGranted", ReminderStore.isNotificationGranted(appCtx))
        put("exactAlarmGranted", ReminderStore.canScheduleExactAlarms(appCtx))
        put("backgroundSupported", true)
      }
    }

    private fun cancelResumeFallbackLocked() {
      resumeFallbackRunnable?.let { mainHandler.removeCallbacks(it) }
      resumeFallbackRunnable = null
    }

    private fun scheduleResumePermissionFallback(context: Context) {
      val appCtx = context.applicationContext
      synchronized(permissionLock) {
        if (!permissionRequestInFlight || !pausedDuringPermissionDialog) return
        pausedDuringPermissionDialog = false
        cancelResumeFallbackLocked()
        val runnable = Runnable {
          settlePendingPermissionRequests(appCtx)
        }
        resumeFallbackRunnable = runnable
        mainHandler.postDelayed(runnable, RESUME_FALLBACK_DELAY_MS)
      }
    }

    private fun settlePendingPermissionRequests(context: Context) {
      val drained: List<Invoke>
      synchronized(permissionLock) {
        cancelResumeFallbackLocked()
        pausedDuringPermissionDialog = false
        permissionRequestInFlight = false
        if (pendingPermissionInvokes.isEmpty()) return
        drained = ArrayList(pendingPermissionInvokes)
        pendingPermissionInvokes.clear()
      }

      val status = buildNotificationPermissionStatus(context)
      for (pendingInvoke in drained) {
        runCatching { pendingInvoke.resolve(status) }
      }
    }

    private fun settlePendingPermissionRequestsWithError(message: String, err: Exception) {
      val drained: List<Invoke>
      synchronized(permissionLock) {
        cancelResumeFallbackLocked()
        pausedDuringPermissionDialog = false
        permissionRequestInFlight = false
        if (pendingPermissionInvokes.isEmpty()) return
        drained = ArrayList(pendingPermissionInvokes)
        pendingPermissionInvokes.clear()
      }

      for (pendingInvoke in drained) {
        runCatching { pendingInvoke.reject(message, err) }
      }
    }

    fun onPermissionResult(
      context: Context,
      requestCode: Int,
      permissions: Array<out String>,
      @Suppress("UNUSED_PARAMETER") grantResults: IntArray
    ) {
      if (requestCode != REQ_POST_NOTIFICATIONS) return
      if (permissions.isNotEmpty()) {
        context.applicationContext
          .getSharedPreferences(ReminderStore.PREFS_NAME, Context.MODE_PRIVATE)
          .edit()
          .putBoolean(KEY_POST_NOTIF_REQUESTED, true)
          .apply()
      }
      settlePendingPermissionRequests(context)
    }
  }
}
