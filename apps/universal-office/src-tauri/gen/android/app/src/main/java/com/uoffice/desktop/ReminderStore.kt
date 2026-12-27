package com.uoffice.desktop

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom

object ReminderStore {
  const val PREFS_NAME = "uoffice_local_reminders_v1"
  private const val KEY_REMINDERS_MAP = "reminders_by_plugin"
  private const val KEY_LAUNCH_TOKEN = "launch_token"

  const val CHANNEL_ID = "uoffice_reminders_v2"
  const val ACTION_FIRE_REMINDER = "com.uoffice.desktop.ACTION_FIRE_REMINDER"
  const val REMINDER_URI_SCHEME = "uoffice-reminder"

  const val EXTRA_PLUGIN_ID = "uoffice_notif_plugin_id"
  const val EXTRA_REMINDER_ID = "uoffice_notif_reminder_id"
  const val EXTRA_VIEW_ID = "uoffice_notif_view_id"
  const val EXTRA_PARAMS_JSON = "uoffice_notif_params_json"
  const val EXTRA_LAUNCH_TOKEN = "uoffice_notif_launch_token"

  private const val MIN_FUTURE_LEAD_MS = 2_000L
  private const val IMMINENT_PAST_GRACE_MS = 1_000L
  private const val IMMINENT_EXISTING_PAST_MS = 2_000L
  private const val IMMINENT_CLAMP_LEAD_MS = 1_000L
  private const val RESCHEDULE_MISSED_DELAY_MS = 3_000L
  private const val EXPIRED_PRUNE_GRACE_MS = 15L * 60L * 1000L
  private const val MAX_REMINDERS_PER_PLUGIN = 64
  private const val MAX_TOTAL_REMINDERS = 256
  private const val MAX_PLUGIN_ID_LEN = 100
  private const val MAX_REMINDER_ID_LEN = 80
  private const val MAX_TITLE_LEN = 120
  private const val MAX_BODY_LEN = 240
  private const val MAX_VIEW_ID_LEN = 80
  private const val MAX_PARAMS_ENTRIES = 16
  private const val MAX_PARAM_KEY_LEN = 64
  private const val MAX_PARAM_VALUE_LEN = 256
  private const val LAUNCH_TOKEN_BYTES = 32
  private const val LAUNCH_TOKEN_HEX_LEN = LAUNCH_TOKEN_BYTES * 2

  private val PLUGIN_ID_REGEX = Regex("^[A-Za-z0-9._-]{1,100}$")
  private val HEX_TOKEN_REGEX = Regex("^[0-9a-f]{64}$")
  private val storeLock = Any()
  private val launchLock = Any()
  private val tokenLock = Any()

  @Volatile
  private var pendingLaunchTarget: JSONObject? = null

  data class StoredReminder(
    val pluginId: String,
    val id: String,
    val title: String,
    val body: String?,
    val triggerAtMs: Long,
    val viewId: String?,
    val paramsJson: String?
  )

  data class SyncOutcome(
    val scheduled: Int,
    val cancelled: Int,
    val exactAlarmGranted: Boolean
  )

  fun isValidPluginId(pluginId: String?): Boolean {
    if (pluginId.isNullOrEmpty() || pluginId.length > MAX_PLUGIN_ID_LEN) return false
    return PLUGIN_ID_REGEX.matches(pluginId)
  }

  private fun truncateCodePoints(text: String, maxCodePoints: Int): String {
    if (maxCodePoints <= 0 || text.isEmpty()) return ""
    val total = text.codePointCount(0, text.length)
    if (total <= maxCodePoints) return text
    val endIdx = text.offsetByCodePoints(0, maxCodePoints)
    return text.substring(0, endIdx)
  }

