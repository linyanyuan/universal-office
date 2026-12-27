package com.uoffice.desktop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager

class ReminderReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    var wakeLock: PowerManager.WakeLock? = null
    try {
      if (intent?.action != ReminderStore.ACTION_FIRE_REMINDER) return

      val pluginId = intent.getStringExtra(ReminderStore.EXTRA_PLUGIN_ID)?.trim().orEmpty()
      val reminderId = intent.getStringExtra(ReminderStore.EXTRA_REMINDER_ID)?.trim().orEmpty()
      if (pluginId.isEmpty() || reminderId.isEmpty()) return

      val appCtx = context.applicationContext
      runCatching {
        val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        wakeLock = pm?.newWakeLock(
          PowerManager.PARTIAL_WAKE_LOCK,
          "com.uoffice.desktop:ReminderWakeLock"
        )?.apply {
          setReferenceCounted(false)
          acquire(4_000L)
        }
      }

      val reminder = ReminderStore.takeAndRemoveReminder(appCtx, pluginId, reminderId) ?: return
      ReminderStore.postNotification(appCtx, reminder)
    } catch (_: Throwable) {
      // Guard against OEM background/notification restrictions crashing the process.
    } finally {
      runCatching {
        if (wakeLock?.isHeld == true) {
          wakeLock?.release()
        }
      }
    }
  }
}
