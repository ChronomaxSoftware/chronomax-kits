package br.com.chronomax.rastreio

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

/**
 * Componente do modo "Dono do dispositivo" (ativado por cabo USB com
 * `dpm set-device-owner`). As travas em si ficam em [Trava].
 */
class DonoReceiver : DeviceAdminReceiver() {
    override fun onEnabled(context: Context, intent: Intent) {
        Trava.aplicar(context)
    }
}

/** Fim do prazo de liberação: trava de novo. */
class TravaReceiver : android.content.BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        Trava.aplicar(c)
        val pend = goAsync()
        Thread {
            try {
                Fila.enviarEstado(c)
            } finally {
                pend.finish()
            }
        }.start()
    }
}