  fun sanitizeSingleLine(raw: String?, maxCodePoints: Int): String {
    if (raw.isNullOrEmpty() || maxCodePoints <= 0) return ""
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return ""

    val sb = StringBuilder(minOf(trimmed.length, maxCodePoints * 2))
    var prevSpace = false
    var cpCount = 0
    var i = 0
    while (i < trimmed.length && cpCount < maxCodePoints) {
      val cp = Character.codePointAt(trimmed, i)
      val charCount = Character.charCount(cp)
      val isControlOrWs = cp == '\r'.code || cp == '\n'.code || cp == '\t'.code ||
        cp < 0x20 || cp == 0x7F
      if (isControlOrWs || cp == ' '.code) {
        if (!prevSpace && sb.isNotEmpty()) {
          sb.append(' ')
          cpCount += 1
          prevSpace = true
        }
      } else {
        sb.appendCodePoint(cp)
        cpCount += 1
        prevSpace = false
      }
      i += charCount
    }
    return truncateCodePoints(sb.toString().trimEnd(), maxCodePoints)
  }

  fun sanitizeParamsObject(raw: JSONObject?): JSONObject? {
    if (raw == null) return null
    val cleaned = JSONObject()
    val keys = raw.keys()
    var count = 0
    while (keys.hasNext() && count < MAX_PARAMS_ENTRIES) {
      val key = keys.next()
      if (raw.isNull(key)) continue
      val cleanKey = sanitizeSingleLine(key, MAX_PARAM_KEY_LEN)
      if (cleanKey.isEmpty()) continue
      val rawVal = raw.opt(key)?.toString() ?: continue
      val cleanVal = sanitizeSingleLine(rawVal, MAX_PARAM_VALUE_LEN)
      cleaned.put(cleanKey, cleanVal)
      count += 1
    }
    return if (cleaned.length() > 0) cleaned else null
  }

  private fun getOrCreateLaunchToken(context: Context): String {
    val appCtx = context.applicationContext
    synchronized(tokenLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val existing = prefs.getString(KEY_LAUNCH_TOKEN, null)?.trim().orEmpty()
      if (existing.length == LAUNCH_TOKEN_HEX_LEN && HEX_TOKEN_REGEX.matches(existing)) {
        return existing
      }
      val bytes = ByteArray(LAUNCH_TOKEN_BYTES)
      SecureRandom().nextBytes(bytes)
      val hex = StringBuilder(LAUNCH_TOKEN_HEX_LEN)
      for (b in bytes) {
        hex.append(String.format("%02x", b.toInt() and 0xFF))
      }
      val token = hex.toString()
      prefs.edit().putString(KEY_LAUNCH_TOKEN, token).commit()
      return token
    }
  }

  private fun getStoredLaunchToken(context: Context): String? {
    val appCtx = context.applicationContext
    synchronized(tokenLock) {
      val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val existing = prefs.getString(KEY_LAUNCH_TOKEN, null)?.trim().orEmpty()
      return if (existing.length == LAUNCH_TOKEN_HEX_LEN && HEX_TOKEN_REGEX.matches(existing)) {
        existing
      } else {
        null
      }
    }
  }

  fun captureLaunchIntent(context: Context, intent: Intent?): Boolean {
    if (intent == null) return false
    if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false
    if (intent.data?.scheme != REMINDER_URI_SCHEME) return false

    val providedToken = intent.getStringExtra(EXTRA_LAUNCH_TOKEN)?.trim().orEmpty()
    val expectedToken = getStoredLaunchToken(context) ?: return false
    if (providedToken.length != LAUNCH_TOKEN_HEX_LEN) return false
    val tokenMatches = MessageDigest.isEqual(
      providedToken.toByteArray(Charsets.UTF_8),
      expectedToken.toByteArray(Charsets.UTF_8)
    )
    if (!tokenMatches) return false

    val pluginId = intent.getStringExtra(EXTRA_PLUGIN_ID)?.trim().orEmpty()
    if (!isValidPluginId(pluginId)) return false

    val viewId = sanitizeSingleLine(intent.getStringExtra(EXTRA_VIEW_ID), MAX_VIEW_ID_LEN)
      .ifEmpty { null }
    val rawParamsJson = intent.getStringExtra(EXTRA_PARAMS_JSON)?.trim().orEmpty()
    val paramsObj = if (rawParamsJson.isNotEmpty()) {
      runCatching { sanitizeParamsObject(JSONObject(rawParamsJson)) }.getOrNull()
    } else {
      null
    }

    val target = JSONObject().apply {
      put("pluginId", pluginId)
      if (viewId != null) {
        put("viewId", viewId)
      }
      if (paramsObj != null && paramsObj.length() > 0) {
        put("params", paramsObj)
      }
    }

    synchronized(launchLock) {
      pendingLaunchTarget = target
    }

    // Remove extras after capture so activity recreation cannot replay the tap target.
    intent.removeExtra(EXTRA_LAUNCH_TOKEN)
    intent.removeExtra(EXTRA_PLUGIN_ID)
    intent.removeExtra(EXTRA_VIEW_ID)
    intent.removeExtra(EXTRA_PARAMS_JSON)
    return true
  }

