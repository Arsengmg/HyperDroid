package com.hyperdroid.app

import android.graphics.Color
import android.os.Bundle
import androidx.core.view.WindowCompat
import com.getcapacitor.BridgeActivity
import com.hyperdroid.app.bridge.HyperRenderPlugin

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(HyperRenderPlugin::class.java)
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.parseColor("#090f15")
        window.navigationBarColor = Color.parseColor("#090f15")
        WindowCompat.getInsetsController(window, window.decorView)?.apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
    }
}
