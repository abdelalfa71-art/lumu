package com.lumu.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * Widget de Lumu Radio : émission en cours, à suivre, bouton lecture/pause.
 * La page de la radio envoie l'état (pont natif « widgetRadio ») à chaque changement.
 * Bouton lecture : application ouverte → lecture/pause sans l'afficher ; sinon il ouvre la radio, qui démarre seule.
 */
class RadioWidget : AppWidgetProvider() {
    override fun onUpdate(ctx: Context, mgr: AppWidgetManager, ids: IntArray) { maj(ctx) }
    override fun onEnabled(ctx: Context) { maj(ctx) }
    override fun onReceive(ctx: Context, intent: Intent) {
        super.onReceive(ctx, intent)
        if (intent.action == ACTION_ETAT) { enregistrer(ctx, intent.getStringExtra("d") ?: "{}"); return }
        if (intent.action == ACTION_MAJ) { maj(ctx); return }
        if (intent.action == ACTION_PP) {
            if (MainActivity.instance != null) MainActivity.action("pp")
            else maj(ctx)
        }
    }

    companion object {
        private const val PREFS = "lumu_radio_widget"
        const val ACTION_PP = "com.lumu.radio.WIDGET_PP"
        const val ACTION_ETAT = "com.lumu.radio.WIDGET_ETAT"
        const val ACTION_MAJ = "com.lumu.radio.WIDGET_MAJ"

        fun enregistrer(ctx: Context, json: String) {
            ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("d", json).apply()
            maj(ctx)
        }

        fun maj(ctx: Context) {
            val mgr = AppWidgetManager.getInstance(ctx)
            val ids = try { mgr.getAppWidgetIds(ComponentName(ctx, RadioWidget::class.java)) } catch (e: Exception) { IntArray(0) }
            if (ids.isEmpty()) return
            val d = try { JSONObject(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("d", "{}") ?: "{}") } catch (e: Exception) { JSONObject() }
            val vivant = MainActivity.instance != null
            val joue = vivant && d.optBoolean("joue")
            val v = RemoteViews(ctx.packageName, R.layout.widget_radio)
            val titre = d.optString("titre").ifBlank { "Touchez ▶ pour écouter le direct" }
            v.setTextViewText(R.id.wr_titre, titre)
            v.setTextViewText(R.id.wr_prog, d.optString("prog").ifBlank { "Rappels, Coran et cours" })
            val suite = d.optString("suite")
            v.setTextViewText(R.id.wr_suite, suite)
            v.setViewVisibility(R.id.wr_suite, if (suite.isBlank()) View.GONE else View.VISIBLE)
            v.setViewVisibility(R.id.wr_live, if (joue) View.VISIBLE else View.GONE)
            v.setImageViewResource(R.id.wr_pp, if (joue) R.drawable.wr_pause else R.drawable.wr_play)
            val fl = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            val ouvrir = PendingIntent.getActivity(ctx, 40, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), fl)
            v.setOnClickPendingIntent(R.id.wr_racine, ouvrir)
            v.setOnClickPendingIntent(R.id.wr_pp, if (vivant)
                PendingIntent.getBroadcast(ctx, 41, Intent(ctx, RadioWidget::class.java).setAction(ACTION_PP), fl)
            else ouvrir)
            mgr.updateAppWidget(ids, v)
        }
    }
}
