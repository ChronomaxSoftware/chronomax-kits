package br.com.chronomax.rastreio

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.CancellationSignal
import android.os.Looper
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

object Localizacao {

    fun temPermissao(c: Context) =
        c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun temSegundoPlano(c: Context) = Build.VERSION.SDK_INT < 29 ||
        c.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun ligada(c: Context): Boolean {
        val lm = c.getSystemService(LocationManager::class.java) ?: return false
        return if (Build.VERSION.SDK_INT >= 28) lm.isLocationEnabled
        else lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
    }

    /** Última posição conhecida (rápido, sem ligar o GPS) — no máximo [maxIdadeMin] minutos. */
    @Suppress("MissingPermission")
    fun ultimaConhecida(c: Context, maxIdadeMin: Long = 60): Location? {
        if (!temPermissao(c)) return null
        val lm = c.getSystemService(LocationManager::class.java) ?: return null
        val limite = System.currentTimeMillis() - maxIdadeMin * 60_000
        return lm.allProviders.mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }
            .filter { it.time >= limite }
            .minByOrNull { if (it.hasAccuracy()) it.accuracy else 9999f }
    }

    /**
     * Posição atual: pede ao GPS e à rede ao mesmo tempo e espera até [esperaSeg].
     * Fica com a mais precisa; sem nenhuma, usa a última conhecida recente. Rodar fora da main thread.
     */
    @Suppress("MissingPermission", "DEPRECATION")
    fun atual(c: Context, esperaSeg: Long = 45): Location? {
        if (!temPermissao(c)) return null
        val lm = c.getSystemService(LocationManager::class.java) ?: return null
        val provedores = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
            .filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
        if (provedores.isEmpty()) return ultimaConhecida(c, 30)

        val achadas = mutableListOf<Location>()
        val latch = CountDownLatch(provedores.size)
        val cancelar = CancellationSignal()
        val ouvintes = mutableListOf<LocationListener>()
        val exec = Executors.newSingleThreadExecutor()
        for (p in provedores) {
            try {
                if (Build.VERSION.SDK_INT >= 30) {
                    lm.getCurrentLocation(p, cancelar, exec) { loc ->
                        if (loc != null) synchronized(achadas) { achadas.add(loc) }
                        latch.countDown()
                    }
                } else {
                    val l = LocationListener { loc -> synchronized(achadas) { achadas.add(loc) }; latch.countDown() }
                    ouvintes.add(l)
                    lm.requestSingleUpdate(p, l, Looper.getMainLooper())
                }
            } catch (_: Exception) {
                latch.countDown()
            }
        }
        latch.await(esperaSeg, TimeUnit.SECONDS)
        cancelar.cancel()
        ouvintes.forEach { runCatching { lm.removeUpdates(it) } }
        exec.shutdown()
        val melhor = synchronized(achadas) { achadas.minByOrNull { if (it.hasAccuracy()) it.accuracy else 9999f } }
        return melhor ?: ultimaConhecida(c, 30)
    }

    /** Monta o ponto que vai para o Kits. */
    fun ponto(c: Context, tipo: String, loc: Location?, em: Long = System.currentTimeMillis()): JSONObject {
        val o = JSONObject().put("tipo", tipo).put("em", em)
        if (loc != null) {
            o.put("lat", loc.latitude).put("lng", loc.longitude)
            if (loc.hasAccuracy()) o.put("precisao", loc.accuracy.toDouble())
        }
        val bat = c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        if (bat != null) {
            val nivel = bat.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
            val escala = bat.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
            if (nivel >= 0 && escala > 0) o.put("bateria", nivel * 100 / escala)
            val st = bat.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
            o.put("carregando", st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL)
        }
        return o
    }
}
