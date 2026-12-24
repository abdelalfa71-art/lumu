package com.lumu.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

/**
 * Widget de l'écran d'accueil : prochaine prière + invocation du moment.
 * La page envoie (pont natif « widget ») les heures des prochains jours, la ville et la date hégirienne ;
 * le widget se met à jour seul après chaque prière, application fermée.
 */
class LumuWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) { maj(ctx) }
    override fun onEnabled(ctx: Context) { maj(ctx) }
    override fun onReceive(ctx: Context, intent: Intent) {
        super.onReceive(ctx, intent)
        if (intent.action == ACTION_MAJ) maj(ctx)
    }

    companion object {
        private const val PREFS = "lumu_widget"
        const val ACTION_MAJ = "com.lumu.app.WIDGET_MAJ"
        private val DHIKRS = arrayOf(
            arrayOf("سُبْحَانَ اللَّهِ وَبِحَمْدِهِ", "Gloire et louange à Allah"),
            arrayOf("أَسْتَغْفِرُ اللَّهَ وَأَتُوبُ إِلَيْهِ", "Je demande pardon à Allah et je me repens"),
            arrayOf("لَا إِلَٰهَ إِلَّا اللَّهُ", "Nul dieu digne d'adoration sauf Allah"),
            arrayOf("اللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ", "Ô Allah, prie sur Muhammad"),
            arrayOf("لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِاللَّهِ", "Pas de force ni de puissance sauf par Allah"),
            arrayOf("الْحَمْدُ لِلَّهِ", "Louange à Allah"),
            arrayOf("حَسْبِيَ اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ", "Allah me suffit, nul dieu sauf Lui"),
            arrayOf("رَبِّ زِدْنِي عِلْمًا", "Seigneur, accrois mon savoir")
        )

        fun enregistrer(ctx: Context, json: String) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("d", json).apply()
            maj(ctx)
        }

        fun maj(ctx: Context) {
            val mgr = AppWidgetManager.getInstance(ctx)
            val ids = mgr.getAppWidgetIds(ComponentName(ctx, LumuWidget::class.java))
            if (ids.isEmpty()) return
            val d = try { JSONObject(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("d", "{}") ?: "{}") } catch (e: Exception) { JSONObject() }
            val liste = d.optJSONArray("p") ?: JSONArray()
            val now = System.currentTimeMillis()
            var prochain: JSONObject? = null
            for (i in 0 until liste.length()) { val o = liste.optJSONObject(i) ?: continue; if (o.optLong("t") > now) { prochain = o; break } }
            val v = RemoteViews(ctx.packageName, R.layout.widget_lumu)
            v.setTextViewText(R.id.w_ville, d.optString("ville", "Lumu").ifBlank { "Lumu" })
            val jour = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(now)
            var hj = ""
            d.optJSONArray("hijri")?.let { a -> for (i in 0 until a.length()) { val x = a.optJSONArray(i) ?: continue; if (x.optString(0) == jour) hj = x.optString(1) } }
            v.setTextViewText(R.id.w_hijri, hj)
            if (prochain != null) {
                val h = SimpleDateFormat("HH:mm", Locale.FRANCE).format(prochain.optLong("t"))
                v.setTextViewText(R.id.w_priere, "🕌 " + prochain.optString("nom", "Prière") + " · " + h)
            } else v.setTextViewText(R.id.w_priere, "Ouvrez Lumu pour les heures")
            val cal = Calendar.getInstance()
            val k = (cal.get(Calendar.DAY_OF_YEAR) * 24 + cal.get(Calendar.HOUR_OF_DAY)) / 3 % DHIKRS.size
            v.setTextViewText(R.id.w_dhikr_ar, DHIKRS[k][0])
            v.setTextViewText(R.id.w_dhikr, DHIKRS[k][1])
            val ouvrir = PendingIntent.getActivity(ctx, 8600, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            v.setOnClickPendingIntent(R.id.w_racine, ouvrir)
            mgr.updateAppWidget(ids, v)
            // Prochaine mise à jour : juste après la prochaine prière, sinon dans 3 heures (changement d'invocation)
            val dans3h = now + 3 * 3600_000L - (now % (3 * 3600_000L)) + 5_000L
            val quand = prochain?.optLong("t")?.plus(60_000L)?.coerceAtMost(dans3h) ?: dans3h
            val pi = PendingIntent.getBroadcast(ctx, 8601, Intent(ctx, LumuWidget::class.java).setAction(ACTION_MAJ), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            try { if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC, quand, pi) else am.set(AlarmManager.RTC, quand, pi) } catch (e: Exception) {}
        }
    }
}
