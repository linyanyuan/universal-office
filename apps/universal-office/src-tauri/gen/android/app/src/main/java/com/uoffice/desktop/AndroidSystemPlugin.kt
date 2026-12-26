package com.uoffice.desktop

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import app.tauri.Logger
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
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

  override fun onResume(activity: AppCompatActivity) {
    super.onResume(activity)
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
}
