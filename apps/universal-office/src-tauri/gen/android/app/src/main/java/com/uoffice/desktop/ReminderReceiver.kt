package com.uoffice.desktop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ReminderReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    try {
      if (intent?.action != ReminderStore.ACTION_FIRE_REMINDER) return

      val pluginId = intent.getStringExtra(ReminderStore.EXTRA_PLUGIN_ID)?.trim().orEmpty()
      val reminderId = intent.getStringExtra(ReminderStore.EXTRA_REMINDER_ID)?.trim().orEmpty()
      if (pluginId.isEmpty() || reminderId.isEmpty()) return

      val appCtx = context.applicationContext
      val reminder = ReminderStore.takeAndRemoveReminder(appCtx, pluginId, reminderId) ?: return
      ReminderStore.postNotification(appCtx, reminder)
    } catch (_: Throwable) {
      // Guard against OEM background/notification restrictions crashing the process.
    }
  }
}
