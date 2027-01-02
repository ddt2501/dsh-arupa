package com.ddt2501.arupa.chatbox

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.ceil

class MainActivity : TauriActivity() {
  private var jepaBridge: ArupaJepaBridge? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    val bridge = ArupaJepaBridge(applicationContext)
    jepaBridge = bridge
    webView.addJavascriptInterface(bridge, "ArupaJepaNative")

    val density = resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
    ViewCompat.setOnApplyWindowInsetsListener(webView) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      val top = ceil(bars.top / density).toInt()
      val bottom = ceil(maxOf(bars.bottom, ime.bottom) / density).toInt()
      val left = ceil(bars.left / density).toInt()
      val right = ceil(bars.right / density).toInt()
      bridge.updateSafeInsetsDp(top, right, bottom, left)
      val js = "document.documentElement.style.setProperty('--safe-top','${top}px');document.documentElement.style.setProperty('--safe-bottom','${bottom}px');"
      v.post { (v as? WebView)?.evaluateJavascript(js, null) }
      insets
    }
    ViewCompat.requestApplyInsets(webView)
  }

  override fun onDestroy() {
    jepaBridge?.shutdown()
    jepaBridge = null
    super.onDestroy()
  }
}
