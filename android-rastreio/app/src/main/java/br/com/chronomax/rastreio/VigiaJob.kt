package br.com.chronomax.rastreio

import android.app.job.JobParameters
import android.app.job.JobService
import br.com.chronomax.rastreio.Config.ultimaColetaEm

/**
 * Reserva: roda a cada ~15 min pelo agendador do próprio Android. Se a última coleta tem
 * mais de 20 min (alarme atrasado ou serviço morto pela economia de bateria), coleta aqui
 * mesmo, envia e tenta religar o serviço.
 */
class VigiaJob : JobService() {
    override fun onStartJob(p: JobParameters): Boolean {
        if (!Config.pareado(this)) return false
        Trava.aplicar(this)
        Agendador.agendarProximo(this)
        if (System.currentTimeMillis() - ultimaColetaEm < 20 * 60_000) return false
        Thread {
            try {
                RastreioService.iniciar(this, "periodico")
                // Se o serviço não subir, a coleta acontece aqui (o serviço ignora se já coletou)
                Thread.sleep(5_000)
                if (System.currentTimeMillis() - ultimaColetaEm >= 20 * 60_000) {
                    ultimaColetaEm = System.currentTimeMillis()
                    Fila.adicionar(this, Localizacao.ponto(this, "periodico", Localizacao.atual(this, 30)))
                    Fila.enviar(this)
                }
            } catch (_: Exception) {
            } finally {
                jobFinished(p, false)
            }
        }.start()
        return true
    }

    override fun onStopJob(p: JobParameters): Boolean = true
}
