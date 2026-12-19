package br.com.chronomax.rastreio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Celular ligou (ou o app foi atualizado): inicia o rastreio sem ninguém abrir o app. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        if (!Config.pareado(c)) return
        val tipo = if (i.action == Intent.ACTION_MY_PACKAGE_REPLACED) "periodico" else "ligou"
        RastreioService.iniciar(c, tipo)
    }
}
