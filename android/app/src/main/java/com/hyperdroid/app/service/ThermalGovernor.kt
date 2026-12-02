package com.hyperdroid.app.service

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.PerformanceHintManager
import android.os.PowerManager
import android.os.Process
import android.util.Log

class AdpfSessionHandle(private val rawSession: Any?) : AutoCloseable {
    fun reportWorkDuration(actualDurationNs: Long) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && rawSession is PerformanceHintManager.Session) {
            try {
                rawSession.reportActualWorkDuration(maxOf(1_000_000L, actualDurationNs))
            } catch (ex: Exception) {
                Log.w("HyperDroidADPF", "reportActualWorkDuration warning: ${ex.message}")
            }
        }
    }

    override fun close() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && rawSession is PerformanceHintManager.Session) {
            try {
                rawSession.close()
            } catch (ex: Exception) {
                Log.w("HyperDroidADPF", "Failed closing PerformanceHintSession: ${ex.message}")
            }
        }
    }
}

object ThermalGovernor {

    private const val HEADROOM_CACHE_TTL_MS = 10_000L
    private val headroomLock = Any()
    @Volatile private var lastHeadroomFetchMs: Long = 0L
    @Volatile private var cachedHeadroom: Float = Float.NaN

    private fun statusCodeToLabel(status: Int): String = when (status) {
        PowerManager.THERMAL_STATUS_NONE -> "NOMINAL"
        PowerManager.THERMAL_STATUS_LIGHT -> "LIGHT"
        PowerManager.THERMAL_STATUS_MODERATE -> "MODERATE"
        PowerManager.THERMAL_STATUS_SEVERE -> "SEVERE"
        PowerManager.THERMAL_STATUS_CRITICAL -> "CRITICAL"
        PowerManager.THERMAL_STATUS_EMERGENCY -> "EMERGENCY"
        PowerManager.THERMAL_STATUS_SHUTDOWN -> "SHUTDOWN"
        else -> "UNKNOWN"
    }

    private fun batteryTempToLabel(tempC: Float): String = when {
        tempC >= 46f -> "SEVERE"
        tempC >= 41f -> "MODERATE"
        tempC >= 37f -> "LIGHT"
        else -> "NOMINAL"
    }

    @JvmStatic
    fun delayForThermalLevel(statusLevel: Int): Long {
        return when {
            statusLevel >= 4 -> 60L // CRITICAL / EMERGENCY / SHUTDOWN
            statusLevel == 3 -> 45L // SEVERE
            statusLevel == 2 -> 20L // MODERATE
            else -> 0L
        }
    }

    @JvmStatic
    fun delayForThermalHeadroom(headroom: Float, statusLevel: Int): Long {
        val statusDelay = delayForThermalLevel(statusLevel)
        if (headroom.isNaN() || headroom < 0f) return statusDelay
        val headroomDelay = when {
            headroom > 0.88f -> 35L
            headroom >= 0.75f -> 12L
            else -> 0L
        }
        return maxOf(headroomDelay, statusDelay)
    }

    @JvmStatic
    fun severityRank(label: String): Int {
        return when (label.uppercase()) {
            "NOMINAL" -> 0
            "LIGHT" -> 1
            "MODERATE" -> 2
            "SEVERE" -> 3
            "CRITICAL" -> 4
            "EMERGENCY" -> 5
            "SHUTDOWN" -> 6
            else -> 0
        }
    }

    fun getThermalLabel(context: Context): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
            return statusCodeToLabel(pm.currentThermalStatus)
        }
        return batteryTempToLabel(getBatteryTempCelsius(context))
    }

    fun getAdaptiveCooldownMs(context: Context): Pair<String, Long> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
            val st = pm.currentThermalStatus
            val headroom = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                synchronized(headroomLock) {
                    val now = System.currentTimeMillis()
                    if (now - lastHeadroomFetchMs >= HEADROOM_CACHE_TTL_MS) {
                        cachedHeadroom = try {
                            pm.getThermalHeadroom(10)
                        } catch (ex: Exception) {
                            Log.w("HyperDroidThermal", "getThermalHeadroom unavailable: ${ex.message}")
                            Float.NaN
                        }
                        lastHeadroomFetchMs = now
                    }
                    cachedHeadroom
                }
            } else {
                Float.NaN
            }
            return statusCodeToLabel(st) to delayForThermalHeadroom(headroom, st)
        }
        val tempC = getBatteryTempCelsius(context)
        val level = when {
            tempC >= 46f -> 4
            tempC >= 42f -> 3
            tempC >= 39f -> 2
            else -> 0
        }
        return batteryTempToLabel(tempC) to delayForThermalLevel(level)
    }

    fun openRenderHintSession(context: Context, targetWorkDurationNs: Long): AdpfSessionHandle? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
        return try {
            val phm = context.getSystemService(PerformanceHintManager::class.java) ?: return null
            val session = phm.createHintSession(
                intArrayOf(Process.myTid()),
                maxOf(1_000_000L, targetWorkDurationNs)
            )
            if (session == null) {
                Log.d("HyperDroidADPF", "Device returned null PerformanceHintSession; continuing normally.")
                null
            } else {
                AdpfSessionHandle(session)
            }
        } catch (ex: Exception) {
            Log.w("HyperDroidADPF", "ADPF hint session unavailable: ${ex.message}")
            null
        }
    }

    private fun getBatteryTempCelsius(context: Context): Float {
        val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val tenths = intent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 300) ?: 300
        return tenths / 10f
    }
}
