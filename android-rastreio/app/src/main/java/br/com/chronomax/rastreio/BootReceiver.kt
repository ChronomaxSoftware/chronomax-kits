package br.com.chronomax.rastreio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Celular ligou (ou o app foi atualizado): inicia o rastreio sem ninguém abrir o app. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        Trava.aplicar(c) // antes do pareamento: as travas valem mesmo se o rastreio foi removido
        if (!Config.pareado(c)) return
        // Agenda antes: se o Android não deixar iniciar o serviço agora, o alarme/reserva tentam depois
        Agendador.agendarProximo(c)
        val tipo = if (i.action == Intent.ACTION_MY_PACKAGE_REPLACED) "periodico" else "ligou"
        RastreioService.iniciar(c, tipo)
    }
}
