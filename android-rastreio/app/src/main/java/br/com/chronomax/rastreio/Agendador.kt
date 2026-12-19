package br.com.chronomax.rastreio

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock

/**
 * Agenda o próximo envio de duas formas:
 * 1. Alarme EXATO (dispara na hora mesmo com o celular parado) → AlarmReceiver → serviço.
 * 2. Tarefa de reserva do Android (JobScheduler, 15 min) → VigiaJob: se o alarme falhar,
 *    ela mesma pega a posição e religa o serviço.
 */
object Agendador {
    private const val JOB_VIGIA = 42

    fun podeAlarmeExato(c: Context): Boolean =
        Build.VERSION.SDK_INT < 31 || c.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    private fun intentAlarme(c: Context, flags: Int): PendingIntent? = PendingIntent.getBroadcast(
        c, 7, Intent(c, AlarmReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or flags
    )

    fun agendarProximo(c: Context, minutos: Long = Config.INTERVALO_MIN) {
        val am = c.getSystemService(AlarmManager::class.java)
        val pi = intentAlarme(c, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
        val quando = SystemClock.elapsedRealtime() + minutos * 60_000
        try {
            if (podeAlarmeExato(c)) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, quando, pi)
            else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, quando, pi)
        } catch (_: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, quando, pi)
        }
        garantirVigia(c)
    }

    fun garantirVigia(c: Context) {
        val js = c.getSystemService(JobScheduler::class.java)
        if (js.getPendingJob(JOB_VIGIA) != null) return
        js.schedule(
            JobInfo.Builder(JOB_VIGIA, ComponentName(c, VigiaJob::class.java))
                .setPeriodic(15 * 60_000L)
                .setPersisted(true) // continua depois de reiniciar o celular
                .build()
        )
    }

    fun cancelarTudo(c: Context) {
        intentAlarme(c, PendingIntent.FLAG_NO_CREATE)?.let { c.getSystemService(AlarmManager::class.java).cancel(it) }
        c.getSystemService(JobScheduler::class.java).cancel(JOB_VIGIA)
    }
}