  fun consumePendingLaunch(): JSONObject? {
    synchronized(launchLock) {
      val current = pendingLaunchTarget
      pendingLaunchTarget = null
      return current
    }
  }

  fun requestCode(pluginId: String, id: String): Int {
    val digest = MessageDigest.getInstance("SHA-256")
      .digest("$pluginId::$id".toByteArray(Charsets.UTF_8))
    val raw = ((digest[0].toInt() and 0xFF) shl 24) or
      ((digest[1].toInt() and 0xFF) shl 16) or
      ((digest[2].toInt() and 0xFF) shl 8) or
      (digest[3].toInt() and 0xFF)
    val positive = raw and 0x7FFFFFFF
    return if (positive == 0) 1 else positive
  }

  fun canScheduleExactAlarms(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      return true
    }
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
      ?: return false
    return alarmManager.canScheduleExactAlarms()
  }

  fun isChannelDisabled(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    val appCtx = context.applicationContext
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      ?: return false
    val channel = nm.getNotificationChannel(CHANNEL_ID) ?: return false
    return channel.importance == NotificationManager.IMPORTANCE_NONE
  }

  fun isNotificationGranted(context: Context): Boolean {
    val appCtx = context.applicationContext
    if (!NotificationManagerCompat.from(appCtx).areNotificationsEnabled()) {
      return false
    }
    if (isChannelDisabled(appCtx)) {
      return false
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      return ContextCompat.checkSelfPermission(
        appCtx,
        Manifest.permission.POST_NOTIFICATIONS
      ) == PackageManager.PERMISSION_GRANTED
    }
    return true
  }

  fun ensureNotificationChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val appCtx = context.applicationContext
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return

    val channel = NotificationChannel(
      CHANNEL_ID,
      "待办与日程提醒",
      NotificationManager.IMPORTANCE_HIGH
    ).apply {
      description = "万能办公本地定时提醒与日程通知"
      enableLights(true)
      enableVibration(true)
      setShowBadge(true)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    nm.createNotificationChannel(channel)
  }

  fun syncPluginBatch(
    context: Context,
    pluginId: String,
    incoming: List<StoredReminder>
  ): SyncOutcome {
    require(isValidPluginId(pluginId)) { "Invalid pluginId" }
    val appCtx = context.applicationContext

    synchronized(storeLock) {
      ensureNotificationChannel(appCtx)
      val now = System.currentTimeMillis()
      val allByPlugin = loadAllLocked(appCtx)
      val existing = allByPlugin[pluginId].orEmpty()
      val existingById = existing.associateBy { it.id }

      val candidateList = ArrayList<StoredReminder>(minOf(incoming.size, MAX_REMINDERS_PER_PLUGIN))
      val seenIds = HashSet<String>()
      for (raw in incoming) {
        if (candidateList.size >= MAX_REMINDERS_PER_PLUGIN) break
        if (raw.triggerAtMs <= now - IMMINENT_PAST_GRACE_MS) continue
        val cleanId = sanitizeSingleLine(raw.id, MAX_REMINDER_ID_LEN)
        val cleanTitle = sanitizeSingleLine(raw.title, MAX_TITLE_LEN)
        if (cleanId.isEmpty() || cleanTitle.isEmpty()) continue
        if (!seenIds.add(cleanId)) continue

        val clampedTriggerAt = maxOf(raw.triggerAtMs, now + IMMINENT_CLAMP_LEAD_MS)
        val cleanBody = sanitizeSingleLine(raw.body, MAX_BODY_LEN).ifEmpty { null }
        val cleanViewId = sanitizeSingleLine(raw.viewId, MAX_VIEW_ID_LEN).ifEmpty { null }
        val cleanParamsJson = raw.paramsJson?.takeIf { it.isNotBlank() }?.let { jsonStr ->
          runCatching { sanitizeParamsObject(JSONObject(jsonStr))?.toString() }.getOrNull()
        }

        val prev = existingById[cleanId]
        val finalTriggerAt = if (
          prev != null &&
          prev.triggerAtMs in (now - IMMINENT_EXISTING_PAST_MS)..(now + MIN_FUTURE_LEAD_MS) &&
          raw.triggerAtMs == prev.triggerAtMs
        ) {
          prev.triggerAtMs
        } else {
          clampedTriggerAt
        }

        candidateList.add(
          StoredReminder(
            pluginId = pluginId,
            id = cleanId,
            title = cleanTitle,
            body = cleanBody,
            triggerAtMs = finalTriggerAt,
            viewId = cleanViewId,
            paramsJson = cleanParamsJson
          )
        )
      }

      // Preserve any existing imminent reminder within (now - 2s)..(now + 2s) so sync does not cancel an alarm about to fire.
      val preservedImminent = ArrayList<StoredReminder>()
      val candidateById = candidateList.associateBy { it.id }
      var cancelled = 0
      for (old in existing) {
        val replacement = candidateById[old.id]
        if (replacement == null) {
          if (old.triggerAtMs in (now - IMMINENT_EXISTING_PAST_MS)..(now + MIN_FUTURE_LEAD_MS)) {
            preservedImminent.add(old)
          } else {
            cancelAlarm(appCtx, pluginId, old.id)
            cancelled += 1
          }
        } else if (replacement != old) {
          val isImminentSameTime =
            old.triggerAtMs in (now - IMMINENT_EXISTING_PAST_MS)..(now + MIN_FUTURE_LEAD_MS) &&
              replacement.triggerAtMs == old.triggerAtMs
          if (!isImminentSameTime) {
            cancelAlarm(appCtx, pluginId, old.id)
          }
        }
      }

      // Combine candidates and preserved imminent items (respecting per-plugin cap).
      val desiredForPlugin = ArrayList<StoredReminder>(MAX_REMINDERS_PER_PLUGIN)
      for (item in preservedImminent) {
        if (desiredForPlugin.size < MAX_REMINDERS_PER_PLUGIN) {
          desiredForPlugin.add(item)
        }
      }
      for (item in candidateList) {
        if (desiredForPlugin.size < MAX_REMINDERS_PER_PLUGIN) {
          desiredForPlugin.add(item)
        }
      }

      // Enforce global MAX_TOTAL_REMINDERS across all plugins, keeping earliest triggers.
      val globalPool = ArrayList<StoredReminder>()
      for ((otherPluginId, items) in allByPlugin) {
        if (otherPluginId != pluginId) {
          globalPool.addAll(items)
        }
      }
      globalPool.addAll(desiredForPlugin)
      globalPool.sortBy { it.triggerAtMs }

      val keptGlobal = if (globalPool.size > MAX_TOTAL_REMINDERS) {
        val evicted = globalPool.subList(MAX_TOTAL_REMINDERS, globalPool.size)
        for (ev in evicted) {
          cancelAlarm(appCtx, ev.pluginId, ev.id)
          if (ev.pluginId == pluginId && existingById.containsKey(ev.id)) {
            cancelled += 1
          }
        }
        globalPool.subList(0, MAX_TOTAL_REMINDERS)
      } else {
        globalPool
      }

      val nextAllByPlugin = LinkedHashMap<String, MutableList<StoredReminder>>()
      val keptForCurrentPlugin = ArrayList<StoredReminder>()
      for (item in keptGlobal) {
        if (item.pluginId == pluginId) {
          keptForCurrentPlugin.add(item)
        } else {
          nextAllByPlugin.getOrPut(item.pluginId) { ArrayList() }.add(item)
        }
      }

      // Schedule alarms first and persist ONLY reminders that actually scheduled (no phantom entries).
      val preservedIds = preservedImminent.map { it.id }.toHashSet()
      val scheduledForPlugin = ArrayList<StoredReminder>(keptForCurrentPlugin.size)
      var scheduled = 0
      for (item in keptForCurrentPlugin) {
        if (preservedIds.contains(item.id)) {
          scheduledForPlugin.add(item)
          continue
        }
        val prev = existingById[item.id]
        val keepExistingImminentAlarm =
          prev != null &&
            prev.triggerAtMs in (now - IMMINENT_EXISTING_PAST_MS)..(now + MIN_FUTURE_LEAD_MS) &&
            item.triggerAtMs == prev.triggerAtMs
        if (keepExistingImminentAlarm) {
          scheduledForPlugin.add(item)
          scheduled += 1
          continue
        }
        if (scheduleAlarm(appCtx, item, item.triggerAtMs)) {
          scheduledForPlugin.add(item)
          scheduled += 1
        }
      }

      if (scheduledForPlugin.isNotEmpty()) {
        nextAllByPlugin[pluginId] = scheduledForPlugin
      }
      saveAllLocked(appCtx, nextAllByPlugin)

      return SyncOutcome(
        scheduled = scheduled,
        cancelled = cancelled,
        exactAlarmGranted = canScheduleExactAlarms(appCtx)
      )
    }
  }

  fun cancelPlugin(context: Context, pluginId: String): Int {
    if (!isValidPluginId(pluginId)) return 0
    val appCtx = context.applicationContext

    synchronized(storeLock) {
      val allByPlugin = loadAllLocked(appCtx)
      val removed = allByPlugin.remove(pluginId).orEmpty()
      val nmCompat = NotificationManagerCompat.from(appCtx)
      for (old in removed) {
        cancelAlarm(appCtx, pluginId, old.id)
        runCatching { nmCompat.cancel(requestCode(pluginId, old.id)) }
      }
      saveAllLocked(appCtx, allByPlugin)
      return removed.size
    }
  }

  fun takeAndRemoveReminder(
    context: Context,
    pluginId: String,
    reminderId: String
  ): StoredReminder? {
    if (!isValidPluginId(pluginId) || reminderId.isBlank()) return null
    val appCtx = context.applicationContext

    synchronized(storeLock) {
      val allByPlugin = loadAllLocked(appCtx)
      val list = allByPlugin[pluginId] ?: return null
      val idx = list.indexOfFirst { it.id == reminderId }
      if (idx < 0) return null

      val found = list[idx]
      val remaining = list.toMutableList().apply { removeAt(idx) }
      if (remaining.isEmpty()) {
        allByPlugin.remove(pluginId)
      } else {
        allByPlugin[pluginId] = remaining
      }
      saveAllLocked(appCtx, allByPlugin)
      return found
    }
  }

  fun rescheduleAll(context: Context) {
    val appCtx = context.applicationContext

    synchronized(storeLock) {
      ensureNotificationChannel(appCtx)
      val now = System.currentTimeMillis()
      val allByPlugin = loadAllLocked(appCtx)
      if (allByPlugin.isEmpty()) return

      val candidates = ArrayList<StoredReminder>()
      for ((pluginId, items) in allByPlugin) {
        if (!isValidPluginId(pluginId)) continue
        for (item in items) {
          if (item.triggerAtMs < now - EXPIRED_PRUNE_GRACE_MS) {
            cancelAlarm(appCtx, pluginId, item.id)
            continue
          }
          candidates.add(item)
        }
      }

      candidates.sortBy { it.triggerAtMs }
      val capped = if (candidates.size > MAX_TOTAL_REMINDERS) {
        for (ev in candidates.subList(MAX_TOTAL_REMINDERS, candidates.size)) {
          cancelAlarm(appCtx, ev.pluginId, ev.id)
        }
        candidates.subList(0, MAX_TOTAL_REMINDERS)
      } else {
        candidates
      }

      val updated = LinkedHashMap<String, MutableList<StoredReminder>>()
      for (item in capped) {
        val effectiveTriggerAt = if (item.triggerAtMs <= now + MIN_FUTURE_LEAD_MS) {
          now + RESCHEDULE_MISSED_DELAY_MS
        } else {
          item.triggerAtMs
        }
        if (scheduleAlarm(appCtx, item, effectiveTriggerAt)) {
          updated.getOrPut(item.pluginId) { ArrayList() }.add(item)
        }
      }
      saveAllLocked(appCtx, updated)
    }
  }

  fun postNotification(context: Context, reminder: StoredReminder) {
    val appCtx = context.applicationContext
    if (!isNotificationGranted(appCtx)) return
    ensureNotificationChannel(appCtx)

    val launchToken = getOrCreateLaunchToken(appCtx)
    val launchIntent = Intent(appCtx, MainActivity::class.java).apply {
      action = Intent.ACTION_MAIN
      addCategory(Intent.CATEGORY_LAUNCHER)
      data = buildReminderUri(reminder.pluginId, reminder.id)
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_NEW_TASK
      putExtra(EXTRA_LAUNCH_TOKEN, launchToken)
      putExtra(EXTRA_PLUGIN_ID, reminder.pluginId)
      if (!reminder.viewId.isNullOrBlank()) {
        putExtra(EXTRA_VIEW_ID, reminder.viewId)
      }
      if (!reminder.paramsJson.isNullOrBlank()) {
        putExtra(EXTRA_PARAMS_JSON, reminder.paramsJson)
      }
    }

    val notifId = requestCode(reminder.pluginId, reminder.id)
    val contentIntent = PendingIntent.getActivity(
      appCtx,
      notifId,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val effectiveBody = reminder.body?.takeIf { it.isNotBlank() } ?: reminder.title
    val tickerText = if (effectiveBody == reminder.title) {
      reminder.title
    } else {
      "${reminder.title} · $effectiveBody"
    }

    val publicNotification = NotificationCompat.Builder(appCtx, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_reminder)
      .setSubText("待办提醒")
      .setContentTitle(reminder.title)
      .setContentText(effectiveBody)
      .setStyle(
        NotificationCompat.BigTextStyle()
          .setBigContentTitle(reminder.title)
          .bigText(effectiveBody)
      )
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
      .build()

    val builder = NotificationCompat.Builder(appCtx, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_reminder)
      .setSubText("待办提醒")
      .setTicker(tickerText)
      .setContentTitle(reminder.title)
      .setContentText(effectiveBody)
      .setStyle(
        NotificationCompat.BigTextStyle()
          .setBigContentTitle(reminder.title)
          .bigText(effectiveBody)
      )
      .setWhen(System.currentTimeMillis())
      .setShowWhen(true)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setPublicVersion(publicNotification)
      .setAutoCancel(true)
      .setDefaults(NotificationCompat.DEFAULT_ALL)
      .setContentIntent(contentIntent)

    try {
      NotificationManagerCompat.from(appCtx).notify(notifId, builder.build())
    } catch (_: SecurityException) {
      // POST_NOTIFICATIONS revoked on Android 13+
    }
  }

  private fun buildReminderUri(pluginId: String, id: String): Uri {
    return Uri.parse("$REMINDER_URI_SCHEME://${Uri.encode(pluginId)}/${Uri.encode(id)}")
  }

  private fun buildAlarmPendingIntent(
    context: Context,
    pluginId: String,
    id: String,
    createIfMissing: Boolean
  ): PendingIntent? {
    val intent = Intent(context, ReminderReceiver::class.java).apply {
      action = ACTION_FIRE_REMINDER
      data = buildReminderUri(pluginId, id)
      putExtra(EXTRA_PLUGIN_ID, pluginId)
      putExtra(EXTRA_REMINDER_ID, id)
    }
    val flags = if (createIfMissing) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
    }
    return PendingIntent.getBroadcast(
      context,
      requestCode(pluginId, id),
      intent,
      flags
    )
  }

  private fun scheduleAlarm(
    context: Context,
    reminder: StoredReminder,
    triggerAtMs: Long
  ): Boolean {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
      ?: return false
    val pi = buildAlarmPendingIntent(context, reminder.pluginId, reminder.id, createIfMissing = true)
      ?: return false

    val canExact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      alarmManager.canScheduleExactAlarms()
    } else {
      true
    }

    if (canExact) {
      // Prefer setAlarmClock() on Android 5+ so reminders penetrate Doze mode and aggressive
      // Chinese OEM background throttling (HyperOS/MIUI, HarmonyOS, ColorOS, OriginOS) on exact time.
      val showIntent = Intent(context, MainActivity::class.java).apply {
        action = Intent.ACTION_MAIN
        addCategory(Intent.CATEGORY_LAUNCHER)
        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
      val showPi = PendingIntent.getActivity(
        context,
        requestCode(reminder.pluginId, "show::${reminder.id}"),
        showIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      try {
        val info = AlarmManager.AlarmClockInfo(triggerAtMs, showPi)
        alarmManager.setAlarmClock(info, pi)
        return true
      } catch (_: SecurityException) {
        // Fall back to setExactAndAllowWhileIdle below
      } catch (_: IllegalStateException) {
        return false
      } catch (_: Throwable) {
        // Fall back to setExactAndAllowWhileIdle below
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        try {
          alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
          return true
        } catch (_: SecurityException) {
          // Fall back to inexact alarm below
        } catch (_: IllegalStateException) {
          return false
        }
      } else {
        try {
          alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
          return true
        } catch (_: SecurityException) {
          // Fall back to inexact alarm below
        } catch (_: IllegalStateException) {
          return false
        }
      }
    }

    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
      } else {
        alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi)
      }
      true
    } catch (_: SecurityException) {
      false
    } catch (_: IllegalStateException) {
      false
    }
  }

  private fun cancelAlarm(context: Context, pluginId: String, id: String) {
    val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
    val existingPi = buildAlarmPendingIntent(context, pluginId, id, createIfMissing = false)
    if (existingPi != null) {
      runCatching { alarmManager?.cancel(existingPi) }
      runCatching { existingPi.cancel() }
    }
  }

  private fun loadAllLocked(context: Context): MutableMap<String, List<StoredReminder>> {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val raw = prefs.getString(KEY_REMINDERS_MAP, null)?.trim().orEmpty()
    val result = LinkedHashMap<String, List<StoredReminder>>()
    if (raw.isEmpty()) return result

    val root = runCatching { JSONObject(raw) }.getOrNull() ?: return result
    val keys = root.keys()
    while (keys.hasNext()) {
      val pluginId = keys.next()
      if (!isValidPluginId(pluginId)) continue
      val arr = root.optJSONArray(pluginId) ?: continue
      val items = ArrayList<StoredReminder>(arr.length())
      for (i in 0 until arr.length()) {
        val obj = arr.optJSONObject(i) ?: continue
        val id = optNullableString(obj, "id") ?: continue
        val title = optNullableString(obj, "title") ?: continue
        val triggerAtMs = obj.optLong("triggerAtMs", 0L)
        if (triggerAtMs <= 0L) continue
        items.add(
          StoredReminder(
            pluginId = pluginId,
            id = id,
            title = title,
            body = optNullableString(obj, "body"),
            triggerAtMs = triggerAtMs,
            viewId = optNullableString(obj, "viewId"),
            paramsJson = optNullableString(obj, "paramsJson")
          )
        )
      }
      if (items.isNotEmpty()) {
        result[pluginId] = items
      }
    }
    return result
  }

  private fun saveAllLocked(context: Context, data: Map<String, List<StoredReminder>>) {
    val root = JSONObject()
    for ((pluginId, items) in data) {
      if (items.isEmpty()) continue
      val arr = JSONArray()
      for (item in items) {
        val obj = JSONObject().apply {
          put("id", item.id)
          put("title", item.title)
          if (item.body != null) put("body", item.body)
          put("triggerAtMs", item.triggerAtMs)
          if (item.viewId != null) put("viewId", item.viewId)
          if (item.paramsJson != null) put("paramsJson", item.paramsJson)
        }
        arr.put(obj)
      }
      root.put(pluginId, arr)
    }

    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_REMINDERS_MAP, root.toString())
      .commit()
  }

  private fun optNullableString(obj: JSONObject, key: String): String? {
    if (!obj.has(key) || obj.isNull(key)) return null
    val value = obj.optString(key, "").trim()
    return value.ifEmpty { null }
  }
}
