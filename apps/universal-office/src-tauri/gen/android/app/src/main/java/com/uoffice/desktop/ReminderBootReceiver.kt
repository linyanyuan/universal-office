package com.uoffice.desktop

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ReminderBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    try {
      val action = intent?.action ?: return
      if (!ALLOWED_ACTIONS.contains(action)) return
      ReminderStore.rescheduleAll(context.applicationContext)
    } catch (_: Throwable) {
      // Guard against OEM alarm/boot restrictions crashing the process.
    }
  }

  companion object {
    private val ALLOWED_ACTIONS = setOf(
      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED,
      Intent.ACTION_TIME_CHANGED,
      Intent.ACTION_TIMEZONE_CHANGED,
      AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED
    )
  }
}
