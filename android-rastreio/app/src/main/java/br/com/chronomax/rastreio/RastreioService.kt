package br.com.chronomax.rastreio

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import br.com.chronomax.rastreio.Config.ultimoBoot
import br.com.chronomax.rastreio.Config.ultimoEnvio
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Serviço em primeiro plano (notificação fixa): coleta a posição ao ligar e a cada 15 min
 * (alarme que acorda o celular), guarda na fila e envia ao Kits.
 */
class RastreioService : Service() {

    companion object {
        private const val TAG = "Rastreio"
        const val EXTRA_TIPO = "tipo"
        private const val CANAL = "rastreio"
        private const val NOTIF_ID = 1
        private const val NOTIF_AVISO = 2

        fun iniciar(c: Context, tipo: String) {
            val i = Intent(c, RastreioService::class.java).putExtra(EXTRA_TIPO, tipo)
            try {
                c.startForegroundService(i)
            } catch (e: Exception) {
                Log.w(TAG, "Não consegui iniciar o serviço", e)
            }
        }

        /** Número de vezes que o Android ligou (muda a cada boot). */
        fun contagemBoot(c: Context): Int =
            Settings.Global.getInt(c.contentResolver, Settings.Global.BOOT_COUNT, -1)
    }

    private val exec = Executors.newSingleThreadExecutor()
    private var desligando: BroadcastReceiver? = null
    private var rede: ConnectivityManager.NetworkCallback? = null
    private var ultimaColeta = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        criarCanal()
        // Celular sendo desligado/reiniciado: registra "desligou" com a última posição conhecida
        desligando = object : BroadcastReceiver() {
            override fun onReceive(c: Context, i: Intent) {
                val pend = goAsync()
                Thread {
                    try {
                        Fila.adicionar(c, Localizacao.ponto(c, "desligou", Localizacao.ultimaConhecida(c, 120)))
                        Fila.enviar(c)
                    } catch (_: Exception) {
                    } finally {
                        pend.finish()
                    }
                }.start()
            }
        }
        registerReceiver(desligando, IntentFilter(Intent.ACTION_SHUTDOWN))
        // Voltou a internet: manda o que ficou na fila
        rede = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                exec.execute { if (Fila.tamanho(this@RastreioService) > 0) enviarFila() }
            }
        }
        runCatching { getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(rede!!) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Sempre entra em primeiro plano antes de qualquer coisa (exigência do Android)
        if (!primeiroPlano()) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (!Config.pareado(this)) {
            pararTudo()
            return START_NOT_STICKY
        }
        var tipo = intent?.getStringExtra(EXTRA_TIPO) ?: "periodico"
        // "ligou" só uma vez por boot (alguns aparelhos mandam o aviso de boot duas vezes)
        val boot = contagemBoot(this)
        var em = System.currentTimeMillis()
        if (tipo == "ligou") {
            if (boot != -1 && boot == ultimoBoot) tipo = "periodico"
            else {
                ultimoBoot = boot
                em = System.currentTimeMillis() - SystemClock.elapsedRealtime() // hora em que ligou
            }
        }
        agendarProximo()
        // Abrir a tela várias vezes não gera um ponto a cada vez (o alarme é de 15 em 15 min)
        val agoraMs = SystemClock.elapsedRealtime()
        if (tipo == "periodico" && ultimaColeta > 0 && agoraMs - ultimaColeta < 5 * 60_000) return START_STICKY
        ultimaColeta = agoraMs
        val t = tipo
        val quando = em
        exec.execute { coletar(t, quando) }
        return START_STICKY
    }

    private fun coletar(tipo: String, em: Long) {
        val wl = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "rastreio:coleta")
        wl.acquire(2 * 60_000L)
        try {
            val loc = Localizacao.atual(this)
            Fila.adicionar(this, Localizacao.ponto(this, tipo, loc, em))
            enviarFila()
        } catch (e: Exception) {
            Log.w(TAG, "Falha na coleta", e)
        } finally {
            if (wl.isHeld) wl.release()
        }
    }

    private fun enviarFila() {
        when (Fila.enviar(this)) {
            Fila.Resultado.NAO_PAREADO -> {
                avisar("Rastreio desativado", "O pareamento foi removido no Kits. Abra o app e digite um código novo.")
                pararTudo()
                return
            }
            else -> {}
        }
        atualizarNotificacao()
    }

    private fun agendarProximo() {
        val am = getSystemService(AlarmManager::class.java)
        val pi = PendingIntent.getForegroundService(
            this, 1,
            Intent(this, RastreioService::class.java).putExtra(EXTRA_TIPO, "periodico"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        // Funciona mesmo com o celular parado (Doze); o app fica fora da economia de bateria
        am.setAndAllowWhileIdle(
            AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime() + Config.INTERVALO_MIN * 60_000,
            pi
        )
    }

    private fun cancelarAlarme() {
        val pi = PendingIntent.getForegroundService(
            this, 1,
            Intent(this, RastreioService::class.java).putExtra(EXTRA_TIPO, "periodico"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_NO_CREATE
        )
        if (pi != null) getSystemService(AlarmManager::class.java).cancel(pi)
    }

    private fun pararTudo() {
        cancelarAlarme()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun criarCanal() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CANAL, "Localização do aparelho", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Aviso fixo de que o aparelho da empresa está com a localização ativa"
                setShowBadge(false)
            }
        )
    }

    private fun textoNotificacao(): String {
        val pat = Config.patrimonio(this) ?: ""
        val fila = Fila.tamanho(this)
        val ult = ultimoEnvio
        val hora = if (ult > 0) SimpleDateFormat("HH:mm", Locale("pt", "BR")).format(Date(ult)) else "—"
        return if (fila > 0) "Patrimônio $pat · $fila aguardando internet" else "Patrimônio $pat · último envio $hora"
    }

    private fun notificacao(): Notification {
        val abrir = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE
        )
        return Notification.Builder(this, CANAL)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle("Aparelho da empresa – localização ativa")
            .setContentText(textoNotificacao())
            .setOngoing(true)
            .setContentIntent(abrir)
            .build()
    }

    private fun primeiroPlano(): Boolean = try {
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIF_ID, notificacao(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
        } else {
            startForeground(NOTIF_ID, notificacao())
        }
        true
    } catch (e: Exception) {
        // Ex.: permissão de localização retirada — o Android não deixa o serviço de localização rodar
        Log.w(TAG, "startForeground falhou", e)
        avisar("Rastreio parado", "Abra o app Rastreio Chronomax e libere a localização \"o tempo todo\".")
        false
    }

    private fun atualizarNotificacao() {
        runCatching { getSystemService(NotificationManager::class.java).notify(NOTIF_ID, notificacao()) }
    }

    private fun avisar(titulo: String, texto: String) {
        val abrir = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE
        )
        val n = Notification.Builder(this, CANAL)
            .setSmallIcon(R.drawable.ic_notificacao)
            .setContentTitle(titulo)
            .setContentText(texto)
            .setStyle(Notification.BigTextStyle().bigText(texto))
            .setContentIntent(abrir)
            .setAutoCancel(true)
            .build()
        runCatching { getSystemService(NotificationManager::class.java).notify(NOTIF_AVISO, n) }
    }

    override fun onDestroy() {
        runCatching { unregisterReceiver(desligando) }
        rede?.let { r -> runCatching { getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(r) } }
        exec.shutdown()
        super.onDestroy()
    }
}
