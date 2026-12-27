package br.com.chronomax.rastreio

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.NotificationManager
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import br.com.chronomax.rastreio.Config.ultimoEnvio
import br.com.chronomax.rastreio.Config.ultimoErro
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Tela única: pareamento (patrimônio + código) e, depois, a lista do que falta liberar. */
class MainActivity : Activity() {

    private val main = Handler(Looper.getMainLooper())
    private lateinit var raiz: LinearLayout
    private val azul = Color.parseColor("#1D4ED8")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        raiz = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(28), dp(20), dp(28))
        }
        // Android 15+ desenha atrás da barra de status: o ScrollView recebe o espaço dela
        setContentView(ScrollView(this).apply { fitsSystemWindows = true; addView(raiz) })
    }

    override fun onResume() {
        super.onResume()
        montar()
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun texto(t: String, tam: Float = 16f, negrito: Boolean = false, cor: Int = Color.DKGRAY) =
        TextView(this).apply {
            text = t
            textSize = tam
            setTextColor(cor)
            if (negrito) setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(6), 0, dp(6))
        }.also { raiz.addView(it) }

    private fun botao(t: String, acao: () -> Unit) = Button(this).apply {
        text = t
        isAllCaps = false
        setOnClickListener { acao() }
    }.also { raiz.addView(it) }

    private fun montar() {
        Trava.aplicar(this)
        raiz.removeAllViews()
        texto("📍 Rastreio Chronomax", 24f, true, azul)
        if (Config.pareado(this)) telaAtivo() else telaParear()
        rodapeTrava()
    }

    // ── Pareamento ──
    private fun telaParear() {
        texto("Aparelho da empresa. No Kits → 📍 Rastreio, clique em \"Gerar código\" no patrimônio deste celular e digite abaixo.")
        ultimoErro?.let { texto("⚠ $it", 14f, cor = Color.parseColor("#B45309")) }
        texto("Patrimônio", 14f, true)
        val pat = EditText(this).apply {
            hint = "Ex.: CEL-012"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            setText(Config.patrimonio(this@MainActivity) ?: "")
        }.also { raiz.addView(it) }
        texto("Código (8 letras)", 14f, true)
        val cod = EditText(this).apply {
            hint = "Ex.: K7XM2PQA"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        }.also { raiz.addView(it) }
        val avancado = CheckBox(this).apply { text = "Avançado (servidor)"; textSize = 13f }.also { raiz.addView(it) }
        val srv = EditText(this).apply {
            setText(Config.servidor(this@MainActivity))
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            visibility = View.GONE
        }.also { raiz.addView(it) }
        // Aparelho travado só conversa com o servidor já configurado (senão outro servidor trocaria a senha)
        if (Trava.ehDono(this)) avancado.visibility = View.GONE
        avancado.setOnCheckedChangeListener { _, m -> srv.visibility = if (m) View.VISIBLE else View.GONE }
        val status = texto("", 14f)
        lateinit var ativar: Button
        ativar = botao("Ativar") {
            val p = pat.text.toString().trim()
            val c = cod.text.toString().trim()
            val s = if (Trava.ehDono(this)) Config.servidor(this) else srv.text.toString().trim().trimEnd('/')
            if (p.isEmpty() || c.isEmpty()) { status.text = "Preencha o patrimônio e o código."; return@botao }
            ativar.isEnabled = false
            status.text = "Ativando…"
            Thread {
                val r = runCatching {
                    Fila.postJson("$s/api/rastreio/ativar", JSONObject()
                        .put("patrimonio", p).put("codigo", c)
                        .put("modelo", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                        .put("versao", BuildConfigInfo.versao(this)))
                }
                main.post {
                    ativar.isEnabled = true
                    val (codigo, json) = r.getOrElse { status.text = "Sem conexão com o Kits. Verifique a internet."; return@post }
                    if (codigo in 200..299 && json.has("token")) {
                        Config.salvarPareamento(this, s, json.getString("token"), json.optString("patrimonio", p))
                        Trava.receberSenha(this, json.optJSONObject("admin"))
                        if (Localizacao.temPermissao(this)) RastreioService.iniciar(this, "manual")
                        montar()
                    } else {
                        status.text = "⚠ " + json.optString("error", "Erro $codigo")
                    }
                }
            }.start()
        }
    }

    // ── Ativo: o que falta liberar ──
    private fun telaAtivo() {
        texto("Patrimônio ${Config.patrimonio(this)}", 20f, true)
        texto("A localização é enviada ao ligar o celular e a cada ${Config.INTERVALO_MIN} minutos.", 14f)

        val pendencias = mutableListOf<Pair<String, () -> Unit>>()
        if (!Localizacao.temPermissao(this)) pendencias += "1. Permitir localização" to {
            requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 1)
        }
        else if (!Localizacao.temSegundoPlano(this)) pendencias += "2. Localização: escolher \"Permitir o tempo todo\"" to {
            requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), 2)
        }
        if (Build.VERSION.SDK_INT >= 33 && !getSystemService(NotificationManager::class.java).areNotificationsEnabled())
            pendencias += "3. Permitir notificações" to {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 3)
            }
        if (!getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName))
            pendencias += "4. Bateria: sem restrição para este app" to {
                runCatching {
                    startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
                }.onFailure { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
            }
        if (!Agendador.podeAlarmeExato(this)) pendencias += "6. Permitir alarmes e lembretes" to {
            runCatching {
                startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName")))
            }
        }
        if (!Localizacao.ligada(this)) pendencias += "5. Ligar a localização (GPS) do celular" to {
            startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
        }

        if (pendencias.isEmpty()) {
            texto("✅ Tudo liberado. Pode fechar o app.", 18f, true, Color.parseColor("#047857"))
        } else {
            texto("⚠ Falta liberar (toque em cada um):", 16f, true, Color.parseColor("#B45309"))
            pendencias.forEach { (t, acao) -> botao(t, acao) }
            botao("Abrir configurações do app") {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            }
        }

        val fmt = SimpleDateFormat("dd/MM HH:mm", Locale("pt", "BR"))
        val ult = ultimoEnvio
        texto("Último envio: " + (if (ult > 0) fmt.format(Date(ult)) else "ainda não"), 14f)
        val fila = Fila.tamanho(this)
        if (fila > 0) texto("Aguardando internet: $fila registro(s)", 14f)
        ultimoErro?.let { texto("Último problema: $it", 13f, cor = Color.GRAY) }

        botao("📤 Enviar posição agora") {
            RastreioService.iniciar(this, "manual")
            texto("Enviando… (pode levar até 1 min para o GPS)", 13f).gravity = Gravity.START
            main.postDelayed({ montar() }, 50_000)
        }
        // Garante o serviço rodando sempre que a tela abre
        Agendador.agendarProximo(this)
        if (Localizacao.temPermissao(this)) RastreioService.iniciar(this, "periodico")
    }

    // ── Travas e área do administrador ──
    private fun rodapeTrava() {
        val cinza = Color.GRAY
        if (!Trava.ehDono(this)) {
            texto("🔓 Travas não ativadas neste aparelho (ativação por cabo USB).", 13f, cor = cinza)
            return
        }
        if (!Trava.temSenha(this)) {
            texto(
                "⚠ Aparelho pronto para travar, mas falta a senha: defina no Kits → 📍 Rastreio → Senha de administrador e toque em \"Enviar posição agora\".",
                14f, cor = Color.parseColor("#B45309")
            )
            return
        }
        val min = Trava.minutosLiberado(this)
        when {
            min > 0 -> texto("🔓 Travas liberadas por mais $min min.", 14f, true, Color.parseColor("#B45309"))
            Trava.travado(this) -> texto("🔒 Aparelho travado: o app não pode ser removido.", 14f, cor = Color.parseColor("#047857"))
            else -> texto("⚠ Nem todas as travas entraram neste aparelho.", 14f, cor = Color.parseColor("#B45309"))
        }
        botao("🔐 Área do administrador") { pedirSenha() }
    }

    private fun aviso(t: String) = AlertDialog.Builder(this).setMessage(t).setPositiveButton("OK", null).show()

    private fun pedirSenha() {
        val espera = Trava.minutosBloqueio(this)
        if (espera > 0) { aviso("Muitas senhas erradas. Tente de novo em $espera min."); return }
        val campo = EditText(this).apply {
            hint = "Senha de administrador"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        AlertDialog.Builder(this).setTitle("Área do administrador").setView(campo)
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Entrar") { _, _ ->
                val senha = campo.text.toString()
                Thread {
                    val ok = Trava.conferirSenha(this, senha)
                    main.post {
                        if (isFinishing || isDestroyed) return@post
                        if (ok) menuAdministrador()
                        else {
                            val m = Trava.minutosBloqueio(this)
                            aviso(if (m > 0) "Muitas senhas erradas. Tente de novo em $m min." else "Senha incorreta.")
                        }
                    }
                }.start()
            }.show()
    }

    private fun menuAdministrador() {
        val liberado = Trava.minutosLiberado(this) > 0
        val opcoes = arrayOf(
            if (liberado) "🔒 Travar agora" else "🔓 Liberar as travas por ${Trava.MIN_LIBERADO} min",
            "🗑 Remover o app de vez"
        )
        AlertDialog.Builder(this).setTitle("Área do administrador")
            .setItems(opcoes) { _, qual ->
                if (qual == 0) {
                    if (liberado) Trava.travarAgora(this) else Trava.liberarPorUmTempo(this)
                    Thread { Fila.enviarEstado(applicationContext) }.start()
                    montar()
                } else confirmarRemocao()
            }
            .setNegativeButton("Fechar", null).show()
    }

    private fun confirmarRemocao() {
        AlertDialog.Builder(this).setTitle("Remover o app de vez?")
            .setMessage("O celular deixa de ser rastreado e as travas saem. Para travar de novo será preciso o cabo USB.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Remover") { _, _ ->
                if (Trava.deixarDeSerDono(this)) {
                    Thread { Fila.enviarEstado(applicationContext) }.start()
                    @Suppress("DEPRECATION")
                    startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName")))
                } else aviso("Não consegui tirar as travas. Tente de novo.")
            }.show()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        montar()
    }
}
