package br.com.chronomax.rastreio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Alarme de 15 min disparou: pede uma coleta ao serviço (alarme exato pode iniciar serviço em 2º plano). */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (!Config.pareado(c)) return
        // Agenda o próximo já aqui: se o serviço falhar ao iniciar, a sequência não se perde
        Agendador.agendarProximo(c)
        RastreioService.iniciar(c, "periodico")
    }
}
