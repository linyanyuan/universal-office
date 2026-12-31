package com.uoffice.desktop

import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  private var lastImeVisible: Boolean? = null
  private var customBarColor: Int? = null
  private var customBarDark: Boolean? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    ReminderStore.captureLaunchIntent(this, intent)

    applySystemBarAppearance()

    val contentView: View? = findViewById(android.R.id.content)
    if (contentView != null) {
      ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
        val bars = insets.getInsets(
          WindowInsetsCompat.Type.systemBars()
            or WindowInsetsCompat.Type.displayCutout()
            or WindowInsetsCompat.Type.ime()
        )
        view.setPadding(bars.left, bars.top, bars.right, bars.bottom)

        val imeInsets = insets.getInsets(WindowInsetsCompat.Type.ime())
        val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime()) || imeInsets.bottom > 0
        if (lastImeVisible != imeVisible) {
          lastImeVisible = imeVisible
          dispatchKeyboardState(view, imeVisible)
        }
        WindowInsetsCompat.CONSUMED
      }
      ViewCompat.requestApplyInsets(contentView)
    }

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val rootView: View? = findViewById(android.R.id.content)
        val webView = findWebView(rootView)
        if (webView == null) {
          isEnabled = false
          onBackPressedDispatcher.onBackPressed()
          isEnabled = true
          return
        }
        webView.evaluateJavascript(
          "(function(){ return window.__uofficeHandleBack ? Boolean(window.__uofficeHandleBack()) : false; })()"
        ) { result ->
          if (result != "true") {
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
            isEnabled = true
          }
        }
      }
    })
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    if (ReminderStore.captureLaunchIntent(this, intent)) {
      runOnUiThread {
        val rootView: View? = findViewById(android.R.id.content)
        val webView = findWebView(rootView)
        webView?.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('uoffice:notification-launch'))",
          null
        )
      }
    }
  }

  @Suppress("DEPRECATION")
  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    AndroidSystemPlugin.onPermissionResult(this, requestCode, permissions, grantResults)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applySystemBarAppearance(newConfig)
  }

  fun setSystemBarCanvas(bgColor: Int, isDark: Boolean) {
    customBarColor = bgColor
    customBarDark = isDark
    runOnUiThread {
      applyWindowBarColors(bgColor, isDark)
    }
  }

  private fun applyWindowBarColors(bgColor: Int, isDark: Boolean) {
    val controller = WindowInsetsControllerCompat(window, window.decorView)
    controller.isAppearanceLightStatusBars = !isDark
    controller.isAppearanceLightNavigationBars = !isDark
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      window.isNavigationBarContrastEnforced = false
      window.isStatusBarContrastEnforced = false
    }
    window.decorView.setBackgroundColor(bgColor)
    findViewById<View>(android.R.id.content)?.setBackgroundColor(bgColor)
  }

  private fun applySystemBarAppearance(config: Configuration = resources.configuration) {
    val isNight = customBarDark
      ?: ((config.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES)
    val bgColor = customBarColor ?: if (isNight) 0xFF0D0E11.toInt() else 0xFFF5F5F7.toInt()
    applyWindowBarColors(bgColor, isNight)
  }

  private fun dispatchKeyboardState(rootView: View?, open: Boolean) {
    val webView = findWebView(rootView) ?: return
    val flag = if (open) "true" else "false"
    webView.post {
      webView.evaluateJavascript(
        "(function(){var d=document.documentElement;d.dataset.uoKeyboardOpen='$flag';window.dispatchEvent(new CustomEvent('uoffice:keyboard-change',{detail:{open:$flag}}));})()",
        null
      )
    }
  }

  private fun findWebView(view: View?): WebView? {
    if (view == null) return null
    if (view is WebView) return view
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        val found = findWebView(view.getChildAt(i))
        if (found != null) return found
      }
    }
    return null
  }
}
